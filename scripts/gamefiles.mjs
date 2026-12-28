#!/usr/bin/env node
// Downloads the needed parts of the Rust Dedicated Server from Steam and reads them with gamedata/.
//
// Usage: node scripts/gamefiles.mjs FOLDER [BRANCH...]     (needs GAME_TOOLS, made by gamedata/build.sh)
//
// FOLDER/  files/              one copy of the server files, about 1.7 GB, reused for every branch:
//                              Steam then only sends the parts that differ
//          files-ferrite/      the same for builds on Rust's Ferrite engine, about 3 GB
//          names/              the item names of the live game; Ferrite builds ship none
//          snapshots/BRANCH/   what was read from each branch, for scripts/game.mjs
//          failed.json         builds that could not be read, so they are not retried on every run.
//                              `unsupported` marks a build in another format, which waits for the next build
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RUST_SERVER = "258550"; // Steam app ID of the Rust Dedicated Server, free to download without an account
const FILES = [
  String.raw`regex:^Bundles/shared/(content|items\.preload|assetscenes)\.bundle$`,
  String.raw`regex:^Bundles/items/[^/]+\.json$`,
  String.raw`regex:^RustDedicated_Data/Managed/[^/]+\.dll$`,
];
// Rust on the Ferrite engine: one index, the parts of the store that are read, and the game's code.
// The largest assets are files of their own, named after their content; ferriteBlobs() lists those needed.
const FERRITE_PACK = "data/content/server.fpack";
const FERRITE_FILES = [
  FERRITE_PACK,
  String.raw`regex:^data/content/store/(prefab|data|text|script-index)/`,
  String.raw`regex:^bin/[^/]+\.dll$`,
];
const FERRITE_KINDS = new Set([1, 3, 8, 12]); // prefab, data, script index, text
const RETRY = 3_600_000;
// A file cut short by a full disk or a power cut counts as missing: the build is then simply read again.
const readJson = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, "utf8")) ?? fallback; } catch { return fallback; }
};
const writeJson = (path, value) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(value) + "\n");
  renameSync(`${path}.tmp`, path);
};
/** The files of their own that the pack keeps prefabs, data and text in. gamedata/FerriteFiles.cs reads the same index. */
export function ferriteBlobs(pack) {
  if (pack.readUInt32LE(0) !== 0x4b415046 || pack.readUInt16LE(4) !== 6) throw new Error("this version of the content pack cannot be read yet");
  const table = Number(pack.readBigUInt64LE(32)), count = Number(pack.readBigUInt64LE(40)), found = new Set();
  for (let at = table; at < table + count * 120; at += 120) {
    if (pack.readUInt32LE(at + 112) !== 0xffffffff || !FERRITE_KINDS.has(pack.readUInt16LE(at + 104))) continue;
    const hash = pack.toString("hex", at + 24, at + 56);
    found.add(`data/content/store/blobs/${hash.slice(0, 2)}/${hash}`);
  }
  return [...found];
}
/** Whatever an interrupted run left behind. */
export function tidyGameFolder(folder) {
  for (const name of ["next", "listing", "files.txt", "failed.json.tmp"]) rmSync(join(folder, name), { recursive: true, force: true });
}

/** `branches` is versions.rust: [{ id, build, updated }]. Lists the ones to read, the live game first. */
export function pendingBranches(folder, tools, branches) {
  const reader = readFileSync(join(tools, "version"), "utf8").trim(), failed = readJson(join(folder, "failed.json"), {});
  return branches.filter(({ id, build }) => {
    const have = readJson(join(folder, "snapshots", id, "build.json"), {});
    // A snapshot from before engines were recorded is read once more.
    if (String(have.build) === String(build) && have.reader === reader && have.engine) return false;
    const last = failed[id];
    return !(last && last.build === build && last.reader === reader && (last.unsupported || Date.now() - Date.parse(last.at) < RETRY));
  }).sort((a, b) => (b.id === "public") - (a.id === "public"));
}

/** Downloads and reads one branch. The earlier snapshot stays until the new one is complete. */
export function readBranch(folder, tools, { id, build, updated }) {
  if (!/^[a-z0-9_-]{1,40}$/i.test(id)) throw new Error("unexpected branch name");
  const next = join(folder, "next"), target = join(folder, "snapshots", id), home = join(folder, "home");
  const reader = readFileSync(join(tools, "version"), "utf8").trim(), failedPath = join(folder, "failed.json");
  for (const path of [home, dirname(target)]) mkdirSync(path, { recursive: true });
  const list = join(folder, "files.txt");
  const run = (dll, args, minutes, stdio) => execFileSync(join(tools, "dotnet/dotnet"), [join(tools, dll), ...args], {
    cwd: folder, stdio, timeout: minutes * 60_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: home, DOTNET_ROOT: join(tools, "dotnet"), DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: "1", DOTNET_gcServer: "0", DOTNET_GCConserveMemory: "7" },
  });
  const failed = readJson(failedPath, {});
  let unsupported = false;
  try {
    const listing = join(folder, "listing");
    rmSync(listing, { recursive: true, force: true });
    let files, args, ferrite;
    try {
      // Look at the file list first: each engine has its own files, and a build with neither cannot be read.
      run("downloader/DepotDownloader.dll", ["-app", RUST_SERVER, "-branch", id, "-os", "linux", "-osarch", "64", "-manifest-only", "-dir", listing], 5, ["ignore", "pipe", "pipe"]);
      const lists = readdirSync(listing).filter((name) => /^manifest_.*\.txt$/.test(name)).map((name) => readFileSync(join(listing, name), "utf8"));
      ferrite = lists.some((text) => /data[\\/]content[\\/]server\.fpack/.test(text));
      unsupported = lists.length > 0 && !ferrite && !lists.some((text) => /Bundles[\\/]shared[\\/]content\.bundle/.test(text));
      // Apart from each other, so that reading one engine keeps the files that make the other's next update small.
      files = join(folder, ferrite ? "files-ferrite" : "files");
      args = ["-app", RUST_SERVER, "-branch", id, "-os", "linux", "-osarch", "64", "-dir", files, "-filelist", list];
      mkdirSync(files, { recursive: true });
      const fetch = (names) => {
        writeFileSync(list, names.join("\n") + "\n");
        run("downloader/DepotDownloader.dll", args, 40, ["ignore", "pipe", "pipe"]);
      };
      if (ferrite) {
        fetch([FERRITE_PACK]);
        fetch([...FERRITE_FILES, ...ferriteBlobs(readFileSync(join(files, FERRITE_PACK)))]);
      } else if (!unsupported) fetch(FILES);
      rmSync(listing, { recursive: true, force: true });
    } catch (error) {
      const output = String(error.stdout ?? "").trim().split(/\r?\n/).slice(-4).join(" | ");
      throw new Error(`the download failed (${output || error.message})`);
    }
    if (unsupported) {
      rmSync(target, { recursive: true, force: true }); // its last readable build says nothing about this one
      throw new Error("this build stores the game in a format that cannot be read yet");
    }
    const read = () => {
      rmSync(next, { recursive: true, force: true });
      mkdirSync(next);
      const names = join(folder, "names"), client = join(folder, "client/Bundles/items");
      // With a Steam sign-in the game itself has newer names than the last Unity server build left behind.
      if (ferrite && existsSync(client)) cpSync(client, names, { recursive: true, filter: (path) => !path.endsWith(".png") });
      run("reader/RustGameData.dll", [files, next, ...(ferrite && existsSync(names) ? [names] : [])], 10, ["ignore", "ignore", "pipe"]);
    };
    try { read(); } catch {
      // A damaged file on disk looks unchanged to Steam's downloader: have it check every file, then try once more.
      run("downloader/DepotDownloader.dll", [...args, "-validate"], 40, ["ignore", "pipe", "pipe"]);
      read();
    }
    writeJson(join(next, "build.json"), { build: Number(build), updated, reader, engine: ferrite ? "ferrite" : "unity" });
    rmSync(target, { recursive: true, force: true });
    renameSync(next, target);
    if (id === "public" && !ferrite) cpSync(join(files, "Bundles/items"), join(folder, "names"), { recursive: true });
    delete failed[id];
  } catch (error) {
    failed[id] = { build, reader, at: new Date().toISOString(), ...(unsupported && { unsupported }) };
    throw error;
  } finally {
    writeJson(failedPath, failed);
    tidyGameFolder(folder);
  }
}

/** Forgets branches Steam no longer offers. */
export function dropOldBranches(folder, branches) {
  const snapshots = join(folder, "snapshots"), failedPath = join(folder, "failed.json");
  if (!existsSync(snapshots) || !branches.length) return;
  const failed = Object.entries(readJson(failedPath, {})).filter(([id]) => branches.some((b) => b.id === id));
  writeJson(failedPath, Object.fromEntries(failed));
  for (const id of readdirSync(snapshots)) if (!branches.some((b) => b.id === id)) rmSync(join(snapshots, id), { recursive: true, force: true });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [folder, ...only] = process.argv.slice(2), tools = process.env.GAME_TOOLS;
  if (!folder || !tools) throw new Error("Usage: GAME_TOOLS=FOLDER node scripts/gamefiles.mjs FOLDER [BRANCH...]");
  const { rust } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "data", "versions.json"), "utf8"));
  const root = resolve(folder);
  mkdirSync(root, { recursive: true });
  for (const branch of pendingBranches(root, resolve(tools), rust.filter((b) => !only.length || only.includes(b.id)))) {
    console.log(`Reading ${branch.id}, build ${branch.build}...`);
    readBranch(root, resolve(tools), branch);
  }
}
