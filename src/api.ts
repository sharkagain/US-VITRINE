import type { Session } from '../shared/types';
let csrfToken = '',
  sessionToken = '';
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
  if (csrfToken) headers.set('X-CSRF-Token', csrfToken);
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  }).catch(() => {
    if (options.signal?.aborted)
      throw options.signal.reason ?? new DOMException('Aborted', 'AbortError');
    throw new Error('Нет соединения с сервером. Проверьте сеть и повторите.');
  });
  const data = await response
    .json()
    .catch(() => ({ error: 'Некорректный ответ сервера' }));
  if (!response.ok) {
    const retry = response.headers.get('Retry-After');
    const retryAfterMs =
      retry === null
        ? undefined
        : /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Date.parse(retry) - Date.now();
    throw new ApiError(
      response.status,
      data.error ?? 'Сервис временно недоступен',
      retryAfterMs !== undefined && Number.isFinite(retryAfterMs)
        ? Math.max(0, retryAfterMs)
        : undefined,
    );
  }
  return data as T;
}
export async function savedIllustrationFrame(
  product: string,
  index: number,
  signal: AbortSignal,
): Promise<Blob> {
  const headers = new Headers();
  if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
  const response = await fetch(
    `/api/admin/products/${encodeURIComponent(product)}/illustration/frames/${index}`,
    {
      headers,
      signal,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    },
  );
  if (!response.ok || response.headers.get('Content-Type') !== 'image/webp')
    throw new Error('Сохранённый ракурс недоступен.');
  return response.blob();
}
export function applySession(value: Session) {
  csrfToken = value.csrfToken ?? '';
  sessionToken = value.sessionToken ?? '';
  return value;
}
