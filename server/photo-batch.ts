import type { Express, Request, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Store } from './database';
import type { Product, User } from '../shared/types';

type Status =
  'pending' | 'ready' | 'error' | 'applied' | 'restored' | 'conflict';
type Entry = {
  id: string;
  name: string;
  sku: string;
  version: number;
  appliedVersion?: number;
  before: string;
  after?: string;
  warnings?: string[];
  status: Status;
};
type Job = { id: string; paused: boolean; entries: Entry[] };
export type PhotoBatchOptions = {
  ownerOnly: RequestHandler;
  update(previous: Product, images: string[]): Product;
};
const uploads = /^\/uploads\/[a-f0-9-]+\.webp$/;
const error = (message: string, status = 409) =>
  Object.assign(new Error(message), { status });
export function registerPhotoBatch(
  app: Express,
  store: Store,
  options: PhotoBatchOptions,
  actor: (req: Request) => User,
  preview: (
    image: string,
    req: Request,
  ) => Promise<{ url: string; warnings: string[] }>,
  dispose: (image: string) => Promise<void>,
) {
  // The single persisted job is a bounded queue and a durable rollback journal.
  const key = 'photo_batch_v3';
  const base = '/api/admin/photo-batch';
  const get = (): Job | null => JSON.parse(store.setting(key, 'null'));
  const save = (job: Job | null) =>
    store.db
      .prepare(
        'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, JSON.stringify(job));
  const historyKey = key + '_history';
  const history = (): Job[] => JSON.parse(store.setting(historyKey, '[]'));
  const saveHistory = (jobs: Job[]) =>
    store.db
      .prepare(
        'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(historyKey, JSON.stringify(jobs));
  let working = false;
  const current = (id: string) => {
    const job = get();
    if (!job || job.id !== id) throw error('Очередь уже изменилась.');
    return job;
  };
  app.get(base, options.ownerOnly, (_req, res) =>
    res.json({ job: get(), history: history(), working }),
  );
  app.post(base, options.ownerOnly, (req, res) => {
    if (get() || working) throw error('Сначала завершите текущую очередь.');
    const { ids } = z
      .object({ ids: z.array(z.string().min(1).max(128)).min(1).max(8) })
      .strict()
      .parse(req.body);
    const entries = [...new Set(ids)].flatMap((id): Entry[] => {
      const p = store.get(id);
      const before = p?.images[0];
      if (
        !p ||
        p.isDemo ||
        (p as Product & { archivedAt?: string }).archivedAt ||
        !before ||
        !uploads.test(before) ||
        /-a[35]\.webp$/.test(before)
      )
        return [];
      return [
        {
          id,
          sku: p.sku,
          name: p.name,
          before,
          version: p.version,
          status: 'pending',
        },
      ];
    });
    if (!entries.length)
      throw error('Нет подходящих обложек для обработки.', 400);
    const job = { id: randomUUID(), paused: true, entries };
    save(job);
    store.audit(actor(req), 'photo-batch-plan', job.id);
    res.status(201).json({ job });
  });
  // The job survives restart, but only a new authenticated Resume starts it.
  const interrupted = get();
  if (interrupted && !interrupted.paused) {
    interrupted.paused = true;
    save(interrupted);
  }
  async function run(id: string, req: Request) {
    try {
      // Detach from the HTTP response and let Pause run between previews.
      for (;;) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (!store.db.isOpen) return;
        const job = current(id);
        const entry = job.entries.find((item) => item.status === 'pending');
        if (job.paused || !entry) break;
        try {
          const product = store.get(entry.id);
          if (
            product?.version !== entry.version ||
            product.images[0] !== entry.before
          )
            throw error('Карточка изменилась.');
          const result = await preview(entry.before, req);
          if (!store.db.isOpen) return;
          const latest = current(id);
          Object.assign(
            latest.entries.find((item) => item.id === entry.id)!,
            {
              after: result.url,
              warnings: result.warnings,
              status: 'ready',
            },
          );
          save(latest);
        } catch (e) {
          if (!store.db.isOpen) return;
          const latest = current(id);
          if ((e as { status?: number }).status === 429) latest.paused = true;
          else
            latest.entries.find((item) => item.id === entry.id)!.status =
              'error';
          save(latest);
        }
      }
    } catch {
      // An unexpected store error must not trigger unbounded retries.
    } finally {
      try {
        if (store.db.isOpen) {
          const latest = get();
          if (latest?.id === id && !latest.paused) {
            latest.paused = true;
            save(latest);
          }
        }
      } catch {
        // If persistence is unavailable, the next startup will pause the job.
      } finally {
        working = false;
      }
    }
  }
  app.post(`${base}/:id/pause`, options.ownerOnly, (req, res) => {
    const job = current(String(req.params.id));
    const { paused } = z
      .object({ paused: z.boolean() })
      .strict()
      .parse(req.body);
    job.paused =
      paused || !job.entries.some((item) => item.status === 'pending');
    save(job);
    if (!job.paused && !working) {
      working = true;
      void run(job.id, req);
    }
    res.json({ job, working });
  });
  app.post(`${base}/:id/:action`, options.ownerOnly, (req, res) => {
    if (working) throw error('Дождитесь текущего предпросмотра.');
    const id = String(req.params.id);
    const action = z.enum(['apply', 'restore']).parse(req.params.action);
    const archived = get()?.id !== id;
    const records = archived ? history() : [];
    const job = archived ? records.find((item) => item.id === id) : current(id);
    if (!job || (archived && action !== 'restore'))
      throw error('Очередь уже изменилась.');

    const { ids } = z
      .object({ ids: z.array(z.string().min(1).max(128)).min(1).max(8) })
      .strict()
      .parse(req.body);
    const selected = new Set(ids);
    job.paused = true;
    store.db.exec('BEGIN IMMEDIATE');
    try {
      for (const entry of job.entries) {
        if (
          !selected.has(entry.id) ||
          !entry.after ||
          entry.status !== (action === 'apply' ? 'ready' : 'applied')
        )
          continue;
        const p = store.get(entry.id);
        const version =
          action === 'apply' ? entry.version : entry.appliedVersion;
        const expected = action === 'apply' ? entry.before : entry.after;
        const replacement = action === 'apply' ? entry.after : entry.before;
        if (!p || p.version !== version || p.images[0] !== expected) {
          entry.status = 'conflict';
          continue;
        }
        const next = options.update(p, [replacement, ...p.images.slice(1)]);
        entry.status = action === 'apply' ? 'applied' : 'restored';
        if (action === 'apply') entry.appliedVersion = next.version;
        store.audit(
          actor(req),
          action === 'apply' ? 'photo-batch-apply' : 'photo-batch-restore',
          p.id,
        );
      }
      if (archived) saveHistory(records);
      else save(job);
      store.db.exec('COMMIT');
    } catch (e) {
      store.db.exec('ROLLBACK');
      throw e;
    }
    res.json({ job });
  });
  app.delete(`${base}/:id`, options.ownerOnly, async (req, res) => {
    if (working) throw error('Сначала приостановите очередь.');
    const job = current(String(req.params.id));
    working = true;
    try {
      for (const item of job.entries)
        if (item.after && !item.appliedVersion) await dispose(item.after);
      store.db.exec('BEGIN IMMEDIATE');
      try {
        if (job.entries.some((item) => item.appliedVersion)) {
          job.entries = job.entries.filter((item) => item.appliedVersion);
          saveHistory([job, ...history()]);
        }
        save(null);
        store.audit(actor(req), 'photo-batch-finish', job.id);
        store.db.exec('COMMIT');
      } catch (e) {
        store.db.exec('ROLLBACK');
        throw e;
      }
    } finally {
      working = false;
    }
    res.json({ job: null });
  });
}
