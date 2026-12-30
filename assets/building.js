import { atlas, core, esc, link, lookup, num } from "./data.js";
import { rates, ratesBar } from "./rates.js";
import { state } from "./state.js";
import { icon, panel, picture } from "./markup.js";
import { PIECES } from "./stats.js";
import { table } from "./weapons.js";
import { show } from "./app.js";

// ---------- building pieces and grades ----------

const GRADES = { twigs: "Twig", wood: "Wood", stone: "Stone", metal: "Sheet metal", toptier: "Armoured" };
const fileName = (path) => path.split("/").at(-1).replace(".prefab", "");
const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;

export async function renderBuilding() {
  const [, data] = await Promise.all([core, atlas("building", {})]);
  if (state.tab !== "building") return;
  const head = '<div class="page-head"><h1>Building</h1><p>Health, cost and daily upkeep of each building piece in each grade.</p></div>';
  if (!data.blocks?.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Building pieces fill in after the next data update.</p>')}</div>`); return; }
  const brackets = data.upkeep ?? [];
  const pieces = Object.keys(PIECES).flatMap((key) => { const block = data.blocks.find((b) => fileName(b.Prefab) === key); return block ? [{ key, ...block }] : []; });
  const chosen = pieces.find((p) => p.key === state.key) ?? pieces.find((p) => p.key === "wall") ?? pieces[0];
  const costs = (list) => `<div class="yield-list">${list.map((c) => `<a href="${link("items", c.item)}">${icon(c.item, "sm")}<span>${num(c.amount)} ${esc(nameOf(c.item))}</span></a>`).join("")}</div>`;
  const rows = data.grades.map((grade) => {
    const cost = grade.Cost.map((c) => ({ item: c.Item, amount: Math.ceil(c.Amount * chosen.Cost) }));
    const upkeep = brackets[0]?.fraction ? costs(cost.map((c) => ({ ...c, amount: Math.ceil(c.amount * brackets[0]?.fraction * rates().upkeep) }))) : null;
    return [esc(GRADES[grade.Name] ?? grade.Name), num(Math.round(grade.Health * chosen.Health)), costs(cost), upkeep];
  });
  const sizes = brackets.map((b, i) => [i === 3 ? "All the rest" : i === 0 ? `First ${num(b.blocks)} pieces` : `Next ${num(b.blocks)} pieces`, `${num(Math.round(b.fraction * rates().upkeep * 1000) / 10)}%`]);

  show(`<div class="page">${head}
    <section class="panel"><div class="fields"><label class="field"><span>Building piece</span><select id="piece">${pieces.map((p) => `<option value="${esc(p.key)}"${p === chosen ? " selected" : ""}>${esc(PIECES[p.key])}</option>`).join("")}</select></label></div></section>
    ${ratesBar()}
    ${panel(PIECES[chosen.key] ?? chosen.key, picture(PIECES[chosen.key], null, "xl") + table(["Grade", "Health", "Cost to build or upgrade", "Upkeep a day"], rows, "stats creatures building"))}
    ${brackets[0]?.fraction ? panel("Upkeep grows with the base", `<p class="note">The share of a piece's cost the tool cupboard takes each day depends on how many pieces the building has. The figures above use the first share. Large groups and server settings can raise them.</p>${table(["Pieces", "Share of cost a day"], sizes, "stats")}`) : ""}
    <p class="note">For what it takes to destroy each grade, see <a href="#raids">Raiding</a>.</p></div>`);
  document.getElementById("piece").addEventListener("change", (event) => { location.hash = link("building", event.target.value); });
}
