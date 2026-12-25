# Rust Reference AutoUpdated

A searchable GitHub Pages reference for Rust server metadata, mirrored automatically from Carbon's public metadata API and Rustlas's public API, with item pictures and a static JSON API.

## What's on the site

- **Items** with pictures, IDs, stack sizes, crafting recipes, "used to craft" and skin cross-links.
- **Blueprints**, **Entities**, **Prefabs**, **ConVars** and **Commands**, each searchable and filterable.
- **Loot**: every crate, barrel and stash with drop chances, and "found in" on each item.
- **Monuments**: tier, size, keycards and services (a snapshot of the 18 December 2026 build).
- **Updates**: what each game update added, what the test branches will change next, and the sync log.
- **Versions**: current Rust server, Oxide and Carbon builds, test branches and preview builds.
- One search across items, entities, convars and commands on the home page, with the next forced wipe and the newest items.
- Shareable links for every record and search, for example `#items/rifle.ak` or `#items?q=rifle&category=0`.

## JSON API

Everything is plain JSON served by GitHub Pages (CORS enabled, no key).

| Path | Contents |
| --- | --- |
| `api/v1/index.json` | Endpoint directory, enum names, record counts |
| `api/v1/items.json` | Compact item list with category names and picture URLs |
| `api/v1/items/{shortname}.json` | One item with picture, blueprint, items crafted from it and skins |
| `api/v1/items/by-id.json` | Item ID to shortname map |
| `api/v1/blueprints.json` | Blueprints with ingredients as shortname references |
| `data/current/{dataset}.json` | Unmodified upstream datasets (`items`, `blueprints`, `entities`, `prefabs`, `convars`, `commands`) |
| `data/metadata.json` | Counts, SHA-256 hashes and change timestamps per dataset |
| `data/atlas/{file}.json` | `loot`, `stats`, `timeline`, `branches`, `extra` and `monuments`, from Rustlas |
| `data/versions.json` | Current Rust server, Oxide and Carbon versions with release dates |
| `data/changelog.json` | Records added, removed and changed by each sync |
| `data/images.json` | Picture URL templates and the items that need the fallback host or have no picture |

The `api/v1` files are generated at deploy time by `scripts/build.mjs` and are not committed.

## How updating works

The **Sync and deploy** workflow runs every six hours, on every push to `main`, and on demand. It:

1. Runs `scripts/sync.mjs`, which downloads all six datasets, validates them, and only then writes anything. A dataset that shrinks by more than half is rejected as a broken upstream response.
2. Runs `scripts/atlas.mjs`, which adds loot tables, item stats, release dates, test-branch changes and records Carbon does not list, from [Rustlas's public API](https://rustlas.com/api/docs/). It only downloads when a game build changed, and an outage there never blocks the rest.
3. Runs `scripts/versions.mjs`, which reads the Rust server's Steam branches and the Oxide and Carbon releases on GitHub.
4. Commits `data/` if records actually changed. Upstream reordering alone is ignored.
5. Runs `scripts/build.mjs` to generate `api/v1`.
6. Publishes the site from a separate `deploy` job, so a failed deploy can be re-run without re-syncing.

Sync and deploy share one workflow because commits pushed by `GITHUB_TOKEN` do not trigger other workflows.

Older versions of each dataset are available through the git history of `data/current/`.

## Item pictures

Pictures are linked from Carbon's CDN, falling back to Facepunch's file host for items Carbon does not have. `data/images.json` records which items need the fallback and which have no picture; the sync re-checks those whenever the item list changes.

## Running locally

Any static file server works, for example `npx serve .`. The scripts need Node 22 or newer (the workflow uses Node 24 LTS) and have no dependencies:

```bash
node scripts/sync.mjs
node scripts/atlas.mjs
node scripts/versions.mjs
node scripts/build.mjs
```

## Running it on your own server

`server/` installs the site on a Linux server with systemd and nginx. It checks for new Rust, Oxide and Carbon versions every 15 minutes and stores its own compressed copies of the item pictures. See [server/README.md](server/README.md).

## GitHub Pages

In repository **Settings → Pages**, set **Source** to **GitHub Actions**.

## Upstream

Data source: Carbon Rust metadata API. Item pictures © Facepunch Studios. This repository is an independent reference and is not affiliated with Facepunch Studios or Carbon.
