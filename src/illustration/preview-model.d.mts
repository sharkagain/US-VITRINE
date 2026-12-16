import type { buildSweatshirt } from './turn.mjs';
type Photo = Parameters<typeof buildSweatshirt>[0];
export function textureOverlap(front: Photo, back: Photo): number;
export function probablyRepeatedView(front: Photo, back: Photo): boolean;
export function buildPreviewModel(
  front: Photo,
  back: Photo,
  size?: number,
): ReturnType<typeof buildSweatshirt> & {
  method: 'separated-sleeves' | 'estimated-volume';
};
