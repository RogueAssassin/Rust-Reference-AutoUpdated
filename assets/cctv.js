import { cameraGroups } from "./shared.mjs";
import { atlas, esc, load } from "./data.js";
import { state } from "./state.js";
import { copyButton, panel } from "./markup.js";
import { show } from "./app.js";

// ---------- camera codes ----------

export async function renderCctv() {
  const [cameras, monuments] = await Promise.all([atlas("cameras", []), load("monuments").catch(() => [])]);
  if (state.tab !== "cctv") return;
  const head = '<div class="page-head"><h1>CCTV codes</h1><p>Type a code into a computer station to watch that camera. Choose a code to copy it.</p></div>';
  if (!cameras.length) { show(`<div class="page">${head}${panel("Not read yet", '<p class="note">Camera codes fill in after the next data update.</p>')}</div>`); return; }
  show(`<div class="page">${head}${cameraGroups(cameras, monuments).map(({ place, codes }) => {
    const numbered = codes.some((code) => code.endsWith("#ID"));
    return panel(place, `${numbered ? '<p class="note">The game adds a number to these that differs on every server, so only the start of the code is shown.</p>' : ""}
      <div class="actions">${codes.map((code) => {
        const value = code.replace("#ID", "");
        return copyButton(numbered && code.endsWith("#ID") ? `${value}…` : value, value, false, `Copy ${value}`);
      }).join("")}</div>`);
  }).join("")}</div>`);
}
