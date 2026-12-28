import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { news } from "../server/news.mjs";

test("news: a first message, then only what is new, each thing once", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "news-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, "current"));
  mkdirSync(join(folder, "atlas"));
  const write = (path, value) => writeFileSync(join(folder, path), JSON.stringify(value));
  const item = (ShortName, DisplayName) => ({ ShortName, DisplayName });
  const publish = (build, items, coming = []) => {
    write("versions.json", { rust: [{ build }], oxide: [{ version: "2.0.1", url: "https://github.com/o" }], carbon: [] });
    write("current/items.json", items);
    write("atlas/branches.json", { branches: [{ changes: { items: { added: coming.map(([key, name]) => ({ key, name })) } } }] });
  };
  const sent = [];
  let ok = true;
  const send = async (url, options) => { sent.push(JSON.parse(options.body).content); return { ok, status: 500 }; };
  const run = () => news({ webhook: "https://discord.test/w", site: "https://example.test", folder, memory: join(folder, "news.json"), send });

  publish("1", [item("wood", "Wood")]);
  assert.equal(await news({ folder, memory: join(folder, "news.json"), send }), false); // no webhook
  assert.equal(await run(), true);
  assert.match(sent[0], /will appear here/);
  assert.equal(await run(), false);

  publish("2", [item("wood", "Wood"), item("rifle.new", "New Rifle")], [["hat.new", "New Hat"]]);
  ok = false;
  await assert.rejects(run(), /500/);
  ok = true;
  assert.equal(await run(), true); // the refused message goes out again
  const message = sent.at(-1);
  assert.match(message, /build 2/);
  assert.match(message, /\[New Rifle\]\(<https:\/\/example\.test\/items\/rifle\.new\/>\)/);
  assert.match(message, /test branches:\*\* New Hat/);
  assert.doesNotMatch(message, /Oxide/);
  publish("2", [item("wood", "Wood"), item("rifle.new", "New Rifle")]);
  assert.equal(await run(), false);
});
