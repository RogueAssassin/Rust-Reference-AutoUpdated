import { esc, num } from "./data.js";

// ---------- server rates ----------

// The site shows the game's own figures until a reader picks a server's multipliers.
const KEY = "rates";
const BASE = { gather: 1, loot: 1, stack: 1, recycle: 1, craft: 1, upkeep: 1, moving: 1 };
const PRESETS = [["base", "Base game (1x)", BASE]];
const FIELDS = [["gather", "Gathering"], ["loot", "Loot"], ["stack", "Stack size"], ["recycle", "Recycle output"], ["craft", "Crafting speed"], ["upkeep", "Upkeep cost"]];
// Whether game shop prices move with sales (1) or stay at the listed price (0): many modded servers fix them.
// Some servers switch upkeep off; the others are never zero.
const LEAST = { upkeep: 0, moving: 0 };
const least = (key) => LEAST[key] ?? 0.1;

// Only numbers in range are taken from storage: they go straight into the page.
const read = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { custom: stored.custom === true, ...Object.fromEntries(Object.keys(BASE).flatMap((key) => (typeof stored[key] === "number" && stored[key] >= least(key) ? [[key, stored[key]]] : []))) };
  } catch { return {}; }
};
let chosen = read();

export const rates = () => ({ ...BASE, ...chosen });
/** An amount as a server with this multiplier hands it out. Stack sizes leave single items alone. */
export const scaled = (amount, kind) => (kind === "stack" && amount <= 1 ? amount : amount * rates()[kind]);

export function ratesBar() {
  const now = rates();
  const same = PRESETS.find(([, , preset]) => Object.keys(BASE).every((key) => preset[key] === now[key]));
  const value = chosen.custom ? "custom" : same?.[0] ?? "custom";
  const changed = FIELDS.filter(([key]) => now[key] !== 1).map(([key, label]) => `${label.toLowerCase()} ${num(now[key])}x`);
  if (!now.moving) changed.push("fixed shop prices");
  const shopPrices = `<label class="field"><span>Shop prices</span><select data-rates="moving">${[[1, "Move with sales"], [0, "Fixed at the listed price"]].map(([id, label]) => `<option value="${id}"${id === now.moving ? " selected" : ""}>${label}</option>`).join("")}</select></label>`;
  return `<div class="rates"><label class="field"><span>Server rates</span><select data-rates="preset">${[...PRESETS, ["custom", "Custom (modded server)"]].map(([id, label]) => `<option value="${id}"${id === value ? " selected" : ""}>${esc(label)}</option>`).join("")}</select></label>
    ${value === "custom" ? FIELDS.map(([key, label]) => `<label class="field"><span>${label} ×</span><input type="number" min="${least(key)}" max="100000" step="any" value="${now[key]}" data-rates="${key}"></label>`).join("") + shopPrices : ""}
    ${changed.length ? `<p class="note">Showing ${changed.join(", ")}. Server plugins can differ by item.</p>` : ""}</div>`;
}

document.addEventListener("change", (event) => {
  const field = event.target.dataset?.rates;
  if (!field) return;
  if (field === "preset") chosen = event.target.value === "custom" ? { ...rates(), custom: true } : { ...PRESETS.find(([id]) => id === event.target.value)[2] };
  else {
    const typed = event.target.value === "" ? 1 : Number(event.target.value);
    chosen = { ...rates(), custom: true, [field]: Math.min(100000, Math.max(least(field), Number.isFinite(typed) ? typed : 1)) };
  }
  try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch { /* private browsing: the choice lasts until the page is closed */ }
  window.dispatchEvent(new HashChangeEvent("hashchange"));
});
