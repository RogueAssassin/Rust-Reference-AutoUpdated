import { categoryName } from "./shared.mjs";
import { keyOf, lookup, recent } from "./data.js";

// ---------- dataset definitions ----------

const select = (id, label, options) => ({ id, label, options });
export const isNew = (dataset, record) => Boolean(recent[dataset]?.fresh.has(keyOf(dataset, record)));
export const isUpdated = (dataset, record) => Boolean(recent[dataset]?.updated.has(keyOf(dataset, record)));
const freshOptions = (dataset) => [
  ["new", "New since the wipe", (r) => isNew(dataset, r)],
  ["updated", "Updated since the wipe", (r) => isUpdated(dataset, r)],
];
const categoryOptions = (pick) => [
  ["", "Any category", () => true],
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 16, 17]
    .map((n) => [String(n), categoryName(n), (r) => pick(r).Category === n])
    .sort((a, b) => a[1].localeCompare(b[1])),
];
// Folder part of a prefab path, without the leading "assets/" and the file name (which is the title).
// A last folder named after the file ("…/1module_cockpit/1module_cockpit.item.prefab") is dropped too,
// so the second line doesn't just repeat the title.
export function folderOf(path) {
  const parts = String(path ?? "").replace(/^assets\//, "").split("/");
  const stem = (parts.pop() ?? "").split(".")[0];
  if (parts.length > 1 && parts.at(-1) === stem) parts.pop();
  return parts.join("/") || path;
}
const prefabView = (label, help, more = []) => ({
  label, help,
  title: (r) => r.Name,
  sub: (r) => folderOf(r.Path),
  tooltip: (r) => r.Path,
  hay: (r) => [r.Name, r.Path, r.ID, ...(r.Components ?? [])],
  icon: (r) => lookup.itemByPrefab.get(r.Path)?.ShortName,
  filters: [select("link", "Link", [
    ["", "All records", () => true],
    ["item", "Linked to an item", (r) => lookup.itemByPrefab.has(r.Path)],
    ["components", "Has components", (r) => r.Components?.length > 0],
    ...more,
  ])],
});

// What players type -> the item they mean. Compared without spaces, dots and hyphens.
export const NICKNAMES = {
  ak: "rifle.ak", ak47: "rifle.ak", lr: "rifle.lr300", sar: "rifle.semiauto", semi: "rifle.semiauto", bolty: "rifle.bolt", bolt: "rifle.bolt",
  m2: "lmg.m249", tommy: "smg.thompson", thompson: "smg.thompson", custom: "smg.2", mp5: "smg.mp5", p2: "pistol.semiauto", sap: "pistol.semiauto", revo: "pistol.revolver", python: "pistol.python",
  db: "shotgun.double", spas: "shotgun.spas12", pump: "shotgun.pump", eoka: "pistol.eoka", rpg: "rocket.launcher", mlrs: "mlrs",
  c4: "explosive.timed", satchel: "explosive.satchel", beancan: "grenade.beancan", f1: "grenade.f1", rocket: "ammo.rocket.basic", hv: "ammo.rocket.hv", incen: "ammo.rocket.fire", explo: "ammo.rifle.explosive", gp: "gunpowder",
  hqm: "metal.refined", frags: "metal.fragments", metalfrags: "metal.fragments", lgf: "lowgradefuel", lowgrade: "lowgradefuel", tech: "techparts", techtrash: "techparts",
  tc: "cupboard.tool", toolcupboard: "cupboard.tool", wb1: "workbench1", wb2: "workbench2", wb3: "workbench3", t1: "workbench1", t2: "workbench2", t3: "workbench3",
  sam: "samsite", turret: "autoturret", meds: "syringe.medical", syringe: "syringe.medical", medkit: "largemedkit", hazzy: "hazmatsuit", hazmat: "hazmatsuit", nvg: "nightvisiongoggles", jackhammer: "jackhammer",
  mask: "metal.facemask", facemask: "metal.facemask", chestplate: "metal.plate.torso", garagedoor: "wall.frame.garagedoor", garage: "wall.frame.garagedoor", sheetdoor: "door.hinged.metal", armoreddoor: "door.hinged.toptier",
};
const nicknamesOf = {};
for (const [name, item] of Object.entries(NICKNAMES)) (nicknamesOf[item] ??= []).push(name);
/** What players call the containers. The prefab name stays visible below it. */
const LOOT_NAMES = [
  [/scientistnpc_heavy/, "Heavy Scientist"], [/scientistnpc_bradley_heavy/, "Heavy Scientist (Bradley)"], [/scientistnpc_bradley/, "Scientist (Bradley)"], [/scientistnpc_oilrig/, "Scientist (Oil Rig)"], [/scientistnpc_cargo/, "Scientist (Cargo Ship)"],
  [/scientistnpc_ch47/, "Chinook Gunner"], [/scientistnpc_excavator/, "Scientist (Excavator)"], [/scientistnpc_peacekeeper/, "Peacekeeper Scientist"], [/^scientistnpc/, "Scientist"], [/tunneldweller/, "Tunnel Dweller"], [/underwaterdweller/, "Underwater Dweller"],
  [/bandit_guard/, "Bandit Guard"], [/^scarecrow/, "Scarecrow"], [/^gingerbread/, "Gingerbread Man"],
  [/codelockedhackablecrate_oilrig/, "Locked Crate (Oil Rig)"], [/codelockedhackablecrate_ghostship/, "Locked Crate (Ghost Ship)"], [/hackablecrate/, "Locked Crate"],
  [/^heli_crate/, "Patrol Helicopter Crate"], [/^bradley_crate/, "Bradley Crate"], [/^supply_drop/, "Supply Drop"], [/crate_elite/, "Elite Crate"],
  [/crate_normal_2_food/, "Food Crate"], [/crate_normal_2_medical|^crate_medical/, "Medical Crate"], [/crate_normal_2/, "Normal Crate"], [/crate_normal/, "Military Crate"],
  [/^crate_food|food_cache/, "Food Crate"], [/foodbox/, "Ration Box"], [/^crate_ammunition/, "Ammunition Crate"], [/^crate_fuel/, "Fuel Crate"], [/crate_tools/, "Tool Box"], [/crate_basic/, "Basic Crate"],
  [/crate_underwater_basic/, "Sunken Crate"], [/crate_underwater_advanced/, "Sunken Chest"], [/^crate_mine/, "Mine Crate"], [/^minecart/, "Minecart"], [/tech_parts/, "Tech Parts Crate"], [/vehicle_parts/, "Vehicle Parts Crate"],
  [/^oil_barrel/, "Oil Barrel"], [/^diesel_barrel/, "Diesel Barrel"], [/barrel/, "Loot Barrel"], [/^roadsign/, "Road Sign"], [/trash/, "Trash Pile"], [/^satellite_crate/, "Satellite Crate"], [/^stocking_large/, "Large Stocking"], [/^stocking_small/, "Small Stocking"],
  [/^crate_shore/, "Shore Crate"], [/^crate_cannons/, "Cannon Crate"], [/^apple\.tree/, "Apple Tree"], [/^coconut\.tree/, "Coconut Tree"], [/^beehive/, "Wild Beehive"], [/^presentdrop/, "Santa's Present Drop"], [/^giftbox/, "Gift Box"],
  [/^xmastunnellootbox/, "Christmas Tunnel Loot Box"], [/^missionlootbox/, "Mission Loot Box"], [/^missionstash/, "Mission Stash"], [/^dynamicmissionstash/, "Mission Stash (Dynamic)"], [/^tacklebox/, "Tackle Box"], [/^logstash/, "Log Stash"], [/^deepseatreasure/, "Deep Sea Treasure Box"],
];
export const lootName = (r) => LOOT_NAMES.find(([pattern]) => pattern.test(r.name))?.[1] ?? r.name;
/** Containers for map makers, deathmatch, the tutorial or tests, and empty ones: nothing to find there on an ordinary server. */
export const special = (r) => !r.drops.length || /\/modding\/|\/dmloot\/|tutorial|test\.prefab/.test(r.path);
const isNpc = (r) => /\/(humannpc|scarecrow|gingerbread)\//.test(r.path);
export const compact = (value) => value.replace(/[-._' ]/g, "");

export const VIEWS = {
  items: {
    label: "Items", help: "Item definitions with pictures, IDs and crafting data.", picture: true,
    title: (r) => r.DisplayName || r.ShortName,
    sub: (r) => r.ShortName,
    hay: (r) => [r.DisplayName, r.ShortName, r.Id, r.Description, categoryName(r.Category), ...(nicknamesOf[r.ShortName] ?? [])],
    icon: (r) => r.ShortName,
    filters: [
      select("show", "Show", [
        ["", "All items", () => true],
        ...freshOptions("items"),
        ["visible", "Visible", (r) => !r.Hidden],
        ["hidden", "Hidden", (r) => r.Hidden],
        ["craftable", "Craftable", (r) => lookup.blueprints.has(r.ShortName)],
        ["deployable", "Deployable", (r) => r.ItemMod_Deployable],
        ["skins", "Skins", (r) => r.RedirectOf],
        ["dlc", "Steam DLC / store", (r) => r.SteamDlcItem || r.SteamStoreItem],
      ]),
      select("category", "Category", categoryOptions((r) => r)),
    ],
  },
  blueprints: {
    label: "Blueprints", help: "Crafting recipes, workbench levels and research costs.", picture: true,
    title: (r) => r.Item.DisplayName || r.Item.ShortName,
    sub: (r) => r.Item.ShortName,
    hay: (r) => [r.Item.DisplayName, r.Item.ShortName, r.Item.Id, ...r.Ingredients.map((g) => g.Item.DisplayName), ...(nicknamesOf[r.Item.ShortName] ?? [])],
    icon: (r) => r.Item.ShortName,
    filters: [
      select("workbench", "Workbench", [
        ["", "Any workbench", () => true],
        ...[0, 1, 2, 3].map((n) => [String(n), n ? `Workbench level ${n}` : "No workbench", (r) => r.WorkbenchLevelRequired === n]),
      ]),
      select("category", "Category", categoryOptions((r) => r.Item)),
    ],
  },
  loot: {
    label: "Loot", help: "What every crate, barrel, stash and NPC can drop, and how likely each item is.", noun: "loot sources",
    title: lootName,
    sub: (r) => r.name,
    hitSub: (r) => `${r.name} · ${folderOf(r.path)}`, // several containers share a name
    hay: (r) => [lootName(r), r.name, r.path, r.id],
    // Every word has to fit the container and one of its drops, not words from different drops.
    parts: (r) => r.drops.map((d) => [d.item, lookup.items.get(d.item)?.DisplayName, ...(nicknamesOf[d.item] ?? [])]),
    filters: [select("show", "Show", [
      ["", "Containers and NPCs", (r) => !special(r)],
      ["all", "Everything", () => true],
      ["npc", "NPCs", (r) => !special(r) && isNpc(r)],
      ["special", "Modding, tutorial, test and empty", special],
      ["crate", "Crates", (r) => !special(r) && /crate/.test(r.name)],
      ["barrel", "Barrels", (r) => !special(r) && /barrel/.test(r.name)],
      ["food", "Food", (r) => !special(r) && /food|tree|beehive/.test(r.name)],
      ["sign", "Road signs", (r) => /roadsign/.test(r.name)],
      ["scrap", "Gives scrap", (r) => r.scrap > 0],
    ])],
  },
  monuments: {
    label: "Monuments", help: "Tier, size, keycards and services at every monument.",
    title: (r) => r.name,
    sub: (r) => r.prefab,
    hay: (r) => [r.name, r.prefab, r.id, r.type, r.group, ...r.contents],
    ordered: true, // already grouped with the main monuments first
    filters: [
      select("group", "Group", [["", "All monuments", () => true], ...["Main monuments", "Harbors", "Fishing villages", "Offshore", "Underwater labs", "Roadside", "Lighthouses", "Desert military bases", "Arctic bases", "Jungle ruins", "Swamps", "Water wells", "Caves", "Train tunnels", "Substations", "Lakes", "Oases", "Canyons", "Mountains"].map((g) => [g.toLowerCase().replace(/ /g, "-"), g, (r) => r.group === g])]),
      select("has", "Has", [["", "Any contents", () => true], ...[["safe", "Safe zone"], ["green", "Green card"], ["blue", "Blue card"], ["red", "Red card"], ["recycler", "Recycler"], ["research", "Research table"], ["repair", "Repair bench"], ["workbench", "Workbench"], ["shop", "Shop"], ["npc", "NPCs"]].map(([id, label]) => [id, label, (r) => r.contents.some((c) => c.includes(label) || (id === "recycler" && /recyclers/.test(c)))])]),
    ],
  },
  entities: prefabView("Entities", "Spawnable entity prefabs and their components.", [["new", "New since the wipe", (r) => isNew("entities", r)]]),
  prefabs: prefabView("Prefabs", "Every prefab path and ID known to the server."),
  convars: {
    label: "ConVars", help: "Server variables with types, defaults and permissions.",
    title: (r) => r.Name,
    sub: (r) => `${r.Type ? `${r.Type}, ` : ""}default ${r.DefaultValue ?? "none"}`,
    hay: (r) => [r.Name, r.Help, r.Type],
    filters: [
      select("scope", "Scope", [
        ["", "All convars", () => true],
        ...freshOptions("convars"),
        ["admin", "Server admin", (r) => r.ServerAdmin],
        ["user", "Server user", (r) => r.ServerUser],
        ["saved", "Saved", (r) => r.Saved],
        ["server", "Server side", (r) => r.Serverside],
        ["client", "Client side", (r) => r.Clientside],
        ["replicated", "Shared with players", (r) => r.Replicated],
        ["rcon", "RCON only", (r) => r.RconOnly],
        ["help", "Has help text", (r) => r.Help],
      ]),
      select("type", "Type", [
        ["", "Any type", () => true],
        ...["bool", "int", "float", "string"].map((t) => [t, t, (r) => r.Type === t]),
      ]),
    ],
  },
  commands: {
    label: "Commands", help: "Console commands and where they can run.",
    title: (r) => r.Name,
    sub: (r) => r.Help || "No help text",
    hay: (r) => [r.Name, r.Help],
    filters: [select("scope", "Scope", [
      ["", "All commands", () => true],
      ...freshOptions("commands"),
      ["server", "Server", (r) => r.Server],
      ["client", "Client", (r) => r.Client],
      ["user", "Server user", (r) => r.ServerUser],
      ["help", "Has help text", (r) => r.Help],
    ])],
  },
};
export const PAGES = { raids: "Raiding", weapons: "Weapons", shops: "Shops", calculators: "Calculators", binds: "Craft binds", genetics: "Plant genetics", livestock: "Livestock genetics", techtree: "Tech tree", vehicles: "Vehicles", building: "Building", animals: "Animals", npcs: "NPCs", gathering: "Gathering", events: "Events and hazards", odds: "Fishing and gambling", compare: "Compare items", cctv: "CCTV codes", electricity: "Electricity", recipes: "Tea and food", puzzles: "Puzzles", skins: "Skins", changes: "Updates", upcoming: "Coming next", versions: "Versions", synclog: "Sync log", api: "API" };
export const UPDATE_PAGES = ["changes", "upcoming", "versions", "synclog"];
export const SORTS = [["auto", "Best match"], ["name", "Name A–Z"], ["name-desc", "Name Z–A"]];
