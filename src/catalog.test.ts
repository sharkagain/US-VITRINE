import { describe, it, expect } from 'vitest';
import { total, orderText, managerUrl, demoProducts } from './catalog';
import { validCart, validFavorites, readSaved } from './storage';
describe('Заказ', () => {
  const items = [
    { id: 'nk-01', size: '42', quantity: 2 },
    { id: 'st-03', size: 'M', quantity: 1 },
  ];
  it('считает сумму нескольких товаров и количества', () =>
    expect(total(items)).toBe(65700));
  it('формирует состав заказа с размерами и количеством', () => {
    expect(orderText(items)).toContain('размер 42, 2 шт.');
    expect(orderText(items)).toContain('st-03');
    expect(orderText(items)).toContain('демонстрационный');
  });
  it('создаёт ссылку на конкретного менеджера с текстом', () => {
    const u = new URL(managerUrl('shop_manager', items));
    expect(u.pathname).toBe('/shop_manager');
    expect(u.searchParams.get('text')).toBe(orderText(items));
  });
  it('считает пустую корзину', () => expect(total([])).toBe(0));
});
describe('Сохранённые данные', () => {
  it('принимает корректную корзину', () =>
    expect(validCart([{ id: 'nk-01', size: '42', quantity: 1 }])).toBe(true));
  it('отбрасывает повреждённые или устаревшие данные', () => {
    for (const v of [
      null,
      {},
      [{ id: '', size: '42', quantity: 1 }],
      [{ id: 'nk-01', size: '', quantity: 1 }],
      [{ id: 'nk-01', size: '42', quantity: -1 }],
      [{ id: 'nk-01', size: '42', quantity: 1.5 }],
    ])
      expect(validCart(v)).toBe(false);
  });
  it('проверяет избранное', () => {
    expect(validFavorites([demoProducts[0].id])).toBe(true);
    expect(validFavorites(['new-server-id'])).toBe(true);
    expect(validFavorites([''])).toBe(false);
  });
  it('работает без доступного хранилища', () =>
    expect(readSaved('x', [], validCart)).toEqual([]));
});

describe('Уникальность позиций', () => {
  it('отбрасывает дубли одной позиции, но разрешает разные размеры', () => {
    expect(
      validCart([
        { id: 'nk-01', size: '42', quantity: 1 },
        { id: 'nk-01', size: '42', quantity: 2 },
      ]),
    ).toBe(false);
    expect(
      validCart([
        { id: 'nk-01', size: '42', quantity: 1 },
        { id: 'nk-01', size: '43', quantity: 2 },
      ]),
    ).toBe(true);
    expect(validFavorites(['nk-01', 'nk-01'])).toBe(false);
  });
});
