import { ALLELES, LIVESTOCK_GENES, livestockPairs, isAnimal } from "./shared.mjs";
import { $, atlas, core, esc, link, load, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel } from "./markup.js";
import { table } from "./weapons.js";
import { show } from "./app.js";

// ---------- livestock genetics ----------

const STORE = "livestock";
const MAX_HERD = 60;
// Genes are pairs for yield, fertility, hardiness and dung: 0 bad, 1 ok, 2 good, ? not known.
const EXAMPLE = [{ name: "Example cow", sex: "f", genes: "2?1?0?1?" }, { name: "Example bull", sex: "m", genes: "1?2?2?1?" }];
const stored = () => { try { return JSON.parse(localStorage.getItem(STORE)).filter(isAnimal); } catch { return []; } };
const save = (herd) => { try { localStorage.setItem(STORE, JSON.stringify(herd)); } catch { /* private window: the list lasts until the page closes */ } };

const percent = (p) => (p > 0 && p < 0.01 ? "<1%" : `${num(Math.round(p * 100))}%`);
// The table's names run words together: "CoconutBeef".
const spaced = (name) => name.replace(/([a-z])([A-Z])/g, "$1 $2");
// What each species gives, and the named animals the game has.
function gameAnimals({ produce = {}, specials = [], crosses = [], sales = {} }) {
  const itemLink = (short) => `<a href="${link("items", short)}">${icon(short)} ${esc(lookup.items.get(short)?.DisplayName ?? short)}</a>`;
  // The offer is worth as much as the animal or the wool is good; each pick uses up part of that.
  const pays = [["LivestockVendor.SaleTable", "For an animal"], ["LivestockVendor.WoolSaleTable", "For a lot of wool"]].filter(([name]) => sales[name]?.length)
    .map(([name, heading]) => `<h3>${heading}</h3>` + table(["Payment", "Amount", "Uses of a top offer", "Offered for"],
      [...sales[name]].sort((a, b) => b.Cost - a.Cost).map((s) => [itemLink(s.Item), `${s.Amount > 1 ? "up to " : ""}${num(s.Amount)}`, percent(s.Cost), s.MaxBudget < 1 ? "Weaker offers only" : "Any offer"]), "stats")).join("");
  const gives = Object.entries(produce).map(([animal, p]) => [animal,
    `<a href="${link("items", p.Item)}">${icon(p.Item)} ${esc(lookup.items.get(p.Item)?.DisplayName ?? p.Item)}</a>`, num(p.Amount), `${num(p.Seconds / 60)} min`]);
  const genes = (special) => LIVESTOCK_GENES.map(([, name]) => {
    const gene = special.Genes.find((g) => g.Gene === name);
    return gene ? `${gene.First ?? "?"} / ${gene.Second ?? "?"}` : "any";
  });
  const named = specials.map((s) => [esc(spaced(s.Name)), esc(s.Species.map((x) => x.split(".")[0]).join(", ") || "Any"), esc(s.Sex === "Either" || !s.Sex ? "Either" : s.Sex), ...genes(s)]);
  return (gives.length ? panel("What each animal gives", table(["Animal", "Product", "Amount", "Ready every"], gives, "stats") + '<p class="note">With Ok genes on default settings. Chickens drop eggs; the others are milked or shorn.</p>') : "")
    + (named.length ? panel("Named animals", '<p class="note">Now and then a wild animal appears as one of these, with its genes already set.</p>' + table(["Name", "Animal", "Sex", ...LIVESTOCK_GENES.map(([, name]) => name)], named, "stats")) : "")
    + (pays ? panel("What the vendor pays with", `<p class="note">An offer is a random pick of a few of these. A better animal, or better wool, gets a bigger offer, so it can reach the dearer ones.</p>${pays}`) : "")
    + (crosses.length ? panel("Special crosses", '<p class="note">Breed these two named animals and the young one gets a name of its own.</p>' + table(["Parent", "Parent", "Young"], crosses.map((c) => [esc(spaced(c.A)), esc(spaced(c.B)), esc(spaced(c.Name))]), "stats")) : "");
}

// One gene: what the animal shows, then the copy it carries unseen.
const geneText = (pair) => [...pair].map((a) => ALLELES[a] ?? "not known").join(", hidden ");
const geneHtml = (animal) => LIVESTOCK_GENES.map(([, name], i) => `<span class="allele a${animal.genes[i * 2]}" title="${name}: ${geneText(animal.genes.slice(i * 2, i * 2 + 2))}">${name.slice(0, 1)} ${ALLELES[animal.genes[i * 2]]}${animal.genes[i * 2 + 1] === "?" ? "" : ` / ${ALLELES[animal.genes[i * 2 + 1]]}`}</span>`).join("");

export async function renderLivestock() {
  const [convars, animals] = await Promise.all([load("convars").catch(() => []), atlas("livestock", {}), core]);
  if (state.tab !== "livestock") return;
  const setting = (name, fallback) => Number(convars.find((c) => c.Name === `livestock.${name}`)?.DefaultValue ?? fallback);
  const wild = [setting("genebadchance", 0.3), 0, setting("genegoodchance", 0.2)];
  wild[1] = Math.max(0, 1 - wild[0] - wild[2]);
  const mutation = setting("genemutationchance", 0);
  let herd = stored();

  const options = (list, chosen) => list.map(([value, label]) => `<option value="${value}"${value === chosen ? " selected" : ""}>${label}</option>`).join("");
  const shown = ALLELES.map((label, i) => [String(i), label]);
  show(`<div class="page"><div class="page-head"><h1>Livestock genetics</h1><p>Enter your animals to see which two to breed, and what their young are likely to get. Your herd is kept in this browser.</p></div>
    ${panel("Add an animal", `<form id="herd-form"><div class="fields"><label class="field"><span>Name (optional)</span><input id="herd-name" maxlength="24" autocomplete="off"></label>
        <label class="field"><span>Sex</span><select id="herd-sex">${options([["f", "Female"], ["m", "Male"]], "f")}</select></label></div>
      ${LIVESTOCK_GENES.map(([id, name]) => `<div class="fields"><label class="field"><span>${name}</span><select id="herd-${id}">${options(shown, "1")}</select></label>
        <label class="field"><span>${name}, hidden copy</span><select id="herd-${id}-hidden">${options([["?", "Not known"], ...shown], "?")}</select></label></div>`).join("")}
      <p class="note">An animal shows the better of its two copies, so a hidden copy is never better than the one you see. Leave it as not known unless you can tell.</p>
      <div class="actions"><button class="action primary">Add animal</button><button type="button" class="action" data-empty>Clear herd</button></div></form>
      <p id="herd-error" class="note" role="alert"></p>`)}
    <div id="herd-out" class="page"></div>
    ${panel("What the genes do", `<p class="note">On a server with default settings, compared with an Ok animal:</p><ul class="boosts">
      <li><b>Yield</b>: milk or wool ×${setting("geneyieldbad", 0.6)} when Bad, ×${setting("geneyieldgood", 1.6)} when Good.</li>
      <li><b>Fertility</b>: breeding ×${setting("genefertilitybad", 0.65)} when Bad, ×${setting("genefertilitygood", 1.6)} when Good, with up to ${setting("maxlittersize", 3)} young.</li>
      <li><b>Hardiness</b>: needs divided by ${setting("genehardinessbad", 0.667)} when Bad and by ${setting("genehardinessgood", 2)} when Good.</li>
      <li><b>Dung</b>: dung ×${setting("genedungbad", 0.6)} when Bad, ×${setting("genedunggood", 1.6)} when Good.</li></ul>
      <p class="note">Each young gets one of its mother's two copies and one of its father's for every gene${mutation ? `, and each copy has a ${percent(mutation)} chance of being rolled again` : ""}. Inbred animals perform worse: their genes work at ×${setting("inbredscale", 0.5)}, so avoid breeding close relatives. A server's own settings can change these numbers.</p>
      <p class="note">By default the game does not show genes on an animal's status panel: the server setting <code>livestock.panelgenes</code> turns that on, and <code>livestock.panelalleles</code> shows both copies.</p>`)}${gameAnimals(animals)}</div>`);

  const results = () => {
    const out = $("#herd-out");
    const rows = herd.map((animal, i) => `<div class="queued"><span><b>${esc(animal.name || `Animal ${i + 1}`)}</b><small class="note">${animal.sex === "f" ? "Female" : "Male"}</small><span class="alleles">${geneHtml(animal)}</span></span>
      <button type="button" class="action" data-drop="${i}" aria-label="Remove ${esc(animal.name || `animal ${i + 1}`)}">Remove</button></div>`).join("");
    const list = herd.length ? panel(`Your herd (${herd.length})`, `<div class="queue">${rows}</div>`) : "";
    const pairs = livestockPairs(herd, wild, mutation);
    if (!pairs.length) { out.innerHTML = list + panel("Best pairs", `<p class="note">Add at least one female and one male.</p>${herd.length ? "" : '<button type="button" class="action" data-example>Try an example</button>'}`); return; }
    const label = (animal) => esc(animal.name || `Animal ${herd.indexOf(animal) + 1}`);
    const cards = pairs.slice(0, 5).map(({ mother, father, odds }) => `<h3>${label(mother)} × ${label(father)}</h3>
      ${table(["Gene", ...ALLELES, "Both copies Good"], LIVESTOCK_GENES.map(([, name], i) => [name, ...odds.genes[i].shows.map(percent), percent(odds.genes[i].pure)]), "stats")}
      <p class="note">${percent(odds.allGood)} chance that a young one shows Good in all four, ${percent(odds.allPure)} that it carries only Good.</p>`).join("");
    out.innerHTML = list + panel("Best pairs", `<p class="note">Best first, by the chance of young that show Good.</p>${cards}`);
  };
  const changed = () => { save(herd); results(); };

  const page = $("#app .page");
  page.addEventListener("submit", (event) => {
    event.preventDefault();
    if (herd.length >= MAX_HERD) { $("#herd-error").textContent = `A herd holds up to ${MAX_HERD} animals here.`; return; }
    let wrong = false;
    const genes = LIVESTOCK_GENES.map(([id]) => {
      const seen = $(`#herd-${id}`).value, hidden = $(`#herd-${id}-hidden`).value;
      if (hidden !== "?" && Number(hidden) > Number(seen)) wrong = true;
      return seen + hidden;
    }).join("");
    if (wrong) { $("#herd-error").textContent = "A hidden copy cannot be better than the one the animal shows."; return; }
    $("#herd-error").textContent = "";
    herd.push({ name: $("#herd-name").value.trim(), sex: $("#herd-sex").value, genes });
    $("#herd-name").value = "";
    changed();
  });
  page.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.hasAttribute("data-example")) { herd = EXAMPLE.map((animal) => ({ ...animal })); changed(); $("#herd-name").focus(); return; }
    const at = button?.dataset.drop;
    if (at !== undefined) herd.splice(Number(at), 1);
    else if (button?.hasAttribute("data-empty")) herd = [];
    else return;
    $("#herd-error").textContent = "";
    changed();
    // The button pressed is gone, so the keyboard moves to the next one.
    if (at !== undefined) (page.querySelectorAll("[data-drop]")[Math.min(at, herd.length - 1)] ?? $("#herd-name")).focus();
  });
  results();
}
