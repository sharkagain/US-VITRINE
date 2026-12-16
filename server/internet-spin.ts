import { validManufacturerSku } from '../shared/media-identity';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { spinMaxFrames, spinMinFrames } from '../shared/spin360';

const maxManifestBytes = 2 * 1024 * 1024;
const sku = z.string().trim().refine(validManufacturerSku);
const brand = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .refine((value) => value.toLocaleLowerCase('ru') !== 'не указан');
const color = z
  .string()
  .trim()
  .min(2)
  .max(36)
  .regex(/^[\p{L}\p{M}\p{N}\s._\/-]+$/u);
const identity = z.object({ sku, color, brand: brand.optional() });
const shoeFields = {
  brand,
  presentation: z.enum(['left-shoe', 'right-shoe', 'pair']),
};
const shoeIdentity = identity.extend(shoeFields);
const supplierTitle = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(/^[^\p{C}]+$/u);
const titleIdentity = z
  .object({ ...shoeFields, color, name: supplierTitle })
  .strict();
const query = z.union([
  shoeIdentity.strict(),
  titleIdentity,
  identity.strict(),
]);
const remote = z.string().min(1).max(1600);
const shot = z
  .object({
    angle: z.number().finite().min(0).lt(360),
    url: remote,
  })
  .strict();
const item = identity
  .extend({
    origin: z.string().min(1).max(512),
    license: z.string().trim().min(6).max(200),
    frames: z.array(shot).min(spinMinFrames).max(spinMaxFrames).optional(),
    photos: z
      .object({
        front: remote,
        back: remote.optional(),
        detail: remote.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const regularItem = item.refine((row) => !row.photos || Boolean(row.brand));
const shoeItem = item.extend({
  ...shoeFields,
  licensed: z.literal(true),
  evidence: z.literal('real-ordered'),
  aliases: z.array(supplierTitle).max(20).optional(),
});
const aliasInput = shoeIdentity.extend({
  aliases: z.array(supplierTitle).max(20).optional(),
});

const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
    .replaceAll('ё', 'е');
const canonical = (s: string) =>
  s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toUpperCase();
const exactKey = (row: z.infer<typeof query>) =>
  'presentation' in row
    ? JSON.stringify([
        'name' in row ? 'shoe-title' : 'shoe',
        canonical(row.brand),
        'name' in row ? canonical(row.name) : canonical(row.sku),
        canonical(row.color),
        row.presentation,
      ])
    : JSON.stringify([
        normalize(row.brand ?? ''),
        row.sku.toUpperCase(),
        normalize(row.color),
      ]);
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
  photos?: { role: 'front' | 'back' | 'detail'; importUrl: string }[];
};
type Modes = { spins: boolean; photos: boolean };
function completeTurn(frames: z.infer<typeof shot>[]) {
  const maxGap = (360 / frames.length) * 1.5;
  return (
    frames[0].angle === 0 &&
    frames.every(
      ({ angle }, i) =>
        i === 0 ||
        (angle > frames[i - 1].angle && angle - frames[i - 1].angle <= maxGap),
    ) &&
    360 - frames.at(-1)!.angle <= maxGap
  );
}

export function parseInternetSpins(
  text: string,
  origins: readonly string[],
  modes: Modes = { spins: true, photos: true },
) {
  const entries = new Map<string, Entry>();
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    return entries;
  }
  if (!Array.isArray(rows) || rows.length > 1000) return entries;
  const seen = new Set<string>();
  const aliasOwners = new Map<string, string | null>();
  for (const raw of rows) {
    // A bad row must not switch off the other models. A collision, even
    // with an invalid record, disqualifies this exact variant in either order.
    const isShoe = raw && typeof raw === 'object' && 'presentation' in raw;
    const parsed = (isShoe ? shoeIdentity : identity).safeParse(raw);
    if (!parsed.success) continue;
    const key = exactKey(parsed.data);
    const aliasRow = isShoe ? aliasInput.safeParse(raw) : undefined;
    if (aliasRow?.success) {
      const row = aliasRow.data;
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
    if (seen.has(key)) {
      entries.delete(key);
      continue;
    }
    seen.add(key);
    const checked = (isShoe ? shoeItem : regularItem).safeParse(raw);
    if (!checked.success) continue;
    const row = checked.data;
    try {
      const origin = new URL(row.origin);
      const valid = (u: URL) =>
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !u.port &&
        !u.search &&
        !u.hash &&
        origins.includes(u.origin) &&
        u.origin === origin.origin;
      if (!valid(origin)) continue;
      function approved(url: string) {
        const media = new URL(url);
        if (!valid(media)) throw Error('Unapproved source');
        return media.href;
      }
      const frames =
        modes.spins && row.frames && completeTurn(row.frames)
          ? row.frames.map((f) => approved(f.url))
          : [];
      const photos =
        modes.photos && row.photos
          ? (['front', 'back', 'detail'] as const).flatMap((role) => {
              const url = row.photos?.[role];
              return url ? [{ role, importUrl: approved(url) }] : [];
            })
          : [];
      if (
        (!frames.length && !photos.length) ||
        new Set(frames).size !== frames.length ||
        new Set(photos.map((p) => p.importUrl)).size !== photos.length
      )
        continue;
      const footwear = isShoe ? shoeIdentity.safeParse(row) : undefined;
      entries.set(key, {
        frames,
        origin: origin.origin,
        ...(photos.length ? { photos } : {}),
        ...(footwear?.success && row.frames && frames.length
          ? {
              shoe: {
                identity: {
                  brand: footwear.data.brand,
                  manufacturerStyle: row.sku,
                  manufacturerColor: row.color,
                  presentation: footwear.data.presentation,
                },
                licensed: true as const,
                evidence: 'real-ordered' as const,
                angles: row.frames.map((f) => f.angle),
                label: 'Фото модели' as const,
              },
            }
          : {}),
      });
    } catch {
      continue;
    }
  }
  for (const [alias, owner] of aliasOwners) {
    const entry = owner === null ? undefined : entries.get(owner);
    if (entry?.shoe) entries.set(alias, entry);
  }
  return entries;
}

export function loadInternetSpins(
  dataDir: string,
  origins: readonly string[],
  modes: Modes = { spins: true, photos: false },
) {
  if (!origins.length || (!modes.spins && !modes.photos))
    return new Map<string, Entry>();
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
      modes,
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
