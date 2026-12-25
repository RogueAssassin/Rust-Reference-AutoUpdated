#!/usr/bin/env node
// Current build numbers of the Rust dedicated server, Oxide and Carbon -> data/versions.json.
// Each source is independent: one that fails keeps its previous values and its previous `checked` time.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const USER_AGENT = "Rust-Reference-AutoUpdated/2.0 (+https://github.com/RogueAssassin/Rust-Reference-AutoUpdated)";
const RUST_SERVER = "258550"; // Steam app ID of the Rust Dedicated Server
const PREVIEW_AGE = 60 * 86_400_000; // Carbon keeps abandoned preview builds around; hide those

export async function getJson(url, attempts = 3) {
  const headers = { "User-Agent": USER_AGENT };
  // Optional: only raises GitHub's hourly request limit, which shared build machines can hit.
  if (process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/")) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      // fetch hides the reason, such as ETIMEDOUT, in the cause.
      if (attempt >= attempts) throw new Error([error.message, error.cause?.code].filter(Boolean).join(", "));
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
}
const iso = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("unexpected date");
  return date.toISOString();
};
const text = (value) => {
  if (typeof value !== "string" || !value || value.length > 80) throw new Error("unexpected version");
  return value;
};
const github = (value) => {
  if (!value?.startsWith("https://github.com/")) throw new Error("unexpected link");
  return value;
};

const SOURCES = {
  async rust() {
    const branches = (await getJson(`https://api.steamcmd.net/v1/info/${RUST_SERVER}`)).data[RUST_SERVER].depots.branches;
    const list = Object.entries(branches).filter(([id]) => id !== "debug" && id !== "last-month")
      .map(([id, b]) => ({ id: text(id), build: text(b.buildid), updated: iso(Number(b.timeupdated) * 1000) }));
    if (!list.some((b) => b.id === "public")) throw new Error("no public branch");
    // The live branch first, then the most recently updated.
    return list.sort((a, b) => (b.id === "public") - (a.id === "public") || b.updated.localeCompare(a.updated));
  },
  async oxide() {
    const list = (await getJson("https://api.github.com/repos/OxideMod/Oxide.Rust/releases?per_page=10"))
      .filter((r) => !r.draft && !r.prerelease).slice(0, 5)
      // Patch notes usually name the Rust version they were made for, such as "(2638.291.1)".
      .map((r) => ({ version: text(r.tag_name), released: iso(r.published_at), url: github(r.html_url), rust: r.body?.match(/\((\d{4}\.\d+\.\d+)\)/)?.[1] ?? null }));
    if (!list.length) throw new Error("no releases");
    return list;
  },
  async carbon() {
    const list = (await getJson("https://api.github.com/repos/CarbonCommunity/Carbon/releases?per_page=30"))
      .filter((r) => !r.draft).flatMap((r) => {
        // Every channel has one rolling release, named like "Edge Build — v3.1.1371".
        const [, name, version] = r.name?.match(/^(.*?)(?: Build)? — v([\w.-]+)$/) ?? [];
        return version ? [{ id: text(r.tag_name.replace(/_build$/, "")), name: text(name), version, released: iso(r.published_at), url: github(r.html_url) }] : [];
      });
    const production = list.find((b) => b.id === "production");
    if (!production) throw new Error("no production build");
    const newest = Date.now() - PREVIEW_AGE;
    return [production, ...list.filter((b) => b !== production && Date.parse(b.released) > newest).sort((a, b) => a.name.localeCompare(b.name))];
  },
};

/** Returns { versions, changed, failed }: `changed` and `failed` list source names. */
export async function fetchVersions(previous = {}) {
  const versions = { checked: { ...previous.checked } }, changed = [], failed = [];
  await Promise.all(Object.entries(SOURCES).map(async ([name, load]) => {
    try {
      versions[name] = await load();
      versions.checked[name] = new Date().toISOString();
      if (JSON.stringify(versions[name]) !== JSON.stringify(previous[name])) changed.push(name);
    } catch (error) {
      failed.push(name);
      if (previous[name]) versions[name] = previous[name];
      console.warn(`Versions: ${name} kept its previous values (${error.message}).`);
    }
  }));
  // Fixed key order, so the file only differs when a value does.
  const { checked, rust, oxide, carbon } = versions;
  return { versions: { checked: { rust: checked.rust, oxide: checked.oxide, carbon: checked.carbon }, rust, oxide, carbon }, changed, failed };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "versions.json");
  const { versions, changed, failed } = await fetchVersions(existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
  writeFileSync(path, JSON.stringify(versions, null, 2) + "\n");
  console.log(changed.length ? `New versions: ${changed.join(", ")}` : "No new versions.");
  if (failed.length === Object.keys(SOURCES).length) process.exitCode = 1;
}
