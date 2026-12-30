import { categoryName, imageUrl } from "./shared.mjs";
import { $, atlas, core, esc, images, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel } from "./markup.js";
import { nameOf } from "./weapons.js";
import { show } from "./app.js";

// ---------- skins ----------

/**
 * Every skin of one item: the game's own variants (items of their own), and Steam's skins when the
 * server downloads those (see server/README.md).
 */
export function skinsOf(base, steam) {
  const names = (lookup.skins.get(base) ?? []).map(nameOf);
  return [
    // Some of the game's skins share a name (six pairs of sunglasses), so those are numbered.
    ...(lookup.skins.get(base) ?? []).map((short, i) => {
      const same = names.filter((n) => n === names[i]).length > 1;
      return { picture: short, name: same ? `${names[i]} ${names.slice(0, i + 1).filter((n) => n === names[i]).length}` : names[i], href: link("items", short) };
    }),
    ...steam.filter((s) => s.item === base && images.local?.[`skin-${s.id}`]).map((s) => ({ picture: `skin-${s.id}`, name: s.name })),
  ];
}
/** How many of Steam's skins each item has: { item: count }. */
export const skinCounts = () => atlas("skins/index", {});
/** One item's skins from Steam, as [{ id, item, name }]. */
export async function steamSkins(base, counts) {
  if (!(counts ?? await skinCounts())[base]) return [];
  const [list] = await Promise.all([atlas(`skins/${base}`, []), core]); // core brings the picture index
  for (const { id, p } of list) if (p && images.local) images.local[`skin-${id}`] = p;
  return list.map((s) => ({ ...s, item: base }));
}

/** A large preview, and a button for each look that changes it. `list` needs at least one entry. */
export function gallery(base, list) {
  const all = [{ picture: base, name: `${nameOf(base)} (no skin)` }, ...list];
  return `<div class="gallery"><figure class="preview">${preview(all[0])}</figure>
    <div class="swatches" role="group" aria-label="Skins">${all.map((s, i) => `<button type="button" class="swatch" data-picture="${esc(s.picture)}" data-name="${esc(s.name)}" data-href="${esc(s.href ?? "")}" aria-pressed="${i === 0}" title="${esc(s.name)}" aria-label="${esc(s.name)}">${icon(s.picture, "", s.name)}</button>`).join("")}</div></div>`;
}
function preview({ picture, name, href }) {
  const url = imageUrl(picture, images);
  return `${url ? `<img src="${esc(url)}" alt="${esc(name)}">` : '<p class="note">No picture.</p>'}<figcaption><b>${esc(name)}</b>${href ? ` <a href="${esc(href)}">Item details</a>` : ""}</figcaption>`;
}
document.addEventListener("click", (event) => {
  const swatch = event.target.closest(".swatch");
  if (!swatch) return;
  const box = swatch.closest(".gallery");
  box.querySelectorAll(".swatch").forEach((other) => other.setAttribute("aria-pressed", String(other === swatch)));
  box.querySelector(".preview").innerHTML = preview(swatch.dataset);
});

export async function renderSkins() {
  const [, counts] = await Promise.all([core, skinCounts()]);
  if (state.tab !== "skins") return;
  const total = (base) => (lookup.skins.get(base)?.length ?? 0) + (counts[base] ?? 0);
  const bases = [...new Set([...lookup.skins.keys(), ...Object.keys(counts)])]
    .filter((base) => lookup.items.has(base) && total(base))
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const head = '<div class="page-head"><h1>Skins</h1><p>Choose an item, then a skin, to see what it looks like.</p></div>';
  if (!bases.length) { show(`<div class="page">${head}${panel("Nothing to show", '<p class="note">No skins have been read yet.</p>')}</div>`); return; }
  if (bases.includes(state.key)) {
    const steam = await steamSkins(state.key, counts);
    if (state.tab !== "skins") return;
    show(`<div class="page"><p><a href="#skins">← All items with skins</a></p>${head}${panel(nameOf(state.key), gallery(state.key, skinsOf(state.key, steam)))}</div>`);
    return;
  }
  // Two items can share a name; their tiles add the short name to tell them apart.
  const shared = new Set(bases.map(nameOf).filter((name, i, names) => names.indexOf(name) !== i));
  const kinds = [...new Set(bases.map((b) => lookup.items.get(b).Category))].map((c) => [c, categoryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  show(`<div class="page">${head}
    <div class="fields"><label class="field"><span>Find an item</span><input id="skin-find" type="search" autocomplete="off"></label>
      <label class="field"><span>Category</span><select id="skin-kind"><option value="">All categories</option>${kinds.map(([id, name]) => `<option value="${id}">${esc(name)}</option>`).join("")}</select></label></div>
    <p class="note" id="skin-count" role="status"></p>
    <div class="skin-tiles">${bases.map((b) => `<a class="skin-tile" data-kind="${lookup.items.get(b).Category}" href="${link("skins", b)}">${icon(b, "", nameOf(b))}<span>${esc(nameOf(b))}</span><small>${shared.has(nameOf(b)) ? `${esc(b)} · ` : ""}${num(total(b))} ${total(b) === 1 ? "skin" : "skins"}</small></a>`).join("")}</div></div>`);
  const filter = () => {
    const words = $("#skin-find").value.toLowerCase().trim(), kind = $("#skin-kind").value;
    let shown = 0;
    for (const tile of document.querySelectorAll(".skin-tile")) {
      tile.hidden = !(tile.textContent.toLowerCase().includes(words) && (!kind || tile.dataset.kind === kind));
      if (!tile.hidden) shown++;
    }
    $("#skin-count").textContent = shown ? `${num(shown)} items` : "No item matches that.";
  };
  $("#skin-find").addEventListener("input", filter);
  $("#skin-kind").addEventListener("change", filter);
  filter();
  // A few items have no picture of their own; their tile shows their first skin instead.
  const tiles = [...document.querySelectorAll(".skin-tile")];
  await Promise.all(bases.map(async (base, i) => {
    if (imageUrl(base, images)) return;
    const look = skinsOf(base, await steamSkins(base, counts)).find((s) => imageUrl(s.picture, images));
    if (look) tiles[i].querySelector(".icon").outerHTML = icon(look.picture, "", nameOf(base));
  }));
}
