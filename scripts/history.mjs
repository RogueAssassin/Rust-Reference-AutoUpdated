// What changed in the data the changelog does not cover: vehicles, camera codes, recipes, electricity,
// loot and skins. Each dataset is reduced to "what it is" -> "its value", and those are compared.

const percent = (chance) => `${Math.round(chance * 1000) / 10}%`;
const list = (parts) => parts.sort().join(", ");

export const FLATTEN = {
  vehicles: (rows) => rows.map((v) => [v.Name, `${v.Health} health, ${v.Seats} seats, ${Math.round((v.Fuel ?? 0) * 600) / 10} fuel a minute`]),
  animals: (rows) => rows.map((a) => [a.Name, [`${a.Health} health`, ...(a.Harvest ?? []).map((h) => `${h.Amount} ${h.Item}`)].join(", ")]),
  building: ({ grades = [], blocks = [] }) => [
    ...grades.map((g) => [g.Name, `${g.Health} health, ${list(g.Cost.map((c) => `${c.Amount} ${c.Item}`))}`]),
    ...blocks.map((b) => [b.Prefab.split("/").at(-1).replace(".prefab", ""), `${b.Health}x health, ${b.Cost}x cost`]),
  ],
  gathering: ({ nodes = [], pickups = [] }) => [...new Map([...nodes, ...pickups].map((n) => [n.Prefab.split("/").at(-1).replace(".prefab", ""),
    list(Object.entries(n.Yield).map(([item, amount]) => `${amount} ${item}`))]))],
  odds: ({ fish = [], slots }) => [...fish.map((f) => [f.Item, `chance ${f.Chance}, bait ${f.MinBait} to ${f.MaxBait || "any"}`]),
    ...(slots?.Triples ?? []).map((t, i) => [`slot line ${i + 1}`, `${t.Amount} scrap`])],
  vendors: (list = []) => list.map((v) => [`${v.Place} ${v.Name ?? v.Kind}`, [...v.Sells.map((s) => `${s.Action} ${s.Scrap} scrap`), ...v.Missions.map((m) => m.Name)].join(", ")]),
  events: ({ vehicles = [] }) => vehicles.map((v) => [v.Name, `${v.Health} health, ${v.Crates} crates`]),
  cameras: (rows) => {
    const places = new Map();
    for (const { Place, Code } of rows) places.set(Place, [...(places.get(Place) ?? []), Code]);
    return [...places].map(([place, codes]) => [place.split("/").at(-1).replace(".prefab", ""), list([...new Set(codes)])]);
  },
  recipes: (rows) => rows.map((r) => [`${r.Item} at ${r.Station}`, `${r.Amount} from ${list(r.Ingredients.map((i) => `${i.Amount} ${i.Item}`))} in ${r.Seconds}s`]),
  power: ({ used = {}, sources = {}, batteries = {} }) => [
    ...Object.entries(used).map(([name, watts]) => [name, `uses ${watts} rW`]),
    ...Object.entries(sources).map(([name, s]) => [name, `gives ${s.Output} rW`]),
    ...Object.entries(batteries).map(([name, b]) => [name, `${b.Output} rW out, holds ${b.Capacity / 60} rWm`]),
  ],
  loot: (tables) => {
    const rows = new Map();
    for (const { name, drops } of Object.values(tables)) for (const d of drops) rows.set(`${d.item} in ${name}`, `${percent(d.chance)}, up to ${d.max}`);
    return [...rows];
  },
  skins: (rows) => rows.map((s) => [`${s.item} skin ${s.id}`, s.name]),
};

/** [[what, before or null, after or null]] for one dataset; empty when there was nothing to compare with. */
export function changes(name, before, after) {
  if (!before || !after) return [];
  const old = new Map(FLATTEN[name](before)), now = new Map(FLATTEN[name](after));
  if (!old.size || !now.size) return [];
  const found = [];
  for (const [key, value] of now) if (old.get(key) !== value) found.push([key, old.get(key) ?? null, value]);
  for (const [key, value] of old) if (!now.has(key)) found.push([key, value, null]);
  return found;
}

const KEPT = 200, SHOWN = 300;
/** The history with this run's changes in front: [{ date, name, total, changes }]. */
export function addHistory(history, date, name, found) {
  return found.length ? [{ date, name, total: found.length, changes: found.slice(0, SHOWN) }, ...history].slice(0, KEPT) : history;
}
