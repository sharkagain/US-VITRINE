export type PhotoBackground = 'stone' | 'white' | 'transparent' | 'original';
export type BrushStroke = {
  mode: 'restore' | 'erase';
  radius: number;
  points: [number, number][];
};
export const photoBackground = (path: string): PhotoBackground =>
  /-a3\.webp$/.test(path)
    ? 'stone'
    : /-a[14]\.webp$/.test(path)
      ? 'white'
      : /-a2\.webp$/.test(path)
        ? 'transparent'
        : 'original';
export const photoSuffix = (mode: Exclude<PhotoBackground, 'original'>) =>
  mode === 'stone' ? 'a3' : mode === 'white' ? 'a4' : 'a2';
