// Needs `npm ci` in server/.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import { gamePictures, steamAccount } from "../scripts/gamepictures.mjs";
import { syncPictures } from "../server/pictures.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
test("a bad picture waits its turn instead of blocking the others", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pictures-")), real = globalThis.fetch, index = {};
  t.after(() => { globalThis.fetch = real; rmSync(dir, { recursive: true, force: true }); });
  globalThis.fetch = async (url) => (url.endsWith("gone") ? new Response("", { status: 404 }) : new Response("not a picture"));
  const wanted = new Map([["gone", "https://x.test/gone"], ["broken", "https://x.test/broken"], ["tattoochair", "assets/pictures/tattoochair.webp"]]);
  const run = (limit = Infinity) => syncPictures({ dir, wanted, index, limit, root });
  assert.equal((await run(1)).added, 1); // the local file goes first
  await run(1); // the missing one takes the only slot once
  assert.ok(index.gone.retry && !index.broken);
  assert.equal((await run()).waiting, 1);
  await run(); await run();
  assert.equal((await run()).waiting, 0); // given up on for now, so nothing keeps triggering runs
  assert.ok(index.tattoochair.hash && index.broken.retry && index.gone.retry);
});

test("pictures from the game are used, and new artwork is noticed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pictures-")), game = join(dir, "game"), items = join(game, "client/Bundles/items"), index = {};
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(gamePictures(game).size, 0);
  mkdirSync(items, { recursive: true });
  const icon = join(items, "a b.png"), run = () => syncPictures({ dir: join(dir, "out"), wanted: gamePictures(game), index, limit: Infinity, root });
  copyFileSync(join(root, "assets/pictures/tattoochair.webp"), icon);
  assert.equal((await run()).added, 1);
  assert.equal((await run()).added, 0);
  const first = index["a b"].hash;
  writeFileSync(icon, readFileSync(join(root, "assets/pictures/hat.nutcracker.webp")));
  assert.equal((await run()).added, 1);
  assert.notEqual(index["a b"].hash, first);
});

test("only a plain account name is passed on", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "steam-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(steamAccount(dir), null);
  for (const [text, expected] of [["name_1\n", "name_1"], ["-dir x", null], ["", null]]) {
    writeFileSync(join(dir, "account"), text);
    assert.equal(steamAccount(dir), expected);
  }
});
