import { describe, it, expect } from 'vitest';
import { normalizeManager, isManagerConfigured } from './platform';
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
