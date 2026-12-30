import { nextWipe } from "./shared.mjs";
import { $, LOADERS, atlas, basics, core, esc, fetchJson, keyOf, link, load, loadError, lookup, num, timeline } from "./data.js";
import { VIEWS } from "./datasets.js";
import { SITE, describe, fresh, listHash, matches, search, state, suggestion } from "./state.js";
import { chipGrid, icon } from "./markup.js";
import { additions, ago, changeCount, comingBranches, count, countdown, day, loadVersions, shortDay, wipeMoment } from "./pages.js";
import { restoring, show } from "./app.js";

// ---------- home & search everywhere ----------

export const SEARCHED = ["items", "monuments", "loot", "entities", "convars", "commands"]; // blueprints repeat items; prefabs get their own link
export const SEARCH_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>';

export function syncGroups(log) {
  const groups = new Map();
  for (const entry of log) groups.set(entry.at, [...(groups.get(entry.at) ?? []), entry]);
  return [...groups];
}
export const deltas = ({ added, changed, removed }) => `<span class="deltas"><span class="added"><span class="sr-only">Added </span>+${num(added)}</span> <span class="changed"><span class="sr-only">Changed </span>~${num(changed)}</span> <span class="removed"><span class="sr-only">Removed </span>−${num(removed)}</span></span>`;

export async function renderHome() {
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
      <nav class="actions shortcuts" aria-label="Popular tools">${[["raids", "Raiding"], ["genetics", "Plant genetics"], ["techtree", "Tech tree"], ["recipes", "Tea and food"], ["calculators", "Calculators"], ["skins", "Skins"]].map(([to, label]) => `<a class="action" href="#${to}">${label}</a>`).join("")}</nav>
      <nav class="counts" aria-label="Browse data">${Object.entries(VIEWS).map(([name, view]) => `<a href="#${name}"><b data-count="${name}">–</b><span>${view.label}</span></a>`).join("")}</nav>
      <div id="latest"></div>
    </section>`);
  if (state.q) {
    $("#q").value = state.q;
    if (restoring) $("#q").focus({ preventScroll: true }); // opens the results as well
    else renderHits();
  }
  const [meta, home, ahead, versions] = await Promise.all([fetchJson("data/metadata.json"), fetchJson("data/home.json", null).catch(() => null), atlas("branches", null), loadVersions(), basics]);
  if (state.tab !== "home") return;
  document.querySelectorAll("[data-count]").forEach((el) => {
    const { count: name } = el.dataset;
    if (!LOADERS[name]) el.textContent = num(meta.datasets[name].count);
    else if (home) el.textContent = num(home.counts[name]);
    else load(name).then((records) => { el.textContent = num(records.length); }, () => {});
  });
  // home.json names the new items, so this page needs none of the large files.
  if (home) for (const [short, name] of Object.entries(home.names)) { if (!lookup.items.has(short)) lookup.items.set(short, { ShortName: short, DisplayName: name }); }
  else await core;
  if (state.tab !== "home") return;
  if (timeline.wipe) { renderHomeUpdates(ahead, versions); return; }
  await core;
  const log = await fetchJson("data/changelog.json", []);
  if (state.tab !== "home") return;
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
      <a class="tile" href="#changes"><small>Next forced wipe</small><b>${esc(wipeMoment(next))}</b><span>${esc(countdown(next))}, your time</span></a>
      <a class="tile" href="#upcoming"><small>Coming next</small><b>${coming.length ? count(Math.max(...coming.map((b) => changeCount(b.changes))), "change") : "Nothing new yet"}</b><span>${!ahead?.branches.length ? "Test branches not compared yet" : coming.length ? `on ${esc(coming[0].id)}${coming.length > 1 ? ` and ${num(coming.length - 1)} more` : ""}` : "Test branches match the live game"}</span></a>
    </div>
    ${builds.length ? `<div class="tiles builds">${builds.map(([name, version, at]) => `<a class="tile" href="#versions"><small>${name}</small><b class="mono">${esc(version)}</b><span>${esc(ago(at))}</span></a>`).join("")}</div>` : ""}
    ${items.length ? `<section class="latest"><div class="latest-head"><h2>New items</h2><span>since ${esc(shortDay(timeline.wipe))}</span><a href="#items?show=new">All new items</a></div>${chipGrid(items.slice(0, 12))}</section>` : ""}`;
}

export let hitRun = 0;
export const dropSearch = () => { hitRun++; };
export async function renderHits() {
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
export function closeHits() {
  hitRun++;
  const box = $("#hits");
  if (!box) return;
  box.hidden = true;
  $("#q").setAttribute("aria-expanded", "false");
  $("#q").removeAttribute("aria-activedescendant");
}
export function moveHit(step) {
  const hits = [...document.querySelectorAll("#hits .hit")];
  if (!hits.length) return;
  const at = hits.findIndex((hit) => hit.getAttribute("aria-selected") === "true");
  const next = hits[at < 0 ? (step > 0 ? 0 : hits.length - 1) : (at + step + hits.length) % hits.length];
  hits.forEach((hit) => hit.setAttribute("aria-selected", String(hit === next)));
  $("#q").setAttribute("aria-activedescendant", next.id);
  next.scrollIntoView({ block: "nearest" });
}
