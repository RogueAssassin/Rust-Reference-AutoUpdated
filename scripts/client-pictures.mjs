#!/usr/bin/env node
// Takes the icons that no picture host has from an installed copy of the game. The server files have none,
// and Steam gives the game itself only to accounts that own it.
//
//   node scripts/client-pictures.mjs RUST_FOLDER
//     adds them to this checkout: assets/pictures/ and data/images.json
//   node scripts/client-pictures.mjs RUST_FOLDER --site https://rust.example.com --send SSH_HOST
//     asks the site which ones it needs and sends those; its next update publishes them
//
// Needs `npm ci` in server/ once. A picture is used until a host has the item.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INBOX = "/opt/rust-reference/pictures"; // made by server/install.sh for the person who ran it
const SAFE_NAME = /^[a-z0-9_-][a-z0-9._-]*$/i;
const USAGE = "Usage: node scripts/client-pictures.mjs RUST_FOLDER [--site URL --send SSH_HOST]";
const { values: { site, send }, positionals: [game] } = parseArgs({ allowPositionals: true, options: { site: { type: "string" }, send: { type: "string" } } });
const icons = join(game ?? "", "Bundles/items");
if (!game || !existsSync(icons) || Boolean(site) !== Boolean(send) || send?.startsWith("-")) throw new Error(USAGE);
const sharp = createRequire(join(ROOT, "server/package.json"))("sharp");

/** Converts the icons the game has for these items. Returns the names it found. */
async function convert(names, target) {
  const found = [];
  for (const name of names) {
    const icon = join(icons, `${name}.png`);
    if (!SAFE_NAME.test(name) || !existsSync(icon)) continue;
    const picture = sharp(readFileSync(icon)).resize(512, 512, { fit: "inside", withoutEnlargement: true });
    writeFileSync(join(target, `${name}.webp`), await picture.webp({ quality: 92, alphaQuality: 100 }).toBuffer());
    found.push(name);
  }
  return found;
}

if (send) {
  const response = await fetch(new URL("data/images.json", site.endsWith("/") ? site : `${site}/`), { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${site} answered HTTP ${response.status}`);
  const images = await response.json();
  if (!Array.isArray(images.missing)) throw new Error(`${site} did not send a list of missing pictures`);
  const missing = images.missing.filter((name) => !Object.hasOwn(images.local ?? {}, name));
  const temp = mkdtempSync(join(tmpdir(), "rust-pictures-"));
  try {
    const found = await convert(missing, temp);
    if (found.length) execFileSync("scp", ["-q", "-o", "BatchMode=yes", ...found.map((name) => `${name}.webp`), `${send}:${INBOX}/`], { cwd: temp, stdio: "inherit", timeout: 300_000 });
    console.log(found.length ? `Sent ${found.join(", ")}.` : `Nothing to send: the game has no icon for the ${missing.length} items without a picture.`);
  } finally { rmSync(temp, { recursive: true, force: true }); }
} else {
  const target = join(ROOT, "assets/pictures"), path = join(ROOT, "data/images.json");
  const images = JSON.parse(readFileSync(path, "utf8"));
  mkdirSync(target, { recursive: true });
  await convert(images.missing, target);
  const own = images.missing.filter((name) => existsSync(join(target, `${name}.webp`)));
  writeFileSync(path, JSON.stringify({ ...images, own }, null, 2) + "\n");
  console.log(`${own.length} of ${images.missing.length} items without a picture now have one.`);
}
