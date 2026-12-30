#!/usr/bin/env node
// Turns what gamedata/ read from the Rust server files into the site's data:
//   data/current/*.json   the live game: items, blueprints, entities, prefabs, convars, commands
//   data/atlas/*.json     loot tables, item stats, recyclers, tech trees, vehicles, cameras, power, recipes, raid targets, weapons, ovens, shops, monuments, release history, test branches
//   data/changelog.json, data/metadata.json, data/images.json
//
// Usage: node scripts/game.mjs SNAPSHOTS
// SNAPSHOTS holds one folder per Steam branch with the JSON files from gamedata/ and a build.json
// ({ build, updated }). "public" is required. Nothing is written until everything has been checked.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addHistory, changes } from "./history.mjs";
import { DATASETS, RAID_TOOLS, shopList, IMAGE_SOURCES, categoryName, changelogEntry, diffDataset, isWipeDay, keyOf, lootChances, rarityName } from "../assets/shared.mjs";

const USER_AGENT = "Rust-Reference-AutoUpdated/3.0 (+https://github.com/RogueAssassin/Rust-Reference-AutoUpdated)";
const SOURCE = "Rust Dedicated Server files";
const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const CURRENT = join(DATA, "current"), ATLAS = join(DATA, "atlas");
const CHANGELOG_LIMIT = 150;
// Losing more than half the records means the files were read wrongly, not that Rust changed.
const MAX_SHRINK = 0.5;

const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);
const pretty = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
const snapshots = process.argv[2] ?? process.env.SNAPSHOTS;
if (!snapshots) throw new Error("Usage: node scripts/game.mjs SNAPSHOTS");

function snapshot(branch) {
  const file = (name) => JSON.parse(readFileSync(join(snapshots, branch, `${name}.json`), "utf8"));
  return { id: branch, ...file("build"), loot: file("loot"), stats: file("stats"), monuments: file("monuments"), techtree: existsSync(join(snapshots, branch, "techtree.json")) ? file("techtree") : null, recyclers: existsSync(join(snapshots, branch, "recyclers.json")) ? file("recyclers") : {}, raid: existsSync(join(snapshots, branch, "raid.json")) ? file("raid") : null, ...Object.fromEntries(["arsenal", "industry", "shops", "vehicles", "cameras", "power", "recipes", "livestock", "animals", "building", "gathering", "odds", "events", "vendors"].map((name) => [name, existsSync(join(snapshots, branch, `${name}.json`)) ? file(name) : null])), ...Object.fromEntries(DATASETS.map((name) => [name, file(name)])) };
}

// ---------- monuments ----------

// The folder a monument's prefab is in, in the order the site lists them.
const GROUPS = [
  [/\/monument\/(large|medium|small|xlarge)\//, "Main monuments"], [/\/harbor\//, "Harbors"], [/\/fishing_village\//, "Fishing villages"],
  [/\/offshore\//, "Offshore"], [/\/underwater_lab\//, "Underwater labs"], [/\/roadside\//, "Roadside"], [/\/lighthouse\//, "Lighthouses"],
  [/\/military_bases\//, "Desert military bases"], [/\/arctic_bases\//, "Arctic bases"], [/\/jungle_ruins\//, "Jungle ruins"],
  [/\/swamp\//, "Swamps"], [/\/tiny\//, "Water wells"], [/\/cave\//, "Caves"], [/\/tunnel-entrance\/|\/train_tunnels\//, "Train tunnels"],
  [/\/power substations\//, "Substations"], [/\/ice_lakes\/|\/lake\//, "Lakes"], [/\/oasis\/|\/jungle\//, "Oases"], [/\/canyon\//, "Canyons"], [/\/mountain\//, "Mountains"],
];
const RADIATION = [, "Low radiation", "Medium radiation", "High radiation"];
const CARDS = [, "Green card", "Blue card", "Red card"];

function monumentList(records, loot) {
  const lootNames = new Set(Object.values(loot).map((table) => table.name));
  const sentence = (name) => name[0].toUpperCase() + name.slice(1).replace(/(?<=[a-z])[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
  const tier = (flags) => {
    const tiers = [0, 1, 2].filter((n) => flags & (1 << n));
    return flags < 0 || !tiers.length ? "Any tier" : `Tier ${tiers.join(", ")}`;
  };
  const describe = (record) => {
    const { found } = record;
    const spawns = Object.keys(found).filter((k) => k.startsWith("Spawn ")).map((k) => k.slice(6));
    const radiation = [3, 2, 1].find((n) => found[`Radiation ${n}`]);
    const contents = [
      record.safe && "Safe zone",
      radiation && RADIATION[radiation],
      ...[1, 2, 3].map((n) => found[`Card ${n}`] && CARDS[n]),
      (found.NPC || found.NPCShopKeeper || spawns.some((n) => /scientist|shopkeeper|npc/.test(n))) && "NPCs",
      (found.Loot || spawns.some((n) => lootNames.has(n) || /^(crate|loot_barrel|oil_barrel|codelockedhackablecrate|food)/.test(n))) && "Loot",
      found.Recycler && (found.Recycler > 1 ? `${found.Recycler} recyclers` : "Recycler"),
      ...[1, 2, 3].map((n) => found[`Workbench ${n}`] && `Workbench ${n}`),
      found.ResearchTable && "Research table",
      found.RepairBench && "Repair bench",
      (found.Shop || found.NPCVendingMachine || found.NPCShopKeeper || spawns.some((n) => /shopkeeper/.test(n))) && "Shop",
      spawns.some((n) => /dwelling/.test(n)) && "Dwellings",
    ].filter(Boolean);
    const [x, z] = record.size;
    return {
      id: record.id, name: sentence(record.name ?? record.path.split("/").at(-1).replace(".prefab", "").replaceAll("_", " ")),
      prefab: record.path.split("/").at(-1).replace(".prefab", ""), type: sentence(record.type ?? "Other"), tier: tier(record.tier),
      size: x && z ? `${Math.round(x)} x ${Math.round(z)} m` : null, contents,
      // Only monuments with a card reader or a fuse box have a puzzle.
      ...((found["Card 1"] || found["Card 2"] || found["Card 3"] || found["Fuse box"]) && { puzzle: {
        green: found["Card 1"] ?? 0, blue: found["Card 2"] ?? 0, red: found["Card 3"] ?? 0,
        fuses: found["Fuse box"] ?? 0, switches: found.Switch ?? 0, reset: found["Puzzle reset"] ?? null,
      } }),
    };
  };
  const groups = new Map(GROUPS.map(([, title]) => [title, []]));
  for (const record of records) {
    const title = GROUPS.find(([folder]) => folder.test(record.path))?.[1];
    if (title) groups.get(title).push(describe(record)); // the others are helper objects for map makers
  }
  return [...groups].filter(([, list]) => list.length)
    .map(([title, monuments]) => ({ title, monuments: monuments.sort((a, b) => a.name.localeCompare(b.name) || a.prefab.localeCompare(b.prefab)) }));
}

// ---------- comparing two builds ----------

const FIELDS = {
  items: { DisplayName: "Name", Description: "Description", Stack: "Stack size", Rarity: "Rarity", Category: "Category" },
  commands: { DefaultValue: "Default", Help: "Description" },
};
const consoleOf = (build) => [...build.convars.map((r) => ({ ...r, kind: "var" })), ...build.commands.map((r) => ({ ...r, kind: "cmd" }))];
const shown = (field, value) => (field === "Rarity" ? rarityName(value) : field === "Category" ? categoryName(value) : value ?? null);
/**
 * What a branch changes compared with the live game. A branch built before the live game is mostly
 * just out of date, so only the records the live game does not have are kept for it.
 */
function compare(live, other, ahead) {
  const slim = {
    items: (r) => ({ key: r.ShortName, name: r.DisplayName, description: r.Description, category: categoryName(r.Category) }),
    entities: (r) => ({ key: r.Name }),
    commands: (r) => ({ key: r.Name, type: r.kind, help: r.Help || null, value: r.DefaultValue ?? null }),
  };
  return Object.fromEntries(["items", "entities", "commands"].map((name) => {
    const index = (build) => new Map((name === "commands" ? consoleOf(build) : build[name]).map((r) => [keyOf(name, r), r]));
    const a = index(live), b = index(other), changed = [];
    if (ahead) for (const [key, record] of b) {
      const old = a.get(key);
      if (!old) continue;
      const fields = {};
      for (const [field, label] of Object.entries(FIELDS[name] ?? {})) {
        if ((old[field] ?? "") !== (record[field] ?? "")) fields[label] = [shown(field, old[field]), shown(field, record[field])];
      }
      const durability = name === "items" && [live, other].map((build) => build.stats[key]?.condition?.max ?? null);
      if (durability && durability[0] !== durability[1]) fields.Durability = durability;
      if (Object.keys(fields).length) changed.push({ key: slim[name](record).key, name: record.DisplayName, type: record.kind, fields });
    }
    return [name, {
      added: [...b].filter(([key]) => !a.has(key)).map(([, r]) => slim[name](r)),
      removed: ahead ? [...a].filter(([key]) => !b.has(key)).map(([, r]) => slim[name](r)) : [],
      changed,
    }];
  }));
}

// ---------- release history ----------

const HISTORY = ["items", "entities", "convars", "commands"];
const row = (name, record) => (name === "entities" ? [record.Name, record.Path] : keyOf(name, record));
/** Adds what this build brought to the history. The date is when Steam got the build. */
function extendTimeline(timeline, diffs, records, date) {
  const release = timeline.releases.find((r) => r.date === date) ?? { date, wipe: isWipeDay(date), items: [], entities: [], convars: [], commands: [] };
  const listed = new Set(timeline.releases.flatMap((r) => HISTORY.flatMap((name) => r[name].map((x) => `${name}:${x}`))));
  if (release.wipe && timeline.wipe !== date) Object.assign(timeline, { wipe: date, updated: { items: [], convars: [], commands: [] } });
  const fresh = new Set(timeline.releases.filter((r) => r.date >= timeline.wipe).flatMap((r) => HISTORY.flatMap((name) => r[name].map((x) => `${name}:${x}`))));
  let any = false;
  for (const name of HISTORY) {
    const added = new Set(diffs[name]?.added);
    for (const record of records[name]) {
      const entry = row(name, record);
      if (added.has(keyOf(name, record)) && !listed.has(`${name}:${entry}`)) { release[name].push(entry); any = true; }
    }
    if (timeline.updated[name]) timeline.updated[name] = [...new Set([...timeline.updated[name], ...(diffs[name]?.changed ?? []).map((c) => c.key)])].filter((key) => !fresh.has(`${name}:${key}`) && !added.has(key));
  }
  if (any && !timeline.releases.includes(release)) timeline.releases = [release, ...timeline.releases].sort((a, b) => b.date.localeCompare(a.date));
  return timeline;
}

// ---------- pictures ----------

async function pictureExists(source, shortName) {
  try {
    const response = await fetch(IMAGE_SOURCES[source].replace("{shortname}", encodeURIComponent(shortName)), { method: "HEAD", headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) });
    return response.ok;
  } catch {
    return null; // unknown: keep whatever we believed before
  }
}
/** The server files have no item pictures. Find out which host has one for new items and for those that had none. */
async function refreshImages(images, names, added) {
  const fallback = new Set(images.fallback.filter((name) => names.has(name))), missing = new Set(images.missing.filter((name) => names.has(name)));
  const queue = [...new Set([...added, ...fallback, ...missing])];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let name; (name = queue.pop()) !== undefined; ) {
      const first = await pictureExists("carbon", name);
      if (first === null) continue;
      const second = first ? null : await pictureExists("facepunch", name);
      if (!first && second === null) continue;
      fallback.delete(name); missing.delete(name);
      if (!first) (second ? fallback : missing).add(name);
    }
  }));
  const own = [...missing].filter((name) => existsSync(join(DATA, "..", "assets/pictures", `${name}.webp`)));
  return { sources: IMAGE_SOURCES, fallback: [...fallback].sort(), missing: [...missing].sort(), own: own.sort() };
}

// ---------- run ----------

const now = new Date().toISOString();
const live = snapshot("public");
const before = readJson(join(DATA, "metadata.json"), { datasets: {} });
const sameSource = before.source === SOURCE;
for (const name of DATASETS) {
  const count = live[name].length, previous = before.datasets?.[name]?.count ?? 0;
  if (!count || (count < previous * MAX_SHRINK && !process.env.FORCE_SYNC)) throw new Error(`${name}: ${count} records, down from ${previous}. Refusing to overwrite (set FORCE_SYNC=1 to accept).`);
}
if (Object.keys(live.loot).length < 50 || Object.keys(live.stats).length < 1000 || live.monuments.length < 40) throw new Error("Loot, stats or monuments look incomplete");
mkdirSync(CURRENT, { recursive: true });
mkdirSync(ATLAS, { recursive: true });

const oldItems = new Set(readJson(join(CURRENT, "items.json"), []).map((item) => item.ShortName));
const diffs = {}, datasets = {}, entries = [], changed = [];
for (const name of DATASETS) {
  const path = join(CURRENT, `${name}.json`), old = readJson(path, null), text = JSON.stringify(live[name]) + "\n";
  // After switching sources every record looks changed, which says nothing about the game.
  // A field this site did not read before says nothing about the game either, so it is not reported as a change.
  const seen = new Set((old ?? []).flatMap(Object.keys)), added = Object.keys(live[name][0]).filter((field) => old?.length && !seen.has(field));
  const byKey = added.length ? new Map(live[name].map((r) => [keyOf(name, r), r])) : null;
  const known = byKey ? old.map((r) => ({ ...r, ...Object.fromEntries(added.map((field) => [field, byKey.get(keyOf(name, r))?.[field]])) })) : old;
  const diff = known && diffDataset(name, known, live[name]);
  if (diff && sameSource) { diffs[name] = diff; entries.push(changelogEntry(name, now, diff)); }
  if (!old || diff || added.length) { changed.push(name); writeFileSync(path, text); }
  datasets[name] = {
    count: live[name].length, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), source: SOURCE,
    changed: changed.includes(name), changed_at: changed.includes(name) ? now : before.datasets?.[name]?.changed_at ?? now,
  };
}
if (entries.length) pretty(join(DATA, "changelog.json"), [...entries, ...readJson(join(DATA, "changelog.json"), [])].slice(0, CHANGELOG_LIMIT));

let history = readJson(join(DATA, "history.json"), []);
const compact = (name, value) => {
  const path = join(ATLAS, `${name}.json`);
  if (["vehicles", "cameras", "recipes", "power", "loot", "animals", "building", "gathering", "odds", "events", "vendors"].includes(name)) history = addHistory(history, now, name, changes(name, readJson(path, null), value));
  writeFileSync(path, JSON.stringify(value) + "\n");
};
compact("loot", Object.fromEntries(Object.entries(live.loot).map(([id, { name, path, container }]) => [id, {
  name, path, scrap: container.scrap, refresh: container.refresh, drops: lootChances(container).map(({ id: item, ...drop }) => ({ item, ...drop })),
}])));
compact("stats", live.stats);
if (live.arsenal) compact("arsenal", live.arsenal);
if (live.industry) compact("industry", live.industry);
// Kept as it was when a build's settings could not be read.
if (Object.keys(live.recyclers).length) compact("recyclers", live.recyclers);
if (live.techtree?.trees.length) compact("techtree", live.techtree);
if (live.raid?.structures.length) compact("raid", { ...live.raid, explosives: Object.fromEntries(RAID_TOOLS.filter((name) => live.raid.explosives[name]).map((name) => [name, live.raid.explosives[name]])) });
// Each of these stays as it was when a build's files could not be read.
for (const name of ["vehicles", "cameras", "recipes"]) if (live[name]?.length) compact(name, live[name]);
if (Object.keys(live.power?.used ?? {}).length) compact("power", live.power);
if (live.livestock?.specials?.length) compact("livestock", live.livestock);
if (live.animals?.length) compact("animals", live.animals);
const setting = (name) => Number(Object.values(live.convars).find((c) => c.Name === name)?.DefaultValue);
// An empty list means the machines could not be read, so the last good one stays.
const pricing = (name) => setting(`npcvendingmachine.${name}pricemultiplier`);
const enabled = Object.values(live.convars).find((c) => c.Name === "npcvendingmachine.dynamicpricingenabled")?.DefaultValue;
if (live.shops?.machines.length) compact("shops", shopList(live.shops.machines, { enabled: String(enabled).toLowerCase() === "true", start: pricing("starting"), min: pricing("minimum"), max: pricing("maximum") }));
if (live.building?.blocks?.length) compact("building", { ...live.building, upkeep: [0, 1, 2, 3].map((i) => ({ blocks: setting(`decay.bracket_${i}_blockcount`), fraction: setting(`decay.bracket_${i}_costfraction`) })) });
if (live.gathering?.nodes?.length) compact("gathering", live.gathering);
if (live.odds?.fish?.length) compact("odds", live.odds);
const TIMERS = ["cargoship.event_duration_minutes", "cargoship.dock_time", "cargoship.loot_round_spacing_minutes", "cargoship.egress_duration_minutes", "heli.lifetimeminutes",
  "bradley.respawndelayminutes", "hackablelockedcrate.requiredhackseconds", "hackablelockedcrate.decayseconds", "travellingvendor.alive_time_seconds"];
if (live.events?.vehicles?.length) compact("events", { ...live.events, timers: Object.fromEntries(TIMERS.map((name) => [name, setting(name)])) });
if (live.vendors?.length) compact("vendors", live.vendors);
pretty(join(DATA, "history.json"), history);
compact("monuments", { build: live.build, updated: live.updated, groups: monumentList(live.monuments, live.loot) });

const timeline = readJson(join(ATLAS, "timeline.json"), { start: live.updated.slice(0, 10), wipe: live.updated.slice(0, 10), updated: { items: [], convars: [], commands: [] }, releases: [] });
compact("timeline", sameSource && Object.keys(diffs).length ? extendTimeline(timeline, diffs, live, live.updated.slice(0, 10)) : timeline);

const branches = readdirSync(snapshots, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "public" && existsSync(join(snapshots, d.name, "build.json"))).map((d) => {
  const other = snapshot(d.name);
  // A test branch that lost half of something was read wrongly; showing that as removed content would be misleading.
  if (["items", "entities", "convars", "commands"].some((name) => other[name].length < live[name].length * MAX_SHRINK)) {
    console.warn(`${d.name} looks incomplete and is left out.`);
    return null;
  }
  return { id: other.id, build: other.build, updated: other.updated, changes: compare(live, other, other.updated > live.updated) };
}).filter(Boolean);
// Builds in a format that cannot be read yet, such as the ones on Rust's new engine.
const unreadable = Object.entries(readJson(join(snapshots, "..", "failed.json"), {})).filter(([, f]) => f.unsupported).map(([id]) => id).sort();
// Which engine each branch that has been read runs on.
const engines = Object.fromEntries(readdirSync(snapshots, { withFileTypes: true }).filter((d) => d.isDirectory())
  .map((d) => [d.name, readJson(join(snapshots, d.name, "build.json"), {}).engine]).filter(([, engine]) => engine).sort());
compact("branches", { public: live.build, updated: live.updated, engines, unreadable, branches: branches.sort((a, b) => b.updated.localeCompare(a.updated)) });

// Unreleased items count too: their pictures sometimes appear before the update does.
const known = readJson(join(DATA, "images.json"), { fallback: [], missing: [] });
const upcoming = branches.flatMap((b) => b.changes.items.added.map((item) => item.key));
const names = new Set([...live.items.map((item) => item.ShortName), ...upcoming]);
pretty(join(DATA, "images.json"), await refreshImages(known, names, [...names].filter((name) => !oldItems.has(name))));

pretty(join(DATA, "metadata.json"), {
  schema: 3, updated_at: changed.length ? now : before.updated_at, source: SOURCE, rust_build: live.build, datasets, changed_datasets: changed,
});
console.log(`Rust build ${live.build}: ${changed.length ? `updated ${changed.join(", ")}` : "no changes"}. Compared with ${branches.map((b) => b.id).join(", ") || "no other branch"}.`);
