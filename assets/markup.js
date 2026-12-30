import { imageUrl, rawCost, recycleOutput, slug } from "./shared.mjs";
import { rates } from "./rates.js";
import { PICTURES } from "./worldpictures.js";
import { esc, images, link, lookup, num } from "./data.js";

// ---------- shared markup ----------

export function icon(shortName, size = "", label = shortName) {
  const url = imageUrl(shortName, images, size !== "xl");
  const letter = esc((label ?? "?").replace(/[^a-z0-9]/gi, "").charAt(0).toUpperCase() || "?");
  if (!url) return `<span class="icon ${size} empty" aria-hidden="true">${letter}</span>`;
  return `<img class="icon ${size}" src="${esc(url)}" alt="" loading="lazy" decoding="async" data-letter="${letter}">`;
}
/** The picture of something that is not an item: the site's own, else a related item's icon, else none. */
export function picture(name, standIn, size = "sm") {
  const file = Object.hasOwn(PICTURES, slug(name)) && PICTURES[slug(name)];
  if (file) return `<img class="icon ${size}" src="assets/world/${esc(file)}" alt="" loading="lazy" decoding="async">`;
  return standIn ? icon(standIn, size, name) : "";
}
/** A name with its picture in front, when there is one. */
export const named = (name, standIn, label = esc(name)) => `<span class="named">${picture(name, standIn)}<span>${label}</span></span>`;
// Pictures show a pulsing placeholder until they load (load events do not bubble either).
document.addEventListener("load", (event) => {
  if (event.target instanceof HTMLImageElement && event.target.classList.contains("icon")) event.target.classList.add("loaded");
}, true);
// Image errors do not bubble, so catch them in the capture phase and swap in a placeholder.
document.addEventListener("error", (event) => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("icon")) return;
  const placeholder = document.createElement("span");
  placeholder.className = img.className + " empty";
  placeholder.textContent = img.dataset.letter;
  img.replaceWith(placeholder);
}, true);

export const pill = ([text, tone = ""]) => `<span class="pill ${tone}">${esc(text)}</span>`;
export const copyButton = (label, value, primary = false, name = null) =>
  `<button type="button" class="action ${primary ? "primary" : ""}" data-copy="${esc(value)}"${name ? ` aria-label="${esc(name)}"` : ""}>${esc(label)}</button>`;
export const yesNo = (value) => (value ? '<span class="yes">Yes</span>' : '<span class="no">No</span>');
export const panel = (title, body) => `<section class="panel"><h2>${esc(title)}</h2>${body}</section>`;
// rows: [label, html, value-to-copy?]
export const kv = (rows) => rows.filter(Boolean).map(([label, html, copy]) =>
  `<div class="kv"><span>${esc(label)}</span><b>${html}${copy != null ? `<button type="button" class="mini" data-copy="${esc(copy)}" title="Copy ${esc(label)}" aria-label="Copy ${esc(label)} value">⧉</button>` : ""}</b></div>`).join("");
export const text = (value) => esc(value);

export function itemChip(shortName, amount) {
  const item = lookup.items.get(shortName);
  return `<a class="chip" href="${link("items", shortName)}">${icon(shortName)}<span><b>${esc(item?.DisplayName ?? shortName)}</b><small>${esc(shortName)}</small></span>${amount != null ? `<em>×${num(amount)}</em>` : ""}</a>`;
}
export const chipGrid = (shortNames) => `<div class="chips">${shortNames.map((name) => itemChip(name)).join("")}</div>`;
// Let long paths wrap after a slash (or a dot in long file names) rather than mid-word.
export const pathText = (path) => `<span class="path">${esc(path).replace(/([/.])/g, "$1<wbr>")}</span>`;
// Identifiers in headings ("barricade.sandbags.three.quarter") may wrap after . _ / instead of mid-word.
export const percent = (chance) => { const p = chance * 100; return p >= 99.95 ? "100%" : p >= 10 ? `${Math.round(p)}%` : p >= 0.1 ? `${p.toFixed(1)}%` : "<0.1%"; };
export const amount = ({ min, max }) => (max > min ? `${num(min)}–${num(max)}` : num(min));
export const breakable = (value) => esc(value).replace(/([._/])/g, "$1<wbr>");
export function prefabLink(path) {
  return `<a href="${link("entities", path)}">${pathText(path)}</a>`;
}
export function duration(seconds) {
  if (seconds >= 60) seconds = Math.round(seconds); // or 119.6 reads as "1m 60s"
  if (seconds < 60) return `${Number(seconds.toFixed(1))}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}
export function rawPanel(record, sources) {
  return `<section class="panel"><div class="raw-head"><h2>Raw JSON</h2>${sources.map(([label, href]) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>`).join("")}<button type="button" class="action" data-copy="${esc(JSON.stringify(record, null, 2))}">Copy JSON</button></div>
    <pre class="json" tabindex="0" role="region" aria-label="Raw record JSON">${esc(JSON.stringify(record, null, 2))}</pre></section>`;
}

export function craftingPanel(bp) {
  const facts = [
    ["Workbench", bp.WorkbenchLevelRequired ? `Level ${bp.WorkbenchLevelRequired}` : "None"],
    ["Craft time", duration(bp.Time / rates().craft)],
    ["Yields", `×${num(bp.CraftAmount)}`],
    bp.ResearchCost !== undefined && ["Research table", bp.ResearchCost === null ? "Not possible" : `${num(bp.ResearchCost)} scrap`],
    ].filter(Boolean);
  const notes = [
    bp.NeedsSteamDLC && "Requires Steam DLC",
    bp.NeedsSteamItem && "Requires a Steam item",
    bp.RequireUnlockedItem && `Requires ${bp.RequireUnlockedItem.DisplayName} unlocked`,
    !bp.UserCraftable && "Not craftable by players",
  ].filter(Boolean);
  // Only worth showing when a part is itself crafted; otherwise it repeats the ingredients.
  const crafted = bp.Ingredients.some((g) => lookup.blueprints.get(g.Item.ShortName)?.UserCraftable);
  const raw = crafted ? `<h3>Total raw materials</h3><p class="note">If you also craft every part, in whole batches.</p>
    <div class="chips">${rawCost(bp, lookup.blueprints).map(([name, amount]) => itemChip(name, amount)).join("")}</div>` : "";
  return panel("Crafting", `
    <div class="facts">${facts.map(([label, value]) => `<div><small>${esc(label)}</small><b>${esc(value)}</b></div>`).join("")}</div>
    ${notes.length ? `<p class="note">${notes.map(esc).join(" · ")}</p>` : ""}
    <div class="chips">${bp.Ingredients.map((g) => itemChip(g.Item.ShortName, g.Amount)).join("") || '<p class="note">No ingredients.</p>'}</div>${raw}`);
}

// The recyclers players meet, worst first. [label, type in recyclers.json, powered]
export const RECYCLERS = [["Safe zone", "Yellow"], ["Green", "Green"], ["Green, powered", "Green", true], ["Red", "Red"]];
export const FOOD = 7; // the game refuses to recycle food

export function recyclingPanel(bp) {
  const columns = RECYCLERS.flatMap(([label, type, powered]) => {
    const config = lookup.recyclers[type];
    const efficiency = powered ? config?.EfficiencyPowergridStage > 0 && config.PowergridEfficiency : config?.Efficiency;
    return efficiency ? [{ label, efficiency, output: recycleOutput(bp, efficiency).map(([name, each]) => [name, each * rates().recycle]) }] : [];
  });
  if (lookup.items.get(bp.Item.ShortName)?.Category === FOOD || !columns[0]?.output.length) return "";
  const stage = (type, key) => lookup.recyclers[type]?.[key];
  const needs = [
    stage("Green", "EfficiencyPowergridStage") > 0 && `Green counts as powered from power grid stage ${stage("Green", "EfficiencyPowergridStage")}.`,
    stage("Red", "RequiredPowergridStage") > 0 && `Red only runs from stage ${stage("Red", "RequiredPowergridStage")}.`,
  ].filter(Boolean);
  return panel("Recycling", `
    <p class="note">Average return for one undamaged item. A fraction is the chance of getting one. ${needs.join(" ")}</p>
    <div class="yields"><table>
      <thead><tr><th scope="col">You get</th>${columns.map((c) => `<th scope="col">${esc(c.label)}<small>${percent(c.efficiency)}</small></th>`).join("")}</tr></thead>
      <tbody>${columns[0].output.map(([name], row) => `<tr><th scope="row"><a href="${link("items", name)}">${icon(name)}<span>${esc(lookup.items.get(name)?.DisplayName ?? name)}</span></a></th>${columns.map((c) => `<td>${num(Math.round(c.output[row][1] * 100) / 100)}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`);
}
