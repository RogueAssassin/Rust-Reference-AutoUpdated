import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diffDataset, imageUrl, isWipeDay, nextWipe, rawCost, recycleOutput, raidHits, RAID_TOOLS } from "../assets/shared.mjs";
import { dropOldBranches, pendingBranches, tidyGameFolder } from "../scripts/gamefiles.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(`../data/${path}`, import.meta.url), "utf8"));
const folder = (t) => { const path = mkdtempSync(join(tmpdir(), "reference-")); t.after(() => rmSync(path, { recursive: true, force: true })); return path; };

test("the committed data is complete and consistent", () => {
  const metadata = read("metadata.json"), items = read("current/items.json"), names = new Set(items.map((i) => i.ShortName));
  for (const [name, { count }] of Object.entries(metadata.datasets)) assert.equal(read(`current/${name}.json`).length, count, name);
  for (const table of Object.values(read("atlas/loot.json"))) for (const drop of table.drops) {
    assert.ok(names.has(drop.item), drop.item);
    assert.ok(drop.chance > 0 && drop.chance <= 1 && drop.max >= drop.min, `${table.name}: ${drop.item}`);
  }
  const images = read("images.json");
  for (const name of images.own) assert.ok(existsSync(new URL(`../assets/pictures/${name}.webp`, import.meta.url)), name);
});

test("pictures: local copies win, own icons fill gaps", () => {
  const images = { fallback: ["b"], missing: ["c", "d"], own: ["d"] };
  assert.match(imageUrl("a", images), /carbonmod/);
  assert.match(imageUrl("b", images), /facepunch/);
  assert.equal(imageUrl("c", images), null);
  assert.equal(imageUrl("d", images), "assets/pictures/d.webp");
  assert.equal(imageUrl("a", { local: { a: "1f" } }, true), "pictures/a.1f-s.webp");
  assert.equal(imageUrl("b", { local: { a: "1f" } }), null);
});

test("forced wipes are the first Thursday", () => {
  assert.ok(isWipeDay("2026-12-03") && !isWipeDay("2026-12-10"));
  assert.equal(nextWipe(new Date("2026-12-26T00:00:00Z")), "2027-01-07");
});

test("diffDataset reports added, removed and changed", () => {
  const diff = diffDataset("items", [{ ShortName: "a", Stack: 1 }, { ShortName: "b" }], [{ ShortName: "a", Stack: 5 }, { ShortName: "c" }]);
  assert.deepEqual([diff.added, diff.removed, diff.changed.map((c) => c.key)], [["c"], ["b"], ["a"]]);
});

test("damaged state files never stop an update", (t) => {
  const game = folder(t), tools = folder(t), branches = [{ id: "staging", build: "2" }, { id: "public", build: "1" }];
  writeFileSync(join(tools, "version"), "v1\n");
  mkdirSync(join(game, "snapshots/public"), { recursive: true });
  for (const broken of ["", "{\"public\":{", "null"]) {
    writeFileSync(join(game, "failed.json"), broken);
    writeFileSync(join(game, "snapshots/public/build.json"), broken);
    assert.deepEqual(pendingBranches(game, tools, branches).map((b) => b.id), ["public", "staging"]);
    dropOldBranches(game, branches);
  }
  writeFileSync(join(game, "snapshots/public/build.json"), JSON.stringify({ build: 1, reader: "v1" }));
  writeFileSync(join(game, "failed.json"), JSON.stringify({ staging: { build: "2", reader: "v1", at: "2020-01-01T00:00:00Z", unsupported: true } }));
  assert.deepEqual(pendingBranches(game, tools, branches), []);
  assert.deepEqual(pendingBranches(game, tools, [{ id: "staging", build: "3" }]).map((b) => b.id), ["staging"]);
  mkdirSync(join(game, "next"));
  tidyGameFolder(game);
  assert.ok(!existsSync(join(game, "next")) && existsSync(join(game, "snapshots/public/build.json")));
});

test("raw materials: parts are expanded and rounded to whole batches once", () => {
  const bp = (name, amount, ...parts) => ({ Item: { ShortName: name }, CraftAmount: amount, UserCraftable: true, Ingredients: parts.map(([part, n]) => ({ Item: { ShortName: part }, Amount: n })) });
  const list = [bp("rocket", 1, ["powder", 15], ["explosive", 1]), bp("explosive", 1, ["powder", 10], ["frag", 5]), bp("powder", 10, ["charcoal", 30], ["sulfur", 20])];
  const map = new Map(list.map((b) => [b.Item.ShortName, b]));
  // 25 powder across both recipes is three batches of ten.
  assert.deepEqual(rawCost(list[0], map), [["charcoal", 90], ["sulfur", 60], ["frag", 5]]);
  // A loop ends instead of running forever.
  const loop = [bp("a", 1, ["b", 1]), bp("b", 1, ["a", 2])];
  assert.deepEqual(rawCost(loop[0], new Map(loop.map((b) => [b.Item.ShortName, b]))), [["a", 2]]);
});

test("recycling: scrap is scaled from 50%, other ingredients are shared over the yield", () => {
  const bp = { CraftAmount: 2, ScrapFromRecycle: 10, Ingredients: [["frag", 30], ["scrap", 5]].map(([part, n]) => ({ Item: { ShortName: part }, Amount: n })) };
  assert.deepEqual(recycleOutput(bp, 0.5), [["scrap", 10], ["frag", 7.5]]);
  assert.deepEqual(recycleOutput(bp, 0.75), [["scrap", 15], ["frag", 11.25]]);
  for (const type of ["Green", "Yellow", "Red"]) assert.ok(read("atlas/recyclers.json")[type].Efficiency > 0, type);
});

test("raiding: the published data gives the game's known raid counts", () => {
  const raid = read("atlas/raid.json"), stone = raid.structures.find((s) => s.Name === "stone");
  const counts = (target) => RAID_TOOLS.map((name) => raidHits(target, raid.explosives[name]));
  assert.deepEqual(counts(stone), [2, 4, 10, 46]);
  assert.deepEqual(counts(raid.deployables["door.hinged.metal"]), [1, 2, 4, 18]);
  assert.equal(raidHits({ Health: 100, Protection: [1] }, { Damage: { 0: 50 } }), null);
});
