import { it, expect, describe } from 'vitest';
import { safeInsets, normalizeManager, isManagerConfigured } from './platform';
it('считает Telegram device + content ровно один раз и отвергает некорректные значения', () => {
  expect(safeInsets({ top: 47, bottom: 34 }, { top: 56, bottom: 0 })).toEqual({
    top: 103,
    bottom: 34,
    left: 0,
    right: 0,
  });
  expect(safeInsets({ top: NaN, bottom: -20 }, { top: Infinity })).toEqual({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  });
  expect(safeInsets()).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
});

describe('Конфигурация менеджера', () => {
  it('принимает username с пробелами и @ после нормализации', () => {
    expect(normalizeManager(' @shop_manager ')).toBe('shop_manager');
    expect(isManagerConfigured(normalizeManager(' @shop_manager '))).toBe(true);
  });
  it('отклоняет пустые, короткие и небезопасные значения', () => {
    for (const value of [
      '',
      'abc',
      'https://t.me/shop_manager',
      'test?text=other',
      'test/manager',
      'a'.repeat(33),
    ])
      expect(isManagerConfigured(value)).toBe(false);
  });
});
