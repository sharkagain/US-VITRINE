import { api } from '../api';
import { downloadApprovedPhoto } from '../admin-photo-import';
import { spinSeriesInputBytes, type Spin360 } from '../../shared/spin360';
import { chooseShoeAction, matchesShoeSource } from './shoe-profile';

export type Presentation = 'left-shoe' | 'right-shoe' | 'pair';
export function skuInName(name: string) {
  const codes =
    name
      .match(/\b(?=[a-z\d-]*\d)[a-z\d-]{5,}\b/gi)
      ?.filter((part) => /[a-z]/i.test(part) && !/^US-\d+$/i.test(part)) ?? [];
  return codes.length === 1 ? codes[0] : '';
}
export async function fetchShoe(
  query: {
    sku?: string;
    name?: string;
    color: string;
    brand: string;
    presentation: Presentation;
  },
  signal: AbortSignal,
  progress: (value: string) => void,
): Promise<Spin360 | null> {
  const item = {
    manufacturerStyle: query.sku ?? '',
    manufacturerColor: query.color,
    brand: query.brand,
    presentation: query.presentation,
  };
  const result = await api<{
    state: string;
    frames?: string[];
    shoe?: {
      identity: typeof item;
      licensed: boolean;
      evidence: 'real-ordered';
      angles: number[];
      label: string;
    };
  }>('/api/admin/internet-spin', {
    method: 'POST',
    signal,
    body: JSON.stringify(query),
  });
  const { shoe, frames } = result;
  if (
    result.state !== 'ready' ||
    !shoe ||
    shoe.label !== 'Фото модели' ||
    !Array.isArray(frames) ||
    !Array.isArray(shoe.angles) ||
    shoe.angles.length !== frames.length ||
    new Set(frames).size !== frames.length
  )
    return null;
  if (!query.sku && query.name)
    item.manufacturerStyle = shoe.identity.manufacturerStyle;
  const validate = (urls: string[]) =>
    chooseShoeAction(item, false, {
      ...shoe,
      frames: urls.map((localPath, i) => ({
        localPath,
        angle: shoe.angles[i],
      })),
    }).kind === 'reference';
  // Reject mismatched metadata before transferring anything; recheck real local paths below.
  if (
    !matchesShoeSource(item, {
      ...shoe,
      frames: frames.map((localPath, i) => ({
        localPath,
        angle: shoe.angles[i],
      })),
    })
  )
    return null;
  const paths: string[] = [];
  const digests = new Set<string>();
  let total = 0;
  for (const url of frames) {
    signal.throwIfAborted();
    progress(
      '360° · Фото модели: ' + (paths.length + 1) + ' из ' + frames.length,
    );
    const file = await downloadApprovedPhoto(url, signal);
    if ((total += file.size) > spinSeriesInputBytes)
      throw Error('Превышен размер серии.');
    const hash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
    ).join(',');
    if (digests.has(hash)) throw Error('Кадры повторяются.');
    digests.add(hash);
    const body = new FormData();
    body.append('image', file);
    paths.push(
      (
        await api<{ url: string }>('/api/admin/images/spin-frame', {
          method: 'POST',
          body,
          signal,
        })
      ).url,
    );
  }
  signal.throwIfAborted();
  if (!validate(paths)) return null;
  return { kind: 'frames', frames: paths, modelPhoto: true };
}
