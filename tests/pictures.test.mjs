// Needs `npm ci` in server/.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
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
