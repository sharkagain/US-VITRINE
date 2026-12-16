export const spinMinFrames = 12;
export const spinMaxFrames = 36;
export const spinFrameInputBytes = 8 * 1024 * 1024;
export const spinSeriesInputBytes = 72 * 1024 * 1024;
export const spinSeriesOutputBytes = 12 * 1024 * 1024;
export const spinFramePath =
  /^\/uploads\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-f360\.webp$/;
export type Spin360 = {
  kind: 'frames';
  frames: string[];
  modelPhoto?: true;
  modelOnly?: true;
};
