import type { Product, CartItem } from '../shared/types';
export type { Product, CartItem } from '../shared/types';
const fixtures: Omit<
  Product,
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
    condition: 'Новый · с коробкой',
    description:
      'Низкий силуэт и спокойная палитра для повседневных образов. Демонстрационная карточка: наличие и характеристики условные.',
    images: ['/images/shoe-white1.png'],
  },
  {
    id: 'nb-02',
    brand: 'НЕ УКАЗАН',
    name: 'Кроссовки Suede Low',
    category: 'Обувь',
    price: 22900,
    sizes: ['40', '41', '42', '43'],
    condition: 'Новый · с коробкой',
    description:
      'Низкие кроссовки с замшевыми вставками и светлой подошвой. Комфорт на каждый день. Демонстрационный товар.',
    images: ['/images/shoe-white2.png'],
  },
  {
    id: 'st-03',
    brand: 'НЕ УКАЗАН',
    name: 'Плащ с воротником',
    category: 'Одежда',
    price: 15900,
    sizes: ['S', 'M', 'L', 'XL'],
    condition: 'Новый · с бирками',
    description:
      'Прямой силуэт, отложной воротник и лаконичные детали. Верхний слой для города. Демонстрационный товар.',
    images: ['/images/coat.jpg'],
  },
  {
    id: 'cp-04',
    brand: 'НЕ УКАЗАН',
    name: 'Куртка Field',
    category: 'Одежда',
    price: 27900,
    sizes: ['M', 'L', 'XL'],
    condition: 'Новый · с бирками',
    description:
      'Рабочая классика в современном гардеробе. Плотная ткань, прямой крой и функциональные карманы. Демонстрационный товар.',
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
    condition: 'Новый · с коробкой',
    description:
      'Чистые линии и универсальный низкий силуэт. Классика, которая работает с любым образом. Демонстрационный товар.',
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
    condition: 'Новый',
    description:
      'Плетёный браслет с декоративной застёжкой. Демонстрационный товар.',
    images: ['/images/bracelet.jpg'],
  },
  {
    id: 'st-07',
    brand: 'НЕ УКАЗАН',
    name: 'Лонгслив с V-вырезом',
    category: 'Одежда',
    price: 6900,
    sizes: ['S', 'M', 'L'],
    condition: 'Новый · с бирками',
    description:
      'Лонгслив с длинным рукавом и V-образным вырезом. Универсальный базовый слой. Демонстрационный товар.',
    images: ['/images/shirt.jpg'],
  },
  {
    id: 'cp-08',
    brand: 'FJÄLLRÄVEN',
    name: 'Рюкзак Essentials',
    category: 'Аксессуары',
    price: 7900,
    sizes: ['Единый'],
    condition: 'Новый · с бирками',
    description:
      'Компактный рюкзак для вещей, которые всегда с собой. Регулируемые лямки. Демонстрационный товар.',
    images: ['/images/bag.jpg'],
  },
];
export const demoProducts: Product[] = fixtures.map((p) => ({
  ...p,
  sku: `DEMO-${p.id.toUpperCase()}`,
  stock: Object.fromEntries(p.sizes.map((s) => [s, 10])),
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
    maximumFractionDigits: 0,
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
    'Здравствуйте! Хочу уточнить заказ VITRINA US (демонстрационный каталог):',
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
