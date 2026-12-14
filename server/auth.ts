import { createHmac, timingSafeEqual } from 'node:crypto';
import type { User } from '../shared/types';

export function verifyInitData(
  raw: string,
  botToken: string,
  now = Math.floor(Date.now() / 1000),
): User {
  if (!botToken || raw.length > 16384)
    throw new Error('Авторизация Telegram недоступна');
  const params = new URLSearchParams(raw),
    keys = [...params.keys()];
  if (new Set(keys).size !== keys.length)
    throw new Error('Повторяющиеся поля initData');
  const hash = params.get('hash') ?? '',
    date = Number(params.get('auth_date'));
  if (
    !/^[a-f0-9]{64}$/i.test(hash) ||
    !Number.isInteger(date) ||
    now - date > 300 ||
    date - now > 30
  )
    throw new Error('Данные Telegram недействительны или устарели');
  params.delete('hash');
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex')))
    throw new Error('Подпись Telegram неверна');
  const user: unknown = JSON.parse(params.get('user') ?? 'null');
  if (
    !user ||
    typeof user !== 'object' ||
    !('id' in user) ||
    typeof user.id !== 'number' ||
    !Number.isSafeInteger(user.id) ||
    user.id <= 0 ||
    !('first_name' in user) ||
    typeof user.first_name !== 'string'
  )
    throw new Error('Пользователь Telegram отсутствует');
  return {
    id: user.id,
    first_name: user.first_name.slice(0, 100),
    ...('last_name' in user && typeof user.last_name === 'string'
      ? { last_name: user.last_name.slice(0, 100) }
      : {}),
    ...('username' in user && typeof user.username === 'string'
      ? { username: user.username.slice(0, 100) }
      : {}),
  };
}
