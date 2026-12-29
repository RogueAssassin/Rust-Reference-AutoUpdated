import { GENES, PLAN_LIMIT, geneScore, isPlant, planBreeding } from "./shared.mjs";
import { readGenes } from "./genescan.mjs";
import { $, esc } from "./data.js";
import { state } from "./state.js";
import { panel, percent } from "./markup.js";
import { show } from "./app.js";

// ---------- plant genetics ----------

const GOALS = [["3 Growth, 3 Yield", { G: 3, Y: 3 }], ["4 Yield, 2 Growth", { Y: 4, G: 2 }], ["4 Growth, 2 Yield", { G: 4, Y: 2 }], ["6 Yield", { Y: 6 }], ["6 Growth", { G: 6 }], ["3 Yield, 2 Growth, 1 Hardiness", { Y: 3, G: 2, H: 1 }], ["2 Yield, 2 Growth, 2 Hardiness", { Y: 2, G: 2, H: 2 }]];
const STORE = "plants";
const MAX_SHOT = 25 * 1024 * 1024;
const stored = () => { try { return JSON.parse(localStorage.getItem(STORE)).filter(isPlant); } catch { return []; } };
const save = (plants) => { try { localStorage.setItem(STORE, JSON.stringify(plants)); } catch { /* private window: the list lasts until the page closes */ } };

const genesHtml = (plant) => `<span class="genes" role="img" aria-label="${[...plant].join(" ")}">${[...plant].map((g) => `<i class="${g === "W" || g === "X" ? "bad" : "good"}" aria-hidden="true">${g}</i>`).join("")}</span>`;
// Sides first, then corners, so small layouts stay symmetrical.
const SPOTS = [1, 7, 3, 5, 0, 8, 2, 6];

export async function renderGenetics() {
  let plants = stored(), goal = 0;
  show(`<div class="page"><div class="page-head"><h1>Plant genetics</h1><p>Enter the genes of the plants you have and get the planter layout that breeds a better one. Your list is kept in this browser.</p></div>
    ${panel("Your plants", `<form id="plant-form" class="fields"><label class="field"><span>Six genes (${GENES.join(" ")}), several separated by spaces</span><input id="plant-new" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="GGYHWX"></label>
      <label class="field"><span>Goal</span><select id="plant-goal">${GOALS.map(([label], i) => `<option value="${i}">${esc(label)}</option>`).join("")}</select></label>
      <div class="actions"><button class="action primary">Add</button><button type="button" class="action" data-empty>Clear all</button></div></form>
      <p id="plant-error" class="note" role="alert"></p><div id="plant-list" class="actions"></div>`)}
    <div id="plant-plan" aria-live="polite"></div>
    ${panel("From a screenshot", `<p class="note">Choose or paste (Ctrl+V) a screenshot that shows a plant's genes. It is read here in your browser and is not sent anywhere. Check the letters before adding them.</p>
      <div class="fields"><label class="field"><span>Screenshot</span><input id="plant-shot" type="file" accept="image/png,image/jpeg,image/webp"></label></div>
      <p id="plant-scan" class="note" role="status"></p>`)}
    </div>`);

  const plan = () => {
    const wanted = GOALS[goal][1], out = $("#plant-plan");
    const done = plants.find((p) => geneScore(p, wanted) === 6);
    const note = (text) => panel("Planter layout", `<p class="note">${text}</p>`);
    if (done) { out.innerHTML = panel("You have it", `<p>${genesHtml(done)}</p><p class="note">This plant already meets the goal. Take clones of it.</p>`); return; }
    if (new Set(plants).size < 2) { out.innerHTML = note("Add at least two different plants."); return; }
    const best = planBreeding(plants, wanted);
    if (!best) { out.innerHTML = note("No single crossbreed of these plants improves on your best one. Add more plants, especially ones with good genes where yours are weak."); return; }
    const cells = new Array(9).fill(null);
    cells[4] = best.centre;
    best.around.forEach((plant, i) => { cells[SPOTS[i]] = plant; });
    out.innerHTML = panel("Planter layout", `<div class="planter">${cells.map((plant, i) => `<div class="${i === 4 ? "centre" : ""}">${plant ? `${genesHtml(plant)}<small>${i === 4 ? "take clones from this one" : "neighbour"}</small>` : "<small>leave empty</small>"}</div>`).join("")}</div>
      <p class="note">Use a large planter and plant all of them at the same time. ${best.chance ? `${percent(best.chance)} chance of reaching the goal.` : "A step towards the goal: add the result to your plants and plan again."}</p>
      <h3>What the middle plant becomes</h3><ul class="outcomes">${best.outcomes.slice(0, 8).map(([genes, chance]) => `<li>${genesHtml(genes)}<b>${percent(chance)}</b><button type="button" class="action" data-got="${genes}">I got this</button></li>`).join("")}</ul>`);
  };
  const list = () => {
    save(plants);
    $("#plant-list").innerHTML = plants.map((p, i) => `<button type="button" class="action" data-drop="${i}" aria-label="Remove ${[...p].join(" ")}">${genesHtml(p)} ×</button>`).join("");
    if (new Set(plants).size > PLAN_LIMIT) $("#plant-error").textContent = `The ${PLAN_LIMIT} closest to your goal are used.`;
    plan();
  };
  const add = (genes) => { if (!plants.includes(genes)) plants.push(genes); };

  const page = $("#app .page");
  page.addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = $("#plant-new").value.toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const wrong = typed.filter((g) => !isPlant(g));
    $("#plant-error").textContent = wrong.length ? `Not six genes: ${wrong.join(", ")}` : "";
    typed.filter(isPlant).forEach(add);
    $("#plant-new").value = wrong.join(" ");
    list();
  });
  page.addEventListener("change", (event) => { if (event.target.id === "plant-goal") { goal = Number(event.target.value); plan(); } });
  page.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.dataset.drop) plants.splice(Number(button.dataset.drop), 1);
    else if (button?.dataset.got) add(button.dataset.got);
    else if (button?.hasAttribute("data-empty")) plants = [];
    else return;
    $("#plant-error").textContent = "";
    const at = button.dataset.drop;
    list();
    // The chip pressed is gone, so the keyboard moves to the next one.
    if (at !== undefined) (page.querySelectorAll("[data-drop]")[Math.min(at, plants.length - 1)] ?? $("#plant-new")).focus();
  });
  // Only fills in the box above: the person checks the letters and presses Add.
  const scan = async (file) => {
    const status = $("#plant-scan");
    if (!file?.type.startsWith("image/")) return;
    if (file.size > MAX_SHOT) { status.textContent = "That file is too large for a screenshot."; return; }
    status.textContent = "Reading…";
    try {
      const picture = await createImageBitmap(file);
      const scale = Math.min(1, 2560 / picture.width, 2560 / picture.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(picture.width * scale);
      canvas.height = Math.round(picture.height * scale);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      picture.close();
      const found = [...new Set(readGenes(context.getImageData(0, 0, canvas.width, canvas.height)))];
      if (!status.isConnected) return;
      $("#plant-new").value = found.join(" ");
      status.textContent = !found.length ? "No row of six genes found. Crop the screenshot closer to them, or type them in."
        : `Read ${found.join(", ")}. Check it against your screenshot, then press Add.${found.some((f) => f.includes("?")) ? " Replace each ? with the right letter." : ""}`;
    } catch {
      status.textContent = "That image could not be read.";
    }
  };
  $("#plant-shot").addEventListener("change", (event) => { scan(event.target.files[0]); event.target.value = ""; });
  // Listens only while this page is shown.
  const paste = (event) => {
    if (!page.isConnected) { document.removeEventListener("paste", paste); return; }
    const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (file) { event.preventDefault(); scan(file); }
  };
  document.addEventListener("paste", paste);
  list();
}
