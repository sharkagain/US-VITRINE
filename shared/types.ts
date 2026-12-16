import type { Spin360 } from './spin360';
import type { StoreSettings } from './store';
export const NO_SIZE = 'Без размера';
export type Product = {
  id: string;
  sku: string;
  brand: string;
  name: string;
  category: string;
  price: number;
  oldPrice?: number;
  sizeNote?: string;
  color?: string;
  sizes: string[];
  stock: Record<string, number>;
  stockConfirmed?: boolean;
  hasSizes: boolean;
  images: string[];
  /** Gallery files showing a supplier's example of this model. */
  modelImages?: string[];
  spin360?: Spin360;
  illustration360?: { kind: 'illustration'; approved: true; frames: string[] };
  /** An editor or a matched pair verified front and back for the first two images. */
  photoAngles?: boolean;
  published: boolean;
  isDemo: boolean;
  availability: 'available' | 'sold_out';
  createdAt: string;
  updatedAt: string;
  version: number;
  archivedAt?: string;
};
export type CartItem = {
  id: string;
  size: string;
  quantity: number;
  unitPrice?: number;
};
export type User = {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
};
export type Session = {
  user: User | null;
  isAdmin: boolean;
  role?: 'owner' | 'seller';
  csrfToken?: string;
  sessionToken?: string;
};
export type Settings = {
  manager: string;
  allowDemo: boolean;
  winterSnow?: boolean;
  store?: StoreSettings;
};
export type Catalog = {
  products: Product[];
  brands: string[];
  categories: string[];
  settings: Settings;
};
export type Quote = {
  ok: boolean;
  issues: {
    id: string;
    message: string;
    price?: number;
    availableQuantity?: number;
  }[];
  total: number;
  message: string;
  url: string | null;
};

export type OrderSnapshot = {
  isDemo: boolean;
  id: string;
  createdAt: string;
  expiresAt: string;
  total: number;
  items: {
    id: string;
    sku: string;
    name: string;
    brand: string;
    images: string[];
    size: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    availability?: 'available' | 'insufficient' | 'unavailable';
  }[];
};
