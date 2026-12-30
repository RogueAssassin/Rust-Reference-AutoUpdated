import { categoryName, rarityName } from "./shared.mjs";
import { $, core, esc, fetchJson, keyOf, link, load, num, recent, timeline } from "./data.js";
import { SORTS, VIEWS, folderOf } from "./datasets.js";
import { AUTO_BATCHES, BATCH, SITE, describe, lastList, listHash, listMemory, listing, matches, search, setListing, state, suggestion } from "./state.js";
import { breakable, duration, icon, named, pill } from "./markup.js";
import { contentPill, freshPill } from "./records.js";
import { rates, scaled } from "./rates.js";
import { SEARCH_ICON } from "./home.js";
import { day, shortDay } from "./pages.js";
import { markNav, restoring, show } from "./app.js";

// ---------- lists ----------

const describePrefab = (r) => {
  const parts = r.Components ?? [];
  return [...parts.slice(0, 2).map((name) => [name]), ...(parts.length > 2 ? [[`+${parts.length - 2}`]] : [])];
};
const shortTime = (bp) => `${bp.WorkbenchLevelRequired ? `Workbench ${bp.WorkbenchLevelRequired}` : "No workbench"} · ${duration(bp.Time / rates().craft)}`;
const CARDS = {
  items: (r) => ({ code: r.ShortName, line: r.Description, pills: [...(r.Rarity ? [[rarityName(r.Rarity), `rarity-${r.Rarity}`]] : []), [categoryName(r.Category)], ...(r.Hidden ? [["Hidden", "warn"]] : [])] }),
  blueprints: (r) => ({ code: r.Item.ShortName, line: r.Ingredients.map((g) => `${num(g.Amount)} ${g.Item.DisplayName}`).join(", "), pills: [[shortTime(r)]] }),
  entities: (r) => ({ code: r.ID, path: folderOf(r.Path), pills: describePrefab(r) }),
  loot: (r) => ({
    code: r.name, path: folderOf(r.path), strip: r.drops.slice(0, 7).map((d) => d.item),
    pills: [[r.drops.length === 1 ? "1 drop" : `${num(r.drops.length)} drops`], ...(r.scrap ? [[`${num(scaled(r.scrap, "loot"))} scrap`]] : [])],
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
    return `<a class="entry line" ${open}><span class="who"><b class="plain">${named(title)}</b><code>${breakable(record.prefab)}</code></span><span class="pills">${record.contents.map(contentPill).join("")}</span><span class="type">${esc(record.type)}${record.tier ? `<small>${esc(record.tier)}</small>` : ""}</span><span class="value">${esc((record.size ?? "—").replace(" x ", " × "))}</span></a>`;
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

export function filterBar(tab) {
  const option = (value, label, current) => `<option value="${esc(value)}" ${current === value ? "selected" : ""}>${esc(label)}</option>`;
  return VIEWS[tab].filters.map((filter) =>
    `<select data-filter="${filter.id}" aria-label="${esc(filter.label)}">${filter.options.map(([value, label]) => option(value, label, state.filters[filter.id] ?? "")).join("")}</select>`).join("")
    + `<select data-sort aria-label="Sort">${SORTS.map(([value, label]) => option(value, label, state.sort)).join("")}</select>`;
}

export async function renderList() {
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
  setListing({ tab, records, found, shown: 0 });
  lastList[tab] = location.hash;
  markNav();
  const better = !found.length && state.q && ["items", "blueprints", "loot"].includes(tab) ? suggestion(state.q) : null;
  const count = found.length === records.length ? `${num(records.length)} ${name}` : `${num(found.length)} of ${num(records.length)} ${name}`;
  if ($("#count").textContent !== count) $("#count").textContent = count; // status region: don't re-announce the same text
  $("#results").innerHTML = found.length ? "" : `<div class="message"><h2>No matching ${name}</h2><p>${better ? `Did you mean <a href="${esc(listHash(tab, { ...state, q: better }))}">${esc(better)}</a>?` : "Try fewer words or clear the filters."}</p><button type="button" class="action" data-clear>Clear search and filters</button></div>`;
  addBatch(Math.max(shown, BATCH));
}
export function addBatch(size = BATCH) {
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
export const nearEnd = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) addBatch(); }, { rootMargin: "600px" });

export function applyList() {
  history.replaceState(null, "", listHash(state.tab, state)); // no history entry per keystroke
  if (listing.tab !== state.tab) return; // still loading: the first fill reads the new state
  window.scrollTo(0, 0);
  fillList(listing.records);
}
