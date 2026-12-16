import { expect, test } from 'vitest';
import {
  previewPolicy,
  profileFromCategory,
  shapeProfiles,
} from './profile-catalog.mjs';

test('true frame series always wins; shoes cannot enter experimental reconstruction', () => {
  for (const category of shapeProfiles)
    expect(previewPolicy(category, true, true)).toBe('real-series');
  expect(previewPolicy('shoe', false, true)).toBe('photos');
  expect(previewPolicy(undefined, false, true)).toBe('photos');
  expect(previewPolicy('hoodie', false)).toBe('photos');
  expect(previewPolicy('hoodie', false, true)).toBe('approximation');
});
test('category gates distinguish actual shapes, not a marketing name', () => {
  expect(
    ['Свитшоты', 'Футболки', 'Худи', 'Куртки', 'Кроссовки', 'Одежда'].map(
      profileFromCategory,
    ),
  ).toEqual(['sweatshirt', 'tshirt', 'hoodie', 'jacket', 'shoe', undefined]);
});
