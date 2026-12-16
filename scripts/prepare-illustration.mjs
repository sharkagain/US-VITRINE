import { createHash } from 'node:crypto';
import {
  readFile,
  mkdir,
  writeFile,
  mkdtemp,
  rename,
  rm,
} from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import sharp from 'sharp';
import { buildCategoryModel } from '../src/illustration/category-engine.mjs';
import { shapeProfiles } from '../src/illustration/profile-catalog.mjs';
import { makePreviewCacheKey } from '../src/illustration/preview-cache.mjs';

const version = 'astra-category-pilot-v1';
const count = 24;
const size = 640;
const maxInput = 8 * 1024 * 1024;
const maxOutput = 12 * 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const normalize = (value) =>
  value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const validCode = (code) =>
  /^[\p{L}\p{N}][\p{L}\p{N}./_-]{3,63}$/u.test(code) &&
  /\d/u.test(code) &&
  !/^(?:us[-_./]?\d+|x\d+|\d{13})$/i.test(code);

async function makePng(path) {
  const bytes = await readFile(path);
  if (!bytes.length || bytes.length > maxInput)
    throw new Error('Входной файл больше 8 МиБ.');
  const opts = { limitInputPixels: 8_000_000, failOn: 'error' };
  const meta = await sharp(bytes, opts).metadata();
  if (!meta.hasAlpha)
    throw new Error('Сначала подготовьте прозрачную маску, не белую подложку.');
  const png = await sharp(bytes, opts)
    .toColourspace('srgb')
    .ensureAlpha()
    .resize({
      width: 1400,
      height: 1400,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
  const { data, info } = await sharp(png, opts)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (
    info.channels !== 4 ||
    data.every((alpha, i) => i % 4 !== 3 || alpha >= 250)
  )
    throw new Error('В маске нет прозрачности.');
  return {
    bytes,
    raw: { data, width: info.width, height: info.height },
    png,
    digest: hash(bytes),
  };
}

async function verified(dir, address) {
  try {
    const saved = JSON.parse(
      await readFile(join(dir, 'manifest.json'), 'utf8'),
    );
    if (
      saved.version !== version ||
      saved.cacheKey !== address ||
      saved.kind !== 'illustration' ||
      saved.frameSize !== size ||
      saved.frames?.length !== count
    )
      return null;
    let bytes = 0;
    const hashes = new Set();
    for (let i = 0; i < count; i++) {
      const expected = String(i).padStart(2, '0') + '.webp',
        row = saved.frames[i];
      if (
        row.file !== expected ||
        row.angle !== i * 15 ||
        hashes.has(row.sha256)
      )
        return null;
      const image = await readFile(join(dir, expected));
      if (
        image.length !== row.bytes ||
        hash(image) !== row.sha256 ||
        image.subarray(8, 12).toString() !== 'WEBP'
      )
        return null;
      bytes += image.length;
      hashes.add(row.sha256);
    }
    return bytes <= maxOutput ? saved : null;
  } catch {
    return null;
  }
}

/** Private pre-render; no catalog writes, provider requests, or buyer-side inference. */
export async function prepareIllustration({
  dir,
  front,
  back,
  brand = '',
  manufacturerCode = '',
  color = '',
  profile,
  surface = 'white',
  confirmClosedJacket = false,
  confirmManufacturerCode = false,
}) {
  if (!shapeProfiles.includes(profile) || profile === 'shoe')
    throw new Error('Для этой категории нужны реальные кадры или галерея.');
  if (profile === 'jacket' && !confirmClosedJacket)
    throw Error('Нужно подтвердить тип куртки.');
  if (!['white', 'transparent'].includes(surface))
    throw new Error('Неизвестный фон.');
  const path = resolve(dir);
  await mkdir(path, { recursive: true });
  const a = await makePng(front),
    b = await makePng(back);
  if (a.digest === b.digest) throw new Error('Переднее и заднее фото совпали.');
  const normalized = {
    brand: normalize(brand),
    code: normalize(manufacturerCode),
    color: normalize(color),
  };
  const inputs = [a.digest, b.digest];
  const address = await makePreviewCacheKey(
    {
      brand: normalized.brand,
      manufacturerCode: normalized.code,
      manufacturerVerified:
        confirmManufacturerCode && validCode(normalized.code),
      color: normalized.color,
      category: profile,
      algorithmVersion: version + '-' + surface,
    },
    [a.png, b.png],
    { originals: [a.bytes, b.bytes] },
  );
  const final = address ? join(path, address) : null;
  if (final) {
    const previous = await verified(final, address);
    if (previous) return { cache: 'hit', directory: final, manifest: previous };
  }
  const tmp = await mkdtemp(join(path, '.render-'));
  let keep = false;
  try {
    const model = buildCategoryModel(
      profile,
      a.raw,
      b.raw,
      size,
      confirmClosedJacket
        ? { sameItem: true, kind: 'closed-symmetric-short-nohood' }
        : undefined,
    );
    const frames = [],
      seen = new Set();
    let total = 0;
    for (let i = 0; i < count; i++) {
      const rgba = model.frame(i * 15, true);
      if (
        rgba.length !== size * size * 4 ||
        !rgba.some((v, j) => j % 4 === 3 && v === 0)
      )
        throw new Error('Рендер вернул непрозрачный или неполный ракурс.');
      let frame = sharp(Buffer.from(rgba), {
        raw: { width: size, height: size, channels: 4 },
      });
      if (surface === 'white') frame = frame.flatten({ background: '#ffffff' });
      const bytes = await frame.webp({ quality: 88 }).toBuffer();
      const sha256 = hash(bytes);
      total += bytes.length;
      if (seen.has(sha256) || total > maxOutput)
        throw new Error('Повтор кадра или общий объём больше 12 МиБ.');
      seen.add(sha256);
      const file = String(i).padStart(2, '0') + '.webp';
      await writeFile(join(tmp, file), bytes);
      frames.push({ angle: i * 15, file, bytes: bytes.length, sha256 });
    }
    const manifest = {
      kind: 'illustration',
      label: '3D-визуализация · Боковые стороны приблизительные',
      approved: false,
      version,
      profile,
      surface,
      frameSize: size,
      inputs,
      cacheKey: address,
      frames,
    };
    await writeFile(
      join(tmp, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
    );
    if (final) {
      // If another job populated the same verified key, reuse its package.
      try {
        await rename(tmp, final);
        keep = true;
        return { cache: 'stored', directory: final, manifest };
      } catch (error) {
        const previous = await verified(final, address);
        if (previous)
          return { cache: 'hit', directory: final, manifest: previous };
        if (!['ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error;
      }
    }
    const standalone = join(
      path,
      'preview-' + basename(tmp).slice('.render-'.length),
    );
    await rename(tmp, standalone);
    keep = true;
    return {
      cache: address
        ? 'uncached-corrupt-existing'
        : 'uncached-unverified-identity',
      directory: standalone,
      manifest,
    };
  } finally {
    if (!keep) await rm(tmp, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'prepare-illustration.mjs'
) {
  const [
    dir,
    front,
    back,
    profile,
    brand,
    manufacturerCode,
    color,
    surface,
    ...confirm
  ] = process.argv.slice(2);
  if (!dir || !front || !back || !profile) {
    console.error(
      'Usage: node scripts/prepare-illustration.mjs outdir front back profile brand manufacturerCode color [white|transparent] [confirm-closed-jacket] [confirm-manufacturer-code]',
    );
    process.exitCode = 2;
  } else
    prepareIllustration({
      dir,
      front,
      back,
      profile,
      brand,
      manufacturerCode,
      color,
      surface,
      confirmClosedJacket: confirm.includes('confirm-closed-jacket'),
      confirmManufacturerCode: confirm.includes('confirm-manufacturer-code'),
    })
      .then(({ cache, directory, manifest }) =>
        console.log(
          JSON.stringify({
            cache,
            directory,
            frames: manifest.frames.length,
            bytes: manifest.frames.reduce((t, f) => t + f.bytes, 0),
          }),
        ),
      )
      .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
      });
}
