import { atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, named, panel } from "./markup.js";
import { table } from "./weapons.js";
import { ratesBar, scaled } from "./rates.js";
import { show } from "./app.js";

// ---------- ore nodes, trees and pickups ----------

const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const BIOMES = [[/arctic|_snow/, "Snow"], [/tundra/, "Tundra"], [/arid/, "Desert"], [/swamp/, "Swamp"], [/tropical|jungle|vine/, "Jungle"], [/temperate/, "Forest"]];
const NODES = [[/hqm-ore/, "High quality ore node", "Ore"], [/metal-ore|ore_metal/, "Metal ore node", "Ore"], [/stone-ore|ore_stone/, "Stone node", "Ore"], [/sulfur-ore|ore_sulfur/, "Sulfur ore node", "Ore"],
  [/wood-pile/, "Wood pile", "Wood"], [/driftwood/, "Driftwood", "Wood"], [/dead_log|log_/, "Fallen log", "Wood"], [/cactus/, "Cactus", "Plants"], [/palm/, "Palm tree", "Wood"], [/sapling/, "Sapling", "Wood"], [/./, "Tree", "Wood"]];

// What to call them when one name covers this many, biggest first.
const SIZES = { 2: ["large", "small"], 3: ["large", "medium", "small"], 4: ["extra large", "large", "medium", "small"], 5: ["extra large", "large", "medium", "small", "tiny"] };

const fileName = (path) => path.split("/").at(-1).replace(".prefab", "");
const pickupName = (file) => {
  const words = file.replace(/-(collectable|collectible|spawn)$/, "").replace(/-cluster-\d+$/, "").replace(/^halloween-(.+)$/, "$1 (Halloween)").replace(/[-_]/g, " ");
  // The file names are the developers' shorthand.
  const plain = words.replace(/^berry (\w+)$/, "$1 berry").replace(/^hqm/, "high quality ore").replace(/^(metal|sulfur)/, "$1 ore");
  return plain[0].toUpperCase() + plain.slice(1);
};

/** Prefabs that are the same thing to a player (a biome's copy of a node) become one row. */
function grouped(list, name) {
  const rows = new Map();
  for (const entry of list) {
    const [label, group] = name(entry.Prefab);
    const key = `${label} ${JSON.stringify(entry.Yield)}`;
    const row = rows.get(key) ?? { label, group, yield: entry.Yield, fixed: entry.Fixed, biomes: new Set() };
    const biome = BIOMES.find(([pattern]) => pattern.test(entry.Prefab));
    if (biome) row.biomes.add(biome[1]);
    rows.set(key, row);
  }
  const total = (row) => Object.values(row.yield).reduce((sum, n) => sum + n, 0);
  const sorted = [...rows.values()].sort((a, b) => a.label.localeCompare(b.label) || total(b) - total(a));
  // Several sizes share a name: the more one gives, the bigger it is.
  return sorted.map((row) => {
    const same = sorted.filter((other) => other.label === row.label), place = same.indexOf(row);
    return same.length > 1 ? { ...row, size: SIZES[same.length]?.[place] ?? `size ${place + 1}` } : row;
  });
}

export async function renderGathering() {
  const [, data] = await Promise.all([core, atlas("gathering", {})]);
  if (state.tab !== "gathering") return;
  const head = '<div class="page-head"><h1>Gathering</h1><p>What one ore node, tree, log or pickup gives in full.</p></div>';
  if (!data.nodes?.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Gathering figures fill in after the next data update.</p>')}</div>`); return; }
  const gives = (row) => `<div class="yield-list">${Object.entries(row.yield).map(([item, amount]) =>
    `<a href="${link("items", item)}">${icon(item, "sm")}<span>${num(row.fixed ? amount : scaled(amount, "gather"))} ${esc(nameOf(item))}</span></a>`).join("")}</div>`;
  const listing = (title, rows) => (rows.length ? panel(title, table(["Source", "Gives"], rows.map((row) =>
    [named(row.label, Object.keys(row.yield)[0], `${esc(row.label)}${row.size ? `, ${row.size}` : ""}${row.biomes.size && row.group !== "Ore" ? `<small>${esc([...row.biomes].join(", "))}</small>` : ""}`), gives(row)]), "stats creatures gathering")) : "");
  const nodes = grouped(data.nodes, (path) => NODES.find(([pattern]) => pattern.test(fileName(path))).slice(1));
  const pickups = grouped(data.pickups ?? [], (path) => [pickupName(fileName(path)), "Pickups"]);
  show(`<div class="page">${head}${ratesBar()}${["Ore", "Wood", "Plants"].map((group) => listing(group === "Ore" ? "Ore nodes" : group === "Wood" ? "Trees and logs" : "Cacti", nodes.filter((r) => r.group === group))).join("")}
    ${listing("Pickups", pickups)}
    <p class="note">The tool you use changes how much of a node or tree you get. Where one name has several sizes, a bigger one gives more. Crops you plant yourself are covered by <a href="#genetics">Plant genetics</a>.</p></div>`);
}
