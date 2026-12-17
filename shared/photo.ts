export const galleryPhotoLimit = 5;

// Successful alpha adjustments are distinct from uncertain masks. Keep
// unknown warning codes subject to the normal strict import review.
export const maskCorrections = new Set([
  'open_backdrop_cleared',
  'sleeve_haze_cleared',
  'sleeve_gap_cleared',
]);

export type PhotoBackground = 'stone' | 'white' | 'transparent' | 'original';
export type BrushStroke = {
  mode: 'restore' | 'erase';
  radius: number;
  points: [number, number][];
};
export const photoBackground = (path: string): PhotoBackground =>
  /-a[35]\.webp$/.test(path)
    ? 'stone'
    : /-a[14]\.webp$/.test(path)
      ? 'white'
      : /-a2\.webp$/.test(path)
        ? 'transparent'
        : 'original';
export const photoSuffix = (mode: Exclude<PhotoBackground, 'original'>) =>
  mode === 'stone' ? 'a3' : mode === 'white' ? 'a4' : 'a2';

// Match the local AI's weak-alpha cleanup: soft spill can fade, while
// strong textile edges and details are only minimally affected.
export const photoCleanupLut = (cleanup: number) =>
  Uint8Array.from({ length: 256 }, (_, value) => {
    const alpha = value / 255;
    return Math.round(value * (1 - 0.55 * cleanup * (1 - alpha) ** 2));
  });

export type PhotoProgress = {
  id: string;
  total: number;
  done: number;
  updated: number;
  skipped: number;
  failed: number;
  finished: boolean;
};
