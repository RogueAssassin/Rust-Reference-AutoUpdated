import { esc, link, num } from "./data.js";
import { duration, icon, named, panel } from "./markup.js";
import { nameOf, table } from "./weapons.js";
import { count } from "./pages.js";
import { slug } from "./shared.mjs";

// Apartment leases, noted in game in December 2026: the game files do not give them up.
const LEASES = [["Basement", 25, 10], ["Standard", 150, 50], ["Penthouse", 350, 100]];

// ---------- the people you talk to at monuments ----------

// What the game's dialogue actions buy, and the vehicle page of the ones that are vehicles.
const BUYS = {
  buyminicopter: ["Minicopter", true], buytransport: ["Scrap transport helicopter", true], buyattack: ["Attack helicopter", true], buyhab: ["Hot air balloon", true],
  buyboat: ["Rowboat", true], buyrhib: ["RHIB", true], buysub: ["Solo submarine", true], buysubduo: ["Duo submarine", true],
  "assignmission basictreasuremission": ["Treasure Hunter mission"],
};
const ROLES = { LivestockVendor: 'Buys your animals and wool. <a href="#livestock">Livestock figures</a>.', ApartmentVendor: "Looks after apartment rentals." };

/** The people at one place. A person with two jobs there (the stablehand) is one entry. */
export function people(vendors, place) {
  const found = new Map();
  for (const v of vendors.filter((v) => v.Place === place && v.Name)) {
    const person = found.get(v.Name) ?? { name: v.Name, kinds: new Set(), sells: new Map(), missions: new Map() };
    person.kinds.add(v.Kind);
    for (const s of v.Sells) person.sells.set(s.Action, s.Scrap);
    for (const m of v.Missions) person.missions.set(m.Name, m);
    found.set(v.Name, person);
  }
  return [...found.values()].sort((a, b) => b.sells.size - a.sells.size || b.missions.size - a.missions.size || a.name.localeCompare(b.name));
}

const goods = (g) => `<a href="${link("items", g.Item)}">${icon(g.Item, "sm")}<span>${num(g.Amount)} ${esc(nameOf(g.Item))}</span></a>`;
const price = (scrap) => `<span class="cost">${num(scrap)} × ${goods({ Item: "scrap", Amount: 1 }).replace(">1 ", ">")}</span>`;
const bought = (action) => {
  const [label, vehicle] = BUYS[action] ?? [action];
  return named(label, null, vehicle ? `<a href="${link("vehicles", slug(label))}">${esc(label)}</a>` : esc(label));
};
const mission = (m) => [
  `${esc(m.Name)}<small>${esc([m.Description, m.Minutes ? `${duration(m.Minutes * 60)} to finish it` : ""].filter(Boolean).join(" · "))}</small>`,
  m.Rewards.length ? `<div class="yield-list">${m.Rewards.map((choice) => choice.map(goods).join("")).join("<span>or</span>")}</div>` : "—",
  m.Wait ? duration(m.Wait * 60) : "—",
];

const leases = () => table(["Apartment", "To lease", "Rent a day"], LEASES.map(([name, buy, rent]) => [name, price(buy), price(rent)]), "stats")
  + '<p class="note">Checked in game in December 2026. These do not update on their own.</p>';

// Seen in game in December 2026, for what the game files do not say.
const NOTES = {
  "Stable Master": "Sells horses: buy a saddle from the stables shop below, then hold E on the horse you want and choose Claim. It is yours, whichever breed you picked.",
  Fisherman: "Gives a task when you talk to them.",
  Miner: "Had nothing to offer when checked; this looks like part of a quest chain.",
  Stablehand: "Had nothing to offer when checked; this looks like part of a quest chain.",
};

export const personBlock = (p) => {
  const rents = p.kinds.has("ApartmentVendor");
  const summary = [p.sells.size ? `${p.sells.size} for sale` : "", p.missions.size ? count(p.missions.size, "mission") : "", rents ? count(LEASES.length, "apartment") : ""].filter(Boolean).join(", ");
  // The note says more than the role does for someone with both.
  const role = NOTES[p.name] ? esc(NOTES[p.name]) + (p.kinds.has("LivestockVendor") ? ` ${ROLES.LivestockVendor}` : "") : [...p.kinds].map((kind) => ROLES[kind]).filter(Boolean).join(" ");
  const body = (role ? `<p class="note">${role}</p>` : "")
    + (rents ? leases() : "")
    + (p.sells.size ? table(["Buy", "Price"], [...p.sells].map(([action, scrap]) => [bought(action), price(scrap)]), "stats") : "")
    + (p.missions.size ? table(["Mission", "Reward", "Wait to repeat"], [...p.missions.values()].map(mission), "stats") : "");
  return `<details class="shop"><summary>${named(p.name)}${summary ? ` <small>${summary}</small>` : ""}</summary>${body || '<p class="note">Talk only: the game lists nothing to buy and no missions.</p>'}</details>`;
};

/** Who sells a vehicle for scrap, and at which places. */
export function sellersOf(vendors, vehicle) {
  const found = new Map();
  for (const v of vendors) for (const s of v.Sells) {
    if (BUYS[s.Action]?.[0] !== vehicle || !v.Name) continue;
    const seller = found.get(`${v.Name} ${s.Scrap}`) ?? { name: v.Name, scrap: s.Scrap, places: new Set() };
    seller.places.add(v.Place);
    found.set(`${v.Name} ${s.Scrap}`, seller);
  }
  return [...found.values()];
}

export const VENDOR_NOTE = '<p class="note">Prices and missions are the game\'s defaults. Servers and plugins can change them.</p>';

/** For a monument's own page. */
export function peoplePanel(vendors, place) {
  const list = people(vendors, place);
  return list.length ? panel("People to talk to", VENDOR_NOTE + list.map(personBlock).join("")) : "";
}
