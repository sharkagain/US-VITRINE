import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
function isHeif(buffer: Buffer) {
  if (buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp')
    return false;
  const brands = [];
  for (
    let i = 8;
    i + 4 <= Math.min(buffer.length, buffer.readUInt32BE(0), 256);
    i += 4
  )
    brands.push(buffer.toString('ascii', i, i + 4));
  return (
    !brands.includes('avif') &&
    !brands.includes('avis') &&
    brands.some((b) =>
      [
        'heic',
        'heix',
        'hevc',
        'hevx',
        'heif',
        'heim',
        'heis',
        'mif1',
        'msf1',
      ].includes(b),
    )
  );
}
async function decodeHeif(
  buffer: Buffer,
): Promise<{ width: number; height: number; pixels: ArrayBuffer }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./heif-worker.mjs', import.meta.url), {
      workerData: buffer,
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    let received = false;
    const timer = setTimeout(() => {
      received = true;
      void worker.terminate();
      reject(new Error('Обработка HEIC заняла слишком много времени'));
    }, 45000);
    worker.once('message', async (result) => {
      received = true;
      clearTimeout(timer);
      await worker.terminate();
      if (result.error) reject(new Error(result.error));
      else resolve(result);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      if (!received) reject(new Error('Обработка HEIC прервана'));
    });
  });
}
export async function optimizeImage(buffer: Buffer, frame = false) {
  let image;
  if (isHeif(buffer)) {
    const decoded = await decodeHeif(buffer);
    image = sharp(Buffer.from(decoded.pixels), {
      raw: { width: decoded.width, height: decoded.height, channels: 4 },
    });
  } else {
    image = sharp(buffer, { limitInputPixels: 50000000, animated: false });
    const meta = await image.metadata();
    if (
      !['jpeg', 'png', 'webp', 'avif'].includes(meta.format ?? '') &&
      !(meta.format === 'heif' && meta.compression === 'av1')
    )
      throw new Error('Поддерживаются JPEG, PNG, WebP, AVIF и HEIC/HEIF');
  }
  return image
    .rotate()
    .resize({
      width: frame ? 900 : 3200,
      height: frame ? 900 : 3200,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#fff' })
    .webp({
      quality: frame ? 82 : 92,
      effort: frame ? 3 : 5,
      smartSubsample: true,
    })
    .toBuffer();
}
