import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
const { missingPaleSubject } = await import(resolve('server/pale-cutout.ts'));

const dir = process.env.DATA_DIR ?? '/data';
const db = new DatabaseSync(join(dir, 'store.sqlite'), { readOnly: true });
const get = db.prepare('SELECT sku,data FROM products WHERE sku=?');
const list = db.prepare('SELECT sku,data FROM products');
const parent = db.prepare('SELECT source FROM image_variants WHERE path=?');
const safe = /^\/uploads\/[a-f0-9-]+\.webp$/;
function original(photo: string) {
  let name = photo;
  const checked = new Set<string>();
  while (safe.test(name) && !checked.has(name) && checked.size < 32) {
    checked.add(name);
    const row = parent.get(name);
    if (!row) return name;
    name = String(row.source);
  }
  return '';
}
type Card = {
  name: string;
  images: string[];
  published: boolean;
  isDemo: boolean;
  archivedAt?: string;
};
function render(sku: string, p: Card) {
  console.log(sku, p.published ? 'PUBLIC' : 'DRAFT');
  for (const [i, image] of p.images.entries()) {
    if (!safe.test(image)) continue;
    console.log(i + 1, image.slice(9), original(image).slice(9));
  }
}
try {
  const args = process.argv.slice(2);
  if (args.some((s) => /^US-\d{6}$/.test(s))) {
    for (const sku of args.filter((s) => /^US-\d{6}$/.test(s))) {
      const row = get.get(sku);
      if (row) render(sku, JSON.parse(String(row.data)));
    }
  } else if (args.includes('ps5')) {
    for (const row of list.all()) {
      const p = JSON.parse(String(row.data)) as Card;
      if (
        !p.isDemo &&
        !p.archivedAt &&
        /balenciaga|playstation|ps\s*5/i.test(p.name)
      ) {
        console.log(p.name);
        render(String(row.sku), p);
      }
    }
  } else if (args.includes('scan')) {
    const stats = { cards: 0, files: 0, missing: 0, maskFlags: 0, loss: 0 };
    for (const row of list.all()) {
      const p = JSON.parse(String(row.data)) as Card;
      if (p.isDemo || p.archivedAt) continue;
      stats.cards++;
      for (const [i, image] of p.images.entries()) {
        if (!safe.test(image)) continue;
        stats.files++;
        const root = original(image);
        try {
          const bytes = await readFile(join(dir, image.slice(1)));
          const flag = db
            .prepare('SELECT 1 FROM settings WHERE key=?')
            .get('gap-review:' + image);
          if (flag) stats.maskFlags++;
          if (root && root !== image) {
            const src = await readFile(join(dir, root.slice(1)));
            if (await missingPaleSubject(src, bytes)) {
              stats.loss++;
              console.log(
                'PALE',
                row.sku,
                i + 1,
                p.published ? 'PUBLIC' : 'DRAFT',
              );
            }
          }
          // Validate the image header without writing or re-encoding.
          await sharp(bytes, { limitInputPixels: 10_240_000 }).metadata();
        } catch {
          stats.missing++;
          console.log('UNREADABLE', row.sku, i + 1);
        }
      }
    }
    console.log(JSON.stringify(stats));
  } else console.log('Expected a SKU list, ps5, or scan.');
} finally {
  db.close();
}
