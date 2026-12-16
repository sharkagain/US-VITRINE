import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Store } from './database';
import { productInput } from './schema';

const pair = ['/images/shoe-white1.png', '/images/shoe-white2.png'];
const input = {
  brand: 'US?',
  name: 'Фикстура двух ракурсов',
  category: 'Обувь',
  price: 25000,
  images: pair,
  hasSizes: true,
  stock: { '42': 1 },
  photoAngles: true,
  published: false,
  isDemo: true,
};

it('accepts explicit angles only with two distinct pictures', () => {
  expect(productInput.safeParse(input).success).toBe(true);
  for (const images of [[], pair.slice(0, 1), [pair[0], pair[0]]])
    expect(productInput.safeParse({ ...input, images }).success).toBe(false);
  expect(
    productInput.safeParse({ ...input, photoAngles: false, images: [] })
      .success,
  ).toBe(true);
});

it('preserves confirmed identical angles through stock edits and clears the marker for a changed pair', () => {
  const temp = mkdtempSync(join(tmpdir(), 'vitrina-photo-angles-'));
  const store = new Store(temp);
  try {
    let product = store.write(productInput.parse(input));
    expect(store.get(product.id)?.photoAngles).toBe(true);
    const { photoAngles, ...oldClient } = input;
    product = store.write(
      productInput.parse({
        ...oldClient,
        stock: { '42': 2 },
        images: [...pair, '/images/shoe-3.jpg'],
      }),
      product.id,
      product.version,
    );
    expect(product.photoAngles).toBe(true);
    product = store.write(
      productInput.parse({ ...oldClient, images: [...pair].reverse() }),
      product.id,
      product.version,
    );
    expect(product.photoAngles).toBeUndefined();
    product = store.write(
      productInput.parse(input),
      product.id,
      product.version,
    );
    product = store.write(
      productInput.parse({ ...input, photoAngles: false }),
      product.id,
      product.version,
    );
    expect(product.photoAngles).toBe(false);
    expect(
      store.write(productInput.parse(oldClient)).photoAngles,
    ).toBeUndefined();
  } finally {
    store.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

it('keeps the supplier attribution in older clients and disallows mixed pairs', () => {
  const temp = mkdtempSync(join(tmpdir(), 'model-images-'));
  const store = new Store(temp);
  try {
    const mixed = { ...input, modelImages: [pair[1]] };
    expect(productInput.safeParse(mixed).success).toBe(false);
    const p = store.write(productInput.parse({ ...mixed, photoAngles: false }));
    const saved = store.write(productInput.parse(input), p.id, p.version);
    expect(saved.modelImages).toEqual([pair[1]]);
    expect(saved.photoAngles).toBeUndefined();
    const removed = store.write(
      { ...saved, images: [pair[0]] },
      p.id,
      saved.version,
    );
    expect(removed.modelImages).toBeUndefined();
  } finally {
    store.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
