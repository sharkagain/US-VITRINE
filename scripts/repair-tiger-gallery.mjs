import { createHash } from 'node:crypto';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';

// One photo only. Never run this correction on an arbitrary uploaded image.
const sku = 'US-000392';
const previous = '/uploads/5b250f2a-abe6-45e3-9f94-d03126e42949-a3.webp';
const replacement = '/uploads/17b87220-4b19-4702-bfd3-63c662774d04-a3.webp';
const expected =
  'eaaff1155a9330c02de046a73bb24be7976362fa205c22d129a47d71a4eb6a7c';
const hash = (x) => createHash('sha256').update(x).digest('hex');
const outline = [
  [0, 960],
  [104, 869],
  [222, 569],
  [231, 569],
  [230, 916],
  [724, 916],
  [735, 570],
  [748, 570],
  [862, 869],
  [960, 960],
];
function inside(x, y) {
  let result = false;
  for (let k = 0, j = outline.length - 1; k < outline.length; j = k++) {
    const [x0, y0] = outline[j];
    const [x1, y1] = outline[k];
    if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0)
      result = !result;
  }
  return result;
}
async function repair(input) {
  if (hash(input) !== expected)
    throw Error('Исходное фото Tiger Camo изменилось; ничего не заменено.');
  const {
    data,
    info: { width, height, channels },
  } = await sharp(input)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (width !== 960 || height !== 960 || channels !== 4)
    throw Error('Неожиданный формат фото.');
  const visited = new Uint8Array(width * height);
  const stack = [];
  function visit(x, y) {
    if (x < 0 || x >= width || y < 565 || y >= height || !inside(x, y)) return;
    const pos = y * width + x;
    if (visited[pos]) return;
    const i = pos * 4;
    const low = Math.min(data[i], data[i + 1], data[i + 2]);
    const high = Math.max(data[i], data[i + 1], data[i + 2]);
    if (data[i + 3] >= 20 && (low < (y > 930 ? 75 : 164) || high - low > 9))
      return;
    visited[pos] = 1;
    stack.push(pos);
  }
  for (let x = 0; x < width; x++) visit(x, height - 1);
  for (let j = 0; j < stack.length; j++) {
    const px = stack[j];
    const x = px % width;
    const y = Math.floor(px / width);
    visit(x - 1, y);
    visit(x + 1, y);
    visit(x, y - 1);
    visit(x, y + 1);
  }
  let changed = 0;
  for (const pos of stack) {
    const i = pos * 4 + 3;
    if (data[i] > 16) changed++;
    data[i] = 0;
  }
  if (changed !== 55454)
    throw Error('Контроль размера маски не прошёл; ничего не заменено.');
  return sharp(data, { raw: { width, height, channels } })
    .webp({ lossless: true, effort: 3 })
    .toBuffer();
}
async function apply() {
  const directory = process.env.DATA_DIR || '/data';
  const name = join(directory, replacement.slice(1));
  const result = await repair(
    await readFile(join(directory, previous.slice(1))),
  );
  const db = new DatabaseSync(join(directory, 'store.sqlite'), {
    enableForeignKeyConstraints: true,
  });
  let created = false;
  function load() {
    const row = db.prepare('SELECT id,data FROM products WHERE sku=?').get(sku);
    if (!row) throw Error('Карточка Tiger Camo не найдена.');
    const product = JSON.parse(row.data);
    if (
      product.id !== row.id ||
      product.sku !== sku ||
      !Array.isArray(product.images)
    )
      throw Error('Неожиданная карточка; ничего не заменено.');
    return { row, product };
  }
  try {
    db.exec('PRAGMA busy_timeout=5000');
    if (db.prepare('PRAGMA user_version').get().user_version !== 3)
      throw Error('Неизвестная версия базы; ничего не заменено.');
    const count = (p) => p.images.filter((x) => x === previous).length;
    const current = load().product;
    if (!count(current) && !current.images.includes(replacement)) {
      console.log(
        'Tiger Camo: фото уже было заменено вручную; карточка не менялась.',
      );
      return;
    }
    try {
      await writeFile(name, result, { flag: 'wx', mode: 0o644 });
      created = true;
    } catch (e) {
      if (e.code !== 'EEXIST' || hash(await readFile(name)) !== hash(result))
        throw e;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const { row, product } = load();
      if (count(product) === 0 && product.images.includes(replacement)) {
        db.exec('COMMIT');
        console.log('Tiger Camo: исправленное фото уже на месте.');
        return;
      }
      if (count(product) !== 1 || product.images.includes(replacement))
        throw Error(
          'Фотографии менялись параллельно; карточка не перезаписана.',
        );
      const time = new Date().toISOString();
      const source =
        db
          .prepare('SELECT source FROM image_variants WHERE path=?')
          .get(previous)?.source ?? previous;
      db.prepare('INSERT OR IGNORE INTO media(path,createdAt) VALUES(?,?)').run(
        replacement,
        time,
      );
      db.prepare(
        'INSERT OR IGNORE INTO image_variants(path,source,background) VALUES(?,?,?)',
      ).run(replacement, source, 'stone');
      const replace = (x) => (x === previous ? replacement : x);
      product.images = product.images.map(replace);
      if (Array.isArray(product.modelImages))
        product.modelImages = product.modelImages.map(replace);
      product.version++;
      product.updatedAt = time;
      const change = db
        .prepare('UPDATE products SET data=? WHERE id=? AND data=?')
        .run(JSON.stringify(product), row.id, row.data);
      if (change.changes !== 1) throw Error('Карточка менялась параллельно.');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    console.log('Tiger Camo: белые просветы убраны. Исходник сохранён.');
  } catch (error) {
    if (created) await unlink(name).catch(() => undefined);
    throw error;
  } finally {
    db.close();
  }
}

export async function verifiedBack(input) {
  return hash(input) === expected ? repair(input) : undefined;
}

if (import.meta.main) {
  try {
    if (process.argv[2] === '--preview' && process.argv.length === 5) {
      await writeFile(
        process.argv[4],
        await repair(await readFile(process.argv[3])),
        { flag: 'wx' },
      );
    } else if (process.argv[2] === '--apply' && process.argv.length === 3)
      await apply();
    else throw Error('Укажите --apply или --preview INPUT OUTPUT.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
