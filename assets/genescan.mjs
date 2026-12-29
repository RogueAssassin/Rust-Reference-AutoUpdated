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

/** The letter inside a badge: what differs clearly in brightness from the badge's own colour. */
function letter(data, width, badge) {
  const radius = badge.size * 0.36, light = (at) => data[at] * 0.3 + data[at + 1] * 0.6 + data[at + 2] * 0.1;
  const inside = [], own = [];
  for (let y = Math.round(badge.y - radius); y <= badge.y + radius; y++) {
    for (let x = Math.round(badge.x - radius); x <= badge.x + radius; x++) {
      if ((x - badge.x) ** 2 + (y - badge.y) ** 2 > radius ** 2) continue;
      const at = (y * width + x) * 4;
      inside.push({ x, y, at });
      if (colour(data, at) === badge.kind) own.push(light(at));
    }
  }
  if (!own.length) return null;
  const base = own.sort((a, b) => a - b)[own.length >> 1];
  const ink = new Set(inside.filter((p) => colour(data, p.at) !== badge.kind && Math.abs(light(p.at) - base) > 45).map((p) => p.y * width + p.x));
  if (ink.size < 6) return null;
  const xs = [...ink].map((i) => i % width), ys = [...ink].map((i) => Math.floor(i / width));
  const left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left + 1, h = Math.max(...ys) - top + 1;
  const grid = Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const x = left + Math.floor(((i % COLUMNS) + 0.5) * w / COLUMNS), y = top + Math.floor((Math.floor(i / COLUMNS) + 0.5) * h / ROWS);
    return ink.has(y * width + x) ? 1 : 0;
  });
  // The share of a block of the grid that is ink.
  const filled = (rows, columns) => rows.reduce((sum, r) => sum + columns.reduce((n, c) => n + grid[r * COLUMNS + c], 0), 0) / (rows.length * columns.length);
  // Red is W or X: halfway down an X has drawn together into its crossing, while a W is still wide.
  const span = (r) => { const at = [...Array(COLUMNS).keys()].filter((c) => grid[r * COLUMNS + c]); return at.length ? at.at(-1) - at[0] + 1 : 0; };
  if (badge.kind === 2) return (span(6) + span(7)) / 2 >= 7 ? "W" : "X";
  // Green is G, Y or H: only a G has a bar across the top, and of the others only a Y stands on a middle stem.
  if (filled([0, 1], [4, 5]) > 0.5) return "G";
  return filled([11, 12, 13], [4, 5]) > 0.5 ? "Y" : "H";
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
