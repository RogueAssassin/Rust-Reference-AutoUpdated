import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ferriteBlobs, pendingBranches } from "../scripts/gamefiles.mjs";

/** A content pack with the given entries: [kind, block, first byte of the content's hash]. */
function pack(entries, version = 6) {
  const b = Buffer.alloc(64 + entries.length * 120);
  b.writeUInt32LE(0x4b415046, 0);
  b.writeUInt16LE(version, 4);
  b.writeBigUInt64LE(64n, 32);
  b.writeBigUInt64LE(BigInt(entries.length), 40);
  entries.forEach(([kind, block, hash], i) => {
    const at = 64 + i * 120;
    b.fill(hash, at + 24, at + 56);
    b.writeUInt16LE(kind, at + 104);
    b.writeUInt32LE(block, at + 112);
  });
  return b;
}

test("ferrite: only the files that hold prefabs, data and text are asked for", () => {
  const own = 0xffffffff, path = (byte) => `data/content/store/blobs/${byte}/${byte.repeat(32)}`;
  const entries = [[1, own, 0xab], [3, own, 0xcd], [3, own, 0xcd], [6, own, 0x11], [1, 4, 0x22]];
  assert.deepEqual(ferriteBlobs(pack(entries)), [path("ab"), path("cd")]);
  assert.throws(() => ferriteBlobs(pack([], 7)), /cannot be read/);
});

test("engines: a snapshot that does not say its engine is read again", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "engine-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, "version"), "r1\n");
  mkdirSync(join(folder, "snapshots/public"), { recursive: true });
  const save = (extra) => writeFileSync(join(folder, "snapshots/public/build.json"), JSON.stringify({ build: 1, reader: "r1", ...extra }));
  const pending = () => pendingBranches(folder, folder, [{ id: "public", build: "1" }]).length;
  save({});
  assert.equal(pending(), 1);
  save({ engine: "unity" });
  assert.equal(pending(), 0);
});
