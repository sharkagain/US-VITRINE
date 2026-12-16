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
export const money = (n: number) =>
  new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency: 'RUB',
    maximumFractionDigits: 2,
  }).format(n);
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
export function matchesCategory(p: Product, category: string) {
  return (
    category === 'Всё' ||
    p.category === category ||
    (category === 'SALE' && !!p.oldPrice) ||
    (category === 'Одежда' &&
      clothingTypes.has(p.category.trim().toLowerCase()))
  );
}
export function storefrontCategories(products: Product[]) {
  const values = new Set(products.map((p) => p.category));
  const result = [
    'Всё',
    ...['Обувь', 'Одежда', 'Аксессуары'].filter((c) =>
      products.some((p) => matchesCategory(p, c)),
    ),
  ];
  for (const c of [...values].sort((a, b) => a.localeCompare(b, 'ru'))) {
    if (c && !result.includes(c) && c !== 'Без категории' && c !== 'SALE')
      result.push(c);
  }
  if (products.some((p) => matchesCategory(p, 'SALE'))) result.push('SALE');
  return result;
}
