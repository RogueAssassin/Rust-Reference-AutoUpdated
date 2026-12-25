// Keeps local WebP copies of the item pictures: 512 px for item pages, 128 px for lists.
// File names contain a hash of the original, so browsers can cache them forever.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const USER_AGENT = "Rust-Reference-AutoUpdated/2.0 (+https://github.com/RogueAssassin/Rust-Reference-AutoUpdated)";
const RECIPE = "1"; // raise this to convert every picture again after changing the settings below
const LARGE = { size: 512, webp: { quality: 90, alphaQuality: 100, effort: 5 } };
const SMALL = { size: 128, webp: { quality: 85, alphaQuality: 100, effort: 5 } };
const RECHECK = 7 * 86_400_000; // look for changed artwork weekly
const MAX_BYTES = 8 * 1024 * 1024;
const SAFE_NAME = /^[a-z0-9_-][a-z0-9._ -]*$/i; // short names become file names; a few contain spaces

export const fileNames = (shortName, hash) => [`${shortName}.${hash}.webp`, `${shortName}.${hash}-s.webp`];

/**
 * wanted: Map of short name -> source URL. index: { [short name]: { hash, url, etag, checked } }, updated in place.
 * Handles at most `limit` pictures per call. Returns { added, failed, waiting }: `waiting` counts the ones to
 * fetch on the next run, because of the limit or a temporary failure.
 */
export async function syncPictures({ dir, wanted, index, limit }) {
  mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const present = (name) => index[name] && fileNames(name, index[name].hash).every((file) => existsSync(join(dir, file)));
  const missing = [], stale = [];
  for (const [name, url] of wanted) {
    if (!SAFE_NAME.test(name)) continue;
    const known = index[name];
    if (!present(name) || known.url !== url || known.recipe !== RECIPE) missing.push(name);
    else if (now - Date.parse(known.checked) > RECHECK) stale.push(name);
  }
  stale.sort((a, b) => index[a].checked.localeCompare(index[b].checked));
  const queue = [...missing, ...stale].slice(0, limit);
  const result = { added: 0, failed: 0, waiting: Math.max(0, missing.length - limit) };

  const one = async (name) => {
    const url = wanted.get(name), known = index[name];
    const headers = { "User-Agent": USER_AGENT };
    if (known?.etag && known.url === url && known.recipe === RECIPE && present(name)) headers["If-None-Match"] = known.etag;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    const checked = new Date().toISOString();
    if (response.status === 304) { known.checked = checked; return; }
    if (response.status === 404) throw Object.assign(new Error("HTTP 404"), { gone: true });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("too large");
    const original = Buffer.from(await response.arrayBuffer());
    if (original.length > MAX_BYTES) throw new Error("too large");
    const hash = createHash("sha256").update(RECIPE).update(original).digest("hex").slice(0, 10);
    const files = fileNames(name, hash);
    if (known?.hash !== hash || !present(name)) {
      for (const [i, { size, webp }] of [LARGE, SMALL].entries()) {
        const converted = await sharp(original, { limitInputPixels: 4096 * 4096 })
          .resize(size, size, { fit: "inside", withoutEnlargement: true }).webp(webp).toBuffer();
        // Write next to the target and rename, so a crash never leaves half a picture behind.
        const temporary = join(dir, `.${files[i]}.tmp`);
        writeFileSync(temporary, converted);
        renameSync(temporary, join(dir, files[i]));
      }
      result.added++;
    }
    index[name] = { hash, url, etag: response.headers.get("etag"), recipe: RECIPE, checked };
  };
  const worker = async () => {
    for (let name; (name = queue.shift()) !== undefined; ) {
      try { await one(name); } catch (error) {
        result.failed++;
        if (!error.gone && !present(name)) result.waiting++;
        if (result.failed <= 5) console.warn(`Picture ${name}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return result;
}
