// Diagnostic only. No database or production import configuration is loaded.
import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { fileURLToPath } from 'node:url';
import { SabyClient } from '../server/saby/client';
import { PhotoDownloader } from '../server/saby/photo-download';
import { digest, imageUrl, SabyError } from '../server/saby/contracts';
type Params = Record<string, string | number | boolean | number[]>;
type Body = Record<string, unknown>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const kind = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
const object = (v: unknown): Body =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Body) : {};
const ref = (v: unknown) => digest(v).slice(0, 16);
const mediaType = (v: string | null | undefined) => {
  const type = (v ?? '').split(';')[0].toLowerCase();
  return /^(image\/[a-z0-9.+-]+|application\/(json|octet-stream|problem\+json|xml)|text\/(html|plain|xml))$/.test(
    type,
  )
    ? type
    : 'absent_or_other';
};
export async function probeSaby(
  emit: (value: unknown) => void = (v) => console.log(JSON.stringify(v)),
) {
  const limits = {
    requests: 120,
    total500: 8,
    series500: 2,
    pageLimit: 12,
    cursorSteps: 3,
    photoSamples: 4,
  };
  let requests = 0,
    total500 = 0,
    stopped: string | null = null,
    next = 0;
  let token = '';
  let secrets: string[] = [];
  const event = (v: unknown) => {
    emit({ at: new Date().toISOString(), ...object(v) });
  };
  const safeId = (v: unknown) =>
    typeof v === 'string' &&
    v.length <= 128 &&
    /^[a-zA-Z0-9._:-]{8,128}$/.test(v) &&
    !secrets.some((s) => s.length && v.includes(s))
      ? v
      : undefined;
  const ids = (headers: Headers) =>
    Object.fromEntries(
      [
        'x-request-id',
        'x-correlation-id',
        'traceparent',
        'x-sbis-request-id',
      ].flatMap((key) => {
        const id = safeId(headers.get(key));
        return id ? [[key, id]] : [];
      }),
    );
  const sbisInfo = (raw: unknown) => {
    const body = object(raw),
      err = object(body.error);
    return {
      codes: [
        body.code,
        body.error_code,
        err.code,
        typeof body.error === 'number' ? body.error : undefined,
      ].filter(
        (v) =>
          typeof v === 'number' &&
          Number.isSafeInteger(v) &&
          Math.abs(v) <= 999999 &&
          !secrets.includes(String(v)),
      ),
      requestId: safeId(body.requestId ?? body.request_id ?? err.requestId),
      // Do not copy error messages, details, stack traces or arbitrary string codes.
      fields: Object.entries(body)
        .slice(0, 30)
        .map(([key, v]) => ({
          key: [
            'error',
            'errors',
            'code',
            'error_code',
            'message',
            'details',
            'stack',
            'requestId',
            'request_id',
          ].includes(key)
            ? key
            : ref(key),
          type: kind(v),
        })),
      fingerprint: ref(raw),
      stringCodes: [body.code, body.error_code, err.code]
        .filter((v) => typeof v === 'string')
        .map((v) => ({
          type: 'string',
          fingerprint: ref(v),
          code:
            typeof v === 'string' &&
            !secrets.includes(v) &&
            [
              'INTERNAL_ERROR',
              'INTERNAL_SERVER_ERROR',
              'INVALID_REQUEST',
              'INVALID_PARAMS',
              'INVALID_PARAMETER',
              'ACCESS_DENIED',
              'NOT_FOUND',
              'RATE_LIMIT',
            ].includes(v)
              ? v
              : undefined,
        })),
    };
  };
  const take = () => {
    if (stopped) throw new SabyError('diagnostic_stopped');
    if (requests >= limits.requests) {
      stopped = 'request_budget';
      throw new SabyError('diagnostic_stopped');
    }
    requests++;
  };
  const pace = async () => {
    await pause(Math.max(0, next - Date.now()));
    next = Date.now() + 1500;
  };
  const status = (n: number) => {
    if (n === 500 && ++total500 >= limits.total500)
      stopped = 'global_500_breaker';
    if (n === 429) stopped = 'rate_limit';
    if (n === 401 || n === 403) {
      /* API authorization errors are recorded, not retried blindly. */
    }
  };
  const failure = (e: unknown) =>
    e instanceof SabyError
      ? e.code
      : e instanceof Error &&
          [
            'Photo URL rejected',
            'Photo DNS failed',
            'Photo DNS rejected',
            'Photo DNS aborted',
            'Photo authentication origin rejected',
            'Authenticated photo redirect rejected',
            'Photo redirect rejected',
            'Photo redirect limit',
            'Photo response rejected',
            'Encoded photo response rejected',
            'Photo byte limit',
            'Photo transport failed',
            'Photo transfer incomplete',
            'Photo timeout',
            'Photo transfer aborted',
            'Unsolicited photo cache response',
          ].includes(e.message)
        ? e.message
        : 'transport_or_local_error';
  const fetchApi = async (
    label: string,
    path: string,
    params: Params,
    encoding: 'json' | 'repeat' = 'json',
  ) => {
    const url = new URL(path, 'https://api.sbis.ru');
    if (
      url.origin !== 'https://api.sbis.ru' ||
      !url.pathname.startsWith('/retail/')
    )
      throw new SabyError('diagnostic_url');
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) {
        if (encoding === 'repeat')
          v.forEach((x) => url.searchParams.append(k, String(x)));
        else url.searchParams.set(k, JSON.stringify(v));
      } else url.searchParams.set(k, String(v));
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      await pace();
      take();
      let observed: Record<string, unknown> = {};
      try {
        const response = await fetch(url, {
          headers: { 'X-SBISAccessToken': token, Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
        status(response.status);
        observed = {
          status: response.status,
          contentType: mediaType(response.headers.get('content-type')),
          requestIds: ids(response.headers),
        };
        let text = '',
          size = 0;
        if (response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.length;
              if (size > 4 * 1024 * 1024) throw new SabyError('response_limit');
              text += decoder.decode(value, { stream: true });
            }
            text += decoder.decode();
          } finally {
            await reader.cancel();
          }
        }
        let body: Body = {};
        try {
          body = object(JSON.parse(text));
        } catch {
          /* Content shape is evidence, never print the text. */
        }
        event({
          type: 'api',
          label,
          attempt,
          status: response.status,
          contentType: mediaType(response.headers.get('content-type')),
          requestIds: ids(response.headers),
          bytes: size,
          ...(response.ok
            ? {}
            : {
                sbis: sbisInfo(
                  Object.keys(body).length
                    ? body
                    : { nonJsonFingerprint: ref(text) },
                ),
              }),
          shape: Object.fromEntries(
            ['nomenclatures', 'outcome', 'balances']
              .filter((k) => k in body)
              .map((k) => [k, kind(body[k])]),
          ),
        });
        if (response.status === 500 && attempt === 0 && !stopped) {
          await pause(2500);
          continue;
        }
        return { ok: response.ok, status: response.status, body };
      } catch (e) {
        event({
          type: 'api_failure',
          label,
          attempt,
          ...observed,
          reason: failure(e),
        });
        return null;
      }
    }
    return null;
  };
  const products = new Map<number, Body>(),
    folders = new Set<number>();
  const ingest = (body: Body) => {
    const list = Array.isArray(body.nomenclatures) ? body.nomenclatures : [];
    for (const raw of list) {
      const row = object(raw);
      if (row.isParent === true && Number.isSafeInteger(row.hierarchicalId))
        folders.add(row.hierarchicalId as number);
      else if (row.isParent !== true && Number.isSafeInteger(row.id))
        if (products.size < 500 || products.has(row.id as number))
          products.set(row.id as number, {
            id: row.id,
            images: Array.isArray(row.images)
              ? row.images
                  .filter(
                    (v): v is string =>
                      typeof v === 'string' && v.length <= 4096,
                  )
                  .slice(0, 4)
              : [],
          });
    }
    return list;
  };
  try {
    token = await new SabyClient('/etc/vitrina/saby.json').authorize();
    secrets = [
      token,
      ...Object.values(
        JSON.parse(await readFile('/etc/vitrina/saby.json', 'utf8')),
      ).filter((v): v is string => typeof v === 'string'),
    ];
    const seed = await fetchApi('seed', '/retail/v2/nomenclature/list', {
      page: 0,
      pageSize: 25,
      withBarcode: true,
    });
    if (!seed?.ok) throw new SabyError('seed_unavailable');
    const first = ingest(seed.body);
    const walk = async (barcode: boolean) => {
      const seen = new Set<string>();
      for (let page = 0; page <= limits.pageLimit && !stopped; page++) {
        const result =
          page === 0 && barcode
            ? seed
            : await fetchApi(
                'page-' + barcode + '-' + page,
                '/retail/v2/nomenclature/list',
                {
                  page,
                  pageSize: 25,
                  ...(barcode ? { withBarcode: true } : {}),
                },
              );
        if (!result?.ok) {
          event({
            type: 'series_stop',
            series: 'page-' + barcode,
            reason: 'failed_page',
            page,
          });
          return;
        }
        const list = ingest(result.body),
          fingerprint = ref(list);
        event({
          type: 'page',
          barcode,
          page,
          count: list.length,
          fingerprint,
          identityFingerprint: ref(list.map((v) => object(v).id)),
          outcome: shape(result.body.outcome),
        });
        if (seen.has(fingerprint)) {
          event({
            type: 'series_stop',
            series: 'page-' + barcode,
            reason: 'repeated_page',
          });
          return;
        }
        seen.add(fingerprint);
        const more = object(result.body.outcome).hasMore;
        if (more === false) return;
        if (more !== true || !list.length) {
          event({
            type: 'series_stop',
            series: 'page-' + barcode,
            reason: 'unknown_pagination',
          });
          return;
        }
        if (page === limits.pageLimit)
          event({
            type: 'series_stop',
            series: 'page-' + barcode,
            reason: 'page_budget',
          });
      }
    };
    await walk(true);
    await walk(false);
    // Compare the same sample and the same company; warehouse 278 is diagnostic only.
    const pool = [...products.keys()];
    const sample =
      pool.length <= 25
        ? pool
        : Array.from(
            { length: 25 },
            (_, i) => pool[Math.floor((i * (pool.length - 1)) / 24)],
          );
    const stockResults = new Map<string, Map<number, number>>();
    for (const warehouse of [291, 278])
      for (const encoding of ['json', 'repeat'] as const) {
        if (stopped || !sample.length) continue;
        const label = 'balances-' + warehouse + '-' + encoding;
        const result = await fetchApi(
          label,
          '/retail/nomenclature/balances',
          { nomenclatures: sample, companies: [259], warehouses: [warehouse] },
          encoding,
        );
        const balances = new Map<number, number>(),
          duplicate = new Set<number>();
        if (result?.ok && Array.isArray(result.body.balances))
          for (const raw of result.body.balances) {
            const row = object(raw);
            if (
              sample.includes(row.nomenclature as number) &&
              typeof row.balance === 'number' &&
              Number.isFinite(row.balance)
            ) {
              if (balances.has(row.nomenclature as number))
                duplicate.add(row.nomenclature as number);
              balances.set(row.nomenclature as number, row.balance);
            }
          }
        duplicate.forEach((id) => balances.delete(id));
        stockResults.set(label, balances);
        event({
          type: 'stock_sample',
          label,
          warehouse,
          encoding,
          requested: sample.length,
          positive: [...balances.values()].filter((v) => v > 0).length,
          zero: [...balances.values()].filter((v) => v === 0).length,
          unknown: sample.length - balances.size,
          fingerprint: ref([...balances].sort((a, b) => a[0] - b[0])),
        });
      }
    for (const [a, b] of [
      ['balances-291-json', 'balances-291-repeat'],
      ['balances-278-json', 'balances-278-repeat'],
      ['balances-291-json', 'balances-278-json'],
    ]) {
      const left = stockResults.get(a),
        right = stockResults.get(b);
      event({
        type: 'stock_comparison',
        a,
        b,
        confirmedPairs: sample.filter((id) => left?.has(id) && right?.has(id))
          .length,
        differences: sample
          .filter(
            (id) =>
              left?.has(id) && right?.has(id) && left.get(id) !== right.get(id),
          )
          .map((id) => ref(id)),
      });
    }
    const photoValues = [
      ...new Set(
        [...products.values()].flatMap((row) =>
          Array.isArray(row.images)
            ? row.images.filter((v): v is string => typeof v === 'string')
            : [],
        ),
      ),
    ].slice(0, limits.photoSamples);
    for (const [index, value] of photoValues.entries()) {
      if (stopped) break;
      let url: string;
      try {
        const resolved = new URL(value, 'https://api.sbis.ru/retail/');
        event({
          type: 'photo_format',
          index,
          format: value.startsWith('https://')
            ? 'absolute'
            : value.startsWith('/')
              ? 'root_relative'
              : 'relative',
          protocol: resolved.protocol === 'https:' ? 'https' : 'other',
          sameOrigin: resolved.origin === 'https://api.sbis.ru',
          retailPath: resolved.pathname.startsWith('/retail/'),
          segments: resolved.pathname.split('/').filter(Boolean).length,
          pathTemplate: resolved.pathname
            .split('/')
            .map((segment) =>
              [
                'retail',
                'images',
                'image',
                'files',
                'file',
                'storage',
                'static',
                'api',
                'v1',
                'v2',
                'get',
                'preview',
              ].includes(segment)
                ? segment
                : segment
                  ? ':opaque'
                  : '',
            )
            .join('/'),
          originRef: ref(resolved.origin),
          queryFields: [...resolved.searchParams.keys()].map(ref),
          extension:
            /\.(jpg|jpeg|png|webp|heic|avif)$/i
              .exec(resolved.pathname)?.[1]
              ?.toLowerCase() ?? 'none_or_other',
        });
        url = imageUrl(value);
      } catch (e) {
        event({ type: 'photo_rejected', index, reason: failure(e) });
        continue;
      }
      for (const auth of [false, true]) {
        if (stopped) break;
        let lastStatus: number | undefined;
        const downloader = new PhotoDownloader(
          new Set(['api.sbis.ru']),
          async (host) => {
            try {
              return await lookup(host, { all: true, verbatim: true });
            } catch (e) {
              const code = (e as NodeJS.ErrnoException).code;
              event({
                type: 'photo_dns',
                index,
                auth,
                code:
                  code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? code : 'other',
              });
              throw e;
            }
          },
          (target, options, callback) => {
            take();
            const req = httpsRequest(target, options, (response) => {
              lastStatus = response.statusCode;
              status(lastStatus ?? 0);
              const headers = new Headers();
              for (const key of [
                'x-request-id',
                'x-correlation-id',
                'traceparent',
                'x-sbis-request-id',
              ]) {
                const v = response.headers[key];
                if (typeof v === 'string') headers.set(key, v);
              }
              event({
                type: 'photo_http',
                index,
                auth,
                status: lastStatus,
                contentType: mediaType(
                  String(response.headers['content-type'] ?? ''),
                ),
                requestIds: ids(headers),
                redirect: typeof response.headers.location === 'string',
              });
              callback(response);
            });
            req.on('error', (e) => {
              const code = (e as NodeJS.ErrnoException).code;
              event({
                type: 'photo_transport',
                index,
                auth,
                code:
                  code &&
                  [
                    'ENOTFOUND',
                    'ECONNRESET',
                    'ETIMEDOUT',
                    'ECONNREFUSED',
                    'CERT_HAS_EXPIRED',
                    'DEPTH_ZERO_SELF_SIGNED_CERT',
                    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
                    'ERR_TLS_CERT_ALTNAME_INVALID',
                  ].includes(code)
                    ? code
                    : 'other',
              });
            });
            return req;
          },
        );
        await pace();
        try {
          const result = await downloader.get(
            url,
            auth ? { accessToken: token } : {},
          );
          event({
            type: 'photo_result',
            transportOnly: true,
            index,
            auth,
            status: result.status,
            bytes: result.bytes.length,
          });
          break;
        } catch (e) {
          event({ type: 'photo_rejected', index, auth, reason: failure(e) });
          if (lastStatus !== 401 && lastStatus !== 403) break;
        }
      }
    }
    const last = object(first.at(-1)),
      outcome = object(seed.body.outcome);
    const candidates = [
      ['outcome.position', outcome.position],
      ['outcome.nextPosition', outcome.nextPosition],
      ['last.id', last.id],
      ['last.position', last.position],
      ['last.indexNumber', last.indexNumber],
    ]
      .filter(
        (pair): pair is [string, string | number] =>
          (typeof pair[1] === 'string' && pair[1].length <= 4096) ||
          (typeof pair[1] === 'number' && Number.isFinite(pair[1])),
      )
      .slice(0, 5);
    for (const [candidate, initial] of candidates)
      for (const order of ['after', 'before'])
        for (const barcode of [true, false]) {
          if (stopped) continue;
          let position = initial;
          const seen = new Set<string>();
          for (let step = 0; step < limits.cursorSteps && !stopped; step++) {
            const result = await fetchApi(
              'cursor-' + candidate + '-' + order + '-' + barcode + '-' + step,
              '/retail/v2/nomenclature/list',
              {
                position,
                order,
                pageSize: 25,
                ...(barcode ? { withBarcode: true } : {}),
              },
            );
            if (!result?.ok) {
              event({
                type: 'series_stop',
                series: 'cursor',
                candidate,
                order,
                barcode,
                reason: 'failed_request',
              });
              break;
            }
            const list = ingest(result.body),
              fingerprint = ref(list);
            event({
              type: 'cursor',
              candidate,
              order,
              barcode,
              step,
              count: list.length,
              fingerprint,
              matchesSeed: fingerprint === ref(first),
              identityFingerprint: ref(list.map((v) => object(v).id)),
              outcome: shape(result.body.outcome),
            });
            if (seen.has(fingerprint) || !list.length) {
              event({
                type: 'series_stop',
                series: 'cursor',
                candidate,
                reason: 'repeated_or_empty',
              });
              break;
            }
            seen.add(fingerprint);
            const end = object(list.at(-1)),
              nextOutcome = object(result.body.outcome);
            const nextPosition =
              candidate === 'outcome.position'
                ? nextOutcome.position
                : candidate === 'outcome.nextPosition'
                  ? nextOutcome.nextPosition
                  : candidate === 'last.id'
                    ? end.id
                    : candidate === 'last.position'
                      ? end.position
                      : end.indexNumber;
            if (
              (typeof nextPosition !== 'number' &&
                typeof nextPosition !== 'string') ||
              (typeof nextPosition === 'string' &&
                nextPosition.length > 4096) ||
              nextPosition === position ||
              object(result.body.outcome).hasMore === false
            )
              break;
            position = nextPosition;
          }
        }
    // One discovered folder only; do not repeat a known failing request for every folder.
    const folder = [...folders][0];
    if (folder !== undefined)
      for (const barcode of [true, false]) {
        if (stopped) break;
        await fetchApi(
          'folder-sample-' + barcode,
          '/retail/v2/nomenclature/list',
          {
            folder,
            page: 0,
            pageSize: 25,
            ...(barcode ? { withBarcode: true } : {}),
          },
        );
      }
    event({
      type: 'summary',
      requests,
      total500,
      stopped,
      limits,
      productsSampled: products.size,
      foldersObserved: folders.size,
      photoSamples: photoValues.length,
      completeness:
        'bounded diagnostic probes; not a full inventory; no conclusions about total warehouse stock',
      noProductionChanges: true,
    });
    return stopped ? 2 : 0;
  } catch (e) {
    event({ type: 'fatal', reason: failure(e), requests, total500, stopped });
    return 1;
  }
}
function shape(value: unknown): unknown {
  if (!value || typeof value !== 'object') return { type: kind(value) };
  return Object.entries(object(value))
    .slice(0, 20)
    .map(([key, v]) => ({
      field: ['hasMore', 'position', 'nextPosition'].includes(key)
        ? key
        : ref(key),
      type: kind(v),
      ...(typeof v === 'boolean' ? { value: v } : {}),
    }));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = await probeSaby();
