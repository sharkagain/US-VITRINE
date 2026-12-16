import type { Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import { isIP } from 'node:net';
import { z } from 'zod';
import {
  matchAutomaticPhotos,
  specificPhotoModel,
  withoutInternalArticle,
  type AutomaticSearch,
} from './photo-auto-match';

const endpoint = 'https://api.search.brave.com/res/v1/images/search';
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
    name: field(120, 2),
    sku: field(48).optional(),
    color: field(36).optional(),
    brand: field(48).optional(),
    automatic: z.boolean().optional(),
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

function externalUrl(value: unknown, preview = false) {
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
    if (preview && url.origin !== braveImageOrigin) return undefined;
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

const upstream = z.object({
  results: z.array(z.unknown()),
});
const candidate = z.object({
  title: z.string().optional(),
  url: z.unknown(),
  thumbnail: z.object({ src: z.unknown() }).optional(),
  properties: z.object({ url: z.unknown() }).optional(),
});

async function lookup(
  key: string,
  query: string,
  fetcher: typeof fetch,
  importOrigins: ReadonlySet<string>,
  limit: number,
): Promise<Result[]> {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    q: query,
    count: '9',
    safesearch: 'strict',
    country: 'ALL',
    spellcheck: 'false',
  }).toString();
  const response = await fetcher(url, {
    method: 'GET',
    headers: { Accept: 'application/json', 'X-Subscription-Token': key },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw Error('Image search upstream unavailable');
  }
  const { results } = upstream.parse(await smallJson(response));
  const output: Result[] = [];
  const seen = new Set<string>();
  for (const row of results.slice(0, 20)) {
    const parsed = candidate.safeParse(row);
    if (!parsed.success) continue;
    const { data } = parsed;
    const previewUrl = externalUrl(data.thumbnail?.src, true);
    const sourceUrl = externalUrl(data.url);
    if (!previewUrl || !sourceUrl || seen.has(previewUrl)) continue;
    seen.add(previewUrl);
    const title =
      data.title
        ?.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
        .trim()
        .slice(0, 120) || new URL(sourceUrl).hostname;
    const original = externalUrl(data.properties?.url);
    const importUrl =
      original && importOrigins.has(new URL(original).origin)
        ? original
        : undefined;
    output.push({
      title,
      previewUrl,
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
  } = {},
) {
  const key = rawKey?.trim();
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
      if (input.automatic) {
        if (!key || !options.automaticEnabled || !importOrigins.size)
          return auto('disabled', 'not-configured');
        if (!input.color || !/\p{L}|\p{N}/u.test(input.color))
          return auto('needs-color', 'color-required');
        if (!specificPhotoModel(input.name))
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
                  key,
                  query,
                  fetcher,
                  importOrigins,
                  input.automatic ? 9 : 4,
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
