import { parentPort, workerData } from 'node:worker_threads';
import libheif from 'libheif-js/wasm-bundle.js';
try {
  const images = new libheif.HeifDecoder().decode(workerData);
  const image = images.find((image) => image.is_primary()) ?? images[0];
  if (!image) throw new Error('В файле нет изображения');
  const width = image.get_width(),
    height = image.get_height();
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 50000000
  )
    throw new Error('Фото должно быть не более 50 мегапикселей');
  const data = new Uint8ClampedArray(width * height * 4);
  const result = await new Promise((resolve) =>
    image.display({ data, width, height }, resolve),
  );
  if (!result) throw new Error('Не удалось декодировать HEIC/HEIF');
  parentPort.postMessage({ width, height, pixels: data.buffer }, [data.buffer]);
} catch (error) {
  parentPort.postMessage({
    error: error instanceof Error ? error.message : 'Ошибка HEIC/HEIF',
  });
}
