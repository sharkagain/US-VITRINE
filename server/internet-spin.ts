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
const shoeFields = {
  brand: z.string().trim().min(1).max(80),
  presentation: z.enum(['left-shoe', 'right-shoe', 'pair']),
};
const shoeIdentity = identity.extend(shoeFields).strict();
const supplierTitle = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(/^[^\p{C}]+$/u);
const titleIdentity = z
  .object({ ...shoeFields, color, name: supplierTitle })
  .strict();
const query = z.union([shoeIdentity, titleIdentity, identity.strict()]);
const baseEntry = identity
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
  .strict();
const manifest = z
  .array(
    z.union([
      baseEntry,
      baseEntry.extend({
        ...shoeFields,
        licensed: z.literal(true),
        evidence: z.literal('real-ordered'),
        aliases: z.array(supplierTitle).max(20).optional(),
      }),
    ]),
  )
  .max(1000);

const canonical = (s: string) =>
  s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toUpperCase();
const exactKey = (row: z.infer<typeof query>) =>
  'brand' in row
    ? JSON.stringify([
        'name' in row ? 'shoe-title' : 'shoe',
        canonical(row.brand),
        'name' in row ? canonical(row.name) : canonical(row.sku),
        canonical(row.color),
        row.presentation,
      ])
    : row.sku.normalize('NFKC').toUpperCase() +
      ':' +
      row.color
        .normalize('NFKC')
        .replace(/\s+/gu, ' ')
        .toLowerCase()
        .replaceAll('ё', 'е');
type Entry = {
  frames: string[];
  origin: string;
  shoe?: {
    identity: {
      brand: string;
      manufacturerStyle: string;
      manufacturerColor: string;
      presentation: z.infer<typeof shoeIdentity>['presentation'];
    };
    licensed: true;
    evidence: 'real-ordered';
    angles: number[];
    label: 'Фото модели';
  };
};

export function parseInternetSpins(text: string, origins: readonly string[]) {
  const validated = manifest.safeParse(JSON.parse(text));
  if (!validated.success) return new Map<string, Entry>();
  const entries = new Map<string, Entry>();
  const rejected = new Set<string>();
  const aliasOwners = new Map<string, string | null>();
  for (const row of validated.data) {
    const key = exactKey(row);
    if ('brand' in row) {
      for (const name of row.aliases ?? []) {
        const alias = exactKey({
          brand: row.brand,
          color: row.color,
          presentation: row.presentation,
          name,
        });
        const owner = aliasOwners.get(alias);
        if (owner === undefined) aliasOwners.set(alias, key);
        else if (owner !== key) aliasOwners.set(alias, null);
      }
    }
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
        ...('brand' in row
          ? {
              shoe: {
                identity: {
                  brand: row.brand,
                  manufacturerStyle: row.sku,
                  manufacturerColor: row.color,
                  presentation: row.presentation,
                },
                licensed: row.licensed,
                evidence: row.evidence,
                angles: row.frames.map((f) => f.angle),
                label: 'Фото модели' as const,
              },
            }
          : {}),
      });
    } catch {
      rejected.add(key);
    }
  }
  for (const [alias, owner] of aliasOwners) {
    const entry = owner === null ? undefined : entries.get(owner);
    if (entry) entries.set(alias, entry);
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
      const parsed = query.safeParse(req.body);
      if (!parsed.success)
        return res.status(400).json({
          error:
            'Нужны артикул производителя или точное название, а также цвет.',
        });
      if (!catalogue.size) return res.json({ state: 'disabled' });
      const found = catalogue.get(exactKey(parsed.data));
      if (!found) return res.json({ state: 'not-found' });
      // This only returns approved metadata; it never fetches a remote file.
      return res.json({ state: 'ready', ...found });
    },
  );
}
