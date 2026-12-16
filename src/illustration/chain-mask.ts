import { api } from '../api';
import { prepareExistingProductPhotos } from '../auto-product-photos';
import type { PhotoPair } from './chain-decision';

type MaskMetadata = {
  enabled?: boolean;
  hasAlpha?: boolean;
  source?: string;
  hasMask?: boolean;
  maskSource?: string;
  warnings?: string[];
};

const upload = /^\/uploads\/[a-f0-9][a-f0-9-]*\.webp$/;
const derived = /-a[1-5]\.webp$/;
const mask = /-a[234]\.webp$/;
const centered = /-a5\.webp$/;
const review = new Set([
  'mask_review_required',
  'mask_uncertain',
  'mask_coverage',
]);
const isClean = (meta: MaskMetadata) =>
  Array.isArray(meta?.warnings) &&
  meta.warnings.every((warning) => !review.has(warning));

const describe = (image: string, signal?: AbortSignal) =>
  api<MaskMetadata>(
    '/api/admin/images/source?' + new URLSearchParams({ image }),
    { signal, redirect: 'error' },
  );

type Resolution = { reusable?: string; candidate?: string };

async function resolveOne(
  image: string,
  signal?: AbortSignal,
): Promise<Resolution> {
  const meta = await describe(image, signal);
  if (!isClean(meta)) return {};
  if (
    meta.hasAlpha === true &&
    (!derived.test(image) || meta.hasMask === true || centered.test(image))
  )
    return { reusable: image };

  // Reuse a registered, review-free stored mask underlying a centered photo.
  const source = meta.maskSource;
  if (
    centered.test(image) &&
    source &&
    upload.test(source) &&
    mask.test(source)
  ) {
    const originalMask = await describe(source, signal);
    if (!isClean(originalMask)) return {};
    if (originalMask.hasAlpha === true && originalMask.hasMask === true)
      return { reusable: source };
  }
  // Existing photo processing can only take registered original uploads.
  // Never send an arbitrary URL or redo a mask already marked uncertain.
  if (
    meta.enabled === true &&
    meta.hasAlpha === false &&
    meta.source &&
    upload.test(meta.source) &&
    !derived.test(meta.source)
  )
    return { candidate: meta.source };
  return {};
}

export async function resolvePreviewMaskPair(
  pair: PhotoPair,
  {
    signal,
    allowProcess = false,
  }: { signal?: AbortSignal; allowProcess?: boolean } = {},
): Promise<[string, string] | null> {
  signal?.throwIfAborted();
  const [front, back] = pair;
  if (!upload.test(front) || !upload.test(back) || front === back) return null;
  try {
    const resolved = await Promise.all([
      resolveOne(front, signal),
      resolveOne(back, signal),
    ]);
    signal?.throwIfAborted();
    if (resolved.every((item) => item.reusable)) {
      const [a, b] = resolved.map((item) => item.reusable!);
      return a !== b ? [a, b] : null;
    }
    if (!allowProcess) return null;

    // This writes only detached processing variants by the same first-party
    // API as the photo editor; product/card data is not altered.
    const candidates = resolved.flatMap(({ candidate }) =>
      candidate ? [candidate] : [],
    );
    if (
      !candidates.length ||
      new Set(candidates).size !== candidates.length ||
      resolved.some((item) => !item.reusable && !item.candidate)
    )
      return null;

    const prepared = await prepareExistingProductPhotos(candidates, {
      signal,
      strictWarnings: true,
      matchPair: candidates.length === 2,
    });
    signal?.throwIfAborted();
    if (prepared.processed !== candidates.length || prepared.warnings.length)
      return null;

    let i = 0;
    const [a, b] = resolved.map(
      ({ reusable }) => reusable ?? prepared.images[i++],
    );
    return a &&
      b &&
      a !== b &&
      upload.test(a) &&
      upload.test(b) &&
      (resolved[0].reusable || centered.test(a)) &&
      (resolved[1].reusable || centered.test(b))
      ? [a, b]
      : null;
  } catch {
    // Cancellation must not silently become a matching-photo fallback.
    signal?.throwIfAborted();
    return null;
  }
}
