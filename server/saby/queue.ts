import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

// Internal persistence contract, NOT a representation of an unverified Saby response.
export type JobKind =
  | 'catalogue'
  | 'item'
  | 'photo'
  | 'segmentation'
  | 'reconciliation'
  | 'stock'
  | 'prices';
export type Job = {
  id: string;
  runId: string;
  kind: JobKind;
  key: string;
  payload: Record<string, unknown>;
  attempts: number;
  lease: string;
};
type JobRow = {
  id: string;
  run_id: string;
  kind: JobKind;
  dedupe_key: string;
  payload: string;
  attempts: number;
};
export type FailureCode =
  | 'network'
  | 'rate_limit'
  | 'schema'
  | 'invalid_image'
  | 'storage'
  | 'ml_unavailable';
const FAILURE_CODES = new Set([
  'network',
  'rate_limit',
  'schema',
  'invalid_image',
  'storage',
  'ml_unavailable',
]);
const KINDS = new Set([
  'catalogue',
  'item',
  'photo',
  'segmentation',
  'reconciliation',
  'stock',
  'prices',
]);
function assertPayload(value: unknown, depth = 0): void {
  if (depth > 10) throw new Error('Queue payload nesting limit');
  if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) {
      if (
        [
          'appclientid',
          'appsecret',
          'secretkey',
          'accesstoken',
          'refreshtoken',
          'authorization',
          'xsbisaccesstoken',
          'token',
        ].includes(key.toLowerCase().replace(/[_-]/g, ''))
      )
        throw new Error('Credentials must not enter the queue');
      assertPayload(child, depth + 1);
    }
}
export class SabyQueue {
  constructor(private db: DatabaseSync) {
    // Additive extension. Never changes products/settings or PRAGMA user_version.
    db.exec(`CREATE TABLE IF NOT EXISTS saby_runs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,scope TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS saby_one_active_scope ON saby_runs(scope) WHERE status IN ('running','paused');
      CREATE TABLE IF NOT EXISTS saby_jobs(id TEXT PRIMARY KEY,run_id TEXT NOT NULL,kind TEXT NOT NULL,dedupe_key TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,lease TEXT,lease_until INTEGER,error_code TEXT,UNIQUE(run_id,dedupe_key));
      CREATE INDEX IF NOT EXISTS saby_ready_jobs ON saby_jobs(status,next_at);
      CREATE TABLE IF NOT EXISTS saby_worker_lease(name TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL);`);
  }
  begin(
    kind: 'preview' | 'test' | 'full' | 'stock' | 'prices',
    scope: string,
    now = Date.now(),
  ) {
    if (
      !['preview', 'test', 'full', 'stock', 'prices'].includes(kind) ||
      !scope ||
      scope.length > 128
    )
      throw new Error('Invalid run');
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO saby_runs(id,kind,scope,status,created) VALUES(?,?,?,'running',?)",
      )
      .run(id, kind, scope, now);
    return id;
  }
  enqueue(
    runId: string,
    kind: JobKind,
    key: string,
    payload: Record<string, unknown>,
    now = Date.now(),
  ) {
    if (!KINDS.has(kind) || !key || key.length > 256)
      throw new Error('Invalid job');
    assertPayload(payload);
    const json = JSON.stringify(payload);
    if (Buffer.byteLength(json) > 65536) throw new Error('Queue payload limit');
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO saby_jobs(id,run_id,kind,dedupe_key,payload,status,next_at) SELECT ?,?,?,?,?,'pending',? WHERE EXISTS(SELECT 1 FROM saby_runs WHERE id=? AND status IN ('running','paused')) ON CONFLICT(run_id,dedupe_key) DO NOTHING",
      )
      .run(id, runId, kind, key, json, now, runId);
    return (
      (
        this.db
          .prepare('SELECT id FROM saby_jobs WHERE run_id=? AND dedupe_key=?')
          .get(runId, key) as { id: string } | undefined
      )?.id ?? null
    );
  }
  claim(owner: string, now = Date.now(), ttl = 90000): Job | null {
    if (!owner || owner.length > 128 || ttl < 1000 || ttl > 300000)
      throw new Error('Invalid worker lease');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const lock = this.db
        .prepare(
          "SELECT owner,expires FROM saby_worker_lease WHERE name='sync'",
        )
        .get() as { owner: string; expires: number } | undefined;
      if (lock && lock.expires > now) {
        this.db.exec('COMMIT');
        return null;
      }
      // A crashed process may have left its job running; reclaim after expiration only.
      this.db
        .prepare(
          "UPDATE saby_jobs SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'pending' END,error_code=CASE WHEN attempts>=5 THEN 'network' ELSE error_code END,lease=NULL,lease_until=NULL WHERE status='running' AND lease_until<=?",
        )
        .run(now);
      const row = this.db
        .prepare(
          "SELECT j.* FROM saby_jobs j JOIN saby_runs r ON r.id=j.run_id WHERE j.status='pending' AND j.next_at<=? AND r.status='running' ORDER BY CASE j.kind WHEN 'stock' THEN 100 WHEN 'prices' THEN 90 WHEN 'catalogue' THEN 80 WHEN 'item' THEN 60 WHEN 'photo' THEN 30 WHEN 'segmentation' THEN 20 ELSE 0 END DESC,j.next_at,j.rowid LIMIT 1",
        )
        .get(now) as JobRow | undefined;
      if (!row) {
        this.db
          .prepare(
            "DELETE FROM saby_worker_lease WHERE name='sync' AND expires<=?",
          )
          .run(now);
        this.db.exec('COMMIT');
        return null;
      }
      const lease = `${owner}:${randomUUID()}`;
      this.db
        .prepare(
          "INSERT INTO saby_worker_lease(name,owner,expires) VALUES('sync',?,?) ON CONFLICT(name) DO UPDATE SET owner=excluded.owner,expires=excluded.expires",
        )
        .run(lease, now + ttl);
      this.db
        .prepare(
          "UPDATE saby_jobs SET status='running',attempts=attempts+1,lease=?,lease_until=? WHERE id=?",
        )
        .run(lease, now + ttl, row.id);
      this.db.exec('COMMIT');
      return {
        id: row.id,
        runId: row.run_id,
        kind: row.kind,
        key: row.dedupe_key,
        payload: JSON.parse(row.payload),
        attempts: row.attempts + 1,
        lease,
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  renew(job: Job, now = Date.now(), ttl = 90000) {
    if (ttl < 1000 || ttl > 300000) throw new Error('Invalid lease lifetime');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const changed = this.db
        .prepare(
          "UPDATE saby_jobs SET lease_until=? WHERE id=? AND lease=? AND lease_until>? AND status='running' AND EXISTS(SELECT 1 FROM saby_worker_lease WHERE name='sync' AND owner=saby_jobs.lease AND expires>=saby_jobs.lease_until) AND EXISTS(SELECT 1 FROM saby_runs WHERE id=saby_jobs.run_id AND status IN ('running','paused'))",
        )
        .run(now + ttl, job.id, job.lease, now).changes;
      if (changed)
        this.db
          .prepare(
            "UPDATE saby_worker_lease SET expires=? WHERE name='sync' AND owner=?",
          )
          .run(now + ttl, job.lease);
      this.db.exec('COMMIT');
      return Boolean(changed);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  complete(job: Job, now = Date.now()) {
    return this.settle(job, 'done', null, now, now);
  }
  retry(job: Job, code: FailureCode, now = Date.now(), retryAfterMs = 0) {
    if (!FAILURE_CODES.has(code))
      throw new Error('Only redacted error codes may be persisted');
    const delay = Math.max(
      Math.min(Math.max(0, retryAfterMs), 86400000),
      Math.min(300000, 1000 * 2 ** Math.min(job.attempts, 8)),
    );
    return this.settle(
      job,
      job.attempts >= 5 ? 'failed' : 'pending',
      code,
      now,
      now + delay,
    );
  }
  private settle(
    job: Job,
    status: string,
    code: string | null,
    now: number,
    next: number,
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const changed = this.db
        .prepare(
          "UPDATE saby_jobs SET status=?,error_code=?,next_at=?,lease=NULL,lease_until=NULL WHERE id=? AND lease=? AND lease_until>? AND status='running' AND EXISTS(SELECT 1 FROM saby_worker_lease WHERE name='sync' AND owner=saby_jobs.lease AND expires>=saby_jobs.lease_until) AND EXISTS(SELECT 1 FROM saby_runs WHERE id=saby_jobs.run_id AND status IN ('running','paused'))",
        )
        .run(status, code, next, job.id, job.lease, now).changes;
      const cancelled = this.db
        .prepare(
          "SELECT id FROM saby_jobs WHERE id=? AND lease=? AND status='cancelled'",
        )
        .get(job.id, job.lease);
      if (changed || cancelled)
        this.db
          .prepare(
            "DELETE FROM saby_worker_lease WHERE name='sync' AND owner=?",
          )
          .run(job.lease);
      this.db.exec('COMMIT');
      return Boolean(changed);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  pause(id: string) {
    this.db
      .prepare(
        "UPDATE saby_runs SET status='paused' WHERE id=? AND status='running'",
      )
      .run(id);
  }
  resume(id: string) {
    this.db
      .prepare(
        "UPDATE saby_runs SET status='running' WHERE id=? AND status='paused'",
      )
      .run(id);
  }
  cancel(id: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          "UPDATE saby_runs SET status='cancelled' WHERE id=? AND status IN ('running','paused')",
        )
        .run(id);
      // Preserve the global lease until expiry/current owner settles: no overlapping HTTP/ML work.
      this.db
        .prepare(
          "UPDATE saby_jobs SET status='cancelled' WHERE run_id=? AND status IN ('pending','running','failed')",
        )
        .run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  retryFailures(id: string, now = Date.now()) {
    this.db
      .prepare(
        "UPDATE saby_jobs SET status='pending',attempts=0,next_at=?,error_code=NULL WHERE run_id=? AND status='failed' AND EXISTS(SELECT 1 FROM saby_runs WHERE id=? AND status IN ('running','paused'))",
      )
      .run(now, id, id);
  }
  finish(id: string) {
    return Boolean(
      this.db
        .prepare(
          "UPDATE saby_runs SET status='completed' WHERE id=? AND status='running' AND EXISTS(SELECT 1 FROM saby_jobs WHERE run_id=?) AND NOT EXISTS(SELECT 1 FROM saby_jobs WHERE run_id=? AND status!='done')",
        )
        .run(id, id, id).changes,
    );
  }
  progress(id: string) {
    return this.db
      .prepare(
        'SELECT status,COUNT(*) AS count FROM saby_jobs WHERE run_id=? GROUP BY status',
      )
      .all(id) as { status: string; count: number }[];
  }
}
