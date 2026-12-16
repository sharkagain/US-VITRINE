import { api } from './api';
import { downloadApprovedPhoto } from './admin-photo-import';
import {
  spinFramePath,
  spinMinFrames,
  spinMaxFrames,
  spinSeriesInputBytes,
  spinSeriesOutputBytes,
  type Spin360,
} from '../shared/spin360';
import type { Candidate } from './auto-product-photos';

type Feedback = (message: string) => void;
type SupplierResult = {
  state: 'disabled' | 'not-found' | 'ready';
  frames?: string[];
  photos?: Candidate[];
};
export function supplierMedia(
  sku: string,
  color: string,
  brand: string,
  signal: AbortSignal,
) {
  return api<SupplierResult>('/api/admin/internet-spin', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      sku: sku.trim(),
      color: color.trim(),
      ...(brand ? { brand } : {}),
    }),
  });
}

export async function uploadSpin(
  ordered: File[],
  signal: AbortSignal,
  setMessage: Feedback,
): Promise<Spin360> {
  const frames: string[] = [];
  const digests = new Set<string>();
  let bytes = 0;
  for (const file of ordered) {
    if (signal.aborted)
      throw new DOMException('Загрузка отменена', 'AbortError');
    setMessage(`Загружено кадров: ${frames.length} из ${ordered.length}`);
    const body = new FormData();
    body.append('image', file);
    const {
      url,
      bytes: size,
      digest,
    } = await api<{ url: string; bytes?: number; digest?: string }>(
      '/api/admin/images/spin-frame',
      {
        method: 'POST',
        body,
        signal,
      },
    );
    if (signal.aborted)
      throw new DOMException('Загрузка отменена', 'AbortError');
    if (
      !spinFramePath.test(url) ||
      frames.includes(url) ||
      (digest && digests.has(digest))
    )
      throw Error('В серии повторяется кадр или файл не распознан.');
    if (digest) digests.add(digest);
    bytes += size ?? 0;
    if (bytes > spinSeriesOutputBytes)
      throw Error('Готовая серия 360° больше 12 МБ.');
    frames.push(url);
  }
  return { kind: 'frames', frames };
}
export async function supplierFrames(
  urls: string[] | undefined,
  signal: AbortSignal,
  setMessage: Feedback,
) {
  if (!urls || urls.length < spinMinFrames || urls.length > spinMaxFrames)
    throw Error(
      'Точная серия 360° для этого артикула и цвета не найдена. Добавьте своё видео или кадры.',
    );
  let size = 0;
  const seen = new Set<string>();
  const photos: File[] = [];
  for (const url of urls) {
    setMessage(`Кадры поставщика: ${photos.length} из ${urls.length}`);
    const file = await downloadApprovedPhoto(url, signal);
    size += file.size;
    if (size > spinSeriesInputBytes)
      throw Error('Серия поставщика превышает 72 МБ.');
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
    ).join(',');
    if (seen.has(digest))
      throw Error('Серия поставщика содержит одинаковые кадры.');
    seen.add(digest);
    photos.push(file);
  }
  return photos;
}
