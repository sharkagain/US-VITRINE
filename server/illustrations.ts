import { rateLimit } from 'express-rate-limit';
import { createHash, randomUUID } from 'node:crypto';
import type { Express, RequestHandler, Request } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import type { Store } from './database';
import type { User, Product } from '../shared/types';

const endpoint = '/api/admin/products/:id/illustration';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 24, fields: 4, fieldSize: 1024, fileSize: 524288 },
}).array('frames', 24);
const version = z.coerce.number().int().positive();
function invalid(): never {
  throw Object.assign(new Error('Нужны 24 разных кадра WebP одного размера.'), {
    status: 400,
  });
}
async function validate(files: Express.Multer.File[]) {
  if (!Array.isArray(files) || files.length !== 24) invalid();
  if (files.reduce((sum, file) => sum + file.size, 0) > 4 * 1024 * 1024)
    throw Object.assign(new Error('Серия больше 4 МиБ.'), { status: 413 });
  const hashes = new Set<string>();
  let size = '';
  for (const file of files) {
    const img = sharp(file.buffer, {
      limitInputPixels: 1440000,
      failOn: 'warning',
    });
    const meta = await img.metadata().catch(invalid);
    if (
      meta.format !== 'webp' ||
      (meta.pages ?? 1) !== 1 ||
      meta.width > 1200 ||
      meta.height > 1200 ||
      meta.width < 64 ||
      meta.height < 64
    )
      invalid();
    const dims = meta.width + 'x' + meta.height;
    if (size && size !== dims) invalid();
    size = dims;
    hashes.add(
      createHash('sha256')
        .update(await img.raw().toBuffer().catch(invalid))
        .digest('hex'),
    );
  }
  if (hashes.size !== 24) invalid();
}
export function registerIllustrations(
  app: Express,
  store: Store,
  owner: RequestHandler,
  allowDemo: boolean,
  { admin, buyer }: { admin: boolean; buyer: boolean } = {
    admin: true,
    buyer: true,
  },
) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS illustration_frames(
 url TEXT PRIMARY KEY,product TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE, bytes BLOB NOT NULL);
 CREATE INDEX IF NOT EXISTS illustration_product ON illustration_frames(product);
 CREATE TRIGGER IF NOT EXISTS illustration_gc AFTER UPDATE OF data ON products
 WHEN json_extract(OLD.data,'$.illustration360') IS NOT NULL AND json_extract(NEW.data,'$.illustration360') IS NULL
 BEGIN DELETE FROM illustration_frames WHERE product=OLD.id; END;`);
  if (buyer) {
    app.use(
      '/api/illustrations',
      rateLimit({ windowMs: 60000, limit: 1200, legacyHeaders: false }),
    );
    app.get('/api/illustrations/:pack/:frame', (req, res) => {
      const url = req.path;
      const row = store.db
        .prepare('SELECT product FROM illustration_frames WHERE url=?')
        .get(url) as { product: string } | undefined;
      const p = row && store.get(row.product);
      if (
        !p ||
        !p.published ||
        p.archivedAt ||
        p.spin360 ||
        p.availability !== 'available' ||
        (p.isDemo && !allowDemo) ||
        !p.illustration360?.approved ||
        !p.illustration360.frames.includes(url)
      )
        return res.sendStatus(404);
      const frame = store.db
        .prepare('SELECT bytes FROM illustration_frames WHERE url=?')
        .get(url) as { bytes: Uint8Array };
      res
        .set('Cache-Control', 'private, no-cache')
        .type('image/webp')
        .send(Buffer.from(frame.bytes));
    });
  }
  if (!admin) return;
  app.get(endpoint + '/frames/:index', owner, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const index = String(req.params.index);
    if (!/^(?:[0-9]|1[0-9]|2[0-3])$/.test(index)) return res.sendStatus(404);
    const id = String(req.params.id);
    const p = store.get(id);
    const url = p?.illustration360?.frames[Number(index)];
    if (!p || p.archivedAt || !p.illustration360?.approved || !url)
      return res.sendStatus(404);
    const frame = store.db
      .prepare(
        'SELECT bytes FROM illustration_frames WHERE url=? AND product=?',
      )
      .get(url, id) as { bytes: Uint8Array } | undefined;
    if (!frame) return res.sendStatus(404);
    res.type('image/webp').send(Buffer.from(frame.bytes));
  });
  const save = (
    req: Request,
    expected: number,
    files?: Express.Multer.File[],
  ) =>
    store.transaction(() => {
      const id = String(req.params.id),
        p = store.get(id);
      if (
        !p ||
        p.archivedAt ||
        p.version !== expected ||
        (files &&
          (p.spin360 ||
            req.body.front === req.body.back ||
            ![req.body.front, req.body.back].every((url) =>
              p.images.includes(url),
            )))
      )
        throw Object.assign(
          new Error(
            'Карточка изменилась или уже есть серия 360°. Откройте её заново.',
          ),
          { status: 409 },
        );
      const pack = randomUUID();
      const updated: Product = {
        ...p,
        version: p.version + 1,
        updatedAt: new Date().toISOString(),
        illustration360: undefined,
      };
      store.db
        .prepare('DELETE FROM illustration_frames WHERE product=?')
        .run(id);
      if (files) {
        const total = store.db
          .prepare(
            'SELECT coalesce(sum(length(bytes)),0) AS size FROM illustration_frames',
          )
          .get() as { size: number };
        if (
          total.size + files.reduce((sum, file) => sum + file.size, 0) >
          1024 ** 3
        )
          throw Object.assign(new Error('Хранилище визуализаций заполнено.'), {
            status: 409,
          });
        const insert = store.db.prepare(
          'INSERT INTO illustration_frames(url,product,bytes) VALUES(?,?,?)',
        );
        updated.illustration360 = {
          kind: 'illustration',
          approved: true,
          frames: files.map((f, i) => {
            const url = '/api/illustrations/' + pack + '/' + i + '.webp';
            insert.run(url, id, f.buffer);
            return url;
          }),
        };
      }
      store.db
        .prepare('UPDATE products SET data=? WHERE id=?')
        .run(JSON.stringify(updated), id);
      store.audit(
        (req as Request & { identity: { user: User } }).identity.user,
        files ? 'approve_illustration' : 'remove_illustration',
        id,
        p,
      );
      return updated;
    });
  let busy = false;
  app.post(endpoint, owner, (req, res, next) => {
    if (busy)
      return res
        .status(429)
        .json({ error: 'Попробуйте ещё раз через минуту.' });
    busy = true;
    upload(req, res, async (err) => {
      try {
        if (err) throw err;
        const input = z
          .object({
            version,
            front: z.string(),
            back: z.string(),
            approved: z.literal('true'),
          })
          .strict()
          .parse(req.body);
        const files = req.files as Express.Multer.File[];
        await validate(files);
        res.json(save(req, input.version, files));
      } catch (e) {
        next(e);
      } finally {
        busy = false;
      }
    });
  });
  app.delete(endpoint, owner, (req, res) =>
    res.json(save(req, version.parse(req.body?.version))),
  );
}
