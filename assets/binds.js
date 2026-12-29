import { craftBind, rawCost } from "./shared.mjs";
import { $, core, esc, lookup, num } from "./data.js";
import { listHash, state } from "./state.js";
import { copyButton, icon, itemChip, panel } from "./markup.js";
import { nameOf } from "./weapons.js";
import { rememberHash, show } from "./app.js";

// ---------- craft binds ----------

const KEYS = ["p", "l", "h", "k", "o", "f3", "f4", "f5", "f6", "f7", "f8", "mouse2", "mouse3", "mouse4", "keypad0", "keypad1", "keypad2", "keypad3", "keypad4", "keypad5", "keypad6", "keypad7", "keypad8", "keypad9", "keypadenter", "home", "end", "insert", "delete", "pageup", "pagedown"];
const KITS = [
  ["Rifle run", { "rifle.ak": 1, "ammo.rifle": 40, "syringe.medical": 4, bandage: 4 }],
  ["Metal armour", { "metal.facemask": 1, "metal.plate.torso": 1, "roadsign.kilt": 1, hoodie: 1, pants: 1 }],
  ["Med refill", { "syringe.medical": 6, bandage: 6, largemedkit: 2 }],
  ["Raid bag", { "explosive.timed": 2, "ammo.rocket.basic": 6, "rocket.launcher": 1, "explosive.satchel": 4 }],
  ["Fresh start", { hatchet: 1, pickaxe: 1, "bow.hunting": 1, "arrow.wooden": 10, sleepingbag: 1 }],
];
const MAX = 1000;

const craftable = (name) => lookup.blueprints.get(name)?.UserCraftable && lookup.items.has(name) && !lookup.items.get(name).Hidden;

export async function renderBinds() {
  await core;
  if (state.tab !== "binds") return;
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const queue = new Map();
  for (const part of (params.get("q") ?? "").split(",")) {
    const [name, count] = part.split(":");
    if (craftable(name)) queue.set(name, clamp(count));
  }
  let key = KEYS.includes(params.get("key")) ? params.get("key") : "p";
  const names = [...lookup.blueprints.keys()].filter(craftable).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));

  show(`<div class="page"><div class="page-head"><h1>Craft binds</h1><p>Queue a whole kit with one key. Pick the items and the key, then paste the line into the game's F1 console.</p></div>
    ${panel("Items", `<div class="actions">${KITS.map(([label], i) => `<button type="button" class="action" data-kit="${i}">${esc(label)}</button>`).join("")}</div>
      <div class="fields"><label class="field"><span>Add an item</span><select id="bind-add"><option value="">Choose…</option>${names.map((n) => `<option value="${esc(n)}">${esc(nameOf(n))}</option>`).join("")}</select></label>
      <label class="field"><span>Key</span><select id="bind-key">${KEYS.map((k) => `<option${k === key ? " selected" : ""}>${k}</option>`).join("")}</select></label></div>
      <div id="bind-queue" class="queue"></div>`)}
    <div id="bind-out" class="page" aria-live="polite"></div></div>`);

  const output = () => {
    const rows = [...queue];
    const line = craftBind(key, rows.map(([name, count]) => [lookup.items.get(name).Id, count]));
    const hash = `${listHash("binds", { q: "", filters: {}, sort: "auto" })}?${new URLSearchParams({ key, q: rows.map((r) => r.join(":")).join(",") })}`;
    history.replaceState(null, "", rows.length ? hash : "#binds");
    rememberHash();
    if (!rows.length) { $("#bind-out").innerHTML = panel("Your bind", '<p class="note">Choose a kit or add an item first.</p>'); return; }
    const cost = new Map();
    let bench = 0;
    for (const [name, count] of rows) {
      const bp = lookup.blueprints.get(name);
      bench = Math.max(bench, bp.WorkbenchLevelRequired);
      for (const [part, n] of rawCost({ ...bp, Ingredients: bp.Ingredients.map((g) => ({ ...g, Amount: g.Amount * count })) }, lookup.blueprints)) cost.set(part, (cost.get(part) ?? 0) + n);
    }
    $("#bind-out").innerHTML = panel("Your bind", `<pre class="json" tabindex="0">${esc(line)}</pre>
      <div class="actions">${copyButton("Copy bind", line, true)}${copyButton("Copy share link", location.href)}</div>
      <p class="note">Paste it into the F1 console and press Enter, then run <code>writecfg</code> to keep it after a restart. ${bench ? `Needs a level ${bench} workbench nearby.` : "No workbench needed."}</p>`)
      + panel("Raw materials for one press", `<div class="chips">${[...cost].sort((a, b) => b[1] - a[1]).map(([name, n]) => itemChip(name, Math.ceil(n - 1e-6))).join("")}</div>`);
  };
  const list = () => {
    $("#bind-queue").innerHTML = [...queue].map(([name, count]) => `<div class="queued">${icon(name)}<span><b>${esc(nameOf(name))}</b><small class="note">makes ${num(count * lookup.blueprints.get(name).CraftAmount)}</small></span>
      <input type="number" min="1" max="${MAX}" inputmode="numeric" value="${count}" data-crafts="${esc(name)}" aria-label="Crafts of ${esc(nameOf(name))}"><button type="button" class="action" data-drop="${esc(name)}" aria-label="Remove ${esc(nameOf(name))}">Remove</button></div>`).join("");
    output();
  };

  const page = $("#app .page");
  page.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.dataset.kit) {
      queue.clear();
      for (const [name, count] of Object.entries(KITS[button.dataset.kit][1])) if (craftable(name)) queue.set(name, count);
      list();
    } else if (button?.dataset.drop) {
      const at = [...page.querySelectorAll("[data-drop]")].indexOf(button);
      queue.delete(button.dataset.drop);
      list();
      const left = page.querySelectorAll("[data-drop]");
      (left[Math.min(at, left.length - 1)] ?? $("#bind-add")).focus(); // the button pressed is gone
    }
  });
  page.addEventListener("change", (event) => {
    const { target } = event;
    if (target.id === "bind-add" && target.value) { queue.set(target.value, queue.get(target.value) ?? 1); target.value = ""; list(); }
    else if (target.id === "bind-key") { key = target.value; output(); }
    else if (target.dataset.crafts) { queue.set(target.dataset.crafts, clamp(target.value)); list(); }
  });
  list();
}

function clamp(value) { return Math.min(MAX, Math.max(1, Math.floor(Number(value)) || 1)); }
