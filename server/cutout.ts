import { broadTranslucency } from './opacity';
import sharp from 'sharp';
import { clearGaps, inspectGaps } from './gap-map';
import type { Store } from './database';

const limits = { limitInputPixels: 10_240_000 };
const reviewKey = 'gap-review:';

export function markedPhotos(store: Store) {
  return new Set(
    store.db
      .prepare("SELECT key FROM settings WHERE key GLOB 'gap-review:*'")
      .all()
      .map((row) => String(row.key).slice(reviewKey.length)),
  );
}

async function probe(bytes: Buffer, editor: boolean) {
  const { data, info } = await sharp(bytes, limits)
    .resize(400, 400, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (editor && broadTranslucency(data, info.width, info.height))
    return {
      review: true,
      repair: false,
      start: new Int32Array(0),
      rows: info.height,
    };
  const result = inspectGaps(data, info.width, info.height);
  return { ...result, rows: info.height };
}

// An assessment never modifies its input. Preserve the exact existing bytes
// unless two passes agree on a bounded, unambiguous change to alpha.
export async function inspectCutout(bytes: Buffer, editor = false) {
  const keep = { bytes, changed: false, review: false };
  const reject = { ...keep, review: true };
  const map = await probe(bytes, editor);
  if (map.review) return reject;
  if (!map.repair) return keep;
  const { data, info } = await sharp(bytes, limits)
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const { removed, total } = clearGaps(
    data,
    width,
    height,
    map.start,
    map.rows,
  );
  if (removed < 5 || removed > total * 0.18) return reject;
  const output = await sharp(data, { raw: { width, height, channels: 4 } })
    .webp({ lossless: true, effort: 2 })
    .toBuffer();
  const after = await probe(output, editor);
  if (after.review || after.repair) return reject;
  return { bytes: output, changed: true, review: false };
}

export async function checkedMask(
  input: Buffer,
  warnings: string[],
  editor = false,
) {
  if (warnings.includes('mask_review_required')) return input;
  const result = await inspectCutout(input, editor);
  if (result.review) warnings.push('mask_review_required');
  if (result.changed) warnings.push('sleeve_gap_cleared');
  return result.bytes;
}
