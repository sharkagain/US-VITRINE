// A soft contour is normal. A whole translucent panel on an opaque product
// is not: the dark catalogue surface then shows through the original colour.
// Work on the existing <=400px probe, never infer opacity from RGB. Reject
// only large regions with a solid core of intermediate alpha. No repaint.
export function broadTranslucency(
  data: Uint8Array,
  width: number,
  height: number,
) {
  if (Math.min(width, height) < 70) return false;
  const radius = Math.max(2, Math.round(Math.min(width, height) / 80));
  const kernel = 2 * radius + 1;
  let dense = 0,
    middle = 0,
    broad = 0;
  const run = new Uint16Array(width);
  for (let y = 0, i = 3; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++, i += 4) {
      const alpha = data[i];
      if (alpha >= 220) dense++;
      if (alpha > 32 && alpha < 220) {
        middle++;
        run[x]++;
      } else run[x] = 0;
      count = run[x] >= kernel ? count + 1 : 0;
      if (count >= kernel) broad++;
    }
  }
  return (
    middle > 0.4 * dense &&
    broad > Math.max(0.004 * width * height, dense * 0.06)
  );
}
