export type PhotoPair = readonly [front: string, back: string];

export type ReferencePair = {
  pair: PhotoPair;
  // These must be trusted internal decisions, not assertions supplied by a
  // search result. Authorization includes use of the images in an illustration.
  exactIdentity: boolean;
  authorized: boolean;
  ordered: boolean;
};

export type ChainInput = {
  hasRealSpin: boolean;
  images: readonly string[];
  // A verified, ordered pair bound to this card and this image revision.
  confirmedPair?: PhotoPair;
  reference?: ReferencePair;
  // Set false after lookup, so an unverified result cannot produce a retry loop.
  canSearchReference?: boolean;
};

export type ChainAction =
  | { kind: 'keep-real' }
  | { kind: 'prepare-pair'; source: 'existing' | 'reference'; pair: PhotoPair }
  | { kind: 'search-reference' }
  | { kind: 'keep-photos' };

const distinct = ([front, back]: PhotoPair) =>
  Boolean(front.trim() && back.trim() && front.trim() !== back.trim());

export function chooseChainAction(input: ChainInput): ChainAction {
  if (input.hasRealSpin) return { kind: 'keep-real' };
  const existing = input.confirmedPair;
  if (
    existing &&
    distinct(existing) &&
    existing[0] === input.images[0] &&
    existing[1] === input.images[1]
  )
    return { kind: 'prepare-pair', source: 'existing', pair: existing };

  const reference = input.reference;
  if (
    reference &&
    reference.exactIdentity &&
    reference.authorized &&
    reference.ordered &&
    distinct(reference.pair)
  )
    return { kind: 'prepare-pair', source: 'reference', pair: reference.pair };

  return {
    kind: input.canSearchReference ? 'search-reference' : 'keep-photos',
  };
}
