import { $, atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { duration, icon, panel } from "./markup.js";
import { table } from "./weapons.js";
import { ratesBar, rates, scaled } from "./rates.js";
import { show } from "./app.js";
import { categoryName, rarityName } from "./shared.mjs";
import { EFFECTS, PROTECTION } from "./stats.js";

// ---------- compare any items ----------

const SLOTS = 3;

/** Every figure known for an item, as label -> [number to compare by, how it reads]. */
function figures(item, stats = {}) {
  const found = new Map();
  const add = (label, value, text = num(value)) => { if (value != null) found.set(label, [value, text]); };
  const bp = lookup.blueprints.get(item.ShortName);
  found.set("Category", [null, esc(categoryName(item.Category))]);
  if (item.Rarity) found.set("Rarity", [null, esc(rarityName(item.Rarity))]);
  add("Stack size", scaled(item.Stack, "stack"));
  if (bp) {
    add("Workbench", bp.WorkbenchLevelRequired);
    add("Craft time", bp.Time / rates().craft, duration(bp.Time / rates().craft));
    found.set("Ingredients", [null, bp.Ingredients.map((g) => `${num(g.Amount)} ${esc(g.Item.DisplayName)}`).join("<br>")]);
    add("Research scrap", bp.ScrapRequired || null);
  }
  if (stats.condition) add("Durability", stats.condition.max);
  if (stats.slots) add("Carry slots", stats.slots);
  for (const [index, label] of PROTECTION) if (stats.protection?.[index]) add(`${label} protection`, stats.protection[index], `${Math.round(stats.protection[index] * 100)}%`);
  for (const effect of stats.effects ?? []) {
    const label = EFFECTS[effect.type];
    if (label) add(label, effect.amount, `${num(effect.amount)}${effect.time ? ` over ${duration(effect.time)}` : ""}`);
  }
  return found;
}

export async function renderCompare() {
  const [, stats] = await Promise.all([core, atlas("stats", {})]);
  if (state.tab !== "compare") return;
  const items = [...lookup.items.values()].filter((i) => !i.Hidden && !i.RedirectOf);
  const picked = (state.key ?? "metal.facemask,coffeecan.helmet").split(",").filter((s) => lookup.items.has(s)).slice(0, SLOTS);
  const columns = picked.map((short) => figures(lookup.items.get(short), stats[short]));
  const labels = [...new Set(columns.flatMap((c) => [...c.keys()]))];
  const rows = labels.map((label) => [esc(label), ...columns.map((c) => c.get(label)?.[1] ?? null)]);
  const heads = picked.map((short) => `<a href="${link("items", short)}">${icon(short)}<span>${esc(lookup.items.get(short).DisplayName)}</span></a>`);

  show(`<div class="page"><div class="page-head"><h1>Compare items</h1><p>Armour, food, gear or anything else, side by side. Guns have their own table under <a href="#weapons">Weapons</a>.</p></div>
    ${ratesBar()}
    <section class="panel"><div class="fields">${Array.from({ length: SLOTS }, (_, i) => `<label class="field"><span>Item ${i + 1}</span><input data-item list="compare-items" value="${esc(lookup.items.get(picked[i])?.DisplayName ?? "")}" placeholder="Type a name"></label>`).join("")}</div>
      <datalist id="compare-items">${items.map((i) => `<option value="${esc(i.DisplayName)}">`).join("")}</datalist>
      ${picked.length ? table(["", ...heads], rows, "compare") : '<p class="note">Choose an item to see its figures.</p>'}</section></div>`);

  const byName = new Map(items.map((i) => [i.DisplayName.toLowerCase(), i.ShortName]));
  $("#app").querySelectorAll("[data-item]").forEach((input) => input.addEventListener("change", () => {
    const names = [...$("#app").querySelectorAll("[data-item]")].map((i) => i.value.trim().toLowerCase()).flatMap((v) => byName.get(v) ?? (lookup.items.has(v) ? v : []));
    location.hash = link("compare", names.join(",")).replaceAll("%2C", ",");
  }));
}
