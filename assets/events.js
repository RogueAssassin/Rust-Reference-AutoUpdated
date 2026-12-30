import { atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { duration, icon, panel, percent, picture } from "./markup.js";
import { table } from "./weapons.js";
import { show } from "./app.js";
import { RAID_TOOLS, raidHits } from "./shared.mjs";

// ---------- world events and hazards ----------

// Server settings that time the events, with how the value is counted (seconds in each).
const TIMERS = [["cargoship.event_duration_minutes", "Cargo Ship stays", 60], ["cargoship.dock_time", "Cargo Ship waits at a harbour", 1], ["cargoship.loot_round_spacing_minutes", "Between loot rounds on the Cargo Ship", 60],
  ["cargoship.egress_duration_minutes", "Cargo Ship takes to leave", 60], ["heli.lifetimeminutes", "Patrol Helicopter stays", 60], ["bradley.respawndelayminutes", "Bradley returns after", 60],
  ["hackablelockedcrate.requiredhackseconds", "Locked crate hack", 1], ["hackablelockedcrate.decayseconds", "Unhacked locked crate lasts", 1], ["travellingvendor.alive_time_seconds", "Travelling Vendor stays", 1]];
const RADIATION = 17; // the radiation slot of an item's protection
const LEVELS = ["Minimal", "Low", "Medium", "High"];
const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const item = (short) => `<a href="${link("items", short)}">${icon(short)}<span>${esc(nameOf(short))}</span></a>`;

export async function renderEvents() {
  const [, data, raid, stats] = await Promise.all([core, atlas("events", {}), atlas("raid", {}), atlas("stats", {})]);
  if (state.tab !== "events") return;
  const head = '<div class="page-head"><h1>Events and hazards</h1><p>The Patrol Helicopter, Bradley, the Cargo Ship and radiation.</p></div>';
  if (!data.vehicles?.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Event figures fill in after the next data update.</p>')}</div>`); return; }

  const vehicles = data.vehicles.map((v) => {
    const hits = RAID_TOOLS.flatMap((name) => {
      const explosive = raid.explosives?.[name];
      const count = explosive && v.Protection ? raidHits(v, explosive) : null;
      return count ? [[item(name), num(count)]] : [];
    });
    const spots = (v.WeakSpots ?? []).map((s) => [/engine|main/.test(s.Bone) ? "Main rotor" : /tail/.test(s.Bone) ? "Tail rotor" : esc(s.Bone), num(s.Health)]);
    return panel(v.Name, `${picture(v.Name, null, "xl")}<div class="facts"><div><small>Health</small><b>${num(v.Health)}</b></div><div><small>Crates dropped</small><b>up to ${num(v.Crates)}</b></div></div>
      ${spots.length ? table(["Weak spot", "Health"], spots, "stats") : ""}
      ${hits.length ? table(["Direct hits to destroy", "Needed"], hits, "stats") : ""}`);
  }).join("");

  const timers = TIMERS.flatMap(([name, label, unit]) => {
    const value = data.timers?.[name];
    return value > 0 ? [[esc(label), duration(value * unit).replace(/ 0s$/, "")]] : [];
  });
  const clothes = Object.entries(stats).map(([short, s]) => [short, s.protection?.[RADIATION] ?? 0, lookup.items.get(short)])
    .filter(([, guard, it]) => guard > 0 && it && !it.Hidden && !it.RedirectOf).sort((a, b) => b[1] - a[1]);

  show(`<div class="page">${head}${vehicles}
    ${timers.length ? panel("Event timers", `<p class="note">The game's default server settings.</p>${table(["What", "Time"], timers, "stats")}`) : ""}
    ${data.radiation?.length ? panel("Radiation zones", `<p class="note">The strength of each level of radiation zone in the game's code. Higher is more dangerous.</p>${table(["Zone", "Strength"], data.radiation.map((n, i) => [LEVELS[i] ?? `Level ${i + 1}`, num(n)]), "stats")}`) : ""}
    ${clothes.length ? panel("Radiation protection", table(["Worn", "Protection"], clothes.map(([short, guard]) => [item(short), percent(guard)]), "stats")) : ""}</div>`);
}
