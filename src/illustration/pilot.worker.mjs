import { buildSweatshirt } from './turn.mjs';

async function read(input) {
  let blob = input;
  if (typeof input === 'string') {
    const response = await fetch(input, {
      mode: 'same-origin',
      redirect: 'error',
    });
    if (!response.ok) throw Error('Исходное фото недоступно.');
    blob = await response.blob();
  }
  if (blob.size > 8 * 1024 * 1024) throw Error('Лимит исходного файла: 8 МиБ.');
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    if (width < 128 || height < 128 || width * height > 8000000)
      throw Error(
        'Изображение должно быть от 128 px по каждой стороне и не более 8 Мп.',
      );
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    const model = buildSweatshirt(
      await read(data[0]),
      await read(data[1]),
      640,
    );
    const canvas = new OffscreenCanvas(640, 640);
    const ctx = canvas.getContext('2d');
    const frames = [];
    let bytes = 0;
    for (let i = 0; i < 24; i++) {
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(model.frame(i * 15)), 640, 640),
        0,
        0,
      );
      const blob = await canvas.convertToBlob({
        type: 'image/webp',
        quality: 0.9,
      });
      bytes += blob.size;
      if (blob.type !== 'image/webp' || bytes > 12 * 1024 * 1024)
        throw Error('Локальные кадры превышают лимит или WebP недоступен.');
      frames.push(blob);
    }
    self.postMessage({ frames });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error
          ? error.message
          : 'Не удалось рассчитать ракурсы.',
    });
  }
};
