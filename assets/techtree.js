import { unlockPath } from "./shared.mjs";
import { $, atlas, core, esc, link, lookup, num } from "./data.js";
import { state } from "./state.js";
import { icon, itemChip, panel } from "./markup.js";
import { nameOf } from "./weapons.js";
import { rememberHash, show } from "./app.js";

// ---------- tech tree ----------

// What one unlock is paid with at each workbench level, as the game picks it.
const PAID_WITH = ["blueprintfragment", "blueprintpage", "blueprintbook"];
const SCALE = 0.8, SIZE = 48, PAD = 52; // the game's node positions, shrunk to the page

export async function renderTechTree() {
  const [data] = await Promise.all([atlas("techtree", null), core]);
  if (state.tab !== "techtree") return;
  const head = '<div class="page-head"><h1>Tech tree</h1><p>Choose an item to see what has to be unlocked on the way to it, and what that costs at the workbench.</p></div>';
  const trees = (data?.trees ?? []).map((tree) => ({ ...tree, Nodes: tree.Nodes.filter((n) => !n.Item || lookup.items.has(n.Item)) }));
  if (!trees.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">The tech tree fills in after the next data update.</p>')}</div>`); return; }

  const wanted = new URLSearchParams(location.hash.split("?")[1] ?? "").get("item") ?? ""; // never null: the start box has no item
  let tree = trees.find((t) => t.Nodes.some((n) => n.Item === wanted)) ?? trees[0];
  let chosen = tree.Nodes.find((n) => n.Item === wanted)?.Id ?? null;
  const all = trees.flatMap((t) => t.Nodes.filter((n) => n.Item).map((n) => [n.Item, nameOf(n.Item)])).sort((a, b) => a[1].localeCompare(b[1]));

  show(`<div class="page">${head}
    ${panel("Workbench", `<div class="actions">${trees.map((t) => `<button type="button" class="action" data-level="${t.Level}">Level ${t.Level + 1}</button>`).join("")}</div>
      <div class="fields"><label class="field"><span>Find an item</span><select id="tree-find"><option value="">Choose…</option>${all.map(([item, name]) => `<option value="${esc(item)}">${esc(name)}</option>`).join("")}</select></label></div>
      <p class="note" id="tree-picked" role="status"></p>
      <div class="tree" id="tree" tabindex="0" role="region" aria-label="Tech tree"></div>`)}
    <div id="tree-out"></div></div>`);

  const at = (node, left, top) => [(node.X - left) * SCALE + PAD, (node.Y - top) * SCALE + PAD];
  const draw = () => {
    const xs = tree.Nodes.map((n) => n.X), ys = tree.Nodes.map((n) => n.Y), left = Math.min(...xs), top = Math.min(...ys);
    const width = (Math.max(...xs) - left) * SCALE + PAD * 2, height = (Math.max(...ys) - top) * SCALE + PAD * 2;
    const byId = new Map(tree.Nodes.map((n) => [n.Id, n]));
    const lines = tree.Nodes.flatMap((from) => from.Outputs.filter((id) => byId.has(id)).map((id) => {
      const [x1, y1] = at(from, left, top), [x2, y2] = at(byId.get(id), left, top), middle = (y1 + y2) / 2;
      return `<path data-from="${from.Id}" data-to="${id}" d="M${x1} ${y1}V${middle}H${x2}V${y2}"/>`;
    })).join("");
    $("#tree").innerHTML = `<div class="tree-map" style="width:${width}px;height:${height}px"><svg width="${width}" height="${height}" aria-hidden="true">${lines}</svg>${tree.Nodes.map((node) => {
      const [x, y] = at(node, left, top), place = `style="left:${x - SIZE / 2}px;top:${y - SIZE / 2}px"`;
      return node.Item
        ? `<button type="button" class="node" data-node="${node.Id}" ${place} title="${esc(nameOf(node.Item))}" aria-label="${esc(nameOf(node.Item))}">${icon(node.Item, "", nameOf(node.Item))}</button><span class="node-name" aria-hidden="true" style="left:${x - 44}px;top:${y + SIZE / 2 + 2}px">${esc(nameOf(node.Item))}</span>`
        : `<span class="node start" ${place}>Start</span>`;
    }).join("")}</div>`;
    document.querySelectorAll("[data-level]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.level) === tree.Level)));
    mark();
    // Open on the chosen item, or at the top, centred on the first item.
    const start = tree.Nodes.find((n) => n.Group === "Entry") ?? tree.Nodes[0];
    const target = tree.Nodes.find((n) => n.Id === chosen) ?? byId.get(start.Outputs[0]) ?? start;
    const [x, y] = at(target, left, top), box = $("#tree");
    box.scrollTo(x - box.clientWidth / 2, chosen == null ? 0 : y - box.clientHeight / 2);
  };
  const mark = () => {
    const path = chosen == null ? [] : unlockPath(tree.Nodes, chosen), ids = new Set(path.map((n) => n.Id));
    const steps = new Set(path.slice(1).map((n, i) => `${path[i].Id}>${n.Id}`));
    document.querySelectorAll("#tree [data-node]").forEach((el) => {
      el.classList.toggle("on", ids.has(Number(el.dataset.node)));
      el.setAttribute("aria-pressed", String(Number(el.dataset.node) === chosen));
    });
    document.querySelectorAll("#tree path").forEach((el) => {
      const on = steps.has(`${el.dataset.from}>${el.dataset.to}`);
      el.classList.toggle("on", on);
      if (on) el.parentNode.append(el); // drawn last, so grey lines do not cover it
    });
    const paid = PAID_WITH[tree.Level], currency = lookup.items.get(paid)?.DisplayName ?? paid;
    const cost = path.filter((n) => n.Item && !n.Free), node = tree.Nodes.find((n) => n.Id === chosen);
    // Said above the tree: the details below it are usually off the screen.
    $("#tree-picked").innerHTML = node
      ? `<b>${esc(nameOf(node.Item))}</b>: ${num(cost.length)} × ${esc(currency)} <button type="button" class="action" data-details>Show unlock order</button>`
      : "Choose an item in the tree.";
    $("#tree-out").innerHTML = node
      ? panel(nameOf(node.Item), `<p><a href="${link("items", node.Item)}">Item details</a></p>
        <p class="note">${num(cost.length)} × ${esc(currency)} from nothing unlocked, on a server with default settings.${cost.length > 1 ? ` That is 1 for this item and ${num(cost.length - 1)} on the way.` : ""}</p>
        <div class="chips">${itemChip(paid, cost.length)}</div><h3>Unlock in this order</h3><div class="chips">${cost.map((n) => itemChip(n.Item)).join("")}</div>`)
      : panel("Whole tree", `<p class="note">Unlocking all of level ${tree.Level + 1} takes ${num(tree.Nodes.filter((n) => n.Item && !n.Free).length)} × ${esc(currency)}.</p>`);
  };
  const choose = (id) => {
    chosen = id;
    const item = tree.Nodes.find((n) => n.Id === id)?.Item;
    history.replaceState(null, "", item ? `#techtree?${new URLSearchParams({ item })}` : "#techtree");
    rememberHash();
  };

  const page = $("#app .page");
  page.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.hasAttribute("data-details")) $("#tree-out").scrollIntoView({ block: "start" });
    else if (button?.dataset.node) { choose(Number(button.dataset.node)); mark(); }
    else if (button?.dataset.level) { tree = trees.find((t) => t.Level === Number(button.dataset.level)); choose(null); draw(); }
  });
  page.addEventListener("change", (event) => {
    if (event.target.id !== "tree-find" || !event.target.value) return;
    tree = trees.find((t) => t.Nodes.some((n) => n.Item === event.target.value));
    choose(tree.Nodes.find((n) => n.Item === event.target.value).Id);
    event.target.value = "";
    draw();
  });
  draw();
}
