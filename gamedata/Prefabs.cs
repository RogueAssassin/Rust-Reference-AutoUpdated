
/// <summary>Prefab paths, their IDs and the components on them.</summary>
sealed class Prefabs
{
    readonly Dictionary<string, string> byGuid = [];
    readonly Dictionary<string, uint> ids = [];
    readonly HashSet<string> entities;
    readonly GameFiles game;
    readonly GameCode code;

    public Prefabs(GameFiles game, GameCode code)
    {
        (this.game, this.code) = (game, code);
        var manifest = game.Read(game.Behaviours(game.Content, "GameManifest").First());
        foreach (var p in manifest["guidPaths.Array"].Children.Concat(manifest["prefabProperties.Array"].Children)) byGuid[p["guid"].AsString] = p["name"].AsString;
        foreach (var p in manifest["pooledStrings.Array"].Children) ids[p["str"].AsString] = p["hash"].AsUInt;
        entities = manifest["entities.Array"].Children.Select(e => e.AsString.ToLowerInvariant()).ToHashSet();
    }

    /// <summary>The components on the top object of every prefab, filled by Scan.</summary>
    public Dictionary<string, List<Asset>> Parts { get; } = [];

    /// <summary>The first component of a prefab that has all these fields.</summary>
    public (Asset Asset, Node Data)? Find(string? path, params string[] fields)
    {
        if (path is null || !Parts.TryGetValue(path, out var parts)) return null;
        foreach (var part in parts)
        {
            var data = game.Read(part);
            if (fields.All(f => !data[f].IsDummy)) return (part, data);
        }
        return null;
    }

    /// <summary>A list of damage entries as damage type number -> amount.</summary>
    public static Dictionary<int, double> Damage(Node list)
    {
        var total = new Dictionary<int, double>();
        foreach (var entry in list["Array"].Children)
            total[entry["type"].AsInt] = total.GetValueOrDefault(entry["type"].AsInt) + Json.Number(entry["amount"]);
        return total;
    }

    /// <summary>NPCs you talk to, by the monument they stand in.</summary>
    public List<(string Path, string Place, string Kind, Asset Component)> Talkers { get; } = [];

    /// <summary>Vending machines: prefab path, the monument it is built into (or null) and the component.</summary>
    public List<(string Path, string? Place, Asset Machine)> Vendors { get; } = [];

    public string? PathOf(Node reference) => byGuid.GetValueOrDefault(reference["guid"].AsString);
    public uint IdOf(string path) => ids.GetValueOrDefault(path);
    /// <summary>Every prefab the game has an ID for, with the game's own components on its top object.</summary>
    public (List<object> Prefabs, List<object> Entities, Dictionary<uint, object> Loot, List<object> Monuments) Scan(Items items)
    {
        var prefabs = new SortedDictionary<string, object>(StringComparer.Ordinal);
        var live = new SortedDictionary<string, object>(StringComparer.Ordinal);
        var loot = new Dictionary<uint, object>();
        var monuments = new List<object>();
        var fillsLoot = new Dictionary<string, bool>();
        var carriesLoot = new Dictionary<string, bool>();
        foreach (var scene in game.Scenes)
        {
            foreach (var (path, file, root) in game.PrefabRoots(scene))
            {
                var components = game.Components(file, root).Where(c => c.IsScript)
                    .Select(c => (Class: game.ClassOf(c), Asset: c)).Where(c => c.Class != "").ToList();
                Parts[path] = components.Select(c => c.Asset).ToList();
                var id = IdOf(path);
                if (id == 0) continue; // the game cannot refer to it over the network
                var record = new { Type = (string?)null, Path = path, Name = Path.GetFileNameWithoutExtension(path), Components = components.Select(c => c.Class).ToArray(), ID = id };
                prefabs[path] = record;
                if (entities.Contains(path)) live[path] = record;
                foreach (var c in components)
                    if (c.Class is "NPCVendingMachine" or "InvisibleVendingMachine") Vendors.Add((path, null, c.Asset));
                if (components.FirstOrDefault(c => c.Class == "MonumentInfo") is { Class: not null } monument)
                    monuments.Add(Monument(path, id, file, root, game.Read(monument.Asset)));
                if (!live.ContainsKey(path)) continue;
                foreach (var c in components)
                {
                    // LootContainer has many subclasses, so go by the fields a class has.
                    if (!fillsLoot.TryGetValue(c.Class, out var fills))
                        fillsLoot[c.Class] = fills = game.Read(c.Asset) is var data && !data["lootDefinition"].IsDummy && !data["scrapAmount"].IsDummy;
                    if (fills) loot[id] = new { name = Path.GetFileNameWithoutExtension(path), path, container = items.Loot(c.Asset) };
                    // NPCs have the slots alone.
                    if (!carriesLoot.TryGetValue(c.Class, out var carries))
                        carriesLoot[c.Class] = carries = !fills && !game.Read(c.Asset)["LootSpawnSlots.Array"].IsDummy;
                    if (carries && game.Read(c.Asset)["LootSpawnSlots.Array"].Children.Count > 0)
                        loot[id] = new { name = Path.GetFileNameWithoutExtension(path), path, container = items.Carried(c.Asset) };
                }
            }
        }
        return ([.. prefabs.Values], [.. live.Values], loot, monuments);
    }

    /// <summary>Counts what stands in a monument by walking through everything placed in it.</summary>
    object Monument(string path, uint id, GameFile scene, Node root, Node info)
    {
        var found = new SortedDictionary<string, int>(StringComparer.Ordinal);
        var place = game.Text(info["displayPhrase"]) ?? Path.GetFileNameWithoutExtension(path);
        void Count(string what) => found[what] = found.GetValueOrDefault(what) + 1;
        var open = new Stack<Asset>([game.Components(scene, root).First()]);
        while (open.TryPop(out var next))
        {
            var transform = game.Read(next);
            foreach (var child in transform["m_Children.Array"].Children) if (game.Follow(next.File, child) is { } asset) open.Push(asset);
            if (game.Follow(next.File, transform["m_GameObject"]) is not { } owner) continue;
            foreach (var c in game.Components(owner.File, game.Read(owner)))
            {
                if (!c.IsScript) continue;
                if (game.ClassOf(c) is "NPCVendingMachine" or "InvisibleVendingMachine") Vendors.Add((path, place, c));
                if (game.ClassOf(c) is "VehicleVendor" or "LivestockVendor" or "ApartmentVendor" or "NPCMissionProvider" or "NPCSimpleMissionProvider") Talkers.Add((path, place, game.ClassOf(c), c));
                switch (game.ClassOf(c))
                {
                    case "Recycler" or "ResearchTable" or "RepairBench" or "NPCVendingMachine" or "NPCDwelling" or "NPCShopKeeper" or "MixingTable" or "OilRefinery": Count(game.ClassOf(c)); break;
                    case "Workbench": Count($"Workbench {game.Read(c)["Workbenchlevel"].AsInt}"); break;
                    case "CardReader": Count($"Card {game.Read(c)["accessLevel"].AsInt}"); break;
                    case "TriggerRadiation": Count($"Radiation {game.Read(c)["radiationTier"].AsInt}"); break;
                    case "NPCSpawner" or "Rust.Ai.ScientistSpawner" or "NPCMissionProvider" or "NPCSimpleMissionProvider" or "NPCApartmentSecurity" or "ApartmentVendor": Count("NPC"); break;
                    case "VehicleVendor" or "LivestockVendor": Count("NPC"); Count("Shop"); break;
                    case "RentableShop": Count("Shop"); break;
                    case "LootContainer": Count("Loot"); break;
                    case "ItemBasedFlowRestrictor": Count("Fuse box"); break;
                    case "ElectricSwitch" or "PressButton" or "TimerSwitch": Count("Switch"); break;
                    case "PuzzleReset":
                        var seconds = (int)Math.Round(game.Read(c)["timeBetweenResets"].AsFloat);
                        found["Puzzle reset"] = Math.Max(found.GetValueOrDefault("Puzzle reset"), seconds);
                        break;
                    case "SpawnGroup" or "IndividualSpawner" or "GameModeSpawnGroup" or "SpaceCheckingSpawnGroup":
                        var spawner = game.Read(c);
                        var spawned = spawner["prefabs"].IsDummy ? [PathOf(spawner["entityPrefab"])]
                            : spawner["prefabs.Array"].Children.Select(e => PathOf(e["prefab"]));
                        foreach (var name in spawned.OfType<string>().Distinct()) Count("Spawn " + Path.GetFileNameWithoutExtension(name));
                        break;
                }
            }
        }
        var size = info["Bounds"]["m_Extent"];
        return new
        {
            id = id.ToString(), path, name = game.Text(info["displayPhrase"]), type = code.EnumName(info, "MonumentInfo", "Type"),
            tier = info["Tier"].AsInt, map = info["shouldDisplayOnMap"].AsBool, safe = info["IsSafeZone"].AsBool,
            size = new[] { Json.Number(size["x"]) * 2, Json.Number(size["z"]) * 2 }, found,
        };
    }
}
