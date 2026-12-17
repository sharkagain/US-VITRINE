import { describe, expect, it } from 'vitest';
import { wholeSalePercent } from '../shared/money';

describe('процент скидки для витрины', () => {
  it.each([
    [10000, 8930, 10],
    [65000, 59000, 9],
    [65000, 61750, 5],
    [65000, 58500, 10],
    [65000, 55250, 15],
    [65000, 52000, 20],
    [65000, 48750, 25],
    [65000, 45500, 30],
    [65000, 39000, 40],
    [65000, 32500, 50],
    [10000, 9999, 0],
    [89.99, 80.991, 10],
  ])('для старой цены %s и новой %s отображает %s%', (old, price, shown) => {
    expect(wholeSalePercent(old, price)).toBe(shown);
  });
});
