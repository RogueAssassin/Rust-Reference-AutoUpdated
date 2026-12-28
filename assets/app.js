import { DATASETS, categoryName, rarityName, imageUrl, keyOf as sharedKey, nextWipe, usedInIndex, rawCost, recycleOutput, raidHits, RAID_TOOLS, itemSlug, compatibleAmmo, weaponStats, upkeepShare, upkeepBrackets, smelt, canCook } from "./shared.mjs";

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (value) => Number(value).toLocaleString();
const link = (tab, key) => `#${tab}/${encodeURIComponent(key)}`;
const REPO = "https://github.com/RogueAssassin/Rust-Reference-AutoUpdated";

// ---------- data ----------

const cache = {};
function fetchJson(path, fallback) {
  return (cache[path] ??= fetch(path, { cache: "no-cache" }).then((response) => {
    if (response.ok) return response.json();
    if (fallback !== undefined) return fallback;
    throw new Error(`${path}: HTTP ${response.status}`);
  }).catch((error) => {
    delete cache[path]; // forget the failure so Retry fetches again
    throw error;
  }));
}
// data/atlas adds to the main datasets: if a file is missing or fails, the site carries on without it.
const atlas = (name, fallback) => fetchJson(`data/atlas/${name}.json`, fallback).catch(() => fallback);
const NO_TIMELINE = { start: null, wipe: null, updated: {}, releases: [] };
const sets = {};
const LOADERS = {
  loot: async () => Object.entries(await fetchJson("data/atlas/loot.json")).map(([id, table]) => ({ id, ...table })),
  monuments: async () => (await fetchJson("data/atlas/monuments.json")).groups.flatMap((g) => g.monuments.map((m) => ({ ...m, group: g.title }))),
};
const load = (dataset) => (sets[dataset] ??= (LOADERS[dataset]?.()
  ?? fetchJson(`data/current/${dataset}.json`)).catch((error) => { delete sets[dataset]; throw error; }));
const keyOf = (dataset, record) => (LOADERS[dataset] ? record.id : sharedKey(dataset, record));

let images = { fallback: [], missing: [] };
const lookup = { items: new Map(), blueprints: new Map(), usedIn: new Map(), skins: new Map(), itemByPrefab: new Map(), recyclers: {}, raid: {}, arsenal: {}, shops: [] };
let timeline = NO_TIMELINE;
const firstSeen = { items: new Map(), entities: new Map(), convars: new Map(), commands: new Map() }; // key -> date
const recent = {}; // dataset -> { fresh: Set, updated: Set } since the last forced wipe

/** Items and blueprints power the pictures and cross-links on every tab, so load them once. */
let coreFailed = false;
const loadCore = async () => {
  const [items, blueprints, imageMap, seen] = await Promise.all([load("items"), load("blueprints"), fetchJson("data/images.json", images), atlas("timeline", NO_TIMELINE)]);
  images = imageMap;
  timeline = seen;
  for (const [name, dates] of Object.entries(firstSeen)) {
    const fresh = new Set();
    for (const release of timeline.releases) {
      for (const row of release[name]) {
        const key = Array.isArray(row) ? row[1] : row;
        dates.set(key, release.date);
        if (release.date >= timeline.wipe) fresh.add(key);
      }
    }
    recent[name] = { fresh, updated: new Set(timeline.updated[name] ?? []) };
  }
  for (const item of items) {
    lookup.items.set(item.ShortName, item);
    const base = item.RedirectOf?.ShortName;
    if (base) lookup.skins.set(base, [...(lookup.skins.get(base) ?? []), item.ShortName]);
    for (const mod of [item.ItemMod_Deployable, item.ItemMod_Entity, item.ItemMod_EntityReference]) {
      if (mod?.ResourcePath && !lookup.itemByPrefab.has(mod.ResourcePath)) lookup.itemByPrefab.set(mod.ResourcePath, item);
    }
  }
  for (const bp of blueprints) lookup.blueprints.set(bp.Item.ShortName, bp);
  lookup.usedIn = usedInIndex(blueprints);
};
let core = loadCore().catch((error) => { coreFailed = true; throw error; });
function retryCore() {
  if (!coreFailed) return;
  coreFailed = false;
  core = loadCore().catch((error) => { coreFailed = true; throw error; });
}
const loadError = (error) => `<div class="message" role="alert"><h2>Couldn't load this data</h2><p>Check your connection, then try again. <small>${esc(error.message)}</small></p><button type="button" class="action" data-retry>Retry</button></div>`;

// ---------- dataset definitions ----------

const select = (id, label, options) => ({ id, label, options });
const isNew = (dataset, record) => Boolean(recent[dataset]?.fresh.has(keyOf(dataset, record)));
const isUpdated = (dataset, record) => Boolean(recent[dataset]?.updated.has(keyOf(dataset, record)));
const freshOptions = (dataset) => [
  ["new", "New since the wipe", (r) => isNew(dataset, r)],
  ["updated", "Updated since the wipe", (r) => isUpdated(dataset, r)],
];
const categoryOptions = (pick) => [
  ["", "Any category", () => true],
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 16, 17]
    .map((n) => [String(n), categoryName(n), (r) => pick(r).Category === n])
    .sort((a, b) => a[1].localeCompare(b[1])),
];
// Folder part of a prefab path, without the leading "assets/" and the file name (which is the title).
// A last folder named after the file ("…/1module_cockpit/1module_cockpit.item.prefab") is dropped too,
// so the second line doesn't just repeat the title.
function folderOf(path) {
  const parts = String(path ?? "").replace(/^assets\//, "").split("/");
  const stem = (parts.pop() ?? "").split(".")[0];
  if (parts.length > 1 && parts.at(-1) === stem) parts.pop();
  return parts.join("/") || path;
}
const prefabView = (label, help, more = []) => ({
  label, help,
  title: (r) => r.Name,
  sub: (r) => folderOf(r.Path),
  tooltip: (r) => r.Path,
  hay: (r) => [r.Name, r.Path, r.ID, ...(r.Components ?? [])],
  icon: (r) => lookup.itemByPrefab.get(r.Path)?.ShortName,
  filters: [select("link", "Link", [
    ["", "All records", () => true],
    ["item", "Linked to an item", (r) => lookup.itemByPrefab.has(r.Path)],
    ["components", "Has components", (r) => r.Components?.length > 0],
    ...more,
  ])],
});

// What players type -> the item they mean. Compared without spaces, dots and hyphens.
const NICKNAMES = {
  ak: "rifle.ak", ak47: "rifle.ak", lr: "rifle.lr300", sar: "rifle.semiauto", semi: "rifle.semiauto", bolty: "rifle.bolt", bolt: "rifle.bolt",
  m2: "lmg.m249", tommy: "smg.thompson", thompson: "smg.thompson", custom: "smg.2", mp5: "smg.mp5", p2: "pistol.semiauto", sap: "pistol.semiauto", revo: "pistol.revolver", python: "pistol.python",
  db: "shotgun.double", spas: "shotgun.spas12", pump: "shotgun.pump", eoka: "pistol.eoka", rpg: "rocket.launcher", mlrs: "mlrs",
  c4: "explosive.timed", satchel: "explosive.satchel", beancan: "grenade.beancan", f1: "grenade.f1", rocket: "ammo.rocket.basic", hv: "ammo.rocket.hv", incen: "ammo.rocket.fire", explo: "ammo.rifle.explosive", gp: "gunpowder",
  hqm: "metal.refined", frags: "metal.fragments", metalfrags: "metal.fragments", lgf: "lowgradefuel", lowgrade: "lowgradefuel", tech: "techparts", techtrash: "techparts",
  tc: "cupboard.tool", toolcupboard: "cupboard.tool", wb1: "workbench1", wb2: "workbench2", wb3: "workbench3", t1: "workbench1", t2: "workbench2", t3: "workbench3",
  sam: "samsite", turret: "autoturret", meds: "syringe.medical", syringe: "syringe.medical", medkit: "largemedkit", hazzy: "hazmatsuit", hazmat: "hazmatsuit", nvg: "nightvisiongoggles", jackhammer: "jackhammer",
  mask: "metal.facemask", facemask: "metal.facemask", chestplate: "metal.plate.torso", garagedoor: "wall.frame.garagedoor", garage: "wall.frame.garagedoor", sheetdoor: "door.hinged.metal", armoreddoor: "door.hinged.toptier",
};
const nicknamesOf = {};
for (const [name, item] of Object.entries(NICKNAMES)) (nicknamesOf[item] ??= []).push(name);
/** What players call the containers. The prefab name stays visible below it. */
const LOOT_NAMES = [
  [/codelockedhackablecrate_oilrig/, "Locked Crate (Oil Rig)"], [/codelockedhackablecrate_ghostship/, "Locked Crate (Ghost Ship)"], [/hackablecrate/, "Locked Crate"],
  [/^heli_crate/, "Patrol Helicopter Crate"], [/^bradley_crate/, "Bradley Crate"], [/^supply_drop/, "Supply Drop"], [/crate_elite/, "Elite Crate"],
  [/crate_normal_2_food/, "Food Crate"], [/crate_normal_2_medical|^crate_medical/, "Medical Crate"], [/crate_normal_2/, "Normal Crate"], [/crate_normal/, "Military Crate"],
  [/^crate_food|food_cache/, "Food Crate"], [/foodbox/, "Ration Box"], [/^crate_ammunition/, "Ammunition Crate"], [/^crate_fuel/, "Fuel Crate"], [/crate_tools/, "Tool Box"], [/crate_basic/, "Basic Crate"],
  [/crate_underwater_basic/, "Sunken Crate"], [/crate_underwater_advanced/, "Sunken Chest"], [/^crate_mine/, "Mine Crate"], [/^minecart/, "Minecart"], [/tech_parts/, "Tech Parts Crate"], [/vehicle_parts/, "Vehicle Parts Crate"],
  [/^oil_barrel/, "Oil Barrel"], [/^diesel_barrel/, "Diesel Barrel"], [/barrel/, "Loot Barrel"], [/^roadsign/, "Road Sign"], [/trash/, "Trash Pile"], [/^satellite_crate/, "Satellite Crate"], [/^stocking_large/, "Large Stocking"], [/^stocking_small/, "Small Stocking"],
  [/^crate_shore/, "Shore Crate"], [/^crate_cannons/, "Cannon Crate"], [/^apple\.tree/, "Apple Tree"], [/^coconut\.tree/, "Coconut Tree"], [/^beehive/, "Wild Beehive"], [/^presentdrop/, "Santa's Present Drop"], [/^giftbox/, "Gift Box"],
  [/^xmastunnellootbox/, "Christmas Tunnel Loot Box"], [/^missionlootbox/, "Mission Loot Box"], [/^missionstash/, "Mission Stash"], [/^dynamicmissionstash/, "Mission Stash (Dynamic)"], [/^tacklebox/, "Tackle Box"], [/^logstash/, "Log Stash"], [/^deepseatreasure/, "Deep Sea Treasure Box"],
];
const lootName = (r) => LOOT_NAMES.find(([pattern]) => pattern.test(r.name))?.[1] ?? r.name;
/** Containers for map makers, deathmatch, the tutorial or tests, and empty ones: nothing to find there on an ordinary server. */
const special = (r) => !r.drops.length || /\/modding\/|\/dmloot\/|tutorial|test\.prefab/.test(r.path);
const compact = (value) => value.replace(/[-._' ]/g, "");

const VIEWS = {
  items: {
    label: "Items", help: "Item definitions with pictures, IDs and crafting data.", picture: true,
    title: (r) => r.DisplayName || r.ShortName,
    sub: (r) => r.ShortName,
    hay: (r) => [r.DisplayName, r.ShortName, r.Id, r.Description, categoryName(r.Category), ...(nicknamesOf[r.ShortName] ?? [])],
    icon: (r) => r.ShortName,
    filters: [
      select("show", "Show", [
        ["", "All items", () => true],
        ...freshOptions("items"),
        ["visible", "Visible", (r) => !r.Hidden],
        ["hidden", "Hidden", (r) => r.Hidden],
        ["craftable", "Craftable", (r) => lookup.blueprints.has(r.ShortName)],
        ["deployable", "Deployable", (r) => r.ItemMod_Deployable],
        ["skins", "Skins", (r) => r.RedirectOf],
        ["dlc", "Steam DLC / store", (r) => r.SteamDlcItem || r.SteamStoreItem],
      ]),
      select("category", "Category", categoryOptions((r) => r)),
    ],
  },
  blueprints: {
    label: "Blueprints", help: "Crafting recipes, workbench levels and research costs.", picture: true,
    title: (r) => r.Item.DisplayName || r.Item.ShortName,
    sub: (r) => r.Item.ShortName,
    hay: (r) => [r.Item.DisplayName, r.Item.ShortName, r.Item.Id, ...r.Ingredients.map((g) => g.Item.DisplayName), ...(nicknamesOf[r.Item.ShortName] ?? [])],
    icon: (r) => r.Item.ShortName,
    filters: [
      select("workbench", "Workbench", [
        ["", "Any workbench", () => true],
        ...[0, 1, 2, 3].map((n) => [String(n), n ? `Workbench level ${n}` : "No workbench", (r) => r.WorkbenchLevelRequired === n]),
      ]),
      select("category", "Category", categoryOptions((r) => r.Item)),
    ],
  },
  loot: {
    label: "Loot", help: "What every crate, barrel and stash can drop, and how likely each item is.", noun: "loot containers",
    title: lootName,
    sub: (r) => r.name,
    hitSub: (r) => `${r.name} · ${folderOf(r.path)}`, // several containers share a name
    hay: (r) => [lootName(r), r.name, r.path, r.id],
    // Every word has to fit the container and one of its drops, not words from different drops.
    parts: (r) => r.drops.map((d) => [d.item, lookup.items.get(d.item)?.DisplayName, ...(nicknamesOf[d.item] ?? [])]),
    filters: [select("show", "Show", [
      ["", "Regular containers", (r) => !special(r)],
      ["all", "All containers", () => true],
      ["special", "Modding, tutorial, test and empty", special],
      ["crate", "Crates", (r) => !special(r) && /crate/.test(r.name)],
      ["barrel", "Barrels", (r) => !special(r) && /barrel/.test(r.name)],
      ["food", "Food", (r) => !special(r) && /food|tree|beehive/.test(r.name)],
      ["sign", "Road signs", (r) => /roadsign/.test(r.name)],
      ["scrap", "Gives scrap", (r) => r.scrap > 0],
    ])],
  },
  monuments: {
    label: "Monuments", help: "Tier, size, keycards and services at every monument.",
    title: (r) => r.name,
    sub: (r) => r.prefab,
    hay: (r) => [r.name, r.prefab, r.id, r.type, r.group, ...r.contents],
    ordered: true, // already grouped with the main monuments first
    filters: [
      select("group", "Group", [["", "All monuments", () => true], ...["Main monuments", "Harbors", "Fishing villages", "Offshore", "Underwater labs", "Roadside", "Lighthouses", "Desert military bases", "Arctic bases", "Jungle ruins", "Swamps", "Water wells", "Caves", "Train tunnels", "Substations", "Lakes", "Oases", "Canyons", "Mountains"].map((g) => [g.toLowerCase().replace(/ /g, "-"), g, (r) => r.group === g])]),
      select("has", "Has", [["", "Any contents", () => true], ...[["safe", "Safe zone"], ["green", "Green card"], ["blue", "Blue card"], ["red", "Red card"], ["recycler", "Recycler"], ["research", "Research table"], ["repair", "Repair bench"], ["workbench", "Workbench"], ["shop", "Shop"], ["npc", "NPCs"]].map(([id, label]) => [id, label, (r) => r.contents.some((c) => c.includes(label) || (id === "recycler" && /recyclers/.test(c)))])]),
    ],
  },
  entities: prefabView("Entities", "Spawnable entity prefabs and their components.", [["new", "New since the wipe", (r) => isNew("entities", r)]]),
  prefabs: prefabView("Prefabs", "Every prefab path and ID known to the server."),
  convars: {
    label: "ConVars", help: "Server variables with types, defaults and permissions.",
    title: (r) => r.Name,
    sub: (r) => `${r.Type ? `${r.Type}, ` : ""}default ${r.DefaultValue ?? "none"}`,
    hay: (r) => [r.Name, r.Help, r.Type],
    filters: [
      select("scope", "Scope", [
        ["", "All convars", () => true],
        ...freshOptions("convars"),
        ["admin", "Server admin", (r) => r.ServerAdmin],
        ["user", "Server user", (r) => r.ServerUser],
        ["saved", "Saved", (r) => r.Saved],
        ["server", "Server side", (r) => r.Serverside],
        ["client", "Client side", (r) => r.Clientside],
        ["replicated", "Shared with players", (r) => r.Replicated],
        ["rcon", "RCON only", (r) => r.RconOnly],
        ["help", "Has help text", (r) => r.Help],
      ]),
      select("type", "Type", [
        ["", "Any type", () => true],
        ...["bool", "int", "float", "string"].map((t) => [t, t, (r) => r.Type === t]),
      ]),
    ],
  },
  commands: {
    label: "Commands", help: "Console commands and where they can run.",
    title: (r) => r.Name,
    sub: (r) => r.Help || "No help text",
    hay: (r) => [r.Name, r.Help],
    filters: [select("scope", "Scope", [
      ["", "All commands", () => true],
      ...freshOptions("commands"),
      ["server", "Server", (r) => r.Server],
      ["client", "Client", (r) => r.Client],
      ["user", "Server user", (r) => r.ServerUser],
      ["help", "Has help text", (r) => r.Help],
    ])],
  },
};
const PAGES = { raids: "Raiding", weapons: "Weapons", shops: "Shops", calculators: "Calculators", changes: "Updates", upcoming: "Coming next", versions: "Versions", synclog: "Sync log", api: "API" };
const UPDATE_PAGES = ["changes", "upcoming", "versions", "synclog"];
const SORTS = [["auto", "Best match"], ["name", "Name A–Z"], ["name-desc", "Name Z–A"]];

// ---------- state & search ----------

const BATCH = 48; // records added per "page" of the endless list
const AUTO_BATCHES = 4; // load this many while scrolling, then ask, so the footer stays reachable
const SITE = "Rogue Rust Reference";
const fresh = () => ({ q: "", filters: {}, sort: "auto" });
const state = { tab: "home", key: null, ...fresh() };
let listing = { tab: null, found: [], shown: 0 }; // filtered list and how much of it is on the page
const listMemory = new Map(); // list hash -> { shown, y, key }: where to put a list back on return
const lastList = {}; // dataset -> hash of its most recent list, including search and filters
const search = new WeakMap(); // record -> { title, sub, texts, titleLower, titleCompact }

function describe(dataset, records) {
  const view = VIEWS[dataset];
  for (const record of records) {
    if (search.has(record)) continue;
    const title = String(view.title(record) ?? "");
    const sub = String(view.sub(record) ?? "");
    const hay = view.hay(record).filter((v) => v != null).join("\n").toLowerCase();
    const parts = (view.parts?.(record) ?? []).map((part) => `${hay}\n${part.filter(Boolean).join("\n").toLowerCase()}`);
    search.set(record, { title, sub, texts: (parts.length ? parts : [hay]).map((text) => ({ hay: text, hayCompact: compact(text) })), titleLower: title.toLowerCase(), titleCompact: compact(title.toLowerCase()) });
  }
  return records;
}

/** A short one, more so next to others, has to start a word: "ak" in "rifle ak" is not the end of "steak". */
function wordTest(token, alone) {
  const word = token.length < (alone ? 3 : 4) && new RegExp(`(?<![a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const joined = compact(token);
  return ({ hay, hayCompact }) => (word ? word.test(hay) : hay.includes(token)) || (joined.length > 3 && hayCompact.includes(joined));
}
function matches(dataset, records, { q, filters, sort: chosen }) {
  const view = VIEWS[dataset];
  const tokens = q.toLowerCase().replace(/sulphur/g, "sulfur").split(/\s+/).filter(Boolean);
  const query = tokens.join(" ");
  const tests = tokens.map((token) => wordTest(token, tokens.length === 1));
  const joined = compact(query), single = joined.replace(/(?<=..[^s])s$/, ""), meant = NICKNAMES[joined] ?? NICKNAMES[single];
  const predicates = view.filters
    .map((filter) => filter.options.find(([value]) => value === (filters[filter.id] ?? ""))?.[2])
    .filter(Boolean);
  const out = records.filter((record) => predicates.every((test) => test(record)) && ((meant && record.ShortName === meant) || search.get(record).texts.some((text) => tests.every((test) => test(text)))));
  const byName = (a, b) => search.get(a).titleLower.localeCompare(search.get(b).titleLower);
  const sort = chosen === "auto" ? (query ? "match" : "name") : chosen;
  if (sort === "match") {
    const rank = (record) => {
      const { titleLower, titleCompact } = search.get(record);
      const key = String(keyOf(dataset, record)).toLowerCase(), keyCompact = compact(key);
      if (meant && key === meant) return -1;
      if (titleLower === query || key === query || titleCompact === joined || titleCompact === single) return 0;
      // Hidden, internal records come after playable ones that fit as well, but before mere mentions in a description.
      const last = record.Hidden ? 2 : 0;
      if (titleLower.startsWith(query) || key.startsWith(query)) return 1 + last;
      if ([joined, single].some((name) => name && (titleCompact.includes(name) || keyCompact.includes(name)))) return 2 + last;
      if (tokens.every((token) => titleLower.includes(token) || key.includes(token))) return 3 + last;
      return 6;
    };
    const ranks = new Map(out.map((record) => [record, rank(record)]));
    // At the same rank, the base item comes before its skins.
    out.sort((a, b) => ranks.get(a) - ranks.get(b) || Number(Boolean(a.RedirectOf)) - Number(Boolean(b.RedirectOf)) || byName(a, b));
  } else if (!(chosen === "auto" && view.ordered)) {
    out.sort(byName);
    if (sort === "name-desc") out.reverse();
  }
  // Without a search, hidden records (e.g. "#barricade…") go last; the sort is stable.
  if (chosen === "auto" && !query) out.sort((a, b) => Number(Boolean(a.Hidden)) - Number(Boolean(b.Hidden)));
  return out;
}

/** Edits (a letter added, dropped, replaced or two swapped) between two words; gives up beyond the limit. */
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}
let vocabulary;
/** For a search without results: the same words with slips corrected to words from item names, or null. */
function suggestion(q) {
  vocabulary ??= new Set([...lookup.items.values()].filter((r) => !r.Hidden).flatMap((r) => String(r.DisplayName).toLowerCase().match(/[a-z]{3,}/g) ?? []));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).map((word) => {
    if (vocabulary.has(word) || word.length < 4) return word;
    const limit = word.length < 7 ? 1 : 2;
    let best = word, least = limit + 1;
    for (const known of vocabulary) { const d = distance(word, known, limit); if (d < least) [best, least] = [known, d]; }
    return best;
  }).join(" ");
  return words === q.toLowerCase().trim().replace(/\s+/g, " ") || !matches("items", describe("items", [...lookup.items.values()]), { ...fresh(), q: words }).length ? null : words;
}

// Search, filters and sort live in the hash ("#items?q=rifle&category=0") so a list can be shared.
function listHash(tab, { q, filters, sort }) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  for (const [id, value] of Object.entries(filters)) if (value) params.set(id, value);
  if (sort !== "auto") params.set("sort", sort);
  const query = params.toString();
  return `#${tab}${query ? `?${query}` : ""}`;
}
function parseHash() {
  // An item's own page (items/<name>/) names its record in a tag until there is a "#" address.
  const address = location.hash.slice(1) || document.querySelector('meta[name="route"]')?.content || "";
  const [path, query = ""] = address.replace(/^\/+/, "").split("?"); // tolerate "#/items"
  const [rawTab, ...rest] = path.split("/");
  const tab = Object.hasOwn(VIEWS, rawTab) || Object.hasOwn(PAGES, rawTab) ? rawTab : !rawTab || rawTab === "home" ? "home" : "missing";
  let key = null;
  try { key = rest.length ? decodeURIComponent(rest.join("/")) || null : null; } catch { /* malformed link: show the list */ }
  const params = new URLSearchParams(query), filters = {};
  for (const { id, options } of VIEWS[tab]?.filters ?? []) {
    const value = params.get(id);
    if (options.some(([option]) => option === value)) filters[id] = value;
  }
  return { tab, key, q: params.get("q") ?? "", open: params.get("tab"), filters, sort: SORTS.some(([id]) => id === params.get("sort")) ? params.get("sort") : "auto" };
}

// ---------- shared markup ----------

function icon(shortName, size = "", label = shortName) {
  const url = imageUrl(shortName, images, size !== "xl");
  const letter = esc((label ?? "?").replace(/[^a-z0-9]/gi, "").charAt(0).toUpperCase() || "?");
  if (!url) return `<span class="icon ${size} empty" aria-hidden="true">${letter}</span>`;
  return `<img class="icon ${size}" src="${esc(url)}" alt="" loading="lazy" decoding="async" data-letter="${letter}">`;
}
// Pictures show a pulsing placeholder until they load (load events do not bubble either).
document.addEventListener("load", (event) => {
  if (event.target instanceof HTMLImageElement && event.target.classList.contains("icon")) event.target.classList.add("loaded");
}, true);
// Image errors do not bubble, so catch them in the capture phase and swap in a placeholder.
document.addEventListener("error", (event) => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("icon")) return;
  const placeholder = document.createElement("span");
  placeholder.className = img.className + " empty";
  placeholder.textContent = img.dataset.letter;
  img.replaceWith(placeholder);
}, true);

const pill = ([text, tone = ""]) => `<span class="pill ${tone}">${esc(text)}</span>`;
const copyButton = (label, value, primary = false, name = null) =>
  `<button type="button" class="action ${primary ? "primary" : ""}" data-copy="${esc(value)}"${name ? ` aria-label="${esc(name)}"` : ""}>${esc(label)}</button>`;
const yesNo = (value) => (value ? '<span class="yes">Yes</span>' : '<span class="no">No</span>');
const panel = (title, body) => `<section class="panel"><h2>${esc(title)}</h2>${body}</section>`;
// rows: [label, html, value-to-copy?]
const kv = (rows) => rows.filter(Boolean).map(([label, html, copy]) =>
  `<div class="kv"><span>${esc(label)}</span><b>${html}${copy != null ? `<button type="button" class="mini" data-copy="${esc(copy)}" title="Copy ${esc(label)}" aria-label="Copy ${esc(label)} value">⧉</button>` : ""}</b></div>`).join("");
const text = (value) => esc(value);

function itemChip(shortName, amount) {
  const item = lookup.items.get(shortName);
  return `<a class="chip" href="${link("items", shortName)}">${icon(shortName)}<span><b>${esc(item?.DisplayName ?? shortName)}</b><small>${esc(shortName)}</small></span>${amount != null ? `<em>×${num(amount)}</em>` : ""}</a>`;
}
const chipGrid = (shortNames) => `<div class="chips">${shortNames.map((name) => itemChip(name)).join("")}</div>`;
// Let long paths wrap after a slash (or a dot in long file names) rather than mid-word.
const pathText = (path) => `<span class="path">${esc(path).replace(/([/.])/g, "$1<wbr>")}</span>`;
// Identifiers in headings ("barricade.sandbags.three.quarter") may wrap after . _ / instead of mid-word.
const percent = (chance) => { const p = chance * 100; return p >= 99.95 ? "100%" : p >= 10 ? `${Math.round(p)}%` : p >= 0.1 ? `${p.toFixed(1)}%` : "<0.1%"; };
const amount = ({ min, max }) => (max > min ? `${num(min)}–${num(max)}` : num(min));
const breakable = (value) => esc(value).replace(/([._/])/g, "$1<wbr>");
function prefabLink(path) {
  return `<a href="${link("entities", path)}">${pathText(path)}</a>`;
}
function duration(seconds) {
  if (seconds < 60) return `${Number(seconds.toFixed(1))}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}
function rawPanel(record, sources) {
  return `<section class="panel"><div class="raw-head"><h2>Raw JSON</h2>${sources.map(([label, href]) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>`).join("")}<button type="button" class="action" data-copy="${esc(JSON.stringify(record, null, 2))}">Copy JSON</button></div>
    <pre class="json" tabindex="0" role="region" aria-label="Raw record JSON">${esc(JSON.stringify(record, null, 2))}</pre></section>`;
}

function craftingPanel(bp) {
  const facts = [
    ["Workbench", bp.WorkbenchLevelRequired ? `Level ${bp.WorkbenchLevelRequired}` : "None"],
    ["Craft time", duration(bp.Time)],
    ["Yields", `×${num(bp.CraftAmount)}`],
    bp.ResearchCost !== undefined && ["Research table", bp.ResearchCost === null ? "Not possible" : `${num(bp.ResearchCost)} scrap`],
    ].filter(Boolean);
  const notes = [
    bp.NeedsSteamDLC && "Requires Steam DLC",
    bp.NeedsSteamItem && "Requires a Steam item",
    bp.RequireUnlockedItem && `Requires ${bp.RequireUnlockedItem.DisplayName} unlocked`,
    !bp.UserCraftable && "Not craftable by players",
  ].filter(Boolean);
  // Only worth showing when a part is itself crafted; otherwise it repeats the ingredients.
  const crafted = bp.Ingredients.some((g) => lookup.blueprints.get(g.Item.ShortName)?.UserCraftable);
  const raw = crafted ? `<h3>Total raw materials</h3><p class="note">If you also craft every part, in whole batches.</p>
    <div class="chips">${rawCost(bp, lookup.blueprints).map(([name, amount]) => itemChip(name, amount)).join("")}</div>` : "";
  return panel("Crafting", `
    <div class="facts">${facts.map(([label, value]) => `<div><small>${esc(label)}</small><b>${esc(value)}</b></div>`).join("")}</div>
    ${notes.length ? `<p class="note">${notes.map(esc).join(" · ")}</p>` : ""}
    <div class="chips">${bp.Ingredients.map((g) => itemChip(g.Item.ShortName, g.Amount)).join("") || '<p class="note">No ingredients.</p>'}</div>${raw}`);
}

// The recyclers players meet, worst first. [label, type in recyclers.json, powered]
const RECYCLERS = [["Safe zone", "Yellow"], ["Green", "Green"], ["Green, powered", "Green", true], ["Red", "Red"]];
const FOOD = 7; // the game refuses to recycle food

function recyclingPanel(bp) {
  const columns = RECYCLERS.flatMap(([label, type, powered]) => {
    const config = lookup.recyclers[type];
    const efficiency = powered ? config?.EfficiencyPowergridStage > 0 && config.PowergridEfficiency : config?.Efficiency;
    return efficiency ? [{ label, efficiency, output: recycleOutput(bp, efficiency) }] : [];
  });
  if (lookup.items.get(bp.Item.ShortName)?.Category === FOOD || !columns[0]?.output.length) return "";
  const stage = (type, key) => lookup.recyclers[type]?.[key];
  const needs = [
    stage("Green", "EfficiencyPowergridStage") > 0 && `Green counts as powered from power grid stage ${stage("Green", "EfficiencyPowergridStage")}.`,
    stage("Red", "RequiredPowergridStage") > 0 && `Red only runs from stage ${stage("Red", "RequiredPowergridStage")}.`,
  ].filter(Boolean);
  return panel("Recycling", `
    <p class="note">Average return for one undamaged item. A fraction is the chance of getting one. ${needs.join(" ")}</p>
    <div class="yields"><table>
      <thead><tr><th scope="col">You get</th>${columns.map((c) => `<th scope="col">${esc(c.label)}<small>${percent(c.efficiency)}</small></th>`).join("")}</tr></thead>
      <tbody>${columns[0].output.map(([name], row) => `<tr><th scope="row"><a href="${link("items", name)}">${icon(name)}<span>${esc(lookup.items.get(name)?.DisplayName ?? name)}</span></a></th>${columns.map((c) => `<td>${num(Math.round(c.output[row][1] * 100) / 100)}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`);
}

// ---------- raiding ----------

// Building grade -> [row label, the item whose picture stands for it].
const GRADES = { wood: ["Wood", "wood"], stone: ["Stone", "stones"], metal: ["Sheet metal", "metal.fragments"], toptier: ["Armoured", "metal.refined"] };
const RAID_GROUPS = [
  ["Doors and hatches", /^door\.|hatch|garagedoor|cell\.gate|fence\.gate|shopfront/],
  ["External walls and gates", /^(wall|gates)\.external/],
  ["Windows, shutters and frames", /^(shutter|wall\.window|wall\.frame|floor\.(triangle\.)?grill)/],
  ["Traps and defences", /turret|guntrap|sam_site|samsite/],
  ["Cupboard, storage and benches", /^(cupboard\.tool|box\.|locker|furnace|workbench|vending)/],
];
const sulfurOf = (name) => {
  const bp = lookup.blueprints.get(name);
  return bp ? (rawCost(bp, lookup.blueprints).find(([part]) => part === "sulfur")?.[1] ?? 0) / bp.CraftAmount : 0;
};

/** rows: [{ label, href, picture, target }] */
function raidTable(rows, heading) {
  const tools = RAID_TOOLS.filter((name) => lookup.raid.explosives?.[name]).map((name) => ({ name, sulfur: sulfurOf(name), ...lookup.raid.explosives[name] }));
  const head = tools.map((t) => `<th scope="col"><a href="${link("items", t.name)}">${icon(t.name)}<span>${esc(lookup.items.get(t.name)?.DisplayName ?? t.name)}</span></a></th>`).join("");
  const body = rows.map((row) => {
    const hits = tools.map((t) => raidHits(row.target, t));
    const costs = hits.map((n, i) => (n && tools[i].sulfur ? n * tools[i].sulfur : Infinity)), best = Math.min(...costs);
    return `<tr><th scope="row"><a href="${row.href}">${icon(row.picture)}<span>${esc(row.label)}<small>${num(row.target.Health)} HP</small></span></a></th>${hits.map((n, i) =>
      `<td${costs[i] === best && best < Infinity ? ' class="best"' : ""}>${n ? `${num(n)}${costs[i] < Infinity ? `<small>${num(costs[i])} sulfur</small>` : ""}` : "—"}</td>`).join("")}</tr>`;
  }).join("");
  return `<div class="yields raid"><table><thead><tr><th scope="col">${esc(heading)}</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function raidNotes() {
  const duds = RAID_TOOLS.flatMap((name) => {
    const chance = lookup.raid.explosives?.[name]?.DudChance;
    return chance ? [`${lookup.items.get(name)?.DisplayName ?? name} (${percent(chance)})`] : [];
  });
  return `<p class="note">From full health, with every explosive placed or landing directly on the target. The cheapest in sulfur is highlighted.${duds.length ? ` Some can fail to go off: ${esc(duds.join(", "))}. The counts assume each one explodes.` : ""} Splash damage to neighbours is not counted.</p>`;
}

function raidingPanel(short) {
  const target = lookup.raid.deployables?.[short], item = lookup.items.get(short);
  if (!target || !item || item.RedirectOf) return "";
  return panel("Raiding", raidNotes() + raidTable([{ label: item.DisplayName, href: link("items", short), picture: short, target }], "Target"));
}

async function renderRaids() {
  const [, raid] = await Promise.all([core, atlas("raid", {})]);
  if (state.tab !== "raids") return;
  lookup.raid = raid;
  const building = (raid.structures ?? []).filter((s) => GRADES[s.Name]).sort((a, b) => a.Grade - b.Grade)
    .map((s) => ({ label: GRADES[s.Name][0], href: link("items", GRADES[s.Name][1]), picture: GRADES[s.Name][1], target: s }));
  const rest = Object.entries(raid.deployables ?? {}).flatMap(([name, target]) => {
    const item = lookup.items.get(name);
    return item && !item.RedirectOf && !item.Hidden ? [{ label: item.DisplayName, href: link("items", name), picture: name, target }] : [];
  }).sort((a, b) => a.label.localeCompare(b.label));
  const groups = [["Walls, floors and foundations", building], ...RAID_GROUPS.map(([title]) => [title, []])];
  for (const row of rest) {
    const at = RAID_GROUPS.findIndex(([, pattern]) => pattern.test(row.picture));
    if (at >= 0) groups[at + 1][1].push(row);
  }
  show(`<div class="page"><div class="page-head"><h1>Raiding</h1><p>How many explosives it takes to get through, and what they cost in sulfur.</p></div>
    ${building.length ? raidNotes() + groups.filter(([, rows]) => rows.length).map(([title, rows]) => panel(title, raidTable(rows, "Target"))).join("") : '<p class="note">Raid data is not available yet. It arrives with the next game update check.</p>'}</div>`);
}

// ---------- weapons ----------

const DEFAULT_AMMO = ["ammo.rifle", "ammo.pistol", "ammo.shotgun", "arrow.wooden", "ammo.handmade.shell", "ammo.nailgun.nails"];
const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const itemCell = (short, sub = "") => `<a href="${link("items", short)}">${icon(short)}<span>${esc(nameOf(short))}${sub ? `<small>${esc(sub)}</small>` : ""}</span></a>`;
const table = (head, rows, extra = "") => `<div class="yields ${extra}"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map(([first, ...cells]) => `<tr><th scope="row">${first}</th>${cells.map((c) => (c?.best ? `<td class="best">${c.text}</td>` : `<td>${c ?? "—"}</td>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
const decimal = (n, places = 1) => num(Math.round(n * 10 ** places) / 10 ** places);

/** Weapons players can hold, with their usual ammo. */
function weaponList() {
  const { weapons = {}, ammo = {} } = lookup.arsenal;
  return Object.entries(weapons).flatMap(([name, weapon]) => {
    const item = lookup.items.get(name);
    if (!item || item.Hidden || item.RedirectOf) return [];
    if (weapon.Melee) return item.Category === 0 ? [{ name, weapon, stats: weaponStats(weapon) }] : [];
    const takes = compatibleAmmo(weapon, ammo);
    const usual = DEFAULT_AMMO.find((a) => takes.includes(a)) ?? takes[0];
    const stats = usual && weaponStats(weapon, ammo[usual]);
    return stats?.damage > 0 ? [{ name, weapon, takes, usual, stats }] : [];
  }).sort((a, b) => b.stats.dps - a.stats.dps);
}

// Row label, value, how to write it, and which direction is better.
const COMPARED = [
  ["Damage per shot", (s) => s.damage, (n) => decimal(n), 1],
  ["Fire rate (per minute)", (s) => s.rpm, (n) => decimal(n, 0), 1],
  ["Damage per second", (s) => s.dps, (n) => decimal(n, 0), 1],
  ["Magazine", (s) => s.magazine, num, 1],
  ["Reload (seconds)", (s) => s.reload, (n) => decimal(n), -1],
  ["Reload per round (seconds)", (s) => s.perRound, (n) => decimal(n, 2), -1],
  ["Projectile speed (m/s)", (s) => s.velocity, (n) => decimal(n, 0), 1],
  ["Reach (metres)", (s) => s.reach, (n) => decimal(n), 1],
];

function comparison(chosen) {
  const rows = COMPARED.flatMap(([label, value, write, direction]) => {
    const values = chosen.map((w) => value(w.stats));
    const known = values.filter((v) => v != null);
    if (!known.length) return [];
    const best = direction > 0 ? Math.max(...known) : Math.min(...known);
    return [[esc(label), ...values.map((v) => (v == null ? null : v === best && known.length > 1 ? { best: true, text: write(v) } : write(v)))]];
  });
  return table(["", ...chosen.map((w) => itemCell(w.name, w.usual ? nameOf(w.usual) : "Melee"))], rows, "compare");
}

async function renderWeapons() {
  const [, arsenal] = await Promise.all([core, atlas("arsenal", {})]);
  if (state.tab !== "weapons") return;
  lookup.arsenal = arsenal;
  const all = weaponList(), ranged = all.filter((w) => !w.weapon.Melee), melee = all.filter((w) => w.weapon.Melee);
  const head = '<div class="page-head"><h1>Weapons</h1><p>Damage, fire rate and reload for every weapon, side by side.</p></div>';
  if (!all.length) { show(`<div class="page">${head}<p class="note">Weapon data is not available yet. It arrives with the next game update check.</p></div>`); return; }
  const picked = (state.key ?? "rifle.ak,rifle.lr300,smg.mp5").split(",");
  const chosen = [0, 1, 2].map((i) => all.find((w) => w.name === picked[i]));
  const byName = [...all].sort((a, b) => nameOf(a.name).localeCompare(nameOf(b.name)));
  const pickers = chosen.map((w, i) => `<select data-compare aria-label="Weapon ${i + 1} to compare"><option value="">${i ? "Add a weapon…" : "Choose a weapon…"}</option>${byName.map((o) => `<option value="${esc(o.name)}"${o === w ? " selected" : ""}>${esc(nameOf(o.name))}</option>`).join("")}</select>`).join("");
  const shown = chosen.filter(Boolean);
  const rows = (list, cells) => list.map((w) => [itemCell(w.name, w.usual ? nameOf(w.usual) : ""), ...cells(w.stats)]);
  show(`<div class="page">${head}
    <p class="note">Close range against an unprotected body, with the usual ammo and no attachments. Armour, distance and headshots change the result.</p>
    ${panel("Compare", `<div class="filters pickers">${pickers}</div>${shown.length ? comparison(shown) : ""}`)}
    ${panel("Guns and bows", table(["Weapon", "Damage", "Per minute", "Per second", "Magazine", "Reload"], rows(ranged, (s) => [decimal(s.damage), decimal(s.rpm, 0), decimal(s.dps, 0), num(s.magazine), s.perRound ? `${decimal(s.perRound, 2)}s a round` : `${decimal(s.reload)}s`]), "stats"))}
    ${panel("Melee", table(["Weapon", "Damage", "Seconds per swing", "Per second", "Reach"], rows(melee, (s) => [decimal(s.damage), decimal(s.delay), decimal(s.dps, 0), `${decimal(s.reach)}m`]), "stats"))}</div>`);
  document.querySelectorAll("[data-compare]").forEach((select) => select.addEventListener("change", () => {
    location.hash = link("weapons", [...document.querySelectorAll("[data-compare]")].map((s) => s.value).join(",")).replaceAll("%2C", ",");
  }));
}

/** The weapon or ammo figures on an item's page. */
function combatPanel(short) {
  const { weapons = {}, ammo = {} } = lookup.arsenal;
  const weapon = weapons[short], round = ammo[short];
  if (weapon) {
    const uses = weapon.Melee ? [[null, weaponStats(weapon)]] : compatibleAmmo(weapon, ammo).map((name) => [name, weaponStats(weapon, ammo[name])]).filter(([, s]) => s.damage > 0);
    if (!uses.length) return "";
    const rows = uses.map(([name, s]) => [name ? itemCell(name) : "Melee hit", decimal(s.damage), decimal(s.dps, 0), weapon.Melee ? `${decimal(s.delay)}s` : decimal(s.rpm, 0), weapon.Melee ? `${decimal(s.reach)}m` : num(s.magazine)]);
    return panel("Weapon stats", `<p class="note">Close range against an unprotected body. <a href="#weapons/${encodeURIComponent(short)}">Compare with other weapons</a></p>` + table([weapon.Melee ? "Attack" : "Ammo", "Damage", "Per second", weapon.Melee ? "Swing" : "Per minute", weapon.Melee ? "Reach" : "Magazine"], rows, "stats"));
  }
  if (!round) return "";
  const users = Object.entries(weapons).filter(([name, w]) => w.Magazine && round.Type & w.AmmoTypes && lookup.items.get(name) && !lookup.items.get(name).Hidden && !lookup.items.get(name).RedirectOf)
    .map(([name, w]) => [itemCell(name), decimal(weaponStats(w, round).damage)]);
  const base = Object.values(round.Damage).reduce((sum, n) => sum + n, 0);
  if (!(base > 0)) return "";
  return panel("Ammo stats", kv([["Damage", text(round.Count > 1 ? `${round.Count} × ${decimal(base)}` : decimal(base))], ["Projectile speed", text(`${decimal(round.Velocity, 0)} m/s`)]])
    + (users.length ? table(["Fired from", "Damage per shot"], users, "stats") : ""));
}

// ---------- shops ----------

const price = (offer) => {
  const value = offer.Price || (offer.Min === offer.Max ? offer.Min : null);
  return `${value ? num(value) : `${num(offer.Min)}–${num(offer.Max)}`} × `;
};
const goods = (short, blueprint) => `<a href="${link("items", short)}">${icon(short)}<span>${esc(nameOf(short))}${blueprint ? "<small>Blueprint</small>" : ""}</span></a>`;
const offerCells = (o) => [`<span class="cost">${price(o)}${goods(o.Currency, o.CurrencyBlueprint)}</span>`];
const SHOP_NOTE = '<p class="note">The prices the game ships with. Servers can change them, and the travelling vendor brings only some of its goods each visit.</p>';

async function renderShops() {
  const [, shops] = await Promise.all([core, atlas("shops", [])]);
  if (state.tab !== "shops") return;
  const places = new Map();
  for (const shop of shops) places.set(shop.place, [...(places.get(shop.place) ?? []), shop]);
  show(`<div class="page"><div class="page-head"><h1>Shops</h1><p>What every NPC vending machine sells, and what it costs.</p></div>
    ${shops.length ? SHOP_NOTE + [...places].map(([place, list]) => panel(place, list.map((shop) => `<details class="shop"><summary>${esc(shop.name)} <small>${count(shop.offers.length, "offer")}</small></summary>${table(["You get", "You pay"], shop.offers.map((o) => [`<span class="cost">${num(o.Amount)} × ${goods(o.Item, o.Blueprint)}</span>`, ...offerCells(o)]), "stats")}</details>`).join(""))).join("")
      : '<p class="note">Shop data is not available yet. It arrives with the next game update check.</p>'}</div>`);
}

/** Where an item is sold, and where it pays for things. */
function shopPanel(short) {
  const bought = [], spent = [];
  for (const shop of lookup.shops) for (const o of shop.offers) {
    const where = `<span class="where"><b>${esc(shop.place)}</b><small>${esc(shop.name)}</small></span>`;
    if (o.Item === short) bought.push([where, `${num(o.Amount)}${o.Blueprint ? " blueprint" : ""}`, ...offerCells(o)]);
    if (o.Currency === short) spent.push([where, `${price(o).replace(" × ", "")}`, `<span class="cost">${num(o.Amount)} × ${goods(o.Item, o.Blueprint)}</span>`]);
  }
  if (!bought.length && !spent.length) return "";
  return (bought.length ? panel("Buy it", SHOP_NOTE + table(["Shop", "You get", "You pay"], bought, "stats")) : "")
    + (spent.length ? panel("Spend it", table(["Shop", "You pay", "You get"], spent, "stats")) : "");
}

// ---------- calculators ----------

const field = (label, control) => `<label class="field"><span>${esc(label)}</span>${control}</label>`;
const options = (list, chosen) => list.map(([value, label]) => `<option value="${esc(value)}"${value === chosen ? " selected" : ""}>${esc(label)}</option>`).join("");
const numberInput = (id, value) => `<input id="${id}" type="number" min="0" max="1000000" inputmode="numeric" value="${value}">`;
const read = (id) => Math.min(1e6, Math.max(0, Math.floor(Number(document.getElementById(id).value) || 0)));
const chips = (pairs) => `<div class="chips">${pairs.map(([name, n]) => itemChip(name, Math.ceil(n - 1e-6))).join("")}</div>`;
const BLOCKS = [["foundation", "Square foundations", 4], ["foundation.triangle", "Triangle foundations", 0], ["wall", "Walls", 8], ["wall.doorway", "Doorways", 1], ["wall.window", "Windows", 0], ["wall.frame", "Wall frames", 0], ["wall.half", "Half walls", 0], ["wall.low", "Low walls", 0], ["floor", "Square floors and ceilings", 4], ["floor.triangle", "Triangle floors", 0], ["floor.frame", "Floor frames", 0], ["roof", "Roofs", 0], ["block.stair.ushape", "Stairs", 0], ["foundation.steps", "Steps", 0]];
const DOORS = [["door.hinged.wood", "Wooden doors"], ["door.hinged.metal", "Sheet metal doors"], ["door.hinged.toptier", "Armoured doors"], ["door.double.hinged.metal", "Sheet metal double doors"], ["wall.frame.garagedoor", "Garage doors"], ["floor.ladder.hatch", "Ladder hatches"]];

async function renderCalculators() {
  const [, industry, convars] = await Promise.all([core, atlas("industry", {}), load("convars")]);
  if (state.tab !== "calculators") return;
  const head = '<div class="page-head"><h1>Calculators</h1><p>Work out what something costs to craft, keep up or smelt.</p></div>';
  const craftable = [...lookup.blueprints].filter(([name, bp]) => bp.UserCraftable && lookup.items.has(name) && bp.Ingredients.length)
    .map(([name]) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
  const ovens = Object.keys(industry.ovens ?? {}).filter((name) => lookup.items.has(name) && !lookup.items.get(name).Hidden && !lookup.items.get(name).RedirectOf && inputsOf(industry, name).length)
    .map((name) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
  const grades = Object.keys(industry.grades ?? {}).sort((a, b) => Object.keys(GRADES).indexOf(a) - Object.keys(GRADES).indexOf(b)).map((g) => [g, GRADES[g][0]]);
  show(`<div class="page">${head}
    ${panel("Crafting", `<div class="fields">${field("Item", `<select id="craft-item">${options(craftable, "explosive.timed")}</select>`)}${field("How many", numberInput("craft-count", 1))}</div><div id="craft-out" aria-live="polite"></div>`)}
    ${grades.length ? panel("Upkeep", `<p class="note">What a base costs per day. Set how many of each you have; mixed grades can be added up one grade at a time.</p><div class="fields">${field("Grade", `<select id="upkeep-grade">${options(grades, "stone")}</select>`)}${BLOCKS.map(([id, label, start]) => field(label, numberInput(`block-${id}`, start))).join("")}${DOORS.map(([id, label]) => field(label, numberInput(`door-${id}`, id === "door.hinged.metal" ? 1 : 0))).join("")}</div><div id="upkeep-out" aria-live="polite"></div>`) : ""}
    ${ovens.length ? panel("Smelting and cooking", `<div class="fields">${field("Oven", `<select id="smelt-oven">${options(ovens, "furnace")}</select>`)}${field("Put in", '<select id="smelt-item"></select>')}${field("How many", numberInput("smelt-count", 1000))}</div><div id="smelt-out" aria-live="polite"></div>`) : ""}</div>`);

  const craft = () => {
    const bp = lookup.blueprints.get($("#craft-item").value), wanted = read("craft-count");
    const batches = Math.ceil(wanted / bp.CraftAmount);
    const scaled = { ...bp, Ingredients: bp.Ingredients.map((g) => ({ ...g, Amount: g.Amount * batches })) };
    const crafted = bp.Ingredients.some((g) => lookup.blueprints.get(g.Item.ShortName)?.UserCraftable);
    $("#craft-out").innerHTML = batches ? `<p class="note">Makes ${num(batches * bp.CraftAmount)}. Crafting time ${duration(batches * bp.Time)} without a workbench speed bonus.</p>
      ${chips(scaled.Ingredients.map((g) => [g.Item.ShortName, g.Amount]))}${crafted ? `<h3>Total raw materials</h3>${chips(rawCost(scaled, lookup.blueprints))}` : ""}` : "";
  };

  const convar = (name) => Number(convars.find((c) => c.Name === name)?.DefaultValue);
  const upkeep = () => {
    const grade = industry.grades[$("#upkeep-grade").value], costs = new Map();
    const blocks = BLOCKS.reduce((sum, [id]) => sum + read(`block-${id}`), 0), doors = DOORS.reduce((sum, [id]) => sum + read(`door-${id}`), 0);
    const blockShare = upkeepShare(blocks, upkeepBrackets(convar, false)), doorShare = upkeepShare(doors, upkeepBrackets(convar, true));
    const add = (name, n) => { if (n > 0) costs.set(name, (costs.get(name) ?? 0) + n); };
    for (const [id] of BLOCKS) add(grade.Item, read(`block-${id}`) * grade.Amount * (industry.blocks[id] ?? 0) * blockShare);
    for (const [id] of DOORS) {
      const bp = lookup.blueprints.get(id), n = read(`door-${id}`);
      for (const g of bp?.Ingredients ?? []) if (categoryName(lookup.items.get(g.Item.ShortName)?.Category) === "Resources") add(g.Item.ShortName, (n * g.Amount * doorShare) / bp.CraftAmount);
    }
    $("#upkeep-out").innerHTML = costs.size ? `<p class="note">Per 24 hours: ${percent(blockShare)} of the building's cost${doors ? `, ${percent(doorShare)} of the doors'` : ""}. Large groups sharing one cupboard pay more.</p>${chips([...costs])}` : '<p class="note">Nothing to keep up.</p>';
  };

  const inputs = () => {
    const before = $("#smelt-item").value, list = inputsOf(industry, $("#smelt-oven").value);
    $("#smelt-item").innerHTML = options(list, list.some(([name]) => name === before) ? before : ["metal.ore", "crude.oil", "meat.boar"].find((usual) => list.some(([name]) => name === usual)));
  };
  const smelting = () => {
    const oven = industry.ovens[$("#smelt-oven").value], input = $("#smelt-item").value, cooking = industry.cooking[input];
    const burn = oven.Fuel ? lookup.items.get(oven.Fuel)?.ItemMod_Burnable : null;
    const n = read("smelt-count"), result = smelt(oven, cooking, n, burn);
    const got = [[cooking.Into, result.output]];
    // Cooking some things makes charcoal too: one total for it.
    if (result.byproduct && burn.ByproductItemShortName === cooking.Into) got[0][1] += result.byproduct;
    else if (result.byproduct) got.push([burn.ByproductItemShortName, result.byproduct]);
    $("#smelt-out").innerHTML = n ? `<p class="note">Takes ${duration(result.seconds)} with one stack going in${burn ? "" : " and no fuel"}.</p>
      ${burn ? `<h3>Fuel</h3>${chips([[oven.Fuel, result.fuel]])}` : ""}<h3>You get</h3>${chips(got)}` : "";
  };

  const page = $("#app .page");
  const run = (event) => {
    const id = event?.target.id ?? "";
    if (!event || id.startsWith("craft-")) craft();
    if (grades.length && (!event || /^(upkeep|block|door)-/.test(id))) upkeep();
    if (ovens.length && (!event || id.startsWith("smelt-"))) { if (!event || id === "smelt-oven") inputs(); smelting(); }
  };
  page.addEventListener("input", run);
  run();
}

/** What an oven can cook, as [shortname, name] pairs. */
function inputsOf(industry, oven) {
  return Object.entries(industry.cooking ?? {}).filter(([name, cooking]) => name !== industry.ovens[oven].Fuel && canCook(industry.ovens[oven], cooking) && lookup.items.has(name) && !lookup.items.get(name).Hidden)
    .map(([name]) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
}

// ---------- record pages ----------

const tags = (values) => `<div class="tags">${values.map((value) => `<span>${esc(value)}</span>`).join("")}</div>`;

/** Shared record layout: breadcrumb, summary column, then tabs ([id, label, html]). */
function recordPage(tab, { title, mono, code, image, pills = [], description, actions, quick, sections, open }) {
  const first = [state.open, open, sections[0][0]].find((id) => sections.some(([section]) => section === id));
  return `
    ${crumbs(tab, title)}
    <article class="record">
      <div class="side">
        <section class="panel ident">
          <div class="ident-top">
            ${image ?? ""}
            <div>
              ${code ? `<code>${breakable(code)}</code>` : ""}
              <h1 class="${mono ? "mono" : ""}" tabindex="-1">${breakable(title)}</h1>
            </div>
          </div>
          ${description ? `<p class="description">${esc(description)}</p>` : ""}
          ${pills.length ? `<div class="pills">${pills.map(pill).join("")}</div>` : ""}
          <div class="actions">${actions}</div>
        </section>
        <section class="panel"><h2>Quick info</h2>${kv(quick)}</section>
      </div>
      <div class="body">
        <div class="subtabs" role="tablist" aria-label="Record sections">${sections.map(([id, label]) =>
          `<button type="button" role="tab" id="tab-${id}" aria-controls="panel-${id}" aria-selected="${id === first}" tabindex="${id === first ? 0 : -1}">${esc(label)}</button>`).join("")}</div>
        ${sections.map(([id, , html]) => `<div role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}" class="stack" ${id === first ? "" : "hidden"}>${html}</div>`).join("")}
      </div>
    </article>`;
}
const crumbs = (tab, title) => `<nav class="crumbs" aria-label="Breadcrumb"><a href="${esc(lastList[tab] ?? `#${tab}`)}" data-return>${VIEWS[tab].label}</a><span aria-hidden="true">›</span><span aria-current="page">${esc(title)}</span></nav>`;

function selectSubtab(button, focus = false) {
  for (const tab of button.parentElement.children) {
    const on = tab === button;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
  }
  if (focus) button.focus();
  // Keep the tab in the address, so Back and shared links open the same one.
  state.open = button.id.replace("tab-", "");
  history.replaceState(null, "", `${link(state.tab, state.key)}?tab=${state.open}`);
  current = location.hash;
}

// Index in the game's damage list -> what players call it.
const PROTECTION = [[9, "Projectile"], [10, "Melee"], [14, "Bite"], [17, "Radiation"], [18, "Cold"], [16, "Explosion"], [21, "Arrow"], [20, "Electric shock"], [12, "Fall"]];
const EFFECTS = ["Calories", "Hydration", "Heart rate", "Poison", "Radiation", "Bleeding", "Health", "Health over time"];
const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${num(Math.abs(n))}`;
const meter = (share) => `<span class="meter" aria-hidden="true"><i style="width:${Math.max(1, Math.min(100, share * 100)).toFixed(1)}%"></i></span>`;

function statPanels(stats) {
  if (!stats) return "";
  const { condition, protection, effects } = stats;
  const guard = protection ? PROTECTION.filter(([i]) => protection[i]) : [];
  return [
    guard.length && panel("Protection", `<div class="bars">${guard.map(([i, label]) => `<div><span>${label}</span>${meter(protection[i])}<b>${Math.round(protection[i] * 100)}%</b></div>`).join("")}</div>`),
    effects?.length && panel("When used", kv(effects.map((e) => [EFFECTS[e.type] ?? `Effect ${e.type}`, text(`${signed(e.amount)}${e.time ? ` over ${duration(e.time)}` : ""}`)]))),
    condition && panel("Durability", kv([
      ["Maximum", num(condition.max)],
      ["Repairable", yesNo(condition.repairable)],
      condition.found[1] > 0 && condition.found[1] < 1 && ["Condition when looted", text(`${Math.round(condition.found[0] * 100)}–${Math.round(condition.found[1] * 100)}%`)],
    ])),
  ].filter(Boolean).join("");
}

const dropRow = (href, picture, title, code, drop, extra = "") => `<a class="drop" href="${href}">${picture}<span class="drop-name"><b>${title}</b><small>${esc(code)}</small></span><span class="drop-amount">×${amount(drop)}${extra}</span>${meter(drop.chance)}<b class="drop-chance">${percent(drop.chance)}</b></a>`;
const LOOT_NOTE = '<p class="note">Chance of seeing the item at least once per container, worked out from the game\'s loot weights. Servers with loot plugins will differ.</p>';

function lootDetail(record) {
  const entity = record.path;
  return recordPage("loot", {
    title: lootName(record),
    code: record.path,
    actions: copyButton("Copy path", record.path ?? record.name, true) + copyButton("Copy ID", record.id),
    quick: [
      ["Prefab ID", text(record.id), record.id],
      ["Possible drops", num(record.drops.length)],
      ["Scrap", record.scrap ? num(record.scrap) : "None"],
      record.refresh && ["Refills every", text(`${duration(record.refresh[0])} to ${duration(record.refresh[1])}`.replace(/ 0s/g, ""))],
      entity && ["Entity", `<a href="${link("entities", entity)}">Open</a>`],
    ],
    sections: [
      ["drops", `Drops ${record.drops.length}`, panel("Drops", (record.drops.length ? LOOT_NOTE : '<p class="note">This container has no random loot of its own.</p>') + `<div class="drops">${record.drops.map((d) => {
        const item = lookup.items.get(d.item);
        return dropRow(link("items", d.item), icon(d.item, "sm", item?.DisplayName), esc(item?.DisplayName ?? d.item), d.item, d, d.blueprint ? " blueprint" : "");
      }).join("")}</div>`)],
      ["json", "JSON", rawPanel(record, [["loot.json", "data/atlas/loot.json"]])],
    ],
  });
}

const CONTENT_TONES = { "Low radiation": "warn", "Medium radiation": "warn", "High radiation": "warn", "Safe zone": "ok", "Green card": "ok", "Blue card": "info", "Red card": "bad" };
const contentPill = (label) => pill([label, CONTENT_TONES[label] ?? ""]);
function monumentDetail(record) {
  return recordPage("monuments", {
    title: record.name,
    code: record.prefab,
    pills: [[record.type], ...(record.tier ? [[record.tier]] : [])],
    actions: copyButton("Copy prefab name", record.prefab, true) + copyButton("Copy ID", record.id),
    quick: [
      ["Prefab ID", text(record.id), record.id],
      ["Type", text(record.type)],
      record.tier && ["Tier", text(record.tier)],
      record.size && ["Size", text(record.size.replace(" x ", " × "))],
      ["Group", text(record.group)],
    ],
    sections: [
      ["overview", "Overview", panel("What's there", record.contents.length ? `<div class="pills">${record.contents.map(contentPill).join("")}</div>` : '<p class="note">Nothing listed for this one.</p>')],
      ["json", "JSON", rawPanel(record, [["monuments.json", "data/atlas/monuments.json"]])],
    ],
  });
}
const seenRow = (dataset, record) => {
  if (!timeline.start) return null;
  const date = firstSeen[dataset]?.get(keyOf(dataset, record));
  return ["First seen", date ? text(plainDay(date)) : `<i>before ${esc(shortDay(timeline.start))} ${timeline.start.slice(0, 4)}</i>`];
};
const freshPill = (dataset, record) => (isNew(dataset, record) ? ["New", "new"] : isUpdated(dataset, record) ? ["Updated", "info"] : null);

function itemDetail(item, tab, stats, loot) {
  const short = item.ShortName;
  const bp = lookup.blueprints.get(short);
  const usedIn = lookup.usedIn.get(short) ?? [];
  const skins = lookup.skins.get(short) ?? [];
  const url = imageUrl(short, images);
  const mods = item.ItemMods ?? [];
  const behaviour = [
    item.ItemMod_Deployable && ["Deploys", prefabLink(item.ItemMod_Deployable.ResourcePath), item.ItemMod_Deployable.ResourcePath],
    item.ItemMod_Entity && ["Held entity", prefabLink(item.ItemMod_Entity.ResourcePath), item.ItemMod_Entity.ResourcePath],
    item.ItemMod_EntityReference && ["Entity", prefabLink(item.ItemMod_EntityReference.ResourcePath), item.ItemMod_EntityReference.ResourcePath],
    item.ItemMod_Repair && ["Repair", text(`Loses ${Math.round(item.ItemMod_Repair.ConditionLost * 100)}% max condition · workbench ${item.ItemMod_Repair.WorkbenchLvlRequired}${item.ItemMod_Repair.CanUseRepairBench ? "" : " · no repair bench"}`)],
    item.ItemMod_Burnable && ["Fuel", `${text(item.ItemMod_Burnable.FuelAmount)} fuel${item.ItemMod_Burnable.ByproductItemShortName ? ` → <a href="${link("items", item.ItemMod_Burnable.ByproductItemShortName)}">${esc(item.ItemMod_Burnable.ByproductItemShortName)}</a> ×${text(item.ItemMod_Burnable.ByproductAmount)} (${Math.round(item.ItemMod_Burnable.ByproductChance * 100)}%)` : ""}`],
    item.ItemMod_FoodSpoiling && ["Spoils", `after ${text(item.ItemMod_FoodSpoiling.TotalSpoilTimeHours)}h → <a href="${link("items", item.ItemMod_FoodSpoiling.SpoilItemShortName)}">${esc(item.ItemMod_FoodSpoiling.SpoilItemShortName)}</a>`],
    item.ItemMod_Compostable && ["Compost", text(`${item.ItemMod_Compostable.TotalFertilizerProduced} fertilizer · bait value ${item.ItemMod_Compostable.BaitValue}`)],
  ].filter(Boolean);
  const picture = icon(short, "xl", item.DisplayName || short);
  const foundIn = loot.filter((table) => !special(table)).flatMap((table) => table.drops.filter((d) => d.item === short).map((drop) => ({ table, drop }))).sort((a, b) => b.drop.chance - a.drop.chance);

  return recordPage(tab, {
    title: item.DisplayName || short,
    code: short,
    image: url ? `<a class="ident-image" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Open full-size picture (new tab)">${picture}</a>` : `<span class="ident-image">${picture}</span>`,
    description: item.Description,
    pills: [
      freshPill("items", item),
      item.Rarity ? [rarityName(item.Rarity), `rarity-${item.Rarity}`] : null,
      [categoryName(item.Category)],
      item.Hidden ? ["Hidden", "warn"] : null,
      item.RedirectOf ? ["Skin"] : null,
      item.SteamDlcItem ? ["Steam DLC"] : null,
    ].filter(Boolean),
    actions: copyButton("Copy shortname", short, true) + copyButton("Copy ID", item.Id) + copyButton("Copy give command", `inventory.give "${short}" 1`) + copyButton("Copy link", new URL(`items/${itemSlug(short)}/`, document.baseURI).href),
    quick: [
      ["Item ID", text(item.Id), item.Id],
      ["Shortname", text(short), short],
      ["Stack size", num(item.Stack)],
      ["Category", text(categoryName(item.Category))],
      ["Rarity", text(rarityName(item.Rarity))],
      ["Craftable", yesNo(bp?.UserCraftable)],
      seenRow("items", item),
    ],
    open: tab === "blueprints" ? "crafting" : "overview",
    sections: [
      ["overview", "Overview", `
        ${statPanels(stats)}
        ${panel("General", kv([
          stats?.era && ["Era", text(stats.era)],
          stats?.slots && ["Storage slots", num(stats.slots)],
          ["Flags", text(item.Flags)],
          ["Hidden", yesNo(item.Hidden)],
          item.RedirectOf && ["Skin of", `<a href="${link("items", item.RedirectOf.ShortName)}">${esc(item.RedirectOf.DisplayName)}</a>`],
          item.SteamDlcItem && ["Steam DLC", text(`${item.SteamDlcItem.Name} (app ${item.SteamDlcItem.AppId})`)],
          item.SteamStoreItem && ["Steam item", text(`${item.SteamStoreItem.Name} (#${item.SteamStoreItem.Id})`)],
        ]))}
        ${behaviour.length ? panel("Behaviour", kv(behaviour)) : ""}
        ${mods.length ? panel("Item mods", tags(mods)) : ""}`],
      bp && ["crafting", "Crafting", craftingPanel(bp) + recyclingPanel(bp)],
      combatPanel(short) && ["combat", "Stats", combatPanel(short)],
      raidingPanel(short) && ["raiding", "Raiding", raidingPanel(short)],
      shopPanel(short) && ["shops", "Shops", shopPanel(short)],
      foundIn.length && ["found", `Found in ${foundIn.length}`, panel("Containers that can drop this", LOOT_NOTE + `<div class="drops">${foundIn.map(({ table, drop }) =>
        dropRow(link("loot", table.id), "", esc(lootName(table)), `${table.name} · ${folderOf(table.path)}`, drop, drop.blueprint ? " blueprint" : "")).join("")}</div>`)],
      usedIn.length && ["used", `Used to craft ${usedIn.length}`, panel(`Items made with ${item.DisplayName || short}`, chipGrid(usedIn))],
      skins.length && ["skins", `Skins ${skins.length}`, panel("Skins", chipGrid(skins))],
      ["json", "JSON", rawPanel(item, [["items.json", "data/current/items.json"], ["API record", `api/v1/items/${encodeURIComponent(short)}.json`]])],
    ].filter(Boolean),
  });
}

function prefabDetail(record, tab, loot) {
  const table = loot.find((t) => t.id === String(record.ID));
  const item = lookup.itemByPrefab.get(record.Path);
  const components = record.Components ?? [];
  return recordPage(tab, {
    title: record.Name,
    code: String(record.ID),
    pills: [tab === "entities" ? freshPill("entities", record) : null].filter(Boolean),
    image: item ? `<span class="ident-image">${icon(item.ShortName, "xl")}</span>` : null,
    actions: copyButton("Copy path", record.Path, true) + copyButton("Copy ID", record.ID) + copyButton("Copy name", record.Name),
    quick: [
      ["Prefab ID", text(record.ID), record.ID],
      record.Type && ["Type", text(record.Type)],
      ["Components", num(components.length)],
      table && ["Loot", `<a href="${link("loot", table.id)}">${num(table.drops.length)} possible drops</a>`],
      tab === "entities" && seenRow("entities", record),
      ["Item", item ? `<a href="${link("items", item.ShortName)}">${esc(item.DisplayName || item.ShortName)}</a>` : "None"],
    ],
    sections: [
      ["overview", "Overview", `
        ${panel("Path", `<div class="path-row"><code>${pathText(record.Path)}</code>${copyButton("Copy", record.Path, false, "Copy path")}</div>`)}
        ${item ? panel("Linked item", chipGrid([item.ShortName])) : ""}
        ${panel("Components", components.length ? tags(components) : '<p class="note">No components listed.</p>')}`],
      ["json", "JSON", rawPanel(record, [[`${tab}.json`, `data/current/${tab}.json`]])],
    ],
  });
}

function consoleDetail(record, tab) {
  const isConvar = tab === "convars";
  const flags = isConvar
    ? [["Server admin", record.ServerAdmin], ["Server user", record.ServerUser], ["Saved", record.Saved], ["Server side", record.Serverside], ["Client side", record.Clientside], ["Shared with players", record.Replicated], ["RCON only", record.RconOnly]]
    : [["Server", record.Server], ["Client", record.Client], ["Server user", record.ServerUser]];
  const withValue = `${record.Name} ${record.DefaultValue ?? ""}`.trim();
  return recordPage(tab, {
    title: record.Name,
    mono: true,
    pills: [freshPill(tab, record)].filter(Boolean),
    actions: copyButton(isConvar ? "Copy convar" : "Copy command", record.Name, true)
      + (isConvar && record.DefaultValue != null ? copyButton("Copy with default", withValue) : ""),
    quick: [...(isConvar
      ? [record.Type && ["Type", text(record.Type)], ["Default", record.DefaultValue == null || record.DefaultValue === "" ? "<i>none</i>" : text(record.DefaultValue), record.DefaultValue || null]]
      : [["Type", "Console command"]]), seenRow(tab, record)],
    sections: [
      ["overview", "Overview", `
        ${panel("Description", `<p class="prose">${record.Help ? esc(record.Help) : "No help text is provided for this one."}</p>`)}
        ${panel("Where it runs", kv(flags.map(([label, value]) => [label, yesNo(value)])))}`],
      ["json", "JSON", rawPanel(record, [[`${tab}.json`, `data/current/${tab}.json`]])],
    ],
  });
}

const message = (title, body, action = "", level = 2) => `<div class="message"><h${level}${level === 1 ? ' tabindex="-1"' : ""}>${esc(title)}</h${level}><p>${esc(body)}</p>${action}</div>`;

async function renderRecord() {
  const { tab, key } = state;
  const label = VIEWS[tab].label;
  // Data that is already here shows at once, without a flash of "Loading…".
  const waiting = setTimeout(() => { if (state.tab === tab && state.key === key) show(`${crumbs(tab, key)}<p class="loading" role="status">Loading…</p>`, true); }, 120);
  const hasStats = tab === "items" || tab === "blueprints", hasLoot = hasStats || tab === "entities" || tab === "prefabs";
  const [records, , stats, loot, recyclers, raid, arsenal, shops] = await Promise.all([load(tab), core, hasStats ? atlas("stats", {}) : {}, hasLoot ? load("loot").catch(() => []) : [], hasStats ? atlas("recyclers", {}) : {}, hasStats ? atlas("raid", {}) : {}, hasStats ? atlas("arsenal", {}) : {}, hasStats ? atlas("shops", []) : []]).finally(() => clearTimeout(waiting));
  lookup.recyclers = recyclers;
  lookup.raid = raid;
  lookup.arsenal = arsenal;
  lookup.shops = shops;
  if (state.tab !== tab || state.key !== key) return;
  const record = records.find((r) => keyOf(tab, r) === key);
  if (!record && tab === "entities") {
    // Item prefab links point at entities; some of those paths only exist in the prefab list.
    if ((await load("prefabs")).some((r) => r.Path === key)) { location.replace(link("prefabs", key)); return; }
    if (state.tab !== tab || state.key !== key) return;
  }
  const similar = !record && records.find((r) => String(keyOf(tab, r)).toLowerCase() === key.toLowerCase());
  if (similar) { location.replace(link(tab, keyOf(tab, similar))); return; }
  if (!record) {
    show(crumbs(tab, "Not found") + message("Record not found", `"${key}" is not in the current ${label.toLowerCase()} data. It may have been removed from the game.`, `<a class="action" href="#${tab}">Browse ${esc(label.toLowerCase())}</a>`, 1));
    $("#app h1").focus({ preventScroll: true });
    document.title = `Not found · ${label} · ${SITE}`;
    $("#announce").textContent = "Record not found";
    return;
  }
  describe(tab, [record]);
  show(tab === "items" ? itemDetail(record, tab, stats[key], loot)
    : tab === "blueprints" ? itemDetail(lookup.items.get(key) ?? record.Item, tab, stats[key], loot)
    : tab === "loot" ? lootDetail(record)
    : tab === "monuments" ? monumentDetail(record)
    : tab === "entities" || tab === "prefabs" ? prefabDetail(record, tab, loot)
    : consoleDetail(record, tab));
  document.title = `${search.get(record).title} · ${SITE}`;
  // The heading takes focus, so keyboard and screen-reader users start at the record.
  $("#app h1").focus({ preventScroll: true });
}

// ---------- lists ----------

const describePrefab = (r) => {
  const parts = r.Components ?? [];
  return [...parts.slice(0, 2).map((name) => [name]), ...(parts.length > 2 ? [[`+${parts.length - 2}`]] : [])];
};
const shortTime = (bp) => `${bp.WorkbenchLevelRequired ? `Workbench ${bp.WorkbenchLevelRequired}` : "No workbench"} · ${duration(bp.Time)}`;
const CARDS = {
  items: (r) => ({ code: r.ShortName, line: r.Description, pills: [...(r.Rarity ? [[rarityName(r.Rarity), `rarity-${r.Rarity}`]] : []), [categoryName(r.Category)], ...(r.Hidden ? [["Hidden", "warn"]] : [])] }),
  blueprints: (r) => ({ code: r.Item.ShortName, line: r.Ingredients.map((g) => `${num(g.Amount)} ${g.Item.DisplayName}`).join(", "), pills: [[shortTime(r)]] }),
  entities: (r) => ({ code: r.ID, path: folderOf(r.Path), pills: describePrefab(r) }),
  loot: (r) => ({
    code: r.name, path: folderOf(r.path), strip: r.drops.slice(0, 7).map((d) => d.item),
    pills: [[r.drops.length === 1 ? "1 drop" : `${num(r.drops.length)} drops`], ...(r.scrap ? [[`${num(r.scrap)} scrap`]] : [])],
  }),
  prefabs: (r) => ({ code: r.ID, path: folderOf(r.Path), pills: describePrefab(r) }),
};
const COLUMNS = {
  monuments: ["Monument", "What's there", "Type", "Size"],
  convars: ["ConVar", "Description", "Type", "Default"],
  commands: ["Command", "Description", "Runs on"],
};
function entry(tab, record) {
  const key = keyOf(tab, record), { title } = search.get(record), view = VIEWS[tab];
  const open = `href="${link(tab, key)}" data-key="${esc(key)}"`;
  const badge = VIEWS[tab].filters[0].options.some(([id]) => id === "new") || tab === "entities" ? freshPill(tab, record) : null;
  if (tab === "monuments") {
    return `<a class="entry line" ${open}><span class="who"><b class="plain">${esc(title)}</b><code>${breakable(record.prefab)}</code></span><span class="pills">${record.contents.map(contentPill).join("")}</span><span class="type">${esc(record.type)}${record.tier ? `<small>${esc(record.tier)}</small>` : ""}</span><span class="value">${esc((record.size ?? "—").replace(" x ", " × "))}</span></a>`;
  }
  if (COLUMNS[tab]) {
    const cells = tab === "convars"
      ? `<span class="type">${esc(record.Type ?? "")}</span><span class="value"><code>${record.DefaultValue == null || record.DefaultValue === "" ? "—" : esc(record.DefaultValue)}</code></span>`
      : `<span class="type">${[record.Server && "Server", record.Client && "Client"].filter(Boolean).join(", ") || "—"}</span>`;
    return `<a class="entry line" ${open}><b>${breakable(title)}${badge ? pill(badge) : ""}</b><span class="help">${esc(record.Help ?? "")}</span>${cells}</a>`;
  }
  const { code, line, path, strip, pills } = CARDS[tab](record);
  const picture = view.icon?.(record);
  return `<a class="entry card" ${open} title="${esc(view.tooltip?.(record) ?? title)}">
    ${picture || view.picture ? icon(picture ?? null, "", title) : ""}
    <span class="card-text"><code>${esc(code)}</code><b>${breakable(title)}</b>${path ? `<small class="folder"><bdi>${esc(path)}</bdi></small>` : ""}${line ? `<small class="line-text">${esc(line)}</small>` : ""}
    ${strip?.length ? `<span class="strip" aria-hidden="true">${strip.map((name) => icon(name, "sm")).join("")}</span>` : ""}
    <span class="pills">${[badge, ...pills].filter(Boolean).map(pill).join("")}</span></span></a>`;
}

function filterBar(tab) {
  const option = (value, label, current) => `<option value="${esc(value)}" ${current === value ? "selected" : ""}>${esc(label)}</option>`;
  return VIEWS[tab].filters.map((filter) =>
    `<select data-filter="${filter.id}" aria-label="${esc(filter.label)}">${filter.options.map(([value, label]) => option(value, label, state.filters[filter.id] ?? "")).join("")}</select>`).join("")
    + `<select data-sort aria-label="Sort">${SORTS.map(([value, label]) => option(value, label, state.sort)).join("")}</select>`;
}

async function renderList() {
  const { tab } = state, view = VIEWS[tab], name = view.noun ?? view.label.toLowerCase();
  const table = COLUMNS[tab];
  show(`
    <div class="list-head"><h1>${view.label}</h1><p id="recent">${esc(view.help)}</p></div>
    <div class="toolbar">
      <label class="search">${SEARCH_ICON}<input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="Search ${name}…" aria-label="Search ${name}" value="${esc(state.q)}"><kbd aria-hidden="true">/</kbd></label>
      <div class="filters">${filterBar(tab)}</div>
      <p class="count" id="count" role="status" aria-atomic="true">Loading…</p>
    </div>
    ${table ? `<div class="line line-head ${tab}" aria-hidden="true">${table.map((label) => `<span>${label}</span>`).join("")}</div>` : ""}
    <div id="results" class="${table ? `lines ${tab}` : "cards"}" tabindex="-1"></div>
    <div id="more" class="more" hidden><button type="button" class="action" data-more>Show more</button></div>`, true);
  document.title = `${view.label} · ${SITE}`;
  const [records, , log] = await Promise.all([load(tab), core, fetchJson("data/changelog.json", []).catch(() => [])]);
  if (state.tab !== tab || state.key != null) return;
  $("#app").removeAttribute("aria-busy");
  describe(tab, records);
  const latest = log.find((e) => e.dataset === tab), since = recent[tab];
  if (timeline.wipe && since?.fresh.size) {
    const some = (id, size, word) => size && `<a href="#${tab}?${VIEWS[tab].filters[0].id}=${id}">${num(size)} ${word}</a>`;
    $("#recent").innerHTML = `${[some("new", since.fresh.size, "new"), some("updated", since.updated.size, "updated")].filter(Boolean).join(", ")} since the ${esc(shortDay(timeline.wipe))} wipe`;
  } else if (latest) {
    const { added, changed, removed } = latest.totals;
    const parts = [added && `${num(added)} new`, changed && `${num(changed)} updated`, removed && `${num(removed)} removed`].filter(Boolean);
    $("#recent").innerHTML = `<a href="#synclog">${parts.join(", ")} on ${esc(day(latest.at))}</a>`;
  }
  const memory = listMemory.get(location.hash);
  fillList(records, memory?.shown);
  if (restoring && memory) {
    window.scrollTo(0, memory.y);
    const row = memory.key && $(`#results [data-key="${CSS.escape(memory.key)}"]`);
    row?.focus({ preventScroll: true });
  }
}

function fillList(records, shown = BATCH) {
  const { tab } = state, name = VIEWS[tab].noun ?? VIEWS[tab].label.toLowerCase();
  const found = matches(tab, records, state);
  listing = { tab, records, found, shown: 0 };
  lastList[tab] = location.hash;
  markNav();
  const better = !found.length && state.q && ["items", "blueprints", "loot"].includes(tab) ? suggestion(state.q) : null;
  const count = found.length === records.length ? `${num(records.length)} ${name}` : `${num(found.length)} of ${num(records.length)} ${name}`;
  if ($("#count").textContent !== count) $("#count").textContent = count; // status region: don't re-announce the same text
  $("#results").innerHTML = found.length ? "" : `<div class="message"><h2>No matching ${name}</h2><p>${better ? `Did you mean <a href="${esc(listHash(tab, { ...state, q: better }))}">${esc(better)}</a>?` : "Try fewer words or clear the filters."}</p><button type="button" class="action" data-clear>Clear search and filters</button></div>`;
  addBatch(Math.max(shown, BATCH));
}
function addBatch(size = BATCH) {
  const { tab, found, shown } = listing;
  const results = $("#results");
  if (!results || !found.length) { if ($("#more")) $("#more").hidden = true; return; }
  results.insertAdjacentHTML("beforeend", found.slice(shown, shown + size).map((record) => entry(tab, record)).join(""));
  listing.shown = Math.min(found.length, shown + size);
  const left = found.length - listing.shown;
  $("#more").hidden = !left;
  $("#more button").textContent = left > BATCH ? `Show ${BATCH} more of ${num(left)}` : left === 1 ? "Show the last one" : `Show the last ${num(left)}`;
  // Re-observe so a tall window that still shows the button keeps filling.
  nearEnd.disconnect();
  if (left && listing.shown < BATCH * AUTO_BATCHES) nearEnd.observe($("#more"));
}
const nearEnd = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) addBatch(); }, { rootMargin: "600px" });

function applyList() {
  history.replaceState(null, "", listHash(state.tab, state)); // no history entry per keystroke
  if (listing.tab !== state.tab) return; // still loading: the first fill reads the new state
  window.scrollTo(0, 0);
  fillList(listing.records);
}

// ---------- home & search everywhere ----------

const SEARCHED = ["items", "monuments", "loot", "entities", "convars", "commands"]; // blueprints repeat items; prefabs get their own link
const SEARCH_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>';

function syncGroups(log) {
  const groups = new Map();
  for (const entry of log) groups.set(entry.at, [...(groups.get(entry.at) ?? []), entry]);
  return [...groups];
}
const deltas = ({ added, changed, removed }) => `<span class="deltas"><span class="added"><span class="sr-only">Added </span>+${num(added)}</span> <span class="changed"><span class="sr-only">Changed </span>~${num(changed)}</span> <span class="removed"><span class="sr-only">Removed </span>−${num(removed)}</span></span>`;

async function renderHome() {
  document.title = SITE;
  show(`
    <section class="home">
      <img class="mark" src="assets/logo.svg" alt="" width="72" height="72">
      <h1>Seriously Rusted?</h1>
      <p>Every item, loot table, monument, prefab and console command in Rust, kept up to date from the game's own server files.</p>
      <div class="finder">
        <label class="search">${SEARCH_ICON}<input id="q" type="search" role="combobox" aria-expanded="false" aria-controls="hits" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search items, loot, convars…" aria-label="Search everything"><kbd aria-hidden="true">/</kbd></label>
        <div id="hits" class="hits" role="listbox" aria-label="Search results" hidden></div>
      </div>
      <nav class="counts" aria-label="Browse data">${Object.entries(VIEWS).map(([name, view]) => `<a href="#${name}"><b data-count="${name}">–</b><span>${view.label}</span></a>`).join("")}</nav>
      <div id="latest"></div>
    </section>`);
  if (state.q) {
    $("#q").value = state.q;
    if (restoring) $("#q").focus({ preventScroll: true }); // opens the results as well
    else renderHits();
  }
  const [meta, log, ahead, versions] = await Promise.all([fetchJson("data/metadata.json"), fetchJson("data/changelog.json", []), atlas("branches", null), loadVersions(), core]);
  if (state.tab !== "home") return;
  document.querySelectorAll("[data-count]").forEach((el) => {
    const { count: name } = el.dataset;
    if (LOADERS[name]) load(name).then((records) => { el.textContent = num(records.length); }, () => {});
    else el.textContent = num(meta.datasets[name].count);
  });
  if (timeline.wipe) { renderHomeUpdates(ahead, versions); return; }
  const [latest] = syncGroups(log);
  if (!latest) return;
  const [at, entries] = latest;
  const fresh = (entries.find((e) => e.dataset === "items")?.added ?? []).filter((name) => lookup.items.has(name)).slice(0, 6);
  $("#latest").innerHTML = `
    <section class="latest">
      <div class="latest-head"><h2>Latest changes</h2><span>${esc(day(at))}</span><a href="#synclog">All changes</a></div>
      <ul>${entries.map((e) => `<li><a href="#${e.dataset}">${VIEWS[e.dataset].label}</a>${deltas(e.totals)}</li>`).join("")}</ul>
      ${fresh.length ? `<h3>New items</h3>${chipGrid(fresh)}` : ""}
    </section>`;
}

/** What the last forced wipe brought, when the next one is, and what the test branches hold. */
function renderHomeUpdates(ahead, versions) {
  const builds = [["Rust server", versions?.rust?.[0]?.build, versions?.rust?.[0]?.updated], ["Oxide", versions?.oxide?.[0]?.version, versions?.oxide?.[0]?.released], ["Carbon", versions?.carbon?.[0]?.version, versions?.carbon?.[0]?.released]].filter(([, version]) => version);
  const releases = timeline.releases.filter((r) => r.date >= timeline.wipe);
  const items = releases.flatMap((r) => r.items);
  const next = nextWipe(new Date());
  const coming = ahead ? comingBranches(ahead).filter((b) => changeCount(b.changes)) : [];
  $("#latest").innerHTML = `
    <div class="tiles">
      <a class="tile" href="#changes"><small>Since the ${esc(shortDay(timeline.wipe))} wipe</small><b>${count(releases.reduce((sum, r) => sum + additions(r), 0), "addition")}</b><span>${count(items.length, "item")}, ${count(releases.reduce((sum, r) => sum + r.convars.length + r.commands.length, 0), "console entry", "console entries")}</span></a>
      <a class="tile" href="#changes"><small>Next forced wipe</small><b>${esc(plainDay(next))}</b><span>${esc(until(next))}</span></a>
      <a class="tile" href="#upcoming"><small>Coming next</small><b>${coming.length ? count(Math.max(...coming.map((b) => changeCount(b.changes))), "change") : "Nothing new yet"}</b><span>${!ahead?.branches.length ? "Test branches not compared yet" : coming.length ? `on ${esc(coming[0].id)}${coming.length > 1 ? ` and ${num(coming.length - 1)} more` : ""}` : "Test branches match the live game"}</span></a>
    </div>
    ${builds.length ? `<div class="tiles builds">${builds.map(([name, version, at]) => `<a class="tile" href="#versions"><small>${name}</small><b class="mono">${esc(version)}</b><span>${esc(ago(at))}</span></a>`).join("")}</div>` : ""}
    ${items.length ? `<section class="latest"><div class="latest-head"><h2>New items</h2><span>since ${esc(shortDay(timeline.wipe))}</span><a href="#items?show=new">All new items</a></div>${chipGrid(items.slice(0, 12))}</section>` : ""}`;
}

let hitRun = 0;
async function renderHits() {
  const run = ++hitRun, box = $("#hits"), q = $("#q").value.trim();
  if (!q) { closeHits(); return; }
  let lists;
  const waiting = setTimeout(() => {
    if (run !== hitRun || !box.isConnected) return;
    box.innerHTML = '<p class="note">Searching…</p>';
    box.hidden = false;
    $("#announce").textContent = "Searching…";
  }, 150);
  try { [lists] = await Promise.all([Promise.all(SEARCHED.map(load)), core]).finally(() => clearTimeout(waiting)); } catch (error) {
    if (run === hitRun && box.isConnected) { box.innerHTML = loadError(error); box.hidden = false; }
    return;
  }
  if (run !== hitRun || !box.isConnected) return;
  let n = 0;
  const option = (href, html, css = "") => `<a role="option" aria-selected="false" id="hit-${n++}" tabindex="-1" class="hit ${css}" href="${esc(href)}">${html}</a>`;
  const query = { ...fresh(), q };
  let total = 0;
  const groups = SEARCHED.map((tab, i) => {
    const found = matches(tab, describe(tab, lists[i]), query);
    if (!found.length) return "";
    total += found.length;
    const view = VIEWS[tab];
    return `<div role="group" aria-label="${view.label}"><div class="hit-head" aria-hidden="true">${view.label}</div>${found.slice(0, 4).map((record) => {
      const { title, sub: listSub } = search.get(record), sub = view.hitSub?.(record) ?? listSub, short = view.icon?.(record);
      return option(link(tab, keyOf(tab, record)), `${short ? icon(short, "sm", title) : ""}<span><b>${mark(title, q)}</b><small>${mark(sub, q)}</small></span>`);
    }).join("")}${found.length > 4 ? option(listHash(tab, query), `View all ${num(found.length)} ${view.label.toLowerCase()}`, "all") : ""}</div>`;
  }).join("");
  const better = total ? null : suggestion(q);
  box.innerHTML = (groups || `<p class="note">Nothing in items, loot, monuments, entities or console entries matches "${esc(q)}".</p>`)
    + (better ? option(listHash("items", { ...fresh(), q: better }), `Did you mean "${esc(better)}"?`, "all") : "")
    + option(listHash("prefabs", query), `Search all prefabs for "${esc(q)}"`, "all");
  $("#announce").textContent = total ? `${count(total, "result")}. Use the arrow keys to choose one.` : "No results.";
  box.hidden = false;
  box.scrollTop = 0;
  $("#q").setAttribute("aria-expanded", "true");
  $("#q").removeAttribute("aria-activedescendant");
}
function mark(value, q) {
  const words = q.split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return String(value).split(new RegExp(`(${words.join("|")})`, "gi")).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join("");
}
function closeHits() {
  hitRun++;
  const box = $("#hits");
  if (!box) return;
  box.hidden = true;
  $("#q").setAttribute("aria-expanded", "false");
  $("#q").removeAttribute("aria-activedescendant");
}
function moveHit(step) {
  const hits = [...document.querySelectorAll("#hits .hit")];
  if (!hits.length) return;
  const at = hits.findIndex((hit) => hit.getAttribute("aria-selected") === "true");
  const next = hits[at < 0 ? (step > 0 ? 0 : hits.length - 1) : (at + step + hits.length) % hits.length];
  hits.forEach((hit) => hit.setAttribute("aria-selected", String(hit === next)));
  $("#q").setAttribute("aria-activedescendant", next.id);
  next.scrollIntoView({ block: "nearest" });
}

// ---------- standalone pages ----------

const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
// Release dates are plain "YYYY-MM-DD" values: format them in UTC so they never shift by a day.
const plainDay = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDay = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
function until(date) {
  const days = Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.now()) / 864e5);
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(Math.max(0, days), "day");
}
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 60 * 48) return format.format(-Math.round(minutes / 60), "hour");
  return format.format(-Math.round(minutes / 1440), "day");
}

const sumTotals = (entries) => entries.reduce((sum, { totals }) => ({ added: sum.added + totals.added, changed: sum.changed + totals.changed, removed: sum.removed + totals.removed }), { added: 0, changed: 0, removed: 0 });

const updateTabs = () => `<nav class="subtabs" aria-label="Updates">${UPDATE_PAGES.map((id) => `<a href="#${id}"${id === state.tab ? ' aria-current="page"' : ""}>${id === "changes" ? "Released" : PAGES[id]}</a>`).join("")}</nav>`;
const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const additions = (r) => r.items.length + r.entities.length + r.convars.length + r.commands.length;
const changeCount = (changes) => Object.values(changes).reduce((sum, c) => sum + c.added.length + c.removed.length + c.changed.length, 0);
/** Branches built after the live game: these preview the next update. */
const comingBranches = (data) => data.branches.filter((b) => b.updated > data.updated);
/** Rust is moving from Unity to the Ferrite engine; builds of both are around meanwhile. */
const engineLabel = (engine) => (engine ? pill(engine === "ferrite" ? ["Rust Ferrite", "info"] : ["Rust Unity", ""]) : "");
/** Branches on one engine that change exactly the same things are shown once, under all their names. */
function groupBranches(branches, engines = {}) {
  const groups = new Map();
  for (const b of branches) {
    const id = `${engines[b.id]} ${changeCount(b.changes) ? JSON.stringify(b.changes) : "same"}`;
    if (groups.has(id)) groups.get(id).push(b); else groups.set(id, [b]);
  }
  return [...groups.values()];
}
const LONG = 60; // names shown before "Show all"
function nameList(label, tone, rows) {
  if (!rows.length) return "";
  const html = (list) => list.map(([href, name, note]) => (href ? `<a href="${href}">` : "<span>") + esc(name) + (note ? ` <i>${note}</i>` : "") + (href ? "</a>" : "</span>")).join("");
  return `<div class="change-list"><h3 class="${tone}">${esc(label)} <small>${num(rows.length)}</small></h3><div class="tags">${html(rows.slice(0, LONG))}</div>${rows.length > LONG
    ? `<details class="rest"><summary>Show ${num(rows.length - LONG)} more</summary><div class="tags">${html(rows.slice(LONG))}</div></details>` : ""}</div>`;
}

/** Additions per release on a time axis. Heights use a log scale so small patches stay visible next to wipes. */
function releaseChart() {
  const list = [...timeline.releases].reverse();
  const first = Date.parse(list[0].date), last = Date.parse(list.at(-1).date), span = last - first || 1;
  const top = Math.log10(Math.max(...list.map(additions)) + 1);
  const at = (time) => (1.5 + ((time - first) / span) * 97).toFixed(2);
  const gap = (a, b) => (list[a] && list[b] ? (at(Date.parse(list[b].date)) - at(Date.parse(list[a].date))).toFixed(2) : 100); // to the neighbour, so hit areas never overlap
  const months = [];
  for (const d = new Date(first); d.getTime() <= last; d.setUTCMonth(d.getUTCMonth() + 1, 1)) months.push(new Date(d));
  return `<div class="chart" role="group" aria-label="Additions per release"><div class="bars-axis">${list.map((r, i) =>
    `<a class="bar ${r.wipe ? "wipe" : ""}" href="#changes" data-release="${r.date}" tabindex="${i === list.length - 1 ? 0 : -1}" style="left:${at(Date.parse(r.date))}%;--before:${gap(i - 1, i)};--after:${gap(i, i + 1)};height:${((Math.log10(additions(r) + 1) / top) * 100).toFixed(1)}%" aria-label="${esc(plainDay(r.date))}: ${count(additions(r), "addition")}" title="${esc(plainDay(r.date))}: ${count(additions(r), "addition")}"></a>`).join("")}</div>
    <div class="months" aria-hidden="true">${months.map((d, i) => (i === 0 && months[1] && Number(at(months[1].getTime())) < 8 ? "" : `<span style="left:${at(d.getTime())}%">${esc(d.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }))}</span>`)).join("")}</div>
    <p class="legend"><span class="wipe">Forced wipe</span><span>Other patch</span><em>Records added, log scale</em></p></div>`;
}

const contents = (r) => [
  r.items.length && count(r.items.length, "item"),
  r.entities.length && count(r.entities.length, "entity", "entities"),
  r.convars.length && count(r.convars.length, "convar"),
  r.commands.length && count(r.commands.length, "command"),
].filter(Boolean).join(", ");
async function renderReleases() {
  await core;
  if (state.tab !== "changes") return;
  if (!timeline.releases.length) { show(`<div class="page">${updateTabs()}${message("No release history yet", "The sync log still lists every change to the data.", '<a class="action" href="#synclog">Open the sync log</a>')}</div>`); return; }
  const next = nextWipe(new Date());
  show(`<div class="page">
    <div class="page-head"><h1>Updates</h1><p>What each game update added since ${esc(plainDay(timeline.start))}. Next forced wipe: <b>${esc(plainDay(next))}</b>, ${esc(until(next))}.</p></div>
    ${updateTabs()}
    ${releaseChart()}
    ${timeline.releases.map((r, i) => `
      <details class="release" id="release-${r.date}" ${i < 2 ? "open" : ""}>
        <summary class="release-head"><h2>${esc(plainDay(r.date))}</h2>${r.wipe ? pill(["Forced wipe", "new"]) : ""}<small>${contents(r)}</small><span class="added">+${num(additions(r))}</span></summary>
        ${r.items.length ? `<h3>Items <small>${num(r.items.length)}</small></h3>${chipGrid(r.items)}` : ""}
        ${nameList("Entities", "", r.entities.map(([name, path]) => [path && link("entities", path), name]))}
        ${nameList("ConVars", "", r.convars.map((name) => [link("convars", name), name]))}
        ${nameList("Commands", "", r.commands.map((name) => [link("commands", name), name]))}
      </details>`).join("")}</div>`);
}

const shownValue = (v) => (v === null || v === "" ? "none" : String(v).length > 60 ? `${String(v).slice(0, 60)}…` : String(v));
async function renderUpcoming() {
  const [data] = await Promise.all([atlas("branches", null), core]);
  if (state.tab !== "upcoming") return;
  const head = `<div class="page-head"><h1>Coming next</h1><p>What the game's test branches change compared with the live game. Anything here can still change or be dropped before release.</p></div>${updateTabs()}`;
  if (!data?.branches.length) { show(`<div class="page">${head}${message("Test branches haven't been compared yet", "This fills in after the next data update.")}</div>`); return; }
  const known = (tab, key) => (tab === "items" ? lookup.items.has(key) : false);
  const branch = (group) => {
    const [b] = group;
    const { items, entities, commands } = b.changes, total = changeCount(b.changes);
    const fields = (c) => Object.entries(c.fields).map(([f, [from, to]]) => `${esc(f)}: ${esc(shownValue(from))} → ${esc(shownValue(to))}`).join(", ");
    return `<section class="release"><div class="release-head"><h2 class="mono">${group.map((x) => esc(x.id)).join(", ")}</h2>${engineLabel(data.engines?.[b.id])}<small>${group.length > 1 ? "latest " : ""}built ${esc(ago(b.updated))}</small>${total ? deltas({
      added: items.added.length + entities.added.length + commands.added.length,
      changed: items.changed.length + commands.changed.length,
      removed: items.removed.length + entities.removed.length + commands.removed.length }) : `<span class="note">${b.updated > data.updated ? "Matches the live game" : "Nothing extra"}</span>`}</div>
      ${items.added.length ? `<h3>New items <small>${num(items.added.length)}</small></h3><div class="chips">${items.added.map((i) => `<div class="chip">${icon(i.key, "", i.name)}<span><b>${esc(i.name || i.key)}</b><small>${esc(i.key)}</small></span></div>`).join("")}</div>` : ""}
      ${nameList("Changed items", "changed", items.changed.map((c) => [known("items", c.key) && link("items", c.key), c.name || c.key, fields(c)]))}
      ${nameList("Removed items", "removed", items.removed.map((i) => [known("items", i.key) && link("items", i.key), i.name || i.key]))}
      ${nameList("New entities", "added", entities.added.map((e) => [null, e.key]))}
      ${nameList("Removed entities", "removed", entities.removed.map((e) => [null, e.key]))}
      ${nameList("New console entries", "added", commands.added.map((c) => [null, c.key, c.value != null && c.value !== "" ? esc(shownValue(c.value)) : ""]))}
      ${nameList("Changed console entries", "changed", commands.changed.map((c) => [link(c.type === "cmd" ? "commands" : "convars", c.key), c.key, fields(c)]))}
      ${nameList("Removed console entries", "removed", commands.removed.map((c) => [link(c.type === "cmd" ? "commands" : "convars", c.key), c.key]))}</section>`;
  };
  const coming = comingBranches(data).sort((a, b) => changeCount(b.changes) - changeCount(a.changes)), older = data.branches.filter((b) => !coming.includes(b));
  const unreadable = data.unreadable ?? [];
  show(`<div class="page">${head}
    ${unreadable.length ? `<p class="note">Not compared: <code>${unreadable.map(esc).join("</code>, <code>")}</code>. These builds run on Rust's new engine, which stores its files in a different format.</p>` : ""}
    ${groupBranches(coming, data.engines).map(branch).join("") || message("Nothing newer than the live game", "No test branch has been built since the last public update.")}
    ${older.length ? `<details class="older" open><summary>Older test branches (${num(older.length)})</summary><p class="note">Built before the live game. Only what they have and the live game doesn't is shown: it may be unreleased, or may since have been removed.</p>${groupBranches(older, data.engines).map(branch).join("")}</details>` : ""}</div>`);
}

const loadVersions = () => fetchJson("data/versions.json", null).catch(() => null);
/** Rust updates often need a new Oxide or Carbon release, so say which came last. */
function modStatus(rust, released) {
  if (!rust || !released) return "";
  return pill(released >= rust.updated ? ["Released after this Rust build", "ok"] : ["No release since this Rust build", "warn"]);
}
async function renderVersions() {
  const [versions, ahead] = await Promise.all([loadVersions(), atlas("branches", null)]);
  if (state.tab !== "versions") return;
  const engine = (id) => engineLabel(ahead?.engines?.[id]);
  const head = `<div class="page-head"><h1>Versions</h1><p>Current builds of the Rust server, Oxide and Carbon. A small Rust patch doesn't always need a new Oxide or Carbon release.</p></div>${updateTabs()}`;
  if (!versions) { show(`<div class="page">${head}${message("Version data isn't available", "It will come back with the next sync.")}</div>`); return; }
  const [live, ...branches] = versions.rust ?? [], [oxide, ...olderOxide] = versions.oxide ?? [], [carbon, ...previews] = versions.carbon ?? [];
  const main = (name, version, at, note, status, url) => `<section class="panel version"><h2>${name}</h2><b class="mono">${esc(version)}</b><p>${esc(note)} <time datetime="${esc(at)}" title="${esc(when(at))}">${esc(ago(at))}</time></p>${status}<div class="version-actions">${copyButton("Copy version", version, false, `Copy ${name} version`)}${url ? `<a class="action" href="${esc(url)}" target="_blank" rel="noopener" aria-label="${name} release on GitHub (new tab)">Release</a>` : ""}</div></section>`;
  const table = (title, note, rows) => (rows.length ? `<section class="panel"><h2>${title}</h2><p class="note">${note}</p>${rows.map(([name, version, at, url, label = ""]) => `<div class="kv"><span>${esc(name)} ${label}</span><b>${url ? `<a class="mono" href="${esc(url)}" target="_blank" rel="noopener" aria-label="${esc(name)} ${esc(version)} on GitHub (new tab)">${esc(version)}</a>` : `<span class="mono">${esc(version)}</span>`} <i title="${esc(when(at))}">${esc(ago(at))}</i></b></div>`).join("")}</section>` : "");
  const oldest = Object.values(versions.checked).filter(Boolean).sort()[0];
  show(`<div class="page">${head}
    <div class="versions">
      ${live ? main("Rust server", live.build, live.updated, "Live build, updated", engine("public") || pill(["Steam build ID"])) : ""}
      ${oxide ? main("Oxide", oxide.version, oxide.released, "Released", modStatus(live, oxide.released), oxide.url) : ""}
      ${carbon ? main("Carbon", carbon.version, carbon.released, "Production build, released", modStatus(live, carbon.released), carbon.url) : ""}
    </div>
    ${table("Rust test branches", "Steam build IDs of the server's other branches.", branches.map((b) => [b.id, b.build, b.updated, undefined, engine(b.id)]))}
    ${table("Carbon preview builds", "For test servers. Ferrite builds are for Rust's .NET 11 server.", previews.map((b) => [b.name, b.version, b.released, b.url]))}
    ${table("Earlier Oxide releases", "With the Rust version each one was patched for, where its notes say so.", olderOxide.map((r) => [r.rust ? `For Rust ${r.rust}` : "Release", r.version, r.released, r.url]))}
    ${oldest ? `<p class="note">Checked ${esc(ago(oldest))}. Also available as <a href="data/versions.json">data/versions.json</a>.</p>` : ""}</div>`);
}

async function renderSyncLog() {
  const log = await fetchJson("data/changelog.json", []);
  if (state.tab !== "synclog") return;
  const list = (label, tone, entry, keys, total) => {
    if (!total) return "";
    const more = total - keys.length;
    return `<div class="change-list"><h4 class="${tone}">${label} ${num(total)}</h4><div class="tags">${keys.map((k) => {
      const key = k.key ?? k;
      // Newer changelog entries carry [old, new] for short scalar fields.
      const shown = (v) => (v === null ? "none" : String(v));
      const fields = k.fields?.length ? ` <i>${k.fields.map((f) => k.values?.[f]
        ? `${esc(f)}: ${esc(shown(k.values[f][0]))} → ${esc(shown(k.values[f][1]))}`
        : esc(f)).join(", ")}</i>` : "";
      return tone === "removed" ? `<span>${esc(key)}</span>` : `<a href="${link(entry.dataset, key)}">${esc(key)}${fields}</a>`;
    }).join("")}${more > 0 ? `<span class="more">+${num(more)} more</span>` : ""}</div></div>`;
  };
  $("#app").innerHTML = `<div class="page">
    <div class="page-head"><h1>Sync log</h1><p>What each game update added, removed or modified in the data, newest first. Changed records list the fields that moved. Until 18 December 2026 the data came from another source with fewer prefabs and console entries, so counts are higher after that date. What that update added is not listed here, but it is under <a href="#changes">Released</a>.</p></div>
    ${updateTabs()}
    ${syncGroups(log).map(([at, entries], index) => `
      <details class="change" ${index === 0 ? "open" : ""}>
        <summary><h2>${esc(when(at))}</h2><small>${esc(ago(at))}</small>${deltas(sumTotals(entries))}</summary>
        ${entries.map((entry) => `
          <section>
            <h3><a href="#${entry.dataset}">${esc(VIEWS[entry.dataset]?.label ?? entry.dataset)}</a>
              <small>${num(entry.before)} → ${num(entry.after)} records</small></h3>
            ${list("Added", "added", entry, entry.added, entry.totals.added)}
            ${list("Removed", "removed", entry, entry.removed, entry.totals.removed)}
            ${list("Changed", "changed", entry, entry.changed, entry.totals.changed)}
          </section>`).join("")}
      </details>`).join("") || message("No changes recorded yet", "Entries appear here the next time the game data changes.")}</div>`;
}

async function renderApi() {
  const base = new URL(".", location.href).href;
  const meta = await fetchJson("data/metadata.json", {});
  if (state.tab !== "api") return;
  // checked_at is stamped by the same deploy step that generates api/v1, so no probe request is needed.
  const built = Boolean(meta.checked_at);
  const row = (path, description, example = path) => `
    <tr><td><code>${esc(path)}</code><small>${esc(description)}</small></td>
    <td class="nowrap"><a class="action" href="${esc(example)}" target="_blank" rel="noopener" aria-label="Open ${esc(example)} (new tab)">Open</a> ${copyButton("Copy URL", base + example, false, `Copy URL for ${example}`)}</td></tr>`;
  $("#app").innerHTML = `<div class="page">
    <div class="page-head"><h1>JSON API</h1>
      <p>Everything on this site is plain JSON: no key, no rate limit of our own, CORS enabled. Base URL: <code>${esc(base)}</code></p></div>
    ${built ? "" : '<p class="note banner">The <code>api/v1</code> files are generated when the site is deployed, so they are not available in this local preview.</p>'}
    <div class="panel"><h2>Lookup endpoints</h2><table class="api">
      ${row("api/v1/index.json", "Endpoint directory, enum names and record counts.")}
      ${row("api/v1/items.json", "Compact item list: ID, shortname, name, category and picture URL.")}
      ${row("api/v1/items/{shortname}.json", "One item with picture, blueprint, items crafted from it and skins.", "api/v1/items/rifle.ak.json")}
      ${row("api/v1/items/by-id.json", "Item ID → shortname map.")}
      ${row("api/v1/blueprints.json", "Blueprints with ingredients as shortname references (about a fifth of the raw size).")}
    </table></div>
    <div class="panel"><h2>Raw datasets</h2><table class="api">
      ${DATASETS.map((name) => row(`data/current/${name}.json`, `${num(meta.datasets?.[name]?.count ?? 0)} records. Last changed ${meta.datasets?.[name]?.changed_at ? when(meta.datasets[name].changed_at) : "unknown"}.`)).join("")}
      ${row("data/metadata.json", "Counts, SHA-256 hashes and change timestamps. Poll this to detect updates cheaply.")}
      ${row("data/versions.json", "Current Rust server, Oxide and Carbon versions with release dates.")}
      ${row("data/changelog.json", "Records added, removed and changed by each sync.")}
      ${row("data/images.json", "Where each item's picture comes from, and which items have none.")}
    </table></div>
    <div class="panel"><h2>Loot, stats and updates</h2><table class="api">
      ${row("data/atlas/loot.json", "Loot containers with every drop, its chance and amount, keyed by prefab ID.")}
      ${row("data/atlas/stats.json", "Durability, protection and consumable effects, keyed by shortname.")}
      ${row("data/atlas/timeline.json", "What each game update added, newest first.")}
      ${row("data/atlas/branches.json", "What each test branch changes compared with the live game.")}
      ${row("data/atlas/monuments.json", "Monument tiers, sizes and contents.")}
    </table></div>
    <div class="panel"><h2>Response shapes</h2><pre class="json" tabindex="0" role="region" aria-label="Response shapes">// Mirrors scripts/api.mjs. All item fields are listed in data/current/items.json.

// api/v1/items.json → ItemSummary[]
ItemSummary = { Id: number, ShortName: string, DisplayName: string, Category: number,
  CategoryName: string, Stack: number, Hidden: boolean, Image: string | null }

// api/v1/items/{shortname}.json → the full item, plus:
Item = { ...item fields (Id, ShortName, DisplayName, Description, Stack, Hidden,
         Category, Rarity, Flags, ItemMods, ItemMod_* …),
  RedirectOf: string | null,   // base item shortname when this is a skin
  CategoryName: string, RarityName: string, Image: string | null,
  Blueprint: Blueprint | null,
  UsedIn: string[],            // shortnames of items crafted from this one
  Skins: string[] }            // shortnames of skins of this item

// api/v1/items/by-id.json → { [id: string]: shortname }

// api/v1/blueprints.json → Blueprint[]
Blueprint = { Item: string, ItemId: number, CraftAmount: number, Time: number,
  WorkbenchLevelRequired: number, ResearchCost?: number | null, // scrap at a research table; null when not possible
  ScrapRequired: number, ScrapFromRecycle: number, // raw fields; the research table does not use the first
  UserCraftable: boolean, Rarity: number, NeedsSteamDLC: boolean, NeedsSteamItem: boolean,
  RequireUnlockedItem: string | null,
  Ingredients: { ShortName: string, Id: number, Amount: number }[] }

// api/v1/index.json → { name, version, generated_at, data_updated_at,
//   enums: { ItemCategory, Rarity }, endpoints, counts }</pre></div>
    <div class="panel"><h2>Example</h2><pre class="json" tabindex="0" role="region" aria-label="Example code">const item = await fetch("${esc(base)}api/v1/items/rifle.ak.json").then((r) => r.json());
console.log(item.DisplayName, item.Id, item.Image, item.Blueprint?.Ingredients);</pre></div>
    <p class="note">Source and update workflow: <a href="${REPO}" rel="noopener">${REPO.replace("https://", "")}</a></p></div>`;
}

// ---------- routing & events ----------

/** Replace the page content; `busy` marks it as still loading. */
function show(html, busy = false) {
  $("#app").innerHTML = html;
  if (busy) $("#app").setAttribute("aria-busy", "true"); else $("#app").removeAttribute("aria-busy");
}

function markNav() {
  const nav = $("#nav");
  nav.querySelectorAll("a").forEach((a) => {
    const { tab } = a.dataset, active = tab === state.tab || (tab === "changes" && UPDATE_PAGES.includes(state.tab));
    if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    // Other datasets reopen with their last search; the current one resets to the full list.
    a.setAttribute("href", (!active && lastList[tab]) || `#${tab}`);
  });
  // On narrow screens the nav scrolls sideways; keep the current page in view.
  const active = nav.querySelector("[aria-current]");
  if (active && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2 });
  else if (!active) nav.scrollTo({ left: 0 });
}

let restoring = false; // true when returning to a list (Back, breadcrumb, Escape), false when a link opened it
let followed = false; // set by a click on an ordinary in-page link just before the hash changes

async function route() {
  Object.assign(state, parseHash());
  restoring = !followed;
  followed = false;
  nearEnd.disconnect();
  listing = { tab: null, found: [], shown: 0 };
  hitRun++;
  markNav();
  $("#announce").textContent = "";
  window.scrollTo(0, 0);
  const { tab, key } = state;
  document.body.dataset.page = tab;
  try {
    if (tab === "home") await renderHome();
    else if (tab === "missing") {
      document.title = `Page not found · ${SITE}`;
      show(`<div class="message"><h1>Page not found</h1><p>There is no page at "${esc(location.hash)}". The link may be mistyped or out of date.</p><a class="action primary" href="#home">Search the site</a></div>`);
    }
    else if (PAGES[tab]) {
      document.title = `${PAGES[tab]} · ${SITE}`;
      show(`<div class="page"><div class="page-head"><h1>${PAGES[tab]}</h1><p>Loading…</p></div></div>`, true);
      await { raids: renderRaids, weapons: renderWeapons, shops: renderShops, calculators: renderCalculators, changes: renderReleases, upcoming: renderUpcoming, versions: renderVersions, synclog: renderSyncLog, api: renderApi }[tab]();
      if (state.tab === tab) $("#app").removeAttribute("aria-busy");
    } else await (key == null ? renderList() : renderRecord());
    if (state.tab === tab && state.key === key && !(VIEWS[tab] && key == null)) restorePage();
  } catch (error) {
    if (state.tab !== tab || state.key !== key) return;
    show(`<div class="page-head"><h1>${esc(VIEWS[tab]?.label ?? PAGES[tab] ?? SITE)}</h1></div>${loadError(error)}`);
  }
}

// Remember where a list was left, before the next page replaces it.
let current = location.hash;
const pageMemory = new Map(); // record or page hash -> { y, href, open }: scroll, the link followed and open sections
function restorePage() {
  const memory = restoring && pageMemory.get(location.hash);
  if (!memory) return;
  document.querySelectorAll("#app details").forEach((details, i) => { details.open = memory.open[i] ?? details.open; });
  if (memory.href) [...document.querySelectorAll("#app a")].find((a) => a.getAttribute("href") === memory.href && a.offsetParent)?.focus({ preventScroll: true });
  window.scrollTo(0, memory.y);
}
window.addEventListener("hashchange", () => {
  if (listing.tab && listing.found.length) {
    const opened = parseHash();
    listMemory.set(current, { shown: listing.shown, y: window.scrollY, key: opened.tab === listing.tab ? opened.key : null });
  } else {
    const at = document.activeElement?.closest?.("#app a[href]");
    pageMemory.set(current, { y: window.scrollY, href: at?.getAttribute("href"), open: [...document.querySelectorAll("#app details")].map((d) => d.open) });
  }
  current = location.hash;
  route();
});
history.scrollRestoration = "manual";

let typing;
document.addEventListener("input", (event) => {
  if (event.target.id !== "q") return;
  clearTimeout(typing);
  typing = setTimeout(() => {
    if (!event.target.isConnected) return;
    if (state.tab === "home") {
      // Kept in the address, so going back from a result brings the search back.
      state.q = event.target.value.trim();
      history.replaceState(null, "", listHash("home", { ...fresh(), q: state.q }));
      current = location.hash;
      renderHits();
      return;
    }
    state.q = event.target.value.trim();
    applyList();
    current = location.hash;
  }, 90);
});
document.addEventListener("change", (event) => {
  const { filter, sort } = event.target.dataset ?? {};
  if (filter) state.filters[filter] = event.target.value;
  else if (sort !== undefined) state.sort = event.target.value;
  else return;
  applyList();
  current = location.hash;
});
document.addEventListener("focusin", (event) => {
  if (event.target.id === "q" && state.tab === "home") {
    SEARCHED.forEach((name) => load(name).catch(() => {})); // warm the data while the person types
    if (event.target.value.trim()) renderHits();
  }
});

// Clipboard API first; older browsers and non-secure contexts fall back to a hidden textarea.
async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* not supported */ }
    area.remove();
    return ok;
  }
}

let toastTimer;
document.addEventListener("click", async (event) => {
  const { target } = event;
  if (!target.closest(".finder")) closeHits();
  const bar = target.closest("[data-release]");
  if (bar) {
    event.preventDefault();
    const section = document.getElementById(`release-${bar.dataset.release}`);
    section.open = true;
    section.scrollIntoView();
    section.querySelector("summary").focus({ preventScroll: true });
    return;
  }
  if (target.closest("[data-skip]")) { ($("#results .entry") ?? $("#app h1") ?? $("#app")).focus(); return; }
  if (target.closest("[data-more]")) {
    const from = listing.shown;
    addBatch();
    document.querySelectorAll("#results .entry")[from]?.focus({ preventScroll: true });
    return;
  }
  if (target.closest("[data-clear]")) {
    Object.assign(state, fresh());
    $("#q").value = "";
    $(".filters").innerHTML = filterBar(state.tab);
    applyList();
    current = location.hash;
    $("#q").focus();
    return;
  }
  if (target.closest("[data-retry]")) { retryCore(); route(); return; }
  const subtab = target.closest('[role="tab"]');
  if (subtab) { selectSubtab(subtab); return; }
  const anchor = target.closest('a[href^="#"]');
  if (anchor) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return; // opening in another tab
    followed = !anchor.hasAttribute("data-return") && anchor.getAttribute("href") !== location.hash;
    return;
  }
  const button = target.closest("[data-copy]");
  if (!button) return;
  const value = button.dataset.copy;
  const short = value.length > 60 ? value.slice(0, 60) + "…" : value;
  const ok = await copyText(value);
  $("#toast").textContent = ok ? `Copied: ${short}` : `Couldn't copy. Select ${short} and press Ctrl+C.`;
  $("#toast").classList.toggle("error", !ok);
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), ok ? 1600 : 4000);
});

document.addEventListener("keydown", (event) => {
  const { key } = event, focused = document.activeElement;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const inField = /^(INPUT|SELECT|TEXTAREA)$/.test(focused?.tagName);
  if (key === "/" && !inField) {
    event.preventDefault();
    if ($("#q")) { $("#q").focus(); $("#q").select(); }
    else { followed = true; location.hash = "#home"; window.addEventListener("hashchange", () => $("#q")?.focus(), { once: true }); }
    return;
  }
  if (focused?.id === "q" && state.tab === "home") {
    if (key === "ArrowDown" || key === "ArrowUp") { event.preventDefault(); if ($("#hits").hidden) renderHits(); else moveHit(key === "ArrowDown" ? 1 : -1); }
    else if (key === "Enter") ($('#hits .hit[aria-selected="true"]') ?? $("#hits:not([hidden]) .hit"))?.click();
    else if (key === "Escape") { event.preventDefault(); if ($("#hits").hidden) focused.value = ""; closeHits(); }
    else if (key === "Tab") closeHits();
    return;
  }
  if (focused?.id === "q" && key === "Escape") { event.preventDefault(); focused.value = ""; state.q = ""; applyList(); current = location.hash; return; }
  if (key === "Escape" && !inField && VIEWS[state.tab] && state.key != null) { location.hash = lastList[state.tab] ?? `#${state.tab}`; return; }
  if (focused?.getAttribute("role") === "tab" && /^(ArrowLeft|ArrowRight|Home|End)$/.test(key)) {
    event.preventDefault();
    const all = [...focused.parentElement.children], at = all.indexOf(focused);
    selectSubtab(key === "Home" ? all[0] : key === "End" ? all.at(-1) : all[(at + (key === "ArrowRight" ? 1 : -1) + all.length) % all.length], true);
    return;
  }
  // The chart is one Tab stop; arrow keys move between its bars.
  if (focused?.classList.contains("bar") && /^(ArrowLeft|ArrowRight|Home|End)$/.test(key)) {
    event.preventDefault();
    const bars = [...focused.parentElement.children], at = bars.indexOf(focused);
    const next = key === "Home" ? bars[0] : key === "End" ? bars.at(-1) : bars[at + (key === "ArrowRight" ? 1 : -1)];
    if (next) { focused.tabIndex = -1; next.tabIndex = 0; next.focus(); }
    return;
  }
  // Arrow keys walk the list (by row in the card grid); Down from the search box enters it.
  const row = focused?.closest?.("#results .entry");
  if (focused?.id === "q" && key === "ArrowDown") { event.preventDefault(); $("#results .entry")?.focus(); return; }
  if (!row || !/^Arrow/.test(key)) return;
  const results = $("#results"), columns = results.classList.contains("cards") ? getComputedStyle(results).gridTemplateColumns.split(" ").length : 1;
  const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: 1, ArrowLeft: -1 }[key];
  if (columns === 1 && Math.abs(step) === 1 && /Left|Right/.test(key)) return;
  event.preventDefault();
  const all = [...results.querySelectorAll(".entry")], next = all[all.indexOf(row) + step];
  if (next) next.focus();
  else if (step < 0) $("#q").focus();
});

route();
(async () => {
  try {
    const meta = await fetchJson("data/metadata.json");
    // checked_at is stamped at deploy time; a local checkout only knows the last change.
    const changed = meta.updated_at, checked = meta.checked_at ?? meta.updated_at;
    const stale = Boolean(meta.checked_at) && Date.now() - new Date(checked) > 36 * 3600 * 1000;
    $("#status").classList.toggle("stale", stale);
    $("#statusLabel").textContent = `Data changed ${ago(changed)}`;
    $("#statusMain").textContent = stale ? `Check overdue, last ${ago(checked)}` : `Checked ${ago(checked)}`;
    $("#status").title = `Last change: ${when(changed)}\nLast check for updates: ${when(checked)}`;
    const build = meta.build;
    if (Number.isInteger(build?.number)) {
      $("#build").textContent = `v1.${build.number}`;
      $("#build").title = [`Build ${build.number}`, build.commit && `commit ${build.commit}`, build.built_at && `deployed ${when(build.built_at)}`].filter(Boolean).join(" · ");
    }
  } catch {
    $("#status").classList.add("stale");
    $("#statusMain").textContent = "unavailable";
  }
})();
