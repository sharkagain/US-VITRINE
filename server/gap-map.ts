// Coordinates are measured on the visible silhouette, including padded -a5
// images. The low resolution pass only proposes regions. Erasure is bounded
// again against source pixels and never changes the three colour channels.
type Run = { y: number; left: number; right: number };
type Pixels = Uint8Array;

function tone(data: Pixels, i: number) {
  const r = data[i];
  const g = data[i + 1];
  const b = data[i + 2];
  const low = Math.min(r, g, b);
  return Math.max(r, g, b) - low <= 15 ? low : 0;
}

export function inspectGaps(data: Pixels, w: number, h: number) {
  return inspectRows(data, w, h, false);
}

function inspectRows(data: Pixels, w: number, h: number, shadowPass = false) {
  const start = new Int32Array(w).fill(h);
  const none = { start, review: false, repair: false };
  if (Math.min(w, h) < 70) return none;
  let l = w;
  let r = -1;
  let t = h;
  let b = -1;
  let fabric = 0;
  let opaque = 0;
  let whiteEdge = 0;
  let shadow = false;
  const reach = new Int32Array(w).fill(h);
  const dark = new Uint8Array(w * h);
  const bright = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let base = h;
    for (let y = h - 1; y >= 0; y--) {
      const p = y * w + x;
      const i = 4 * p;
      const alpha = data[i + 3];
      const level = tone(data, i);
      if (alpha >= 90 && level >= 218) {
        bright[p] = 1;
        if (!x || !y || x === w - 1 || y === h - 1) whiteEdge++;
      }
      if (base === h && alpha > 24) base = y;
      if (reach[x] === y + 1) {
        if (alpha <= 24 || level >= 178) reach[x] = y;
        else if (level >= 110 && base - y < h * 0.045) {
          shadow = true;
          if (shadowPass) reach[x] = y;
        }
      }
      if (alpha < 144) continue;
      opaque++;
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
      if (Math.min(data[i], data[i + 1], data[i + 2]) < 164) {
        dark[p] = 1;
        fabric++;
      }
    }
  }
  const width = r - l + 1;
  const height = b - t + 1;
  if (whiteEdge > 1.2 * (w + h) && opaque > w * h * 0.88)
    return { ...none, review: true };
  if (
    width < 60 ||
    height < 60 ||
    height < width * 0.55 ||
    fabric < opaque * 0.16
  )
    return none;

  // Trace only runs which are open downwards and flanked by fabric. A
  // neutral pattern above a seam cannot seed a channel below that seam.
  const groups: Run[][] = [[], [], []];
  for (let y = t + Math.floor(height * 0.22); y <= b; y++) {
    const row = y * w;
    let x = l;
    while (x <= r) {
      if (reach[x] > y) {
        x++;
        continue;
      }
      const left = x;
      while (x <= r && reach[x] <= y) x++;
      const length = x - left;
      if (left < l + 3 || x > r - 2 || length < 2 || length > width * 0.28)
        continue;
      if (
        !dark.subarray(row + left - 3, row + left).includes(1) ||
        !dark.subarray(row + x, row + x + 3).includes(1)
      )
        continue;
      const center = ((x + left) / 2 - l) / width;
      if (center < 0.075 || center > 0.925) continue;
      const runs = groups[center < 0.4 ? 0 : center > 0.6 ? 2 : 1];
      if (runs.at(-1)?.y !== y) runs.push({ y, left, right: x });
    }
  }

  const gaps = groups.map((runs) => {
    if (runs.length < Math.max(6, height * 0.09)) return;
    const top = runs[0].y;
    const end = runs[runs.length - 1].y;
    const depth = end - top + 1;
    if (end < t + height * 0.62 || depth < height * 0.14) return;
    const k = Math.max(2, Math.floor(runs.length / 3));
    const average = (part: Run[]) =>
      part.reduce((total, a) => total + a.right - a.left, 0) / part.length;
    const upper = average(runs.slice(0, k));
    const lower = average(runs.slice(-k));
    let white = 0;
    let open = 0;
    let pixels = 0;
    for (const run of runs) {
      for (let x = run.left; x < run.right; x++) {
        const p = run.y * w + x;
        white += bright[p];
        if (data[p * 4 + 3] < 25) open++;
        pixels++;
      }
    }
    const strong =
      runs.length >= depth * 0.56 &&
      upper < width * 0.11 &&
      lower >= upper * 1.24 &&
      lower > width * 0.025 &&
      (white + open) / pixels > 0.78;
    return { runs, end, white, open, pixels, strong };
  });
  const [left, , right] = gaps;
  const pair =
    left?.strong &&
    right?.strong &&
    Math.abs(left.end - right.end) < height * 0.16;
  let review = false;
  let repair = false;
  for (const gap of gaps) {
    if (!gap || gap.white < Math.max(14, opaque * 0.0007)) continue;
    const supported =
      gap.strong && ((pair && gap !== gaps[1]) || gap.open > gap.pixels * 0.12);
    if (!supported) {
      review = true;
      continue;
    }
    repair = true;
    for (const row of gap.runs)
      for (let x = row.left; x < row.right; x++)
        start[x] = Math.min(start[x], row.y);
  }
  if (pair && left && right) {
    // A flat dark waistband can sit above a strip of backdrop that connects
    // both openings. Limit this case to a thin bridge below a dark hem.
    const from = left.runs[left.runs.length - 1].left;
    const to = right.runs[right.runs.length - 1].right;
    const hem = Math.min(left.end, right.end);
    let votes = 0;
    const bridge: number[] = [];
    for (let x = from; x < to; x++) {
      const y = reach[x];
      if (y < hem - height * 0.07 || y <= t + height * 0.72 || y > b) continue;
      if (b - y > height * 0.08) continue;
      if (!dark[(y - 2) * w + x] || !dark[(y - 4) * w + x]) continue;
      bridge.push(x);
      if (bright[Math.min(b, y + 2) * w + x]) votes++;
    }
    if (votes > width * 0.23) {
      if (repair) {
        for (const x of bridge) start[x] = Math.min(start[x], reach[x]);
      } else review = true;
    }
  }
  // A grey strip may be a cast shadow or a real seam. Inspect beyond
  // it only to request review. Never use that pass to delete pixels.
  if (!repair && !review && shadow && !shadowPass) {
    const behind = inspectRows(data, w, h, true);
    if (behind.review || behind.repair) return { ...none, review: true };
  }
  return { start, repair, review };
}

export function clearGaps(
  rgba: Pixels,
  width: number,
  height: number,
  start: Int32Array,
  rows: number,
) {
  let total = 0;
  let removed = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 45) total++;
  for (let x = 0; x < width; x++) {
    const col = Math.floor(((x + 0.5) * start.length) / width);
    if (start[col] >= rows) continue;
    const stop = Math.floor((Math.max(0, start[col] - 1) * height) / rows);
    for (let y = height - 1; y >= stop; y--) {
      const i = (y * width + x) * 4;
      if (rgba[i + 3] <= 24) continue;
      const value = tone(rgba, i);
      if (value < 175) break;
      if (rgba[i + 3] > 45) removed++;
      rgba[i + 3] = 0;
    }
  }
  return { total, removed };
}
