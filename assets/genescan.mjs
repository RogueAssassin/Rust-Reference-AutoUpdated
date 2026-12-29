// Reads plant genes out of the pixels of a screenshot. Free of DOM and Node APIs, so it can be tested.
// The game shows six round badges in a row, green for G, Y and H and red for W and X, each with its letter.

// The letter is stretched over a grid this size, whatever its font and size.
const COLUMNS = 10, ROWS = 14;

/** 1 for a green pixel, 2 for a red one, otherwise 0. */
function colour(data, at) {
  const r = data[at], g = data[at + 1], b = data[at + 2];
  if (g > 70 && g > r * 1.1 && g > b * 1.25) return 1;
  if (r > 90 && r > g * 1.4 && r > b * 1.3) return 2;
  return 0;
}

/** Solid areas of one colour that are about as wide as they are tall. */
function badges(data, width, height) {
  const kinds = new Uint8Array(width * height);
  for (let i = 0; i < kinds.length; i++) kinds[i] = colour(data, i * 4);
  const seen = new Uint8Array(width * height), stack = [], found = [];
  for (let start = 0; start < kinds.length; start++) {
    const kind = kinds[start];
    if (!kind || seen[start]) continue;
    let count = 0, left = width, right = 0, top = height, bottom = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const at = stack.pop(), x = at % width, y = (at - x) / width;
      count++;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      for (const next of [x > 0 && at - 1, x < width - 1 && at + 1, y > 0 && at - width, y < height - 1 && at + width]) {
        if (next !== false && !seen[next] && kinds[next] === kind) { seen[next] = 1; stack.push(next); }
      }
    }
    const w = right - left + 1, h = bottom - top + 1, fill = count / (w * h);
    if (w >= 14 && h >= 14 && w <= 300 && w / h > 0.8 && w / h < 1.25 && fill > 0.4 && fill < 0.92) found.push({ kind, x: left + w / 2, y: top + h / 2, size: (w + h) / 2 });
  }
  return found;
}

/** The letter inside a badge: how far each pixel is from the badge's own brightness towards the lettering's. */
function letter(data, width, badge) {
  const radius = badge.size * 0.36, light = (x, y) => { const at = (y * width + x) * 4; return data[at] * 0.3 + data[at + 1] * 0.6 + data[at + 2] * 0.1; };
  const inside = [], own = [];
  for (let y = Math.round(badge.y - radius); y <= badge.y + radius; y++) {
    for (let x = Math.round(badge.x - radius); x <= badge.x + radius; x++) {
      if ((x - badge.x) ** 2 + (y - badge.y) ** 2 > radius ** 2) continue;
      inside.push([x, y, light(x, y)]);
      if (colour(data, (y * width + x) * 4) === badge.kind) own.push(light(x, y));
    }
  }
  if (!own.length) return null;
  const base = own.sort((a, b) => a - b)[own.length >> 1];
  const peak = inside.map((p) => p[2]).sort((a, b) => a - b)[Math.floor(inside.length * 0.97)];
  if (peak - base < 45) return null;
  const ink = new Map(inside.map(([x, y, value]) => [y * width + x, Math.min(1, Math.max(0, (value - base) / (peak - base)))]));
  const marked = [...ink].filter(([, value]) => value > 0.4).map(([i]) => i);
  if (marked.length < 6) return null;
  const xs = marked.map((i) => i % width), ys = marked.map((i) => Math.floor(i / width));
  const left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left + 1, h = Math.max(...ys) - top + 1;
  // Read between the pixels, so that a small letter keeps its shape.
  const at = (x, y) => ink.get(y * width + x) ?? 0;
  const grid = Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const x = Math.max(0, ((i % COLUMNS) + 0.5) * w / COLUMNS - 0.5), y = Math.max(0, (Math.floor(i / COLUMNS) + 0.5) * h / ROWS - 0.5);
    const x0 = left + Math.floor(x), y0 = top + Math.floor(y), fx = x % 1, fy = y % 1;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  });
  // The share of a block of the grid that is ink.
  const filled = (rows, columns) => rows.reduce((sum, r) => sum + columns.reduce((n, c) => n + grid[r * COLUMNS + c], 0), 0) / (rows.length * columns.length);
  // Red is W or X: halfway down an X has drawn together into its crossing, while a W is still wide.
  const span = (r) => { const on = [...Array(COLUMNS).keys()].filter((c) => grid[r * COLUMNS + c] > 0.5); return on.length ? on.at(-1) - on[0] + 1 : 0; };
  if (badge.kind === 2) return (span(6) + span(7)) / 2 >= 7 ? "W" : "X";
  // Green is G, Y or H: a G is round, so its top has more ink in the middle than at the corners. At the
  // bottom an H stands on its two sides and a Y on its stem.
  if (filled([0], [3, 4, 5, 6]) > filled([0], [0, 1, 8, 9]) + 0.25) return "G";
  return filled([11, 12, 13], [0, 1, 8, 9]) > filled([11, 12, 13], [4, 5]) ? "H" : "Y";
}

/**
 * The rows of six genes in an image ({ data: RGBA bytes, width, height }), top to bottom.
 * A letter that cannot be made out is "?".
 */
export function readGenes({ data, width, height }) {
  const rows = [];
  for (const badge of badges(data, width, height).sort((a, b) => a.y - b.y)) {
    const row = rows.find((r) => Math.abs(r[0].y - badge.y) < r[0].size * 0.4 && Math.abs(r[0].size - badge.size) < r[0].size * 0.25);
    if (row) row.push(badge); else rows.push([badge]);
  }
  const found = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let run = [];
    const close = () => { if (run.length === 6) found.push(run.map((b) => letter(data, width, b) ?? "?").join("")); };
    for (const badge of row) {
      if (run.length && badge.x - run.at(-1).x > badge.size * 2.2) { close(); run = []; }
      run.push(badge);
    }
    close();
  }
  return found;
}
