import { atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, named, panel } from "./markup.js";
import { nameOf, table } from "./weapons.js";
import { count } from "./pages.js";
import { show } from "./app.js";
import { rates, ratesBar } from "./rates.js";
import { people, personBlock } from "./vendors.js";

// ---------- shops ----------

// The moving price, unless the reader's server keeps shop prices fixed.
const moving = (offer) => (rates().moving ? offer.Live : undefined);
const price = (offer) => {
  if (moving(offer)?.Price) return `${esc(offer.Live.Price)} × `;
  const value = offer.Price || (offer.Min === offer.Max ? offer.Min : null);
  return `${value ? num(value) : `${num(offer.Min)}–${num(offer.Max)}`} × `;
};
const goods = (short, blueprint) => `<a href="${link("items", short)}">${icon(short)}<span>${esc(nameOf(short))}${blueprint ? "<small>Blueprint</small>" : ""}</span></a>`;
const range = (live, unit) => `<small class="range">${num(live.Low)}–${num(live.High)} ${unit}</small>`;
const offerCells = (o) => [`<span class="cost">${price(o)}${goods(o.Currency, o.CurrencyBlueprint)}</span>${moving(o)?.Price ? range(o.Live, "over a wipe") : ""}`];
const gets = (o) => `<span class="cost">${num(moving(o)?.Amount ?? o.Amount)} × ${goods(o.Item, o.Blueprint)}</span>${moving(o)?.Amount ? range(o.Live, "over a wipe") : ""}`;
const shopNote = () => `<p class="note">${rates().moving ? "Game shop prices move with sales: each starts at the first figure shown and stays within the range under it." : "Showing listed prices, for a server that keeps them fixed."} Servers can change the prices, and the travelling vendor brings only some of its goods each visit.</p>`;

export async function renderShops() {
  const [, shops, vendors] = await Promise.all([core, atlas("shops", []), atlas("vendors", [])]);
  if (state.tab !== "shops") return;
  const places = new Map();
  for (const shop of shops) places.set(shop.place, [...(places.get(shop.place) ?? []), shop]);
  for (const { Place } of vendors) if (!places.has(Place)) places.set(Place, []);
  const machine = (shop) => `<details class="shop"><summary>${named(shop.name)} <small>${count(shop.offers.length, "offer")}</small></summary>${table(["You get", "You pay"], shop.offers.map((o) => [gets(o), ...offerCells(o)]), "stats")}</details>`;
  const sections = [...places].map(([place, list]) => panel(place, people(vendors, place).map(personBlock).join("") + list.map(machine).join(""))).join("");
  show(`<div class="page"><div class="page-head"><h1>Shops</h1><p>Vending machines, vehicle sellers and mission givers at each monument.</p></div>
    ${shops.length ? ratesBar() + shopNote() + sections : '<p class="note">Shop data is not available yet. It arrives with the next game update check.</p>'}</div>`);
}

/** Where an item is sold, and where it pays for things. */
export function shopPanel(short) {
  const bought = [], spent = [];
  for (const shop of lookup.shops) for (const o of shop.offers) {
    const where = `<span class="where"><b>${esc(shop.place)}</b><small>${esc(shop.name)}</small></span>`;
    if (o.Item === short) bought.push([where, `${num(moving(o)?.Amount ?? o.Amount)}${o.Blueprint ? " blueprint" : ""}`, ...offerCells(o)]);
    if (o.Currency === short) spent.push([where, `${price(o).replace(" × ", "")}`, gets(o)]);
  }
  if (!bought.length && !spent.length) return "";
  return ratesBar() + (bought.length ? panel("Buy it", shopNote() + table(["Shop", "You get", "You pay"], bought, "stats")) : "")
    + (spent.length ? panel("Spend it", table(["Shop", "You pay", "You get"], spent, "stats")) : "");
}
