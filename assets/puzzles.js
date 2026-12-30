import { atlas, core, esc, link, num } from "./data.js";
import { state } from "./state.js";
import { duration, named, panel } from "./markup.js";
import { table } from "./weapons.js";
import { show } from "./app.js";

// ---------- monument puzzles ----------

const CARDS = [["green", "Green"], ["blue", "Blue"], ["red", "Red"]];

/** What one monument's puzzle is made of. */
export function puzzlePanel({ puzzle }) {
  if (!puzzle) return "";
  const parts = [
    ...CARDS.filter(([key]) => puzzle[key]).map(([key, name]) => `<li><b>${name} card readers</b>: ${num(puzzle[key])}</li>`),
    puzzle.fuses ? `<li><b>Fuse boxes</b>: ${num(puzzle.fuses)}</li>` : "",
    puzzle.switches ? `<li><b>Switches and buttons</b>: ${num(puzzle.switches)}</li>` : "",
    puzzle.reset ? `<li><b>Resets every</b> ${duration(puzzle.reset)} on default settings</li>` : "",
  ];
  return panel("Puzzle", `<ul class="boosts">${parts.join("")}</ul>`);
}

export async function renderPuzzles() {
  const [data] = await Promise.all([atlas("monuments", { groups: [] }), core]);
  if (state.tab !== "puzzles") return;
  const rows = data.groups.flatMap((g) => g.monuments).filter((m) => m.puzzle).map((m) => [
    `<a href="${link("monuments", m.id)}">${named(m.name)}</a> <small class="note">${esc(m.prefab)}</small>`,
    ...CARDS.map(([key]) => (m.puzzle[key] ? num(m.puzzle[key]) : "—")),
    m.puzzle.fuses ? num(m.puzzle.fuses) : "—",
    m.puzzle.reset ? duration(m.puzzle.reset) : "—",
  ]);
  show(`<div class="page"><div class="page-head"><h1>Puzzles</h1><p>The cards and fuses to bring to each monument.</p></div>
    ${rows.length ? panel("Monuments with a puzzle", table(["Monument", ...CARDS.map(([, name]) => `${name} readers`), "Fuse boxes", "Resets every"], rows, "stats")
      + '<p class="note">A fuse box needs an electric fuse, and a card reader needs a keycard of its colour. Cards wear with each swipe. The counts come from the game files and do not say which doors to open first.</p>')
    : panel("Nothing to show", '<p class="note">Puzzle details arrive with the next game update check.</p>')}</div>`);
}
