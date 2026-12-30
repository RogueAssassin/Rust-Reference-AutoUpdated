#!/usr/bin/env node
// Self-hosted updater: checks for new versions, refreshes the data and pictures, builds the site in a
// work folder and switches the live site to it only when everything succeeded.
//
// SITE_DIR/   data/       the server's own copy of the datasets and history
//             pictures/   converted item pictures, shared by all releases
//             game/       parts of the Rust server files, and what was read from each Steam branch
//             steam/      the sign-in of steam-login.sh, if there is one
//             releases/N  finished copies of the site
//             public      link to the live release (the web server's root)
import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, cpSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { imageUrl } from "../assets/shared.mjs";
import { news } from "./news.mjs";
import { dropOldBranches, pendingBranches, readBranch, tidyGameFolder } from "../scripts/gamefiles.mjs";
import { downloadPictures, gamePictures, pendingPictures, steamAccount } from "../scripts/gamepictures.mjs";
import { fetchSkins, splitSkins, uniqueSkins } from "../scripts/skins.mjs";
import { addHistory, changes } from "../scripts/history.mjs";
import { fetchVersions } from "../scripts/versions.mjs";
import { fileNames, MAX_BYTES, SAFE_NAME, syncPictures, lookAlikes } from "./pictures.mjs";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.SITE_DIR) throw new Error("Set SITE_DIR to the site's folder, such as /var/www/rust.example.com");
const STATE = resolve(process.env.SITE_DIR);
const PICTURES_PER_RUN = Number(process.env.PICTURES_PER_RUN) || Infinity;
// With thousands of skins, a run saves its pictures well before the service's time limit, even from a slow host.
const SKIN_RUN = 1000;
const TOOLS = process.env.GAME_TOOLS && resolve(process.env.GAME_TOOLS); // made by gamedata/build.sh
const INBOX = process.env.PICTURES_INBOX && resolve(process.env.PICTURES_INBOX); // filled by scripts/client-pictures.mjs --send
const HOUR = 3_600_000;
const KEEP_RELEASES = 3;
const KEEP_BACKUPS = 30;
// What only this server has: it is kept when newer code replaces the server's data.
const HISTORY_FILES = ["changelog.json", "history.json", "atlas/timeline.json", "atlas/skins.json"];

const DATA = join(STATE, "data"), WORK = join(STATE, "work"), RELEASES = join(STATE, "releases"), PICTURES = join(STATE, "pictures"), GAME = join(STATE, "game"), STEAM = join(STATE, "steam");
/** A damaged file counts as missing, so it can never stop all later updates. */
const readJson = (path, fallback) => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, "utf8")) ?? fallback; } catch (error) {
    console.warn(`${path} is damaged and is made again (${error.message}).`);
    return fallback;
  }
};
const writeJson = (path, value) => {
  const file = openSync(`${path}.tmp`, "w");
  try {
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
    fsyncSync(file); // on disk before it takes the place of the old one
  } finally { closeSync(file); }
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
  hash.update(readFileSync(join(APP, "index.html")));
  return hash.digest("hex");
}

/** Point `public` at a release. Renaming a link over the old one is atomic: visitors never see a gap. */
function goLive(release) {
  const link = join(STATE, "public"), next = join(STATE, "public.next");
  remove(next);
  symlinkSync(join("releases", release), next, "dir");
  renameSync(next, link);
}

/** One compressed copy of the data for each day something was published, the newest ${KEEP_BACKUPS} of them. */
function backup() {
  const folder = join(STATE, "backups"), today = join(folder, new Date().toISOString().slice(0, 10));
  const copy = (from, to) => {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (entry.isDirectory()) copy(join(from, entry.name), join(to, entry.name));
      else writeFileSync(join(to, `${entry.name}.gz`), gzipSync(readFileSync(join(from, entry.name))));
    }
  };
  copy(DATA, today);
  for (const old of readdirSync(folder).sort().slice(0, -KEEP_BACKUPS)) remove(join(folder, old));
}

/** Delete pictures that neither the server nor any of the kept releases uses. */
function tidyPictures() {
  const used = new Set();
  const keep = (name, hash) => { if (hash) for (const file of fileNames(name, hash)) used.add(file); };
  // Everything wanted now, which includes the skins left out of the site as repeats.
  for (const [name, { hash }] of Object.entries(readJson(indexPath, {}))) keep(name, hash);
  for (const release of readdirSync(RELEASES)) {
    const { local = {} } = readJson(join(RELEASES, release, "data/images.json"), {});
    for (const [name, hash] of Object.entries(local)) keep(name, hash);
    const skins = join(RELEASES, release, "data/atlas/skins");
    if (existsSync(skins)) for (const file of readdirSync(skins)) if (file !== "index.json") for (const { id, p } of readJson(join(skins, file), [])) keep(`skin-${id}`, p);
  }
  for (const file of readdirSync(PICTURES)) if (!used.has(file)) remove(join(PICTURES, file));
}

const liveRelease = () => { try { return basename(readlinkSync(join(STATE, "public"))); } catch { return null; } };

mkdirSync(RELEASES, { recursive: true });
mkdirSync(PICTURES, { recursive: true });
mkdirSync(GAME, { recursive: true });
const saved = join(STATE, "data.next"), replaced = join(STATE, "data.old"), seed = join(STATE, "data.seed");
// An earlier run was cut off while swapping the data: finish that first.
if (!existsSync(DATA)) for (const copy of [saved, replaced]) if (!existsSync(DATA) && existsSync(copy)) renameSync(copy, DATA);
// Then clear whatever a cut-off run left behind. Nothing here is in use: runs never overlap.
for (const path of [WORK, saved, replaced, seed, join(STATE, "public.next")]) remove(path);
for (const folder of [STATE, DATA, PICTURES]) {
  if (existsSync(folder)) for (const name of readdirSync(folder)) if (name.endsWith(".tmp")) remove(join(folder, name));
}
tidyGameFolder(GAME);
// The data that came with the code replaces the server's own only when its format is newer.
const schema = (folder) => readJson(join(folder, "metadata.json"), {}).schema ?? 0;
if (existsSync(DATA) && schema(DATA) < schema(join(APP, "data"))) {
  const kept = HISTORY_FILES.filter((path) => existsSync(join(DATA, path))).map((path) => [path, readFileSync(join(DATA, path))]);
  cpSync(join(APP, "data"), seed, { recursive: true });
  for (const [path, content] of kept) writeFileSync(join(seed, path), content);
  remove(DATA);
  renameSync(seed, DATA);
}
if (!existsSync(DATA)) {
  cpSync(join(APP, "data"), seed, { recursive: true }); // a half-made copy never gets the real name
  renameSync(seed, DATA);
}
// A data file added by newer code, until this server has read its own.
cpSync(join(APP, "data/atlas"), join(DATA, "atlas"), { recursive: true, force: false });
const statePath = join(STATE, "state.json"), indexPath = join(STATE, "pictures.json"), versionsPath = join(DATA, "versions.json");
const state = readJson(statePath, { build: 224 }); // carries on from the last GitHub Pages build
const code = codeVersion();
const now = Date.now();
/** Pictures somebody sent for items that no host has one for: name -> "time size". */
const inbox = {};
if (INBOX && existsSync(INBOX)) for (const file of readdirSync(INBOX).sort()) {
  const name = file.slice(0, -5), info = lstatSync(join(INBOX, file));
  // A file that is still arriving gets its turn on the next run.
  if (file.endsWith(".webp") && SAFE_NAME.test(name) && info.isFile() && info.size && info.size <= MAX_BYTES && now - info.mtimeMs > 10_000) inbox[name] = `${Math.round(info.mtimeMs)} ${info.size}`;
}
// Steam's skins, for a server with a Web API key: looked at once a day.
const skinsDue = Boolean(process.env.STEAM_API_KEY) && (Boolean(process.env.FORCE) || !(now - Date.parse(state.skinsAt ?? 0) < 24 * HOUR));
const received = createHash("sha256").update(JSON.stringify(inbox)).digest("hex").slice(0, 16);

/** Posts what is new on the published site to Discord, when NEWS_WEBHOOK is set. It never fails an update. */
async function announce() {
  try {
    const sent = await news({ webhook: process.env.NEWS_WEBHOOK, site: process.env.SITE_URL, folder: join(STATE, "public/data"), memory: join(STATE, "news.json") });
    if (sent) console.log("News posted to Discord.");
  } catch (error) { console.warn(`News: ${error.message}`); }
}

// 1. Version numbers are three small requests, so they are checked on every run.
const { versions, changed, failed } = await fetchVersions(readJson(versionsPath, {}));
const branches = versions.rust ?? [];
const pending = TOOLS ? pendingBranches(GAME, TOOLS, branches) : [];
// Publish an install or upgrade straight away; the download of the game files waits for the next run.
const quick = !existsSync(join(STATE, "public")) || (state.code !== code && !process.env.FORCE);
// The game's own pictures, for a server that is signed in to Steam.
const account = TOOLS ? steamAccount(STEAM) : null;
let clientBuild = null;
if (account && !quick) {
  try { clientBuild = await pendingPictures(GAME); } catch (error) { console.warn(`The game's build could not be checked (${error.message}).`); }
}
const readBuild = readJson(join(GAME, "snapshots/public/build.json"), {}).build;
// Read but not in the data yet, or time to look again for pictures: those can appear later than the item.
const due = Boolean(readBuild) && (readBuild !== readJson(join(DATA, "metadata.json"), {}).rust_build || !(now - Date.parse(state.synced ?? 0) < 6 * HOUR));
const reasons = [
  process.env.FORCE && "forced",
  !existsSync(join(STATE, "public")) && "first run",
  state.code !== code && "new code",
  changed.length && `new version: ${changed.join(", ")}`,
  !quick && pending.length && `game files to read: ${pending.map((b) => b.id).join(", ")}`,
  due && "data check due",
  received !== state.received && Object.keys(inbox).length && "pictures received",
  clientBuild && `pictures of game build ${clientBuild}`,
  state.waiting && `${state.waiting} pictures to fetch`,
  !quick && skinsDue && "Steam skins to check",
].filter(Boolean);
if (!reasons.length) {
  // The page shows when the last check was.
  const path = join(STATE, "public/data/metadata.json"), metadata = readJson(path, null);
  if (metadata && !failed.includes("rust")) writeJson(path, { ...metadata, checked_at: new Date().toISOString() });
  if (metadata) writeJson(join(STATE, "public/data/versions.json"), versions);
  writeJson(versionsPath, versions);
  if (now - Date.parse(versions.checked.rust ?? 0) > 24 * HOUR) {
    console.error("The Rust version could not be checked for more than a day.");
    process.exit(1); // shows up in systemctl --failed
  }
  console.log("Nothing new.");
  await announce();
  process.exit(0);
}
console.log(`Updating (${reasons.join("; ")}).`);

// 2. Refresh the data in a work folder; the live site and the saved data stay untouched.
const problems = [];
const freshWork = () => {
  remove(WORK);
  for (const path of ["index.html", "assets", "scripts"]) cpSync(join(APP, path), join(WORK, path), { recursive: true });
  cpSync(DATA, join(WORK, "data"), { recursive: true });
};
freshWork();
let synced = state.synced, read = false, skipped = false;
// The game's own files first: they name new items for the Ferrite builds read below.
let fetched = false;
if (clientBuild) {
  try {
    console.log(`Downloading the pictures of game build ${clientBuild}...`);
    downloadPictures({ game: GAME, tools: TOOLS, steam: STEAM, account, build: clientBuild });
    fetched = true;
  } catch (error) { problems.push(`Game pictures: ${error.message}`); }
}
if (!quick && pending.length) {
  // A new live build goes out on its own first; the test branches follow on the next run.
  for (const branch of pending[0].id === "public" ? [pending[0]] : pending) {
    try {
      console.log(`Reading ${branch.id}, build ${branch.build}...`);
      readBranch(GAME, TOOLS, branch);
      read = true;
    } catch (error) {
      // Steam can close a test branch at any time; only the live game matters enough to report a failed run.
      if (branch.id === "public") problems.push(`Rust ${branch.id}: ${error.message}`);
      else {
        read ||= readJson(join(GAME, "failed.json"), {})[branch.id]?.unsupported === true; // the site lists these
        skipped = true;
        console.warn(`Rust ${branch.id} was skipped: ${error.message}`);
      }
    }
  }
}
if (!failed.includes("rust")) dropOldBranches(GAME, branches);
if ((read || due || state.code !== code) && existsSync(join(GAME, "snapshots/public/build.json"))) {
  try {
    run("game.mjs", 10, { SNAPSHOTS: join(GAME, "snapshots") });
    synced = new Date().toISOString();
  } catch (error) {
    problems.push(`Game data: ${error.message}`);
    freshWork(); // drop anything half-written
  }
}
if ((problems.length || skipped) && !read && !fetched && reasons.length === 1 && !state.waiting) {
  // Nothing else to publish: leave the site alone and try again on the next run.
  remove(WORK);
  if (!problems.length) process.exit(0);
  console.error(problems.join("\n"));
  process.exit(1);
}
writeJson(join(WORK, "data/versions.json"), versions);
let skinsAt = state.skinsAt;
const skinsPath = join(WORK, "data/atlas/skins.json");
if (!quick && skinsDue) {
  try {
    const before = readJson(skinsPath, []), skins = await fetchSkins(process.env.STEAM_API_KEY);
    const historyPath = join(WORK, "data/history.json");
    writeJson(historyPath, addHistory(readJson(historyPath, []), new Date().toISOString(), "skins", changes("skins", before, skins)));
    writeJson(skinsPath, skins);
    skinsAt = new Date().toISOString();
  } catch (error) {
    console.warn(`Skins: ${error.message}`); // the last good list stays
    skinsAt = new Date(Date.now() - 23 * HOUR).toISOString(); // tried again in an hour
  }
}

// 3. Pictures. Visitors only ever load them from this server: one that fails keeps its previous copy,
// or shows the item's first letter until a later run gets it.
const images = readJson(join(WORK, "data/images.json"), {});
for (const name of images.missing ?? []) {
  const target = join(WORK, "assets/pictures", `${name}.webp`);
  if (!inbox[name] || existsSync(target)) continue;
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(INBOX, `${name}.webp`), target);
}
images.own = (images.missing ?? []).filter((name) => existsSync(join(WORK, "assets/pictures", `${name}.webp`)));
const items = readJson(join(WORK, "data/current/items.json"), []).map((item) => item.ShortName);
// Unreleased items on the "Coming next" page.
const upcoming = readJson(join(WORK, "data/atlas/branches.json"), { branches: [] }).branches.flatMap((branch) => branch.changes.items.added.map((item) => item.key));
const fromGame = gamePictures(GAME); // the newest there are; the hosts fill in for a server without a sign-in
const wanted = new Map([...new Set([...items, ...upcoming])].map((name) => [name, fromGame.get(name) ?? imageUrl(name, images)]).filter(([, url]) => url));
// After the items: a first run with thousands of skins should not hold those back.
const skins = readJson(skinsPath, []);
for (const skin of skins) wanted.set(`skin-${skin.id}`, skin.icon);
const index = readJson(indexPath, {});
const pictures = await syncPictures({ dir: PICTURES, wanted, index, limit: skins.length ? Math.min(PICTURES_PER_RUN, SKIN_RUN) : PICTURES_PER_RUN, root: WORK });
for (const name of Object.keys(index)) if (!wanted.has(name)) delete index[name];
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
  .filter((name) => index[name]?.hash && fileNames(name, index[name].hash).every((file) => existsSync(join(PICTURES, file)))).map((name) => [name, index[name].hash]));
published.missing = published.missing.filter((name) => !published.local[name]);
// Pages load only their own item's skins. The full list stays in the server's copy.
// A skin with no picture is not shown, so it must not stand in for a copy that has one.
const all = readJson(join(WORK, "data/current/items.json"), []);
const unique = uniqueSkins(skins.filter((skin) => published.local[`skin-${skin.id}`]), all);
const copied = await lookAlikes(unique, all, (name) => published.local[name] && join(PICTURES, fileNames(name, published.local[name])[1]));
const split = splitSkins(unique.filter((skin) => !copied.has(skin.id)), published.local);
mkdirSync(join(WORK, "data/atlas/skins"), { recursive: true });
writeJson(join(WORK, "data/atlas/skins/index.json"), split.index);
for (const [item, list] of Object.entries(split.files)) writeFileSync(join(WORK, "data/atlas/skins", `${item}.json`), JSON.stringify(list));
// Each skin's picture is now named in its item's file, which keeps this one small.
published.local = Object.fromEntries(Object.entries(published.local).filter(([name]) => !name.startsWith("skin-")));
writeFileSync(join(WORK, "data/images.json"), JSON.stringify(published));
remove(join(WORK, "data/atlas/skins.json"));
// Counted from the folders too, so a lost state file never reuses the number of the live release.
const build = Math.max(state.build, ...readdirSync(RELEASES).map(Number).filter(Number.isInteger)) + 1;
run("build.mjs", 5, { GITHUB_RUN_NUMBER: String(build), GITHUB_SHA: "" });
remove(join(WORK, "scripts"));
remove(join(WORK, "assets/pictures")); // served from the shared pictures folder
for (const path of ["index.html", "assets/app.js", "assets/style.css", "data/metadata.json", "data/versions.json", "api/v1/index.json"]) {
  if (!readFileSync(join(WORK, path)).length) throw new Error(`${path} is empty`);
}
if (readJson(join(WORK, "api/v1/items.json"), []).length < 1000) throw new Error("The built item list is too short");
symlinkSync(join("..", "..", "pictures"), join(WORK, "pictures"), "dir");

remove(join(RELEASES, String(build)));
renameSync(WORK, join(RELEASES, String(build)));
goLive(String(build));
renameSync(DATA, replaced);
renameSync(saved, DATA);
remove(replaced);
try { backup(); } catch (error) { console.warn(`Backup: ${error.message}`); } // the site is already live
writeJson(statePath, { build, code, synced, skinsAt, received, waiting: pictures.waiting, published: new Date().toISOString() });

const old = readdirSync(RELEASES).map(Number).filter(Number.isInteger).sort((a, b) => b - a).slice(KEEP_RELEASES);
for (const release of old) if (String(release) !== liveRelease()) remove(join(RELEASES, String(release)));
tidyPictures();
console.log(`Published build ${build}.`);
await announce();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1; // the site is live, but systemd should show that a source failed
}
