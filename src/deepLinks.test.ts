import { describe, expect, it } from 'vitest';
import { readDestination } from './deepLinks';
import {
  managerLink,
  orderMessage,
  resourceLink,
  resourcePreview,
} from '../server/links';

describe('public resource links', () => {
  const base = 'https://catalog.example';
  const id = '1ca94673-d25a-44a7-ae55-03ce9cfd01e5';
  const orderId = 'c'.repeat(64);

  it('keeps Telegram product and private order links compatible', () => {
    for (const [kind, value] of [
      ['product', id],
      ['order', orderId],
    ] as const) {
      const url = new URL(resourceLink(base, 'demo_bot', kind, value));
      const payload = url.searchParams.get('startapp')!;
      expect(
        readDestination(
          '',
          new URLSearchParams({ start_param: payload }).toString(),
        ),
      ).toEqual({ kind, id: value });
      expect(
        readDestination(
          new URL(resourceLink(base, undefined, kind, value)).search,
        ),
      ).toEqual({ kind, id: value });
    }
  });

  it('supports direct and startapp collection links, without accepting arbitrary paths', () => {
    const direct = new URL(resourceLink(base, undefined, 'collection', id));
    expect(direct.pathname).toBe('/c/' + id);
    expect(readDestination('', undefined, direct.pathname)).toEqual({
      kind: 'collection',
      id,
    });
    const telegramUrl = new URL(
      resourceLink(base, 'demo_bot', 'collection', id),
    );
    expect(
      readDestination(
        '?tgWebAppStartParam=' + telegramUrl.searchParams.get('startapp'),
      ),
    ).toEqual({ kind: 'collection', id });
    expect(
      readDestination('?tgWebAppStartParam=c_broken', undefined, '/c/broken'),
    ).toBeNull();
  });

  it('keeps large draft links bounded and escapes public previews', () => {
    const draft = orderMessage(
      'manager',
      'Заказ',
      Array(50).fill('Позиция '.repeat(60)),
      'Ссылка на заявку',
    );
    expect(managerLink('manager', draft)!.length).toBeLessThan(3501);
    expect(draft).toContain('Ссылка на заявку');
    const html = resourcePreview('<head></head>', {
      url: base + '/?product=' + id,
      title: 'Вещь"><script>',
      image: 'https://outside.example/image',
    });
    expect(html).toContain('Вещь&quot;&gt;&lt;script&gt;');
    expect(html).not.toContain('og:image');
  });
});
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
