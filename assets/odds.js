import { $, atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel, percent } from "./markup.js";
import { table } from "./weapons.js";
import { show } from "./app.js";
import { catchShares, slotOdds } from "./shared.mjs";

// ---------- fishing and gambling odds ----------

const WATERS = [["4", "Ocean"], ["2", "River or lake"], ["8", "Swamp"], ["16", "Deep sea"], ["1", "Moon pool"]];
const WHEEL = [["Yellow", 1], ["Green", 3], ["Blue", 5], ["Purple", 10], ["Red", 20]]; // what each colour pays on top of the stake
const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const item = (short) => `<a href="${link("items", short)}">${icon(short)}<span>${esc(nameOf(short))}</span></a>`;
const chosen = { water: "4", bait: 5, depth: 10 };

export async function renderOdds() {
  const [, data] = await Promise.all([core, atlas("odds", {})]);
  if (state.tab !== "odds") return;
  const head = '<div class="page-head"><h1>Fishing and gambling</h1><p>What bites where, and what the Bandit Camp wheel and slot machines pay.</p></div>';
  if (!data.fish?.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Odds fill in after the next data update.</p>')}</div>`); return; }
  const baits = [...lookup.items.values()].filter((i) => i.ItemMod_Compostable?.BaitValue > 0).map((i) => ({ short: i.ShortName, value: i.ItemMod_Compostable.BaitValue, stack: i.ItemMod_Compostable.MaxBaitStack }))
    .sort((a, b) => b.value - a.value);

  const wheel = WHEEL.map(([colour, pays], type) => {
    const count = data.wheel.filter((t) => t === type).length;
    return [colour, `${pays} : 1`, num(count), percent(count / data.wheel.length), percent((count / data.wheel.length) * (pays + 1))];
  }).filter((row) => row[2] !== "0");
  const slots = data.slots && slotOdds(data.slots);

  show(`<div class="page">${head}
    <section class="panel"><h2>Fishing</h2><div class="fields"><label class="field"><span>Water</span><select id="water">${WATERS.map(([v, label]) => `<option value="${v}"${v === chosen.water ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="field"><span>Bait strength</span><input id="bait" type="number" min="0" max="100" step="any" value="${chosen.bait}"></label>
      <label class="field"><span>Water depth (ocean)</span><input id="depth" type="number" min="0" max="100" step="any" value="${chosen.depth}"></label></div><div id="catch" aria-live="polite"></div></section>
    ${baits.length ? panel("Bait strength", `<p class="note">Bait strength is the value of one piece times how many are used, up to the limit.</p>${table(["Bait", "Each", "Uses up to", "Strongest"], baits.map((b) => [item(b.short), num(b.value), num(b.stack || 1), num(Math.round(b.value * (b.stack || 1) * 100) / 100)]), "stats")}`) : ""}
    ${data.wheel.length ? panel("Big wheel", table(["Colour", "Pays", "Segments", "Chance", "Average return"], wheel, "stats")) : ""}
    ${slots ? panel("Slot machine", `<p class="note">A spin costs ${num(data.slots.Cost)} scrap and pays back ${percent(slots.average / data.slots.Cost)} on average. Higher bet levels multiply the cost and the payout alike.</p>
      ${table(["Three of the same symbol", "Pays", "Chance"], slots.triples.map((t, i) => [`Line ${i + 1}`, `${num(t.amount)} scrap`, `1 in ${num(Math.round(1 / t.chance))}`]), "stats")}
      ${slots.singles.map((s) => `<p class="note">One bonus symbol pays ${num(s.amount)} scrap for each reel it lands on (${percent(s.chance)} a reel).</p>`).join("")}`) : ""}</div>`);

  const draw = () => {
    const shares = catchShares(data.fish, Number(chosen.water), chosen.bait, chosen.depth);
    $("#catch").innerHTML = shares.length ? `${table(["Catch", "Share of bites"], shares.map((s) => [item(s.item), percent(s.share)]), "stats")}<p class="note">Approximate: the game tries the fish in turn from a random start. Overfished water gives junk only.</p>`
      : '<p class="note">Nothing bites with these settings.</p>';
  };
  for (const id of ["water", "bait", "depth"]) $(`#${id}`).addEventListener("input", (event) => { chosen[id] = id === "water" ? event.target.value : Math.max(0, Number(event.target.value) || 0); draw(); });
  draw();
}
