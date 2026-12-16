export function syntheticHoodie(back = false, mode = 'raised') {
  const width = 400,
    height = 400,
    data = new Uint8ClampedArray(width * height * 4);
  for (let y = 30; y <= 370; y++) {
    for (let x = 45; x <= 354; x++) {
      const hood =
        y < 96 &&
        Math.abs(x - (mode === 'asymmetric' ? 235 : 200)) <= 57 &&
        mode !== 'folded';
      const shoulders = y >= 96 && y < 216 && x > 44 && x < 356;
      const body = y >= 216 && y < 354 && x > 112 && x < 288;
      const sleeves = y >= 216 && x > 44 && x < 356 && (x < 92 || x > 308);
      if (!hood && !shoulders && !body && !sleeves) continue;
      const i = 4 * (y * width + x);
      const stripe = Math.floor((y + (back ? -x : x) * 0.3) / 26) % 2 === 0;
      data.set(stripe ? [82, 95, 115, 255] : [63, 77, 99, 255], i);
    }
  }
  return { width, height, data };
}
