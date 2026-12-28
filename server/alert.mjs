// Tells a Discord channel that an update run failed. systemd starts it through OnFailure=.
// ALERT_WEBHOOK in /etc/rust-reference.env holds the webhook address; without it nothing is sent.
import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The timer retries every 15 minutes: one message per outage is enough to act on.
export const QUIET_HOURS = 6;

/** Sends one message to a Discord webhook. */
export async function post(webhook, content, send, setting) {
  let response;
  try {
    response = await send(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // The reason can quote the address, which is a secret and must not reach the log.
    throw new Error(`The message could not be sent. Check ${setting} and the connection.`);
  }
  if (!response.ok) throw new Error(`The message was refused with status ${response.status}.`);
}

export async function alert({ webhook, site, folder, now = Date.now(), send = fetch }) {
  if (!webhook) return "no webhook";
  const last = join(folder, "last-alert");
  let sent = 0;
  try { sent = Number(readFileSync(last, "utf8")) || 0; } catch { /* none sent yet */ }
  if (now - sent < QUIET_HOURS * 3600_000) return "already sent";
  const content = `An update of ${site || "the Rust reference site"} failed on ${hostname()}. The site keeps its last good data.\nSee why: \`journalctl -u rust-reference -n 50\``;
  await post(webhook, content, send, "ALERT_WEBHOOK");
  writeFileSync(last, String(now));
  return "sent";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(`Failure alert: ${await alert({ webhook: process.env.ALERT_WEBHOOK, site: process.env.SITE_URL, folder: process.env.STATE_DIRECTORY || "." })}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
