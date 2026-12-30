import { powerPlan } from "./shared.mjs";
import { $, atlas, core, esc, lookup, num } from "./data.js";
import { state } from "./state.js";
import { copyButton, icon, panel } from "./markup.js";
import { nameOf } from "./weapons.js";
import { rememberHash, show } from "./app.js";

// ---------- electricity ----------

const MAX = 500;
const EXAMPLE = [["autoturret", 2], ["samsite", 1], ["ceilinglight", 4]];
const usable = (name) => lookup.items.has(name) && !lookup.items.get(name).Hidden && !lookup.items.get(name).RedirectOf;
const byName = (a, b) => nameOf(a).localeCompare(nameOf(b));
const minutes = (m) => (m >= 60 ? `${num(Math.floor(m / 60))}h ${Math.round(m % 60)}m` : `${num(Math.round(m * 10) / 10)}m`);

export async function renderElectricity() {
  const [data] = await Promise.all([atlas("power", null), core]);
  if (state.tab !== "electricity") return;
  const head = '<div class="page-head"><h1>Electricity</h1><p>Add what you want to power and see the load, the generators it needs and how long each battery lasts.</p></div>';
  if (!data) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Electricity figures fill in after the next data update.</p>')}</div>`); return; }
  const names = Object.keys(data.used).filter(usable).sort(byName);
  const build = new Map();
  for (const part of (new URLSearchParams(location.hash.split("?")[1] ?? "").get("q") ?? "").split(",")) {
    const [name, count] = part.split(":");
    if (names.includes(name)) build.set(name, clamp(count));
  }

  show(`<div class="page">${head}
    ${panel("Your circuit", `<div class="fields"><label class="field"><span>Add a device</span><select id="power-add"><option value="">Choose…</option>${names.map((n) => `<option value="${esc(n)}">${esc(nameOf(n))} (${data.used[n]} rW)</option>`).join("")}</select></label></div><div id="power-list" class="queue"></div>`)}
    <div id="power-out" class="page" aria-live="polite"></div></div>`);

  const output = () => {
    const rows = [...build];
    history.replaceState(null, "", rows.length ? `#electricity?${new URLSearchParams({ q: rows.map((r) => r.join(":")).join(",") })}` : "#electricity");
    rememberHash();
    if (!rows.length) { $("#power-out").innerHTML = panel("Totals", '<p class="note">Add a device to see what it needs.</p><button type="button" class="action" data-example>Try an example</button>'); return; }
    const plan = powerPlan(rows, data);
    const card = (name, value, note) => `<div class="queued">${icon(name)}<span><b>${esc(nameOf(name))}</b><small class="note">${esc(note)}</small></span><b>${esc(value)}</b></div>`;
    $("#power-out").innerHTML = panel(`Load: ${num(plan.load)} rW`, `<h3>Generators needed</h3><div class="queue">${plan.sources.filter((s) => usable(s.name)).map((s) => card(s.name, `× ${num(s.count)}`,
        `${s.output} rW each at most${s.fuelPerHour ? `, ${num(s.fuelPerHour)} low grade an hour in total` : ""}`)).join("")}</div>
      <h3>One full battery runs it for</h3><div class="queue">${plan.batteries.filter((b) => usable(b.name)).map((b) => card(b.name, b.enough ? minutes(b.minutes) : "Too much load", `${num(b.capacity)} rWm, ${b.output} rW out at most`)).join("")}</div>
      <div class="actions">${copyButton("Copy link to this circuit", location.href)}</div>
      <p class="note">Solar, wind and water give their maximum only in good conditions, so allow spares. Switches, splitters and other wiring can add a little load.</p>`);
  };
  const list = () => {
    $("#power-list").innerHTML = [...build].map(([name, count]) => `<div class="queued">${icon(name)}<span><b>${esc(nameOf(name))}</b><small class="note">${data.used[name]} rW each</small></span>
      <input type="number" min="1" max="${MAX}" inputmode="numeric" value="${count}" data-count="${esc(name)}" aria-label="How many ${esc(nameOf(name))}"><button type="button" class="action" data-drop="${esc(name)}" aria-label="Remove ${esc(nameOf(name))}">Remove</button></div>`).join("");
    output();
  };

  const page = $("#app .page");
  page.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.hasAttribute("data-example")) {
      for (const [name, count] of EXAMPLE) if (names.includes(name)) build.set(name, count);
      list();
      $("#power-add").focus(); // the button pressed is gone
    } else if (button?.dataset.drop) {
      const at = [...page.querySelectorAll("[data-drop]")].indexOf(button);
      build.delete(button.dataset.drop);
      list();
      const left = page.querySelectorAll("[data-drop]");
      (left[Math.min(at, left.length - 1)] ?? $("#power-add")).focus(); // the button pressed is gone
    }
  });
  page.addEventListener("change", (event) => {
    const { target } = event;
    if (target.id === "power-add" && target.value) { build.set(target.value, (build.get(target.value) ?? 0) + 1); target.value = ""; list(); }
    else if (target.dataset.count) { build.set(target.dataset.count, clamp(target.value)); list(); }
  });
  list();
}

function clamp(value) { return Math.min(MAX, Math.max(1, Math.floor(Number(value)) || 1)); }
