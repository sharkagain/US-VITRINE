import sharp from 'sharp';
import type { BrushStroke } from '../shared/photo';
// All edits alter alpha only. RGB always comes from the immutable, pre-segmentation source.
export async function editAlpha(
  original: Buffer,
  segmented: Buffer,
  cleanup: number,
  strokes: BrushStroke[],
) {
  const source = sharp(original, { limitInputPixels: 16000000 }).rotate();
  const meta = await source.metadata();
  const size = await sharp(segmented, {
    limitInputPixels: 16000000,
  }).metadata();
  if (
    !meta.width ||
    !meta.height ||
    meta.width !== size.width ||
    meta.height !== size.height
  )
    throw new Error('Несовместимая маска');
  const { data, info } = size.hasAlpha
    ? await sharp(segmented)
        .extractChannel('alpha')
        .raw()
        .toBuffer({ resolveWithObject: true })
    : {
        data: Buffer.alloc(meta.width * meta.height, 255),
        info: { width: meta.width, height: meta.height },
      };
  const lut = Buffer.from(
    Array.from({ length: 256 }, (_, i) =>
      Math.round(255 * Math.pow(i / 255, 1 + cleanup * 0.45)),
    ),
  );
  for (let i = 0; i < data.length; i++) data[i] = lut[data[i]];
  const w = info.width,
    h = info.height,
    scale = Math.max(w, h);
  const shapes = strokes
    .map((stroke) => {
      const color = stroke.mode === 'restore' ? 'white' : 'black',
        r = stroke.radius * scale;
      const [first, ...rest] = stroke.points;
      return `<path d="M${first[0] * w} ${first[1] * h} ${rest.map((p) => `L${p[0] * w} ${p[1] * h}`).join(' ')}" stroke="${color}" stroke-width="${r * 2}" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="${first[0] * w}" cy="${first[1] * h}" r="${r}" fill="${color}"/>`;
    })
    .join('');
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${shapes}</svg>`,
  );
  const alpha = await sharp(data, { raw: { width: w, height: h, channels: 1 } })
    .composite(strokes.length ? [{ input: svg }] : [])
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer();
  const rgb = await source.toColourspace('srgb').removeAlpha().raw().toBuffer();
  return sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .joinChannel(alpha, { raw: { width: w, height: h, channels: 1 } })
    .webp({ quality: 92, alphaQuality: 100, effort: 4, smartSubsample: true })
    .toBuffer();
}
