export function sampleTee({
  back = false,
  long = false,
  cutoff = false,
  opaque = false,
  wrongColor = false,
} = {}) {
  const width = 400,
    height = 380,
    data = new Uint8ClampedArray(width * height * 4);
  const pts = [
    [0.16, 0.23],
    [0.34, 0.145],
    [0.445, 0.13],
    [0.46, back ? 0.18 : 0.209],
    [0.5, back ? 0.194 : 0.225],
    [0.54, back ? 0.18 : 0.208],
    [0.56, 0.126],
    [0.66, 0.14],
    [0.84, 0.22],
    [0.92, long ? 0.78 : 0.355],
    [0.77, long ? 0.81 : 0.408],
    [0.728, 0.36],
    [0.74, 0.866],
    [0.26, 0.866],
    [0.272, 0.36],
    [0.23, long ? 0.81 : 0.408],
    [0.08, long ? 0.78 : 0.355],
  ];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const X = x / width + (cutoff ? 0.11 : back ? 0.027 : 0);
      const Y = (y / height - (back ? 0.037 : 0)) / (back ? 0.955 : 1);
      let inShape = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [a, b] = pts[i],
          [c, d] = pts[j];
        if (b > Y !== d > Y && X < ((c - a) * (Y - b)) / (d - b) + a)
          inShape = !inShape;
      }
      const idx = 4 * (y * width + x);
      if (!inShape && !opaque) continue;
      const mark = back
        ? X > 0.3 && X < 0.63 && Y > 0.41 && Y < 0.57
        : X > 0.53 && X < 0.68 && Y > 0.28 && Y < 0.365;
      const v = Math.floor(4 * Math.sin(x * 0.13 + y * 0.15));
      data[idx] = !inShape ? 255 : mark ? 150 : wrongColor ? 103 : 35 + v;
      data[idx + 1] = !inShape ? 255 : mark ? 156 : wrongColor ? 38 : 68 + v;
      data[idx + 2] = !inShape ? 255 : mark ? 171 : wrongColor ? 27 : 101 + v;
      data[idx + 3] = 255;
    }
  return { data, width, height };
}
