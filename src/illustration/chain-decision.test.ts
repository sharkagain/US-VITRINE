import { expect, test } from 'vitest';
import { chooseChainAction, type PhotoPair } from './chain-decision';

const pair: PhotoPair = ['/uploads/front.webp', '/uploads/back.webp'];
const candidate = {
  pair: ['/reference/front.webp', '/reference/back.webp'] as const,
  exactIdentity: true,
  authorized: true,
  ordered: true,
};
const base = { hasRealSpin: false, images: pair };

test('keeps real spin and never searches or prepares over it', () => {
  expect(
    chooseChainAction({
      ...base,
      hasRealSpin: true,
      confirmedPair: pair,
      reference: candidate,
      canSearchReference: true,
    }),
  ).toEqual({ kind: 'keep-real' });
});

test('verified current own pair wins over provider frames', () => {
  expect(
    chooseChainAction({ ...base, confirmedPair: pair, reference: candidate }),
  ).toEqual({ kind: 'prepare-pair', source: 'existing', pair });
});

test('never treats two images, a stale verification or duplicates as a verified pair', () => {
  expect(chooseChainAction(base)).toEqual({ kind: 'keep-photos' });
  expect(
    chooseChainAction({
      ...base,
      confirmedPair: pair,
      images: [pair[1], pair[0]],
    }),
  ).toEqual({ kind: 'keep-photos' });
  expect(
    chooseChainAction({
      ...base,
      confirmedPair: [pair[0], pair[0]],
      images: [pair[0], pair[0]],
    }),
  ).toEqual({ kind: 'keep-photos' });
});

test('an allowed reference can be prepared only as a distinct, exact ordered model pair', () => {
  expect(chooseChainAction({ ...base, reference: candidate })).toEqual({
    kind: 'prepare-pair',
    source: 'reference',
    pair: candidate.pair,
  });
  for (const key of ['exactIdentity', 'authorized', 'ordered'] as const)
    expect(
      chooseChainAction({ ...base, reference: { ...candidate, [key]: false } }),
    ).toEqual({ kind: 'keep-photos' });
});

test('returns a separate explicit lookup action, which can resolve to unchanged photos', () => {
  expect(chooseChainAction({ ...base, canSearchReference: true })).toEqual({
    kind: 'search-reference',
  });
  expect(chooseChainAction({ ...base, canSearchReference: false })).toEqual({
    kind: 'keep-photos',
  });
});
