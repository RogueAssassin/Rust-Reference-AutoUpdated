import { rawCost, raidHits, raidPlan, RAID_TOOLS } from "./shared.mjs";
import { $, atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel, percent } from "./markup.js";
import { rememberHash, show } from "./app.js";

// ---------- raiding ----------

// Building grade -> [row label, the item whose picture stands for it].
export const GRADES = { wood: ["Wood", "wood"], stone: ["Stone", "stones"], metal: ["Sheet metal", "metal.fragments"], toptier: ["Armoured", "metal.refined"] };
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

export function raidingPanel(short) {
  const target = lookup.raid.deployables?.[short], item = lookup.items.get(short);
  if (!target || !item || item.RedirectOf) return "";
  return panel("Raiding", raidNotes() + raidTable([{ label: item.DisplayName, href: link("items", short), picture: short, target }], "Target"));
}

const MAX_PIECES = 200;

// The path is kept in the address, so a plan can be shared.
function planner(rows) {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const path = new Map();
  for (const part of (new URLSearchParams(location.hash.split("?")[1] ?? "").get("path") ?? "").split(",")) {
    const [key, amount] = part.split(":");
    if (byKey.has(key)) path.set(key, clampPieces(amount));
  }
  const tools = RAID_TOOLS.filter((name) => lookup.raid.explosives?.[name]);
  const explosives = Object.fromEntries(tools.map((name) => [name, lookup.raid.explosives[name]]));
  const sulfur = Object.fromEntries(tools.map((name) => [name, sulfurOf(name)]));
  const nameOf = (name) => lookup.items.get(name)?.DisplayName ?? name;
  const output = () => {
    const entries = [...path];
    history.replaceState(null, "", entries.length ? `#raids?${new URLSearchParams({ path: entries.map((e) => e.join(":")).join(",") })}` : "#raids");
    rememberHash();
    const out = $("#raid-out");
    if (!entries.length) { out.innerHTML = '<p class="note">Add each wall and door on the way in.</p>'; return; }
    const { totals, cheapest } = raidPlan(entries.map(([key, amount]) => ({ target: byKey.get(key).target, amount })), explosives, sulfur);
    const mix = Object.entries(cheapest.use).map(([tool, count]) => `${num(count)} × ${nameOf(tool)}`).join(", ");
    out.innerHTML = `<p><b>Cheapest: ${esc(mix)}</b>, ${num(Math.round(cheapest.sulfur))} sulfur.${cheapest.missing ? " Some pieces cannot be destroyed with these." : ""}</p>
      <ul class="boosts">${tools.map((tool) => `<li><b>${esc(nameOf(tool))} only</b>: ${totals[tool] ? `${num(totals[tool].count)}, ${num(Math.round(totals[tool].sulfur))} sulfur` : "cannot get through everything here"}</li>`).join("")}</ul>`;
  };
  const list = () => {
    $("#raid-list").innerHTML = [...path].map(([key, amount]) => `<div class="queued">${icon(byKey.get(key).picture)}<span><b>${esc(byKey.get(key).label)}</b></span>
      <input type="number" min="1" max="${MAX_PIECES}" inputmode="numeric" value="${amount}" data-pieces="${esc(key)}" aria-label="How many ${esc(byKey.get(key).label)}"><button type="button" class="action" data-drop="${esc(key)}" aria-label="Remove ${esc(byKey.get(key).label)}">Remove</button></div>`).join("");
    output();
  };
  const box = $("#raid-planner");
  box.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button?.dataset.drop) return;
    const at = [...box.querySelectorAll("[data-drop]")].indexOf(button);
    path.delete(button.dataset.drop);
    list();
    const left = box.querySelectorAll("[data-drop]");
    (left[Math.min(at, left.length - 1)] ?? $("#raid-add")).focus();
  });
  box.addEventListener("change", (event) => {
    const { target } = event;
    if (target.id === "raid-add" && target.value) { path.set(target.value, (path.get(target.value) ?? 0) + 1); target.value = ""; list(); }
    else if (target.dataset.pieces) { path.set(target.dataset.pieces, clampPieces(target.value)); list(); }
  });
  list();
}
const clampPieces = (value) => Math.min(MAX_PIECES, Math.max(1, Math.floor(Number(value)) || 1));

export async function renderRaids() {
  const [, raid] = await Promise.all([core, atlas("raid", {})]);
  if (state.tab !== "raids") return;
  lookup.raid = raid;
  const building = (raid.structures ?? []).filter((s) => GRADES[s.Name]).sort((a, b) => a.Grade - b.Grade)
    .map((s) => ({ key: s.Name, label: GRADES[s.Name][0], href: link("items", GRADES[s.Name][1]), picture: GRADES[s.Name][1], target: s }));
  const rest = Object.entries(raid.deployables ?? {}).flatMap(([name, target]) => {
    const item = lookup.items.get(name);
    return item && !item.RedirectOf && !item.Hidden ? [{ key: name, label: item.DisplayName, href: link("items", name), picture: name, target }] : [];
  }).sort((a, b) => a.label.localeCompare(b.label));
  const groups = [["Walls, floors and foundations", building], ...RAID_GROUPS.map(([title]) => [title, []])];
  for (const row of rest) {
    const at = RAID_GROUPS.findIndex(([, pattern]) => pattern.test(row.picture));
    if (at >= 0) groups[at + 1][1].push(row);
  }
  show(`<div class="page"><div class="page-head"><h1>Raiding</h1><p>How many explosives it takes to get through, and what they cost in sulfur.</p></div>
    ${building.length ? `<section class="panel" id="raid-planner"><h2>Plan a raid</h2><div class="fields"><label class="field"><span>Add a wall or door</span><select id="raid-add"><option value="">Choose…</option>${[...building, ...rest].map((row) => `<option value="${esc(row.key)}">${esc(row.label)}${GRADES[row.key] ? " wall or foundation" : ""}</option>`).join("")}</select></label></div><div id="raid-list" class="queue"></div><div id="raid-out" aria-live="polite"></div></section>` : ""}
    ${building.length ? raidNotes() + groups.filter(([, rows]) => rows.length).map(([title, rows]) => panel(title, raidTable(rows, "Target"))).join("") : '<p class="note">Raid data is not available yet. It arrives with the next game update check.</p>'}</div>`);
  if (building.length) planner([...building, ...rest]);
}
