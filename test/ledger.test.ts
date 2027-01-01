import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Ledger } from '../src/store.ts';

test('service health follows active incidents and respects severity', () => {
  const ledger = new Ledger();
  try {
    const s = ledger.createService('Checkout','Payment processing');
    assert.equal(ledger.snapshot().services[0].status,'operational');
    const minor = ledger.createIncident(s.id,'Slow requests','minor','Observed latency');
    assert.equal(ledger.snapshot().services[0].status,'degraded');
    const critical = ledger.createIncident(s.id,'Outage','critical','Observed outage');
    assert.equal(ledger.snapshot().services[0].status,'outage');
    ledger.transition(String(critical.id),'resolved','Restored');
    assert.equal(ledger.snapshot().services[0].status,'degraded');
    ledger.transition(String(minor.id),'resolved','Fixed');
    assert.equal(ledger.snapshot().services[0].status,'operational');
    assert.equal(ledger.snapshot().metrics.active,0);
    assert.equal(ledger.snapshot().metrics.total,2);
  } finally { ledger.close(); }
});
test('transition is atomic and invalid transitions leave history unchanged', () => {
  const ledger=new Ledger();
  try { const s=ledger.createService('API','');const i=ledger.createIncident(s.id,'Issue','major','Opened');const id=String(i.id);
    ledger.transition(id,'investigating','Checking');ledger.transition(id,'resolved','Fixed');
    assert.throws(()=>ledger.transition(id,'investigating','Invalid'),/Invalid incident transition/);
    const result=ledger.incident(id);assert.equal(result.status,'resolved');assert.equal(result.timeline.length,3);
    assert.deepEqual(result.timeline.map(e=>e.status),['open','investigating','resolved']);
    assert.throws(()=>ledger.createService('API','Duplicate'),/already exists/);
    assert.throws(()=>ledger.createIncident('unknown','Issue','minor','Missing'),/not found/i);
    assert.equal(ledger.snapshot().metrics.total,1);
  } finally {ledger.close();}
});
test('database persists services and incident history across reopen', () => {
  const folder=mkdtempSync(join(tmpdir(),'opsledger-'));const file=join(folder,'test.db');
  try { let l=new Ledger(file); const service=l.createService('Inventory','');const incident=l.createIncident(service.id,'Failure','major','Reported');l.close();
    l=new Ledger(file);try{assert.equal(l.incident(String(incident.id)).timeline.length,1);assert.equal(l.snapshot().services[0].status,'degraded');}finally{l.close();}
  } finally {rmSync(folder,{recursive:true,force:true});}
});
