import { readFile, lstat } from 'node:fs/promises';
import { z } from 'zod';
import {
  SabyError,
  endpoints,
  type Endpoint,
  type SabyConfig,
} from './contracts';
import { PhotoDownloader } from './photo-download';
const credentials = z
  .object({
    app_client_id: z.string().min(1).max(4096),
    app_secret: z.string().min(1).max(4096),
    secret_key: z.string().min(1).max(4096),
  })
  .strict();
export type Credentials = z.infer<typeof credentials>;
export type Http = (url: string, options: RequestInit) => Promise<Response>;
export class SabyClient {
  private token: string | null = null;
  private fingerprint = '';
  private authorizing: Promise<string> | null = null;
  private next = 0;
  private rate: Promise<void> = Promise.resolve();
  constructor(
    private credentialFile: string | undefined,
    private http: Http = fetch,
    private interval = 1500,
    private photos = new PhotoDownloader(new Set(['api.sbis.ru'])),
  ) {}
  configured() {
    return Boolean(this.credentialFile);
  }
  private async load(): Promise<Credentials> {
    if (!this.credentialFile) throw new SabyError('credentials_missing');
    try {
      const stat = await lstat(this.credentialFile);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        stat.size > 16384 ||
        (stat.mode & 0o077) !== 0
      )
        throw new Error();
      const text = await readFile(this.credentialFile, 'utf8');
      const data = credentials.parse(JSON.parse(text));
      if (this.fingerprint !== text) {
        this.fingerprint = text;
        this.token = null;
      }
      return data;
    } catch {
      throw new SabyError('credentials_invalid');
    }
  }
  private async throttle() {
    const pending = this.rate.then(async () => {
      while (Date.now() < this.next)
        await new Promise((r) => setTimeout(r, this.next - Date.now()));
      this.next = Date.now() + this.interval;
    });
    this.rate = pending.catch(() => {});
    await pending;
  }
  private async json(url: string, options: RequestInit) {
    await this.throttle();
    let response: Response;
    try {
      response = await this.http(url, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new SabyError('network');
    } finally {
      this.next = Math.max(this.next, Date.now() + this.interval);
    }
    if (response.status === 429) {
      const retry = response.headers.get('retry-after');
      let ms =
        retry && /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : retry
            ? Date.parse(retry) - Date.now()
            : 60000;
      ms = Number.isFinite(ms) ? Math.min(86400000, Math.max(1000, ms)) : 60000;
      throw new SabyError('rate_limit', ms);
    }
    if (!response.ok)
      throw new SabyError(
        response.status === 401
          ? 'unauthorized'
          : response.status === 403
            ? 'permission'
            : `http_${response.status}`,
      );
    if (!response.body) throw new SabyError('empty_response');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4 * 1024 * 1024) {
        await reader.cancel();
        throw new SabyError('response_limit');
      }
      chunks.push(value);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new SabyError('invalid_json');
    }
  }
  async authorize(force = false): Promise<string> {
    const data = await this.load();
    if (force) this.token = null;
    if (this.token) return this.token;
    if (!this.authorizing)
      this.authorizing = (async () => {
        const result = await this.json(
          'https://online.sbis.ru/oauth/service/',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          },
        );
        const parsed = z
          .object({
            token: z
              .string()
              .min(1)
              .max(16384)
              .regex(/^[^\x00-\x20\x7f]+$/),
          })
          .safeParse(result);
        if (!parsed.success) throw new SabyError('auth_contract');
        this.token = parsed.data.token;
        return this.token;
      })().finally(() => {
        this.authorizing = null;
      });
    return this.authorizing;
  }
  async get(
    endpoint: Endpoint,
    params: Record<string, string | number | boolean | number[]>,
    config: SabyConfig,
    externalId?: string,
  ): Promise<unknown> {
    const url = new URL(
      endpoint === 'detail'
        ? `/retail/nomenclature/${z.string().uuid().parse(externalId)}`
        : endpoints[endpoint],
      'https://api.sbis.ru',
    );
    if (endpoint === 'balances') config = { ...config, arrayEncoding: 'json' };
    for (const [key, value] of Object.entries(params))
      if (Array.isArray(value)) {
        if (!config.arrayEncoding)
          throw new SabyError('contract_array_encoding');
        if (config.arrayEncoding === 'repeat')
          for (const entry of value)
            url.searchParams.append(key, String(entry));
        else
          url.searchParams.set(
            key,
            config.arrayEncoding === 'json'
              ? JSON.stringify(value)
              : value.join(','),
          );
      } else url.searchParams.set(key, String(value));
    let temporaryRetries = 0,
      refreshed = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const token = await this.authorize();
      try {
        return await this.json(url.href, {
          method: 'GET',
          headers: { 'X-SBISAccessToken': token, Accept: 'application/json' },
        });
      } catch (error) {
        if (
          error instanceof SabyError &&
          error.code === 'unauthorized' &&
          !refreshed
        ) {
          refreshed = true;
          this.token = null;
          continue;
        }
        if (
          error instanceof SabyError &&
          error.code === 'http_500' &&
          temporaryRetries < 2
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, 2500 * 2 ** temporaryRetries++),
          );
          continue;
        }
        throw error;
      }
    }
    throw new SabyError('unauthorized');
  }
  async photo(
    url: string,
    config: SabyConfig,
    validators: { etag?: string; lastModified?: string } = {},
  ) {
    if (!config.imageAuth) throw new SabyError('contract_image_auth');
    let temporaryRetries = 0,
      refreshed = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const accessToken =
          config.imageAuth === 'sbis-token'
            ? await this.authorize()
            : undefined;
        await this.throttle();
        return await this.photos.get(url, {
          ...validators,
          ...(accessToken ? { accessToken } : {}),
        });
      } catch (error) {
        if (
          error instanceof SabyError &&
          error.code === 'unauthorized' &&
          config.imageAuth === 'sbis-token' &&
          !refreshed
        ) {
          refreshed = true;
          this.token = null;
          continue;
        }
        if (
          error instanceof SabyError &&
          error.code === 'http_500' &&
          temporaryRetries < 2
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, 2500 * 2 ** temporaryRetries++),
          );
          continue;
        }
        if (error instanceof SabyError) throw error;
        throw new SabyError('image_transport');
      } finally {
        this.next = Math.max(this.next, Date.now() + this.interval);
      }
    }
    throw new SabyError('unauthorized');
  }
}
