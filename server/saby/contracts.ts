import { z } from 'zod';
import { createHash } from 'node:crypto';
export const PAGE_SIZE = 25;
export const endpoints = {
  points: '/retail/point/list',
  prices: '/retail/nomenclature/price-list',
  catalogue: '/retail/v2/nomenclature/list',
  companies: '/retail/company/list',
  warehouses: '/retail/company/warehouses',
  balances: '/retail/nomenclature/balances',
} as const;
export type Endpoint = keyof typeof endpoints | 'detail';
export class SabyError extends Error {
  constructor(
    public code: string,
    public retryAfterMs = 0,
    public context?: Record<string, unknown>,
  ) {
    super(`СБИС: ${code}`);
  }
}
const id = z.number().int().safe();
export const catalogueRecord = z
  .object({
    id,
    externalId: z.string().uuid().nullish(),
    name: z.string().max(1000),
    article: z.string().max(256).nullish(),
    nomNumber: z.string().max(256).optional(),
    cost: z.number().finite().nonnegative().nullish(),
    balance: z.string().max(80).optional(),
    images: z.array(z.string().max(4096)).max(50).nullish(),
    attributes: z
      .union([z.record(z.string(), z.unknown()), z.array(z.unknown()).max(100)])
      .optional(),
    // Inner barcode fields are not confirmed. Preserve opaque objects only;
    // never infer codes or variants from this data.
    barcodes: z.array(z.record(z.string(), z.unknown())).max(100).nullish(),
    hierarchicalId: id.optional(),
    hierarchicalParent: id.nullish(),
    isParent: z.boolean().nullish(),
    published: z.boolean().nullish(),
    isKit: z.boolean().optional(),
    modifiers: z.array(z.unknown()).max(100).optional(),
    description: z.string().max(100000).nullish(),
    description_simple: z.string().max(100000).nullish(),
    indexNumber: id.optional(),
    short_code: z.null().optional(),
    tru_code: z.null().optional(),
    unit: z.string().max(256).nullish(),
  })
  .superRefine((item, ctx) => {
    if (item.isParent !== true && !item.externalId)
      ctx.addIssue({
        code: 'custom',
        path: ['externalId'],
        message: 'product_external_id_required',
      });
  });
export type SourceItem = z.infer<typeof catalogueRecord>;
// Both production and VPS diagnostics use this conversion. Missing is unknown,
// including in kopeck mode: never let JavaScript coerce null / 100 to zero.
export function cataloguePrice(
  cost: SourceItem['cost'],
  unit: 'rubles' | 'kopecks' | null,
) {
  if (cost == null || unit === null) return null;
  return unit === 'kopecks' ? cost / 100 : cost;
}
export type Rule = {
  path: string[];
  match?: { field: string; equals: string };
  valuePath?: string[];
};
export const ruleSchema = z
  .object({
    path: z.array(z.string().min(1).max(80)).max(8),
    match: z
      .object({ field: z.string().min(1).max(80), equals: z.string().max(100) })
      .optional(),
    valuePath: z.array(z.string().max(80)).max(5).optional(),
  })
  .strict();
export const configSchema = z
  .object({
    inventoryMode: z.enum(['catalogue', 'warehouse']).default('warehouse'),
    catalogueMode: z.enum(['general', 'price-list']).default('general'),
    pointId: id.nullable().default(null),
    priceListId: id.nullable().default(null),
    companyId: id.nullable().default(null),
    warehouseId: id.nullable().default(null),
    folder: id.nullable().default(null),
    arrayPaths: z
      .record(z.string(), z.array(z.string().max(100)).max(8))
      .default({
        points: ['salesPoints'],
        companies: ['companies'],
        warehouses: ['warehouses'],
        catalogue: ['nomenclatures'],
        balances: ['balances'],
      }),
    pagination: z.enum(['page', 'cursor']).default('page'),
    cursorRule: ruleSchema.nullable().default(null),
    outcomePath: z
      .array(z.string().max(100))
      .max(8)
      .default(['outcome', 'hasMore']),
    firstPage: z
      .union([z.literal(0), z.literal(1)])
      .nullable()
      .default(0),
    arrayEncoding: z
      .enum(['json', 'repeat', 'comma'])
      .nullable()
      .default('json'),
    costUnit: z.enum(['rubles', 'kopecks']).nullable().default('rubles'),
    imageAuth: z.enum(['none', 'sbis-token']).nullable().default(null),
    sizeRule: ruleSchema.nullable().default({ path: ['attributes', 'Размер'] }),
    groupRule: ruleSchema.nullable().default(null),
    brandRule: ruleSchema.nullable().default(null),
    colorRule: ruleSchema.nullable().default({ path: ['attributes', 'Цвет'] }),
    noSizeCategories: z.array(id).max(1000).default([]),
    enabled: z.boolean().default(false),
    autoImport: z.boolean().default(false),
    updatePrices: z.boolean().default(true),
    updateStock: z.boolean().default(true),
    importPhotos: z.boolean().default(true),
    importZeroStockDrafts: z.boolean().default(false),
    autoAI: z.boolean().default(false),
    autoPublish: z.boolean().default(false),
    paused: z.boolean().default(false),
    mlFallback: z.enum(['original', 'review']).default('original'),
    stockSeconds: z.number().int().min(60).max(86400).default(60),
    catalogueSeconds: z.number().int().min(300).max(86400).default(300),
    fullSeconds: z.number().int().min(86400).max(604800).default(86400),
    confirmed: z.boolean().default(false),
  })
  .strict();
export type SabyConfig = z.infer<typeof configSchema>;
export const defaultConfig = () => configSchema.parse({});
export function at(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    if (key === '$last' && Array.isArray(current)) {
      current = current.at(-1);
      continue;
    }
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key))
      return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
export function rule(value: unknown, mapping: Rule | null): string | null {
  if (!mapping) return null;
  let result = at(value, mapping.path);
  if (mapping.match) {
    if (!Array.isArray(result)) return null;
    const matches = result.filter(
      (row) => at(row, [mapping.match!.field]) === mapping.match!.equals,
    );
    if (matches.length !== 1) return null;
    result = matches[0];
  }
  result = at(result, mapping.valuePath ?? []);
  return typeof result === 'string' && result.trim()
    ? result.trim()
    : typeof result === 'number' && Number.isFinite(result)
      ? String(result)
      : null;
}
export function rows(
  body: unknown,
  endpoint: Endpoint,
  config: SabyConfig,
): unknown[] {
  const path = config.arrayPaths[endpoint];
  const result = path ? at(body, path) : Array.isArray(body) ? body : undefined;
  const marker = at(
    body,
    endpoint === 'catalogue' ? config.outcomePath : ['outcome', 'hasMore'],
  );
  const emptyObject =
    result !== null &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(result)) &&
    Object.keys(result).length === 0;
  if (emptyObject && marker === false) return [];
  if (!Array.isArray(result) || result.length > 10000)
    throw new SabyError(
      `contract_${endpoint}_array`,
      0,
      responseContext(body, endpoint, config),
    );
  return result;
}
export function responseContext(
  body: unknown,
  endpoint: Endpoint,
  config: SabyConfig,
) {
  const marker = at(
    body,
    endpoint === 'catalogue' ? config.outcomePath : ['outcome', 'hasMore'],
  );
  const value = config.arrayPaths[endpoint]
    ? at(body, config.arrayPaths[endpoint])
    : body;
  const type = (v: unknown) =>
    v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  return {
    endpoint,
    bodyType: type(body),
    responseType: type(value),
    hasMoreType: type(marker),
    hasMore:
      marker === undefined
        ? 'missing'
        : marker === null || typeof marker === 'boolean'
          ? marker
          : typeof marker === 'number' && Number.isFinite(marker)
            ? marker
            : typeof marker === 'string' && ['true', 'false'].includes(marker)
              ? marker
              : 'redacted_invalid_value',
  };
}
export function hasMore(body: unknown, endpoint: Endpoint, config: SabyConfig) {
  const value = at(
    body,
    endpoint === 'catalogue' ? config.outcomePath : ['outcome', 'hasMore'],
  );
  if (typeof value !== 'boolean')
    throw new SabyError(
      `contract_${endpoint}_pagination`,
      0,
      responseContext(body, endpoint, config),
    );
  return value;
}
export function imageUrl(fragment: string) {
  // The confirmed contract is an API-relative images value, not arbitrary URLs.
  if (
    !fragment ||
    fragment.startsWith('//') ||
    fragment.includes('\\') ||
    fragment.includes('#') ||
    fragment.length > 4096
  )
    throw new SabyError('image_path');
  // Saby images are fragments appended to /retail/, even when prefixed by /.
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(fragment);
  const relative = fragment.replace(/^\//, '').replace(/^retail\//, '');
  const url = new URL(
    absolute ? fragment : relative,
    'https://api.sbis.ru/retail/',
  );
  if (
    url.origin !== 'https://api.sbis.ru' ||
    !url.pathname.startsWith('/retail/') ||
    url.username ||
    url.password
  )
    throw new SabyError('image_path');
  return url.href;
}
export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
const visibleKeys = new Set([
  'salesPoints',
  'nomenclatures',
  'companies',
  'companyId',
  'nomenclature',
  'warehouses',
  'balances',
  'priceLists',
  'outcome',
  'hasMore',
  'id',
  'externalId',
  'name',
  'address',
  'defaultPriceList',
  'prices',
  'article',
  'nomNumber',
  'cost',
  'balance',
  'images',
  'attributes',
  'barcodes',
  'code',
  'codeType',
  'hierarchicalId',
  'hierarchicalParent',
  'isParent',
  'published',
  'isKit',
  'modifiers',
  'parent',
  'unit',
]);
export function diagnostic(body: unknown) {
  const selectors: Record<string, string[]> = {};
  let remaining = 250;
  const walk = (value: unknown, path: string[], depth: number): unknown => {
    if (--remaining < 0 || depth > 7) return { type: 'limit' };
    if (Array.isArray(value)) {
      const selector = digest(path).slice(0, 20);
      selectors[selector] = path;
      return {
        type: 'array',
        selector,
        count: value.length,
        sample: value.length ? walk(value[0], [...path, '0'], depth + 1) : null,
      };
    }
    if (value && typeof value === 'object')
      return {
        type: 'object',
        fields: Object.entries(value)
          .slice(0, 50)
          .filter(
            ([key]) => !/token|secret|password|authorization|cookie/i.test(key),
          )
          .map(([key, child]) => ({
            name: visibleKeys.has(key)
              ? key
              : `поле_${digest(key).slice(0, 8)}`,
            shape: walk(child, [...path, key], depth + 1),
          })),
      };
    return { type: value === null ? 'null' : typeof value };
  };
  return { shape: walk(body, [], 0), selectors };
}
