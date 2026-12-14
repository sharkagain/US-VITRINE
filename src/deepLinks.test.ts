import { it, expect } from 'vitest';
import { readDestination } from './deepLinks';
it('разбирает HTTPS и Telegram startapp, включая UTF-8 и некорректные данные', () => {
  expect(readDestination('?product=shoe&mode=demo')).toEqual({
    kind: 'product',
    id: 'shoe',
  });
  expect(readDestination('?order=abc')).toEqual({ kind: 'order', id: 'abc' });
  const encoded = Buffer.from('вещь-42').toString('base64url');
  expect(readDestination(`?tgWebAppStartParam=p_${encoded}`)).toEqual({
    kind: 'product',
    id: 'вещь-42',
  });
  expect(
    readDestination(
      '',
      `start_param=o_${Buffer.from('abc').toString('base64url')}`,
    ),
  ).toEqual({ kind: 'order', id: 'abc' });
  expect(readDestination('?tgWebAppStartParam=p__')).toBeNull();
});
