import { titleCaseUS } from '../shared/merchandise';
import type { Product } from '../shared/types';

type Editable = Pick<
  Product,
  | 'name'
  | 'brand'
  | 'category'
  | 'color'
  | 'price'
  | 'oldPrice'
  | 'images'
  | 'modelImages'
  | 'published'
  | 'isDemo'
  | 'stock'
  | 'hasSizes'
  | 'stockConfirmed'
  | 'sizeNote'
>;
export type EditRequest = Omit<Editable, 'color'> & {
  color?: string | null;
  manufacturerSku?: string | null;
  manualCategory?: boolean;
  version?: number;
};
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const entries = (stock: Product['stock']) =>
  Object.keys(stock)
    .sort()
    .map((k) => [k, stock[k]]);
const sameStock = (
  a: Pick<Product, 'stock' | 'hasSizes'>,
  b: Pick<Product, 'stock' | 'hasSizes'>,
) => a.hasSizes === b.hasSizes && same(entries(a.stock), entries(b.stock));
const groups = [
  { label: 'название', keys: ['name'] },
  { label: 'бренд', keys: ['brand'] },
  { label: 'категория', keys: ['category'] },
  { label: 'цвет', keys: ['color'] },
  { label: 'цена', keys: ['price', 'oldPrice'] },
  { label: 'фотографии', keys: ['images', 'modelImages'] },
  { label: 'публикация', keys: ['published'] },
  { label: 'тип карточки', keys: ['isDemo'] },
] as const;

export function rebaseEditor(
  baseline: EditRequest,
  draft: EditRequest,
  latest: Product,
  options: {
    initialSku?: string;
    latestSku?: string;
    withoutStock?: boolean;
    lockedStock?: boolean;
    lockedPrice?: boolean;
  } = {},
) {
  const clean = (key: keyof Editable, v: unknown) =>
    key === 'name' && typeof v === 'string'
      ? titleCaseUS(v)
      : key === 'color'
        ? v || null
        : key === 'modelImages'
          ? (v ?? [])
          : v;
  const merged: EditRequest = {
    ...draft,
    version: latest.version,
    sizeNote: latest.sizeNote,
  };
  const conflicts: string[] = [];
  for (const { keys, label } of groups) {
    if (label === 'цена' && options.lockedPrice) continue;
    const changed = keys.some(
      (k) => !same(clean(k, draft[k]), clean(k, baseline[k])),
    );
    const remote = keys.some(
      (k) => !same(clean(k, latest[k]), clean(k, baseline[k])),
    );
    if (
      changed &&
      remote &&
      keys.some((k) => !same(clean(k, draft[k]), clean(k, latest[k])))
    )
      conflicts.push(label);
    if (!changed) {
      // A color clear must be explicit, including local Saby presentation edits.
      const fields = Object.fromEntries(
        keys.map((k) => [
          k,
          k === 'color' ? (latest.color ?? null) : latest[k],
        ]),
      );
      Object.assign(merged, fields);
      if (label === 'категория') delete merged.manualCategory;
    }
  }
  if (options.lockedPrice) {
    merged.price = latest.price;
    merged.oldPrice = latest.oldPrice;
  }
  if (
    draft.manufacturerSku === undefined ||
    same(draft.manufacturerSku ?? '', options.initialSku ?? '')
  )
    delete merged.manufacturerSku;
  else if (
    (options.initialSku ?? '') !== (options.latestSku ?? '') &&
    (draft.manufacturerSku ?? '') !== (options.latestSku ?? '')
  )
    conflicts.push('артикул производителя');
  const localChanged = !sameStock(baseline, draft);
  const remoteChanged = !sameStock(baseline, latest);
  const confirms =
    draft.stockConfirmed === true && baseline.stockConfirmed !== true;
  let stockConflict =
    options.lockedStock === true &&
    localChanged &&
    !options.withoutStock &&
    !sameStock(draft, latest);
  merged.stockConfirmed = latest.stockConfirmed;
  if (options.withoutStock || options.lockedStock || !localChanged) {
    merged.stock = latest.stock;
    merged.hasSizes = latest.hasSizes;
    if (
      confirms &&
      !remoteChanged &&
      !options.withoutStock &&
      !options.lockedStock
    )
      merged.stockConfirmed = true;
    if (
      confirms &&
      remoteChanged &&
      !options.withoutStock &&
      !options.lockedStock
    )
      stockConflict = true;
  } else if (!remoteChanged) {
    if (draft.stockConfirmed === true) merged.stockConfirmed = true;
  } else {
    const keys = Object.keys(baseline.stock);
    const sameKeys = (p: Pick<Product, 'stock' | 'hasSizes'>) =>
      p.hasSizes === baseline.hasSizes &&
      keys.length === Object.keys(p.stock).length &&
      keys.every((k) => Object.hasOwn(p.stock, k));
    if (!sameKeys(latest) || !sameKeys(draft)) {
      stockConflict = !sameStock(latest, draft);
    } else {
      const stock = { ...latest.stock };
      for (const size of keys) {
        if (draft.stock[size] === baseline.stock[size]) continue;
        if (
          latest.stock[size] !== baseline.stock[size] &&
          latest.stock[size] !== draft.stock[size]
        ) {
          stockConflict = true;
          continue;
        }
        stock[size] = draft.stock[size];
      }
      merged.stock = stock;
      merged.hasSizes = latest.hasSizes;
    }
  }
  return { input: merged, conflicts, stockConflict };
}
