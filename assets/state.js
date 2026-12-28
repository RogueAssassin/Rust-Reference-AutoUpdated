import { keyOf, lookup } from "./data.js";
import { NICKNAMES, PAGES, SORTS, VIEWS, compact } from "./datasets.js";

// ---------- state & search ----------

export const BATCH = 48; // records added per "page" of the endless list
export const AUTO_BATCHES = 4; // load this many while scrolling, then ask, so the footer stays reachable
export const SITE = "Rogue Rust Reference";
export const fresh = () => ({ q: "", filters: {}, sort: "auto" });
export const state = { tab: "home", key: null, ...fresh() };
export let listing = { tab: null, found: [], shown: 0 }; // filtered list and how much of it is on the page
/** Another file cannot assign an imported value, so it is replaced through here. */
export const setListing = (value) => { listing = value; };
export const listMemory = new Map(); // list hash -> { shown, y, key }: where to put a list back on return
export const lastList = {}; // dataset -> hash of its most recent list, including search and filters
export const search = new WeakMap(); // record -> { title, sub, texts, titleLower, titleCompact }

export function describe(dataset, records) {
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
export function matches(dataset, records, { q, filters, sort: chosen }) {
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
export function suggestion(q) {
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
export function listHash(tab, { q, filters, sort }) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  for (const [id, value] of Object.entries(filters)) if (value) params.set(id, value);
  if (sort !== "auto") params.set("sort", sort);
  const query = params.toString();
  return `#${tab}${query ? `?${query}` : ""}`;
}
export function parseHash() {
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
