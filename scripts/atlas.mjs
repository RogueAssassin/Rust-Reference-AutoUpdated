#!/usr/bin/env node
// Adds what Carbon's feed leaves out, from Rustlas's documented public API
// (https://rustlas.com/api/docs): loot tables, item stats, first-seen dates, missing
// records and what the unreleased branches change. Writes data/atlas/*.json.
//
// Runs after sync.mjs. Rustlas being down must never block the Carbon sync, so the workflow
// lets this step fail; nothing is written until everything it needs has been downloaded.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATASETS, ITEM_CATEGORIES, RARITIES, isWipeDay, lootChances } from "../assets/shared.mjs";

const API = "https://rustlas.com/api/v0/branches";
const USER_AGENT = "Rust-Reference-AutoUpdated/2.0 (+https://github.com/RogueAssassin/Rust-Reference-AutoUpdated)";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data/atlas");
const CONCURRENCY = 6;
// Bump when the shape of the generated files changes, so the next run rebuilds them.
const SCHEMA = 1;

const readJson = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback);
const read = (name, fallback) => readJson(join(OUT, `${name}.json`), fallback);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(path) {
  for (let attempt = 1; ; attempt++) {
    let wait = attempt * 3000;
    try {
      const response = await fetch(API + path, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(60_000) });
      if (response.ok) return await response.json();
      if (response.status === 404) return null;
      if (response.status === 429) wait = Math.min(60, Number(response.headers.get("retry-after")) || 15) * 1000;
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt >= 4) throw new Error(`${path || "/"}: ${error.message}`);
      await pause(wait);
    }
  }
}
async function pool(list, work) {
  const queue = [...list.entries()], out = [];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let next; (next = queue.shift()); ) out[next[0]] = await work(next[1]);
  }));
  return out;
}
async function lists(branch) {
  const [items, entities, commands] = await Promise.all(["items", "entities", "commands"].map(async (name) => {
    const list = (await get(`/${branch}/${name}`))?.items;
    if (!Array.isArray(list) || !list.length) throw new Error(`${branch}/${name}: expected a non-empty list`);
    return list;
  }));
  return { items, entities, commands };
}

const day = (iso) => iso.slice(0, 10);
const round = (n) => Math.round(n * 1000) / 1000;
const reverse = (map) => Object.fromEntries(Object.entries(map).map(([n, name]) => [name.replace(/ /g, ""), Number(n)]));
const CATEGORY = reverse(ITEM_CATEGORIES), RARITY = reverse(RARITIES);
const value = (raw) => (raw === "True" ? true : raw === "False" ? false : raw === "" ? null : raw);

// ---------- one record at a time ----------

const mod = (detail, name) => detail.item_mods_json_blob?.find((m) => m.ModName === name)?.JsonBlob;
/** The parts of an item's detail record the site shows. Empty and default values are left out. */
function itemStats(detail) {
  const wear = mod(detail, "ItemModWearable")?.protectionProperties?.Amounts;
  const eat = (mod(detail, "ItemModConsumable") ?? mod(detail, "ItemModConsume")?.primaryConsumable)?.effects;
  const stats = {
    updated: detail.sys_updated_at,
    condition: detail.condition_enabled ? {
      max: detail.condition_max,
      repairable: detail.condition_repairable,
      found: [round(detail.condition_found_condition_fraction_min), round(detail.condition_found_condition_fraction_max)],
    } : undefined,
    protection: wear?.some(Boolean) ? wear.map(round) : undefined,
    effects: eat?.length ? eat.map((e) => ({ type: e.Type, amount: round(e.Amount), time: e.Time || undefined })) : undefined,
    slots: mod(detail, "ItemModBackpack") ? mod(detail, "ItemModContainer")?.capacity || undefined : undefined,
    era: detail.era && detail.era !== "None" ? detail.era : undefined,
    distribution: detail.loot_distribution_type && detail.loot_distribution_type !== "None" ? detail.loot_distribution_type : undefined,
    worldModel: detail.world_model_path || undefined,
    quickDespawn: detail.quick_despawn || undefined,
  };
  return JSON.parse(JSON.stringify(stats));
}

/** An item Carbon does not list yet, in the shape of Carbon's own records. */
function carbonItem(detail, byId) {
  const base = byId.get(detail.redirect_of_item_id);
  const path = (name) => { const p = mod(detail, name)?.entityPrefab; return p ? { ResourcePath: p } : null; };
  return {
    Id: detail.item_id, DisplayName: detail.display_name, ShortName: detail.short_name, Description: detail.display_description,
    Stack: detail.stackable, Hidden: detail.is_hidden, Flags: 0,
    Category: CATEGORY[detail.category] ?? 10, Rarity: RARITY[detail.rarity] ?? 0,
    RedirectOf: base ? { Id: base.item_id, ShortName: base.short_name, DisplayName: base.display_name } : null,
    SteamDlcItem: null, SteamStoreItem: null,
    ItemMods: (detail.item_mods_json_blob ?? []).map((m) => m.ModName),
    ItemMod_Deployable: path("ItemModDeployable"), ItemMod_Entity: path("ItemModEntity"),
    Source: "rustlas",
  };
}
function carbonBlueprint(detail, item, byId) {
  const bp = detail.blueprint?.details;
  if (!bp) return null;
  const ref = (id) => { const i = byId.get(id); return { Id: id, ShortName: i?.short_name ?? String(id), DisplayName: i?.display_name ?? String(id) }; };
  return {
    Item: item, CraftAmount: bp.amount_to_create, Time: bp.craft_time,
    WorkbenchLevelRequired: bp.workbench_level_required, ScrapRequired: bp.scrap_required, ScrapFromRecycle: bp.scrap_from_recycle,
    UserCraftable: bp.is_user_craftable, Rarity: RARITY[bp.rarity] ?? 0, NeedsSteamDLC: bp.needs_steam_dlc, NeedsSteamItem: bp.needs_steam_item,
    RequireUnlockedItem: bp.required_unlocked_item_id ? ref(bp.required_unlocked_item_id) : null,
    Ingredients: bp.ingredients_json_blob.map((g) => ({ Item: ref(g.ItemId), Amount: g.Amount })),
    Source: "rustlas",
  };
}
const carbonConsole = (r) => (r.type === "cmd"
  ? { Name: r.name, Help: r.description || "", ServerUser: r.is_server && !r.is_admin, Client: r.is_client, Server: r.is_server, Source: "rustlas" }
  : {
    Name: r.name, Help: r.description || null, Type: /^(True|False)$/.test(r.default_value ?? "") ? "bool" : null,
    Saved: r.is_saved, ServerAdmin: r.is_server && r.is_admin, ServerUser: r.is_server && !r.is_admin,
    Clientside: r.is_client, Serverside: r.is_server, DefaultValue: value(r.default_value),
    Replicated: r.is_replicated, RconOnly: r.is_rcon_only, Source: "rustlas",
  });

function lootTable(entity, detail, byId) {
  const loot = detail.lootContainer;
  return {
    name: entity.prefab_short_name, path: detail.prefabPath, updated: entity.sys_updated_at,
    scrap: loot.scrap_amount || 0,
    refresh: loot.max_seconds_between_refresh > 0 ? [loot.min_seconds_between_refresh, loot.max_seconds_between_refresh] : null,
    drops: lootChances(loot).map(({ id, ...drop }) => ({ item: byId.get(id)?.short_name ?? String(id), ...drop })),
  };
}

// ---------- comparing branches ----------

const FIELDS = {
  items: { display_name: "Name", display_description: "Description", stackable: "Stack size", rarity: "Rarity", category: "Category", condition_max: "Durability" },
  commands: { default_value: "Default", description: "Description" },
};
// Branches print the same float with different precision ("0.4444444" and "0.44444445").
const same = (a, b) => (a ?? "") === (b ?? "") || (Boolean(a) && Boolean(b) && Math.abs(a - b) < 1e-5);
/**
 * What a branch changes compared with the public game. A branch built before the live game is
 * mostly just out of date, so only the records the live game does not have are kept for it.
 */
function compare(live, other, ahead) {
  const out = {};
  for (const [name, key] of [["items", "short_name"], ["entities", "prefab_id"], ["commands", "name"]]) {
    const a = new Map(live[name].map((r) => [r[key], r])), b = new Map(other[name].map((r) => [r[key], r]));
    const slim = (r) => (name === "items"
      ? { key: r.short_name, name: r.display_name, description: r.display_description, category: r.category, image: r.hasImage ? r.iconUrl : null }
      : name === "entities" ? { key: r.prefab_short_name } : { key: r.name, type: r.type, help: r.description || null, value: r.default_value });
    const changed = [];
    for (const [k, r] of b) {
      const old = a.get(k);
      if (!old) continue;
      const fields = {};
      for (const [f, label] of Object.entries(FIELDS[name] ?? {})) {
        if (!same(old[f], r[f])) fields[label] = [old[f] ?? null, r[f] ?? null];
      }
      if (Object.keys(fields).length) changed.push({ key: slim(r).key, name: r.display_name, type: r.type, fields });
    }
    if (!ahead) changed.length = 0;
    out[name] = {
      added: [...b].filter(([k]) => !a.has(k)).map(([, r]) => slim(r)),
      removed: ahead ? [...a].filter(([k]) => !b.has(k)).map(([, r]) => slim(r)) : [],
      changed,
    };
  }
  return out;
}

// ---------- run ----------

const carbon = Object.fromEntries(DATASETS.map((name) => [name, readJson(join(ROOT, `data/current/${name}.json`), [])]));
const branches = (await get(""))?.items ?? [];
const live = branches.find((b) => b.branch_id === "public");
if (!live) throw new Error("No public branch in the API response");

const before = read("branches", {});
const carbonStamp = readJson(join(ROOT, "data/metadata.json"), {}).updated_at;
const rebuild = before.schema !== SCHEMA || Boolean(process.env.FORCE_SYNC);
const liveChanged = rebuild || before.public !== live.build_id || before.carbon !== carbonStamp;
const others = branches.filter((b) => !["public", "last-month"].includes(b.branch_id)); // last-month is the previous public build
const stale = others.filter((b) => liveChanged || before.branches?.find((x) => x.id === b.branch_id)?.build !== b.build_id);
if (!liveChanged && !stale.length && before.branches.length === others.length) {
  console.log("No new builds.");
  process.exit(0);
}

const files = {};
const lite = await lists("public");
const byId = new Map(lite.items.map((r) => [r.item_id, r]));

if (liveChanged) {
  // Item stats: only fetch records that changed since the last run.
  const knownStats = rebuild ? {} : read("stats", {});
  const have = new Set(carbon.items.map((r) => r.ShortName));
  const missing = lite.items.filter((r) => !have.has(r.short_name));
  const details = new Map();
  await pool(lite.items.filter((r) => knownStats[r.short_name]?.updated !== r.sys_updated_at || missing.includes(r)), async (r) => {
    const detail = await get(`/public/items/${r.item_id}`);
    if (detail) details.set(r.short_name, detail);
  });
  files.stats = {};
  for (const r of lite.items) {
    const stats = details.has(r.short_name) ? itemStats(details.get(r.short_name)) : knownStats[r.short_name];
    if (stats) files.stats[r.short_name] = stats;
  }

  // Loot tables.
  const knownLoot = rebuild ? {} : read("loot", {});
  files.loot = {};
  const tables = await pool(lite.entities.filter((r) => r.hasLootContainer), async (r) => {
    if (knownLoot[r.prefab_id]?.updated === r.sys_updated_at) return [r.prefab_id, knownLoot[r.prefab_id]];
    const detail = await get(`/public/entities/${r.prefab_id}`);
    return detail?.lootContainer ? [r.prefab_id, lootTable(r, detail, byId)] : null;
  });
  for (const row of tables) if (row) files.loot[row[0]] = row[1];

  // Records Carbon does not have.
  const entityIds = new Set(carbon.entities.map((r) => String(r.ID)));
  const names = new Set([...carbon.convars, ...carbon.commands].map((r) => r.Name.toLowerCase()));
  const extraItems = missing.map((r) => details.get(r.short_name)).filter(Boolean).map((d) => ({ detail: d, item: carbonItem(d, byId) }));
  const extraEntities = await pool(lite.entities.filter((r) => !entityIds.has(r.prefab_id)), async (r) => {
    const detail = await get(`/public/entities/${r.prefab_id}`);
    return detail?.prefabPath ? { Type: null, Path: detail.prefabPath, Name: r.prefab_short_name, Components: [r.class_inheritance.split("|")[0]], ID: Number(r.prefab_id), Source: "rustlas" } : null;
  });
  const extraConsole = lite.commands.filter((r) => !names.has(r.name.toLowerCase()));
  const noPicture = new Set([...readJson(join(ROOT, "data/images.json"), { missing: [] }).missing, ...missing.map((r) => r.short_name)]);
  files.extra = {
    items: extraItems.map((x) => x.item),
    blueprints: extraItems.map((x) => carbonBlueprint(x.detail, x.item, byId)).filter(Boolean),
    entities: extraEntities.filter(Boolean),
    prefabs: extraEntities.filter(Boolean),
    convars: extraConsole.filter((r) => r.type !== "cmd").map(carbonConsole),
    commands: extraConsole.filter((r) => r.type === "cmd").map(carbonConsole),
    images: lite.items.filter((r) => r.hasImage && noPicture.has(r.short_name)).map((r) => r.short_name),
  };

  // When each record first appeared. The first date is when Rustlas started, not a real release.
  const releases = new Map();
  const at = (date) => releases.get(date) ?? releases.set(date, { date, wipe: isWipeDay(date), items: [], entities: [], convars: [], commands: [] }).get(date);
  for (const r of lite.items) at(day(r.sys_created_at)).items.push(r.short_name);
  const pathOf = new Map([...carbon.entities, ...files.extra.entities].map((r) => [String(r.ID), r.Path]));
  for (const r of lite.entities) at(day(r.sys_created_at)).entities.push([r.prefab_short_name, pathOf.get(r.prefab_id) ?? null]);
  for (const r of lite.commands) at(day(r.sys_created_at))[r.type === "cmd" ? "commands" : "convars"].push(r.name);
  const ordered = [...releases.values()].sort((a, b) => b.date.localeCompare(a.date));
  const start = ordered.pop().date;
  const wipe = ordered.find((r) => r.wipe)?.date ?? start;
  files.timeline = {
    start, wipe,
    updated: {
      items: lite.items.filter((r) => day(r.sys_updated_at) >= wipe && day(r.sys_created_at) < wipe).map((r) => r.short_name),
      convars: lite.commands.filter((r) => r.type !== "cmd" && day(r.sys_updated_at) >= wipe && day(r.sys_created_at) < wipe).map((r) => r.name),
      commands: lite.commands.filter((r) => r.type === "cmd" && day(r.sys_updated_at) >= wipe && day(r.sys_created_at) < wipe).map((r) => r.name),
    },
    releases: ordered,
  };
}

const compared = Object.fromEntries((before.branches ?? []).map((b) => [b.id, b]));
for (const b of stale) {
  compared[b.branch_id] = {
    id: b.branch_id, build: b.build_id, updated: b.time_updated, description: b.description || null, protocol: b.build_info?.protocol ?? null,
    changes: compare(lite, await lists(b.branch_id), b.time_updated > live.time_updated),
  };
}
files.branches = {
  schema: SCHEMA, public: live.build_id, carbon: carbonStamp, updated: live.time_updated, protocol: live.build_info?.protocol ?? null,
  branches: others.map((b) => compared[b.branch_id]).sort((a, b) => b.updated.localeCompare(a.updated)),
};

mkdirSync(OUT, { recursive: true });
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, `${name}.json`), JSON.stringify(content) + "\n");
console.log(`Public build ${live.build_id}${liveChanged ? " refreshed" : ""}; compared ${stale.map((b) => b.branch_id).join(", ") || "nothing"}.`);
