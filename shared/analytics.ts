export const analyticsSources = [
  'telegram',
  'vk',
  'maps',
  'qr',
  'direct',
] as const;
export type AnalyticsSource = (typeof analyticsSources)[number];
export function analyticsSource(value: unknown): AnalyticsSource {
  return analyticsSources.find((source) => source === value) ?? 'direct';
}
export const buyerEventKinds = [
  'catalog_view',
  'product_view',
  'favorite_add',
  'cart_add',
  'manager_click',
  'under_order_click',
  'search_empty',
] as const;
export type BuyerEventKind = (typeof buyerEventKinds)[number];
export type AnalyticsKind =
  BuyerEventKind | 'cart_snapshot' | 'lead_accepted' | 'sale';
export type AnalyticsDays = 7 | 30 | 90;
export type AnalyticsReport = {
  days: AnalyticsDays;
  legacyViews: Partial<Record<'catalog_view' | 'product_view', number>>;
  totals: Partial<Record<AnalyticsKind, number>>;
  sources: { source: AnalyticsSource; kind: AnalyticsKind; count: number }[];
  products: { value: string; count: number }[];
  sizes: { value: string; count: number }[];
  brands: { value: string; count: number }[];
};
