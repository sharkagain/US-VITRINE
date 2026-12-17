import { expect, it } from 'vitest';
import {
  categoryGroup,
  detectCategory,
  findBrand,
  titleCaseUS,
  reviewName,
} from '../shared/merchandise';
it('распознаёт тип вещи по названию, различает бренд и фасон', () => {
  for (const [name, category] of [
    ['nike dunk low', 'Кроссовки'],
    ['кепка nike dunk', 'Головные уборы'],
    ['C.P.Company “Outline”', 'Верхняя одежда'],
    ['STONE ISLAND Tiger Camo Свитшот', 'Свитшоты'],
    ['stone island tiger camo зип-худи', 'Худи'],
    ['T-shirt polo ralph lauren', 'Футболки'],
    ['Polo Ralph Lauren брюки карго', 'Брюки и джинсы'],
    ['The north face backpack', 'Сумки'],
    ['Adidas Samba', 'Кроссовки'],
    ['кофта неизвестной модели', undefined],
    ['Stone Island Tiger Camo', undefined],
  ])
    expect(detectCategory(name!), name).toBe(category);
  expect(categoryGroup('Брюки и джинсы')).toBe('Одежда');
  expect(findBrand('THE NORTH FACE BACKPACK')).toBe('THE NORTH FACE');
  expect(reviewName('nike air forse 1 hi x off white')).toBe('сверить модель');
  expect(reviewName('Тест')).toBeTruthy();
});
it('капс и правки сохраняют коды, коллаборации и повторную обработку', () => {
  const title = 'uniclo x kaws «friends» t-shirt 12930-A';
  expect(titleCaseUS(title)).toBe('UNIQLO X KAWS "FRIENDS" T-SHIRT 12930-A');
  for (const sample of [
    title,
    'STONE ISLAND "TIGER CAMO" SWEATSHIRT',
    "C.P. COMPANY ''OUTLINE'' Куртка",
    'С.P.Company бомбер',
    'пальто "BLUE" x "BLACK"',
  ])
    expect(titleCaseUS(titleCaseUS(sample))).toBe(titleCaseUS(sample));
});
