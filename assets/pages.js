import { DATASETS, nextWipe, wipeDates, wipeTime } from "./shared.mjs";
import { $, REPO, atlas, core, esc, fetchJson, link, lookup, num, timeline } from "./data.js";
import { PAGES, UPDATE_PAGES, VIEWS } from "./datasets.js";
import { state } from "./state.js";
import { chipGrid, copyButton, icon, pill } from "./markup.js";
import { message } from "./records.js";
import { deltas, syncGroups } from "./home.js";
import { show } from "./app.js";

// ---------- standalone pages ----------

export const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
// Release dates are plain "YYYY-MM-DD" values: format them in UTC so they never shift by a day.
export const plainDay = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const shortDay = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
// A wipe is a moment, so it is shown in the visitor's own time: in Australia that is the next morning.
export const wipeMoment = (date) => new Date(wipeTime(date)).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export function countdown(date) {
  const hours = Math.max(0, Math.floor((wipeTime(date) - Date.now()) / 36e5));
  return hours ? `in ${[hours >= 24 && count(Math.floor(hours / 24), "day"), hours % 24 && count(hours % 24, "hour")].filter(Boolean).join(" ")}` : "within the hour";
}
function until(date) {
  const days = Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.now()) / 864e5);
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(Math.max(0, days), "day");
}
export const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export function ago(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 60 * 48) return format.format(-Math.round(minutes / 60), "hour");
  return format.format(-Math.round(minutes / 1440), "day");
}

const sumTotals = (entries) => entries.reduce((sum, { totals }) => ({ added: sum.added + totals.added, changed: sum.changed + totals.changed, removed: sum.removed + totals.removed }), { added: 0, changed: 0, removed: 0 });

const updateTabs = () => `<nav class="subtabs" aria-label="Updates">${UPDATE_PAGES.map((id) => `<a href="#${id}"${id === state.tab ? ' aria-current="page"' : ""}>${id === "changes" ? "Released" : PAGES[id]}</a>`).join("")}</nav>`;
export const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const additions = (r) => r.items.length + r.entities.length + r.convars.length + r.commands.length;
export const changeCount = (changes) => Object.values(changes).reduce((sum, c) => sum + c.added.length + c.removed.length + c.changed.length, 0);
/** Branches built after the live game: these preview the next update. */
export const comingBranches = (data) => data.branches.filter((b) => b.updated > data.updated);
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
export async function renderReleases() {
  await core;
  if (state.tab !== "changes") return;
  if (!timeline.releases.length) { show(`<div class="page">${updateTabs()}${message("No release history yet", "The sync log still lists every change to the data.", '<a class="action" href="#synclog">Open the sync log</a>')}</div>`); return; }
  const next = nextWipe(new Date());
  show(`<div class="page">
    <div class="page-head"><h1>Updates</h1><p>What each game update added since ${esc(plainDay(timeline.start))}. Next forced wipe: <b>${esc(wipeMoment(next))}</b> your time, ${esc(countdown(next))}.</p></div>
    ${updateTabs()}
    <section class="panel"><h2>Coming forced wipes</h2><ul class="outcomes">${wipeDates(new Date(), 6).map((date) => `<li><b>${esc(wipeMoment(date))}</b><span class="note">${esc(countdown(date))}</span></li>`).join("")}</ul></section>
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
export async function renderUpcoming() {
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

export const loadVersions = () => fetchJson("data/versions.json", null).catch(() => null);
/** Rust updates often need a new Oxide or Carbon release, so say which came last. */
function modStatus(rust, released) {
  if (!rust || !released) return "";
  return pill(released >= rust.updated ? ["Released after this Rust build", "ok"] : ["No release since this Rust build", "warn"]);
}
export async function renderVersions() {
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

export async function renderSyncLog() {
  const [log, history] = await Promise.all([fetchJson("data/changelog.json", []), fetchJson("data/history.json", []).catch(() => [])]);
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
    ${history.length ? `<section class="panel"><h2>Changed figures</h2><p class="note">Vehicles, camera codes, recipes, electricity, loot and skins.</p>${history.slice(0, 30).map((h) => `<details><summary>${esc(when(h.date))}: ${num(h.total)} in ${esc(h.name)}</summary><ul class="boosts">${h.changes.map(([what, from, to]) => `<li><b>${esc(what)}</b>: ${from === null ? `new, ${esc(to)}` : to === null ? `removed (was ${esc(from)})` : `${esc(from)} → ${esc(to)}`}</li>`).join("")}</ul></details>`).join("")}</section>` : ""}
    ${syncGroups(log).map(([at, entries], index) => `
      <details class="change" ${index === 0 && innerWidth > 700 ? "open" : ""}>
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

export async function renderApi() {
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
