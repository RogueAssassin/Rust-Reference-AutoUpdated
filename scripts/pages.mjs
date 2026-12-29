// Pure builder for one real page per item, items/<name>/index.html, so that Google, Discord and others
// can read its title, description and picture without running the site's script. A visitor's browser
// loads the same app as everywhere else, which takes over from the <meta name="route"> tag.
import { categoryName, imageUrl, itemSlug, mergeRecipes, slug as slugOf } from "../assets/shared.mjs";

const SITE = "Rogue Rust Reference";
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** The parts of index.html that change per page are swapped; a part that is missing is an error. */
function swap(html, find, put) {
  if (!html.includes(find)) throw new Error(`index.html: expected ${find}`);
  return html.replace(find, () => put); // a function: "$" in item text stays itself
}

/**
 * Returns { path: text }. `site` is the site's public address; without it there is no sitemap and
 * pages carry no address or picture, which must both be absolute.
 */
export function itemPages({ items, blueprints, images, template, site, vehicles = [], recipes: mixes = [] }) {
  const base = site && (site.endsWith("/") ? site : `${site}/`);
  const recipes = new Map(blueprints.map((bp) => [bp.Item.ShortName, bp]));
  const files = {}, addresses = base ? [base] : [];
  const description = template.match(/<meta name="description" content="[^"]*">/)?.[0];
  /** One page: its address is `path`, and `route` is what the app shows there. */
  const add = (path, route, name, summary, picture) => {
    const url = base && new URL(path, base).href, image = base && picture && new URL(picture, base).href;
    const tags = [
      ["og:site_name", SITE], ["og:type", "website"], ["og:title", name], ["og:description", summary],
      url && ["og:url", url], image && ["og:image", image],
    ].filter(Boolean).map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`);

    let html = swap(template, '<meta charset="utf-8">', `<meta charset="utf-8">\n  <base href="../../">\n  <meta name="route" content="${escape(route)}">`);
    html = swap(html, `<title>${SITE}</title>`, `<title>${escape(name)} · ${SITE}</title>\n  ${tags.join("\n  ")}${url ? `\n  <link rel="canonical" href="${escape(url)}">` : ""}`);
    html = swap(html, description, `<meta name="description" content="${escape(summary)}">`);
    html = swap(html, '<main id="app" tabindex="-1"></main>', `<main id="app" tabindex="-1"><div class="page"><div class="page-head"><h1>${escape(name)}</h1><p>${escape(summary)}</p></div></div></main>`);
    files[`${path}index.html`] = html;
    if (url) addresses.push(url);
  };
  for (const item of items) {
    const short = item.ShortName, slug = itemSlug(short);
    if (!/^[a-z0-9_-][a-z0-9._-]*$/i.test(slug)) continue;
    const name = item.DisplayName || short, recipe = recipes.get(short);
    const made = recipe?.UserCraftable ? `Crafted from ${recipe.Ingredients.map((g) => `${g.Amount} × ${g.Item.DisplayName}`).join(", ")}.` : "";
    const summary = [item.Description?.trim(), made, `${categoryName(item.Category)} · stacks to ${item.Stack} · ${short}`].filter(Boolean).join(" ");
    add(`items/${slug}/`, `items/${encodeURIComponent(short)}`, name, summary, imageUrl(short, images));
  }
  for (const v of vehicles) {
    const summary = [`${v.Health} health`, v.Seats ? `${v.Seats} seats` : "", "speed of fuel use and the explosives it takes in Rust."].filter(Boolean).join(", ");
    add(`vehicles/${slugOf(v.Name)}/`, `vehicles/${slugOf(v.Name)}`, v.Name, summary);
  }
  const names = new Map(items.map((i) => [i.ShortName, i.DisplayName || i.ShortName]));
  for (const r of mergeRecipes(mixes)) {
    const slug = itemSlug(r.Item);
    if (!names.has(r.Item) || files[`recipes/${slug}/index.html`] || !/^[a-z0-9_-][a-z0-9._-]*$/i.test(slug)) continue;
    const summary = `Made from ${r.Ingredients.map((g) => `${g.Amount} × ${names.get(g.Item) ?? g.Item}`).join(", ")}.`;
    add(`recipes/${slug}/`, `recipes/${encodeURIComponent(r.Item)}`, `${names.get(r.Item)} recipe`, summary, imageUrl(r.Item, images));
  }
  if (base) {
    files["sitemap.xml"] = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${addresses.map((a) => `<url><loc>${escape(a)}</loc></url>`).join("\n")}\n</urlset>\n`;
    files["robots.txt"] = `User-agent: *\nAllow: /\nSitemap: ${new URL("sitemap.xml", base).href}\n`;
  }
  return files;
}
