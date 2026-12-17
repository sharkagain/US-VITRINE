import { categoryGroup } from '../shared/merchandise';
import { money } from '../shared/money';
export { money } from '../shared/money';
import type { StoreSettings } from '../shared/store';
import { NO_SIZE } from '../shared/types';
import type { Product, CartItem } from '../shared/types';
export type { Product, CartItem } from '../shared/types';
const fixtures: Omit<
  Product,
  | 'hasSizes'
  | 'sku'
  | 'stock'
  | 'published'
  | 'isDemo'
  | 'availability'
  | 'createdAt'
  | 'updatedAt'
  | 'version'
>[] = [
  {
    id: 'nk-01',
    brand: 'НЕ УКАЗАН',
    name: 'Кроссовки Court Low',
    category: 'Обувь',
    price: 24900,
    sizes: ['40', '41', '42', '43', '44'],
    images: ['/images/shoe-white1.png'],
  },
  {
    id: 'nb-02',
    brand: 'НЕ УКАЗАН',
    name: 'Кроссовки Suede Low',
    category: 'Обувь',
    price: 22900,
    sizes: ['40', '41', '42', '43'],
    images: ['/images/shoe-white2.png'],
  },
  {
    id: 'st-03',
    brand: 'НЕ УКАЗАН',
    name: 'Плащ с воротником',
    category: 'Одежда',
    price: 15900,
    sizes: ['S', 'M', 'L', 'XL'],
    images: ['/images/coat.jpg'],
  },
  {
    id: 'cp-04',
    brand: 'НЕ УКАЗАН',
    name: 'Куртка Field',
    category: 'Одежда',
    price: 27900,
    sizes: ['M', 'L', 'XL'],
    images: ['/images/jacket.jpg'],
  },
  {
    id: 'nk-05',
    brand: 'НЕ УКАЗАН',
    name: 'Кроссовки Everyday Low',
    category: 'Обувь',
    price: 11900,
    oldPrice: 15900,
    sizes: ['38', '39', '40', '41', '42'],
    images: ['/images/shoe-white3.png'],
  },
  {
    id: 'ac-06',
    brand: 'JOHN HARDY',
    name: 'Плетёный браслет',
    category: 'Аксессуары',
    price: 13900,
    oldPrice: 18900,
    sizes: ['Единый'],
    images: ['/images/bracelet.jpg'],
  },
  {
    id: 'st-07',
    brand: 'НЕ УКАЗАН',
    name: 'Лонгслив с V-вырезом',
    category: 'Одежда',
    price: 6900,
    sizes: ['S', 'M', 'L'],
    images: ['/images/shirt.jpg'],
  },
  {
    id: 'cp-08',
    brand: 'FJÄLLRÄVEN',
    name: 'Рюкзак Essentials',
    category: 'Аксессуары',
    price: 7900,
    sizes: ['Единый'],
    images: ['/images/bag.jpg'],
  },
];
export const demoProducts: Product[] = fixtures.map((p) => ({
  ...p,
  hasSizes: !p.sizes.includes('Единый'),
  sizes: p.sizes.includes('Единый') ? [] : p.sizes,
  sku: `DEMO-${p.id.toUpperCase()}`,
  stock: Object.fromEntries(
    p.sizes.map((s) => [s === 'Единый' ? NO_SIZE : s, 10]),
  ),
  published: true,
  isDemo: true,
  availability: 'available',
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
  version: 1,
}));
export const catalogRepository = {
  list: async (): Promise<Product[]> => {
    const response = await fetch('/api/catalog');
    if (!response.ok) throw new Error('Каталог недоступен');
    return (await response.json()).products;
  },
};
export function total(items: CartItem[], products = demoProducts) {
  return items.reduce(
    (sum, item) =>
      sum +
      (products.find((p) => p.id === item.id)?.price ?? 0) * item.quantity,
    0,
  );
}
export function orderText(items: CartItem[]) {
  return [
    'Здравствуйте! Хочу уточнить заказ ВИТРИНА US? (демонстрационный каталог):',
    ...items.map((i) => {
      const p = demoProducts.find((p) => p.id === i.id)!;
      return `${p.brand} ${p.name} [${p.id}], размер ${i.size}, ${i.quantity} шт. — ${money(p.price * i.quantity)}`;
    }),
    `Итого: ${money(total(items))}`,
    'Подскажите, пожалуйста, наличие, оплату и доставку.',
  ].join('\n');
}
export function managerUrl(username: string, items: CartItem[]) {
  return `https://t.me/${username}?text=${encodeURIComponent(orderText(items))}`;
}

// Saby folders and product types share a flat field. Keep the specific type
// and also include known clothing types in the public clothing section.
const clothingTypes = new Set([
  'ветровки',
  'зип-худи',
  'куртки',
  'лонгсливы',
  'поло',
  'рубашки',
  'свитшоты',
  'футболки',
  'худи',
  'штаны',
  'брюки',
  'джинсы',
  'шорты',
  'свитеры',
  'пуховики',
  'пальто',
  'толстовки',
  'кардиганы',
  'жилеты',
]);
export type SizeGroup = 'top' | 'bottom' | 'shoes';
export type MySizes = Record<SizeGroup, string>;
export type Filters = {
  brand: string;
  size: string;
  price: number | null;
  color?: string;
  sale?: boolean;
  sort: 'edit' | 'asc' | 'desc' | 'new';
};
export const defaultFilters: Filters = {
  brand: '',
  size: '',
  price: null,
  sort: 'edit',
};

export const normalizeSearch = (s: string) =>
  s
    .normalize('NFKC')
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .trim()
    .replace(/\s+/gu, ' ');
const bottomTypes = new Set([
  'брюки и джинсы',
  'штаны',
  'брюки',
  'джинсы',
  'шорты',
  'юбки',
]);
const shoeTypes = new Set([
  'кроссовки',
  'кеды',
  'ботинки',
  'туфли',
  'сандалии',
  'лоферы',
]);
const accessoryTypes = new Set([
  'сумки',
  'рюкзаки',
  'ремни',
  'браслеты',
  'головные уборы',
  'очки',
  'украшения',
]);
const groups = ['Одежда', 'Обувь', 'Аксессуары'] as const;
export const availableSizes = (p: Product) =>
  p.availability === 'available'
    ? (p.hasSizes ? p.sizes : [NO_SIZE]).filter((s) => p.stock[s] > 0)
    : [];
export const hasDiscount = (p: Product) =>
  typeof p.oldPrice === 'number' && p.oldPrice > p.price;

export function classification(p: Product, store?: StoreSettings) {
  const cat = normalizeSearch(p.category);
  const mapped = Object.entries(store?.categoryMapping ?? {}).find(
    ([k]) => normalizeSearch(k) === cat,
  )?.[1];
  if (mapped) return { ...mapped, type: mapped.type?.trim() || '' };
  const family = categoryGroup(p.category);
  if (family && normalizeSearch(family) !== cat) {
    const sizeGroup: SizeGroup | undefined =
      family === 'Обувь'
        ? 'shoes'
        : family === 'Одежда'
          ? bottomTypes.has(cat)
            ? 'bottom'
            : 'top'
          : undefined;
    return { group: family, type: p.category.trim(), sizeGroup };
  }
  if (clothingTypes.has(cat) || bottomTypes.has(cat))
    return {
      group: 'Одежда',
      type: p.category.trim(),
      sizeGroup: (bottomTypes.has(cat) ? 'bottom' : 'top') as SizeGroup,
    };
  if (shoeTypes.has(cat))
    return {
      group: 'Обувь',
      type: p.category.trim(),
      sizeGroup: 'shoes' as const,
    };
  if (accessoryTypes.has(cat))
    return {
      group: 'Аксессуары',
      type: p.category.trim(),
      sizeGroup: undefined,
    };
  const group = groups.find((g) => normalizeSearch(g) === cat);
  return {
    group,
    type: '',
    sizeGroup: group === 'Обувь' ? ('shoes' as const) : undefined,
  };
}

export function matchesCategory(
  p: Product,
  category: string,
  store?: StoreSettings,
  mySizes?: MySizes,
) {
  if (category === 'Всё') return true;
  if (category === 'SALE') return hasDiscount(p);
  if (category === 'Новинки')
    return store?.newProductIds?.includes(p.id) === true;
  const { group, type, sizeGroup } = classification(p, store);
  if (category === 'Мой размер') {
    const sizes = availableSizes(p);
    if (!p.hasSizes) return sizes.includes(NO_SIZE);
    return Boolean(
      sizeGroup &&
      mySizes?.[sizeGroup] &&
      sizes.some(
        (size) => normalizeSearch(size) === normalizeSearch(mySizes[sizeGroup]),
      ),
    );
  }
  return group === category || type === category;
}

export function storefrontCategories(
  products: Product[],
  store?: StoreSettings,
  mySizes?: MySizes,
) {
  const items = products.filter((p) => availableSizes(p).length > 0);
  const types = [
    ...new Set(
      items
        .map((p) => classification(p, store).type)
        .filter(
          (t) =>
            t &&
            ![
              'Всё',
              'Новинки',
              ...groups,
              'Мой размер',
              'SALE',
              'Без категории',
            ].includes(t),
        ),
    ),
  ].sort((a, b) => a.localeCompare(b, 'ru'));
  const all = [
    'Всё',
    'Новинки',
    'Одежда',
    'Обувь',
    'Мой размер',
    'Аксессуары',
    ...types,
    'SALE',
  ];
  const present = all.filter(
    (c) =>
      c === 'Всё' ||
      (c === 'Мой размер'
        ? items.some((p) => p.hasSizes)
        : items.some((p) => matchesCategory(p, c, store, mySizes))),
  );
  return [
    ...new Set([
      'Всё',
      ...(store?.sectionOrder ?? []).filter((c) => present.includes(c)),
      ...present,
    ]),
  ];
}

export function searchProduct(
  p: Product,
  query: string,
  store?: StoreSettings,
) {
  const { group, type } = classification(p, store);
  const searchable = normalizeSearch(
    [p.brand, p.name, p.category, group, type, p.sku, p.color]
      .filter(Boolean)
      .join(' '),
  );
  const collapse = (v: string) => v.replace(/[.\s–—-]+/g, '');
  const compact = collapse(searchable);
  return normalizeSearch(query)
    .split(' ')
    .every(
      (term) =>
        searchable.includes(term) ||
        Boolean(collapse(term) && compact.includes(collapse(term))),
    );
}

export function filterProducts(products: Product[], filters: Filters) {
  const result = products.filter(
    (p) =>
      (!filters.color ||
        normalizeSearch(p.color ?? '') === normalizeSearch(filters.color)) &&
      (!filters.sale || hasDiscount(p)) &&
      (!filters.brand || p.brand === filters.brand) &&
      (!filters.size || availableSizes(p).includes(filters.size)) &&
      (filters.price === null || p.price <= filters.price),
  );
  if (filters.sort === 'new')
    result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  else if (filters.sort !== 'edit')
    result.sort((a, b) =>
      filters.sort === 'asc' ? a.price - b.price : b.price - a.price,
    );
  return result;
}

export function displayName(p: Product) {
  const brand = p.brand.trim();
  if (!brand || normalizeSearch(brand) === 'не указан') return p.name;
  const words = brand
    .split(/\s+/u)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return (
    p.name
      .replace(new RegExp(`^${words.join('\\s+')}[\\s:·–—-]+`, 'iu'), '')
      .trim() || p.name
  );
}
