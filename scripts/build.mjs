#!/usr/bin/env node
// Generates the derived, read-only JSON API under api/v1 from data/current.
// The output is not committed; server/update.mjs runs this right before publishing.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApi } from "./api.mjs";
import { itemPages } from "./pages.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

// SITE_URL (self-hosted copies only) turns local picture paths into full addresses in the API.
const files = buildApi({
  items: read("data/current/items.json"),
  blueprints: read("data/current/blueprints.json"),
  images: { ...read("data/images.json"), base: process.env.SITE_URL },
  metadata: read("data/metadata.json"),
  generatedAt: new Date().toISOString(),
});

rmSync(join(ROOT, "api"), { recursive: true, force: true });
for (const [path, value] of Object.entries(files)) {
  const target = join(ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(value) + "\n");
}

// Published copy only: what the front page needs from the large files, so it does not load them.
const optional = (path, fallback) => { try { return read(path); } catch { return fallback; } };
const timeline = optional("data/atlas/timeline.json", { wipe: null, releases: [] });
const fresh = new Set(timeline.releases.filter((r) => r.date >= timeline.wipe).flatMap((r) => r.items));
writeFileSync(join(ROOT, "data/home.json"), JSON.stringify({
  counts: {
    loot: Object.keys(optional("data/atlas/loot.json", {})).length,
    monuments: optional("data/atlas/monuments.json", { groups: [] }).groups.reduce((sum, g) => sum + g.monuments.length, 0),
  },
  names: Object.fromEntries(read("data/current/items.json").filter((item) => fresh.has(item.ShortName)).map((item) => [item.ShortName, item.DisplayName])),
}) + "\n");

// Published copy only: lets the site show when upstream was last checked, without a commit.
const metadata = read("data/metadata.json");
metadata.checked_at = new Date().toISOString();
// The footer shows this as "v1.<run>". server/update.mjs passes its build counter; without one it is left out.
const run = Number(process.env.GITHUB_RUN_NUMBER);
if (Number.isInteger(run) && run > 0) {
  metadata.build = { number: run, commit: (process.env.GITHUB_SHA ?? "").slice(0, 7) || null, built_at: metadata.checked_at };
} else {
  delete metadata.build;
}
writeFileSync(join(ROOT, "data/metadata.json"), JSON.stringify(metadata, null, 2) + "\n");

// Published copy only: version the asset URLs so browsers never pair a new page with
// cached scripts or styles from the previous deploy.
const scripts = readdirSync(join(ROOT, "assets")).filter((name) => /\.m?js$/.test(name)).sort().map((name) => `assets/${name}`);
const assets = ["assets/style.css", ...scripts, "assets/logo.svg"];
const version = assets
  .reduce((hash, path) => hash.update(readFileSync(join(ROOT, path))), createHash("sha256"))
  .digest("hex")
  .slice(0, 10);
const stamp = (path, replacements) => {
  let source = readFileSync(join(ROOT, path), "utf8");
  for (const name of replacements) {
    if (!source.includes(name)) throw new Error(`${path}: expected a reference to ${name}`);
    source = source.replaceAll(name, `${name}?v=${version}`);
  }
  writeFileSync(join(ROOT, path), source);
};
stamp("index.html", ["assets/style.css", "assets/app.js", "assets/logo.svg"]);
// Named in the page, the other scripts are all fetched at once instead of one import level at a time.
const preloads = scripts.filter((path) => path !== "assets/app.js").map((path) => `  <link rel="modulepreload" href="${path}?v=${version}">\n`).join("");
writeFileSync(join(ROOT, "index.html"), readFileSync(join(ROOT, "index.html"), "utf8").replace("</head>", () => `${preloads}</head>`));
// Every import between the scripts is versioned too: one address for each file, or a browser would
// load a second copy of it or pair new files with cached ones.
for (const path of scripts) {
  const source = readFileSync(join(ROOT, path), "utf8");
  const found = [...new Set([...source.matchAll(/from "(\.\/[\w.-]+)"/g)].map((m) => m[1]))];
  if (source.includes("assets/logo.svg")) found.push("assets/logo.svg");
  if (found.length) stamp(path, found);
}

// Published copy only, from the stamped page: a page of its own for every item.
for (const folder of ["items", "vehicles", "recipes"]) rmSync(join(ROOT, folder), { recursive: true, force: true });
const pages = itemPages({
  items: read("data/current/items.json"),
  blueprints: read("data/current/blueprints.json"),
  images: read("data/images.json"),
  template: readFileSync(join(ROOT, "index.html"), "utf8"),
  site: process.env.SITE_URL,
  vehicles: optional("data/atlas/vehicles.json", []),
  recipes: optional("data/atlas/recipes.json", []),
});
for (const [path, text] of Object.entries(pages)) {
  const target = join(ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

console.log(`Wrote ${Object.keys(files).length} API files and ${Object.keys(pages).length} item pages and indexes.`);
