#!/usr/bin/env node
// Takes the icons that no picture host has from an installed copy of the game (the server files have none):
//   node scripts/client-pictures.mjs "D:/SteamLibrary/steamapps/common/Rust"
// Needs `npm ci` in server/ once. Icons go to assets/pictures/ and are used until a host has the item.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const sharp = createRequire(join(ROOT, "server/package.json"))("sharp");
const icons = join(process.argv[2] ?? "", "Bundles/items"), target = join(ROOT, "assets/pictures"), path = join(ROOT, "data/images.json");
if (!process.argv[2] || !existsSync(icons)) throw new Error("Usage: node scripts/client-pictures.mjs RUST_FOLDER");
const images = JSON.parse(readFileSync(path, "utf8"));
mkdirSync(target, { recursive: true });
const own = [];
for (const name of images.missing) {
  if (!/^[a-z0-9_-][a-z0-9._ -]*$/i.test(name)) continue;
  const icon = join(icons, `${name}.png`), file = join(target, `${name}.webp`);
  if (existsSync(icon)) writeFileSync(file, await sharp(readFileSync(icon)).resize(512, 512, { fit: "inside", withoutEnlargement: true }).webp({ quality: 92, alphaQuality: 100 }).toBuffer());
  if (existsSync(file)) own.push(name);
}
writeFileSync(path, JSON.stringify({ ...images, own }, null, 2) + "\n");
console.log(`${own.length} of ${images.missing.length} items without a picture now have one.`);
