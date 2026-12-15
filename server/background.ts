import type { Express, Request } from 'express';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import type { Store } from './database';
import type { User } from '../shared/types';
const imagePath = z.string().regex(/^\/uploads\/[a-f0-9-]+\.webp$/);
export function registerBackground(
  app: Express,
  store: Store,
  url: string | undefined,
  actor: (req: Request) => User,
) {
  let busy = false;
  const enabled = () =>
    Boolean(url) && store.setting('ai_internal_enabled', '1') === '1';
  const source = (image: string) => {
    if (!store.db.prepare('SELECT path FROM media WHERE path=?').get(image))
      throw Object.assign(new Error('Фотография не найдена'), { status: 404 });
    const variant = store.db
      .prepare('SELECT source FROM image_variants WHERE path=?')
      .get(image) as { source: string } | undefined;
    return variant?.source ?? image;
  };
  app.get('/api/admin/images/source', (req, res) => {
    const original = source(imagePath.parse(req.query.image));
    res.json({
      source: original,
      enabled: enabled(),
      usageMode: 'internal-test',
    });
  });
  app.post(
    '/api/admin/images/process',
    rateLimit({
      windowMs: 60000,
      limit: 10,
      legacyHeaders: false,
      message: { error: 'Слишком много обработок. Повторите через минуту.' },
    }),
    async (req, res) => {
      const { image, background } = z
        .object({
          image: imagePath,
          background: z.enum(['white', 'transparent']),
        })
        .strict()
        .parse(req.body);
      const original = source(image);
      if (!url || !enabled())
        return res
          .status(503)
          .json({ error: 'Локальная обработка выключена. Оригинал сохранён.' });
      if (busy)
        return res.status(429).json({
          error:
            'Обрабатывается другая фотография. Повторите после её завершения.',
        });
      busy = true;
      const controller = new AbortController();
      const cancel = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on('close', cancel);
      try {
        const input = await readFile(
          path.join(store.directory, original.slice(1)),
        );
        if (input.length > 16 * 1024 * 1024) throw new Error('Photo too large');
        const result = await fetch(
          `${url.replace(/\/$/, '')}/process/${background}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'image/webp' },
            body: new Uint8Array(input),
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(45000),
            ]),
          },
        );
        if (!result.ok || !result.body)
          throw new Error('Processor unavailable');
        const chunks: Uint8Array[] = [];
        let size = 0;
        const reader = result.body.getReader();
        while (true) {
          const { value: chunk, done } = await reader.read();
          if (done) break;
          size += chunk.length;
          if (size > 16 * 1024 * 1024) {
            controller.abort();
            throw new Error('Output too large');
          }
          chunks.push(chunk);
        }
        const output = Buffer.concat(chunks);
        const meta = await sharp(output, {
          limitInputPixels: 50000000,
        }).metadata();
        if (
          meta.format !== 'webp' ||
          (background === 'transparent' && !meta.hasAlpha)
        )
          throw new Error('Invalid output');
        const target = `/uploads/${randomUUID()}-${background === 'white' ? 'a1' : 'a2'}.webp`;
        await writeFile(path.join(store.directory, target.slice(1)), output, {
          flag: 'wx',
          mode: 0o600,
        });
        try {
          store.db.exec('BEGIN IMMEDIATE');
          store.db
            .prepare('INSERT INTO media(path,createdAt) VALUES(?,?)')
            .run(target, new Date().toISOString());
          store.db
            .prepare(
              'INSERT INTO image_variants(path,source,background) VALUES(?,?,?)',
            )
            .run(target, original, background);
          store.audit(actor(req), 'image-process', target);
          store.db.exec('COMMIT');
        } catch (error) {
          store.db.exec('ROLLBACK');
          await unlink(path.join(store.directory, target.slice(1)));
          throw error;
        }
        res.status(201).json({ url: target, source: original });
      } catch {
        if (!res.destroyed)
          res.status(503).json({
            error:
              'Не удалось обработать фото. Оригинал сохранён. Попробуйте позже.',
          });
      } finally {
        busy = false;
        res.off('close', cancel);
      }
    },
  );
}
