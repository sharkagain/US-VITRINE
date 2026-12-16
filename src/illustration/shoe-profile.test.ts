import { expect, test } from 'vitest';
import { chooseShoeAction } from './shoe-profile';

const item = {
  brand: 'Nike',
  manufacturerStyle: 'DD9335',
  manufacturerColor: '641',
  presentation: 'left-shoe',
} as const;
const source = {
  identity: item,
  licensed: true,
  evidence: 'real-ordered',
  frames: Array.from({ length: 12 }, (_, i) => ({
    angle: i * 30,
    localPath:
      '/uploads/6f083bb2-116b-4c72-85c1-' +
      String(i).padStart(12, '0') +
      '-f360.webp',
  })),
} as const;

test('a current genuine spin always wins', () => {
  expect(chooseShoeAction(item, true).kind).toBe('keep-real');
});

test('accepts verified exact photos as model-only; no generic reconstruction', () => {
  expect(chooseShoeAction(item, false, source)).toMatchObject({
    kind: 'reference',
    label: 'Фото модели',
  });
  expect(chooseShoeAction(item, false).kind).toBe('gallery');
});

test('does not mirror the other shoe or confuse a pair with a single shoe', () => {
  for (const presentation of ['right-shoe', 'pair', 'unknown'] as const)
    expect(
      chooseShoeAction({ ...item, presentation }, false, source).kind,
    ).toBe('gallery');
});

test('rejects different model, color, brand, missing rights and synthetic source', () => {
  for (const tweak of [
    { ...source, identity: { ...item, manufacturerStyle: 'DD9336' } },
    { ...source, identity: { ...item, manufacturerColor: '642' } },
    { ...source, identity: { ...item, brand: 'Another brand' } },
    { ...source, licensed: false },
    { ...source, evidence: 'illustration' as const },
  ])
    expect(chooseShoeAction(item, false, tweak).kind).toBe('gallery');
});

test('rejects wrong paths, repeated angles, and incomplete revolutions', () => {
  for (const tail of [
    { ...source.frames[11], localPath: '//example.test/a.webp' },
    { ...source.frames[11], angle: 300 },
    { ...source.frames[11], angle: 314 },
    { ...source.frames[11], localPath: source.frames[10].localPath },
  ])
    expect(
      chooseShoeAction(item, false, {
        ...source,
        frames: [...source.frames.slice(0, 11), tail],
      }).kind,
    ).toBe('gallery');
});
