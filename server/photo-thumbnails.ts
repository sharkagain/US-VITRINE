import type { Express } from 'express';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const CACHE_BYTES = 12 * 1024 * 1024;
const CACHE_ITEMS = 220;
const INPUT_BYTES = 16 * 1024 * 1024;
const THUMBNAIL_EDGE = 440;
const MAX_PENDING = 8;
const IMAGE_NAME = /^[a-f0-9-]+\.webp$/;

/** Derivatives share the original's public URL policy; originals never change. */
export function registerPhotoThumbnails(app: Express, uploads: string) {
  const cache = new Map<string, Buffer>();
  const pending = new Map<string, Promise<Buffer>>();
  let cacheBytes = 0;
  let queue = Promise.resolve();
  app.get('/uploads/:filename/thumbnail', async (req, res) => {
    const { filename } = req.params;
    if (!IMAGE_NAME.test(filename) || /-f360\.webp$/i.test(filename))
      return res.sendStatus(404);
    const original = `/uploads/${filename}`;
    const filepath = path.join(uploads, filename);
    try {
      const file = await stat(filepath);
      if (!file.isFile()) return res.sendStatus(404);
      res.set('X-Content-Type-Options', 'nosniff');
      if (file.size > INPUT_BYTES) return res.redirect(307, original);
      const key = `${filename}:${file.mtimeMs}:${file.size}`;
      let image = cache.get(key);
      if (image) {
        cache.delete(key);
        cache.set(key, image);
      } else {
        let job = pending.get(key);
        if (!job) {
          if (pending.size >= MAX_PENDING) return res.redirect(307, original);
          job = queue.then(async () => {
            const thumbnail = await sharp(filepath, {
              limitInputPixels: 16_000_000,
            })
              .resize(THUMBNAIL_EDGE, THUMBNAIL_EDGE, {
                fit: 'inside',
                withoutEnlargement: true,
              })
              .webp({ quality: 85, alphaQuality: 100, effort: 3 })
              .toBuffer();
            if (thumbnail.length <= CACHE_BYTES) {
              cache.set(key, thumbnail);
              cacheBytes += thumbnail.length;
              while (cacheBytes > CACHE_BYTES || cache.size > CACHE_ITEMS) {
                const oldest = cache.keys().next().value as string;
                cacheBytes -= cache.get(oldest)!.length;
                cache.delete(oldest);
              }
            }
            return thumbnail;
          });
          pending.set(key, job);
          queue = job.then(
            () => {
              pending.delete(key);
            },
            () => {
              pending.delete(key);
            },
          );
        }
        try {
          image = await job;
        } catch {
          // A legacy or damaged source remains available on the original route.
          return res.redirect(307, original);
        }
      }
      if (!res.destroyed) {
        res.set('Cache-Control', 'public, max-age=86400');
        return res.type('webp').send(image);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return res.sendStatus(404);
      return res.redirect(307, original);
    }
  });
}
