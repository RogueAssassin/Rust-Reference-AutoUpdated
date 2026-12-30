import { compatibleAmmo, weaponStats } from "./shared.mjs";
import { $, atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, kv, panel, text } from "./markup.js";
import { show } from "./app.js";

// ---------- weapons ----------

const DEFAULT_AMMO = ["ammo.rifle", "ammo.pistol", "ammo.shotgun", "arrow.wooden", "ammo.handmade.shell", "ammo.nailgun.nails"];
export const nameOf = (short) => lookup.items.get(short)?.DisplayName ?? short;
const itemCell = (short, sub = "") => `<a href="${link("items", short)}">${icon(short)}<span>${esc(nameOf(short))}${sub ? `<small>${esc(sub)}</small>` : ""}</span></a>`;
export const table = (head, rows, extra = "") => `<div class="yields ${extra}"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map(([first, ...cells]) => `<tr><th scope="row">${first}</th>${cells.map((c) => (c?.best ? `<td class="best">${c.text}</td>` : `<td>${c ?? "—"}</td>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
const decimal = (n, places = 1) => num(Math.round(n * 10 ** places) / 10 ** places);

/** Weapons players can hold, with their usual ammo. */
export function weaponList() {
  const { weapons = {}, ammo = {} } = lookup.arsenal;
  return Object.entries(weapons).flatMap(([name, weapon]) => {
    const item = lookup.items.get(name);
    if (!item || item.Hidden || item.RedirectOf) return [];
    if (weapon.Melee) return item.Category === 0 ? [{ name, weapon, stats: weaponStats(weapon) }] : [];
    const takes = compatibleAmmo(weapon, ammo);
    const usual = DEFAULT_AMMO.find((a) => takes.includes(a)) ?? takes[0];
    const stats = usual && weaponStats(weapon, ammo[usual]);
    return stats?.damage > 0 ? [{ name, weapon, takes, usual, stats }] : [];
  }).sort((a, b) => b.stats.dps - a.stats.dps);
}

// Row label, value, how to write it, and which direction is better.
const COMPARED = [
  ["Damage per shot", (s) => s.damage, (n) => decimal(n), 1],
  ["Fire rate (per minute)", (s) => s.rpm, (n) => decimal(n, 0), 1],
  ["Damage per second", (s) => s.dps, (n) => decimal(n, 0), 1],
  ["Magazine", (s) => s.magazine, num, 1],
  ["Reload (seconds)", (s) => s.reload, (n) => decimal(n), -1],
  ["Reload per round (seconds)", (s) => s.perRound, (n) => decimal(n, 2), -1],
  ["Projectile speed (m/s)", (s) => s.velocity, (n) => decimal(n, 0), 1],
  ["Reach (metres)", (s) => s.reach, (n) => decimal(n), 1],
  ["Spread aiming (degrees)", (s) => s.spread, (n) => decimal(n, 2), -1],
  ["Spread from the hip (degrees)", (s) => s.hipSpread, (n) => decimal(n, 2), -1],
  ["Recoil", (s) => s.recoil, (n) => `${decimal(n, 0)}%`, -1],
];

function comparison(chosen, fitted = false) {
  // Recoil is measured against the gun's own, so it only says something with attachments on.
  const rows = COMPARED.filter(([label]) => fitted || label !== "Recoil").flatMap(([label, value, write, direction]) => {
    const values = chosen.map((w) => value(w.stats));
    const known = values.filter((v) => v != null);
    if (!known.length) return [];
    const best = direction > 0 ? Math.max(...known) : Math.min(...known);
    return [[esc(label), ...values.map((v) => (v == null ? null : v === best && known.length > 1 ? { best: true, text: write(v) } : write(v)))]];
  });
  return table(["", ...chosen.map((w) => itemCell(w.name, w.usual ? nameOf(w.usual) : "Melee"))], rows, "compare");
}

/** What an attachment changes, in words. */
function modEffects(mod) {
  const percentage = (scale) => `${scale > 1 ? "+" : ""}${decimal((scale - 1) * 100, 0)}%`;
  const labels = { Damage: "damage", Delay: "time between shots", Velocity: "projectile speed", Magazine: "magazine", Recoil: "recoil", AimCone: "spread aiming", HipAimCone: "spread from the hip" };
  return Object.entries(mod).flatMap(([name, { Scale, Offset }]) => [
    Scale !== 1 && `${percentage(Scale)} ${labels[name]}`,
    Offset !== 0 && `${Offset > 0 ? "+" : ""}${decimal(Offset, 2)} ${labels[name]}`,
  ]).filter(Boolean).join(", ");
}
const attachments = () => Object.entries(lookup.arsenal.mods ?? {}).filter(([name, mod]) => lookup.items.has(name) && !lookup.items.get(name).Hidden && modEffects(mod))
  .sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0])));

export async function renderWeapons() {
  const [, arsenal] = await Promise.all([core, atlas("arsenal", {})]);
  if (state.tab !== "weapons") return;
  lookup.arsenal = arsenal;
  const all = weaponList(), ranged = all.filter((w) => !w.weapon.Melee), melee = all.filter((w) => w.weapon.Melee);
  const head = '<div class="page-head"><h1>Weapons</h1><p>Damage, fire rate and reload for every weapon, side by side.</p></div>';
  if (!all.length) { show(`<div class="page">${head}<p class="note">Weapon data is not available yet. It arrives with the next game update check.</p></div>`); return; }
  const picked = (state.key ?? "rifle.ak,rifle.lr300,smg.mp5").split(",");
  const chosen = [0, 1, 2].map((i) => all.find((w) => w.name === picked[i]));
  const byName = [...all].sort((a, b) => nameOf(a.name).localeCompare(nameOf(b.name)));
  const pickers = chosen.map((w, i) => `<select data-compare aria-label="Weapon ${i + 1} to compare"><option value="">${i ? "Add a weapon…" : "Choose a weapon…"}</option>${byName.map((o) => `<option value="${esc(o.name)}"${o === w ? " selected" : ""}>${esc(nameOf(o.name))}</option>`).join("")}</select>`).join("");
  const shown = chosen.filter(Boolean);
  const rows = (list, cells) => list.map((w) => [itemCell(w.name, w.usual ? nameOf(w.usual) : ""), ...cells(w.stats)]);
  show(`<div class="page">${head}
    <p class="note">Close range against an unprotected body, with the usual ammo and no attachments unless you fit some. Armour, distance and headshots change the result.</p>
    ${panel("Compare", `<div class="filters pickers">${pickers}</div>${attachments().length ? `<fieldset class="attachments"><legend>Fit to the guns compared</legend>${attachments().map(([name]) => `<label><input type="checkbox" data-mod value="${esc(name)}">${esc(nameOf(name))}</label>`).join("")}</fieldset>` : ""}<div id="compared">${shown.length ? comparison(shown) : ""}</div>`)}
    ${attachments().length ? panel("Attachments", table(["Attachment", "What it changes"], attachments().map(([name, mod]) => [itemCell(name), esc(modEffects(mod))]), "stats")) : ""}
    ${panel("Guns and bows", table(["Weapon", "Damage", "Per minute", "Per second", "Magazine", "Reload"], rows(ranged, (s) => [decimal(s.damage), decimal(s.rpm, 0), decimal(s.dps, 0), num(s.magazine), s.perRound ? `${decimal(s.perRound, 2)}s a round` : `${decimal(s.reload)}s`]), "stats"))}
    ${panel("Melee", table(["Weapon", "Damage", "Seconds per swing", "Per second", "Reach"], rows(melee, (s) => [decimal(s.damage), decimal(s.delay), decimal(s.dps, 0), `${decimal(s.reach)}m`]), "stats"))}</div>`);
  const boxes = [...document.querySelectorAll("[data-mod]")];
  for (const box of boxes) box.addEventListener("change", () => {
    const fitted = boxes.filter((b) => b.checked).map((b) => lookup.arsenal.mods[b.value]);
    $("#compared").innerHTML = shown.length ? comparison(shown.map((w) => (w.weapon.Melee ? w : { ...w, stats: weaponStats(w.weapon, lookup.arsenal.ammo[w.usual], fitted) })), fitted.length > 0) : "";
  });
  document.querySelectorAll("[data-compare]").forEach((select) => select.addEventListener("change", () => {
    location.hash = link("weapons", [...document.querySelectorAll("[data-compare]")].map((s) => s.value).join(",")).replaceAll("%2C", ",");
  }));
}

/** The weapon or ammo figures on an item's page. */
export function combatPanel(short) {
  const { weapons = {}, ammo = {} } = lookup.arsenal;
  const weapon = weapons[short], round = ammo[short], mod = lookup.arsenal.mods?.[short];
  if (mod && modEffects(mod)) return panel("Attachment", `<p class="note">${esc(modEffects(mod))}. <a href="#weapons">Try it on a weapon</a></p>`);
  if (weapon) {
    const uses = weapon.Melee ? [[null, weaponStats(weapon)]] : compatibleAmmo(weapon, ammo).map((name) => [name, weaponStats(weapon, ammo[name])]).filter(([, s]) => s.damage > 0);
    if (!uses.length) return "";
    const rows = uses.map(([name, s]) => [name ? itemCell(name) : "Melee hit", decimal(s.damage), decimal(s.dps, 0), weapon.Melee ? `${decimal(s.delay)}s` : decimal(s.rpm, 0), weapon.Melee ? `${decimal(s.reach)}m` : num(s.magazine)]);
    return panel("Weapon stats", `<p class="note">Close range against an unprotected body. <a href="#weapons/${encodeURIComponent(short)}">Compare with other weapons</a></p>` + table([weapon.Melee ? "Attack" : "Ammo", "Damage", "Per second", weapon.Melee ? "Swing" : "Per minute", weapon.Melee ? "Reach" : "Magazine"], rows, "stats"));
  }
  if (!round) return "";
  const users = Object.entries(weapons).filter(([name, w]) => w.Magazine && round.Type & w.AmmoTypes && lookup.items.get(name) && !lookup.items.get(name).Hidden && !lookup.items.get(name).RedirectOf)
    .map(([name, w]) => [itemCell(name), decimal(weaponStats(w, round).damage)]);
  const base = Object.values(round.Damage).reduce((sum, n) => sum + n, 0);
  if (!(base > 0)) return "";
  return panel("Ammo stats", kv([["Damage", text(round.Count > 1 ? `${round.Count} × ${decimal(base)}` : decimal(base))], ["Projectile speed", text(`${decimal(round.Velocity, 0)} m/s`)]])
    + (users.length ? table(["Fired from", "Damage per shot"], users, "stats") : ""));
}
