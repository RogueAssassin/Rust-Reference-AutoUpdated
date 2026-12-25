import { DATASETS, categoryName, rarityName, imageUrl, keyOf, usedInIndex } from "./shared.mjs";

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
const load = (dataset) => fetchJson(`data/current/${dataset}.json`);

let images = { fallback: [], missing: [] };
const lookup = { items: new Map(), blueprints: new Map(), usedIn: new Map(), skins: new Map(), itemByPrefab: new Map() };

/** Items and blueprints power the pictures and cross-links on every tab, so load them once. */
let coreFailed = false;
const loadCore = async () => {
  const [items, blueprints, imageMap] = await Promise.all([load("items"), load("blueprints"), fetchJson("data/images.json", images)]);
  images = imageMap;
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
const prefabView = (label, help) => ({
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
  ])],
});

const VIEWS = {
  items: {
    label: "Items", help: "Item definitions with pictures, IDs and crafting data.", picture: true,
    title: (r) => r.DisplayName || r.ShortName,
    sub: (r) => r.ShortName,
    hay: (r) => [r.DisplayName, r.ShortName, r.Id, r.Description, categoryName(r.Category)],
    icon: (r) => r.ShortName,
    filters: [
      select("show", "Show", [
        ["", "All items", () => true],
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
    hay: (r) => [r.Item.DisplayName, r.Item.ShortName, r.Item.Id, ...r.Ingredients.map((g) => g.Item.DisplayName)],
    icon: (r) => r.Item.ShortName,
    filters: [
      select("workbench", "Workbench", [
        ["", "Any workbench", () => true],
        ...[0, 1, 2, 3].map((n) => [String(n), n ? `Workbench level ${n}` : "No workbench", (r) => r.WorkbenchLevelRequired === n]),
      ]),
      select("category", "Category", categoryOptions((r) => r.Item)),
    ],
  },
  entities: prefabView("Entities", "Spawnable entity prefabs and their components."),
  prefabs: prefabView("Prefabs", "Every prefab path and ID known to the server."),
  convars: {
    label: "ConVars", help: "Server variables with types, defaults and permissions.",
    title: (r) => r.Name,
    sub: (r) => `${r.Type ?? "?"} · default ${r.DefaultValue ?? "none"}`,
    hay: (r) => [r.Name, r.Help, r.Type],
    filters: [
      select("scope", "Scope", [
        ["", "All convars", () => true],
        ["admin", "Server admin", (r) => r.ServerAdmin],
        ["user", "Server user", (r) => r.ServerUser],
        ["saved", "Saved", (r) => r.Saved],
        ["server", "Server side", (r) => r.Serverside],
        ["client", "Client side", (r) => r.Clientside],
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
      ["server", "Server", (r) => r.Server],
      ["client", "Client", (r) => r.Client],
      ["user", "Server user", (r) => r.ServerUser],
      ["help", "Has help text", (r) => r.Help],
    ])],
  },
};
const PAGES = { changes: "Changes", api: "API" };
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
const search = new WeakMap(); // record -> { title, sub, hay, titleLower }

function describe(dataset, records) {
  const view = VIEWS[dataset];
  for (const record of records) {
    if (search.has(record)) continue;
    const title = String(view.title(record) ?? "");
    const sub = String(view.sub(record) ?? "");
    search.set(record, { title, sub, hay: view.hay(record).filter((v) => v != null).join("\n").toLowerCase(), titleLower: title.toLowerCase() });
  }
  return records;
}

function matches(dataset, records, { q, filters, sort: chosen }) {
  const view = VIEWS[dataset];
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const query = tokens.join(" ");
  const predicates = view.filters
    .map((filter) => filter.options.find(([value]) => value === (filters[filter.id] ?? ""))?.[2])
    .filter(Boolean);
  const out = records.filter((record) => predicates.every((test) => test(record)) && tokens.every((token) => search.get(record).hay.includes(token)));
  const byName = (a, b) => search.get(a).titleLower.localeCompare(search.get(b).titleLower);
  const sort = chosen === "auto" ? (query ? "match" : "name") : chosen;
  if (sort === "match") {
    const rank = (record) => {
      const { titleLower } = search.get(record);
      const key = String(keyOf(dataset, record)).toLowerCase();
      if (titleLower === query || key === query) return 0;
      if (titleLower.startsWith(query) || key.startsWith(query)) return 1;
      if (titleLower.includes(query) || key.includes(query)) return 2;
      return 3;
    };
    const ranks = new Map(out.map((record) => [record, rank(record)]));
    // At the same rank, the base item comes before its skins.
    out.sort((a, b) => ranks.get(a) - ranks.get(b) || Number(Boolean(a.RedirectOf)) - Number(Boolean(b.RedirectOf)) || byName(a, b));
  } else {
    out.sort(byName);
    if (sort === "name-desc") out.reverse();
  }
  // "Best match" sinks hidden/internal records (e.g. "#barricade…") below playable ones; the sort is stable.
  if (chosen === "auto") out.sort((a, b) => Number(Boolean(a.Hidden)) - Number(Boolean(b.Hidden)));
  return out;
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
  const [path, query = ""] = location.hash.slice(1).replace(/^\/+/, "").split("?"); // tolerate "#/items"
  const [rawTab, ...rest] = path.split("/");
  const tab = VIEWS[rawTab] || PAGES[rawTab] ? rawTab : "home";
  let key = null;
  try { key = rest.length ? decodeURIComponent(rest.join("/")) || null : null; } catch { /* malformed link: show the list */ }
  const params = new URLSearchParams(query), filters = {};
  for (const { id, options } of VIEWS[tab]?.filters ?? []) {
    const value = params.get(id);
    if (options.some(([option]) => option === value)) filters[id] = value;
  }
  return { tab, key, q: params.get("q") ?? "", filters, sort: SORTS.some(([id]) => id === params.get("sort")) ? params.get("sort") : "auto" };
}

// ---------- shared markup ----------

function icon(shortName, size = "", label = shortName) {
  const url = imageUrl(shortName, images);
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
    bp.ScrapRequired > 0 && ["Research", `${num(bp.ScrapRequired)} scrap`],
    bp.ScrapFromRecycle > 0 && ["Recycles to", `${num(bp.ScrapFromRecycle)} scrap`],
  ].filter(Boolean);
  const notes = [
    bp.NeedsSteamDLC && "Requires Steam DLC",
    bp.NeedsSteamItem && "Requires a Steam item",
    bp.RequireUnlockedItem && `Requires ${bp.RequireUnlockedItem.DisplayName} unlocked`,
    !bp.UserCraftable && "Not craftable by players",
  ].filter(Boolean);
  return panel("Crafting", `
    <div class="facts">${facts.map(([label, value]) => `<div><small>${esc(label)}</small><b>${esc(value)}</b></div>`).join("")}</div>
    ${notes.length ? `<p class="note">${notes.map(esc).join(" · ")}</p>` : ""}
    <div class="chips">${bp.Ingredients.map((g) => itemChip(g.Item.ShortName, g.Amount)).join("") || '<p class="note">No ingredients.</p>'}</div>`);
}

// ---------- record pages ----------

const tags = (values) => `<div class="tags">${values.map((value) => `<span>${esc(value)}</span>`).join("")}</div>`;

/** Shared record layout: breadcrumb, summary column, then tabs ([id, label, html]). */
function recordPage(tab, { title, mono, code, image, pills = [], description, actions, quick, sections, open }) {
  const first = sections.some(([id]) => id === open) ? open : sections[0][0];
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
}

function itemDetail(item, tab) {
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

  return recordPage(tab, {
    title: item.DisplayName || short,
    code: short,
    image: url ? `<a class="ident-image" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Open full-size picture (new tab)">${picture}</a>` : `<span class="ident-image">${picture}</span>`,
    description: item.Description,
    pills: [
      item.Rarity ? [rarityName(item.Rarity), `rarity-${item.Rarity}`] : null,
      [categoryName(item.Category)],
      item.Hidden ? ["Hidden", "warn"] : null,
      item.RedirectOf ? ["Skin"] : null,
      item.SteamDlcItem ? ["Steam DLC"] : null,
    ].filter(Boolean),
    actions: copyButton("Copy shortname", short, true) + copyButton("Copy ID", item.Id) + copyButton("Copy give command", `inventory.give "${short}" 1`),
    quick: [
      ["Item ID", text(item.Id), item.Id],
      ["Shortname", text(short), short],
      ["Stack size", num(item.Stack)],
      ["Category", text(categoryName(item.Category))],
      ["Rarity", text(rarityName(item.Rarity))],
      ["Craftable", yesNo(bp?.UserCraftable)],
    ],
    open: tab === "blueprints" ? "crafting" : "overview",
    sections: [
      ["overview", "Overview", `
        ${panel("General", kv([
          ["Flags", text(item.Flags)],
          ["Hidden", yesNo(item.Hidden)],
          item.RedirectOf && ["Skin of", `<a href="${link("items", item.RedirectOf.ShortName)}">${esc(item.RedirectOf.DisplayName)}</a>`],
          item.SteamDlcItem && ["Steam DLC", text(`${item.SteamDlcItem.Name} (app ${item.SteamDlcItem.AppId})`)],
          item.SteamStoreItem && ["Steam item", text(`${item.SteamStoreItem.Name} (#${item.SteamStoreItem.Id})`)],
        ]))}
        ${behaviour.length ? panel("Behaviour", kv(behaviour)) : ""}
        ${mods.length ? panel("Item mods", tags(mods)) : ""}`],
      bp && ["crafting", "Crafting", craftingPanel(bp)],
      usedIn.length && ["used", `Used to craft ${usedIn.length}`, panel(`Items made with ${item.DisplayName || short}`, chipGrid(usedIn))],
      skins.length && ["skins", `Skins ${skins.length}`, panel("Skins", chipGrid(skins))],
      ["json", "JSON", rawPanel(item, [["items.json", "data/current/items.json"], ["API record", `api/v1/items/${encodeURIComponent(short)}.json`]])],
    ].filter(Boolean),
  });
}

function prefabDetail(record, tab) {
  const item = lookup.itemByPrefab.get(record.Path);
  const components = record.Components ?? [];
  return recordPage(tab, {
    title: record.Name,
    code: String(record.ID),
    image: item ? `<span class="ident-image">${icon(item.ShortName, "xl")}</span>` : null,
    actions: copyButton("Copy path", record.Path, true) + copyButton("Copy ID", record.ID) + copyButton("Copy name", record.Name),
    quick: [
      ["Prefab ID", text(record.ID), record.ID],
      record.Type && ["Type", text(record.Type)],
      ["Components", num(components.length)],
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
    ? [["Server admin", record.ServerAdmin], ["Server user", record.ServerUser], ["Saved", record.Saved], ["Server side", record.Serverside], ["Client side", record.Clientside]]
    : [["Server", record.Server], ["Client", record.Client], ["Server user", record.ServerUser]];
  const withValue = `${record.Name} ${record.DefaultValue ?? ""}`.trim();
  return recordPage(tab, {
    title: record.Name,
    mono: true,
    actions: copyButton(isConvar ? "Copy convar" : "Copy command", record.Name, true)
      + (isConvar && record.DefaultValue != null ? copyButton("Copy with default", withValue) : ""),
    quick: isConvar
      ? [["Type", text(record.Type ?? "unknown")], ["Default", record.DefaultValue == null || record.DefaultValue === "" ? "<i>none</i>" : text(record.DefaultValue), record.DefaultValue || null]]
      : [["Type", "Console command"]],
    sections: [
      ["overview", "Overview", `
        ${panel("Description", `<p class="prose">${record.Help ? esc(record.Help) : "No help text is provided for this one."}</p>`)}
        ${panel("Where it runs", kv(flags.map(([label, value]) => [label, yesNo(value)])))}`],
      ["json", "JSON", rawPanel(record, [[`${tab}.json`, `data/current/${tab}.json`]])],
    ],
  });
}

const message = (title, body, action = "") => `<div class="message"><h2>${esc(title)}</h2><p>${esc(body)}</p>${action}</div>`;

async function renderRecord() {
  const { tab, key } = state;
  const label = VIEWS[tab].label;
  if (!cache[`data/current/${tab}.json`]) show(`${crumbs(tab, key)}<p class="loading">Loading…</p>`, true);
  const [records] = await Promise.all([load(tab), core]);
  if (state.tab !== tab || state.key !== key) return;
  const record = records.find((r) => keyOf(tab, r) === key);
  if (!record && tab === "entities") {
    // Item prefab links point at entities; some of those paths only exist in the prefab list.
    if ((await load("prefabs")).some((r) => r.Path === key)) { location.replace(link("prefabs", key)); return; }
    if (state.tab !== tab || state.key !== key) return;
  }
  if (!record) {
    show(crumbs(tab, "Not found") + message("Record not found", `"${key}" is not in the current ${label.toLowerCase()} data. It may have been removed from the game.`, `<a class="action" href="#${tab}">Browse ${esc(label.toLowerCase())}</a>`));
    document.title = `Not found · ${label} · ${SITE}`;
    $("#announce").textContent = "Record not found";
    return;
  }
  describe(tab, [record]);
  show(tab === "items" ? itemDetail(record, tab)
    : tab === "blueprints" ? itemDetail(lookup.items.get(key) ?? record.Item, tab)
    : tab === "entities" || tab === "prefabs" ? prefabDetail(record, tab)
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
  prefabs: (r) => ({ code: r.ID, path: folderOf(r.Path), pills: describePrefab(r) }),
};
const COLUMNS = {
  convars: ["ConVar", "Description", "Type", "Default"],
  commands: ["Command", "Description", "Runs on"],
};
function entry(tab, record) {
  const key = keyOf(tab, record), { title } = search.get(record), view = VIEWS[tab];
  const open = `href="${link(tab, key)}" data-key="${esc(key)}" tabindex="-1"`;
  if (COLUMNS[tab]) {
    const cells = tab === "convars"
      ? `<span class="type">${esc(record.Type ?? "")}</span><span class="value"><code>${record.DefaultValue == null || record.DefaultValue === "" ? "—" : esc(record.DefaultValue)}</code></span>`
      : `<span class="type">${[record.Server && "Server", record.Client && "Client"].filter(Boolean).join(", ") || "—"}</span>`;
    return `<a class="entry line" ${open}><b>${breakable(title)}</b><span class="help">${esc(record.Help ?? "")}</span>${cells}</a>`;
  }
  const { code, line, path, pills } = CARDS[tab](record);
  const picture = view.icon(record);
  return `<a class="entry card" ${open} title="${esc(view.tooltip?.(record) ?? title)}">
    ${picture || view.picture ? icon(picture ?? null, "", title) : ""}
    <span class="card-text"><code>${esc(code)}</code><b>${breakable(title)}</b>${path ? `<small class="folder"><bdi>${esc(path)}</bdi></small>` : ""}${line ? `<small class="line-text">${esc(line)}</small>` : ""}
    <span class="pills">${pills.map(pill).join("")}</span></span></a>`;
}

function filterBar(tab) {
  const option = (value, label, current) => `<option value="${esc(value)}" ${current === value ? "selected" : ""}>${esc(label)}</option>`;
  return VIEWS[tab].filters.map((filter) =>
    `<select data-filter="${filter.id}" aria-label="${esc(filter.label)}">${filter.options.map(([value, label]) => option(value, label, state.filters[filter.id] ?? "")).join("")}</select>`).join("")
    + `<select data-sort aria-label="Sort">${SORTS.map(([value, label]) => option(value, label, state.sort)).join("")}</select>`;
}

async function renderList() {
  const { tab } = state, view = VIEWS[tab], name = view.label.toLowerCase();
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
  const latest = log.find((e) => e.dataset === tab);
  if (latest) {
    const { added, changed, removed } = latest.totals;
    const parts = [added && `${num(added)} new`, changed && `${num(changed)} updated`, removed && `${num(removed)} removed`].filter(Boolean);
    $("#recent").innerHTML = `<a href="#changes">${parts.join(", ")} on ${esc(day(latest.at))}</a>`;
  }
  const memory = listMemory.get(location.hash);
  fillList(records, memory?.shown);
  if (restoring && memory) {
    window.scrollTo(0, memory.y);
    const row = memory.key && $(`#results [data-key="${CSS.escape(memory.key)}"]`);
    if (row) { rove(row); row.focus({ preventScroll: true }); }
  }
}

function fillList(records, shown = BATCH) {
  const { tab } = state, name = VIEWS[tab].label.toLowerCase();
  const found = matches(tab, records, state);
  listing = { tab, records, found, shown: 0 };
  lastList[tab] = location.hash;
  markNav();
  const count = found.length === records.length ? `${num(records.length)} ${name}` : `${num(found.length)} of ${num(records.length)} ${name}`;
  if ($("#count").textContent !== count) $("#count").textContent = count; // status region: don't re-announce the same text
  $("#results").innerHTML = found.length ? "" : `<div class="message"><h2>No matching ${name}</h2><p>Try fewer words or clear the filters.</p><button type="button" class="action" data-clear>Clear search and filters</button></div>`;
  addBatch(Math.max(shown, BATCH));
}
function addBatch(size = BATCH) {
  const { tab, found, shown } = listing;
  const results = $("#results");
  if (!results || !found.length) { if ($("#more")) $("#more").hidden = true; return; }
  results.insertAdjacentHTML("beforeend", found.slice(shown, shown + size).map((record) => entry(tab, record)).join(""));
  listing.shown = Math.min(found.length, shown + size);
  if (!shown) rove(results.querySelector(".entry"));
  const left = found.length - listing.shown;
  $("#more").hidden = !left;
  $("#more button").textContent = `Show ${num(Math.min(BATCH, left))} more of ${num(left)}`;
  // Re-observe so a tall window that still shows the button keeps filling.
  nearEnd.disconnect();
  if (left && listing.shown < BATCH * AUTO_BATCHES) nearEnd.observe($("#more"));
}
const nearEnd = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) addBatch(); }, { rootMargin: "600px" });

// The list is a single Tab stop; arrow keys move between its entries.
function rove(target) {
  if (!target) return;
  for (const old of document.querySelectorAll('#results .entry[tabindex="0"]')) old.tabIndex = -1;
  target.tabIndex = 0;
}
function applyList() {
  history.replaceState(null, "", listHash(state.tab, state)); // no history entry per keystroke
  if (listing.tab !== state.tab) return; // still loading: the first fill reads the new state
  window.scrollTo(0, 0);
  fillList(listing.records);
}

// ---------- home & search everywhere ----------

const SEARCHED = ["items", "entities", "convars", "commands"]; // blueprints repeat items; prefabs get their own link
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
      <h1>Rust, looked up.</h1>
      <p>Shortnames, IDs, recipes, prefab paths and console variables for server owners and plugin developers.</p>
      <div class="finder">
        <label class="search">${SEARCH_ICON}<input id="q" type="search" role="combobox" aria-expanded="false" aria-controls="hits" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search items, prefabs, convars…" aria-label="Search everything"><kbd aria-hidden="true">/</kbd></label>
        <div id="hits" class="hits" role="listbox" aria-label="Search results" hidden></div>
      </div>
      <nav class="counts" aria-label="Browse data">${Object.entries(VIEWS).map(([name, view]) => `<a href="#${name}"><b data-count="${name}">–</b><span>${view.label}</span></a>`).join("")}</nav>
      <div id="latest"></div>
    </section>`);
  const [meta, log] = await Promise.all([fetchJson("data/metadata.json"), fetchJson("data/changelog.json", []), core]);
  if (state.tab !== "home") return;
  document.querySelectorAll("[data-count]").forEach((el) => { el.textContent = num(meta.datasets[el.dataset.count].count); });
  const [latest] = syncGroups(log);
  if (!latest) return;
  const [at, entries] = latest;
  const fresh = (entries.find((e) => e.dataset === "items")?.added ?? []).filter((name) => lookup.items.has(name)).slice(0, 6);
  $("#latest").innerHTML = `
    <section class="latest">
      <div class="latest-head"><h2>Latest changes</h2><span>${esc(day(at))}</span><a href="#changes">All changes</a></div>
      <ul>${entries.map((e) => `<li><a href="#${e.dataset}">${VIEWS[e.dataset].label}</a>${deltas(e.totals)}</li>`).join("")}</ul>
      ${fresh.length ? `<h3>New items</h3>${chipGrid(fresh)}` : ""}
    </section>`;
}

let hitRun = 0;
async function renderHits() {
  const run = ++hitRun, box = $("#hits"), q = $("#q").value.trim();
  if (!q) { closeHits(); return; }
  let sets;
  try { [sets] = await Promise.all([Promise.all(SEARCHED.map(load)), core]); } catch (error) {
    if (run === hitRun && box.isConnected) { box.innerHTML = loadError(error); box.hidden = false; }
    return;
  }
  if (run !== hitRun || !box.isConnected) return;
  let n = 0;
  const option = (href, html, css = "") => `<a role="option" aria-selected="false" id="hit-${n++}" tabindex="-1" class="hit ${css}" href="${esc(href)}">${html}</a>`;
  const query = { ...fresh(), q };
  const groups = SEARCHED.map((tab, i) => {
    const found = matches(tab, describe(tab, sets[i]), query);
    if (!found.length) return "";
    const view = VIEWS[tab];
    return `<div role="group" aria-label="${view.label}"><div class="hit-head" aria-hidden="true">${view.label}</div>${found.slice(0, 4).map((record) => {
      const { title, sub } = search.get(record), short = view.icon?.(record);
      return option(link(tab, keyOf(tab, record)), `${short ? icon(short, "sm", title) : ""}<span><b>${mark(title, q)}</b><small>${mark(sub, q)}</small></span>`);
    }).join("")}${found.length > 4 ? option(listHash(tab, query), `View all ${num(found.length)} ${view.label.toLowerCase()}`, "all") : ""}</div>`;
  }).join("");
  box.innerHTML = (groups || `<p class="note">Nothing in items, entities, convars or commands matches "${esc(q)}".</p>`)
    + option(listHash("prefabs", query), `Search all prefabs for "${esc(q)}"`, "all");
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
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 60 * 48) return format.format(-Math.round(minutes / 60), "hour");
  return format.format(-Math.round(minutes / 1440), "day");
}

const sumTotals = (entries) => entries.reduce((sum, { totals }) => ({ added: sum.added + totals.added, changed: sum.changed + totals.changed, removed: sum.removed + totals.removed }), { added: 0, changed: 0, removed: 0 });

async function renderChanges() {
  const log = await fetchJson("data/changelog.json", []);
  if (state.tab !== "changes") return;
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
    <div class="page-head"><h1>Changes</h1><p>What each synchronization added, removed or modified, newest first. Changed records list the fields that moved.</p></div>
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
      </details>`).join("") || message("No changes recorded yet", "Entries appear here the next time upstream data changes.")}</div>`;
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
      <p>Everything on this site is plain JSON served from GitHub Pages: no key, no rate limit of our own, CORS enabled. Base URL: <code>${esc(base)}</code></p></div>
    ${built ? "" : '<p class="note banner">The <code>api/v1</code> files are generated when the site is deployed, so they are not available in this local preview.</p>'}
    <div class="panel"><h2>Lookup endpoints</h2><table class="api">
      ${row("api/v1/index.json", "Endpoint directory, enum names and record counts.")}
      ${row("api/v1/items.json", "Compact item list: ID, shortname, name, category and picture URL.")}
      ${row("api/v1/items/{shortname}.json", "One item with picture, blueprint, items crafted from it and skins.", "api/v1/items/rifle.ak.json")}
      ${row("api/v1/items/by-id.json", "Item ID → shortname map.")}
      ${row("api/v1/blueprints.json", "Blueprints with ingredients as shortname references (about a fifth of the raw size).")}
    </table></div>
    <div class="panel"><h2>Raw datasets</h2><table class="api">
      ${DATASETS.map((name) => row(`data/current/${name}.json`, `${num(meta.datasets?.[name]?.count ?? 0)} records, unmodified from upstream. Last changed ${meta.datasets?.[name]?.changed_at ? when(meta.datasets[name].changed_at) : "unknown"}.`)).join("")}
      ${row("data/metadata.json", "Counts, SHA-256 hashes and change timestamps. Poll this to detect updates cheaply.")}
      ${row("data/changelog.json", "Records added, removed and changed by each sync.")}
      ${row("data/images.json", "Picture URL templates, plus the items that use the fallback host or have no picture.")}
    </table></div>
    <div class="panel"><h2>Response shapes</h2><pre class="json" tabindex="0" role="region" aria-label="Response shapes">// Mirrors scripts/api.mjs. Upstream item fields are listed in data/current/items.json.

// api/v1/items.json → ItemSummary[]
ItemSummary = { Id: number, ShortName: string, DisplayName: string, Category: number,
  CategoryName: string, Stack: number, Hidden: boolean, Image: string | null }

// api/v1/items/{shortname}.json → the full upstream item, plus:
Item = { ...upstream fields (Id, ShortName, DisplayName, Description, Stack, Hidden,
         Category, Rarity, Flags, ItemMods, ItemMod_* …),
  RedirectOf: string | null,   // base item shortname when this is a skin
  CategoryName: string, RarityName: string, Image: string | null,
  Blueprint: Blueprint | null,
  UsedIn: string[],            // shortnames of items crafted from this one
  Skins: string[] }            // shortnames of skins of this item

// api/v1/items/by-id.json → { [id: string]: shortname }

// api/v1/blueprints.json → Blueprint[]
Blueprint = { Item: string, ItemId: number, CraftAmount: number, Time: number,
  WorkbenchLevelRequired: number, ScrapRequired: number, ScrapFromRecycle: number,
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
    const { tab } = a.dataset, active = tab === state.tab;
    if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    // Other datasets reopen with their last search; the current one resets to the full list.
    a.setAttribute("href", (!active && lastList[tab]) || `#${tab}`);
  });
  // On narrow screens the nav scrolls sideways; keep the current page in view.
  const active = nav.querySelector("[aria-current]");
  if (active && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2 });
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
    else if (PAGES[tab]) {
      document.title = `${PAGES[tab]} · ${SITE}`;
      show(`<div class="page"><div class="page-head"><h1>${PAGES[tab]}</h1><p>Loading…</p></div></div>`, true);
      await (tab === "changes" ? renderChanges() : renderApi());
      if (state.tab === tab) $("#app").removeAttribute("aria-busy");
    } else await (key == null ? renderList() : renderRecord());
  } catch (error) {
    if (state.tab !== tab || state.key !== key) return;
    show(`<div class="page-head"><h1>${esc(VIEWS[tab]?.label ?? PAGES[tab] ?? SITE)}</h1></div>${loadError(error)}`);
  }
}

// Remember where a list was left, before the next page replaces it.
let current = location.hash;
window.addEventListener("hashchange", () => {
  if (listing.tab && listing.found.length) {
    const opened = parseHash();
    listMemory.set(current, { shown: listing.shown, y: window.scrollY, key: opened.tab === listing.tab ? opened.key : null });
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
    if (state.tab === "home") { renderHits(); return; }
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
  if (event.target.classList?.contains("entry")) rove(event.target);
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
  if (target.closest("[data-skip]")) { ($("#results .entry[tabindex='0']") ?? $("#app h1") ?? $("#app")).focus(); return; }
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
    $("#statusLabel").textContent = stale ? "Sync overdue" : "Updated";
    $("#statusMain").textContent = ago(changed);
    $("#status").title = `Last change: ${when(changed)}\nLast upstream check: ${when(checked)}`;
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
