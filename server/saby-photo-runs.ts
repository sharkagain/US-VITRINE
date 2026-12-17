import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { Express, Request, RequestHandler } from 'express';
import { z } from 'zod';
import type { Product, User } from '../shared/types';
import type { Store } from './database';

const base = '/api/admin/saby-photo-runs';
const maxProducts = 500;
// These record successful alpha corrections. Unknown warnings still block
// automatic substitution, as do missing metadata and unrelated originals.
const maskCorrections = new Set([
  'open_backdrop_cleared',
  'sleeve_haze_cleared',
  'sleeve_gap_cleared',
]);
const mediaPath = /^\/uploads\/[a-f0-9-]{1,70}\.webp$/;
const photos = z.array(z.string().regex(mediaPath)).min(1).max(8);
const idSchema = z.string().min(1).max(128);
const apply = z
  .object({
    id: idSchema,
    version: z.number().int().positive(),
    previousImages: photos,
    images: photos,
  })
  .strict();
const skip = z
  .object({
    id: idSchema,
    reason: z.string().trim().min(1).max(160).optional(),
  })
  .strict();
type Entry = {
  id: string;
  name: string;
  sku: string;
  color?: string;
  version: number;
  previousImages: string[];
  status: 'pending' | 'applied' | 'skipped' | 'conflict' | 'restored';
  reason?: string;
  appliedVersion?: number;
};
type InternalEntry = Entry & { after?: string[]; sourceKey: string };
type Row = { id: string; created_at: string; status: 'running' | 'finished' };
type Source = {
  key: string;
  hidden: number;
  archived: number;
  local_images: number;
};
const same = (a: string[], b: string[]) =>
  JSON.stringify(a) === JSON.stringify(b);
const error = (text: string, status = 409) =>
  Object.assign(new Error(text), { status });

export function registerSabyPhotoRuns(
  app: Express,
  store: Store,
  ownerOnly: RequestHandler,
  actor: (req: Request) => User,
) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS saby_photo_runs(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS saby_photo_runs_active ON saby_photo_runs(status) WHERE status='running';
    CREATE TABLE IF NOT EXISTS saby_photo_run_items(run_id TEXT NOT NULL, product_id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(run_id,product_id));
    CREATE INDEX IF NOT EXISTS saby_photo_run_items_order ON saby_photo_run_items(run_id,position);
  `);
  const queryRun = store.db.prepare('SELECT * FROM saby_photo_runs WHERE id=?');
  const latest = store.db.prepare(
    'SELECT * FROM saby_photo_runs ORDER BY created_at DESC,rowid DESC LIMIT 1',
  );
  const active = store.db.prepare(
    "SELECT * FROM saby_photo_runs WHERE status='running'",
  );
  const sourceFor = store.db.prepare(
    'SELECT key,hidden,archived,local_images FROM saby_groups WHERE product_id=?',
  );
  const media = store.db.prepare('SELECT 1 FROM media WHERE path=?');
  const variant = store.db.prepare(
    'SELECT source,background FROM image_variants WHERE path=?',
  );
  const processing = store.db.prepare(
    'SELECT warnings FROM photo_processing WHERE path=?',
  );
  function present(image: string) {
    return (
      mediaPath.test(image) &&
      !!media.get(image) &&
      !!statSync(path.join(store.directory, image.slice(1)), {
        throwIfNoEntry: false,
      })?.isFile()
    );
  }
  function original(image: string) {
    const seen = new Set<string>();
    let at = image;
    while (seen.size < 32 && !seen.has(at) && present(at)) {
      seen.add(at);
      const row = variant.get(at) as { source: string } | undefined;
      if (!row) return at;
      at = row.source;
    }
  }
  function safeAlternative(before: string, after: string) {
    if (!/-a[35]\.webp$/.test(after) || !present(after)) return false;
    const link = variant.get(after) as
      { source: string; background: string } | undefined;
    const proof = processing.get(after) as { warnings: string } | undefined;
    if (link?.background !== 'stone' || !proof) return false;
    try {
      const flags: unknown = JSON.parse(proof.warnings);
      const source = original(before);
      return (
        Array.isArray(flags) &&
        flags.every((flag) => maskCorrections.has(flag)) &&
        !!source &&
        original(after) === source
      );
    } catch {
      return false;
    }
  }
  function eligible(limit = maxProducts) {
    const imported = new Set<string>();
    for (const row of store.db
      .prepare('SELECT optimized,ai_path FROM saby_media')
      .all() as { optimized: string; ai_path: string | null }[]) {
      imported.add(row.optimized);
      if (row.ai_path) imported.add(row.ai_path);
    }
    const result: InternalEntry[] = [];
    const excluded = { archived: 0, manual: 0, noPhoto: 0, noProvenance: 0 };
    let count = 0;
    for (const row of store.db
      .prepare(
        `SELECT p.data,g.key,g.hidden,g.archived,g.local_images
        FROM saby_groups g JOIN products p ON p.id=g.product_id ORDER BY p.sku,p.id`,
      )
      .iterate() as Iterable<{ data: string } & Source>) {
      const p = JSON.parse(row.data) as Product;
      if (p.isDemo || p.archivedAt || row.archived || row.hidden === 2) {
        excluded.archived++;
        continue;
      }
      if (!p.images.length) {
        excluded.noPhoto++;
        continue;
      }
      if (row.local_images) {
        excluded.manual++;
        continue;
      }
      if (
        p.images.length > 8 ||
        p.images.some((image) => !imported.has(image) || !present(image))
      ) {
        excluded.noProvenance++;
        continue;
      }
      count++;
      if (result.length >= limit) continue;
      result.push({
        id: p.id,
        name: p.name,
        sku: p.sku,
        color: p.color,
        version: p.version,
        previousImages: [...p.images],
        status: 'pending',
        sourceKey: row.key,
      });
    }
    return { result, count, excluded };
  }
  function requireRun(id: string) {
    const row = queryRun.get(id) as Row | undefined;
    if (!row) throw error('Запуск обработки не найден.', 404);
    return row;
  }
  const getEntry = store.db.prepare(
    'SELECT data FROM saby_photo_run_items WHERE run_id=? AND product_id=?',
  );
  const entryRows = store.db.prepare(
    'SELECT data FROM saby_photo_run_items WHERE run_id=? ORDER BY position',
  );
  const saveEntry = store.db.prepare(
    'UPDATE saby_photo_run_items SET data=? WHERE run_id=? AND product_id=?',
  );
  const expose = ({
    after: _after,
    sourceKey: _sourceKey,
    ...entry
  }: InternalEntry): Entry => entry;
  const entries = (id: string) =>
    (entryRows.all(id) as { data: string }[]).map(
      ({ data }) => JSON.parse(data) as InternalEntry,
    );
  const describe = (row: Row) => ({
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    entries: entries(row.id).map(expose),
  });
  const respond = (req: Request, row: Row, entry: InternalEntry) =>
    req.query.compact === '1'
      ? { entry: expose(entry) }
      : { run: describe(row), entry: expose(entry) };
  function requireEntry(run: string, id: string) {
    const row = getEntry.get(run, id) as { data: string } | undefined;
    if (!row) throw error('Карточки нет в этой очереди.', 404);
    return JSON.parse(row.data) as InternalEntry;
  }
  function updatePhotos(
    p: Product,
    images: string[],
    source: Source,
    lockPhotos: boolean,
    user: User,
    audit: string,
  ) {
    const next = {
      ...p,
      images,
      version: p.version + 1,
      updatedAt: new Date().toISOString(),
    };
    if (
      !store.db
        .prepare(
          "UPDATE products SET data=? WHERE id=? AND json_extract(data,'$.version')=?",
        )
        .run(JSON.stringify(next), p.id, p.version).changes
    )
      throw error('Карточка изменилась.');
    store.db
      .prepare(
        'UPDATE saby_groups SET local_images=? WHERE product_id=? AND key=?',
      )
      .run(lockPhotos ? 1 : 0, p.id, source.key);
    store.audit(user, audit, p.id, p);
    return next.version;
  }

  app.get(base, ownerOnly, (_req, res) => {
    const row = latest.get() as Row | undefined;
    const history = store.db
      .prepare(
        'SELECT id,created_at,status FROM saby_photo_runs ORDER BY created_at DESC,rowid DESC LIMIT 20',
      )
      .all();
    const coverage = eligible(0);
    res.json({
      eligible: coverage.count,
      excluded: coverage.excluded,
      maxProducts,
      run: row ? describe(row) : null,
      history,
    });
  });
  app.get(base + '/:runId', ownerOnly, (req, res) =>
    res.json({ run: describe(requireRun(String(req.params.runId))) }),
  );
  app.post(base, ownerOnly, (req, res) => {
    z.object({}).strict().parse(req.body);
    const row = store.transaction(() => {
      const running = active.get() as Row | undefined;
      if (running) return running;
      const { result: snapshot } = eligible();
      if (!snapshot.length)
        throw error('Нет подходящих существующих фотографий СБИС.', 400);
      const row: Row = {
        id: randomUUID(),
        created_at: new Date().toISOString(),
        status: 'running',
      };
      store.db
        .prepare('INSERT INTO saby_photo_runs VALUES(?,?,?)')
        .run(row.id, row.created_at, row.status);
      const insert = store.db.prepare(
        'INSERT INTO saby_photo_run_items VALUES(?,?,?,?)',
      );
      snapshot.forEach((value, i) =>
        insert.run(row.id, value.id, i, JSON.stringify(value)),
      );
      store.audit(actor(req), 'saby-photo-run-start', row.id);
      return row;
    });
    res.json({ run: describe(row) });
  });
  app.post(base + '/:runId/apply', ownerOnly, (req, res) => {
    const body = apply.parse(req.body);
    const runId = String(req.params.runId);
    const entry = store.transaction(() => {
      const run = requireRun(runId);
      const entry = requireEntry(runId, body.id);
      if (entry.status !== 'pending') return entry;
      if (run.status !== 'running') throw error('Обработка уже завершена.');
      const current = store.get(body.id);
      const source = sourceFor.get(body.id) as Source | undefined;
      if (
        !current ||
        current.archivedAt ||
        current.isDemo ||
        current.version !== entry.version ||
        entry.version !== body.version ||
        !same(entry.previousImages, body.previousImages) ||
        !same(current.images, entry.previousImages) ||
        !source ||
        source.key !== entry.sourceKey ||
        source.archived ||
        source.hidden === 2 ||
        source.local_images ||
        current.images.some((image) => !present(image))
      ) {
        entry.status = 'conflict';
        entry.reason = 'Карточка или фото изменились.';
      } else if (
        body.images.length !== current.images.length ||
        same(body.images, current.images) ||
        body.images.some(
          (next, i) =>
            next !== current.images[i] &&
            !safeAlternative(current.images[i], next),
        )
      ) {
        throw error(
          'Замена должна быть чистой обработанной версией того же фото на той же позиции.',
          400,
        );
      } else {
        entry.appliedVersion = updatePhotos(
          current,
          body.images,
          source,
          true,
          actor(req),
          'saby-photo-run-apply',
        );
        entry.after = [...body.images];
        entry.status = 'applied';
      }
      saveEntry.run(JSON.stringify(entry), runId, entry.id);
      return entry;
    });
    res.json(respond(req, requireRun(runId), entry));
  });
  app.post(base + '/:runId/skip', ownerOnly, (req, res) => {
    const { id, reason } = skip.parse(req.body);
    const run = requireRun(String(req.params.runId));
    const entry = requireEntry(run.id, id);
    if (run.status === 'running' && entry.status === 'pending') {
      entry.status = 'skipped';
      entry.reason = reason ?? 'Нет безопасной замены.';
      saveEntry.run(JSON.stringify(entry), run.id, id);
    }
    res.json(respond(req, run, entry));
  });
  app.post(base + '/:runId/restore', ownerOnly, (req, res) => {
    const { id } = z.object({ id: idSchema }).strict().parse(req.body);
    const run = requireRun(String(req.params.runId));
    const entry = store.transaction(() => {
      const entry = requireEntry(run.id, id);
      if (entry.status === 'restored') return entry;
      if (entry.status !== 'applied' || !entry.after)
        throw error('Нет применённой замены для отмены.');
      const p = store.get(id);
      const source = sourceFor.get(id) as Source | undefined;
      if (
        !p ||
        p.archivedAt ||
        p.version < (entry.appliedVersion ?? Infinity) ||
        !same(p.images, entry.after) ||
        !source ||
        source.key !== entry.sourceKey ||
        source.hidden === 2 ||
        source.archived ||
        !source.local_images ||
        entry.previousImages.some((image) => !present(image))
      )
        throw error(
          'Фото или связь с СБИС изменились. Старые фото сохранены, но текущая галерея не перезаписана.',
        );
      updatePhotos(
        p,
        entry.previousImages,
        source,
        false,
        actor(req),
        'saby-photo-run-restore',
      );
      entry.status = 'restored';
      saveEntry.run(JSON.stringify(entry), run.id, id);
      return entry;
    });
    res.json(respond(req, run, entry));
  });
  app.post(base + '/:runId/finish', ownerOnly, (req, res) => {
    const { cancelPending } = z
      .object({ cancelPending: z.boolean().default(false) })
      .strict()
      .parse(req.body);
    const id = String(req.params.runId);
    const row = store.transaction(() => {
      const run = requireRun(id);
      const pending = entries(id).filter((e) => e.status === 'pending');
      if (pending.length && !cancelPending)
        throw error('Есть необработанные карточки.');
      for (const entry of pending) {
        entry.status = 'skipped';
        entry.reason = 'Остановлено владельцем';
        saveEntry.run(JSON.stringify(entry), id, entry.id);
      }
      if (run.status !== 'finished') {
        store.db
          .prepare("UPDATE saby_photo_runs SET status='finished' WHERE id=?")
          .run(id);
        store.audit(actor(req), 'saby-photo-run-finish', id);
      }
      return requireRun(id);
    });
    res.json({ run: describe(row) });
  });
}
