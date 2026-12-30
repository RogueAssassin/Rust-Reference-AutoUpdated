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
const MIN_ZOOM = 0.1, MAX_ZOOM = 2, STEP = 1.25;

/** Drag to move, and the wheel, a pinch, the buttons or + and - to zoom. The box keeps its own scrolling. */
function panAndZoom(box, start) {
  let zoom = start, drag = null, pinch = 0;
  const map = () => box.querySelector(".tree-map");
  // The point under (x, y), in the window's coordinates, stays where it is.
  const zoomTo = (next, x, y) => {
    next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const frame = box.getBoundingClientRect();
    x ??= frame.left + frame.width / 2;
    y ??= frame.top + frame.height / 2;
    const before = map().getBoundingClientRect(), across = (x - before.left) / zoom, down = (y - before.top) / zoom;
    zoom = next;
    map().style.zoom = zoom;
    const after = map().getBoundingClientRect();
    box.scrollLeft += after.left + across * zoom - x;
    box.scrollTop += after.top + down * zoom - y;
  };
  box.addEventListener("wheel", (event) => {
    event.preventDefault();
    zoomTo(zoom * Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0015)), event.clientX, event.clientY);
  }, { passive: false });
  // A finger already drags a scrolling box; the mouse needs help.
  box.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button === 0) drag = { x: event.clientX, y: event.clientY, moved: false };
  });
  box.addEventListener("pointermove", (event) => {
    if (!drag) return;
    if (!(event.buttons & 1)) { drag = null; box.classList.remove("dragging"); return; }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return; // still a click
    if (!drag.moved) { drag.moved = true; box.setPointerCapture(event.pointerId); box.classList.add("dragging"); }
    box.scrollLeft -= dx;
    box.scrollTop -= dy;
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  for (const type of ["pointerup", "pointercancel"]) box.addEventListener(type, () => { drag = null; box.classList.remove("dragging"); });
  box.addEventListener("dragstart", (event) => event.preventDefault()); // not the pictures
  const spread = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  box.addEventListener("touchstart", (event) => { pinch = event.touches.length === 2 ? spread(event.touches) : 0; }, { passive: true });
  box.addEventListener("touchmove", (event) => {
    if (event.touches.length !== 2 || !pinch) return;
    event.preventDefault();
    const [a, b] = event.touches, now = spread(event.touches);
    zoomTo(zoom * (now / pinch), (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    pinch = now;
  }, { passive: false });
  box.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || !["+", "=", "-"].includes(event.key)) return;
    event.preventDefault();
    zoomTo(event.key === "-" ? zoom / STEP : zoom * STEP);
  });
  return {
    zoom: () => zoom,
    apply: () => { map().style.zoom = zoom; },
    by: (factor) => zoomTo(zoom * factor),
    fit: () => {
      const { offsetWidth, offsetHeight } = map();
      zoomTo(Math.min(box.clientWidth / offsetWidth, box.clientHeight / offsetHeight));
      box.scrollTo(0, 0);
    },
  };
}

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
      <div class="fields"><label class="field"><span>Find an item</span><input id="tree-find" type="search" list="tree-names" autocomplete="off" placeholder="Start typing a name"><datalist id="tree-names">${all.map(([, name]) => `<option value="${esc(name)}"></option>`).join("")}</datalist></label></div>
      <div class="tree-view" id="tree-view"><div class="actions"><button type="button" class="action" data-zoom="out" aria-label="Zoom out">−</button><button type="button" class="action" data-zoom="in" aria-label="Zoom in">+</button><button type="button" class="action" data-zoom="fit">Fit whole tree</button>${document.fullscreenEnabled ? '<button type="button" class="action" data-full>Full screen</button>' : ""}</div>
      <p class="note">Drag to move around. Scroll or pinch to zoom.</p>
      <p class="note" id="tree-picked" role="status"></p>
      <div class="tree" id="tree" tabindex="0" role="region" aria-label="Tech tree"></div></div>`)}
    <div id="tree-out"></div></div>`);

  const view = panAndZoom($("#tree"), innerWidth < 700 ? 0.6 : 1); // a phone shows more of the tree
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
    view.apply();
    box.scrollTo(x * view.zoom() - box.clientWidth / 2, chosen == null ? 0 : y * view.zoom() - box.clientHeight / 2);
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
    if (button?.dataset.zoom) { if (button.dataset.zoom === "fit") view.fit(); else view.by(button.dataset.zoom === "in" ? STEP : 1 / STEP); }
    else if (button?.hasAttribute("data-full")) { if (document.fullscreenElement) document.exitFullscreen(); else $("#tree-view").requestFullscreen(); }
    else if (button?.hasAttribute("data-details")) $("#tree-out").scrollIntoView({ block: "start" });
    else if (button?.dataset.node) { choose(Number(button.dataset.node)); mark(); }
    else if (button?.dataset.level) { tree = trees.find((t) => t.Level === Number(button.dataset.level)); choose(null); draw(); }
  });
  const goTo = (item) => {
    tree = trees.find((t) => t.Nodes.some((n) => n.Item === item));
    choose(tree.Nodes.find((n) => n.Item === item).Id);
    draw();
  };
  // A whole name, typed or picked from the list, jumps at once; part of one does on Enter.
  page.addEventListener("input", (event) => {
    if (event.target.id !== "tree-find") return;
    const found = all.find(([, name]) => name.toLowerCase() === event.target.value.trim().toLowerCase());
    if (found) goTo(found[0]);
  });
  page.addEventListener("change", (event) => {
    const words = event.target.id === "tree-find" ? event.target.value.trim().toLowerCase() : "";
    if (!words || all.some(([, name]) => name.toLowerCase() === words)) return;
    const found = all.find(([, name]) => name.toLowerCase().startsWith(words)) ?? all.find(([, name]) => name.toLowerCase().includes(words));
    if (found) { event.target.value = found[1]; goTo(found[0]); }
    else $("#tree-picked").textContent = "No item in the tech tree matches that.";
  });
  draw();
}
