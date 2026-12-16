import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { spinMaxFrames, spinMinFrames } from '../shared/spin360';

const maxManifestBytes = 2 * 1024 * 1024;
const sku = z
  .string()
  .trim()
  .min(4)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/)
  .refine((value) => /\d/.test(value) && !/^US-\d+$/i.test(value));
const color = z
  .string()
  .trim()
  .min(2)
  .max(36)
  .regex(/^[\p{L}\p{M}\p{N}\s._\/-]+$/u);
const identity = z.object({ sku, color });
const manifest = z
  .array(
    identity
      .extend({
        origin: z.string().max(512),
        license: z.string().trim().min(6).max(200),
        frames: z
          .array(
            z
              .object({
                angle: z.number().finite().min(0).lt(360),
                url: z.string().max(1600),
              })
              .strict(),
          )
          .min(spinMinFrames)
          .max(spinMaxFrames),
      })
      .strict(),
  )
  .max(1000);

const exactKey = (row: z.infer<typeof identity>) =>
  row.sku.normalize('NFKC').toUpperCase() +
  ':' +
  row.color
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .toLowerCase()
    .replaceAll('ё', 'е');
type Entry = { frames: string[]; origin: string };

export function parseInternetSpins(text: string, origins: readonly string[]) {
  const validated = manifest.safeParse(JSON.parse(text));
  if (!validated.success) return new Map<string, Entry>();
  const entries = new Map<string, Entry>();
  const rejected = new Set<string>();
  for (const row of validated.data) {
    const key = exactKey(row);
    if (rejected.has(key) || entries.has(key)) {
      entries.delete(key);
      rejected.add(key);
      continue;
    }
    const maxGap = (360 / row.frames.length) * 1.5;
    const validAngles =
      row.frames[0].angle === 0 &&
      row.frames.every(
        ({ angle }, i) =>
          i === 0 ||
          (angle > row.frames[i - 1].angle &&
            angle - row.frames[i - 1].angle <= maxGap),
      ) &&
      360 - row.frames.at(-1)!.angle <= maxGap;
    if (!validAngles) {
      rejected.add(key);
      continue;
    }
    try {
      const urls = row.frames.map(({ url }) => new URL(url));
      const origin = new URL(row.origin);
      const valid = (u: URL) =>
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !u.port &&
        !u.search &&
        !u.hash &&
        origins.includes(u.origin);
      if (
        !valid(origin) ||
        urls.some((u) => !valid(u) || u.origin !== origin.origin) ||
        new Set(urls.map((u) => u.pathname)).size !== urls.length
      ) {
        rejected.add(key);
        continue;
      }
      entries.set(key, {
        frames: urls.map((u) => u.href),
        origin: origin.origin,
      });
    } catch {
      rejected.add(key);
    }
  }
  return entries;
}

export function loadInternetSpins(dataDir: string, origins: readonly string[]) {
  if (!origins.length) return new Map<string, Entry>();
  let file: number | undefined;
  try {
    file = openSync(
      join(dataDir, 'authorized-spins.json'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(file);
    if (!info.isFile() || info.size > maxManifestBytes)
      return new Map<string, Entry>();
    const buffer = Buffer.alloc(info.size + 1);
    // Read one byte beyond the observed size; a changing file is not accepted.
    const count = readSync(file, buffer, 0, buffer.length, 0);
    if (count !== info.size) return new Map<string, Entry>();
    return parseInternetSpins(
      buffer.subarray(0, count).toString('utf8'),
      origins,
    );
  } catch {
    return new Map<string, Entry>();
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

export function registerInternetSpins(
  app: Express,
  catalogue: ReadonlyMap<string, Entry>,
) {
  app.post(
    '/api/admin/internet-spin',
    rateLimit({
      windowMs: 60_000,
      limit: 10,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
    }),
    (req, res) => {
      res.set('Cache-Control', 'no-store');
      const parsed = identity.strict().safeParse(req.body);
      if (!parsed.success)
        return res
          .status(400)
          .json({ error: 'Нужны артикул производителя и точный цвет.' });
      if (!catalogue.size) return res.json({ state: 'disabled' });
      const found = catalogue.get(exactKey(parsed.data));
      if (!found) return res.json({ state: 'not-found' });
      // This only returns approved metadata; it never fetches a remote file.
      return res.json({ state: 'ready', ...found });
    },
  );
}
