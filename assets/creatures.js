import { atlas, core, esc, link, load, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel } from "./markup.js";
import { table } from "./weapons.js";
import { show } from "./app.js";

// ---------- animals and NPCs ----------

const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const head = (title, text) => `<div class="page-head"><h1>${title}</h1><p>${text}</p></div>`;
const waiting = (top, what) => `<div class="page">${top}${panel("Not read yet", `<p class="note">${what} fill in after the next data update.</p>`)}</div>`;

export async function renderAnimals() {
  const [, all] = await Promise.all([core, atlas("animals", [])]);
  if (state.tab !== "animals") return;
  const top = head("Animals", "Health of each animal and what its body gives when harvested.");
  const animals = all.filter((a) => a.Group !== "NPCs");
  if (!animals.length) { show(waiting(top, "Animals")); return; }
  const harvest = (a) => `<div class="yield-list">${(a.Harvest ?? []).map((h) =>
    `<a href="${link("items", h.Item)}" title="${esc(nameOf(h.Item))}">${icon(h.Item)}<span>${num(h.Amount)} ${esc(nameOf(h.Item))}</span></a>`).join("") || "—"}</div>`;
  show(`<div class="page">${top}${["Animals", "Farm animals"].map((group) => {
    const rows = animals.filter((a) => a.Group === group).map((a) => [esc(a.Name), num(a.Health), harvest(a)]);
    return rows.length ? panel(group, table(["Animal", "Health", "Harvest"], rows, "stats creatures")) : "";
  }).join("")}
    <p class="note">Harvest amounts are the game's full yield for the whole body, before server gather rates. The tool you use changes how much of it you get.</p></div>`);
}

export async function renderNpcs() {
  const [, all, loot] = await Promise.all([core, atlas("animals", []), load("loot").catch(() => [])]);
  if (state.tab !== "npcs") return;
  const top = head("NPCs", "Health of each NPC and the loot it can carry. Open one for every drop and its chance.");
  const npcs = all.filter((a) => a.Group === "NPCs");
  if (!npcs.length) { show(waiting(top, "NPCs")); return; }
  const rows = npcs.map((npc) => {
    const carried = loot.find((t) => t.path === npc.Prefab);
    if (!carried) return [esc(npc.Name), num(npc.Health), null];
    const best = [...carried.drops].sort((a, b) => b.chance - a.chance).slice(0, 6);
    return [`<a href="${link("loot", carried.id)}">${esc(npc.Name)}</a>`, num(npc.Health),
      `<a class="strip" href="${link("loot", carried.id)}">${best.map((d) => icon(d.item, "sm", nameOf(d.item))).join("")}<span>${num(carried.drops.length)} drops</span></a>`];
  });
  show(`<div class="page">${top}${panel("NPCs", table(["NPC", "Health", "Likely loot"], rows, "stats creatures"))}</div>`);
}
