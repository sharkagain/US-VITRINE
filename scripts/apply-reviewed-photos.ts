import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { Store } from '../server/database';
import type { Product } from '../shared/types';
import {
  detectForeground,
  renderCentered,
  targetHeights,
} from '../server/photo-layout';

const url = z.string().regex(/^\/uploads\/[a-f0-9-]+\.webp$/);
const job = z
  .object({
    sku: z.string().regex(/^US-\d{6}$/),
    index: z.number().int().min(0).max(7),
    expected: url,
    source: url.optional(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    width: z.number().int().min(70).max(3200),
    height: z.number().int().min(70).max(3200),
    mode: z.enum(['silhouette', 'erase']).default('silhouette'),
    polygons: z
      .array(
        z
          .string()
          .regex(/^[A-Za-z0-9+/]+={0,2}$/)
          .max(22000),
      )
      .min(1)
      .max(8)
      .optional(),
    alphaPatch: z
      .object({
        bbox: z.tuple([
          z.number().int(),
          z.number().int(),
          z.number().int(),
          z.number().int(),
        ]),
        mask: z
          .string()
          .regex(/^[A-Za-z0-9+/]+={0,2}$/)
          .max(90000),
      })
      .strict()
      .optional(),
  })
  .strict();

function points(s: string, width: number, height: number) {
  const b = Buffer.from(s, 'base64');
  if (b.length % 4 || b.length < 12 || b.length > 9600)
    throw Error('Некорректный контур.');
  const xy: string[] = [];
  let x = 0,
    y = 0;
  for (let i = 0; i < b.length; i += 4) {
    x += b.readInt16LE(i);
    y += b.readInt16LE(i + 2);
    if (x < 0 || y < 0 || x > width || y > height)
      throw Error('Контур выходит за кадр.');
    xy.push(x + ',' + y);
  }
  return xy.join(' ');
}

async function render(input: Buffer, j: z.infer<typeof job>) {
  const { width: w, height: h } = j;
  const engine = sharp(input, { limitInputPixels: 10_240_000 });
  const m = await engine.metadata();
  if (m.width !== w || m.height !== h)
    throw Error('Размер кадра изменился: ' + j.sku);
  const data = await engine
    .ensureAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer();
  if (j.alphaPatch) {
    if (j.mode !== 'erase' || j.polygons) throw Error('Неверный тип коррекции');
    const [x0, y0, x1, y1] = j.alphaPatch.bbox;
    const count = (x1 - x0) * (y1 - y0);
    if (x0 < 0 || y0 < 0 || x1 > w || y1 > h || x0 >= x1 || y0 >= y1)
      throw Error('Коррекция выходит за кадр');
    const m = inflateSync(Buffer.from(j.alphaPatch.mask, 'base64'), {
      maxOutputLength: count,
    });
    if (m.length !== count) throw Error('Размер коррекции не совпал');
    let n = 0,
      changed = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const a = (y * w + x) * 4 + 3,
          next = Math.min(data[a], m[n++]);
        if (next !== data[a]) changed++;
        data[a] = next;
      }
    if (changed < 100 || changed > w * h * 0.35)
      throw Error('Неожиданный размер коррекции');
    return sharp(data, { raw: { width: w, height: h, channels: 4 } })
      .webp({ lossless: true, effort: 2 })
      .toBuffer();
  }
  if (!j.polygons) throw Error('Нет проверенного контура');
  const shapes = j.polygons
    .map((p) => '<polygon fill="white" points="' + points(p, w, h) + '"/>')
    .join('');
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '">' +
      shapes +
      '</svg>',
  );
  const alpha = await sharp(svg).extractChannel('alpha').raw().toBuffer();
  let edits = 0;
  for (let i = 0; i < alpha.length; i++) {
    const at = i * 4 + 3,
      before = data[at];
    data[at] =
      j.mode === 'erase'
        ? Math.round((before * (255 - alpha[i])) / 255)
        : Math.min(before, alpha[i]);
    if (before !== data[at]) edits++;
  }
  if (edits < 100 || edits > alpha.length * 0.9)
    throw Error('Неожиданный размер коррекции: ' + j.sku);
  const rgba = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .webp({ lossless: true, effort: 2 })
    .toBuffer();
  if (j.mode === 'erase') return rgba;
  const bounds = await detectForeground(rgba);
  const height = targetHeights([bounds], false)[0];
  if (!bounds || !height) throw Error('Нет целого контура: ' + j.sku);
  return renderCentered(rgba, bounds, height);
}

async function main() {
  if (process.argv[2] !== '--apply') throw Error('Нужен явный флаг --apply.');
  const encoded = readFileSync(0, 'utf8').trim();
  if (encoded.length > 128_000) throw Error('Список фото слишком длинный.');
  const jobs = z
    .array(job)
    .min(1)
    .max(50)
    .parse(
      JSON.parse(
        inflateSync(Buffer.from(encoded, 'base64'), {
          maxOutputLength: 1_000_000,
        }).toString(),
      ),
    );
  if (new Set(jobs.map((j) => j.sku + ':' + j.index)).size !== jobs.length)
    throw Error('Указан повторный слот.');
  const store = new Store(process.env.DATA_DIR || '/data'),
    db = store.db;
  const media = db.prepare('SELECT path FROM media WHERE path=?');
  const get = db.prepare('SELECT data FROM products WHERE sku=?');
  const ancestor = db.prepare('SELECT source FROM image_variants WHERE path=?');
  const file = (uri: string) => path.join(store.directory, uri.slice(1));
  const created: string[] = [];
  try {
    const prepared: {
      j: z.infer<typeof job>;
      p: Product;
      memo: string;
      root: string;
      bytes: Buffer;
    }[] = [];
    for (const j of jobs) {
      const row = get.get(j.sku);
      const p: Product | undefined = row
        ? JSON.parse(String(row.data))
        : undefined;
      if (!p || p.isDemo || p.archivedAt)
        throw Error('Карточка недоступна: ' + j.sku);
      const memo = 'reviewed-gallery:' + j.sku + ':' + j.index + ':' + j.digest;
      const previous = store.setting(memo);
      if (previous && p.images[j.index] === previous) continue;
      if (p.images[j.index] !== j.expected)
        throw Error('Кадр изменился: ' + j.sku + ' №' + (j.index + 1));
      let root = j.expected;
      const seen = new Set<string>();
      while (!seen.has(root) && seen.size < 32) {
        seen.add(root);
        const next = ancestor.get(root);
        if (!next) break;
        root = url.parse(next.source);
      }
      if (
        (j.mode !== 'erase' && root !== j.source) ||
        (j.source !== undefined && root !== j.source) ||
        !media.get(root) ||
        !media.get(j.expected)
      )
        throw Error('Связь с исходником не подтверждена: ' + j.sku);
      const input = readFileSync(file(j.mode === 'erase' ? j.expected : root));
      if (createHash('sha256').update(input).digest('hex') !== j.digest)
        throw Error('Файл отличается от проверенного: ' + j.sku);
      prepared.push({ j, p, memo, root, bytes: await render(input, j) });
    }
    store.transaction(() => {
      const byId = new Map<
        string,
        {
          p: (typeof prepared)[number]['p'];
          images: string[];
          modelImages: string[];
        }
      >();
      for (const { j, p, memo, root, bytes } of prepared) {
        const current = store.get(p.id);
        if (
          !current ||
          current.version !== p.version ||
          current.images[j.index] !== j.expected
        )
          throw Error('Кто-то изменил карточку во время обработки: ' + j.sku);
        const plan = byId.get(p.id) ?? {
          p,
          images: [...p.images],
          modelImages: [...(p.modelImages ?? [])],
        };
        const next =
          '/uploads/' +
          randomUUID() +
          (j.mode === 'erase' ? '-a3.webp' : '-a5.webp');
        writeFileSync(file(next), bytes, { flag: 'wx', mode: 0o600 });
        created.push(file(next));
        db.prepare('INSERT INTO media(path,createdAt) VALUES(?,?)').run(
          next,
          new Date().toISOString(),
        );
        db.prepare(
          "INSERT INTO image_variants(path,source,background) VALUES(?,?,'stone')",
        ).run(next, root);
        if (
          plan.modelImages.includes(j.expected) ||
          plan.modelImages.includes(root)
        )
          plan.modelImages.push(next);
        plan.images[j.index] = next;
        byId.set(p.id, plan);
        store.setSetting(memo, next);
      }
      for (const { p, images, modelImages } of byId.values()) {
        store.write({ ...p, images, modelImages }, p.id, p.version);
        db.prepare(
          'UPDATE saby_groups SET local_images=1 WHERE product_id=?',
        ).run(p.id);
        store.audit(
          { id: 0, first_name: 'VPS maintenance' },
          'reviewed-gallery',
          p.id,
          p,
        );
      }
    });
    console.log('Готово: заменено проверенных кадров:', prepared.length);
  } catch (e) {
    for (const name of created) unlinkSync(name);
    throw e;
  } finally {
    store.close();
  }
}
await main();
