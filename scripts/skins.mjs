// Rust's skins as Steam lists them for the game's inventory, for a server with a Steam Web API key
// (STEAM_API_KEY, see server/README.md). The server keeps its own copies of the pictures.
const RUST = "252490";
const API = "https://api.steampowered.com";
// The addresses Facepunch and Steam serve skin pictures from.
const HOSTS = /(^|\.)(steamstatic\.com|steamusercontent\.com|akamaihd\.net|facepunch\.com|playrust\.com|amazonaws\.com)$/;

// Items Steam lists under another name than the game's.
const RENAMED = new Map([["lr300.item", "rifle.lr300"]]);

/** [{ id, item, name, icon }] from Steam's list of item definitions; anything unexpected is left out. */
export function parseSkins(definitions) {
  if (!Array.isArray(definitions)) throw new Error("Steam's item list is not a list");
  const skins = [];
  for (const entry of definitions) {
    const { itemdefid, itemshortname: item, name } = entry ?? {};
    if (!/^\d+$/.test(String(itemdefid)) || typeof item !== "string" || !/^[a-z0-9._-]+$/i.test(item) || typeof name !== "string" || !name) continue;
    let icon;
    try { icon = new URL(entry.icon_url_large || entry.icon_url); } catch { continue; }
    if (icon.protocol !== "https:" || !HOSTS.test(icon.hostname)) continue;
    skins.push({ id: Number(itemdefid), item: RENAMED.get(item) ?? item, name: name.slice(0, 120), icon: icon.href });
  }
  return skins.sort((a, b) => a.item.localeCompare(b.item) || a.name.localeCompare(b.name) || a.id - b.id);
}

export async function fetchSkins(key, request = fetch) {
  // Errors name the step only: the address holds the key.
  const get = async (step, url) => {
    const response = await request(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (!response?.ok) throw new Error(`${step}: ${response ? `HTTP ${response.status}` : "no answer"}`);
    return (await response.text()).replace(/\0+$/, "");
  };
  const meta = JSON.parse(await get("Steam item version", `${API}/IInventoryService/GetItemDefMeta/v1/?appid=${RUST}&key=${encodeURIComponent(key)}`));
  const digest = meta?.response?.digest;
  if (typeof digest !== "string" || !digest) throw new Error("Steam gave no item version; check STEAM_API_KEY");
  const skins = parseSkins(JSON.parse(await get("Steam item list", `${API}/IGameInventory/GetItemDefArchive/v0001?appid=${RUST}&digest=${encodeURIComponent(digest)}`)));
  if (!skins.length) throw new Error("Steam's item list held no skins");
  return skins;
}
