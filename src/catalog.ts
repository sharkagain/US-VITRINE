export type Product = {
  id: string;
  brand: string;
  name: string;
  category: string;
  price: number;
  oldPrice?: number;
  sizes: string[];
  condition: string;
  description: string;
  images: string[];
};
export const demoProducts: Product[] = [
  {
    id: 'nk-01',
    brand: 'NIKE',
    name: 'Кроссовки Court Low',
    category: 'Обувь',
    price: 24900,
    sizes: ['40', '41', '42', '43', '44'],
    condition: 'Новый · с коробкой',
    description:
      'Низкий силуэт и спокойная палитра для повседневных образов. Демонстрационная карточка: наличие и характеристики условные.',
    images: ['/images/shoe-1.jpg', '/images/shoe-2.jpg'],
  },
  {
    id: 'nb-02',
    brand: 'NEW BALANCE',
    name: 'Кроссовки Suede Low',
    category: 'Обувь',
    price: 22900,
    sizes: ['40', '41', '42', '43'],
    condition: 'Новый · с коробкой',
    description:
      'Сложная фактура замши и сетки в спокойной палитре. Комфорт на каждый день. Демонстрационный товар.',
    images: ['/images/shoe-3.jpg'],
  },
  {
    id: 'st-03',
    brand: 'STÜSSY',
    name: 'Хлопковый плащ',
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
    brand: 'CARHARTT WIP',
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
    brand: 'NIKE',
    name: 'Кроссовки Everyday Low',
    category: 'Обувь',
    price: 11900,
    oldPrice: 15900,
    sizes: ['38', '39', '40', '41', '42'],
    condition: 'Новый · с коробкой',
    description:
      'Чистые линии и универсальный низкий силуэт. Классика, которая работает с любым образом. Демонстрационный товар.',
    images: ['/images/shoe-4.jpg'],
  },
  {
    id: 'ac-06',
    brand: 'ACNE STUDIOS',
    name: 'Рюкзак Canvas',
    category: 'Аксессуары',
    price: 13900,
    oldPrice: 18900,
    sizes: ['Единый'],
    condition: 'Новый · с бирками',
    description:
      'Городской рюкзак с накладным карманом и ручками. Для вещей, которые нужны каждый день. Демонстрационный товар.',
    images: ['/images/bag.jpg'],
  },
  {
    id: 'st-07',
    brand: 'STÜSSY',
    name: 'Хлопковый лонгслив',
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
    brand: 'CARHARTT WIP',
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
// Replace this adapter with an HTTP implementation when the backend is ready.
export const catalogRepository = {
  list: async (): Promise<Product[]> => demoProducts,
};
export type CartItem = { id: string; size: string; quantity: number };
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
