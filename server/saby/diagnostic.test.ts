import { it, expect } from 'vitest';
import { diagnoseSaby, validationDetails } from '../../scripts/diagnose-saby';
import { catalogueRecord } from './contracts';
const nullableFolder = {
  id: 10000,
  name: 'Папка',
  externalId: null,
  hierarchicalParent: null,
  hierarchicalId: 10,
  images: null,
  barcodes: null,
  cost: null,
  article: null,
  attributes: {},
  description: null,
  description_simple: null,
  indexNumber: 1,
  isKit: false,
  isParent: true,
  modifiers: [],
  nomNumber: '1',
  published: null,
  short_code: null,
  tru_code: null,
  unit: null,
};
const product = (id: number) => ({
  ...nullableFolder,
  id,
  isParent: null,
  externalId: '10000000-0000-4000-8000-' + String(id).padStart(12, '0'),
});
it('accepts all confirmed nullable fields together and opaque barcode objects', () => {
  expect(catalogueRecord.parse(nullableFolder)).toEqual(nullableFolder);
  expect(catalogueRecord.parse(product(1))).toEqual(product(1));
  expect(
    catalogueRecord.parse({
      ...product(1),
      unit: 'шт',
      barcodes: [{ unconfirmedField: 'opaque' }],
    }).barcodes,
  ).toEqual([{ unconfirmedField: 'opaque' }]);
  expect(
    catalogueRecord.safeParse({ ...product(1), externalId: null }).success,
  ).toBe(false);
  expect(
    catalogueRecord.safeParse({ ...product(1), externalId: 'invalid' }).success,
  ).toBe(false);
  expect(
    catalogueRecord.safeParse({ ...product(1), barcodes: [123] }).success,
  ).toBe(false);
  expect(
    catalogueRecord.safeParse({
      ...product(1),
      images: ['https://evil.example/SECRET'],
    }).success,
  ).toBe(true);
  // Validation of source strings never authorizes image downloads (separate URL/SSRF checks).
});
it('reports field paths, codes and types without values or validation messages', () => {
  const raw = {
    ...product(1),
    images: ['SECRET', 123],
    attributes: { SECRET_FIELD: 'SECRET' },
  };
  const parsed = catalogueRecord.safeParse(raw);
  expect(parsed.success).toBe(false);
  if (parsed.success) throw Error();
  const details = validationDetails(raw, parsed.error.issues);
  expect(details).toContainEqual({
    path: ['images', 1],
    code: 'invalid_type',
    expected: 'string',
    actual: 'integer',
  });
  expect(JSON.stringify(details)).not.toContain('SECRET');
});
it('continues past invalid records, pages and folders; batches a 26-record response', async () => {
  const output: unknown[] = [];
  const calls: unknown[] = [];
  const code = await diagnoseSaby(
    {
      authorize: async () => 'SECRET_TOKEN',
      photo: async () => {
        throw Error('SECRET');
      },
      get: async (endpoint, params) => {
        calls.push({ endpoint, params });
        if (endpoint === 'companies')
          return { companies: [{ companyId: 259 }] };
        if (endpoint === 'warehouses') return { warehouses: [{ id: 291 }] };
        if (endpoint === 'balances')
          return {
            balances: (params.nomenclatures as number[]).map((id) => ({
              nomenclature: id,
              balance: 1,
            })),
          };
        if (params.folder === 10)
          return {
            nomenclatures: [{ ...product(100), barcodes: [123] }],
            outcome: { hasMore: false },
          };
        if (params.page === 0)
          return {
            nomenclatures: [
              { ...nullableFolder, images: [123] },
              { ...product(99), externalId: null },
            ],
            outcome: { hasMore: true },
          };
        return {
          nomenclatures: Array.from({ length: 26 }, (_, i) => product(i + 1)),
          outcome: { hasMore: false },
        };
      },
    },
    (value) => output.push(value),
  );
  expect(code).toBe(2);
  expect(output.at(-1)).toMatchObject({
    pages: 3,
    products: 26,
    positive: 26,
    missingPrices: 26,
    minCost: null,
    maxCost: null,
    errors: 3,
  });
  expect(
    calls
      .filter((v) => (v as { endpoint: string }).endpoint === 'balances')
      .map(
        (v) =>
          (v as { params: { nomenclatures: number[] } }).params.nomenclatures
            .length,
      ),
  ).toEqual([25, 1]);
  expect(JSON.stringify(output)).not.toContain('SECRET');
});
