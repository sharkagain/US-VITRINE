import { ApiError, api } from './api';
import { maskCorrections } from '../shared/photo';
import { downloadApprovedPhoto } from './admin-photo-import';

const uploads = /^\/uploads\/[a-f0-9-]+\.webp$/;
const variants = /-a[1-5]\.webp$/;
const ambiguous = new Set([
  'mask_review_required',
  'mask_uncertain',
  'mask_coverage',
]);
const roles = ['front', 'back', 'detail'] as const;
type Role = (typeof roles)[number];
export type Candidate = {
  role: Role;
  importUrl: string;
  sourceUrl?: string;
  title?: string;
};
type UnavailableReason =
  'not-configured' | 'auto-import-off' | 'no-approved-hosts';
export type PhotoReference = { role: Role; sourceUrl: string; title: string };
type Search = {
  references?: PhotoReference[];
  automatic?: {
    state: 'ready' | 'disabled' | 'needs-color' | 'no-confident-match';
    candidates: Candidate[];
    partial: boolean;
    reason?: string;
  };
};
type Options = {
  signal?: AbortSignal;
  existing?: readonly string[];
  approved?: Candidate[];
};
export type AutoPhotoResult = {
  images: string[];
  added: number;
  processed: number;
  originals: number;
  failed: number;
  warnings: string[];
  status: 'ready' | 'incomplete' | 'no_match';
  photoAngles?: true;
  previewPair?: [string, string];
  referencesAvailable?: true;
};
export class PhotoPreparationRateLimited extends ApiError {
  constructor(
    cause: ApiError,
    public readonly partial: AutoPhotoResult,
  ) {
    super(cause.status, cause.message, cause.retryAfterMs);
  }
}
const isLimit = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.status === 429;
const post = <T>(endpoint: string, value: unknown, signal?: AbortSignal) =>
  api<T>(endpoint, { method: 'POST', signal, body: JSON.stringify(value) });
const noMatch = (
  existing: readonly string[],
  warning: string,
): AutoPhotoResult => ({
  images: [...existing],
  added: 0,
  processed: 0,
  originals: 0,
  failed: 0,
  warnings: [warning],
  status: 'no_match',
});

type ProcessingOptions = {
  signal?: AbortSignal;
  strictWarnings?: boolean;
  matchPair?: boolean;
  retry?: <T>(task: () => Promise<T>) => Promise<T>;
};
async function processSeries(
  images: readonly string[],
  {
    signal,
    matchPair = false,
    strictWarnings = false,
    retry = (task) => task(),
  }: ProcessingOptions & { matchPair?: boolean },
): Promise<AutoPhotoResult> {
  const result: AutoPhotoResult = {
    images: [...images],
    added: 0,
    processed: 0,
    originals: 0,
    failed: 0,
    warnings: [],
    status: 'ready',
  };
  const reviewed: { index: number; mask: string }[] = [];
  const fail = (why: string) => {
    result.failed++;
    result.originals++;
    result.status = 'incomplete';
    if (!result.warnings.includes(why)) result.warnings.push(why);
  };
  const stop = (error: unknown) => {
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    if (isLimit(error)) {
      result.status = 'incomplete';
      throw new PhotoPreparationRateLimited(error, result);
    }
  };
  const seen = new Map<string, number>();
  for (const [index, image] of images.entries()) {
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    if (!uploads.test(image) || variants.test(image) || seen.has(image))
      continue;
    seen.set(image, index);
    try {
      const converted = await retry(() =>
        post<{ url: string; warnings?: string[] }>(
          '/api/admin/images/process',
          { image, background: 'stone', cleanup: 0.4 },
          signal,
        ),
      );
      if (signal?.aborted)
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      if (
        !uploads.test(converted.url) ||
        !converted.url.endsWith('-a3.webp') ||
        converted.warnings?.some((w) =>
          strictWarnings ? !maskCorrections.has(w) : ambiguous.has(w),
        )
      ) {
        fail('Сомнительная маска не заменила исходник.');
      } else {
        reviewed.push({ index, mask: converted.url });
      }
    } catch (error) {
      stop(error);
      fail('Часть фото обработать не удалось.');
    }
  }
  for (let i = 0; i < reviewed.length; i += 4) {
    const chunk = reviewed.slice(i, i + 4);
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    try {
      const batch = await retry(() =>
        post<{
          results: { image: string; url?: string; warning?: string }[];
        }>(
          '/api/admin/images/center-series',
          {
            images: [...new Set(chunk.map(({ mask }) => mask))],
            matchPair:
              i === 0 &&
              matchPair &&
              chunk[0]?.index === 0 &&
              chunk[1]?.index === 1,
          },
          signal,
        ),
      );
      if (signal?.aborted)
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      for (const { index, mask } of chunk) {
        const centered = batch.results.find(({ image }) => image === mask);
        if (
          !centered?.url ||
          centered.warning ||
          !uploads.test(centered.url) ||
          !centered.url.endsWith('-a5.webp')
        ) {
          fail('Не удалось точно выровнять часть фото.');
          continue;
        }
        result.images[index] = centered.url;
        result.processed++;
      }
    } catch (error) {
      stop(error);
      for (const _ of chunk) fail('Не удалось точно выровнять часть фото.');
    }
  }
  for (const [index, image] of images.entries()) {
    const first = seen.get(image);
    if (first !== undefined) result.images[index] = result.images[first];
  }
  return result;
}

export function prepareExistingProductPhotos(
  images: readonly string[],
  options: ProcessingOptions = {},
): Promise<AutoPhotoResult> {
  return processSeries(images, options);
}

export async function findPhotoReferenceLinks(
  query: { name: string; color: string; sku?: string; brand?: string },
  signal?: AbortSignal,
) {
  const result = await post<Search>(
    '/api/admin/image-search',
    {
      name: query.name.trim().slice(0, 180),
      color: query.color.trim().slice(0, 36),
      references: true,
      ...(query.sku ? { sku: query.sku } : {}),
      ...(query.brand ? { brand: query.brand } : {}),
    },
    signal,
  );
  return (result.references ?? []).filter(({ role, sourceUrl }) => {
    try {
      const url = new URL(sourceUrl);
      return (
        roles.includes(role) &&
        url.protocol === 'https:' &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  });
}

const unavailableText: Record<UnavailableReason, string> = {
  'not-configured':
    'Сервис поиска не подключён к магазину. Можно загрузить фото из галереи.',
  'auto-import-off': 'Автозагрузка выключена в настройках магазина.',
  'no-approved-hosts':
    'Поиск подключён, но нет разрешённых источников для загрузки.',
};

// A trusted search match is a model reference, never proof of condition or unit.
function orderedSupplierPair(name: string, candidates: Candidate[]) {
  const tokens = name.match(/\b[A-Z0-9][A-Z0-9/-]{4,63}\b/gi) ?? [];
  const codes = [
    ...new Set(
      tokens
        .filter(
          (token) =>
            /[a-z]/i.test(token) &&
            /\d.*\d/.test(token) &&
            !/^(?:US[-/]?\d+|X\d+|(?:19|20)\d{2}(?:AW|SS|FW)?)$/i.test(token),
        )
        .map((token) => token.toUpperCase()),
    ),
  ];
  if (codes.length !== 1) return false;
  const front = candidates.find(({ role }) => role === 'front');
  const back = candidates.find(({ role }) => role === 'back');
  if (!front || !back || front.importUrl === back.importUrl) return false;
  try {
    const a = new URL(front.sourceUrl ?? ''),
      b = new URL(back.sourceUrl ?? '');
    const eachHasCode = [front, back].every((photo) =>
      Array.from(
        (photo.title ?? '')
          .toUpperCase()
          .matchAll(/\b[A-Z0-9][A-Z0-9/-]{4,63}\b/g),
        ([code]) => code,
      ).includes(codes[0]),
    );
    return (
      a.protocol === 'https:' &&
      a.href === b.href &&
      !a.username &&
      !a.password &&
      a.pathname.split('/').filter(Boolean).length > 1 &&
      eachHasCode
    );
  } catch {
    return false;
  }
}

export async function prepareAutoProductPhotos(
  query: { name: string; color: string; sku?: string; brand?: string },
  { signal, existing = [], approved }: Options = {},
): Promise<AutoPhotoResult> {
  if (signal?.aborted)
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  const name = query.name.trim().slice(0, 180);
  const color = query.color.trim().slice(0, 36);
  if (!name || !color) return noMatch(existing, 'Укажите название и цвет.');
  if (existing.length >= 8) return noMatch(existing, 'В галерее уже 8 фото.');
  let response: Search;
  try {
    response = approved
      ? {
          automatic: {
            state: 'ready',
            candidates: approved,
            partial: approved.length < 3,
          },
        }
      : await post<Search>(
          '/api/admin/image-search',
          {
            name,
            color,
            automatic: true,
            ...(query.sku ? { sku: query.sku } : {}),
            ...(query.brand &&
            !name.toLocaleLowerCase().includes(query.brand.toLocaleLowerCase())
              ? { brand: query.brand }
              : {}),
          },
          signal,
        );
  } catch (error) {
    if (signal?.aborted)
      throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    if (isLimit(error)) throw error;
    if (error instanceof ApiError && error.status === 503)
      return noMatch(
        existing,
        'Поиск недоступен. Можно загрузить фото вручную.',
      );
    throw error;
  }
  const automatic = response.automatic;
  if (automatic?.state !== 'ready') {
    const reason = automatic?.reason as UnavailableReason | undefined;
    const mayShowLinks =
      reason === 'auto-import-off' || reason === 'no-approved-hosts';
    return {
      ...noMatch(
        existing,
        automatic?.state === 'disabled'
          ? (reason && unavailableText[reason]) ||
              'Автопоиск не настроен. Можно загрузить фото вручную.'
          : 'Точного совпадения не найдено.',
      ),
      ...(mayShowLinks ? { referencesAvailable: true } : {}),
    };
  }
  if (!automatic.candidates.some(({ role }) => role === 'front'))
    return noMatch(existing, 'Не нашлось точного фото спереди.');
  const fresh: { role: Role; image: string }[] = [];
  const seen = new Set<string>();
  let failed = 0;
  const fingerprints = new Set<string>();
  let allFingerprinted = true;
  let limited: ApiError | undefined;
  for (const role of roles) {
    if (fresh.length >= 8 - existing.length) break;
    const candidate = automatic.candidates.find((item) => item.role === role);
    if (!candidate || seen.has(candidate.importUrl)) continue;
    seen.add(candidate.importUrl);
    try {
      const photo = await downloadApprovedPhoto(candidate.importUrl, signal);
      if (globalThis.crypto?.subtle) {
        const digest = new Uint8Array(
          await crypto.subtle.digest('SHA-256', await photo.arrayBuffer()),
        );
        const fingerprint = Array.from(digest, (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        if (fingerprints.has(fingerprint))
          throw new Error('Duplicate photo bytes');
        fingerprints.add(fingerprint);
      } else {
        allFingerprinted = false;
      }

      if (signal?.aborted)
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      const form = new FormData();
      form.append('image', photo);
      const upload = await api<{ url: string }>('/api/admin/images', {
        method: 'POST',
        body: form,
        signal,
      });
      if (
        !uploads.test(upload.url) ||
        existing.includes(upload.url) ||
        fresh.some(({ image }) => image === upload.url)
      )
        throw new Error('Duplicate upload');
      fresh.push({ role, image: upload.url });
    } catch (error) {
      if (signal?.aborted)
        throw signal.reason ?? new DOMException('Aborted', 'AbortError');
      if (isLimit(error)) {
        limited = error;
        break;
      }
      failed++;
      // A detail cannot substitute for a failed front match.
      if (role === 'front') break;
    }
  }
  if (!fresh.length && !limited)
    return {
      ...noMatch(
        existing,
        'Не удалось загрузить точное фото. Можно загрузить его вручную.',
      ),
      failed,
    };
  const matchPair = fresh[0]?.role === 'front' && fresh[1]?.role === 'back';
  const base = fresh.map(({ image }) => image);
  const exactReference =
    matchPair &&
    allFingerprinted &&
    orderedSupplierPair(name, automatic.candidates);

  const combine = (result: AutoPhotoResult): AutoPhotoResult => ({
    ...result,
    images: [...existing, ...result.images],
    added: base.length,
    failed: result.failed + failed,
    status:
      result.failed ||
      failed ||
      automatic.partial ||
      fresh.length < roles.length
        ? 'incomplete'
        : 'ready',
    ...(exactReference &&
    !limited &&
    result.images[0]?.endsWith('-a5.webp') &&
    result.images[1]?.endsWith('-a5.webp') &&
    result.images[0] !== result.images[1]
      ? {
          previewPair: [result.images[0], result.images[1]] as [string, string],
        }
      : {}),
    warnings: failed
      ? [...result.warnings, 'Часть ракурсов не загрузилась.']
      : result.warnings,
    ...(!existing.length &&
    allFingerprinted &&
    matchPair &&
    result.images[0] !== result.images[1]
      ? { photoAngles: true as const }
      : {}),
  });
  if (limited)
    throw new PhotoPreparationRateLimited(
      limited,
      combine({
        ...noMatch(base, limited.message),
        originals: base.length,
      }),
    );
  try {
    return combine(await processSeries(base, { matchPair, signal }));
  } catch (error) {
    if (error instanceof PhotoPreparationRateLimited)
      throw new PhotoPreparationRateLimited(
        error,
        combine({
          ...error.partial,
          originals: Math.max(
            error.partial.originals,
            base.length - error.partial.processed,
          ),
        }),
      );
    throw error;
  }
}
