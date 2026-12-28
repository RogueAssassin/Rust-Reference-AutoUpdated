// Downloads the item pictures and item names of the game itself. Steam gives those only to accounts that own Rust, so this
// needs the one-time sign-in of server/steam-login.sh. Without it the site uses the public picture hosts.
//
// GAME/  client/Bundles/items/*.png   the pictures, about 380 MB; Steam only sends the ones that changed
//        client/Bundles/items/*.json  the names, which Ferrite servers no longer ship
//        client.json                  { build, names, failed: { build, at } }
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getJson } from "./versions.mjs";

const RUST = "252490", CONTENT = "252494"; // the game, and its depot with the files every system shares
const RETRY = 6 * 3_600_000; // do not keep knocking when Steam refuses the sign-in
const AT_LEAST = 1000; // fewer pictures means the download was not what we asked for

const readJson = (path) => {
  try { return JSON.parse(readFileSync(path, "utf8")) ?? {}; } catch { return {}; }
};
const writeJson = (path, value) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(value) + "\n");
  renameSync(`${path}.tmp`, path);
};
const itemsFolder = (game) => join(game, "client/Bundles/items");
const pictureFiles = (game) => (existsSync(itemsFolder(game)) ? readdirSync(itemsFolder(game)).filter((name) => name.endsWith(".png")) : []);

/** The signed-in account, or null. */
export function steamAccount(steam) {
  try {
    const name = readFileSync(join(steam, "account"), "utf8").trim();
    return /^[a-z0-9_]{1,64}$/i.test(name) ? name : null;
  } catch { return null; }
}

/** The game's build when its pictures have to be downloaded, otherwise null. */
export async function pendingPictures(game) {
  const { build: have, names, failed } = readJson(join(game, "client.json"));
  const build = (await getJson(`https://api.steamcmd.net/v1/info/${RUST}`)).data[RUST].depots.branches.public.buildid;
  if (!/^\d+$/.test(build)) throw new Error("unexpected build number");
  // A download from before the names were fetched is done once more.
  if (have === build && names && pictureFiles(game).length >= AT_LEAST) return null;
  return failed?.build === build && Date.now() - Date.parse(failed.at) < RETRY ? null : build;
}

export function downloadPictures({ game, tools, steam, account, build }) {
  const target = join(game, "client"), list = join(game, "files.txt"), path = join(game, "client.json");
  mkdirSync(target, { recursive: true });
  writeFileSync(list, String.raw`regex:^Bundles[\\/]items[\\/][^\\/]+\.(png|json)$` + "\n");
  try {
    execFileSync(join(tools, "dotnet/dotnet"), [join(tools, "downloader/DepotDownloader.dll"), "-app", RUST, "-depot", CONTENT, "-dir", target, "-filelist", list, "-username", account, "-remember-password"], {
      cwd: game, stdio: ["ignore", "pipe", "pipe"], timeout: 30 * 60_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024,
      env: { PATH: process.env.PATH, HOME: steam, DOTNET_ROOT: join(tools, "dotnet"), DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: "1", DOTNET_gcServer: "0" },
    });
    const { length } = pictureFiles(game);
    if (length < AT_LEAST) throw new Error(`only ${length} pictures arrived`);
    writeJson(path, { build, names: true });
  } catch (error) {
    writeJson(path, { ...readJson(path), failed: { build, at: new Date().toISOString() } });
    // The output can name the account, and the log is readable by more people than the sign-in.
    const reason = error.stdout === undefined ? error.message : `Steam's downloader stopped with ${error.signal ?? `code ${error.status}`}`;
    throw new Error(`${reason}. If this keeps happening, sign in again: sudo /opt/rust-reference/bin/steam-login`);
  } finally { rmSync(list, { force: true }); }
}

/** Item -> address of its picture in the game. The address changes with the file, so a new version is noticed. */
export function gamePictures(game) {
  return new Map(pictureFiles(game).map((name) => {
    const file = join(itemsFolder(game), name), { mtimeMs, size } = statSync(file);
    return [name.slice(0, -4), `${pathToFileURL(file)}?${Math.round(mtimeMs)}-${size}`];
  }));
}
