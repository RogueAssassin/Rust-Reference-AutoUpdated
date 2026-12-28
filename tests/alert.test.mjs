import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alert, QUIET_HOURS } from "../server/alert.mjs";

const webhook = "https://discord.test/api/webhooks/1/secret";

test("alert: once per outage, again after the quiet time", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "alert-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const sent = [];
  const send = async (url, options) => { sent.push(JSON.parse(options.body)); return { ok: true }; };
  const run = (now) => alert({ webhook, site: "https://example.test/", folder, now, send });
  const start = 1_800_000_000_000;
  assert.equal(await run(start), "sent");
  assert.equal(await run(start + 900_000), "already sent");
  assert.equal(await run(start + QUIET_HOURS * 3600_000), "sent");
  assert.equal(sent.length, 2);
  assert.match(sent[0].content, /example\.test/);
  assert.deepEqual(sent[0].allowed_mentions, { parse: [] });
});

test("alert: silent without a webhook, and failures never show its address", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "alert-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.equal(await alert({ folder }), "no webhook");
  const broken = async () => { throw new Error(`cannot reach ${webhook}`); };
  await assert.rejects(alert({ webhook, folder, send: broken }), (error) => !error.message.includes("secret"));
  await assert.rejects(alert({ webhook, folder, send: async () => ({ ok: false, status: 404 }) }), /404/);
  // A message that did not arrive is tried again at the next failure.
  assert.equal(await alert({ webhook, folder, send: async () => ({ ok: true }) }), "sent");
});
