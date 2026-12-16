import type { Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { isIP } from 'node:net';
import { z } from 'zod';
import {
  matchAutomaticPhotos,
  matchesIdentity,
  matchPhotoReferenceLinks,
  specificPhotoModel,
  withoutInternalArticle,
  type AutomaticSearch,
} from './photo-auto-match';

const braveEndpoint = 'https://api.search.brave.com/res/v1/images/search';
const serperEndpoint = 'https://google.serper.dev/images';
export type PhotoSearchProvider = 'brave' | 'serper';
const serperPreviewOrigins = [0, 1, 2, 3].map(
  (n) => `https://encrypted-tbn${n}.gstatic.com`,
);

export function selectPhotoSearchProvider(config: {
  photoSearchProvider?: string;
  braveImageSearchKey?: string;
  serperApiKey?: string;
}): { provider: PhotoSearchProvider; key: string } | undefined {
  const preferred = config.photoSearchProvider?.trim().toLowerCase();
  const brave = config.braveImageSearchKey?.trim();
  const serper = config.serperApiKey?.trim();
  if (preferred === 'brave')
    return brave ? { provider: 'brave', key: brave } : undefined;
  if (preferred === 'serper')
    return serper ? { provider: 'serper', key: serper } : undefined;
  if (preferred) return undefined;
  if (brave) return { provider: 'brave', key: brave };
  if (serper) return { provider: 'serper', key: serper };
  return undefined;
}

export function photoSearchPreviewOrigins(provider?: PhotoSearchProvider) {
  return provider === 'brave'
    ? [braveImageOrigin]
    : provider === 'serper'
      ? serperPreviewOrigins
      : [];
}
export const braveImageOrigin = 'https://imgs.search.brave.com';
const maxBytes = 256 * 1024;
const maxGroupsInFlight = 2;
const timeoutMs = 4500;

const field = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[\p{L}\p{M}\p{N}\s._+()&,'’?:/#\-‐‑–—]+$/u)
    .refine((value) => !/https?:\s*\/\//i.test(value));

export const imageSearchInput = z
  .object({
    name: z.preprocess(
      (value) =>
        typeof value === 'string' && value.length <= 180
          ? value
              .replace(/["«»“”|№]/gu, ' ')
              .replace(/\s+/gu, ' ')
              .trim()
          : value,
      field(180, 2),
    ),
    sku: field(64).optional(),
    color: field(36).optional(),
    brand: field(80).optional(),
    automatic: z.boolean().optional(),
    references: z.boolean().optional(),
  })
  .strict();

type SearchInput = z.infer<typeof imageSearchInput>;
type Role = 'front' | 'back' | 'detail';
type Result = {
  title: string;
  previewUrl: string;
  sourceUrl: string;
  importUrl?: string;
};
type SearchGroup = { role: Role; label: string; results: Result[] };

function plans(input: SearchInput) {
  const normalize = (value: string) =>
    withoutInternalArticle(value).replace(/\s+/gu, ' ').trim();
  const identity = [input.brand, input.name, input.color, input.sku]
    .filter((value): value is string => Boolean(value))
    .map(normalize)
    .filter(Boolean);
  if (!identity.length) return [];
  const base = [...new Set(identity)]
    .join(' ')
    .split(/\s+/u)
    .slice(0, 40)
    .join(' ');
  const brand = [input.brand, input.name].join(' ');
  const detail = /\bstone[\s.-]+island\b/i.test(brand)
    ? ['Патч Stone Island', 'outer sleeve badge patch close up']
    : /\bc[.\s]*p[.\s]*company\b/i.test(brand)
      ? ['Линза C.P. Company', 'lens close up sleeve goggles']
      : ['Детали', 'zipper close up detail'];
  return [
    { role: 'front', label: 'Спереди', query: base + ' front view' },
    { role: 'back', label: 'Сзади', query: base + ' back rear view' },
    { role: 'detail', label: detail[0], query: base + ' ' + detail[1] },
  ] satisfies Array<Omit<SearchGroup, 'results'> & { query: string }>;
}

const nonPublicSuffix =
  /(^|\.)(localhost|local|internal|test|invalid|lan|home\.arpa|onion)$/i;

export function photoImportOrigins(value?: string) {
  const valid = new Set<string>();
  for (const raw of (value ?? '').slice(0, 4096).split(',')) {
    const host = raw.trim().toLowerCase();
    if (
      host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(
        host,
      ) ||
      isIP(host) ||
      nonPublicSuffix.test(host)
    )
      continue;
    valid.add('https://' + host);
    if (valid.size === 8) break;
  }
  return [...valid];
}

function externalUrl(value: unknown, previewOrigins?: readonly string[]) {
  if (
    typeof value !== 'string' ||
    value.length > 2400 ||
    /[\u0000-\u0020\u007f]/u.test(value)
  )
    return undefined;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, '');
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !host.includes('.') ||
      isIP(host.replace(/^\[|\]$/g, '')) ||
      nonPublicSuffix.test(host)
    )
      return undefined;
    if (previewOrigins && !previewOrigins.includes(url.origin))
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

async function smallJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw Error('Empty image search response');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw Error('Oversized image search response');
      chunks.push(value);
    }
    return JSON.parse(
      Buffer.concat(chunks, length).toString('utf8'),
    ) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

const braveResponse = z.object({
  results: z.array(z.unknown()),
});
const braveCandidate = z.object({
  title: z.string().optional(),
  url: z.unknown(),
  thumbnail: z.object({ src: z.unknown() }).optional(),
  properties: z.object({ url: z.unknown() }).optional(),
});

const serperResponse = z.object({ images: z.array(z.unknown()) });
const serperCandidate = z.object({
  title: z.string().optional(),
  link: z.unknown(),
  imageUrl: z.unknown(),
  thumbnailUrl: z.unknown(),
});

function normalizedCandidate(row: unknown, provider: PhotoSearchProvider) {
  if (provider === 'serper') {
    const parsed = serperCandidate.safeParse(row);
    if (!parsed.success) return undefined;
    const { title, link, imageUrl, thumbnailUrl } = parsed.data;
    return { title, source: link, original: imageUrl, preview: thumbnailUrl };
  }
  const parsed = braveCandidate.safeParse(row);
  if (!parsed.success) return undefined;
  const { title, url, properties, thumbnail } = parsed.data;
  return {
    title,
    source: url,
    original: properties?.url,
    preview: thumbnail?.src,
  };
}

async function lookup(
  provider: PhotoSearchProvider,
  key: string,
  query: string,
  fetcher: typeof fetch,
  importOrigins: ReadonlySet<string>,
  limit: number,
  linksOnly = false,
): Promise<Result[]> {
  const upstreamOptions = {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  } as const;
  const response =
    provider === 'serper'
      ? await fetcher(serperEndpoint, {
          ...upstreamOptions,
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-API-KEY': key,
          },
          body: JSON.stringify({ q: query, num: 9 }),
        })
      : await fetcher(
          new URL(
            braveEndpoint +
              '?' +
              new URLSearchParams({
                q: query,
                count: '9',
                safesearch: 'strict',
                country: 'ALL',
                spellcheck: 'false',
              }),
          ),
          {
            ...upstreamOptions,
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'X-Subscription-Token': key,
            },
          },
        );
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw Error('Image search upstream unavailable');
  }
  const responseData = await smallJson(response);
  const results =
    provider === 'serper'
      ? serperResponse.parse(responseData).images
      : braveResponse.parse(responseData).results;
  const previewOrigins = photoSearchPreviewOrigins(provider);
  const output: Result[] = [];
  const seen = new Set<string>();
  for (const row of results.slice(0, 20)) {
    const data = normalizedCandidate(row, provider);
    if (!data) continue;
    const previewUrl = externalUrl(data.preview, previewOrigins);
    const sourceUrl = externalUrl(data.source);
    if (!sourceUrl || (!linksOnly && !previewUrl)) continue;
    const resultKey = linksOnly ? sourceUrl : previewUrl!;
    if (seen.has(resultKey)) continue;
    seen.add(resultKey);
    const title =
      data.title
        ?.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
        .trim()
        .slice(0, 120) || new URL(sourceUrl).hostname;
    const original = linksOnly ? undefined : externalUrl(data.original);
    const importUrl =
      original && importOrigins.has(new URL(original).origin)
        ? original
        : undefined;
    output.push({
      title,
      previewUrl: previewUrl ?? '',
      sourceUrl,
      ...(importUrl ? { importUrl } : {}),
    });
    if (output.length === limit) break;
  }
  return output;
}

// Register only after the application's session/role/CSRF middleware.
export function registerImageSearch(
  app: Express,
  rawKey?: string,
  options: {
    fetcher?: typeof fetch;
    importOrigins?: readonly string[];
    automaticEnabled?: boolean;
    provider?: PhotoSearchProvider;
  } = {},
) {
  const key = rawKey?.trim();
  const provider = options.provider ?? 'brave';
  const fetcher = options.fetcher ?? fetch;
  const importOrigins = new Set(options.importOrigins);
  let active = 0;
  app.post(
    '/api/admin/image-search',
    rateLimit({
      windowMs: 60_000,
      limit: 6,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { error: 'Слишком много запросов. Повторите через минуту.' },
    }),
    async (req, res) => {
      const parsed = imageSearchInput.safeParse(req.body);
      if (!parsed.success)
        return res.status(400).json({
          error:
            'Укажите название модели и, если известны, бренд, артикул и цвет.',
        });
      const auto = (
        state: AutomaticSearch['state'],
        reason: AutomaticSearch['reason'],
      ) =>
        res.json({
          groups: [],
          partial: false,
          automatic: { state, candidates: [], partial: false, reason },
        });
      const input = parsed.data;
      if (input.automatic || input.references) {
        if (!key) return auto('disabled', 'not-configured');
        if (!input.references && !options.automaticEnabled)
          return auto('disabled', 'auto-import-off');
        if (!input.references && !importOrigins.size)
          return auto('disabled', 'no-approved-hosts');
        if (!input.color || !/\p{L}|\p{N}/u.test(input.color))
          return auto('needs-color', 'color-required');
        if (
          !specificPhotoModel([input.name, input.sku].filter(Boolean).join(' '))
        )
          return auto('no-confident-match', 'model-too-vague');
      }
      if (!key)
        return res.status(503).json({ error: 'Поиск фотографий не настроен.' });
      const requested = plans(input);
      if (!requested.length)
        return res.status(400).json({ error: 'Укажите название модели.' });
      if (active >= maxGroupsInFlight)
        return res
          .set('Retry-After', '5')
          .status(429)
          .json({ error: 'Поиск занят. Повторите позже.' });
      active++;
      try {
        const groups = await Promise.all(
          requested.map(async ({ query, ...group }) => {
            try {
              return {
                ...group,
                results: await lookup(
                  provider,
                  key,
                  query,
                  fetcher,
                  importOrigins,
                  input.automatic || input.references ? 9 : 4,
                  input.references,
                ),
                failed: false,
              };
            } catch {
              return { ...group, results: [], failed: true };
            }
          }),
        );
        if (groups.every((group) => group.failed))
          return res
            .status(503)
            .json({ error: 'Сервис поиска фото недоступен.' });
        if (input.automatic || input.references) {
          for (const group of groups)
            group.results = group.results.filter((result) =>
              matchesIdentity(result.title, input),
            );
        }
        if (input.references && input.color) {
          return res.json({
            groups: [],
            partial: groups.some((group) => group.failed),
            references: matchPhotoReferenceLinks(
              input.name,
              input.color,
              groups,
            ),
          });
        }
        res.json({
          groups: groups.map(({ failed: _failed, results, ...group }) => ({
            ...group,
            results: results.slice(0, 4),
          })),
          partial: groups.some((group) => group.failed),
          ...(input.automatic && input.color
            ? {
                automatic: matchAutomaticPhotos(
                  input.name,
                  input.color,
                  groups,
                ),
              }
            : {}),
        });
      } finally {
        active--;
      }
    },
  );
}
