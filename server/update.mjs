#!/usr/bin/env node
// Self-hosted updater: checks for new versions, refreshes the data and pictures, builds the site in a
// work folder and switches the live site to it only when everything succeeded.
//
// SITE_DIR/   data/       the server's own copy of the datasets and history
//             pictures/   converted item pictures, shared by all releases
//             releases/N  finished copies of the site
//             public      link to the live release (the web server's root)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { imageUrl } from "../assets/shared.mjs";
import { fetchVersions } from "../scripts/versions.mjs";
import { fileNames, syncPictures } from "./pictures.mjs";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.SITE_DIR) throw new Error("Set SITE_DIR to the site's folder, such as /var/www/rust.example.com");
const STATE = resolve(process.env.SITE_DIR);
const PICTURES_PER_RUN = Number(process.env.PICTURES_PER_RUN) || Infinity;
const BRANCH_PICTURES = "https://s3.rustlas.com/"; // the only host accepted for pictures named in branch data
const HOUR = 3_600_000;
const KEEP_RELEASES = 3;

const DATA = join(STATE, "data"), WORK = join(STATE, "work"), RELEASES = join(STATE, "releases"), PICTURES = join(STATE, "pictures");
const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);
const writeJson = (path, value) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n");
  renameSync(`${path}.tmp`, path);
};
const remove = (path) => rmSync(path, { recursive: true, force: true });
const run = (script, minutes, env = {}) =>
  execFileSync(process.execPath, [join(WORK, "scripts", script)], { cwd: WORK, stdio: "inherit", timeout: minutes * 60_000, env: { ...process.env, ...env } });

/** Fingerprint of the installed code, so an upgrade is published straight away. */
function codeVersion() {
  const hash = createHash("sha256");
  for (const folder of ["assets", "scripts", "server"]) {
    for (const file of readdirSync(join(APP, folder), { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name).sort()) {
      hash.update(file).update(readFileSync(join(APP, folder, file)));
    }
  }
  return hash.update(readFileSync(join(APP, "index.html"))).digest("hex");
}

/** Point `public` at a release. Renaming a link over the old one is atomic: visitors never see a gap. */
function goLive(release) {
  const link = join(STATE, "public"), next = join(STATE, "public.next");
  remove(next);
  symlinkSync(join("releases", release), next, "dir");
  renameSync(next, link);
}

/** Delete pictures that none of the kept releases uses. */
function tidyPictures() {
  const used = new Set();
  for (const release of readdirSync(RELEASES)) {
    const { local = {} } = readJson(join(RELEASES, release, "data/images.json"), {});
    for (const [name, hash] of Object.entries(local)) for (const file of fileNames(name, hash)) used.add(file);
  }
  for (const file of readdirSync(PICTURES)) if (!used.has(file)) remove(join(PICTURES, file));
}

mkdirSync(RELEASES, { recursive: true });
const saved = join(STATE, "data.next");
// An earlier run was cut off between its last two renames: the finished copy is still there.
if (!existsSync(DATA) && existsSync(saved)) renameSync(saved, DATA);
if (!existsSync(DATA)) cpSync(join(APP, "data"), DATA, { recursive: true });
const statePath = join(STATE, "state.json"), indexPath = join(STATE, "pictures.json"), versionsPath = join(DATA, "versions.json");
const state = readJson(statePath, { build: 224 }); // carries on from the last GitHub Pages build
const code = codeVersion();
const now = Date.now();

// 1. Version numbers are three small requests, so they are checked on every run.
const { versions, changed } = await fetchVersions(readJson(versionsPath, {}));
const rustUpdated = Date.parse(versions.rust?.[0]?.updated ?? 0);
// Data feeds follow a game update by minutes to hours: look hourly on the first day, then every six hours.
const interval = now - rustUpdated < 24 * HOUR ? HOUR : 6 * HOUR;
const reasons = [
  process.env.FORCE && "forced",
  !existsSync(join(STATE, "public")) && "first run",
  state.code !== code && "new code",
  changed.length && `new version: ${changed.join(", ")}`,
  !(now - Date.parse(state.synced ?? 0) < interval) && "data check due",
  state.waiting && `${state.waiting} pictures to fetch`,
].filter(Boolean);
if (!reasons.length) {
  console.log("Nothing new.");
  process.exit(0);
}
console.log(`Updating (${reasons.join("; ")}).`);

// 2. Refresh the data in a work folder; the live site and the saved data stay untouched.
const problems = [];
const freshWork = () => {
  remove(WORK);
  for (const path of ["index.html", "assets", "scripts"]) cpSync(join(APP, path), join(WORK, path), { recursive: true });
  cpSync(DATA, join(WORK, "data"), { recursive: true });
  // This one is a snapshot that ships with the code, not something the server updates.
  cpSync(join(APP, "data/atlas/monuments.json"), join(WORK, "data/atlas/monuments.json"));
};
freshWork();
let synced = state.synced;
if (process.env.FORCE || changed.includes("rust") || !(now - Date.parse(state.synced ?? 0) < interval)) {
  try {
    run("sync.mjs", 10);
    synced = new Date().toISOString();
  } catch (error) {
    problems.push(`Carbon data: ${error.message}`);
    freshWork(); // drop anything half-written
  }
  const before = join(STATE, "atlas.saved");
  remove(before);
  cpSync(join(WORK, "data/atlas"), before, { recursive: true });
  try {
    run("atlas.mjs", 10);
  } catch (error) {
    // An extra: the previous files stay, and the next check tries again.
    console.warn(`Rustlas data kept its previous version (${error.message}).`);
    remove(join(WORK, "data/atlas"));
    cpSync(before, join(WORK, "data/atlas"), { recursive: true });
  }
  remove(before);
}
if (problems.length && reasons.length === 1 && reasons[0] === "data check due") {
  // Nothing else to publish: leave the site alone and try again on the next run.
  remove(WORK);
  console.error(problems.join("\n"));
  process.exit(1);
}
writeJson(join(WORK, "data/versions.json"), versions);

// 3. Pictures. Visitors only ever load them from this server: one that fails keeps its previous copy,
// or shows the item's first letter until a later run gets it.
const images = { ...readJson(join(WORK, "data/images.json"), {}), rustlas: readJson(join(WORK, "data/atlas/extra.json"), {}).images ?? [] };
const items = [...readJson(join(WORK, "data/current/items.json"), []), ...(readJson(join(WORK, "data/atlas/extra.json"), {}).items ?? [])];
const wanted = new Map(items.map((item) => [item.ShortName, imageUrl(item.ShortName, images)]).filter(([, url]) => url));
// Unreleased items on the "Coming next" page.
const branches = readJson(join(WORK, "data/atlas/branches.json"), { branches: [] });
const upcoming = branches.branches.flatMap((branch) => branch.changes.items.added);
for (const { key, image } of upcoming) if (image?.startsWith(BRANCH_PICTURES) && !wanted.has(key)) wanted.set(key, image);
const index = readJson(indexPath, {});
const pictures = await syncPictures({ dir: PICTURES, wanted, index, limit: PICTURES_PER_RUN });
writeJson(indexPath, index);
console.log(`Pictures: ${pictures.added} new, ${pictures.failed} failed, ${pictures.waiting} left for the next run.`);
if (state.waiting && reasons.length === 1 && !pictures.added) {
  // The picture host is down and nothing else is new: publishing would only repeat the current site.
  remove(WORK);
  console.error("No picture could be fetched; trying again on the next run.");
  process.exit(1);
}

// 4. Build, check, publish.
remove(saved);
cpSync(join(WORK, "data"), saved, { recursive: true }); // before the build stamps the published copy
const published = { missing: images.missing ?? [] };
published.local = Object.fromEntries([...wanted.keys()]
  .filter((name) => index[name] && fileNames(name, index[name].hash).every((file) => existsSync(join(PICTURES, file)))).map((name) => [name, index[name].hash]));
writeFileSync(join(WORK, "data/images.json"), JSON.stringify(published));
for (const item of upcoming) item.image = imageUrl(item.key, published, true);
writeFileSync(join(WORK, "data/atlas/branches.json"), JSON.stringify(branches));
const page = readFileSync(join(WORK, "index.html"), "utf8");
writeFileSync(join(WORK, "index.html"), page.replace(/^\s*<link rel="preconnect"[^>]*>\n/m, ""));
const build = state.build + 1;
run("build.mjs", 5, { GITHUB_RUN_NUMBER: String(build), GITHUB_SHA: "" });
remove(join(WORK, "scripts"));
for (const path of ["index.html", "assets/app.js", "assets/style.css", "data/metadata.json", "data/versions.json", "api/v1/index.json"]) {
  if (!readFileSync(join(WORK, path)).length) throw new Error(`${path} is empty`);
}
if (readJson(join(WORK, "api/v1/items.json"), []).length < 1000) throw new Error("The built item list is too short");
symlinkSync(join("..", "..", "pictures"), join(WORK, "pictures"), "dir");

remove(join(RELEASES, String(build)));
renameSync(WORK, join(RELEASES, String(build)));
goLive(String(build));
remove(DATA);
renameSync(saved, DATA);
writeJson(statePath, { build, code, synced, waiting: pictures.waiting, published: new Date().toISOString() });

const old = readdirSync(RELEASES).map(Number).filter(Number.isInteger).sort((a, b) => b - a).slice(KEEP_RELEASES);
for (const release of old) remove(join(RELEASES, String(release)));
tidyPictures();
console.log(`Published build ${build}.`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1; // the site is live, but systemd should show that a source failed
}
