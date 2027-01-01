import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/store.ts';
import { createApp } from '../src/server.ts';

test('API enforces access, validates inputs and supports a complete incident lifecycle', async () => {
  const ledger=new Ledger(), token='test-token-only-not-for-production-12345', server=createApp(ledger,token);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert(address && typeof address!=='string');const base=`http://127.0.0.1:${address.port}`;
  const req=(path:string,method='GET',data?:unknown)=>fetch(base+path,{method,headers:{Authorization:`Bearer ${token}`,...(data!==undefined?{'Content-Type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
  try {
    const home=await fetch(base+'/');assert.equal(home.status,200);assert.match(await home.text(),/OpsLedger/);assert.equal(home.headers.get('x-content-type-options'),'nosniff');
    assert.equal((await fetch(base+'/health')).status,200);
    assert.equal((await fetch(base+'/api/dashboard')).status,401);
    assert.equal((await req('/api/services','POST',{name:''})).status,400);
    assert.equal((await req('/api/services','POST',{name:'x'.repeat(81)})).status,400);
    assert.equal((await req('/api/services','POST',[])).status,400);
    assert.equal((await req('/api/services','POST')).status,415);
    const serviceResponse=await req('/api/services','POST',{name:'Checkout',description:'Payments'});assert.equal(serviceResponse.status,201);const service=await serviceResponse.json();
    assert.equal((await req('/api/services','POST',{name:'Checkout'})).status,409);
    assert.equal((await req('/api/incidents','POST',{serviceId:service.id,title:'Down',severity:'invalid',note:'Observed'})).status,400);
    assert.equal((await req('/api/incidents','POST',{serviceId:'missing',title:'Down',severity:'critical',note:'Observed'})).status,404);
    const incidentResponse=await req('/api/incidents','POST',{serviceId:service.id,title:'Down',severity:'critical',note:'Observed'});assert.equal(incidentResponse.status,201);const incident=await incidentResponse.json();
    let snapshot=await (await req('/api/dashboard')).json();assert.equal(snapshot.services[0].status,'outage');
    assert.equal((await req(`/api/incidents/${incident.id}/transition`,'POST',{status:'investigating',note:'Started response'})).status,200);
    assert.equal((await req(`/api/incidents/${incident.id}/transition`,'POST',{status:'resolved',note:'Restored service'})).status,200);
    assert.equal((await req(`/api/incidents/${incident.id}/transition`,'POST',{status:'investigating',note:'Invalid'})).status,409);
    const detail=await (await req(`/api/incidents/${incident.id}`)).json();assert.equal(detail.timeline.length,3);assert.equal(detail.status,'resolved');
    snapshot=await (await req('/api/dashboard')).json();assert.equal(snapshot.services[0].status,'operational');assert.equal(snapshot.metrics.active,0);
    assert.equal((await req('/api/unknown')).status,404);
  } finally { await new Promise<void>(resolve=>server.close(()=>resolve()));ledger.close(); }
});
