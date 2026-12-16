import { buildCategoryModel } from './category-engine.mjs';
import { encodePreviewFrames, previewFrameSize } from './encode-frames.mjs';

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
  if (!(blob instanceof Blob) || !blob.size || blob.size > 8 * 1024 * 1024)
    throw Error('Лимит исходного файла: 8 МиБ.');
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    if (width < 128 || height < 128 || width * height > 8000000)
      throw Error(
        'Изображение должно быть от 128 px по каждой стороне и не более 8 Мп.',
      );
    const ratio = Math.min(1, 1400 / Math.max(width, height));
    const canvas = new OffscreenCanvas(
      Math.round(width * ratio),
      Math.round(height * ratio),
    );
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw Error('Браузер не смог подготовить исходники.');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    } finally {
      canvas.width = canvas.height = 1;
    }
  } finally {
    bitmap.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    const { inputs, profile, confirmClosedJacket } = data;
    if (!Array.isArray(inputs) || inputs.length !== 2)
      throw Error('Нужны два исходных фото.');
    const a = await read(inputs[0]);
    const b = await read(inputs[1]);
    const model = buildCategoryModel(
      profile,
      a,
      b,
      previewFrameSize,
      confirmClosedJacket && profile === 'jacket'
        ? { sameItem: true, kind: 'closed-symmetric-short-nohood' }
        : undefined,
    );

    const frames = await encodePreviewFrames(model);
    self.postMessage({ frames, method: model.method });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error
          ? error.message
          : 'Не удалось рассчитать ракурсы.',
    });
  }
};
