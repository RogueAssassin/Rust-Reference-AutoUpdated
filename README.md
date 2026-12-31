# Rust Reference AutoUpdated

The source of [api.roguegaming.com.au](https://api.roguegaming.com.au/): a searchable reference for Rust server data, read automatically from the game's own dedicated server files, with item pictures and a static JSON API.

## What's on the site

- **Items** with pictures, IDs, stack sizes, crafting recipes, "used to craft" and skin cross-links.
- **Blueprints**, **Entities**, **Prefabs**, **ConVars** and **Commands**, each searchable and filterable.
- **Loot**: every crate, barrel and stash with drop chances, and "found in" on each item.
- **Raiding**, **Weapons** (with side-by-side comparison) and **Shops**: what it takes to get through (with a planner for a whole path), what weapons do and what NPC vending machines charge.
- **Calculators** for crafting, base upkeep, smelting and recycling.
- **Craft binds**: queue a kit, pick a key and copy the F1 console line, with a share link.
- **Plant genetics**: the planter layout and planting order that breed a better plant from the ones you have, and a route over several crosses.
- **Livestock genetics**: which two of your animals to breed, the odds for each gene of their young, what each animal gives and the named animals and their crosses.
- **Tech tree**: each workbench's tree, with the unlock path and cost of any item.
- **Vehicles**: health, seats, fuel use and the explosives needed to destroy each one.
- **Building**: health, cost and daily upkeep of every building piece in each grade.
- **Gathering, odds and events**: ore node, tree and pickup yields, fishing and gambling odds, the event vehicles and radiation.
- **Compare items** side by side, and switch between the game's base figures and your server's rates for gathering, loot, stacks, recycling, crafting and upkeep, with shop prices moving or fixed.
- **Pictures of the world**: add your own screenshots with `node scripts/world-pictures.mjs FOLDER`; `--list --site URL` shows what is still missing.
- **Vendors and missions**: what Airwolf, the boat vendor and the mission givers offer, under their monument, with vendor prices on the vehicle pages. Shop prices show where they start and how far they move over a wipe.
- **Animals and NPCs**: health, what each animal's body gives when harvested, and the loot NPCs carry.
- **CCTV codes**: the camera codes at each monument.
- **Electricity**: the load of what you wire up, the generators it needs and how long each battery lasts.
- **Tea and food**: mixing table and cooking workbench recipes and what they do.
- **Puzzles**: the card readers, fuse boxes and reset time of each monument.
- **Skins**: a picture grid of items and every look of each, with a large preview (Steam's own skins need a key, see [server/README.md](server/README.md)).
- **Genes from the game**: the plant genetics page reads them from a screenshot or a shared Rust window, in your browser, without uploading anything.
- A page of its own for every item (`items/rifle.ak/`), vehicle and tea or food recipe, so links preview properly in Discord and can be found by Google.
- **Monuments**: tier, size, keycards and services.
- **Updates**: what each game update added, what the test branches will change next, and the sync log with changed vehicle, camera, recipe, loot and skin figures.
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
| `data/current/{dataset}.json` | Full datasets (`items`, `blueprints`, `entities`, `prefabs`, `convars`, `commands`) |
| `data/metadata.json` | Counts, SHA-256 hashes and change timestamps per dataset |
| `data/atlas/{file}.json` | `loot`, `stats`, `recyclers`, `raid`, `arsenal`, `industry`, `shops`, `techtree`, `vehicles`, `animals`, `building`, `gathering`, `odds`, `events`, `cameras`, `power`, `recipes`, `livestock`, `skins/{item}`, `timeline`, `branches` and `monuments` |
| `data/versions.json` | Current Rust server, Oxide and Carbon versions with release dates |
| `data/changelog.json` | Records added, removed and changed by each sync |
| `data/images.json` | Picture URL templates and the items that need the fallback host or have no picture |

The `api/v1` files are generated on the server by `scripts/build.mjs` and are not committed.

## How updating works

The website runs on our own server. A timer there checks for new Rust, Oxide and Carbon versions every 15 minutes, so a new Rust build is picked up shortly after Steam has it:

1. `scripts/versions.mjs` reads the Rust server's Steam branches and the Oxide and Carbon releases on GitHub.
2. `scripts/gamefiles.mjs` downloads the changed parts of the Rust Dedicated Server from Steam (free, no account) and reads them with the small .NET program in `gamedata/`. The live game comes first, then the test branches.
3. `scripts/game.mjs` turns that into the datasets, loot chances, stats, monuments, release history and branch comparisons. A dataset that shrinks by more than half is rejected as a failed read, and the site keeps its last good data.
4. `server/pictures.mjs` stores new and changed item pictures.
5. `scripts/build.mjs` generates `api/v1`, and `server/update.mjs` switches the live site to the finished copy.

Installation, upgrades and rollback are described in [server/README.md](server/README.md).

The **Sync data** workflow on GitHub also runs once a day and commits the data of a new Rust build, so older versions of each dataset are available through the git history of `data/current/`. **Test server install** runs the installer on a clean Ubuntu machine for every pull request that touches the site.

## Item pictures

The server keeps its own WebP copies in 512 and 128 px, so visitors load nothing from other hosts. The originals come from Carbon's CDN, or Facepunch's file host for items Carbon does not have; a local checkout links to those directly. New items can take a few weeks to appear on either, so `scripts/client-pictures.mjs` can take their icons from an installed copy of the game into `assets/pictures/`. `data/images.json` records which items need the fallback and which have no picture; the server re-checks those every six hours, because pictures of new items can appear later.

## Running locally

Any static file server works, for example `npx serve .`. The scripts need Node 22 or newer (the workflow uses Node 24 LTS) and have no dependencies. With a Rust server on your PC, `dotnet run -c Release --project gamedata SERVER_FOLDER game/snapshots/public` reads it without downloading anything (Unity and Ferrite servers both work); add a `build.json` with `{ "build": 0, "updated": "2026-01-01T00:00:00Z" }` next to its output.

```bash
node scripts/versions.mjs
./gamedata/build.sh tools                                          # Linux only, needs git and curl
GAME_TOOLS=tools node scripts/gamefiles.mjs game public            # about 1 GB from Steam
node scripts/game.mjs game/snapshots
node scripts/build.mjs
```

## Sources

Game data is read from the Rust Dedicated Server files that Facepunch publishes on Steam. Rust, its data and its item pictures are © Facepunch Studios. Oxide and Carbon versions come from their GitHub releases, and item picture files from Carbon's CDN and Facepunch's file host. This repository is an independent, unofficial reference and is not affiliated with Facepunch Studios or Carbon.
