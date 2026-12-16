import type { Session } from '../shared/types';
let csrfToken = '',
  sessionToken = '';
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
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
    throw new Error('Нет соединения с сервером. Проверьте сеть и повторите.');
  });
  const data = await response
    .json()
    .catch(() => ({ error: 'Некорректный ответ сервера' }));
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error ?? 'Сервис временно недоступен',
    );
  return data as T;
}
export function applySession(value: Session) {
  csrfToken = value.csrfToken ?? '';
  sessionToken = value.sessionToken ?? '';
  return value;
}
