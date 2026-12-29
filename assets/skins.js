import { imageUrl } from "./shared.mjs";
import { $, atlas, core, esc, images, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, panel } from "./markup.js";
import { nameOf } from "./weapons.js";
import { rememberHash, show } from "./app.js";

// ---------- skins ----------

/**
 * Every skin of one item: the game's own variants (items of their own), and Steam's skins when the
 * server downloads those (see server/README.md).
 */
export function skinsOf(base, steam) {
  return [
    ...(lookup.skins.get(base) ?? []).map((short) => ({ picture: short, name: nameOf(short), href: link("items", short) })),
    ...steam.filter((s) => s.item === base && images.local?.[`skin-${s.id}`]).map((s) => ({ picture: `skin-${s.id}`, name: s.name })),
  ];
}
export const steamSkins = () => atlas("skins", []);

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
  const [, steam] = await Promise.all([core, steamSkins()]);
  if (state.tab !== "skins") return;
  const bases = [...new Set([...lookup.skins.keys(), ...steam.map((s) => s.item)])]
    .filter((base) => lookup.items.has(base) && !lookup.items.get(base).Hidden && skinsOf(base, steam).length)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const head = '<div class="page-head"><h1>Skins</h1><p>Choose an item, then a skin, to see what it looks like.</p></div>';
  if (!bases.length) { show(`<div class="page">${head}${panel("Nothing to show", '<p class="note">No skins have been read yet.</p>')}</div>`); return; }
  let base = bases.includes(state.key) ? state.key : bases[0];
  show(`<div class="page">${head}
    <div class="fields"><label class="field"><span>Item</span><select id="skin-item">${bases.map((b) => `<option value="${esc(b)}"${b === base ? " selected" : ""}>${esc(nameOf(b))} (${num(skinsOf(b, steam).length)})</option>`).join("")}</select></label></div>
    <div id="skin-out"></div></div>`);
  const draw = () => { $("#skin-out").innerHTML = panel(nameOf(base), gallery(base, skinsOf(base, steam))); };
  // Drawn in place, so arrowing through the list keeps the keyboard where it is.
  $("#skin-item").addEventListener("change", (event) => {
    base = event.target.value;
    history.replaceState(null, "", link("skins", base));
    rememberHash();
    draw();
  });
  draw();
}
