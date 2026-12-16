export const spinVideoFrameCount = 24;
export const spinVideoMaxBytes = 40 * 1024 * 1024;
const videoError = () =>
  new Error(
    'Не удалось прочитать видео. Попробуйте MP4 (H.264, 1080p) или загрузите фото.',
  );
const aborted = () => new DOMException('Загрузка отменена', 'AbortError');

export function canExtractSpinVideo() {
  return (
    typeof document !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.toBlob === 'function'
  );
}

function waitVideo(
  video: HTMLVideoElement,
  event: 'loadedmetadata' | 'seeked' | 'loadeddata',
  signal: AbortSignal,
  start?: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      video.removeEventListener(event, onReady);
      video.removeEventListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onReady = () => finish();
    const onError = () => finish(videoError());
    const onAbort = () => finish(aborted());
    const timer = setTimeout(onError, 8_000);
    video.addEventListener(event, onReady);
    video.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      start?.();
    } catch {
      onError();
    }
  });
}

function encodeFrame(canvas: HTMLCanvasElement, signal: AbortSignal) {
  return new Promise<Blob | null>((resolve, reject) => {
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => reject(aborted());
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      canvas.toBlob(
        (blob) => {
          signal.removeEventListener('abort', onAbort);
          resolve(blob);
        },
        'image/jpeg',
        0.84,
      );
    } catch (error) {
      signal.removeEventListener('abort', onAbort);
      reject(error);
    }
  });
}

export async function extractSpinFrames(
  file: File,
  signal: AbortSignal,
  onFrame: (count: number) => void,
): Promise<File[]> {
  if (!canExtractSpinVideo()) throw videoError();
  if (!file.size || file.size > spinVideoMaxBytes)
    throw new Error('Выберите одно видео до 40 МБ.');
  if (!/\.(mp4|mov|webm)$/i.test(file.name))
    throw new Error('Выберите видео MP4, MOV или WebM.');
  if (signal.aborted) throw aborted();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const canvas = document.createElement('canvas');
  const url = URL.createObjectURL(file);
  const local = new AbortController();
  const stop = () => local.abort();
  signal.addEventListener('abort', stop, { once: true });
  const deadline = setTimeout(stop, 45_000);
  try {
    await waitVideo(video, 'loadedmetadata', local.signal, () => {
      video.src = url;
      video.load();
    });
    const { duration, videoWidth: width, videoHeight: height } = video;
    if (!Number.isFinite(duration) || duration < 3 || duration > 20)
      throw new Error('Длительность видео должна быть от 3 до 20 секунд.');
    if (
      !width ||
      !height ||
      width > 4096 ||
      height > 4096 ||
      width * height > 9_000_000
    )
      throw new Error('Снимите видео в 1080p или загрузите фото.');
    const ratio = Math.min(1, 900 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw videoError();
    const frames: File[] = [];
    let bytes = 0;
    for (let i = 0; i < spinVideoFrameCount; i++) {
      if (local.signal.aborted) throw aborted();
      await waitVideo(video, 'seeked', local.signal, () => {
        video.currentTime = ((i + 0.5) * duration) / spinVideoFrameCount;
      });
      if (video.readyState < 2)
        await waitVideo(video, 'loadeddata', local.signal);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const jpeg = await encodeFrame(canvas, local.signal);
      if (local.signal.aborted) throw aborted();
      if (!jpeg || jpeg.type !== 'image/jpeg') throw videoError();
      bytes += jpeg.size;
      if (bytes > 12 * 1024 * 1024)
        throw new Error(
          'Кадры заняли больше 12 МБ. Снимите видео в 1080p или загрузите фото.',
        );
      frames.push(
        new File([jpeg], String(i + 1).padStart(2, '0') + '.jpg', {
          type: 'image/jpeg',
        }),
      );
      onFrame(frames.length);
    }
    return frames;
  } catch (error) {
    if (local.signal.aborted && !signal.aborted) throw videoError();
    throw error;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', stop);
    try {
      video.removeAttribute('src');
      video.load();
    } finally {
      URL.revokeObjectURL(url);
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
