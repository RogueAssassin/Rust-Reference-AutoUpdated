#!/usr/bin/env node
// Generates the derived, read-only JSON API under api/v1 from data/current.
// The output is not committed; server/update.mjs runs this right before publishing.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withExtras } from "../assets/shared.mjs";
import { buildApi } from "./api.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

const extra = existsSync(join(ROOT, "data/atlas/extra.json")) ? read("data/atlas/extra.json") : {};
// SITE_URL (self-hosted copies only) turns local picture paths into full addresses in the API.
const files = buildApi({
  items: withExtras("items", read("data/current/items.json"), extra),
  blueprints: withExtras("blueprints", read("data/current/blueprints.json"), extra),
  images: { ...read("data/images.json"), rustlas: extra.images ?? [], base: process.env.SITE_URL },
  metadata: read("data/metadata.json"),
  generatedAt: new Date().toISOString(),
});

rmSync(join(ROOT, "api"), { recursive: true, force: true });
for (const [path, value] of Object.entries(files)) {
  const target = join(ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(value) + "\n");
}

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
const assets = ["assets/style.css", "assets/app.js", "assets/shared.mjs"];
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
stamp("index.html", ["assets/style.css", "assets/app.js"]);
stamp("assets/app.js", ["./shared.mjs"]);

console.log(`Wrote ${Object.keys(files).length} API files.`);
