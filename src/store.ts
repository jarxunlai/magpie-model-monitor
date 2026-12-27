import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
export function today() {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
}
export class Store {
  private db: DatabaseSync;
  readonly secret: Buffer;
  constructor(
    readonly home: string,
    private readonly localDay: () => string = today,
  ) {
    if (home !== ':memory:') mkdirSync(home, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(home === ':memory:' ? home : join(home, 'monitor.sqlite'));
    this.db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY, revision INTEGER,doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS decisions(run TEXT,rownum INTEGER,result TEXT,at INTEGER,PRIMARY KEY(run,rownum));
      CREATE TABLE IF NOT EXISTS config(name TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS leases(run TEXT PRIMARY KEY,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,at INTEGER NOT NULL,doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS budget(day TEXT,ref TEXT,run TEXT,quantity INTEGER,sent INTEGER DEFAULT 0,PRIMARY KEY(day,ref,run));`);
    this.db.prepare('INSERT OR IGNORE INTO config VALUES(?,?)').run('salt', randomBytes(32).toString('hex'));
    this.secret = Buffer.from(
      String(this.db.prepare("SELECT value FROM config WHERE name='salt'").get()!.value),
      'hex',
    );
    this.db.prepare('DELETE FROM runs WHERE at < ?').run(Date.now() - 30 * 86400000);
    // Another worker may still be finishing a batch that started yesterday.
    this.db
      .prepare('DELETE FROM budget WHERE day<>? AND run NOT IN (SELECT run FROM leases WHERE expires>?)')
      .run(this.localDay(), Date.now());
    this.db.exec('DELETE FROM decisions WHERE run NOT IN (SELECT id FROM runs)');
  }
  libraryConfig() {
    return String(this.db.prepare("SELECT value FROM config WHERE name='publicBank5'").get()?.value ?? '{}');
  }
  setLibraryConfig(before: string, after: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.libraryConfig() !== before) throw Error('stale');
      this.db.prepare("INSERT OR REPLACE INTO config VALUES('publicBank5',?)").run(after);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  // A lease fences old workers after a host reload. Only the never-sent part is released.
  reap(now = Date.now()) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('UPDATE budget SET quantity=sent WHERE run IN (SELECT run FROM leases WHERE expires<=?)')
        .run(now);
      this.db.prepare('DELETE FROM leases WHERE expires<=?').run(now);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  heartbeat(id: string) {
    return !!this.db
      .prepare('UPDATE leases SET expires=? WHERE run=? AND expires>?')
      .run(Date.now() + 45000, id, Date.now()).changes;
  }
  live(id: string) {
    return !!this.db.prepare('SELECT 1 FROM leases WHERE run=? AND expires>?').get(id, Date.now());
  }
  used(ref?: string) {
    const row = ref
      ? this.db.prepare('SELECT sum(sent) AS n FROM budget WHERE day=? AND ref=?').get(this.localDay(), ref)
      : this.db.prepare('SELECT sum(sent) AS n FROM budget WHERE day=?').get(this.localDay());
    return Number(row?.n || 0);
  }
  reserve(id: string, counts: Map<string, number>, lease = false) {
    this.reap();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const day = this.localDay();
      if (lease) {
        if (this.db.prepare('SELECT 1 FROM leases LIMIT 1').get()) throw Error('busy');
        this.db.prepare('INSERT INTO leases VALUES(?,?)').run(id, Date.now() + 45000);
      }
      for (const [ref, n] of counts) {
        this.db.prepare('INSERT INTO budget(day,ref,run,quantity) VALUES(?,?,?,?)').run(day, ref, id, n);
      }
      this.db.exec('COMMIT');
      return day;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  sent(id: string, ref: string, day: string) {
    // Charge exactly one approved slot, even if midnight fell between requests.
    const current = this.localDay();
    const rollover = current !== day;
    if (rollover) this.db.exec('BEGIN IMMEDIATE');
    try {
      const update = rollover ? 'quantity=quantity-1' : 'sent=sent+1';
      const change = this.db
        .prepare(
          'UPDATE budget SET ' +
            update +
            ' WHERE run=? AND ref=? AND day=? AND sent<quantity AND EXISTS(SELECT 1 FROM leases WHERE run=? AND expires>?)',
        )
        .run(id, ref, day, id, Date.now());
      if (!change.changes) throw Error('budget');
      if (rollover) {
        this.db
          .prepare(
            'INSERT INTO budget(day,ref,run,quantity,sent) VALUES(?,?,?,1,1) ' +
              'ON CONFLICT(day,ref,run) DO UPDATE SET quantity=quantity+1,sent=sent+1',
          )
          .run(current, ref, id);
        this.db.exec('COMMIT');
      }
    } catch (e) {
      if (rollover) this.db.exec('ROLLBACK');
      throw e;
    }
  }
  settle(id: string) {
    this.db.prepare('UPDATE budget SET quantity=sent WHERE run=?').run(id);
    this.db.prepare('DELETE FROM leases WHERE run=?').run(id);
  }
  save(r: { id: string; at: number }) {
    this.db.prepare('INSERT OR REPLACE INTO runs VALUES(?,?,?)').run(r.id, r.at, JSON.stringify(r));
  }
  schedules() {
    return this.db
      .prepare('SELECT doc FROM schedules ORDER BY rowid')
      .all()
      .map((r) => JSON.parse(String(r.doc)));
  }
  putSchedule(s: { id: string; revision: number }, prev?: number) {
    const doc = JSON.stringify(s);
    if (prev === undefined)
      return !!this.db.prepare('INSERT OR IGNORE INTO schedules VALUES(?,?,?)').run(s.id, s.revision, doc)
        .changes;
    return !!this.db
      .prepare('UPDATE schedules SET revision=?,doc=? WHERE id=? AND revision=?')
      .run(s.revision, doc, s.id, prev).changes;
  }
  deleteSchedule(id: string, rev: number) {
    return !!this.db.prepare('DELETE FROM schedules WHERE id=? AND revision=?').run(id, rev).changes;
  }
  decide(run: string, index: number, decision: string) {
    this.db.prepare('INSERT OR REPLACE INTO decisions VALUES(?,?,?,?)').run(run, index, decision, Date.now());
  }
  decisions() {
    return this.db.prepare('SELECT run,rownum,result,at FROM decisions').all();
  }
  history() {
    return this.db
      .prepare('SELECT doc FROM runs ORDER BY at DESC LIMIT 100')
      .all()
      .map((x) => JSON.parse(String(x.doc)));
  }
  close() {
    this.db.close();
  }
}
