// Keeps local WebP copies of the item pictures: 512 px for item pages, 128 px for lists.
// File names contain a hash of the original, so browsers can cache them forever.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const USER_AGENT = "Rust-Reference-AutoUpdated/2.0 (+https://github.com/RogueAssassin/Rust-Reference-AutoUpdated)";
const RECIPE = "1"; // raise this to convert every picture again after changing the settings below
const LARGE = { size: 512, webp: { quality: 90, alphaQuality: 100, effort: 5 } };
const SMALL = { size: 128, webp: { quality: 85, alphaQuality: 100, effort: 5 } };
const RECHECK = 7 * 86_400_000; // look for changed artwork weekly
const TRIES = 4; // then a picture waits, so one bad file cannot hold up the rest or fail every run
const WAIT = 6 * 3_600_000;
export const MAX_BYTES = 8 * 1024 * 1024;
export const SAFE_NAME = /^[a-z0-9_-][a-z0-9._ -]*$/i; // short names become file names; a few contain spaces

export const fileNames = (shortName, hash) => [`${shortName}.${hash}.webp`, `${shortName}.${hash}-s.webp`];

/**
 * wanted: Map of short name -> source URL. index: { [short name]: { hash, url, etag, checked } }, updated in place.
 * A file: URL is a file on this server, and a URL without a host is one below `root`. Failures are remembered in the index as { url, tries, retry }.
 * Handles at most `limit` pictures per call. Returns { added, failed, waiting }: `waiting` counts the ones to
 * fetch on the next run, because of the limit or a temporary failure.
 */
export async function syncPictures({ dir, wanted, index, limit, root }) {
  mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const present = (name) => index[name] && fileNames(name, index[name].hash).every((file) => existsSync(join(dir, file)));
  const missing = [], stale = [];
  for (const [name, url] of wanted) {
    if (!SAFE_NAME.test(name)) continue;
    const known = index[name];
    if (known?.retry && known.url === url && now < Date.parse(known.retry)) continue;
    if (!present(name) || known.url !== url || known.recipe !== RECIPE) missing.push(name);
    else if (now - Date.parse(known.checked) > RECHECK) stale.push(name);
  }
  stale.sort((a, b) => index[a].checked.localeCompare(index[b].checked));
  // Files that are already here cost nothing, so they do not wait behind downloads.
  missing.sort((a, b) => /^https?:/.test(wanted.get(a)) - /^https?:/.test(wanted.get(b)));
  const queue = [...missing, ...stale].slice(0, limit);
  const result = { added: 0, failed: 0, waiting: Math.max(0, missing.length - limit) };

  const one = async (name) => {
    const url = wanted.get(name), known = index[name];
    if (!/^https?:/.test(url)) return store(name, url, readFileSync(url.startsWith("file:") ? fileURLToPath(new URL(url)) : join(root, decodeURIComponent(url))), null);
    const headers = { "User-Agent": USER_AGENT };
    if (known?.etag && known.url === url && known.recipe === RECIPE && present(name)) headers["If-None-Match"] = known.etag;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (response.status === 304) { known.checked = new Date().toISOString(); return; }
    if (response.status === 404) throw Object.assign(new Error("HTTP 404"), { gone: true });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("too large");
    const original = Buffer.from(await response.arrayBuffer());
    if (original.length > MAX_BYTES) throw new Error("too large");
    await store(name, url, original, response.headers.get("etag"));
  };
  const store = async (name, url, original, etag) => {
    const known = index[name];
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
    index[name] = { hash, url, etag, recipe: RECIPE, checked: new Date().toISOString() };
  };
  const worker = async () => {
    for (let name; (name = queue.shift()) !== undefined; ) {
      try { await one(name); } catch (error) {
        result.failed++;
        const known = index[name], tries = (known?.url === wanted.get(name) ? known?.tries ?? 0 : 0) + 1;
        const rest = error.gone || tries >= TRIES;
        if (!present(name)) {
          index[name] = { url: wanted.get(name), tries: rest ? 0 : tries, ...(rest && { retry: new Date(now + WAIT).toISOString() }) };
          if (!rest) result.waiting++;
        }
        if (result.failed <= 5) console.warn(`Picture ${name}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return result;
}
