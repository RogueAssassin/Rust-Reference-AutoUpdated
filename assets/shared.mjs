// Logic shared by the website (assets/app.js) and the build scripts (scripts/*.mjs).
// Keep this file free of DOM and Node APIs so both sides can import it.

export const DATASETS = ["items", "blueprints", "entities", "prefabs", "convars", "commands"];

export const ITEM_CATEGORIES = {
  0: "Weapon", 1: "Construction", 2: "Items", 3: "Resources", 4: "Attire", 5: "Tool",
  6: "Medical", 7: "Food", 8: "Ammunition", 9: "Traps", 10: "Misc", 13: "Component",
  16: "Electrical", 17: "Fun",
};

export const RARITIES = { 0: "None", 1: "Common", 2: "Uncommon", 3: "Rare", 4: "Very Rare" };

export const IMAGE_SOURCES = {
  carbon: "https://cdn.carbonmod.gg/items/{shortname}.png",
  facepunch: "https://files.facepunch.com/rust/item/{shortname}_512.png",
};

export const categoryName = (n) => ITEM_CATEGORIES[n] ?? `Category ${n}`;
export const rarityName = (n) => RARITIES[n] ?? `Rarity ${n}`;

/**
 * Resolve the picture for an item shortname. `images` is data/images.json:
 * { fallback: [shortnames only on the Facepunch host], missing: [no picture on either host], own: [of those, the ones in assets/pictures/] }.
 * A self-hosted copy (see server/) adds `local`: { shortname: hash } for the pictures it stores itself.
 * It then never points anywhere else: an item without a local picture has none. It may also set `base` to get full addresses. `small` picks the 128 px version, which only local pictures have.
 * Returns null when no picture is known to exist.
 */
export function imageUrl(shortName, images, small = false) {
  if (!shortName) return null;
  if (images?.local) {
    if (!Object.hasOwn(images.local, shortName)) return null;
    return `${images.base ?? ""}pictures/${encodeURIComponent(shortName)}.${images.local[shortName]}${small ? "-s" : ""}.webp`;
  }
  if (images?.own?.includes(shortName)) return `assets/pictures/${encodeURIComponent(shortName)}.webp`;
  const source = images?.missing?.includes(shortName) ? null
    : images?.fallback?.includes(shortName) ? "facepunch" : "carbon";
  if (!source) return null;
  return IMAGE_SOURCES[source].replace("{shortname}", encodeURIComponent(shortName));
}

/** Stable identifier of a record inside its dataset (used for links and diffs). */
export function keyOf(dataset, record) {
  switch (dataset) {
    case "items": return record.ShortName;
    case "blueprints": return record.Item?.ShortName;
    case "entities":
    case "prefabs": return record.Path;
    default: return record.Name;
  }
}

/** Blueprint without the embedded copies of full item objects. */
export function slimBlueprint(bp) {
  return {
    Item: bp.Item.ShortName,
    ItemId: bp.Item.Id,
    CraftAmount: bp.CraftAmount,
    Time: bp.Time,
    WorkbenchLevelRequired: bp.WorkbenchLevelRequired,
    ScrapRequired: bp.ScrapRequired,
    ScrapFromRecycle: bp.ScrapFromRecycle,
    UserCraftable: bp.UserCraftable,
    Rarity: bp.Rarity,
    NeedsSteamDLC: bp.NeedsSteamDLC,
    NeedsSteamItem: bp.NeedsSteamItem,
    RequireUnlockedItem: bp.RequireUnlockedItem?.ShortName ?? null,
    Ingredients: (bp.Ingredients ?? []).map((g) => ({
      ShortName: g.Item.ShortName,
      Id: g.Item.Id,
      Amount: g.Amount,
    })),
  };
}

/** Map of ingredient shortname -> shortnames of the items crafted from it. */
export function usedInIndex(blueprints) {
  const index = new Map();
  for (const bp of blueprints) {
    for (const g of bp.Ingredients ?? []) {
      const key = g.Item.ShortName;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(bp.Item.ShortName);
    }
  }
  return index;
}

/**
 * What one craft of `recipe` takes when every part that can be crafted is crafted too.
 * `blueprints` maps a shortname to its blueprint. Parts are made in whole batches, counted once
 * across the whole recipe. Returns [shortname, amount] pairs, largest first.
 */
export function rawCost(recipe, blueprints) {
  const recipeFor = (name) => {
    const bp = blueprints.get(name);
    return bp?.UserCraftable && bp.Ingredients?.length && bp.CraftAmount > 0 ? bp : null;
  };
  // Every part comes after all the recipes that use it, so it is rounded to batches only once.
  const order = [], seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const g of recipeFor(name)?.Ingredients ?? []) visit(g.Item.ShortName);
    order.unshift(name);
  };
  const root = recipe.Item.ShortName;
  seen.add(root);
  for (const g of recipe.Ingredients ?? []) visit(g.Item.ShortName);

  const needed = new Map(), raw = new Map(), done = new Set([root]);
  const add = (map, name, amount) => map.set(name, (map.get(name) ?? 0) + amount);
  // A recipe that leads back to one already counted stops there instead of going round.
  const take = (g, batches) => add(done.has(g.Item.ShortName) ? raw : needed, g.Item.ShortName, g.Amount * batches);
  for (const g of recipe.Ingredients ?? []) take(g, 1);
  for (const name of order) {
    done.add(name);
    const amount = needed.get(name), bp = recipeFor(name);
    if (!bp) add(raw, name, amount);
    else for (const g of bp.Ingredients) take(g, Math.ceil(amount / bp.CraftAmount));
  }
  return [...raw].sort((a, b) => b[1] - a[1]);
}

/**
 * What recycling one undamaged item gives on average, as [shortname, amount] pairs.
 * The game lists scrap for a 50% recycler and scales it from there; each other ingredient comes back
 * as its share of one item times the efficiency, a fraction being the chance of one more.
 */
export function recycleOutput(bp, efficiency) {
  const out = bp.ScrapFromRecycle > 0 ? [["scrap", bp.ScrapFromRecycle * efficiency / 0.5]] : [];
  for (const g of bp.Ingredients ?? []) {
    if (g.Item.ShortName !== "scrap") out.push([g.Item.ShortName, g.Amount / bp.CraftAmount * efficiency]);
  }
  return out;
}

/** The explosives the raid tables list: the ones whose counts have been checked against the game. */
export const RAID_TOOLS = ["explosive.timed", "ammo.rocket.basic", "explosive.satchel", "grenade.beancan"];

/**
 * What a path of [{ target, amount }] takes: per explosive the total (null when it cannot do one of
 * them), and the cheapest mix in sulfur, using the best explosive on each kind of target.
 */
export function raidPlan(path, explosives, sulfur) {
  const tools = Object.keys(explosives);
  const totals = Object.fromEntries(tools.map((tool) => [tool, { count: 0, sulfur: 0 }]));
  const cheapest = { use: {}, sulfur: 0, missing: 0 };
  for (const { target, amount } of path) {
    let best = null;
    for (const tool of tools) {
      const hits = raidHits(target, explosives[tool]);
      if (!hits) { totals[tool] = null; continue; }
      if (totals[tool]) { totals[tool].count += hits * amount; totals[tool].sulfur += hits * amount * (sulfur[tool] ?? 0); }
      if (sulfur[tool] && (!best || hits * sulfur[tool] < best.cost)) best = { tool, hits, cost: hits * sulfur[tool] };
    }
    if (!best) { cheapest.missing += amount; continue; }
    cheapest.use[best.tool] = (cheapest.use[best.tool] ?? 0) + best.hits * amount;
    cheapest.sulfur += best.cost * amount;
  }
  return { totals, cheapest };
}

/**
 * How many of one explosive destroy an undamaged target from full health, hitting it directly.
 * Damage and protection are listed by the game's damage type number; a protection of 1 stops that type.
 * Null when it does no damage.
 */
export function raidHits(target, explosive) {
  let damage = 0;
  for (const [type, amount] of Object.entries(explosive.Damage)) damage += amount * (1 - Math.min(1, Math.max(-1, target.Protection[type] ?? 0)));
  return damage > 0 ? Math.ceil(target.Health / damage - 1e-6) : null;
}

/** An item's folder name under items/: a few shortnames have spaces. */
export const itemSlug = (shortName) => shortName.replaceAll(" ", "-");

/** The ammunition a weapon takes, from the arsenal's ammo list: their types are bits of one mask. */
export const compatibleAmmo = (weapon, ammo) => Object.keys(ammo).filter((name) => ammo[name].Type & weapon.AmmoTypes);

/**
 * What a weapon does with one kind of ammo, close up against an unprotected body. A melee weapon
 * takes no ammo. Damage per second is while firing; a single-shot weapon includes its reload.
 */
export function weaponStats(weapon, ammo, mods = []) {
  // Attachments multiply together; offsets are added afterwards, as the game does it.
  const changed = (name, value) => value * mods.reduce((all, m) => all * (m[name]?.Scale ?? 1), 1) + mods.reduce((all, m) => all + (m[name]?.Offset ?? 0), 0);
  const total = (damage) => Object.values(damage).reduce((sum, n) => sum + n, 0);
  if (weapon.Melee) {
    const damage = total(weapon.Melee);
    return { damage, delay: weapon.Delay, dps: damage / weapon.Delay, reach: weapon.Reach };
  }
  const damage = total(ammo.Damage) * ammo.Count * changed("Damage", weapon.Damage);
  const magazine = Math.ceil(weapon.Magazine * mods.reduce((all, m) => all * (m.Magazine?.Scale ?? 1), 1) - 1e-6);
  const cycle = changed("Delay", weapon.Delay);
  const delay = weapon.Magazine > 1 ? cycle : Math.max(cycle, weapon.Reload);
  return {
    damage, pellets: ammo.Count, rpm: 60 / delay, dps: damage / delay, magazine,
    reload: weapon.PerShell ? null : weapon.Reload, perRound: weapon.PerShell || null, velocity: changed("Velocity", ammo.Velocity * weapon.Velocity),
    spread: changed("AimCone", weapon.AimCone), hipSpread: changed("HipAimCone", weapon.HipAimCone), recoil: changed("Recoil", 1) * 100,
  };
}

/** The share of its build cost a base pays per upkeep period, averaged over progressive brackets of [size, share]. */
export function upkeepShare(count, brackets) {
  let left = count, total = 0;
  for (const [size, share] of brackets) {
    const here = Math.min(left, size);
    total += here * share;
    left -= here;
  }
  return count ? total / count : brackets[0][1];
}

/**
 * The game's upkeep brackets from its convars, for building blocks or for doors.
 * The game charges every door after the second bracket at the second bracket's rate.
 */
export function upkeepBrackets(convar, doors) {
  const size = (i) => convar(`decay.bracket_${i}_${doors ? "doorcount" : "blockcount"}`);
  const share = (i) => convar(`decay.bracket_${i}_${doors ? "doorfraction" : "costfraction"}`);
  return doors ? [[size(0), share(0)], [Infinity, share(1)]] : [[size(0), share(0)], [size(1), share(1)], [size(2), share(2)], [Infinity, share(3)]];
}

/** How much more a cupboard charges when many players are authorised on it. `convar` reads a number or "true". */
export function upkeepGroup(players, convar) {
  if (String(convar("decay.upkeep_group_scaling")) !== "true" || players <= 0) return 1;
  const tier = (i, part) => Number(convar(`decay.upkeep_group_tier_${i}_${part}`));
  let left = players, extra = 0;
  for (const i of [0, 1, 2]) {
    const here = i < 2 ? Math.min(left, Math.max(0, tier(i, "playercount"))) : left;
    extra += here * tier(i, "increase");
    left -= here;
  }
  return Math.min(1 + extra, Number(convar("decay.upkeep_group_max_multiplier")));
}

/**
 * Time, fuel and results of cooking `count` of an item. Every second an oven does `Speed` seconds of
 * cooking, shared by what is in it, and burns temperature / 200 fuel.
 * `burn` is the fuel item's burnable mod, or null for ovens that need none.
 */
export function smelt(oven, cooking, count, burn) {
  const seconds = (count * cooking.Seconds) / oven.Speed;
  const fuel = burn ? Math.ceil((seconds * OVEN_HEAT[oven.Temperature]) / 200 / burn.FuelAmount - 1e-6) : 0;
  return {
    seconds, fuel, output: count * cooking.Amount,
    byproduct: burn?.ByproductItemShortName ? Math.round(fuel * (1 - burn.ByproductChance) * burn.ByproductAmount) : 0,
  };
}
// The game's oven temperature settings: warming, cooking, smelting, fractioning, compost.
export const OVEN_HEAT = { 1: 50, 2: 200, 3: 1000, 4: 1500, 5: 30 };
export const canCook = (oven, cooking) => OVEN_HEAT[oven.Temperature] > cooking.LowTemp && OVEN_HEAT[oven.Temperature] < cooking.HighTemp;

/**
 * The shops players can visit, from everything gamedata/ found: machines standing in a monument and the
 * travelling vendor. Identical shops of a monument's variants are listed once.
 */
export function shopList(machines, pricing) {
  const shops = new Map();
  for (const { Name, Prefab, Place, Dynamic, Offers: listed } of machines) {
    const Offers = Dynamic && pricing?.enabled ? listed.map((offer) => livePrice(offer, pricing)) : listed;
    const place = Place ?? (Prefab.endsWith("/npcvendingmachine_travellingvendor.prefab") ? "Travelling vendor" : null);
    if (place) shops.set(JSON.stringify([place, Name, Offers]), { place, name: Name ?? "Shop", offers: Offers });
  }
  return [...shops.values()].sort((a, b) => a.place.localeCompare(b.place) || a.name.localeCompare(b.name));
}

/**
 * What a shop with moving prices really asks. A price paid in scrap starts at `start` times the listed one
 * and drifts between `min` and `max`; scrap paid out for goods starts at `min`. Other offers do not move.
 */
export function livePrice(offer, { start, min, max }) {
  // As the game rounds: a half goes to the even number, and nothing drops below 1.
  const at = (value, times) => {
    const exact = value * times, up = Math.round(exact);
    return Math.max(1, up - exact === 0.5 && up % 2 ? up - 1 : up);
  };
  if (offer.Currency === "scrap") {
    const [least, most] = offer.Price ? [offer.Price, offer.Price] : [offer.Min, offer.Max];
    const now = at(least, start), top = at(most, start);
    return { ...offer, Live: { Price: now === top ? `${now}` : `${now}–${top}`, Low: at(least, min), High: at(most, max) } };
  }
  if (offer.Item === "scrap") return { ...offer, Live: { Amount: at(offer.Amount, min), Low: at(offer.Amount, min), High: at(offer.Amount, max) } };
  return offer;
}

/**
 * Compare two versions of a dataset. Returns null when nothing but ordering changed,
 * otherwise { before, after, added, removed, changed: [{ key, fields, values? }] }.
 * `values` maps a field to [old, new] when both sides are short scalars, so the
 * Changes page can show "DefaultValue: 0 → 1" instead of just the field name.
 */
export function diffDataset(dataset, before, after) {
  const index = (list) => {
    const map = new Map();
    list.forEach((record, i) => map.set(keyOf(dataset, record) ?? `#${i}`, record));
    return map;
  };
  const a = index(before), b = index(after);
  const added = [], removed = [], changed = [];
  for (const [key, record] of b) {
    if (!a.has(key)) { added.push(key); continue; }
    const old = a.get(key);
    if (JSON.stringify(old) === JSON.stringify(record)) continue;
    const fields = [...new Set([...Object.keys(old), ...Object.keys(record)])]
      .filter((f) => JSON.stringify(old[f]) !== JSON.stringify(record[f]));
    const short = (v) => v == null || typeof v === "boolean" || typeof v === "number"
      || (typeof v === "string" && v.length <= 40);
    const values = {};
    for (const f of fields) if (short(old[f]) && short(record[f])) values[f] = [old[f] ?? null, record[f] ?? null];
    changed.push(Object.keys(values).length ? { key, fields, values } : { key, fields });
  }
  for (const key of a.keys()) if (!b.has(key)) removed.push(key);
  if (!added.length && !removed.length && !changed.length) return null;
  return { before: before.length, after: after.length, added, removed, changed };
}

/** Trim a diff so the changelog stays small; totals keep the real numbers. */
export function changelogEntry(dataset, at, diff, limit = 100) {
  return {
    at,
    dataset,
    before: diff.before,
    after: diff.after,
    totals: { added: diff.added.length, removed: diff.removed.length, changed: diff.changed.length },
    added: diff.added.slice(0, limit),
    removed: diff.removed.slice(0, limit),
    changed: diff.changed.slice(0, limit),
  };
}

/** Facepunch's forced wipe is the first Thursday of the month. `date` is "YYYY-MM-DD". */
export function isWipeDay(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return d.getUTCDay() === 4 && d.getUTCDate() <= 7;
}
/** The moment of the wipe on that day: Facepunch releases at 19:00 British time, summer or winter. */
export function wipeTime(date) {
  const at = Date.parse(`${date}T19:00:00Z`);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(at));
  return at - (hour - 19) * 3_600_000;
}
/** The date of the first wipe still to come. */
export function nextWipe(from) {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  while (!isWipeDay(d.toISOString().slice(0, 10)) || wipeTime(d.toISOString().slice(0, 10)) <= from.getTime()) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Chance of each item appearing at least once when a container fills, worked out from the game's
 * loot weights. A category with sub-categories picks one by weight (plus its extra spawns);
 * one without gives all of its items.
 * Returns [{ id, chance, min, max, blueprint? }], most likely first.
 */
export function lootChances(container) {
  // Eras are an allow-list; "None" is a normal server, the others are era game modes.
  const normal = (eras) => !eras?.length || eras.includes("None");
  const again = (p, times) => 1 - (1 - p) ** times;
  const roll = (spawn) => {
    const out = new Map();
    if (!spawn) return out;
    const subs = (spawn.SubSpawn ?? []).filter((s) => normal(s.RestrictedEras));
    if (!subs.length) {
      for (const g of spawn.Items ?? []) {
        const min = g.Amount, max = Math.max(g.Amount, g.MaxAmount ?? 0);
        out.set(`${g.ItemId}${g.IsBp ? "b" : ""}`, { id: g.ItemId, blueprint: g.IsBp || undefined, chance: 1, min, max });
      }
      return out;
    }
    const total = subs.reduce((sum, s) => sum + s.Weight, 0);
    if (!total) return out;
    for (const s of subs) {
      for (const [key, drop] of roll(s.Category)) {
        const chance = (s.Weight / total) * again(drop.chance, 1 + (s.ExtraSpawns ?? 0));
        const seen = out.get(key);
        out.set(key, seen
          ? { ...seen, chance: seen.chance + chance, min: Math.min(seen.min, drop.min), max: Math.max(seen.max, drop.max) }
          : { ...drop, chance });
      }
    }
    return out;
  };
  const slots = (container.loot_spawn_slots_json_blob ?? []).filter((slot) => normal(slot.Eras));
  const rounds = slots.length
    ? slots.map((slot) => [slot.Definition, slot.NumberToSpawn, slot.Probability])
    : [[container.loot_spawn_definition_json_blob, container.max_definitions_to_spawn, 1]];
  const all = new Map();
  for (const [definition, times, probability] of rounds) {
    for (const [key, drop] of roll(definition)) {
      const chance = again(drop.chance * probability, times);
      const seen = all.get(key);
      all.set(key, seen
        ? { ...seen, chance: 1 - (1 - seen.chance) * (1 - chance), min: Math.min(seen.min, drop.min), max: Math.max(seen.max, drop.max) }
        : { ...drop, chance });
    }
  }
  return [...all.values()].filter((drop) => drop.chance > 0)
    .map((drop) => ({ ...drop, chance: Math.round(drop.chance * 1e5) / 1e5 }))
    .sort((a, b) => b.chance - a.chance);
}

/** The dates of the next `count` forced wipes. */
export function wipeDates(from, count) {
  const dates = [];
  for (let at = from; dates.length < count; at = new Date(wipeTime(dates.at(-1)))) dates.push(nextWipe(at));
  return dates;
}

/** A console line that crafts a list of [itemId, crafts] with one key press. */
export const craftBind = (key, queue) => `bind ${key} "${queue.map(([id, crafts]) => `craft.add ${id} ${crafts}`).join(";")}"`;

// ---------- plant genetics ----------

export const GENES = ["G", "Y", "H", "W", "X"];
// How strongly a neighbour's gene counts when crossbreeding: 0.6 for good genes, 1 for bad ones (kept in fifths, so sums are exact).
const GENE_WEIGHT = [3, 3, 3, 5, 5];
export const isPlant = (genes) => /^[GYHWX]{6}$/.test(genes);

/** The genes one slot can turn into, from the summed neighbour weights: a tie for strongest is settled at random. */
function slotOutcomes(sums, at, own) {
  let top = 0;
  for (let g = 0; g < 5; g++) if (sums[at + g] > top) top = sums[at + g];
  if (top <= GENE_WEIGHT[own]) return null; // the plant keeps its own gene
  const winners = [];
  for (let g = 0; g < 5; g++) if (sums[at + g] === top) winners.push(g);
  return winners;
}

/** Every offspring of `own` surrounded by `neighbours`, as [genes, chance], most likely first. */
export function crossbreed(own, neighbours) {
  const sums = new Array(30).fill(0);
  for (const plant of neighbours) for (let i = 0; i < 6; i++) { const g = GENES.indexOf(plant[i]); sums[i * 5 + g] += GENE_WEIGHT[g]; }
  let results = [["", 1]];
  for (let i = 0; i < 6; i++) {
    const winners = slotOutcomes(sums, i * 5, GENES.indexOf(own[i]));
    results = results.flatMap(([genes, chance]) => (winners ? winners.map((g) => [genes + GENES[g], chance / winners.length]) : [[genes + own[i], chance]]));
  }
  return results.sort((a, b) => b[1] - a[1]);
}

/**
 * What `own` becomes when the neighbours are planted in this order, as the game works it out: gene by
 * gene the first to reach the highest weight wins, so a tie is settled by the order.
 */
export function crossbreedInOrder(own, neighbours) {
  let result = "";
  const sums = [0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i++) {
    sums.fill(0);
    let top = 0, winner = 0;
    for (const plant of neighbours) {
      const g = GENES.indexOf(plant[i]);
      if ((sums[g] += GENE_WEIGHT[g]) > top) { top = sums[g]; winner = g; }
    }
    result += top > GENE_WEIGHT[GENES.indexOf(own[i])] ? GENES[winner] : own[i];
  }
  return result;
}

/**
 * Every way the ties between these neighbours can be settled by planting order: [{ winners, order }],
 * where winners holds the gene index that wins each slot.
 */
function tieOrders(neighbours) {
  const names = [...new Set(neighbours)].sort(), counts = names.map((name) => neighbours.filter((n) => n === name).length);
  const slots = names.map((name) => [...name].map((g) => GENES.indexOf(g)));
  const tops = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i++) {
    const sums = [0, 0, 0, 0, 0];
    for (const plant of neighbours) { const g = GENES.indexOf(plant[i]); tops[i] = Math.max(tops[i], (sums[g] += GENE_WEIGHT[g])); }
  }
  const results = new Map(), seen = new Set(), order = [], sums = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0]), winners = [-1, -1, -1, -1, -1, -1];
  const walk = () => {
    // What matters from here on is which plants are placed and which genes have already won.
    const key = `${counts}|${winners}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (order.length === neighbours.length) {
      const id = winners.join();
      if (!results.has(id)) results.set(id, { winners: [...winners], order: [...order] });
      return;
    }
    for (let p = 0; p < names.length; p++) {
      if (!counts[p]) continue;
      const before = winners.slice();
      counts[p]--;
      order.push(names[p]);
      for (let i = 0; i < 6; i++) {
        const g = slots[p][i];
        if ((sums[i][g] += GENE_WEIGHT[g]) === tops[i] && winners[i] < 0) winners[i] = g;
      }
      walk();
      for (let i = 0; i < 6; i++) { sums[i][slots[p][i]] -= GENE_WEIGHT[slots[p][i]]; winners[i] = before[i]; }
      order.pop();
      counts[p]++;
    }
  };
  walk();
  return { tops, orders: [...results.values()] };
}

/** The order to plant these neighbours in for the most wanted genes: { order, genes }. */
export function plantingOrder(own, neighbours, goal, ties = tieOrders(neighbours)) {
  let best = null, score = -1;
  for (const { winners, order } of ties.orders) {
    const genes = [...own].map((g, i) => (ties.tops[i] > GENE_WEIGHT[GENES.indexOf(g)] ? GENES[winners[i]] : g)).join("");
    if (geneScore(genes, goal) > score) { score = geneScore(genes, goal); best = { order, genes }; }
  }
  return best;
}

/** How many of a plant's genes count towards a goal such as { G: 3, Y: 3 }. */
export const geneScore = (genes, goal) => Object.entries(goal).reduce((sum, [gene, want]) => sum + Math.min(want, genes.split(gene).length - 1), 0);

export const PLAN_LIMIT = 12; // different plants the planner searches; beyond this the search gets slow

/**
 * The best single crossbreed from the plants given, assuming each can be cloned as often as needed:
 * which one goes in the middle and which (up to 8) go around it, in planting order. Best means the most
 * wanted genes when planted in that order; then, in case the order is not kept, the highest chance of the
 * goal and the most wanted genes on average; then the fewest plants.
 * Returns null when nothing beats the best plant already held.
 */
export function planBreeding(plants, goal) {
  const pool = [...new Set(plants.filter(isPlant))].sort((a, b) => geneScore(b, goal) - geneScore(a, goal)).slice(0, PLAN_LIMIT);
  if (pool.length < 2) return null;
  const genes = pool.map((plant) => [...plant].map((g) => GENES.indexOf(g)));
  const want = GENES.map((g) => goal[g] ?? 0), needed = want.reduce((a, b) => a + b, 0);
  const held = geneScore(pool[0], goal);
  let best = { score: held, chance: 1, expected: 6, size: 0 }, found = null;
  const sums = new Array(30).fill(0), around = [];

  // The chance the offspring has every wanted gene, and how many wanted genes it has on average.
  const rate = (own, winners) => {
    let states = new Map([[0, 1]]);
    for (let i = 0; i < 6; i++) {
      const options = winners[i] ?? [own[i]], next = new Map();
      for (const [state, chance] of states) {
        for (const g of options) {
          // state holds the count of each gene, three bits apiece
          const to = state + (1 << (g * 3));
          next.set(to, (next.get(to) ?? 0) + chance / options.length);
        }
      }
      states = next;
    }
    let chance = 0, expected = 0;
    for (const [state, p] of states) {
      let score = 0;
      for (let g = 0; g < 5; g++) score += Math.min(want[g], (state >> (g * 3)) & 7);
      expected += score * p;
      if (score === needed) chance += p;
    }
    return { chance, expected };
  };

  const consider = () => {
    const winners = [null, null, null, null, null, null], tops = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 6; i++) {
      for (let g = 0; g < 5; g++) if (sums[i * 5 + g] > tops[i]) tops[i] = sums[i * 5 + g];
      winners[i] = slotOutcomes(sums, i * 5, 0);
    }
    let ties = null; // worked out once for these neighbours, whichever plant goes in the middle
    for (let c = 0; c < pool.length; c++) {
      const own = genes[c];
      const applied = winners.map((list, i) => (tops[i] > GENE_WEIGHT[own[i]] ? list : null));
      if (applied.every((list) => !list)) continue;
      // Most layouts cannot match the best one even with every tie going well: skip the sums for those.
      let ceiling = 0;
      for (let g = 0; g < 5; g++) {
        if (!want[g]) continue;
        let can = 0;
        for (let i = 0; i < 6; i++) if (applied[i] ? applied[i].includes(g) : own[i] === g) can++;
        ceiling += Math.min(want[g], can);
      }
      if (ceiling < best.score || (ceiling === best.score && !found)) continue;
      const { chance, expected } = rate(own, applied);
      const better = chance - best.chance || expected - best.expected;
      const safer = better > 1e-9 || (Math.abs(better) <= 1e-9 && around.length < best.size);
      if (ceiling === best.score && !safer) continue;
      const { order, genes: result } = plantingOrder(pool[c], around.map((p) => pool[p]), goal, (ties ??= tieOrders(around.map((p) => pool[p]))));
      const score = geneScore(result, goal);
      if (score > best.score || (score === best.score && found && safer)) {
        best = { score, chance, expected, size: around.length };
        found = { centre: pool[c], around: order, genes: result };
      }
    }
  };

  // Every way of choosing up to 8 neighbours, with repeats.
  const choose = (from) => {
    for (let p = from; p < pool.length; p++) {
      around.push(p);
      for (let i = 0; i < 6; i++) sums[i * 5 + genes[p][i]] += GENE_WEIGHT[genes[p][i]];
      consider();
      if (around.length < 8) choose(p);
      for (let i = 0; i < 6; i++) sums[i * 5 + genes[p][i]] -= GENE_WEIGHT[genes[p][i]];
      around.pop();
    }
  };
  choose(0);
  return found && { ...found, chance: best.chance, expected: best.expected, outcomes: crossbreed(found.centre, found.around) };
}

const ROUTE_POOL = 12, ROUTE_NEIGHBOURS = 4;

/** Plants worth keeping: the best first, then those that add a wanted gene in a place none before had. */
function useful(plants, goal, count) {
  const left = [...plants].sort((a, b) => geneScore(b, goal) - geneScore(a, goal)), kept = [], places = new Set();
  const news = (plant) => [...plant].filter((g, i) => goal[g] && !places.has(i + g)).length;
  while (left.length && kept.length < count) {
    let at = 0;
    for (let i = 1; i < left.length; i++) if (news(left[i]) * 2 + geneScore(left[i], goal) > news(left[at]) * 2 + geneScore(left[at], goal)) at = i;
    const [plant] = left.splice(at, 1);
    [...plant].forEach((g, i) => places.add(i + g));
    kept.push(plant);
  }
  return kept;
}

/**
 * Crosses one after another towards the goal, each planted in the order given: { steps: [{ centre,
 * around, genes }], genes } for the best plant reached, or null when nothing beats the plants held.
 * A search of the most promising plants, so a shorter route may exist.
 */
export function planRoute(plants, goal, rounds = 5) {
  const held = [...new Set(plants.filter(isPlant))], needed = Object.values(goal).reduce((a, b) => a + b, 0);
  const made = new Map(); // genes -> { centre, around, genes, needs: the crosses it takes, itself included }
  const needs = (parents, genes) => new Set([...parents.flatMap((p) => [...(made.get(p)?.needs ?? [])]), genes]);
  let pool = useful(held, goal, ROUTE_POOL), best = null, bestScore = Math.max(0, ...held.map((p) => geneScore(p, goal)));
  for (let round = 0; round < rounds && bestScore < needed && pool.length > 1; round++) {
    const found = new Map(), around = [];
    const grow = (size) => {
      if (around.length < size) {
        for (const plant of pool) { around.push(plant); grow(size); around.pop(); }
        return;
      }
      for (const centre of pool) {
        const genes = crossbreedInOrder(centre, around);
        if (made.has(genes) || held.includes(genes)) continue;
        const known = found.get(genes);
        // Of the ways to the same plant, the one that takes the fewest crosses.
        if (known && known.needs.size <= 1) continue;
        const takes = needs([centre, ...around], genes);
        if (!known || takes.size < known.needs.size) found.set(genes, { centre, around: [...around], genes, needs: takes });
      }
    };
    for (let size = 1; size <= ROUTE_NEIGHBOURS; size++) grow(size);
    let pick = null;
    for (const step of found.values()) {
      const score = geneScore(step.genes, goal);
      if (score > bestScore || (pick && score === bestScore && step.needs.size < pick.needs.size)) { pick = step; bestScore = score; }
    }
    if (pick) { best = pick.genes; made.set(best, pick); }
    const next = useful([...pool, ...found.keys()], goal, ROUTE_POOL);
    for (const genes of next) if (found.has(genes)) made.set(genes, found.get(genes));
    pool = next;
  }
  if (!best) return null;
  const steps = [], done = new Set(held);
  const trace = (genes) => {
    if (done.has(genes)) return;
    done.add(genes);
    const step = made.get(genes);
    for (const parent of [step.centre, ...step.around]) trace(parent);
    steps.push(step);
  };
  trace(best);
  return { steps, genes: best };
}

/**
 * The tech tree nodes a player with nothing unlocked has to buy to get node `id`, itself included.
 * As the game does it: where several branches lead to a node, the one with the fewest items is taken.
 */
export function unlockPath(nodes, id) {
  const byId = new Map(nodes.map((node) => [node.Id, node])), found = new Map();
  const bought = (list) => list.filter((node) => node.Item && !node.Free);
  const path = (at) => {
    const node = byId.get(at);
    if (!node) return [];
    if (found.has(at)) return found.get(at);
    const list = [node];
    found.set(at, list);
    if (node.Group !== "Entry") {
      let best = null;
      for (const input of node.Inputs) {
        const way = path(input);
        if (!best || bought(way).length < bought(best).length) best = way;
      }
      list.push(...(best ?? []));
    }
    return list;
  };
  return [...path(id)].reverse();
}

/** A name as it appears in an address: "Solo submarine" -> "solo-submarine". */
export const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Camera codes by the place they are in, named as on the Monuments page. Repeated codes are listed once. */
export function cameraGroups(cameras, monuments) {
  const names = new Map(monuments.map((m) => [m.prefab, m.name]));
  const groups = new Map();
  for (const { Place, Code } of cameras) {
    const file = Place.split("/").at(-1).replace(".prefab", "");
    const place = names.get(file)
      ?? (Place.includes("/underwater-lab") ? "Underwater labs" : Place.includes("/desertbasedwelling/") ? "Desert base dwellings"
        : file[0].toUpperCase() + file.slice(1).replaceAll("_", " "));
    if (!groups.has(place)) groups.set(place, new Set());
    groups.get(place).add(Code);
  }
  return [...groups].map(([place, codes]) => ({ place, codes: [...codes].sort((a, b) => a.localeCompare(b, "en", { numeric: true })) })).sort((a, b) => a.place.localeCompare(b.place));
}

/**
 * What a circuit of [item, count] pairs needs, from data/atlas/power.json: the load in rW, how many of
 * each generator cover it at their best, and how long one full battery of each kind runs it.
 */
export function powerPlan(build, { used, sources, batteries }) {
  const load = build.reduce((sum, [name, count]) => sum + (used[name] ?? 0) * count, 0);
  return {
    load,
    sources: Object.entries(sources).map(([name, { Output, Fuel }]) => {
      const count = Math.ceil(load / Output);
      return { name, output: Output, count, fuelPerHour: Fuel ? Math.round((Fuel * 3600 * load) / Output) : 0 };
    }),
    // The game stores a battery's charge in watt seconds and shows watt minutes.
    batteries: Object.entries(batteries).map(([name, { Output, Capacity }]) => ({
      name, output: Output, capacity: Capacity / 60, enough: load <= Output, minutes: load ? Capacity / 60 / load : 0,
    })).sort((a, b) => a.capacity - b.capacity),
  };
}

/** A tea or pie boost in words, such as "Radiation resistance +15% for 30m 0s". */
export function boostText({ type, value, duration }, time = (s) => `${s}s`) {
  const words = String(type ?? "Boost").replace(/_/g, " ").replace(/(?<=[a-z])(?=[A-Z])/g, " ").toLowerCase();
  const share = Math.round(value * 1000) / 10;
  return `${words[0].toUpperCase()}${words.slice(1)} ${share > 0 ? "+" : ""}${share}%${duration ? ` for ${time(duration)}` : ""}`;
}

/** The same recipe at two tables is one recipe with both in `Stations`; an ingredient in several slots is added up. */
export function mergeRecipes(recipes) {
  const merged = new Map();
  for (const { Station, ...found } of recipes) {
    const amounts = new Map();
    for (const { Item, Amount } of found.Ingredients) amounts.set(Item, (amounts.get(Item) ?? 0) + Amount);
    const recipe = { ...found, Ingredients: [...amounts].map(([Item, Amount]) => ({ Item, Amount })) };
    const key = JSON.stringify(recipe);
    if (!merged.has(key)) merged.set(key, { ...recipe, Stations: [] });
    merged.get(key).Stations.push(Station);
  }
  return [...merged.values()];
}

// ---------- livestock genetics ----------
// As the game does it: an animal has two copies of every gene and shows the better one. A young one
// gets one copy from each parent, picked at random, and each may then be rolled afresh (mutation).

export const ALLELES = ["Bad", "Ok", "Good"];
export const LIVESTOCK_GENES = [["yield", "Yield"], ["fertility", "Fertility"], ["hardiness", "Hardiness"], ["dung", "Dung"]];

/** { name, sex: "f" | "m", genes }: per gene the copy shown (0 to 2), then the hidden one (0 to 2, or ?). */
export const isAnimal = (a) => typeof a?.name === "string" && (a.sex === "f" || a.sex === "m") && /^(?:0[0?]|1[01?]|2[012?]){4}$/.test(a.genes);

// The chance of each copy this parent hands on. An unknown one is as likely as in a wild animal that shows this.
function passed(pair, wild, mutation) {
  const chance = [0, 0, 0], shown = Number(pair[0]);
  chance[shown] += 0.5;
  if (pair[1] !== "?") chance[Number(pair[1])] += 0.5;
  else {
    const possible = wild.slice(0, shown + 1), total = possible.reduce((a, b) => a + b, 0);
    if (total) possible.forEach((p, i) => { chance[i] += (0.5 * p) / total; });
    else chance[shown] += 0.5;
  }
  return chance.map((p, i) => p * (1 - mutation) + wild[i] * mutation);
}

/** For each gene the chance a young one shows Bad, Ok or Good, and of two Good copies. `wild` is [bad, ok, good]. */
export function livestockOdds(mother, father, wild, mutation = 0) {
  const genes = LIVESTOCK_GENES.map((_, i) => {
    const m = passed(mother.genes.slice(i * 2, i * 2 + 2), wild, mutation), f = passed(father.genes.slice(i * 2, i * 2 + 2), wild, mutation);
    const bad = m[0] * f[0], okOrWorse = (m[0] + m[1]) * (f[0] + f[1]);
    return { shows: [bad, okOrWorse - bad, 1 - okOrWorse], pure: m[2] * f[2] };
  });
  return { genes, allGood: genes.reduce((p, g) => p * g.shows[2], 1), allPure: genes.reduce((p, g) => p * g.pure, 1), quality: genes.reduce((sum, g) => sum + g.shows[1] / 2 + g.shows[2] + g.pure / 10, 0) };
}

/** Every female with every male, the most promising first. */
export function livestockPairs(herd, wild, mutation = 0) {
  return herd.filter((a) => a.sex === "f").flatMap((mother) => herd.filter((a) => a.sex === "m").map((father) => ({ mother, father, odds: livestockOdds(mother, father, wild, mutation) })))
    .sort((a, b) => b.odds.quality - a.odds.quality || b.odds.allGood - a.odds.allGood);
}

/**
 * Each catch's share of the bites in one kind of water. The game walks its fish from a random start and takes the
 * first that fits and passes its roll; averaged over the order, one with roll p is taken p * ∫0..1 Π(1 - q t) dt
 * of the time, q being the others' rolls.
 */
export function catchShares(fish, water, bait, depth) {
  const fits = fish.filter((f) => f.MinBait <= bait && (f.MaxBait <= 0 || bait <= f.MaxBait) && (f.Tag === -1 || (f.Tag & water) !== 0)
    && ((water & 4) === 0 || ((f.MinDepth <= 0 || depth >= f.MinDepth) && (f.MaxDepth <= 0 || depth <= f.MaxDepth))));
  const rolls = fits.map((f) => Math.min(1, Math.max(0, f.Chance + bait * 0.03)));
  const STEPS = 200; // Simpson's rule
  const taken = rolls.map((p, i) => {
    let sum = 0;
    for (let step = 0; step <= STEPS; step++) {
      const t = step / STEPS;
      const none = rolls.reduce((all, q, j) => (j === i ? all : all * (1 - q * t)), 1);
      sum += none * (step === 0 || step === STEPS ? 1 : step % 2 ? 4 : 2);
    }
    return (p * sum) / (3 * STEPS);
  });
  const total = taken.reduce((sum, n) => sum + n, 0);
  return total ? fits.map((f, i) => ({ item: f.Item, share: taken[i] / total })).sort((a, b) => b.share - a.share) : [];
}

/** A slot machine's average payout per spin and the chance of each winning line, from the faces on its reels. */
export function slotOdds({ Stops, Faces, Triples, Singles }) {
  // Stops past the last face count as face 15, as the game has it.
  const weights = Faces.map((w, i) => (i === 15 ? Stops - Faces.slice(0, 15).reduce((sum, n) => sum + n, 0) : w));
  const chance = (face) => (weights[face] ?? 0) / Stops;
  const triples = Triples.map((t) => ({ amount: t.Amount, chance: t.Faces.reduce((all, face) => all * chance(face), 1) })).sort((a, b) => a.amount - b.amount);
  const singles = Singles.map((s) => ({ amount: s.Amount, chance: chance(s.Face) }));
  const average = triples.reduce((sum, t) => sum + t.amount * t.chance, 0) + singles.reduce((sum, s) => sum + 3 * s.amount * s.chance, 0);
  return { triples, singles, average };
}
