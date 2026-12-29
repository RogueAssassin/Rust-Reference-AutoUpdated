import { GENES, PLAN_LIMIT, geneScore, isPlant, planBreeding, planRoute } from "./shared.mjs";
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
/** The planter as nine squares, with the neighbours numbered in planting order. */
function layout(centre, around) {
  const cells = new Array(9).fill(null);
  cells[4] = [centre, "take clones from this one"];
  around.forEach((plant, i) => { cells[SPOTS[i]] = [plant, `neighbour ${i + 1}`]; });
  return `<div class="planter">${cells.map((cell, i) => `<div class="${i === 4 ? "centre" : ""}">${cell ? `${genesHtml(cell[0])}<small>${cell[1]}</small>` : "<small>leave empty</small>"}</div>`).join("")}</div>`;
}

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
      ${navigator.mediaDevices?.getDisplayMedia ? '<p class="note">Or share your Rust window once and look at your clones one by one: each one is added as it is read. Stop sharing when you are done.</p><div class="actions"><button type="button" class="action" id="plant-live" aria-pressed="false">Scan from the Rust window</button></div>' : ""}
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
    const reached = geneScore(best.genes, wanted) === 6, ordered = best.outcomes.length > 1;
    out.innerHTML = panel("Planter layout", `${layout(best.centre, best.around)}
      <p class="note">Use a large planter. ${ordered ? "Plant the neighbours in the numbered order: it settles the ties between their genes." : "The order of planting does not matter here."}</p>
      <h3>What the middle plant becomes</h3><ul class="outcomes"><li>${genesHtml(best.genes)}<button type="button" class="action" data-got="${best.genes}">I got this</button></li></ul>
      <p class="note">${reached ? "That meets your goal." : "A step towards the goal: add the result to your plants and plan again, or look for a full route."}</p>
      ${ordered ? `<h3>If the order is not kept</h3><p class="note">Should ties turn out random on your server, these are the odds.</p><ul class="outcomes">${best.outcomes.slice(0, 8).map(([genes, chance]) => `<li>${genesHtml(genes)}<b>${percent(chance)}</b><button type="button" class="action" data-got="${genes}">I got this</button></li>`).join("")}</ul>` : ""}
      ${reached ? "" : '<div class="actions"><button type="button" class="action" data-route>Find a full route</button></div><div id="plant-route" aria-live="polite"></div>'}`);
  };
  const route = () => {
    const found = planRoute(plants, GOALS[goal][1]), out = $("#plant-route");
    if (!found) { out.innerHTML = '<p class="note">No route found from these plants. Add more, especially ones with good genes where yours are weak.</p>'; return; }
    const reached = geneScore(found.genes, GOALS[goal][1]) === 6;
    out.innerHTML = `<p class="note">${reached ? `${found.steps.length} crosses reach your goal.` : `The best found in ${found.steps.length} crosses. It does not meet the goal, so more plants are needed.`} Do them in this order, and plant each one's neighbours as numbered.</p>
      ${found.steps.map((step, i) => `<h3>Cross ${i + 1}</h3>${layout(step.centre, step.around)}<ul class="outcomes"><li><span>gives</span>${genesHtml(step.genes)}<button type="button" class="action" data-got="${step.genes}">I got this</button></li></ul>`).join("")}`;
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
    else if (button?.hasAttribute("data-route")) {
      $("#plant-route").innerHTML = '<p class="note">Searching…</p>';
      setTimeout(route, 30); // after the message is on screen
      return;
    } else return;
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
  // A shared window is read about once a second. A row counts once two reads in a row agree on it.
  let stream = null;
  const stop = () => { stream?.getTracks().forEach((track) => track.stop()); stream = null; };
  const live = async (button) => {
    const status = $("#plant-scan");
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
    } catch {
      status.textContent = "Nothing was shared.";
      return;
    }
    const video = document.createElement("video"), canvas = document.createElement("canvas"), context = canvas.getContext("2d", { willReadFrequently: true });
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const mine = stream;
    let before = new Set(), count = 0;
    button.textContent = "Stop scanning";
    button.setAttribute("aria-pressed", "true");
    status.textContent = "Scanning. Look at a clone's genes in Rust.";
    const read = () => {
      // Sharing was stopped, or another page is shown.
      if (stream !== mine || !status.isConnected || mine.getVideoTracks()[0].readyState === "ended") {
        if (stream === mine) stop();
        if (status.isConnected) {
          button.textContent = "Scan from the Rust window";
          button.setAttribute("aria-pressed", "false");
          status.textContent = `Stopped. ${count} new ${count === 1 ? "plant" : "plants"} added.`;
        }
        return;
      }
      if (video.videoWidth) {
        const scale = Math.min(1, 2560 / video.videoWidth, 2560 / video.videoHeight);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const now = new Set(readGenes(context.getImageData(0, 0, canvas.width, canvas.height)).filter(isPlant));
        const fresh = [...now].filter((genes) => before.has(genes) && !plants.includes(genes));
        if (fresh.length) {
          fresh.forEach(add);
          count += fresh.length;
          status.textContent = `Added ${fresh.join(", ")}. ${count} so far.`;
          list();
        }
        before = now;
      }
      setTimeout(read, 600);
    };
    read();
  };
  $("#plant-live")?.addEventListener("click", ({ currentTarget }) => (stream ? stop() : live(currentTarget)));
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
