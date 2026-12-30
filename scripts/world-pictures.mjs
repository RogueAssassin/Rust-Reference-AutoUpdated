#!/usr/bin/env node
// Pictures of the things that are not items (animals, NPCs, vehicles, monuments, vendors and so on), taken
// by you in the game. No file the site reads has them.
//
//   node scripts/world-pictures.mjs --list --site https://rust.example.com
//     every name a picture is wanted for, and which are still missing
//   node scripts/world-pictures.mjs FOLDER
//     adds each picture in FOLDER, named after what it shows ("polar-bear.png", "Airfield.jpg"), to assets/world/
//
// Needs `npm ci` in server/ once. Frame the subject in the middle: the picture is cut square.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PICTURES } from "../assets/worldpictures.js";
import { PIECES } from "../assets/stats.js";
import { slug } from "../assets/shared.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets/world");
const { values: { list, site }, positionals: [folder] } = parseArgs({ allowPositionals: true, options: { list: { type: "boolean" }, site: { type: "string" } } });
if (list ? !site : !folder || !existsSync(folder)) throw new Error("Usage: node scripts/world-pictures.mjs FOLDER, or --list --site URL");

if (list) {
  // A page the site does not have yet simply has nothing to list.
  const read = async (name, none) => {
    const response = await fetch(new URL(`data/atlas/${name}.json`, site.endsWith("/") ? site : `${site}/`), { signal: AbortSignal.timeout(30_000) });
    if (response.status === 404) return none;
    if (!response.ok) throw new Error(`${site} answered HTTP ${response.status} for ${name}`);
    return response.json();
  };
  const [animals, vehicles, monuments, events, shops] = await Promise.all([read("animals", []), read("vehicles", []), read("monuments", { groups: [] }), read("events", { vehicles: [] }), read("shops", [])]);
  const spawn = (path) => `entity.spawn ${basename(path, ".prefab")}`;
  const groups = {
    "Animals and NPCs": animals.map((a) => [a.Name, spawn(a.Prefab)]),
    "Vehicles": vehicles.map((v) => [v.Name, spawn(v.Prefab)]),
    "Events": events.vehicles.map((v) => [v.Name, spawn(v.Prefab)]),
    "Vendors": shops.map((s) => [s.name, s.place]),
    "Building pieces": Object.values(PIECES).map((name) => [name, ""]),
    "Monuments": monuments.groups.flatMap((g) => g.monuments.map((m) => [m.name, ""])),
  };
  for (const [title, rows] of Object.entries(groups)) {
    const wanted = [...new Map(rows.map(([name, how]) => [slug(name), [name, how]]))].filter(([key]) => !PICTURES[key]);
    console.log(`\n${title}: ${wanted.length} missing`);
    for (const [key, [name, how]] of wanted) console.log(`  ${`${key}.png`.padEnd(44)} ${name}${how ? `  (${how})` : ""}`);
  }
} else {
  const sharp = createRequire(join(ROOT, "server/package.json"))("sharp");
  const pictures = { ...PICTURES };
  mkdirSync(OUT, { recursive: true });
  for (const file of readdirSync(folder).filter((name) => /\.(png|jpe?g|webp)$/i.test(name))) {
    const key = slug(basename(file, extname(file)));
    if (!key) continue;
    const webp = await sharp(readFileSync(join(folder, file))).resize(512, 512, { fit: "cover" }).webp({ quality: 85 }).toBuffer();
    // The content's hash is in the name, so a replaced picture is never served from an old copy.
    const name = `${key}.${createHash("sha256").update(webp).digest("hex").slice(0, 8)}.webp`;
    if (pictures[key] && pictures[key] !== name) rmSync(join(OUT, pictures[key]), { force: true });
    writeFileSync(join(OUT, name), webp);
    pictures[key] = name;
    console.log(`Added ${key}`);
  }
  const rows = Object.keys(pictures).sort().map((key) => `  ${JSON.stringify(key)}: ${JSON.stringify(pictures[key])},\n`).join("");
  writeFileSync(join(ROOT, "assets/worldpictures.js"), `// Written by scripts/world-pictures.mjs: the pictures in assets/world/, by the name of what each shows.\nexport const PICTURES = {${rows ? `\n${rows}` : ""}};\n`);
}
