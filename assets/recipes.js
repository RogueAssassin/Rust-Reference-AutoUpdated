import { boostText, mergeRecipes } from "./shared.mjs";
import { $, atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { duration, icon, itemChip, panel } from "./markup.js";
import { count } from "./pages.js";
import { effectRows } from "./records.js";
import { nameOf } from "./weapons.js";
import { show } from "./app.js";

// ---------- tea and food recipes ----------

const KINDS = [["all", "Everything"], ["tea", "Teas"], ["pie", "Pies"], ["food", "Other food"], ["other", "Other mixes"]];
const kindOf = (name) => (/tea(\.|$)/.test(name) ? "tea" : /^pie\./.test(name) ? "pie" : lookup.items.get(name)?.Category === 7 ? "food" : "other");

export async function renderRecipes() {
  const [all, stats] = await Promise.all([atlas("recipes", []), atlas("stats", {}), core]);
  if (state.tab !== "recipes") return;
  const head = '<div class="page-head"><h1>Tea and food</h1><p>What goes into the mixing table and cooking workbench, and what the result does for you.</p></div>';
  let recipes = mergeRecipes(all).filter((r) => lookup.items.has(r.Item) && !lookup.items.get(r.Item).Hidden);
  // An address for one item, such as a search result, shows just that recipe.
  const one = state.key && recipes.some((r) => r.Item === state.key);
  if (one) recipes = recipes.filter((r) => r.Item === state.key);
  if (!recipes.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Recipes fill in after the next data update.</p>')}</div>`); return; }

  const card = (r) => {
    const { effects = [], modifiers = [] } = stats[r.Item] ?? {};
    const does = [...effectRows(effects).map(([label, value]) => `${label} ${value}`), ...modifiers.map((m) => boostText(m, duration))];
    return `<section class="panel recipe" data-kind="${kindOf(r.Item)}" data-find="${esc([nameOf(r.Item), ...r.Ingredients.map((g) => nameOf(g.Item)), ...does].join(" ").toLowerCase())}">
      <h2><a href="${link("items", r.Item)}">${icon(r.Item)} ${esc(nameOf(r.Item))}${r.Amount > 1 ? ` × ${num(r.Amount)}` : ""}</a></h2>
      <div class="chips">${r.Ingredients.map((g) => itemChip(g.Item, g.Amount)).join("")}</div>
      ${does.length ? `<ul class="boosts">${does.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
      <p class="note">${esc(r.Stations.map(nameOf).join(" or "))}, ${duration(r.Seconds)}${r.Blueprint ? ", needs its blueprint" : ""}</p></section>`;
  };
  show(`<div class="page">${head}${one ? '<p><a href="#recipes">← All recipes</a></p>' : ""}
    <div class="fields"><label class="field"><span>Show</span><select id="recipe-kind">${KINDS.map(([id, label]) => `<option value="${id}"${id === (one ? "all" : "tea") ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="field"><span>Find by name, ingredient or effect</span><input id="recipe-find" type="search" autocomplete="off"></label></div>
    <p class="note" id="recipe-count" role="status"></p><div class="recipes">${[...recipes].sort((a, b) => nameOf(a.Item).localeCompare(nameOf(b.Item))).map(card).join("")}</div></div>`);

  const filter = () => {
    const kind = $("#recipe-kind").value, words = $("#recipe-find").value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const el of document.querySelectorAll(".recipe")) {
      el.hidden = !((kind === "all" || el.dataset.kind === kind) && words.every((w) => el.dataset.find.includes(w)));
      if (!el.hidden) shown++;
    }
    $("#recipe-count").textContent = shown ? count(shown, "recipe") : "No recipes match. Clear the search or choose another kind.";
  };
  $("#app .page").addEventListener("input", filter);
  filter();
}
