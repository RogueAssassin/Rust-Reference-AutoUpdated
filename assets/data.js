import { keyOf as sharedKey, usedInIndex } from "./shared.mjs";

export const $ = (selector) => document.querySelector(selector);
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const num = (value) => Number(value).toLocaleString();
export const link = (tab, key) => `#${tab}/${encodeURIComponent(key)}`;
export const REPO = "https://github.com/RogueAssassin/Rust-Reference-AutoUpdated";

// ---------- data ----------

const cache = {};
export function fetchJson(path, fallback) {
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
export const atlas = (name, fallback) => fetchJson(`data/atlas/${name}.json`, fallback).catch(() => fallback);
const NO_TIMELINE = { start: null, wipe: null, updated: {}, releases: [] };
const sets = {};
export const LOADERS = {
  loot: async () => Object.entries(await fetchJson("data/atlas/loot.json")).map(([id, table]) => ({ id, ...table })),
  monuments: async () => (await fetchJson("data/atlas/monuments.json")).groups.flatMap((g) => g.monuments.map((m) => ({ ...m, group: g.title }))),
};
export const load = (dataset) => (sets[dataset] ??= (LOADERS[dataset]?.()
  ?? fetchJson(`data/current/${dataset}.json`)).catch((error) => { delete sets[dataset]; throw error; }));
export const keyOf = (dataset, record) => (LOADERS[dataset] ? record.id : sharedKey(dataset, record));

export let images = { fallback: [], missing: [] };
export const lookup = { items: new Map(), blueprints: new Map(), usedIn: new Map(), skins: new Map(), itemByPrefab: new Map(), recyclers: {}, raid: {}, arsenal: {}, shops: [], vendors: [] };
export let timeline = NO_TIMELINE;
export const firstSeen = { items: new Map(), entities: new Map(), convars: new Map(), commands: new Map() }; // key -> date
export const recent = {}; // dataset -> { fresh: Set, updated: Set } since the last forced wipe

/** Pictures and the release history: small, and enough for the front page. */
const loadBasics = async () => {
  const [imageMap, seen] = await Promise.all([fetchJson("data/images.json", images), atlas("timeline", NO_TIMELINE)]);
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
};
/** Items and blueprints power the pictures and cross-links on the other tabs, so load them once. */
const loadCore = async () => {
  const [items, blueprints] = await Promise.all([load("items"), load("blueprints"), basics]);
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
// Both start on first use. A failed load is forgotten, so Retry and the next page try again.
const once = (start) => {
  let promise;
  return { then: (done, failed) => (promise ??= start().catch((error) => { promise = null; throw error; })).then(done, failed) };
};
export const basics = once(loadBasics);
export const core = once(loadCore);
export const loadError = (error) => `<div class="message" role="alert"><h2>Couldn't load this data</h2><p>Check your connection, then try again. <small>${esc(error.message)}</small></p><button type="button" class="action" data-retry>Retry</button></div>`;
