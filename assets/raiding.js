import { rawCost, raidHits, RAID_TOOLS } from "./shared.mjs";
import { atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel, percent } from "./markup.js";
import { show } from "./app.js";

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

export async function renderRaids() {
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
