import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export type Severity = 'minor' | 'major' | 'critical';
export type Status = 'open' | 'investigating' | 'resolved';
export class DomainError extends Error {
  readonly code: number;
  constructor(message: string, code: number) { super(message); this.code = code; }
}

export class Ledger {
  readonly db: DatabaseSync;
  constructor(file: string = ':memory:') {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS services (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY, service_id TEXT NOT NULL REFERENCES services(id), title TEXT NOT NULL,
        severity TEXT NOT NULL CHECK(severity IN ('minor','major','critical')),
        status TEXT NOT NULL CHECK(status IN ('open','investigating','resolved')),
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, resolved_at TEXT
      );
      CREATE TABLE IF NOT EXISTS events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, incident_id TEXT NOT NULL REFERENCES incidents(id),
        status TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS incidents_service_status ON incidents(service_id,status);
      CREATE INDEX IF NOT EXISTS events_incident ON events(incident_id, sequence);`);
  }
  close() { this.db.close(); }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  createService(name: string, description: string) {
    const id = randomUUID(), createdAt = new Date().toISOString();
    return this.transaction(() => {
      if (this.db.prepare('SELECT id FROM services WHERE name = ?').get(name)) throw new DomainError('Service name already exists', 409);
      this.db.prepare('INSERT INTO services VALUES (?, ?, ?, ?)').run(id, name, description, createdAt);
      return { id, name, description, created_at: createdAt };
    });
  }
  createIncident(serviceId: string, title: string, severity: Severity, note: string) {
    const id = randomUUID(), now = new Date().toISOString();
    return this.transaction(() => {
      if (!this.db.prepare('SELECT id FROM services WHERE id = ?').get(serviceId)) throw new DomainError('Service not found', 404);
      this.db.prepare('INSERT INTO incidents VALUES (?, ?, ?, ?, ?, ?, ?, NULL)').run(id, serviceId, title, severity, 'open', now, now);
      this.db.prepare('INSERT INTO events(incident_id,status,note,created_at) VALUES (?,?,?,?)').run(id, 'open', note, now);
      return this.incident(id);
    });
  }
  incident(id: string) {
    const result = this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
    if (!result) throw new DomainError('Incident not found', 404);
    return { ...result, timeline: this.db.prepare('SELECT sequence,status,note,created_at FROM events WHERE incident_id = ? ORDER BY sequence').all(id) };
  }
  transition(id: string, next: Status, note: string) {
    return this.transaction(() => {
      const current = this.incident(id);
      const allowed: Record<string, string[]> = { open: ['investigating','resolved'], investigating: ['resolved'], resolved: [] };
      if (!allowed[String(current.status)].includes(next)) throw new DomainError('Invalid incident transition', 409);
      const now = new Date().toISOString();
      this.db.prepare('UPDATE incidents SET status=?,updated_at=?,resolved_at=? WHERE id=?').run(next, now, next === 'resolved' ? now : null, id);
      this.db.prepare('INSERT INTO events(incident_id,status,note,created_at) VALUES (?,?,?,?)').run(id, next, note, now);
      return this.incident(id);
    });
  }
  snapshot() {
    const services = this.db.prepare(`SELECT s.*, CASE
      WHEN EXISTS (SELECT 1 FROM incidents i WHERE i.service_id=s.id AND i.status!='resolved' AND i.severity='critical') THEN 'outage'
      WHEN EXISTS (SELECT 1 FROM incidents i WHERE i.service_id=s.id AND i.status!='resolved') THEN 'degraded'
      ELSE 'operational' END AS status FROM services s ORDER BY s.name`).all();
    const incidents = this.db.prepare(`SELECT i.*,s.name AS service_name FROM incidents i JOIN services s ON i.service_id=s.id
      ORDER BY CASE WHEN i.status='resolved' THEN 1 ELSE 0 END, i.created_at DESC LIMIT 100`).all();
    const metrics = this.db.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN status != 'resolved' THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN status != 'resolved' AND severity = 'critical' THEN 1 ELSE 0 END) AS critical,
      AVG(CASE WHEN resolved_at IS NOT NULL THEN (julianday(resolved_at)-julianday(created_at))*1440 END) AS average_resolution_minutes
      FROM incidents`).get();
    return { services, incidents, metrics: { total: metrics?.total ?? 0, active: metrics?.active ?? 0, critical: metrics?.critical ?? 0, average_resolution_minutes: metrics?.average_resolution_minutes ?? null } };
  }
}
