import { categoryName, rawCost, recycleOutput, upkeepShare, upkeepBrackets, upkeepGroup, smelt, canCook } from "./shared.mjs";
import { rates, ratesBar } from "./rates.js";
import { $, atlas, core, esc, load, lookup, num } from "./data.js";
import { state } from "./state.js";
import { FOOD, RECYCLERS, duration, itemChip, panel, percent } from "./markup.js";
import { GRADES } from "./raiding.js";
import { nameOf } from "./weapons.js";
import { show } from "./app.js";

// ---------- calculators ----------

// What the reader filled in: a change of server rates draws the page again, and it stays.
const filled = new Map();
const field = (label, control) => `<label class="field"><span>${esc(label)}</span>${control}</label>`;
const options = (list, chosen) => list.map(([value, label]) => `<option value="${esc(value)}"${value === chosen ? " selected" : ""}>${esc(label)}</option>`).join("");
const numberInput = (id, value) => `<input id="${id}" type="number" min="0" max="1000000" inputmode="numeric" value="${value}">`;
const read = (id) => Math.min(1e6, Math.max(0, Math.floor(Number(document.getElementById(id).value) || 0)));
const chips = (pairs) => `<div class="chips">${pairs.map(([name, n]) => itemChip(name, Math.ceil(n - 1e-6))).join("")}</div>`;
const BLOCKS = [["foundation", "Square foundations", 4], ["foundation.triangle", "Triangle foundations", 0], ["wall", "Walls", 8], ["wall.doorway", "Doorways", 1], ["wall.window", "Windows", 0], ["wall.frame", "Wall frames", 0], ["wall.half", "Half walls", 0], ["wall.low", "Low walls", 0], ["floor", "Square floors and ceilings", 4], ["floor.triangle", "Triangle floors", 0], ["floor.frame", "Floor frames", 0], ["roof", "Roofs", 0], ["block.stair.ushape", "Stairs", 0], ["foundation.steps", "Steps", 0]];
const DOORS = [["door.hinged.wood", "Wooden doors"], ["door.hinged.metal", "Sheet metal doors"], ["door.hinged.toptier", "Armoured doors"], ["door.double.hinged.metal", "Sheet metal double doors"], ["wall.frame.garagedoor", "Garage doors"], ["floor.ladder.hatch", "Ladder hatches"]];

export async function renderCalculators() {
  const [, industry, convars, recyclerData] = await Promise.all([core, atlas("industry", {}), load("convars"), atlas("recyclers", {})]);
  if (state.tab !== "calculators") return;
  const head = '<div class="page-head"><h1>Calculators</h1><p>Work out what something costs to craft, keep up or smelt, and what it recycles into.</p></div>';
  const craftable = [...lookup.blueprints].filter(([name, bp]) => bp.UserCraftable && lookup.items.has(name) && bp.Ingredients.length)
    .map(([name]) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
  const ovens = Object.keys(industry.ovens ?? {}).filter((name) => lookup.items.has(name) && !lookup.items.get(name).Hidden && !lookup.items.get(name).RedirectOf && inputsOf(industry, name).length)
    .map((name) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
  const grades = Object.keys(industry.grades ?? {}).sort((a, b) => Object.keys(GRADES).indexOf(a) - Object.keys(GRADES).indexOf(b)).map((g) => [g, GRADES[g][0]]);
  const walls = Object.entries(industry.walls ?? {}).filter(([name]) => lookup.items.has(name) && !lookup.items.get(name).Hidden && !lookup.items.get(name).RedirectOf && lookup.blueprints.has(name))
    .sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0])));
  const recyclers = RECYCLERS.flatMap(([label, type, powered]) => {
    const config = recyclerData[type];
    const efficiency = powered ? config?.EfficiencyPowergridStage > 0 && config.PowergridEfficiency : config?.Efficiency;
    return efficiency ? [{ label, efficiency }] : [];
  });
  const recyclable = [...lookup.blueprints].filter(([name, bp]) => lookup.items.has(name) && !lookup.items.get(name).Hidden && lookup.items.get(name).Category !== FOOD && recycleOutput(bp, 0.5).length)
    .map(([name]) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
  show(`<div class="page">${head}
    ${ratesBar()}
    ${panel("Crafting", `<div class="fields">${field("Item", `<select id="craft-item">${options(craftable, "explosive.timed")}</select>`)}${field("How many", numberInput("craft-count", 1))}</div><div id="craft-out" aria-live="polite"></div>`)}
    ${grades.length ? panel("Upkeep", `<p class="note">What a base costs per day. Set how many of each you have; mixed grades can be added up one grade at a time.</p><div class="fields">${field("Grade", `<select id="upkeep-grade">${options(grades, "stone")}</select>`)}${BLOCKS.map(([id, label, start]) => field(label, numberInput(`block-${id}`, start))).join("")}${DOORS.map(([id, label]) => field(label, numberInput(`door-${id}`, id === "door.hinged.metal" ? 1 : 0))).join("")}${walls.map(([id]) => field(nameOf(id), numberInput(`wall-${id}`, 0))).join("")}${field("Players authorised", numberInput("upkeep-players", 1))}</div><div id="upkeep-out" aria-live="polite"></div>`) : ""}
    ${ovens.length ? panel("Smelting and cooking", `<div class="fields">${field("Oven", `<select id="smelt-oven">${options(ovens, "furnace")}</select>`)}${field("Put in", '<select id="smelt-item"></select>')}${field("How many", numberInput("smelt-count", 1000))}</div><div id="smelt-out" aria-live="polite"></div>`) : ""}
    ${recyclers.length ? panel("Recycling", `<div class="fields">${field("Item", `<select id="recycle-item">${options(recyclable, "techparts")}</select>`)}${field("How many", numberInput("recycle-count", 10))}${field("Recycler", `<select id="recycle-at">${options(recyclers.map((r, i) => [String(i), `${r.label} (${percent(r.efficiency)})`]), "0")}</select>`)}</div><div id="recycle-out" aria-live="polite"></div>`) : ""}</div>`);

  const craft = () => {
    const bp = lookup.blueprints.get($("#craft-item").value), wanted = read("craft-count");
    const batches = Math.ceil(wanted / bp.CraftAmount);
    const scaled = { ...bp, Ingredients: bp.Ingredients.map((g) => ({ ...g, Amount: g.Amount * batches })) };
    const crafted = bp.Ingredients.some((g) => lookup.blueprints.get(g.Item.ShortName)?.UserCraftable);
    $("#craft-out").innerHTML = batches ? `<p class="note">Makes ${num(batches * bp.CraftAmount)}. Crafting time ${duration((batches * bp.Time) / rates().craft)} without a workbench speed bonus.</p>
      ${chips(scaled.Ingredients.map((g) => [g.Item.ShortName, g.Amount]))}${crafted ? `<h3>Total raw materials</h3>${chips(rawCost(scaled, lookup.blueprints))}` : ""}` : "";
  };

  const setting = (name) => convars.find((c) => c.Name === name)?.DefaultValue;
  const convar = (name) => Number(setting(name));
  const upkeep = () => {
    const grade = industry.grades[$("#upkeep-grade").value], costs = new Map();
    const blocks = BLOCKS.reduce((sum, [id]) => sum + read(`block-${id}`), 0), doors = DOORS.reduce((sum, [id]) => sum + read(`door-${id}`), 0);
    const group = upkeepGroup(read("upkeep-players"), setting);
    const blockShare = upkeepShare(blocks, upkeepBrackets(convar, false)) * group, doorShare = upkeepShare(doors, upkeepBrackets(convar, true)) * group;
    const add = (name, n) => { if (n * rates().upkeep > 0) costs.set(name, (costs.get(name) ?? 0) + n * rates().upkeep); };
    for (const [id] of BLOCKS) add(grade.Item, read(`block-${id}`) * grade.Amount * (industry.blocks[id] ?? 0) * blockShare);
    // Doors and external walls are charged on the resources in their crafting cost.
    const crafted = (id, n, share) => {
      const bp = lookup.blueprints.get(id);
      for (const g of bp?.Ingredients ?? []) if (categoryName(lookup.items.get(g.Item.ShortName)?.Category) === "Resources") add(g.Item.ShortName, (n * g.Amount * share) / bp.CraftAmount);
    };
    for (const [id] of DOORS) crafted(id, read(`door-${id}`), doorShare);
    for (const [id, multiplier] of walls) crafted(id, read(`wall-${id}`), multiplier * convar("decay.high_wall_upkeep") * group);
    $("#upkeep-out").innerHTML = costs.size ? `<p class="note">Per 24 hours: ${percent(blockShare * rates().upkeep)} of the building's cost${doors ? `, ${percent(doorShare * rates().upkeep)} of the doors'` : ""}${group > 1 ? `, including ${percent(group - 1)} extra for a large group` : ""}.</p>${chips([...costs])}` : '<p class="note">Nothing to keep up.</p>';
  };

  const inputs = () => {
    const before = $("#smelt-item").value, list = inputsOf(industry, $("#smelt-oven").value);
    $("#smelt-item").innerHTML = options(list, list.some(([name]) => name === before) ? before : ["metal.ore", "crude.oil", "meat.boar"].find((usual) => list.some(([name]) => name === usual)));
  };
  const smelting = () => {
    const oven = industry.ovens[$("#smelt-oven").value], input = $("#smelt-item").value, cooking = industry.cooking[input];
    const burn = oven.Fuel ? lookup.items.get(oven.Fuel)?.ItemMod_Burnable : null;
    const n = read("smelt-count"), result = smelt(oven, cooking, n, burn);
    const got = [[cooking.Into, result.output]];
    // Cooking some things makes charcoal too: one total for it.
    if (result.byproduct && burn.ByproductItemShortName === cooking.Into) got[0][1] += result.byproduct;
    else if (result.byproduct) got.push([burn.ByproductItemShortName, result.byproduct]);
    $("#smelt-out").innerHTML = n ? `<p class="note">Takes ${duration(result.seconds)} with one stack going in${burn ? "" : " and no fuel"}.</p>
      ${burn ? `<h3>Fuel</h3>${chips([[oven.Fuel, result.fuel]])}` : ""}<h3>You get</h3>${chips(got)}` : "";
  };

  const recycling = () => {
    const bp = lookup.blueprints.get($("#recycle-item").value), n = read("recycle-count");
    const got = recycleOutput(bp, recyclers[$("#recycle-at").value].efficiency).map(([name, each]) => [name, each * rates().recycle]);
    // Fractions are chances of one more, so the total is what to expect on average.
    $("#recycle-out").innerHTML = n ? `<p class="note">Average return for undamaged items.</p><div class="chips">${got.map(([name, each]) => itemChip(name, Math.round(each * n))).join("")}</div>` : "";
  };

  const page = $("#app .page");
  const run = (event) => {
    const id = event?.target.id ?? "";
    if (id) filled.set(id, event.target.value);
    if (!event || id.startsWith("craft-")) craft();
    if (grades.length && (!event || /^(upkeep|block|door|wall)-/.test(id))) upkeep();
    if (recyclers.length && (!event || id.startsWith("recycle-"))) recycling();
    if (ovens.length && (!event || id.startsWith("smelt-"))) { if (id === "smelt-oven") inputs(); smelting(); }
  };
  page.addEventListener("input", run);
  const restore = () => {
    for (const [id, value] of filled) {
      const el = document.getElementById(id);
      if (el && (!el.options || [...el.options].some((o) => o.value === value))) el.value = value;
    }
  };
  restore();
  // The oven decides what can be put in it, so that list is filled before its choice is put back.
  if (ovens.length) { inputs(); restore(); }
  run();
}

/** What an oven can cook, as [shortname, name] pairs. */
function inputsOf(industry, oven) {
  return Object.entries(industry.cooking ?? {}).filter(([name, cooking]) => name !== industry.ovens[oven].Fuel && canCook(industry.ovens[oven], cooking) && lookup.items.has(name) && !lookup.items.get(name).Hidden)
    .map(([name]) => [name, nameOf(name)]).sort((a, b) => a[1].localeCompare(b[1]));
}
