import { SabyError } from './contracts';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request, type RequestOptions } from 'node:https';
import type { IncomingMessage, ClientRequest } from 'node:http';

const denied = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  denied.addSubnet(network, prefix, 'ipv4');
const ipv6Global = new BlockList();
ipv6Global.addSubnet('2000::', 3, 'ipv6');
denied.addSubnet('2001:db8::', 32, 'ipv6');
denied.addSubnet('2001::', 23, 'ipv6');
denied.addSubnet('2002::', 16, 'ipv6');
denied.addSubnet('3fff::', 20, 'ipv6');
export function isPublicAddress(address: string) {
  const family = isIP(address);
  return family === 4
    ? !denied.check(address, 'ipv4')
    : family === 6 &&
        ipv6Global.check(address, 'ipv6') &&
        !denied.check(address, 'ipv6');
}
export function photoUrl(value: string, allowedHosts: ReadonlySet<string>) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    (url.port && url.port !== '443') ||
    url.username ||
    url.password ||
    url.hash ||
    !allowedHosts.has(url.hostname.toLowerCase()) ||
    isIP(url.hostname.replace(/^\[|\]$/g, ''))
  )
    throw new Error('Photo URL rejected');
  return url;
}
type Address = { address: string; family: number };
type Transport = (
  url: URL,
  options: RequestOptions,
  callback: (response: IncomingMessage) => void,
) => ClientRequest;
export type PhotoResponse = {
  status: 200 | 304;
  bytes: Buffer;
  etag?: string;
  lastModified?: string;
};
export class PhotoDownloader {
  constructor(
    private allowedHosts: ReadonlySet<string>,
    private resolve: (host: string) => Promise<Address[]> = (host) =>
      lookup(host, { all: true, verbatim: true }),
    private transport: Transport = request,
  ) {
    if (!allowedHosts.size)
      throw new Error('Explicit image host allowlist required');
  }
  async get(
    value: string,
    options: {
      accessToken?: string;
      etag?: string;
      lastModified?: string;
      signal?: AbortSignal;
    } = {},
  ): Promise<PhotoResponse> {
    let url = photoUrl(value, this.allowedHosts);
    const signal = AbortSignal.any([
      AbortSignal.timeout(30000),
      ...(options.signal ? [options.signal] : []),
    ]);
    for (let redirects = 0; redirects <= 3; redirects++) {
      if (redirects) await new Promise((resolve) => setTimeout(resolve, 1500));
      signal.throwIfAborted();
      const addresses = await new Promise<Address[]>((resolve, reject) => {
        const abort = () => reject(new Error('Photo DNS aborted'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        void this.resolve(url.hostname)
          .then(resolve, () => reject(new Error('Photo DNS failed')))
          .finally(() => signal.removeEventListener('abort', abort));
      });
      if (
        !addresses.length ||
        addresses.some((item) => !isPublicAddress(item.address))
      )
        throw new Error('Photo DNS rejected');
      const chosen = addresses[0];
      const result = await new Promise<{
        redirect?: string;
        response?: PhotoResponse;
      }>((resolve, reject) => {
        const headers: Record<string, string> = {
          Accept:
            'image/jpeg,image/png,image/webp,image/avif,image/heif,image/heic',
        };
        if (options.accessToken) {
          if (
            url.origin !== 'https://api.sbis.ru' ||
            !url.pathname.startsWith('/retail/')
          )
            return reject(new Error('Photo authentication origin rejected'));
          headers['X-SBISAccessToken'] = options.accessToken;
        }
        if (options.etag) headers['If-None-Match'] = options.etag;
        if (options.lastModified)
          headers['If-Modified-Since'] = options.lastModified;
        // SBIS token is opt-in, exact-origin only, with all redirects rejected. No cookies. Only
        // image URLs actually documented by Saby may enter the caller's allowlist.
        const req = this.transport(
          url,
          {
            method: 'GET',
            agent: false,
            signal,
            headers,
            servername: url.hostname,
            lookup: ((
              _host: unknown,
              settings: { all?: boolean },
              callback: Function,
            ) =>
              settings.all
                ? callback(null, [chosen])
                : callback(
                    null,
                    chosen.address,
                    chosen.family,
                  )) as RequestOptions['lookup'],
          },
          (response) => {
            const status = response.statusCode ?? 0;
            if ([301, 302, 303, 307, 308].includes(status)) {
              if (options.accessToken) {
                response.destroy();
                return reject(
                  new Error('Authenticated photo redirect rejected'),
                );
              }
              const location = response.headers.location;
              response.destroy();
              if (!location)
                return reject(new Error('Photo redirect rejected'));
              return resolve({ redirect: location });
            }
            if (status === 304) {
              response.destroy();
              if (!options.etag && !options.lastModified)
                return reject(new Error('Unsolicited photo cache response'));
              return resolve({
                response: { status: 304, bytes: Buffer.alloc(0) },
              });
            }
            if (status === 401 || status === 403 || status === 429) {
              response.destroy();
              const retry = String(response.headers['retry-after'] ?? '60');
              const ms = /^\d+$/.test(retry)
                ? Number(retry) * 1000
                : Date.parse(retry) - Date.now();
              return reject(
                new SabyError(
                  status === 401
                    ? 'unauthorized'
                    : status === 403
                      ? 'permission'
                      : 'rate_limit',
                  status === 429
                    ? Number.isFinite(ms)
                      ? Math.min(86400000, Math.max(1000, ms))
                      : 60000
                    : 0,
                ),
              );
            }
            if (status === 500) {
              response.destroy();
              return reject(new SabyError('http_500', 2500));
            }
            const length = Number(response.headers['content-length'] ?? 0);
            if (
              status !== 200 ||
              !Number.isFinite(length) ||
              length < 0 ||
              length > 16 * 1024 * 1024
            ) {
              response.destroy();
              return reject(new Error('Photo response rejected'));
            }
            const encoding = response.headers['content-encoding'];
            if (encoding && encoding !== 'identity') {
              response.destroy();
              return reject(new Error('Encoded photo response rejected'));
            }
            let size = 0;
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > 16 * 1024 * 1024) {
                response.destroy(new Error('Photo byte limit'));
                return;
              }
              chunks.push(chunk);
            });
            response.on('error', () =>
              reject(new Error('Photo transport failed')),
            );
            response.on('aborted', () =>
              reject(new Error('Photo transfer incomplete')),
            );
            response.on('end', () => {
              if (!size || (length && length !== size))
                return reject(new Error('Photo transfer incomplete'));
              resolve({
                response: {
                  status: 200,
                  bytes: Buffer.concat(chunks),
                  etag: response.headers.etag,
                  lastModified: response.headers['last-modified'],
                },
              });
            });
          },
        );
        req.setTimeout(15000, () => req.destroy(new Error('Photo timeout')));
        req.on('error', () => reject(new Error('Photo transport failed')));
        req.end();
      });
      if (result.response) return result.response;
      url = photoUrl(new URL(result.redirect!, url).href, this.allowedHosts);
    }
    throw new Error('Photo redirect limit');
  }
}
