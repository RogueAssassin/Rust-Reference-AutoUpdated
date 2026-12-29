import { message } from "./records.js";
import { RAID_TOOLS, raidHits, slug } from "./shared.mjs";
import { atlas, core, esc, link, lookup, num } from "./data.js";
import { SITE, state } from "./state.js";
import { icon, panel } from "./markup.js";
import { nameOf, table } from "./weapons.js";
import { show } from "./app.js";

// ---------- vehicles ----------

const GROUPS = ["Air", "Water", "Land", "Rail", "Siege"];
const perMinute = (perSecond) => `${num(Math.round(perSecond * 600) / 10)} a minute`;

export async function renderVehicles() {
  const [, vehicles, raid] = await Promise.all([core, atlas("vehicles", []), atlas("raid", {})]);
  if (state.tab !== "vehicles") return;
  const chosen = vehicles.find((v) => slug(v.Name) === state.key);
  if (chosen) return detail(chosen, raid);
  if (state.key && vehicles.length) { show(message("Vehicle not found", `"${state.key}" is not in the vehicle list.`, '<a class="action" href="#vehicles">All vehicles</a>', 1)); return; }
  const head = '<div class="page-head"><h1>Vehicles</h1><p>Health, seats, fuel use and what it takes to destroy each one.</p></div>';
  if (!vehicles.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Vehicles fill in after the next data update.</p>')}</div>`); return; }
  const picture = (v) => { const item = lookup.itemByPrefab.get(v.Prefab); return item ? icon(item.ShortName) : ""; };
  show(`<div class="page">${head}${GROUPS.map((group) => {
    const rows = vehicles.filter((v) => v.Group === group).map((v) => [
      `<a href="${link("vehicles", slug(v.Name))}">${picture(v)}${esc(v.Name)}</a>`, num(v.Health), v.Seats || null, v.Fuel ? perMinute(v.Fuel) : null,
    ]);
    return rows.length ? panel(group, table(["Vehicle", "Health", "Seats", "Fuel at full throttle"], rows, "stats")) : "";
  }).join("")}
    <p class="note">Modular cars are not listed: their health and fuel use depend on the modules and engine parts fitted.</p></div>`);
}

function detail(vehicle, raid) {
  document.title = `${vehicle.Name} · ${SITE}`;
  const item = lookup.itemByPrefab.get(vehicle.Prefab);
  const facts = [["Health", num(vehicle.Health)], vehicle.Seats && ["Seats", num(vehicle.Seats)], vehicle.Fuel && ["Fuel at full throttle", perMinute(vehicle.Fuel)],
    vehicle.IdleFuel && ["Fuel while idling", perMinute(vehicle.IdleFuel)], vehicle.Fuel && ["On 500 fuel", `about ${num(Math.floor(500 / vehicle.Fuel / 60))} minutes at full throttle`]].filter(Boolean);
  const hits = RAID_TOOLS.flatMap((name) => {
    const explosive = raid.explosives?.[name];
    const count = explosive && vehicle.Protection ? raidHits(vehicle, explosive) : null;
    return count ? [[`<a href="${link("items", name)}">${icon(name)}<span>${esc(nameOf(name))}</span></a>`, num(count)]] : [];
  });
  show(`<div class="page"><p><a href="#vehicles">← All vehicles</a></p><div class="page-head"><h1>${esc(vehicle.Name)}</h1></div>
    ${panel("Figures", `<div class="facts">${facts.map(([label, value]) => `<div><small>${esc(label)}</small><b>${esc(value)}</b></div>`).join("")}</div>${item ? `<p><a href="${link("items", item.ShortName)}">Item: ${esc(item.DisplayName)}</a></p>` : ""}`)}
    ${hits.length ? panel("To destroy it", `<p class="note">From full health with direct hits. Splash and moving targets are not counted.</p>${table(["Explosive", "Needed"], hits, "stats")}`) : ""}</div>`);
}
