import type { Express, Request } from 'express';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import type { Store } from './database';
import type { User } from '../shared/types';
import {
  galleryPhotoLimit,
  photoSuffix,
  type PhotoProgress,
} from '../shared/photo';
import { editAlpha } from './photo-edits';
import { checkedMask, inspectCutout } from './cutout';
import {
  detectForeground,
  renderCentered,
  targetHeights,
} from './photo-layout';
import { registerPhotoBatch, type PhotoBatchOptions } from './photo-batch';
import { registerSabyPhotoRuns } from './saby-photo-runs';
const imagePath = z.string().regex(/^\/uploads\/[a-f0-9-]+\.webp$/);
const whiteStudioMethod = 'white_studio_v1';
async function mayHaveStudioBackdrop(file: string) {
  try {
    const input = sharp(file, { limitInputPixels: 10_240_000 });
    const { width, height, hasAlpha } = await input.metadata();
    if (!width || !height || Math.min(width, height) < 320 || hasAlpha)
      return false;
    const { data, info } = await input
      .resize(96, 96, { fit: 'inside' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width,
      h = info.height,
      n = info.channels;
    let pale = 0,
      border = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (x && y && x !== w - 1 && y !== h - 1) continue;
        const i = (y * w + x) * n;
        const a = data[i],
          b = data[i + 1],
          c = data[i + 2];
        if (
          Math.min(a, b, c) >= 222 &&
          Math.max(a, b, c) - Math.min(a, b, c) <= 16
        )
          pale++;
        border++;
      }
    return pale >= border * 0.96;
  } catch {
    return false;
  }
}
const backgroundSchema = z.enum(['stone', 'white', 'transparent']);
const maskReviewWarnings = new Set([
  'mask_review_required',
  'mask_uncertain',
  'mask_coverage',
]);
const strokeSchema = z
  .object({
    mode: z.enum(['restore', 'erase']),
    radius: z.number().min(0.002).max(0.15),
    points: z
      .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]))
      .min(1)
      .max(200),
  })
  .strict();
export function registerBackground(
  app: Express,
  store: Store,
  url: string | undefined,
  actor: (req: Request) => User,
  batch?: PhotoBatchOptions,
) {
  if (batch) registerSabyPhotoRuns(app, store, batch.ownerOnly, actor);
  let busy = false;
  const enabled = () =>
    Boolean(url) && store.setting('ai_internal_enabled', '1') === '1';
  const filename = (image: string) =>
    path.join(store.directory, image.slice(1));
  const source = (image: string) => {
    const seen = new Set<string>();
    let current = image;
    while (!seen.has(current) && seen.size < 32) {
      seen.add(current);
      if (!store.db.prepare('SELECT path FROM media WHERE path=?').get(current))
        throw Object.assign(new Error('Фотография не найдена'), {
          status: 404,
        });
      const row = store.db
        .prepare('SELECT source FROM image_variants WHERE path=?')
        .get(current) as { source: string } | undefined;
      if (!row) return current;
      current = row.source;
    }
    throw Object.assign(new Error('Некорректная связь оригинала'), {
      status: 409,
    });
  };
  async function save(
    output: Buffer,
    original: string,
    background: 'stone' | 'white' | 'transparent',
    cleanup: number,
    warnings: string[],
    req: Request,
    centered = false,
    method?: string,
  ) {
    const meta = await sharp(output, { limitInputPixels: 16000000 }).metadata();
    if (meta.format !== 'webp') throw new Error('Маска должна сохранять alpha');
    const target = `/uploads/${randomUUID()}-${centered ? 'a5' : photoSuffix(background)}.webp`;
    await writeFile(filename(target), output, { flag: 'wx', mode: 0o600 });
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
      store.db
        .prepare(
          'INSERT INTO photo_processing(path,cleanup,warnings) VALUES(?,?,?)',
        )
        .run(
          target,
          cleanup,
          JSON.stringify(
            method === whiteStudioMethod ? [...warnings, method] : warnings,
          ),
        );
      store.audit(actor(req), 'image-process', target);
      store.db.exec('COMMIT');
    } catch (e) {
      store.db.exec('ROLLBACK');
      await unlink(filename(target));
      throw e;
    }
    return { url: target, source: original, warnings, background };
  }
  app.get('/api/admin/images/source', async (req, res) => {
    const image = imagePath.parse(req.query.image),
      original = source(image);
    const metadata = store.db
      .prepare('SELECT warnings FROM photo_processing WHERE path=?')
      .get(image) as { warnings: string } | undefined;
    res.json({
      source: original,
      maskSource: /-a5\.webp$/.test(image)
        ? (
            store.db
              .prepare('SELECT source FROM image_variants WHERE path=?')
              .get(image) as { source: string } | undefined
          )?.source
        : undefined,
      enabled: enabled(),
      usageMode: 'local',
      hasAlpha: (await sharp(filename(image)).metadata()).hasAlpha === true,
      hasMask: /-a[234]\.webp$/.test(image) && image !== original,
      warnings: metadata
        ? (JSON.parse(metadata.warnings) as string[]).filter(
            (w) => w !== whiteStudioMethod,
          )
        : [],
    });
  });
  const limiter = rateLimit({
    windowMs: 60000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Слишком много обработок. Повторите через минуту.' },
  });
  async function infer(original: string, cleanup: number, signal: AbortSignal) {
    if (!url || !enabled()) throw new Error('Processor unavailable');
    const input = await readFile(filename(original));
    if (input.length > 16 * 1024 * 1024) throw new Error('File limit');
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
    const segment = () =>
      fetch(`${url.replace(/\/$/, '')}/process/transparent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'image/webp',
          'X-Edge-Cleanup': String(cleanup),
        },
        body: new Uint8Array(input),
        signal: deadline,
      });
    let result = await segment();
    // The local worker can still be releasing the previous photo after
    // sending its bytes. Retry a busy response before keeping the original.
    for (const wait of [150, 400, 850, 1500]) {
      if (result.status !== 429) break;
      await result.body?.cancel();
      await delay(wait, undefined, { signal: deadline });
      result = await segment();
    }
    if (!result.ok || !result.body) throw new Error('Processor unavailable');
    const reader = result.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('Output limit');
      }
      chunks.push(value);
    }

    const warnings = (result.headers.get('X-Mask-Warnings') ?? '')
      .split(',')
      .filter((v) => /^[a-z_]{1,60}$/.test(v))
      .slice(0, 8);
    const output = await checkedMask(Buffer.concat(chunks), warnings);
    const method =
      result.headers.get('X-Mask-Method') === whiteStudioMethod
        ? whiteStudioMethod
        : undefined;
    return { output, warnings, method };
  }
  if (batch)
    registerPhotoBatch(
      app,
      store,
      batch,
      actor,
      async (image, req) => {
        if (busy)
          throw Object.assign(new Error('Photo processor busy'), {
            status: 429,
          });
        busy = true;
        try {
          const original = source(image);
          if (original !== image) {
            // Check legacy masks even when no new segmentation is needed.
            const mask = await readFile(filename(image));
            if (
              !/-a[234]\.webp$/.test(image) ||
              !(await sharp(mask).metadata()).hasAlpha
            )
              throw new Error('Missing reusable alpha');
            const prior = store.db
              .prepare(
                'SELECT cleanup,warnings FROM photo_processing WHERE path=?',
              )
              .get(image) as { cleanup: number; warnings: string } | undefined;
            const warnings: string[] = prior ? JSON.parse(prior.warnings) : [];
            const output = await checkedMask(mask, warnings);
            if (warnings.some((warning) => maskReviewWarnings.has(warning)))
              throw new Error('Uncertain foreground');
            return await save(
              output,
              original,
              'stone',
              prior?.cleanup ?? 0,
              warnings,
              req,
            );
          }
          const { output, warnings } = await infer(
            original,
            0.4,
            AbortSignal.timeout(45000),
          );
          return await save(output, original, 'stone', 0.4, warnings, req);
        } finally {
          busy = false;
        }
      },
      async (image) => {
        if (store.list().some((p) => p.images.includes(image))) return;
        try {
          await unlink(filename(image));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
        store.db.exec('BEGIN IMMEDIATE');
        try {
          for (const table of ['photo_processing', 'image_variants', 'media'])
            store.db.prepare(`DELETE FROM ${table} WHERE path=?`).run(image);
          store.db.exec('COMMIT');
        } catch (e) {
          store.db.exec('ROLLBACK');
          throw e;
        }
      },
    );
  async function processImages(
    images: string[],
    req: Request,
    signal: AbortSignal,
  ) {
    const results: { image: string; url?: string }[] = [];
    for (const image of images) {
      if (signal.aborted) break;
      try {
        if (!imagePath.safeParse(image).success)
          throw new Error('Unsupported source');
        const original = source(image);
        let refreshStudioCache = false;
        if (original !== image && /-a5\.webp$/.test(image)) {
          const meta = await sharp(filename(image)).metadata();
          if (meta.hasAlpha && meta.width === 1200 && meta.height === 1200) {
            const check = await inspectCutout(await readFile(filename(image)));
            const previous = store.db
              .prepare('SELECT warnings FROM photo_processing WHERE path=?')
              .get(image) as { warnings: string } | undefined;
            const cachedWarnings: string[] = previous
              ? JSON.parse(previous.warnings)
              : [];
            refreshStudioCache =
              !check.changed &&
              !check.review &&
              !cachedWarnings.some(
                (w) => w === whiteStudioMethod || w === 'mask_manually_refined',
              ) &&
              (await mayHaveStudioBackdrop(filename(original)));
            if (!check.review && !refreshStudioCache) {
              const url = check.changed
                ? (
                    await save(
                      check.bytes,
                      original,
                      'stone',
                      0.2,
                      ['sleeve_gap_cleared'],
                      req,
                      true,
                    )
                  ).url
                : image;
              results.push({ image, url });
              continue;
            }
          }
        }
        // Keep the segmentation conservative: the photo should not lose
        // fine parts simply to remove a faint edge or shadow.
        const cleanup = 0.2;
        const { output, warnings, method } = await infer(
          original,
          cleanup,
          signal,
        );
        // Keep the existing photo if this narrower method could not confirm
        // the studio backdrop. Never fall back to a different automatic crop
        // for an already-centered photo just because the user retried.
        if (refreshStudioCache && method !== whiteStudioMethod) {
          results.push({ image });
          continue;
        }
        if (warnings.some((warning) => maskReviewWarnings.has(warning))) {
          if (original === image) store.setSetting('gap-review:' + image, '1');
          throw new Error('Uncertain foreground');
        }
        const bounds = await detectForeground(output);
        const height = targetHeights([bounds], false)[0];
        if (!bounds || !height) throw new Error('Missing safe bounds');
        const centered = await renderCentered(output, bounds, height);
        if (signal.aborted) break;
        const variant = await save(
          centered,
          original,
          'stone',
          cleanup,
          warnings,
          req,
          true,
          method,
        );
        results.push({ image, url: variant.url });
      } catch {
        // A questionable crop or failed inference never replaces the upload.
        results.push({ image });
      }
    }

    return results;
  }
  if (batch) {
    const selection = '/api/admin/images/selected';
    const latest = new Map<number, PhotoProgress>();
    app.get(selection + '/:id', (req, res) => {
      const job = latest.get(actor(req).id);
      if (!job || job.id !== req.params.id)
        return res.status(404).json({ error: 'Задание не найдено.' });
      res.set('Cache-Control', 'no-store').json(job);
    });
    app.post(selection, limiter, (req, res) => {
      const { items } = z
        .object({
          items: z
            .array(
              z
                .object({
                  id: z.string().min(1).max(128),
                  version: z.number().int().positive(),
                })
                .strict(),
            )
            .min(1)
            .max(2000)
            .refine(
              (rows) => new Set(rows.map((r) => r.id)).size === rows.length,
            ),
        })
        .strict()
        .parse(req.body);
      const user = actor(req);
      const active = latest.get(user.id);
      if (active && !active.finished)
        return res.status(409).json({ error: 'Обработка уже запущена.' });
      if (busy)
        return res
          .status(429)
          .json({ error: 'Сейчас обрабатывается другое фото.' });
      if (!enabled())
        return res
          .status(503)
          .json({ error: 'Обработка фото выключена. Исходники сохранены.' });
      const job: PhotoProgress = {
        id: randomUUID(),
        total: items.length,
        done: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        finished: false,
      };
      const signal = new AbortController().signal;
      // The response can close immediately. Keep one serial worker to bound RAM.
      const run = async () => {
        for (const { id, version } of items) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          if (!store.db.isOpen) return;
          try {
            const previous = store.get(id);
            if (
              !previous ||
              previous.archivedAt ||
              previous.isDemo ||
              previous.version !== version ||
              !previous.images.length ||
              !enabled()
            ) {
              job.skipped++;
              continue;
            }
            const result = await processImages(
              [...new Set(previous.images)],
              req,
              signal,
            );
            if (!store.db.isOpen) return;
            const replacements = new Map(
              result.flatMap((r) =>
                r.url && r.url !== r.image ? [[r.image, r.url] as const] : [],
              ),
            );
            if (!replacements.size) {
              if (result.some((r) => !r.url)) job.failed++;
              else job.skipped++;
              continue;
            }
            if (store.get(id)?.version !== version || !enabled()) {
              job.skipped++;
              continue;
            }
            const images = previous.images.map(
              (path) => replacements.get(path) ?? path,
            );
            store.transaction(() => {
              batch.update(previous, images);
              store.audit(user, 'process-selected-photos', id, previous);
            });
            job.updated += previous.images.filter((path) =>
              replacements.has(path),
            ).length;
            if (result.some((r) => !r.url)) job.failed++;
          } catch {
            job.failed++;
          } finally {
            job.done++;
          }
        }
      };
      latest.set(user.id, job);
      busy = true;
      res.status(202).json(job);
      void run()
        .catch(() => {
          job.failed += job.total - job.done;
        })
        .finally(() => {
          job.finished = true;
          busy = false;
        });
    });
  }
  // One editor operation: segment each upload, find safe bounds, and save
  // only the final transparent square. ProductImage applies the graphite
  // backdrop to the centered variant in admin and storefront.
  app.post('/api/admin/images/editor-batch', limiter, async (req, res) => {
    const { images } = z
      .object({
        images: z
          .array(imagePath.or(z.string().regex(/^\/images\/[a-zA-Z0-9._-]+$/)))
          .max(galleryPhotoLimit)
          .refine((list) => new Set(list).size === list.length),
      })
      .strict()
      .parse(req.body);
    if (!images.length) return res.json({ results: [] });
    if (busy)
      return res.set('Retry-After', '2').status(429).json({
        error: 'Сейчас уже обрабатываются фотографии.',
      });

    busy = true;
    const controller = new AbortController();
    const cancel = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', cancel);
    try {
      const results = await processImages(images, req, controller.signal);
      if (!res.destroyed) res.status(201).json({ results });
    } finally {
      busy = false;
      res.off('close', cancel);
    }
  });
  app.post('/api/admin/images/process', limiter, async (req, res) => {
    const { image, background, cleanup } = z
      .object({
        image: imagePath,
        background: backgroundSchema.default('stone'),
        cleanup: z.number().min(0).max(1).default(0.4),
      })
      .strict()
      .parse(req.body);
    const original = source(image);
    if (!url || !enabled())
      return res
        .status(503)
        .json({ error: 'Локальная обработка выключена. Оригинал сохранён.' });
    if (busy)
      return res.set('Retry-After', '2').status(429).json({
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
      const { output, warnings } = await infer(
        original,
        cleanup,
        controller.signal,
      );
      if (res.destroyed) return;
      res
        .status(201)
        .json(await save(output, original, background, cleanup, warnings, req));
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
  });
  app.post('/api/admin/images/center-series', limiter, async (req, res) => {
    const { images, matchPair } = z
      .object({
        images: z
          .array(imagePath)
          .min(1)
          .max(4)
          .refine((list) => new Set(list).size === list.length),
        matchPair: z.boolean().default(true),
      })
      .strict()
      .parse(req.body);
    if (busy)
      return res
        .set('Retry-After', '2')
        .status(429)
        .json({ error: 'Обрабатывается другая фотография.' });
    busy = true;
    try {
      const unloaded = [];
      for (const image of images) {
        if (res.destroyed) return;
        try {
          if (!/-a[234]\.webp$/.test(image) || source(image) === image)
            throw new Error('mask');
          const metadata = store.db
            .prepare(
              'SELECT cleanup,warnings FROM photo_processing WHERE path=?',
            )
            .get(image) as { cleanup: number; warnings: string } | undefined;
          const warnings = metadata
            ? (JSON.parse(metadata.warnings) as string[])
            : [];
          const review = warnings.some((warning) =>
            maskReviewWarnings.has(warning),
          );
          const bounds = review
            ? undefined
            : await detectForeground(await readFile(filename(image)));
          unloaded.push({
            image,
            bounds,
            warnings,
            cleanup: metadata?.cleanup ?? 0,
          });
        } catch {
          unloaded.push({ image, bounds: undefined, warnings: [], cleanup: 0 });
        }
      }
      const heights = targetHeights(
        unloaded.map((item) => item.bounds),
        matchPair,
      );
      const results = [];
      for (const [i, item] of unloaded.entries()) {
        if (res.destroyed) return;
        const height = heights[i];
        if (!height || !item.bounds) {
          results.push({
            image: item.image,
            warning: 'Проверьте края: не удалось безопасно отцентровать фото.',
          });
          continue;
        }
        try {
          const mask = await checkedMask(
            await readFile(filename(item.image)),
            item.warnings,
          );
          if (item.warnings.includes('mask_review_required'))
            throw new Error('Uncertain foreground');
          const output = await renderCentered(mask, item.bounds, height);
          const variant = await save(
            output,
            item.image,
            'stone',
            item.cleanup,
            item.warnings,
            req,
            true,
          );
          results.push({ image: item.image, url: variant.url });
        } catch {
          results.push({
            image: item.image,
            warning: 'Не удалось подготовить кадр. Исходник сохранён.',
          });
        }
      }
      if (!res.destroyed) res.status(201).json({ results });
    } finally {
      busy = false;
    }
  });
  app.post('/api/admin/images/refine', limiter, async (req, res) => {
    const { image, background, cleanup, strokes } = z
      .object({
        image: imagePath,
        background: backgroundSchema.default('stone'),
        cleanup: z.number().min(0).max(1).default(0),
        strokes: z
          .array(strokeSchema)
          .max(80)
          .refine((v) => v.reduce((n, s) => n + s.points.length, 0) <= 8000),
      })
      .strict()
      .parse(req.body);
    const original = source(image);
    if (
      !store.db.prepare('SELECT 1 FROM image_variants WHERE path=?').get(image)
    )
      return res.status(400).json({
        error: 'Сначала удалите фон, чтобы получить редактируемую маску.',
      });
    if (busy)
      return res
        .set('Retry-After', '2')
        .status(429)
        .json({ error: 'Обрабатывается другая фотография.' });
    busy = true;
    try {
      const output = await editAlpha(
        await readFile(filename(original)),
        await readFile(filename(image)),
        cleanup,
        strokes,
      );
      const row = store.db
        .prepare('SELECT warnings FROM photo_processing WHERE path=?')
        .get(image) as { warnings: string } | undefined;
      const priorWarnings = row ? (JSON.parse(row.warnings) as string[]) : [];
      // Review flags describe the unedited automatic mask, not a seller's
      // deliberate brush corrections. Geometry is still checked separately.
      const warnings = strokes.length
        ? [
            ...priorWarnings.filter(
              (warning) => !maskReviewWarnings.has(warning),
            ),
            'mask_manually_refined',
          ]
        : priorWarnings;
      res
        .status(201)
        .json(await save(output, original, background, cleanup, warnings, req));
    } catch {
      res
        .status(400)
        .json({ error: 'Не удалось применить маску. Оригинал сохранён.' });
    } finally {
      busy = false;
    }
  });
}
