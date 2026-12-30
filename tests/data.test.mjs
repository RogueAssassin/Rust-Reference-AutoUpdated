import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diffDataset, imageUrl, isWipeDay, nextWipe, wipeTime, rawCost, recycleOutput, raidHits, RAID_TOOLS, compatibleAmmo, weaponStats, upkeepShare, upkeepBrackets, upkeepGroup, smelt, canCook, shopList, wipeDates, craftBind, crossbreed, geneScore, planBreeding, crossbreedInOrder, plantingOrder, planRoute, unlockPath, slug, cameraGroups, powerPlan, boostText, mergeRecipes, isAnimal, livestockOdds, livestockPairs, raidPlan, catchShares, slotOdds, livePrice } from "../assets/shared.mjs";
import { readGenes } from "../assets/genescan.mjs";
import { parseSkins, fetchSkins, splitSkins, uniqueSkins } from "../scripts/skins.mjs";
import { addHistory, changes } from "../scripts/history.mjs";
import { itemPages } from "../scripts/pages.mjs";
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
  // 19:00 in Britain: an hour earlier in universal time during summer.
  assert.equal(new Date(wipeTime("2027-01-07")).toISOString(), "2027-01-07T19:00:00.000Z");
  assert.equal(new Date(wipeTime("2027-07-01")).toISOString(), "2027-07-01T18:00:00.000Z");
  assert.equal(nextWipe(new Date("2027-01-07T18:59:00Z")), "2027-01-07");
  assert.equal(nextWipe(new Date("2027-01-07T19:00:00Z")), "2027-02-04");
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
  writeFileSync(join(game, "snapshots/public/build.json"), JSON.stringify({ build: 1, reader: "v1", engine: "unity" }));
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

test("weapons: damage, fire rate and ammo", () => {
  const { weapons, ammo } = read("atlas/arsenal.json");
  const ak = weapons["rifle.ak"], stats = weaponStats(ak, ammo["ammo.rifle"]);
  assert.ok(compatibleAmmo(ak, ammo).includes("ammo.rifle") && !compatibleAmmo(ak, ammo).includes("ammo.pistol"));
  assert.equal(stats.damage, 50);
  assert.equal(Math.round(stats.rpm), 450);
  assert.equal(weaponStats(weapons["shotgun.pump"], ammo["ammo.shotgun"]).damage, 210);
});

test("upkeep and smelting", () => {
  const convars = read("current/convars.json"), convar = (name) => Number(convars.find((c) => c.Name === name).DefaultValue);
  const blocks = upkeepBrackets(convar, false);
  assert.equal(upkeepShare(15, blocks), 0.1);
  assert.ok(Math.abs(upkeepShare(65, blocks) - (15 * 0.1 + 50 * 0.15) / 65) < 1e-9);
  const { ovens, cooking } = read("atlas/industry.json"), wood = { FuelAmount: 10, ByproductChance: 0.25, ByproductAmount: 1, ByproductItemShortName: "charcoal" };
  assert.deepEqual(smelt(ovens.furnace, cooking["metal.ore"], 300, wood), { seconds: 1000, fuel: 500, output: 300, byproduct: 375 });
  assert.ok(canCook(ovens.furnace, cooking["metal.ore"]) && !canCook(ovens.campfire, cooking["metal.ore"]));
});

test("shops: only the ones players can visit, once each", () => {
  const offers = [{ Item: "a" }], machine = (Place, Prefab = "x.prefab") => ({ Name: "Stall", Place, Prefab, Offers: offers });
  assert.deepEqual(shopList([machine("Outpost"), machine("Outpost"), machine(null), machine(null, "a/npcvendingmachine_travellingvendor.prefab")]).map((s) => s.place), ["Outpost", "Travelling vendor"]);
  assert.ok(read("atlas/shops.json").some((s) => s.place === "Bandit Camp"));
});

test("shops: scrap prices start high and move, others stay", () => {
  const pricing = { enabled: true, start: 2, min: 0.5, max: 2 };
  const offers = [{ Item: "saddle", Amount: 1, Currency: "scrap", Price: 75 }, { Item: "scrap", Amount: 12, Currency: "rose", Price: 1 }, { Item: "a", Amount: 1, Currency: "wood", Price: 5 }];
  const [shop] = shopList([{ Name: "Stall", Place: "Ranch", Prefab: "x", Dynamic: true, Offers: offers }], pricing);
  assert.deepEqual(shop.offers.map((o) => o.Live), [{ Price: "150", Low: 38, High: 150 }, { Amount: 6, Low: 6, High: 24 }, undefined]);
  const [fixed] = shopList([{ Name: "Stall", Place: "Ranch", Prefab: "x", Dynamic: false, Offers: offers }], pricing);
  assert.equal(fixed.offers[0].Live, undefined);
  // 62.5 rounds to 62 in game, 37.5 to 38.
  assert.equal(livePrice({ Item: "b", Currency: "scrap", Price: 125 }, pricing).Live.Low, 62);
});

test("item pages: their own title, description and picture", () => {
  const template = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const items = [{ ShortName: "legacy bow", DisplayName: 'Bow <"$&">', Description: "Old.", Category: 0, Stack: 1 }];
  const files = itemPages({ items, blueprints: [], images: { local: { "legacy bow": "1f" } }, template, site: "https://example.test" });
  const page = files["items/legacy-bow/index.html"];
  assert.ok(page.includes("<title>Bow &lt;&quot;$&amp;&quot;&gt; · Rogue Rust Reference</title>"));
  assert.ok(page.includes('content="https://example.test/pictures/legacy%20bow.1f.webp"'));
  assert.ok(page.includes('<meta name="route" content="items/legacy%20bow">') && page.includes('<base href="../../">'));
  assert.ok(files["sitemap.xml"].includes("https://example.test/items/legacy-bow/"));
  assert.equal(itemPages({ items, blueprints: [], images: {}, template })["sitemap.xml"], undefined);
});

test("attachments change a gun; a large group pays more upkeep", () => {
  const gun = { Damage: 1, Delay: 0.2, Reload: 4, PerShell: 0, Magazine: 30, Velocity: 1, AimCone: 1, HipAimCone: 2 };
  const round = { Damage: { 9: 50 }, Count: 1, Velocity: 100 };
  const fitted = weaponStats(gun, round, [{ Magazine: { Scale: 1.25, Offset: 0 } }, { Damage: { Scale: 0.8, Offset: 0 }, AimCone: { Scale: 0.5, Offset: 0.1 } }]);
  assert.equal(fitted.magazine, 38);
  assert.equal(fitted.damage, 40);
  assert.equal(fitted.spread, 0.6);
  const values = { scaling: "true", tier_0_playercount: 4, tier_0_increase: 0, tier_1_playercount: 6, tier_1_increase: 0.02, tier_2_increase: 0.04, max_multiplier: 3 };
  const convar = (name) => values[name.replace("decay.upkeep_group_", "")];
  assert.equal(upkeepGroup(4, convar), 1);
  assert.equal(upkeepGroup(10, convar).toFixed(2), "1.12");
  assert.equal(upkeepGroup(12, convar).toFixed(2), "1.20");
  assert.equal(upkeepGroup(500, convar), 3);
});

test("wipe dates and craft binds", () => {
  assert.deepEqual(wipeDates(new Date("2026-12-30T00:00:00Z"), 3), ["2027-01-07", "2027-02-04", "2027-03-04"]);
  assert.equal(craftBind("p", [[1545779598, 1], [-1211166256, 40]]), 'bind p "craft.add 1545779598 1;craft.add -1211166256 40"');
});

test("crossbreeding follows the gene weights", () => {
  // Two good neighbours (1.2) beat any own gene; one (0.6) only ties a good gene, which stays.
  assert.deepEqual(crossbreed("XXXXXX", ["GGGYYY", "GGGYYY"]), [["GGGYYY", 1]]);
  assert.deepEqual(crossbreed("HHHHHH", ["GGGYYY"]), [["HHHHHH", 1]]);
  // A bad gene (1.0) is only outweighed by two good ones, and a tie between winners is random.
  assert.deepEqual(crossbreed("WHHHHH", ["GHHHHH"]), [["WHHHHH", 1]]);
  assert.deepEqual(crossbreed("HHHHHH", ["GHHHHH", "YHHHHH"]), [["HHHHHH", 1]]);
  assert.deepEqual(crossbreed("HHHHHH", ["WHHHHH", "XHHHHH"]).map(([genes, chance]) => [genes[0], chance]), [["W", 0.5], ["X", 0.5]]);
});

test("the breeding planner finds a layout that reaches the goal", () => {
  const goal = { G: 3, Y: 3 };
  // Neither donor alone changes the first two genes, together they outweigh the third.
  const best = planBreeding(["GGHYYY", "HHGYYY", "YYGYYY"], goal);
  assert.equal(best.chance, 1);
  assert.deepEqual(best.outcomes, [["GGGYYY", 1]]);
  assert.deepEqual(crossbreed(best.centre, best.around), best.outcomes);
  // Bad genes outweigh good ones, so there is nothing to gain here.
  assert.equal(planBreeding(["GGGXXX", "XXXYYY"], goal), null);
  assert.equal(planBreeding(["GGGYYY", "XXXXXX"], goal), null);
});

test("the tech tree unlock path takes the shortest branch", () => {
  const node = (Id, Item, Inputs, more = {}) => ({ Id, Item, Inputs, ...more });
  const nodes = [node(1, null, [], { Group: "Entry" }), node(2, "a", [1]), node(3, "b", [2]), node(4, "c", [1]), node(5, "d", [3, 4])];
  assert.deepEqual(unlockPath(nodes, 5).map((n) => n.Id), [1, 4, 5]);
  assert.deepEqual(unlockPath(nodes, 3).map((n) => n.Id), [1, 2, 3]);
});

test("every tech tree item has a path from the start", () => {
  const { trees } = JSON.parse(readFileSync(new URL("../data/atlas/techtree.json", import.meta.url), "utf8"));
  assert.equal(trees.length, 3);
  for (const tree of trees) for (const node of tree.Nodes) assert.equal(unlockPath(tree.Nodes, node.Id)[0].Group, "Entry", `${tree.Level}: ${node.Item}`);
});

test("camera codes are grouped under monument names", () => {
  const place = (file) => `assets/bundled/prefabs/autospawn/${file}.prefab`;
  const cameras = [{ Place: place("monument/small/sphere_tank"), Code: "DOME1" }, { Place: place("underwater-lab-base/a"), Code: "LAB#ID" }, { Place: place("underwater-lab-segment/b"), Code: "LAB#ID" }];
  assert.deepEqual(cameraGroups(cameras, [{ prefab: "sphere_tank", name: "Dome" }]), [{ place: "Dome", codes: ["DOME1"] }, { place: "Underwater labs", codes: ["LAB#ID"] }]);
  assert.equal(slug("Motorbike with sidecar"), "motorbike-with-sidecar");
});

test("power load, generators and battery time", () => {
  const data = { used: { turret: 10, sam: 25 }, sources: { solar: { Output: 20 }, gen: { Output: 40, Fuel: 0.07 } }, batteries: { big: { Output: 100, Capacity: 540000 }, small: { Output: 15, Capacity: 24000 } } };
  const plan = powerPlan([["turret", 2], ["sam", 1]], data);
  assert.equal(plan.load, 45);
  assert.deepEqual(plan.sources.map((s) => s.count), [3, 2]);
  assert.equal(plan.sources[1].fuelPerHour, 284);
  assert.deepEqual(plan.batteries.map((b) => [b.name, b.enough, b.minutes]), [["small", false, 400 / 45], ["big", true, 200]]);
});

test("boosts read as words and shared recipes are listed once", () => {
  assert.equal(boostText({ type: "Radiation_Resistance", value: 0.15, duration: 60 }), "Radiation resistance +15% for 60s");
  const recipe = { Item: "tea", Amount: 1, Ingredients: [] };
  assert.deepEqual(mergeRecipes([{ Station: "a", ...recipe }, { Station: "b", ...recipe }]), [{ ...recipe, Stations: ["a", "b"] }]);
  const slots = [{ Item: "leaf", Amount: 1 }, { Item: "leaf", Amount: 1 }];
  assert.deepEqual(mergeRecipes([{ Station: "a", ...recipe, Ingredients: slots }])[0].Ingredients, [{ Item: "leaf", Amount: 2 }]);
});

test("genes are read from the badges in an image", () => {
  const shapes = { G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".###."], Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."], H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"], W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"], X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"] };
  const width = 400, height = 80, data = new Uint8ClampedArray(width * height * 4).fill(30);
  const paint = (x, y, [r, g, b]) => data.set([r, g, b, 255], (y * width + x) * 4);
  [..."GYHWXG"].forEach((gene, i) => {
    const cx = 40 + i * 60, cy = 40;
    for (let y = -24; y <= 24; y++) for (let x = -24; x <= 24; x++) {
      if (x * x + y * y > 576) continue;
      const column = Math.floor((x + 10) / 4), row = Math.floor((y + 14) / 4);
      paint(cx + x, cy + y, shapes[gene][row]?.[column] === "#" ? [255, 255, 255] : "WX".includes(gene) ? [168, 64, 47] : [95, 138, 42]);
    }
  });
  assert.deepEqual(readGenes({ data, width, height }), ["GYHWXG"]);
  assert.deepEqual(readGenes({ data: new Uint8ClampedArray(width * height * 4), width, height }), []);
});

test("Steam's skin list keeps only usable entries and never shows the key", async () => {
  const good = { itemdefid: "10", itemshortname: "rifle.ak", name: "Red", icon_url: "https://files.facepunch.com/a.png" };
  assert.deepEqual(parseSkins([good, { ...good, icon_url: "http://files.facepunch.com/a.png" }, { ...good, icon_url: "https://example.com/a.png" }, { ...good, itemshortname: "../x" }, {}]),
    [{ id: 10, item: "rifle.ak", name: "Red", icon: "https://files.facepunch.com/a.png" }]);
  assert.equal(parseSkins([{ ...good, itemshortname: "lr300.item" }])[0].item, "rifle.lr300");
  const answer = (body) => ({ ok: true, text: async () => JSON.stringify(body) + "\0" });
  assert.equal((await fetchSkins("secret", async (url) => answer(url.includes("Meta") ? { response: { digest: "d" } } : [good]))).length, 1);
  await assert.rejects(fetchSkins("secret", async () => ({ ok: false, status: 403 })), (error) => !error.message.includes("secret") && /403/.test(error.message));
});

test("livestock young get one copy from each parent and show the better", () => {
  const wild = [0.3, 0.5, 0.2], animal = (sex, gene, name = "") => ({ name, sex, genes: gene.repeat(4) });
  const carriers = livestockOdds(animal("f", "20"), animal("m", "20"), wild);
  assert.deepEqual(carriers.genes[0], { shows: [0.25, 0, 0.75], pure: 0.25 });
  assert.equal(carriers.allGood, 0.75 ** 4);
  // An unknown hidden copy under Ok is Bad or Ok, in the wild proportions.
  assert.ok(Math.abs(livestockOdds(animal("f", "1?"), animal("m", "00"), wild).genes[0].shows[0] - 0.1875) < 1e-9);
  assert.equal(livestockPairs([animal("f", "00"), animal("m", "00", "poor"), animal("m", "22", "good")], wild)[0].father.name, "good");
  assert.ok(isAnimal(animal("f", "2?")) && !isAnimal(animal("f", "02")));
});

test("planting order settles a tie between genes", () => {
  assert.equal(crossbreedInOrder("HHHHHH", ["WHHHHH", "XHHHHH"]), "WHHHHH");
  assert.equal(crossbreedInOrder("HHHHHH", ["XHHHHH", "WHHHHH"]), "XHHHHH");
  // Green against green: two of each, and the one complete first wins.
  assert.equal(crossbreedInOrder("HHHHHH", ["GHHHHH", "YHHHHH", "YHHHHH", "GHHHHH"])[0], "Y");
  const planned = plantingOrder("HHHHHH", ["YHHHHH", "GHHHHH", "YHHHHH", "GHHHHH"], { G: 1 });
  assert.equal(planned.genes, "GHHHHH");
  assert.equal(crossbreedInOrder("HHHHHH", planned.order), "GHHHHH");
  const single = planBreeding(["GGHYYY", "HHGYYY", "YYGYYY"], { G: 3, Y: 3 });
  assert.equal(crossbreedInOrder(single.centre, single.around), single.genes);
});

test("a route crosses again when one cross is not enough", () => {
  const goal = { G: 3, Y: 3 }, plants = ["WYWWGG", "XYGYGH", "YWXXXG", "YXXWHW"];
  const route = planRoute(plants, goal);
  assert.ok(route.steps.length >= 2);
  const have = new Set(plants);
  for (const step of route.steps) {
    for (const parent of [step.centre, ...step.around]) assert.ok(have.has(parent), parent);
    assert.equal(crossbreedInOrder(step.centre, step.around), step.genes);
    have.add(step.genes);
  }
  assert.equal(geneScore(route.genes, goal), 6);
  assert.ok(geneScore(planBreeding(plants, goal)?.genes ?? "", goal) < 6);
  assert.equal(planRoute(["GGGYYY", "XXXXXX"], goal), null);
});

test("history lists what changed, and nothing when there was nothing before", () => {
  const car = (health) => [{ Name: "Car", Health: health, Seats: 2 }];
  assert.deepEqual(changes("vehicles", null, car(100)), []);
  assert.deepEqual(changes("vehicles", car(100), car(100)), []);
  const found = changes("vehicles", car(100), car(150));
  assert.equal(found.length, 1);
  assert.match(found[0][1], /^100 health/);
  assert.match(found[0][2], /^150 health/);
  assert.deepEqual(addHistory([], "2026-01-01", "vehicles", []), []);
  assert.equal(addHistory([], "2026-01-01", "vehicles", found)[0].total, 1);
});

test("skins are split by item, only those with a picture", () => {
  const skins = [{ id: "1", item: "rifle.ak", name: "A" }, { id: "2", item: "rifle.ak", name: "B" }, { id: "3", item: "../x", name: "C" }];
  const { index, files } = splitSkins(skins, { "skin-1": "h", "skin-3": "h" });
  assert.deepEqual(index, { "rifle.ak": 1 });
  assert.deepEqual(files["rifle.ak"], [{ id: "1", name: "A", p: "h" }]);
});

test("a skin is listed once", () => {
  const items = [{ ShortName: "rifle.ak.ice", DisplayName: "Ice Assault Rifle", RedirectOf: { ShortName: "rifle.ak" }, SteamStoreItem: { Id: 5 } }];
  const skin = (id, name, item = "rifle.ak") => ({ id, item, name });
  const skins = [skin(900, "Camo"), skin(1, "Camo"), skin(2, "Camo", "chair"), skin(3, "Ice Assault Rifle"), skin(5, "Ice AR Pack", "chair")];
  assert.deepEqual(uniqueSkins(skins, items).map((s) => s.id), [1, 2]);
});

test("a raid path adds up, and mixes the cheapest explosive for each piece", () => {
  const wall = { Health: 100, Protection: {} }, door = { Health: 10, Protection: {} };
  const explosives = { big: { Damage: { 1: 50 } }, small: { Damage: { 1: 10 } } };
  const { totals, cheapest } = raidPlan([{ target: wall, amount: 2 }, { target: door, amount: 1 }], explosives, { big: 30, small: 10 });
  assert.equal(totals.big.count, 5);
  assert.equal(totals.small.sulfur, 210);
  assert.deepEqual(cheapest.use, { big: 4, small: 1 });
  assert.equal(cheapest.sulfur, 130);
});

test("catch shares cover only what fits the water, bait and depth, and add up", () => {
  const fish = (Item, more) => ({ Item, Chance: 1, Tag: -1, MinBait: 0, MaxBait: 0, MinDepth: 0, MaxDepth: 0, ...more });
  const all = [fish("sea", { Tag: 4 }), fish("river", { Tag: 2 }), fish("deep", { Tag: 4, MinDepth: 5 }), fish("picky", { MinBait: 9 }), fish("junk", { Chance: 0.2, MaxBait: 2 })];
  assert.deepEqual(catchShares(all, 4, 0, 1).map((s) => s.item), ["sea", "junk"]);
  const shares = catchShares(all, 4, 0, 10);
  assert.ok(Math.abs(shares.reduce((sum, s) => sum + s.share, 0) - 1) < 1e-9);
  // Two sure fish share alike; a one-in-five catch gets less than either.
  assert.ok(Math.abs(shares[0].share - shares[1].share) < 1e-9 && shares[2].share < shares[1].share);
  assert.deepEqual(catchShares([], 4, 0, 0), []);
});

test("slot odds come from the faces on the reels", () => {
  const Faces = [1, 3, ...Array(14).fill(0)];
  const odds = slotOdds({ Stops: 8, Faces, Triples: [{ Faces: [1, 1, 1], Amount: 64 }], Singles: [{ Face: 0, Amount: 8 }] });
  assert.equal(odds.triples[0].chance, (3 / 8) ** 3);
  assert.equal(odds.singles[0].chance, 1 / 8);
  assert.equal(odds.average, 64 * (3 / 8) ** 3 + 3 * 8 * (1 / 8));
});
