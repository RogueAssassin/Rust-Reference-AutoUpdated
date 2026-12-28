// Tells a Discord channel what is new: live Rust builds, Oxide and Carbon releases, and new items.
// It remembers what it has announced, so each thing is posted once.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemSlug, nextWipe, wipeTime } from "../assets/shared.mjs";
import { post } from "./alert.mjs";

const NAMES = 10; // listed by name before "and N more"
const COUNTDOWN_DAYS = 10;
const DAY = 86_400_000;

/**
 * One line a day for the last ten days before a forced wipe, and one when it starts. Discord shows
 * <t:...> times in each reader's own time zone.
 */
export function wipeNews(now, seen) {
  const wipe = wipeTime(nextWipe(new Date(now))), left = Math.ceil((wipe - now) / DAY), lines = [];
  let { countdown, waiting } = seen ?? {};
  if (waiting && now >= waiting) {
    // A server that was off for days should not announce an old wipe.
    if (now - waiting < DAY / 2) lines.push("**It's wipe time!** Rust's monthly update is due now. Servers wipe as they update.");
    waiting = undefined;
  }
  if (left <= COUNTDOWN_DAYS && countdown !== `${wipe}:${left}`) {
    const at = wipe / 1000;
    lines.push(`**${left > 1 ? `${left} days until the Rust wipe` : "Less than a day until the Rust wipe"}**: <t:${at}:F>, <t:${at}:R>.`);
    countdown = `${wipe}:${left}`;
    waiting = wipe;
  }
  return { lines, countdown, waiting };
}

const readJson = (path, fallback) => {
  try { return JSON.parse(readFileSync(path, "utf8")) ?? fallback; } catch { return fallback; }
};
const listed = (items, name) => items.slice(0, NAMES).map(name).join(", ") + (items.length > NAMES ? ` and ${items.length - NAMES} more` : "");

/** `folder` is the published data folder, `memory` the file of what was announced. True when something was posted. */
export async function news({ webhook, site, folder, memory, send = fetch, now = Date.now() }) {
  if (!webhook) return false;
  const versions = readJson(join(folder, "versions.json"), {});
  const items = readJson(join(folder, "current/items.json"), []);
  const ahead = readJson(join(folder, "atlas/branches.json"), {});
  const rust = versions.rust?.[0]?.build, oxide = versions.oxide?.[0], carbon = versions.carbon?.[0];
  if (!rust || !items.length) return false;
  const base = `${(site || "").replace(/\/+$/, "")}/`;
  const link = (url) => `<${url}>`; // without the angle brackets Discord adds a preview for every one
  const seen = readJson(memory, null);
  const live = new Set(items.map((item) => item.ShortName));
  const coming = new Map((ahead.branches ?? []).flatMap((b) => b.changes.items.added)
    .filter((item) => !live.has(item.key)).map((item) => [item.key, item.name || item.key]));

  const wipe = wipeNews(now, seen);
  const lines = [];
  if (!seen) {
    lines.push(`News from ${link(base)} will appear here. Now: Rust build ${rust}${oxide ? `, Oxide ${oxide.version}` : ""}${carbon ? `, Carbon ${carbon.version}` : ""}.`);
  } else {
    if (String(seen.rust) !== String(rust)) lines.push(`**Rust has updated** to build ${rust}${ahead.engines?.public === "ferrite" ? " (Ferrite engine)" : ""}.`);
    if (oxide && seen.oxide !== oxide.version) lines.push(`**Oxide ${oxide.version}** is out: ${link(oxide.url)}`);
    if (carbon && seen.carbon !== carbon.version) lines.push(`**Carbon ${carbon.version}** is out: ${link(carbon.url)}`);
    const known = new Set(seen.items);
    const fresh = items.filter((item) => !known.has(item.ShortName));
    if (fresh.length) lines.push(`**New items:** ${listed(fresh, (item) => `[${item.DisplayName}](${link(`${base}items/${encodeURIComponent(itemSlug(item.ShortName))}/`)})`)}`);
    const spotted = new Set([...(seen.upcoming ?? []), ...known]);
    const early = [...coming].filter(([key]) => !spotted.has(key));
    if (early.length) lines.push(`**Spotted on test branches:** ${listed(early, ([, name]) => name)}. ${link(`${base}#upcoming`)}`);
  }

  if (seen) lines.push(...wipe.lines);

  if (lines.length) await post(webhook, lines.join("\n").slice(0, 2000), send, "NEWS_WEBHOOK");
  // Written only after a message went out, so one that failed is tried again. Names stay once seen:
  // a test branch that drops an item and brings it back is not news twice.
  const remember = {
    ...(seen && { countdown: wipe.countdown, waiting: wipe.waiting }),
    rust, oxide: oxide?.version ?? seen?.oxide, carbon: carbon?.version ?? seen?.carbon,
    items: [...new Set([...(seen?.items ?? []), ...live])], upcoming: [...new Set([...(seen?.upcoming ?? []), ...coming.keys()])],
  };
  writeFileSync(`${memory}.tmp`, JSON.stringify(remember) + "\n");
  renameSync(`${memory}.tmp`, memory);
  return lines.length > 0;
}
