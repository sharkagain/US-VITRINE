// Called after the release backup and health checks. One image at a time.
// The application may stay online. An edit or sale wins over this scan.
import { randomUUID } from 'node:crypto';
import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { verifiedBack } from './repair-tiger-gallery.mjs';
import { inspectCutout } from '../server/cutout.ts';
import { InternalU2net } from '../server/saby/service.ts';
import {
  detectForeground,
  renderCentered,
  targetHeights,
} from '../server/photo-layout.ts';

const valid = /^\/uploads\/[a-f0-9-]+\.webp$/;
const limitInputPixels = 10_240_000;
const maxBytes = 16 * 1024 * 1024;
const unchanged = { state: 'ok' };
const review = { state: 'review' };

async function sample(bytes) {
  return sharp(bytes, { limitInputPixels })
    .resize(192, 192, { fit: 'fill' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer();
}

// On a fully opaque studio photo check the actual material against the
// prediction, before any resizing or centering. Never repaint a detail shot.
async function safePrediction(original, output) {
  const before = await sample(original);
  const after = await sample(output);
  let dark = 0;
  let lost = 0;
  let solid = 0;
  for (let i = 0; i < before.length; i += 4) {
    if (after[i + 3] >= 128) solid++;
    if (Math.min(before[i], before[i + 1], before[i + 2]) >= 168) continue;
    dark++;
    if (after[i + 3] < 60) lost++;
  }
  const pixels = before.length / 4;
  return (
    solid > pixels * 0.1 &&
    solid < pixels * 0.86 &&
    dark > solid * 0.36 &&
    lost <= dark * 0.012
  );
}

async function examine(bytes, ml, maySegment, warnings) {
  const exact = await verifiedBack(bytes);
  if (exact) return { state: 'verified', bytes: exact };
  if (warnings.includes('mask_review_required')) return review;
  const meta = await sharp(bytes, { limitInputPixels }).metadata();
  if (meta.format !== 'webp') return review;
  const assessed = await inspectCutout(bytes);
  if (assessed.changed && meta.hasAlpha)
    return { state: 'repaired', bytes: assessed.bytes };
  if (!assessed.review && !assessed.changed) return unchanged;
  if (!ml || !maySegment || meta.hasAlpha) return review;
  const prediction = await ml.process(bytes);
  if (
    ml.qualityWarnings.some((warning) =>
      ['mask_review_required', 'mask_uncertain', 'mask_coverage'].includes(
        warning,
      ),
    )
  )
    return review;
  const mask = await inspectCutout(prediction);
  if (mask.review || !(await safePrediction(bytes, mask.bytes))) return review;
  const bounds = await detectForeground(mask.bytes);
  const height = targetHeights([bounds], false)[0];
  if (!bounds || !height) return review;
  const centered = await renderCentered(mask.bytes, bounds, height);
  const final = await inspectCutout(centered);
  return final.review ? review : { state: 'segmented', bytes: final.bytes };
}

export async function scanGallery(directory, { apply = false, ml } = {}) {
  const database = join(directory, 'store.sqlite');
  await stat(database);
  const db = new DatabaseSync(database, { readOnly: !apply });
  const stats = {
    products: 0,
    photos: 0,
    changed: 0,
    review: 0,
    conflicts: 0,
    empty: 0,
  };
  const report = [];
  const cache = new Map();
  try {
    db.exec('PRAGMA busy_timeout=5000');
    if (db.prepare('PRAGMA user_version').get().user_version !== 3)
      throw Error('Нужна база магазина версии 3');
    const rows = db
      .prepare(
        "SELECT id,sku FROM products WHERE coalesce(json_extract(data,'$.isDemo'),0)=0 AND json_extract(data,'$.archivedAt') IS NULL ORDER BY sku='US-000392' DESC,sku",
      )
      .all();
    const card = db.prepare(
      'SELECT p.data FROM products p LEFT JOIN saby_groups g ON g.product_id=p.id WHERE p.id=? AND coalesce(g.hidden,0)<>2 AND coalesce(g.archived,0)=0',
    );
    const setting = db.prepare('SELECT value FROM settings WHERE key=?');
    const source = db.prepare('SELECT source FROM image_variants WHERE path=?');
    const proof = db.prepare(
      'SELECT warnings FROM photo_processing WHERE path=?',
    );
    const registered = db.prepare('SELECT 1 FROM media WHERE path=?');
    const enabled = () => setting.get('ai_internal_enabled')?.value !== '0';
    if (
      !ml &&
      apply &&
      process.env.AI_USAGE_MODE === 'internal-test' &&
      process.env.AI_SERVICE_URL
    )
      ml = new InternalU2net(process.env.AI_SERVICE_URL, enabled);

    async function prepare(image) {
      if (!valid.test(image) || !registered.get(image)) return review;
      const filename = join(directory, image.slice(1));
      const info = await stat(filename);
      if (!info.isFile() || info.size > maxBytes) return review;
      const prior = source.get(image)?.source;
      const warnings = JSON.parse(proof.get(image)?.warnings ?? '[]');
      const result = await examine(
        await readFile(filename),
        enabled() ? ml : undefined,
        !prior && !/-a[1-5]\.webp$/.test(image),
        warnings,
      );
      if (!result.bytes) return result;
      if (result.bytes.length > maxBytes) return review;
      const centered =
        result.state === 'segmented' || image.endsWith('-a5.webp');
      const target =
        '/uploads/' + randomUUID() + (centered ? '-a5.webp' : '-a3.webp');
      if (apply)
        await writeFile(join(directory, target.slice(1)), result.bytes, {
          flag: 'wx',
          mode: 0o600,
        });
      return {
        state: result.state,
        target,
        original: prior || image,
        warnings: warnings.filter((v) => v !== 'mask_review_required'),
      };
    }

    // Only keep small descriptors in memory. All files for a card are
    // prepared before acquiring SQLite's write lock.
    function commit(id, previous, p, entries) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (card.get(id)?.data !== previous) {
          db.exec('ROLLBACK');
          return false;
        }
        const now = new Date().toISOString();
        const replacements = new Map();
        for (const [image, result] of entries) {
          const key = 'gap-review:' + image;
          if (result.state === 'review') {
            db.prepare(
              'INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)',
            ).run(key, '1');
            continue;
          }
          db.prepare('DELETE FROM settings WHERE key=?').run(key);
          if (!result.target) continue;
          const { target, original, warnings } = result;
          replacements.set(image, target);
          if (cache.has(image)) continue;
          db.prepare('INSERT INTO media(path,createdAt) VALUES(?,?)').run(
            target,
            now,
          );
          db.prepare(
            "INSERT INTO image_variants(path,source,background) VALUES(?,?,'stone')",
          ).run(target, original);
          db.prepare(
            'INSERT INTO photo_processing(path,cleanup,warnings) VALUES(?,?,?)',
          ).run(target, 0.2, JSON.stringify([...warnings, 'gallery_checked']));
          db.prepare('UPDATE saby_media SET ai_path=? WHERE ai_path=?').run(
            target,
            image,
          );
          db.prepare(
            'INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)',
          ).run('gap-fixed:' + image, target);
        }
        if (replacements.size) {
          const replace = (s) => replacements.get(s) ?? s;
          p.images = p.images.map(replace);
          if (Array.isArray(p.modelImages))
            p.modelImages = p.modelImages.map(replace);
          p.version++;
          p.updatedAt = now;
          const update = db
            .prepare('UPDATE products SET data=? WHERE id=? AND data=?')
            .run(JSON.stringify(p), id, previous);
          if (update.changes !== 1) throw Error('Версия карточки изменилась');
          const audit = db
            .prepare(
              "INSERT INTO audit(actor,action,target,createdAt) VALUES(0,'check-gallery',?,?)",
            )
            .run(id, now);
          db.prepare(
            'INSERT INTO product_audit(audit_id,previous) VALUES(?,?)',
          ).run(audit.lastInsertRowid, previous);
        }
        db.exec('COMMIT');
        return true;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }

    for (const { id, sku } of rows) {
      const row = card.get(id);
      if (!row) continue;
      const p = JSON.parse(row.data);
      if (p.isDemo || p.archivedAt || p.id !== id || !Array.isArray(p.images))
        continue;
      stats.products++;
      if (!p.images.length) stats.empty++;
      const entries = new Map();
      for (const image of p.images) {
        if (entries.has(image)) continue;
        const result =
          cache.get(image) ?? (await prepare(image).catch(() => review));
        entries.set(image, result);
      }
      stats.photos += p.images.length;
      let saved = true;
      if (apply) {
        try {
          saved = commit(id, row.data, p, entries);
        } catch (error) {
          saved = false;
          console.warn('Ошибка записи', sku, error.code || error.name);
        }
        if (!saved) {
          stats.conflicts++;
          for (const [image, value] of entries) {
            if (value.target && !cache.has(image))
              await unlink(join(directory, value.target.slice(1))).catch(
                () => {},
              );
          }
          console.warn('Карточка пропущена', sku);
          continue;
        }
      }
      const paths = JSON.parse(row.data).images;
      for (const [index, path] of paths.entries()) {
        const result = entries.get(path);
        cache.set(path, result);
        if (result.target) stats.changed++;
        if (result.state === 'review') stats.review++;
        if (result.state !== 'ok' || sku === 'US-000392') {
          report.push({ sku, photo: index + 1, state: result.state });
          console.log('Фото', sku, index + 1, result.state);
        }
      }
      if (stats.products % 25 === 0)
        console.log('Проверено карточек', stats.products, 'фото', stats.photos);
    }
    return { stats, report };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const apply = process.argv[2] === '--apply';
  if (!apply && process.argv[2] !== '--check')
    throw Error('Укажите --check или --apply');
  sharp.cache(false);
  sharp.concurrency(1);
  const { stats } = await scanGallery(process.env.DATA_DIR || '/data', {
    apply,
  });
  console.log(
    'Проверка фото завершена.',
    'Товаров',
    stats.products,
    'фото',
    stats.photos,
    apply ? 'заменено' : 'возможных замен',
    stats.changed,
    'на проверку',
    stats.review,
    'без фото',
    stats.empty,
    'конфликты',
    stats.conflicts,
  );
  if (stats.conflicts) process.exitCode = 2;
}
