import { boostText, categoryName, rarityName, imageUrl, itemSlug } from "./shared.mjs";
import { gallery, skinsOf, steamSkins } from "./skins.js";
import { $, atlas, core, esc, firstSeen, images, keyOf, link, load, lookup, num, timeline } from "./data.js";
import { VIEWS, folderOf, isNew, isUpdated, lootName, special } from "./datasets.js";
import { SITE, describe, lastList, search, state } from "./state.js";
import { amount, breakable, chipGrid, copyButton, craftingPanel, duration, icon, picture, kv, panel, pathText, percent, pill, prefabLink, rawPanel, recyclingPanel, text, yesNo } from "./markup.js";
import { raidingPanel } from "./raiding.js";
import { puzzlePanel } from "./puzzles.js";
import { combatPanel } from "./weapons.js";
import { EFFECTS, PROTECTION } from "./stats.js";
import { ratesBar, scaled } from "./rates.js";
import { shopPanel } from "./shops.js";
import { peoplePanel } from "./vendors.js";
import { plainDay, shortDay } from "./pages.js";
import { rememberHash, show } from "./app.js";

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

export function selectSubtab(button, focus = false) {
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
  rememberHash();
}

// Index in the game's damage list -> what players call it.
const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${num(Math.abs(n))}`;
/** [what, how much] for each thing eating, drinking or using an item does. */
export const effectRows = (effects) => effects.map((e) => [EFFECTS[e.type] ?? `Effect ${e.type}`, `${signed(e.amount)}${e.time ? ` over ${duration(e.time)}` : ""}`]);
const meter = (share) => `<span class="meter" aria-hidden="true"><i style="width:${Math.max(1, Math.min(100, share * 100)).toFixed(1)}%"></i></span>`;

function statPanels(stats) {
  if (!stats) return "";
  const { condition, protection, effects } = stats;
  const guard = protection ? PROTECTION.filter(([i]) => protection[i]) : [];
  return [
    guard.length && panel("Protection", `<div class="bars">${guard.map(([i, label]) => `<div><span>${label}</span>${meter(protection[i])}<b>${Math.round(protection[i] * 100)}%</b></div>`).join("")}</div>`),
    effects?.length && panel("When used", kv(effectRows(effects).map(([label, value]) => [label, text(value)]))),
    stats.modifiers?.length && panel("Boosts", `<ul class="boosts">${stats.modifiers.map((m) => `<li>${esc(boostText(m, duration))}</li>`).join("")}</ul>`),
    condition && panel("Durability", kv([
      ["Maximum", num(condition.max)],
      ["Repairable", yesNo(condition.repairable)],
      condition.found[1] > 0 && condition.found[1] < 1 && ["Condition when looted", text(`${Math.round(condition.found[0] * 100)}–${Math.round(condition.found[1] * 100)}%`)],
    ])),
  ].filter(Boolean).join("");
}

const dropRow = (href, picture, title, code, drop, extra = "") => `<a class="drop" href="${href}">${picture}<span class="drop-name"><b>${title}</b><small>${esc(code)}</small></span><span class="drop-amount">×${amount(extra || lookup.items.get(drop.item)?.Stack === 1 ? drop : { min: scaled(drop.min, "loot"), max: scaled(drop.max, "loot") })}${extra}</span>${meter(drop.chance)}<b class="drop-chance">${percent(drop.chance)}</b></a>`;
const LOOT_NOTE = '<p class="note">Chance of seeing the item at least once per container or NPC, worked out from the game\'s loot weights. Servers with loot plugins will differ.</p>';

function lootDetail(record) {
  const entity = record.path;
  return recordPage("loot", {
    title: lootName(record),
    code: record.path,
    actions: copyButton("Copy path", record.path ?? record.name, true) + copyButton("Copy ID", record.id),
    quick: [
      ["Prefab ID", text(record.id), record.id],
      ["Possible drops", num(record.drops.length)],
      ["Scrap", record.scrap ? num(scaled(record.scrap, "loot")) : "None"],
      record.refresh && ["Refills every", text(`${duration(record.refresh[0])} to ${duration(record.refresh[1])}`.replace(/ 0s/g, ""))],
      entity && ["Entity", `<a href="${link("entities", entity)}">Open</a>`],
    ],
    sections: [
      ["drops", `Drops ${record.drops.length}`, panel("Drops", ratesBar() + (record.drops.length ? LOOT_NOTE : '<p class="note">This container has no random loot of its own.</p>') + `<div class="drops">${record.drops.map((d) => {
        const item = lookup.items.get(d.item);
        return dropRow(link("items", d.item), icon(d.item, "sm", item?.DisplayName), esc(item?.DisplayName ?? d.item), d.item, d, d.blueprint ? " blueprint" : "");
      }).join("")}</div>`)],
      ["json", "JSON", rawPanel(record, [["loot.json", "data/atlas/loot.json"]])],
    ],
  });
}

const CONTENT_TONES = { "Low radiation": "warn", "Medium radiation": "warn", "High radiation": "warn", "Safe zone": "ok", "Green card": "ok", "Blue card": "info", "Red card": "bad" };
export const contentPill = (label) => pill([label, CONTENT_TONES[label] ?? ""]);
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
      ["overview", "Overview", panel("What's there", picture(record.name, null, "xl") + (record.contents.length ? `<div class="pills">${record.contents.map(contentPill).join("")}</div>` : '<p class="note">Nothing listed for this one.</p>')) + peoplePanel(lookup.vendors, record.name) + puzzlePanel(record)],
      ["json", "JSON", rawPanel(record, [["monuments.json", "data/atlas/monuments.json"]])],
    ],
  });
}
const seenRow = (dataset, record) => {
  if (!timeline.start) return null;
  const date = firstSeen[dataset]?.get(keyOf(dataset, record));
  return ["First seen", date ? text(plainDay(date)) : `<i>before ${esc(shortDay(timeline.start))} ${timeline.start.slice(0, 4)}</i>`];
};
export const freshPill = (dataset, record) => (isNew(dataset, record) ? ["New", "new"] : isUpdated(dataset, record) ? ["Updated", "info"] : null);

let steam = []; // Steam's skins, on a server that downloads them
function itemDetail(item, tab, stats, loot) {
  const short = item.ShortName;
  const bp = lookup.blueprints.get(short);
  const usedIn = lookup.usedIn.get(short) ?? [];
  const looks = skinsOf(short, steam);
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
      ["Stack size", scaled(item.Stack, "stack") === item.Stack ? num(item.Stack) : `${num(scaled(item.Stack, "stack"))} (base ${num(item.Stack)})`],
      ["Category", text(categoryName(item.Category))],
      ["Rarity", text(rarityName(item.Rarity))],
      ["Craftable", yesNo(bp?.UserCraftable)],
      seenRow("items", item),
    ],
    open: tab === "blueprints" ? "crafting" : "overview",
    sections: [
      ["overview", "Overview", `
        ${item.Stack > 1 ? ratesBar() : ""}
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
      bp && ["crafting", "Crafting", ratesBar() + craftingPanel(bp) + recyclingPanel(bp)],
      combatPanel(short) && ["combat", "Stats", combatPanel(short)],
      raidingPanel(short) && ["raiding", "Raiding", raidingPanel(short)],
      shopPanel(short) && ["shops", "Shops", shopPanel(short)],
      foundIn.length && ["found", `Found in ${foundIn.length}`, panel("Containers that can drop this", ratesBar() + LOOT_NOTE + `<div class="drops">${foundIn.map(({ table, drop }) =>
        dropRow(link("loot", table.id), "", esc(lootName(table)), `${table.name} · ${folderOf(table.path)}`, drop, drop.blueprint ? " blueprint" : "")).join("")}</div>`)],
      usedIn.length && ["used", `Used to craft ${usedIn.length}`, panel(`Items made with ${item.DisplayName || short}`, chipGrid(usedIn))],
      looks.length && ["skins", `Skins ${looks.length}`, panel("Skins", gallery(short, looks))],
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

export const message = (title, body, action = "", level = 2) => `<div class="message"><h${level}${level === 1 ? ' tabindex="-1"' : ""}>${esc(title)}</h${level}><p>${esc(body)}</p>${action}</div>`;

export async function renderRecord() {
  const { tab, key } = state;
  const label = VIEWS[tab].label;
  // Data that is already here shows at once, without a flash of "Loading…".
  const waiting = setTimeout(() => { if (state.tab === tab && state.key === key) show(`${crumbs(tab, key)}<p class="loading" role="status">Loading…</p>`, true); }, 120);
  const hasStats = tab === "items" || tab === "blueprints", hasLoot = hasStats || tab === "entities" || tab === "prefabs";
  const [records, , stats, loot, recyclers, raid, arsenal, shops, skins, vendors] = await Promise.all([load(tab), core, hasStats ? atlas("stats", {}) : {}, hasLoot ? load("loot").catch(() => []) : [], hasStats ? atlas("recyclers", {}) : {}, hasStats ? atlas("raid", {}) : {}, hasStats ? atlas("arsenal", {}) : {}, hasStats ? atlas("shops", []) : [], hasStats ? steamSkins(key) : [], tab === "monuments" ? atlas("vendors", []) : []]).finally(() => clearTimeout(waiting));
  lookup.recyclers = recyclers;
  lookup.raid = raid;
  lookup.arsenal = arsenal;
  lookup.shops = shops;
  lookup.vendors = vendors;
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
  steam = skins;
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
