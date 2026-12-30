import { $, atlas, core, esc, link, load, lookup, num } from "./data.js";
import { ratesBar, scaled } from "./rates.js";
import { raidHits } from "./shared.mjs";
import { state } from "./state.js";
import { icon, named, panel } from "./markup.js";
import { table, weaponList } from "./weapons.js";
import { show } from "./app.js";

// ---------- animals and NPCs ----------

let weaponName = "rifle.ak";

/** The weapons to choose from, and how many body hits the chosen one needs for a creature. */
function hitCounter(arsenal) {
  lookup.arsenal = arsenal;
  const weapons = weaponList();
  const weapon = weapons.find((w) => w.name === weaponName) ?? weapons[0];
  if (!weapon) return { picker: "", head: [], cells: () => [] };
  const ammo = arsenal.ammo?.[weapon.usual];
  const damage = weapon.weapon.Melee ?? Object.fromEntries(Object.entries(ammo.Damage).map(([type, n]) => [type, n * ammo.Count * weapon.weapon.Damage]));
  const picker = `<div class="fields"><label class="field"><span>Hits to kill with</span><select id="weapon">${[...weapons].sort((a, b) => nameOf(a.name).localeCompare(nameOf(b.name))).map((w) =>
    `<option value="${esc(w.name)}"${w === weapon ? " selected" : ""}>${esc(nameOf(w.name))}</option>`).join("")}</select></label></div>`;
  return { picker, head: ["Body hits"], cells: (creature) => {
    const needed = raidHits({ Health: creature.Health, Protection: creature.Protection ?? [] }, { Damage: damage });
    return [needed ? num(needed) : null];
  } };
}
const onWeapon = (render) => $("#weapon")?.addEventListener("change", (event) => { weaponName = event.target.value; render(); });
const HITS_NOTE = "Body hits at close range with the usual ammo, every pellet landing. Head shots need fewer and worn armour more.";

const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const head = (title, text) => `<div class="page-head"><h1>${title}</h1><p>${text}</p></div>`;
const waiting = (top, what) => `<div class="page">${top}${panel("Not read yet", `<p class="note">${what} fill in after the next data update.</p>`)}</div>`;

export async function renderAnimals() {
  const [, all, arsenal] = await Promise.all([core, atlas("animals", []), atlas("arsenal", {})]);
  if (state.tab !== "animals") return;
  const top = head("Animals", "Health of each animal and what its body gives when harvested.");
  const animals = all.filter((a) => a.Group !== "NPCs");
  if (!animals.length) { show(waiting(top, "Animals")); return; }
  const harvest = (a) => `<div class="yield-list">${(a.Harvest ?? []).map((h) =>
    `<a href="${link("items", h.Item)}" title="${esc(nameOf(h.Item))}">${icon(h.Item)}<span>${num(scaled(h.Amount, "gather"))} ${esc(nameOf(h.Item))}</span></a>`).join("") || "—"}</div>`;
  const hits = hitCounter(arsenal);
  // Until there is a picture of the animal: its skull, or the first thing it gives.
  const standIn = (a) => (a.Harvest?.find((h) => h.Item.startsWith("skull.")) ?? a.Harvest?.[0])?.Item;
  show(`<div class="page">${top}${ratesBar()}${hits.picker}${["Animals", "Farm animals"].map((group) => {
    const rows = animals.filter((a) => a.Group === group).map((a) => [named(a.Name, standIn(a)), num(a.Health), ...hits.cells(a), harvest(a)]);
    return rows.length ? panel(group, table(["Animal", "Health", ...hits.head, "Harvest"], rows, "stats creatures kills")) : "";
  }).join("")}
    <p class="note">Harvest amounts are the game's full yield for the whole body, before server gather rates. The tool you use changes how much of it you get. ${HITS_NOTE}</p></div>`);
  onWeapon(renderAnimals);
}

export async function renderNpcs() {
  const [, all, loot, arsenal] = await Promise.all([core, atlas("animals", []), load("loot").catch(() => []), atlas("arsenal", {})]);
  if (state.tab !== "npcs") return;
  const top = head("NPCs", "Health of each NPC and the loot it can carry. Open one for every drop and its chance.");
  const npcs = all.filter((a) => a.Group === "NPCs");
  if (!npcs.length) { show(waiting(top, "NPCs")); return; }
  const hits = hitCounter(arsenal);
  const rows = npcs.map((npc) => {
    const carried = loot.find((t) => t.path === npc.Prefab);
    if (!carried) return [named(npc.Name), num(npc.Health), ...hits.cells(npc), null];
    const best = [...carried.drops].sort((a, b) => b.chance - a.chance).slice(0, 6);
    return [named(npc.Name, null, `<a href="${link("loot", carried.id)}">${esc(npc.Name)}</a>`), num(npc.Health), ...hits.cells(npc),
      `<a class="strip" href="${link("loot", carried.id)}">${best.map((d) => icon(d.item, "sm", nameOf(d.item))).join("")}<span>${num(carried.drops.length)} drops</span></a>`];
  });
  show(`<div class="page">${top}${hits.picker}${panel("NPCs", table(["NPC", "Health", ...hits.head, "Likely loot"], rows, "stats creatures kills"))}
    <p class="note">${HITS_NOTE} Most NPCs wear armour or clothing that the figures leave out.</p></div>`);
  onWeapon(renderNpcs);
}
