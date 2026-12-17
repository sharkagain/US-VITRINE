import { NO_SIZE } from './types';

export type SizeRename = { from: string; to: string };

const normalize = (value: string) =>
  value.normalize('NFKC').trim().toUpperCase();
const reserved = new Set(
  [NO_SIZE, '__proto__', 'prototype', 'constructor'].map(normalize),
);
function validSizeLabel(to: string) {
  const key = normalize(to);
  return Boolean(
    key &&
    !reserved.has(key) &&
    to === to.trim() &&
    to.length <= 24 &&
    !/[\p{Cc}\p{Cf}]/u.test(to),
  );
}

export function splitStockTotal(
  hasSizes: boolean,
  current: Record<string, number>,
  rows: readonly { size: string; quantity: number }[],
  allowChangedTotal = false,
): Record<string, number> | null {
  if (
    hasSizes ||
    Object.keys(current).length !== 1 ||
    !Object.hasOwn(current, NO_SIZE) ||
    rows.length < 1 ||
    rows.length > 30
  )
    return null;
  const keys = new Set<string>();
  let total = 0;
  for (const { size, quantity } of rows) {
    const key = normalize(size);
    if (
      !validSizeLabel(size) ||
      keys.has(key) ||
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > 99999
    )
      return null;
    keys.add(key);
    total += quantity;
  }
  return allowChangedTotal || total === current[NO_SIZE]
    ? Object.fromEntries(rows.map(({ size, quantity }) => [size, quantity]))
    : null;
}

/** Rename only existing variants, without merging or swapping stock rows. */
export function renameStockSizes(
  current: Record<string, number>,
  input: Record<string, number>,
  hasSizes: boolean,
  renames: readonly SizeRename[],
) {
  if (!renames.length) return input;
  if (
    !hasSizes ||
    Object.keys(input).length !== Object.keys(current).length ||
    !Object.keys(current).every((key) => Object.hasOwn(input, key))
  )
    return null;
  const names = new Set(Object.keys(current).map(normalize));
  const seen = new Map<string, string>();
  for (const { from, to } of renames) {
    const key = normalize(to);
    if (
      !Object.hasOwn(current, from) ||
      seen.has(from) ||
      (from !== to && Object.hasOwn(current, to)) ||
      !validSizeLabel(to) ||
      (normalize(from) !== key && names.has(key))
    )
      return null;
    names.add(key);
    seen.set(from, to);
  }
  return Object.fromEntries(
    Object.entries(input).map(([size, n]) => [seen.get(size) ?? size, n]),
  );
}

export function appendStockSizes(
  current: Record<string, number>,
  rows: readonly { size: string; quantity: number }[],
) {
  if (Object.keys(current).length + rows.length > 30) return null;
  const keys = new Set(Object.keys(current).map(normalize));
  const result = { ...current };
  for (const { size, quantity } of rows) {
    const key = normalize(size);
    if (
      !validSizeLabel(size) ||
      keys.has(key) ||
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > 99999
    )
      return null;
    keys.add(key);
    result[size] = quantity;
  }
  return result;
}
