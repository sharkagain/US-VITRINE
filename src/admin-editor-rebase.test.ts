import { expect, test } from 'vitest';
import { rebaseEditor, type EditRequest } from './admin-editor-rebase';
import type { Product } from '../shared/types';

const base: Product = {
  id: 'p',
  sku: 'US-000001',
  name: 'Футболка',
  brand: 'Марка',
  category: 'Футболки',
  price: 1000,
  hasSizes: true,
  sizes: ['S', 'M'],
  stock: { S: 2, M: 3 },
  stockConfirmed: true,
  images: [],
  published: false,
  isDemo: false,
  availability: 'available',
  createdAt: '',
  updatedAt: '',
  version: 1,
};
const local: EditRequest = { ...base, name: 'Футболка новая' };
test('safe rebase preserves a sale, remote added size and price', () => {
  const remote = {
    ...base,
    stock: { S: 1, M: 3, L: 4 },
    price: 2500,
    version: 2,
  };
  const result = rebaseEditor(base, local, remote);
  expect(result).toMatchObject({
    input: {
      name: local.name,
      price: 2500,
      stock: { S: 1, M: 3, L: 4 },
      version: 2,
    },
    stockConflict: false,
    conflicts: [],
  });
});
test('disjoint quantities merge, overlapping changes never resurrect sold stock, optional save preserves server inventory', () => {
  const remote = { ...base, stock: { S: 0, M: 3 }, version: 2 };
  expect(
    rebaseEditor(base, { ...local, stock: { S: 2, M: 4 } }, remote),
  ).toMatchObject({ input: { stock: { S: 0, M: 4 } }, stockConflict: false });
  expect(
    rebaseEditor(base, { ...local, stock: { S: 4, M: 3 } }, remote)
      .stockConflict,
  ).toBe(true);
  expect(
    rebaseEditor(base, { ...local, stock: { S: 4, M: 3 } }, remote, {
      withoutStock: true,
    }),
  ).toMatchObject({
    input: { name: local.name, stock: { S: 0, M: 3 } },
    stockConflict: false,
  });
});
test('remote sale defeats an old size rename, conflicting title is not silently discarded', () => {
  const remote = {
    ...base,
    stock: { S: 0, M: 3 },
    name: 'Другое название',
    version: 2,
  };
  expect(
    rebaseEditor(base, { ...local, stock: { L: 2, M: 3 } }, remote),
  ).toMatchObject({ stockConflict: true, conflicts: ['название'] });
});
