export declare class SleeveAlignmentError extends Error {}
type RgbaPhoto = {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
};
export function buildSweatshirt(
  front: RgbaPhoto,
  back: RgbaPhoto,
  size?: number,
): {
  frame(degrees: number, transparent?: boolean): Uint8ClampedArray;
  size: number;
  sections: number;
  paired: number;
  mode: 'illustration';
  approved: false;
};
