// The entry point: routing and events. Each other section of the site is its own file.
import { $, esc, fetchJson, load, loadError } from "./data.js";
import { PAGES, VIEWS } from "./datasets.js";
import { SITE, fresh, lastList, listHash, listMemory, listing, parseHash, setListing, state } from "./state.js";
import { renderRaids } from "./raiding.js";
import { renderWeapons } from "./weapons.js";
import { renderShops } from "./shops.js";
import { renderCalculators } from "./calculators.js";
import { renderBinds } from "./binds.js";
import { renderGenetics } from "./genetics.js";
import { renderLivestock } from "./livestock.js";
import { renderPuzzles } from "./puzzles.js";
import { renderTechTree } from "./techtree.js";
import { renderVehicles } from "./vehicles.js";
import { renderBuilding } from "./building.js";
import { renderGathering } from "./gathering.js";
import { renderEvents } from "./events.js";
import { renderOdds } from "./odds.js";
import { renderCompare } from "./compare.js";
import { renderAnimals, renderNpcs } from "./creatures.js";
import { renderCctv } from "./cctv.js";
import { renderElectricity } from "./electricity.js";
import { renderRecipes } from "./recipes.js";
import { renderSkins } from "./skins.js";
import { renderRecord, selectSubtab } from "./records.js";
import { addBatch, applyList, filterBar, nearEnd, renderList } from "./lists.js";
import { SEARCHED, closeHits, dropSearch, moveHit, renderHits, renderHome } from "./home.js";
import { ago, renderApi, renderReleases, renderSyncLog, renderUpcoming, renderVersions, when } from "./pages.js";

// ---------- routing & events ----------

/** Replace the page content; `busy` marks it as still loading. */
export function show(html, busy = false) {
  $("#app").innerHTML = html;
  if (busy) $("#app").setAttribute("aria-busy", "true"); else $("#app").removeAttribute("aria-busy");
}

export function markNav() {
  $("#nav").querySelectorAll("a").forEach((a) => {
    const { tab } = a.dataset, active = tab === state.tab;
    if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    // Other datasets reopen with their last search; the current one resets to the full list.
    a.setAttribute("href", (!active && lastList[tab]) || `#${tab}`);
  });
  // A menu's button is marked when the current page is inside it.
  $("#nav").querySelectorAll(".group").forEach((group) => group.classList.toggle("current", Boolean(group.querySelector("[aria-current]"))));
}

/** Open one of the header menus and close the others; with nothing given, close them all. */
function openMenu(button = null) {
  $("#nav").querySelectorAll("button").forEach((other) => {
    const open = other === button;
    other.setAttribute("aria-expanded", String(open));
    other.nextElementSibling.hidden = !open;
  });
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("#nav button");
  openMenu(button?.getAttribute("aria-expanded") === "false" ? button : null);
});
$("#nav").addEventListener("focusout", (event) => {
  const group = event.target.closest(".group");
  if (group && event.relatedTarget && !group.contains(event.relatedTarget)) openMenu();
});
// Before the page's own Escape handling, which would leave the record being read.
document.addEventListener("keydown", (event) => {
  const button = event.key === "Escape" && $('#nav button[aria-expanded="true"]');
  if (!button) return;
  event.stopImmediatePropagation();
  openMenu();
  button.focus();
}, true);

export let restoring = false; // true when returning to a list (Back, breadcrumb, Escape), false when a link opened it
let followed = false; // set by a click on an ordinary in-page link just before the hash changes

async function route() {
  Object.assign(state, parseHash());
  restoring = !followed;
  followed = false;
  nearEnd.disconnect();
  setListing({ tab: null, found: [], shown: 0 });
  dropSearch();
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
      await { raids: renderRaids, weapons: renderWeapons, shops: renderShops, calculators: renderCalculators, binds: renderBinds, genetics: renderGenetics, livestock: renderLivestock, puzzles: renderPuzzles, techtree: renderTechTree, vehicles: renderVehicles, building: renderBuilding, gathering: renderGathering, events: renderEvents, odds: renderOdds, compare: renderCompare, animals: renderAnimals, npcs: renderNpcs, cctv: renderCctv, electricity: renderElectricity, recipes: renderRecipes, skins: renderSkins, changes: renderReleases, upcoming: renderUpcoming, versions: renderVersions, synclog: renderSyncLog, api: renderApi }[tab]();
      if (state.tab === tab) $("#app").removeAttribute("aria-busy");
    } else await (key == null ? renderList() : renderRecord());
    if (state.tab === tab && state.key === key && !(VIEWS[tab] && key == null)) restorePage();
  } catch (error) {
    if (state.tab !== tab || state.key !== key) return;
    show(`<div class="page-head"><h1>${esc(VIEWS[tab]?.label ?? PAGES[tab] ?? SITE)}</h1></div>${loadError(error)}`);
  }
}

// Remember where a list was left, before the next page replaces it.
export let current = location.hash;
export const rememberHash = () => { current = location.hash; };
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
  if (target.closest("[data-retry]")) { route(); return; }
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
