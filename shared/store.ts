export type CategoryMapping = {
  group: 'Одежда' | 'Обувь' | 'Аксессуары';
  type?: string;
  sizeGroup?: 'top' | 'bottom' | 'shoes';
};

export type StoreSettings = {
  saleProductId?: string;
  saleImage?: string;
  city?: string;
  address?: string;
  yandexUrl?: string;
  gisUrl?: string;
  about?: string;
  hours?: string;
  fitting?: string;
  delivery?: string;
  payment?: string;
  returns?: string;
  reviewsUrl?: string;
  telegramUrl?: string;
  vkUrl?: string;
  orderText?: string;
  categoryMapping?: Record<string, CategoryMapping>;
  sectionOrder?: string[];
  newProductIds?: string[];
};

export const DEFAULT_STORE: StoreSettings = {
  city: 'Воронеж',
  address: 'Проспект Революции, 38',
  yandexUrl: 'https://yandex.ru/maps/org/us_/39189995108/',
  telegramUrl: 'https://t.me/UndeadStore',
  vkUrl: 'https://m.vk.ru/undeadstor',
};

export function normalizeStoreSettings(store?: StoreSettings): StoreSettings {
  return { ...DEFAULT_STORE, ...store };
}

export type StoreCollection = {
  id: string;
  title: string;
  productIds: string[];
  coverProductId?: string;
  published: boolean;
  version: number;
};
