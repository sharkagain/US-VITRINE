export const previewFrameCount = 24;
export const previewFrameSize = 640;
export const previewByteLimit = 12 * 1024 * 1024;

export async function encodePreviewFrames(model) {
  const size = previewFrameSize;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Браузер не смог открыть локальный рендер.');
  const frames = [];
  const seen = new Set();
  let bytes = 0;
  try {
    for (let i = 0; i < previewFrameCount; i++) {
      const rgba = model.frame(i * 15, true);
      if (
        !(rgba instanceof Uint8ClampedArray) ||
        rgba.length !== size * size * 4
      )
        throw Error('Модель вернула неполный ракурс.');
      ctx.putImageData(new ImageData(rgba, size, size), 0, 0);
      const blob = await canvas.convertToBlob({
        type: 'image/webp',
        quality: 0.88,
      });
      bytes += blob.size;
      if (blob.type !== 'image/webp' || !blob.size || bytes > previewByteLimit)
        throw Error('Локальные кадры превышают лимит или WebP недоступен.');
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()),
      );
      const hash = Array.from(digest).join(',');
      if (seen.has(hash))
        throw Error(
          'Некоторые расчётные ракурсы совпали. Оставьте настоящие фото.',
        );
      seen.add(hash);
      frames.push(blob);
    }
    return frames;
  } finally {
    canvas.width = canvas.height = 1;
  }
}
