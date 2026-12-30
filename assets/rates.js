import { esc, num } from "./data.js";

// ---------- server rates ----------

// The site shows the game's own figures until a reader picks a server's multipliers.
const KEY = "rates";
const BASE = { gather: 1, loot: 1, stack: 1 };
const PRESETS = [["base", "Base game (1x)", BASE], ["rogue", "RogueRust (10x, 1000x stacks)", { gather: 10, loot: 10, stack: 1000 }]];
const FIELDS = [["gather", "Gathering"], ["loot", "Loot"], ["stack", "Stack size"]];

// Only positive numbers are taken from storage: they go straight into the page.
const read = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { custom: stored.custom === true, ...Object.fromEntries(Object.keys(BASE).flatMap((key) => (stored[key] > 0 ? [[key, Number(stored[key])]] : []))) };
  } catch { return {}; }
};
let chosen = read();

export const rates = () => ({ ...BASE, ...chosen });
/** An amount as a server with this multiplier hands it out. Stack sizes leave single items alone. */
export const scaled = (amount, kind) => (kind === "stack" && amount <= 1 ? amount : amount * rates()[kind]);

export function ratesBar() {
  const now = rates();
  const same = PRESETS.find(([, , preset]) => FIELDS.every(([key]) => preset[key] === now[key]));
  const value = chosen.custom ? "custom" : same?.[0] ?? "custom";
  return `<div class="rates"><label class="field"><span>Server rates</span><select data-rates="preset">${[...PRESETS, ["custom", "Custom"]].map(([id, label]) => `<option value="${id}"${id === value ? " selected" : ""}>${esc(label)}</option>`).join("")}</select></label>
    ${value === "custom" ? FIELDS.map(([key, label]) => `<label class="field"><span>${label} ×</span><input type="number" min="0.1" max="100000" step="any" value="${now[key]}" data-rates="${key}"></label>`).join("") : ""}
    ${FIELDS.some(([key]) => now[key] !== 1) ? `<p class="note">Showing ${num(now.gather)}x gathering, ${num(now.loot)}x loot and ${num(now.stack)}x stacks. Server plugins can differ by item.</p>` : ""}</div>`;
}

document.addEventListener("change", (event) => {
  const field = event.target.dataset?.rates;
  if (!field) return;
  if (field === "preset") chosen = event.target.value === "custom" ? { ...rates(), custom: true } : { ...PRESETS.find(([id]) => id === event.target.value)[2] };
  else chosen = { ...rates(), custom: true, [field]: Math.min(100000, Math.max(0.1, Number(event.target.value) || 1)) };
  try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch { /* private browsing: the choice lasts until the page is closed */ }
  window.dispatchEvent(new HashChangeEvent("hashchange"));
});
