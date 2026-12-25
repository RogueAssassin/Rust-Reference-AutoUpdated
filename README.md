# Rust Reference AutoUpdated

The source of [api.roguegaming.com.au](https://api.roguegaming.com.au/): a searchable reference for Rust server metadata, mirrored automatically from Carbon's public metadata API and Rustlas's public API, with item pictures and a static JSON API.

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

Everything is plain JSON (CORS enabled, no key).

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

The `api/v1` files are generated on the server by `scripts/build.mjs` and are not committed.

## How updating works

The website runs on our own server. A timer there checks for new Rust, Oxide and Carbon versions every 15 minutes, and refreshes everything else when Rust updates or at least every six hours:

1. `scripts/versions.mjs` reads the Rust server's Steam branches and the Oxide and Carbon releases on GitHub.
2. `scripts/sync.mjs` downloads all six Carbon datasets, validates them, and only then writes anything. A dataset that shrinks by more than half is rejected as a broken upstream response.
3. `scripts/atlas.mjs` adds loot tables, item stats, release dates, test-branch changes and records Carbon does not list, from [Rustlas's public API](https://rustlas.com/api/docs/). It only downloads when a game build changed, and an outage there never blocks the rest.
4. `server/pictures.mjs` stores new and changed item pictures.
5. `scripts/build.mjs` generates `api/v1`, and `server/update.mjs` switches the live site to the finished copy.

Installation, upgrades and rollback are described in [server/README.md](server/README.md).

The **Sync data** workflow on GitHub also runs once a day and commits changed records, so older versions of each dataset are available through the git history of `data/current/`. **Test server install** runs the installer on a clean Ubuntu machine for every pull request that touches the site.

## Item pictures

The server keeps its own WebP copies in 512 and 128 px, so visitors load nothing from other hosts. The originals come from Carbon's CDN, or Facepunch's file host for items Carbon does not have; a local checkout links to those directly. `data/images.json` records which items need the fallback and which have no picture; the sync re-checks those whenever the item list changes.

## Running locally

Any static file server works, for example `npx serve .`. The scripts need Node 22 or newer (the workflow uses Node 24 LTS) and have no dependencies:

```bash
node scripts/sync.mjs
node scripts/atlas.mjs
node scripts/versions.mjs
node scripts/build.mjs
```

## Upstream

Data source: Carbon Rust metadata API. Item pictures © Facepunch Studios. This repository is an independent reference and is not affiliated with Facepunch Studios or Carbon.
