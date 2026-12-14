import type { CartItem } from './catalog';

export function readSaved<T>(
  key: string,
  fallback: T,
  validate: (v: unknown) => v is T,
): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return validate(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
export const validFavorites = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  new Set(v).size === v.length &&
  v.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 80);
export const validCart = (v: unknown): v is CartItem[] => {
  if (!Array.isArray(v)) return false;
  const keys = new Set<string>();
  return v.every((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('id' in item) ||
      !('size' in item) ||
      !('quantity' in item)
    )
      return false;
    if (
      typeof item.id !== 'string' ||
      typeof item.size !== 'string' ||
      typeof item.quantity !== 'number' ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 99
    )
      return false;
    if (
      !item.id.length ||
      item.id.length > 80 ||
      !item.size.length ||
      item.size.length > 24
    )
      return false;
    if (
      'unitPrice' in item &&
      (typeof item.unitPrice !== 'number' ||
        !Number.isInteger(item.unitPrice) ||
        item.unitPrice < 0)
    )
      return false;
    const key = JSON.stringify([item.id, item.size]);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
};
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
