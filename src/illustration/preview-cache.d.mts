export const previewCount: 24;
export const maxPreviewInputBytes: number;
export const maxPreviewOutputBytes: number;

export type PreviewCacheIdentity = {
  brand: string;
  manufacturerCode: string;
  manufacturerVerified: boolean;
  color: string;
  category: string;
  algorithmVersion: string;
};

export type PreviewFrame = Blob | Uint8Array;
export type PrivateIllustration = Readonly<{
  method: 'separated-sleeves' | 'estimated-volume';
  frames: readonly Blob[];
}>;

type CancelOptions = { signal?: AbortSignal };

export function makePreviewCacheKey(
  identity: PreviewCacheIdentity,
  pair: readonly [front: PreviewFrame, back: PreviewFrame],
  options?: CancelOptions & {
    originals?: readonly [front: PreviewFrame, back: PreviewFrame];
  },
): Promise<string | null>;

export class PreviewFrameCache {
  constructor(options?: {
    byteBudget?: number;
    maxEntries?: number;
    maxInFlight?: number;
    ttlMs?: number;
    clock?: () => number;
  });
  get(key: string | null): PrivateIllustration | undefined;
  getOrCreate(
    key: string | null,
    producer: (
      signal: AbortSignal,
    ) => PrivateIllustration | Promise<PrivateIllustration>,
    options?: CancelOptions,
  ): Promise<PrivateIllustration>;
}
