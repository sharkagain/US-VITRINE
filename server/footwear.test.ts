import { describe, expect, it } from 'vitest';
import { isClosedSneaker } from '../shared/merchandise';

describe('closed footwear photo processing', () => {
  it.each([
    ['Air Jordan 1 High', 'Обувь'],
    ['Classic', 'Кеды'],
    ['Classic', 'Кроссовки'],
  ])('opts in %s in %s', (name, category) => {
    expect(isClosedSneaker(name, category)).toBe(true);
  });

  it.each([
    ['Air Jordan 1 High', 'Куртки'],
    ['Crocs', 'Кроссовки'],
    ['Open toe sandals', 'Кеды'],
    ['Jordan 1 High Mesh', 'Обувь'],
    ['Кеды прозрачные', 'Кеды'],
    ['Classic', 'Обувь'],
    ['Свитшот', ''],
  ])('keeps standard masks for %s in %s', (name, category) => {
    expect(isClosedSneaker(name, category)).toBe(false);
  });
});
