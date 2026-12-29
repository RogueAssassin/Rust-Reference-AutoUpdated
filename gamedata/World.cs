/// <summary>Vehicles, camera codes, electricity figures and the recipes of the mixing tables.</summary>
static class World
{
    /// <summary>The vehicles players drive, by prefab name; the figures for each come from its prefab.</summary>
    static readonly (string Prefab, string Name, string Group)[] Listed =
    [
        ("minicopter.entity", "Minicopter", "Air"), ("scraptransporthelicopter", "Scrap transport helicopter", "Air"),
        ("attackhelicopter.entity", "Attack helicopter", "Air"), ("hotairballoon", "Hot air balloon", "Air"),
        ("rowboat", "Rowboat", "Water"), ("rhib", "RHIB", "Water"), ("tugboat", "Tugboat", "Water"), ("ptboat", "PT boat", "Water"),
        ("kayak", "Kayak", "Water"), ("submarinesolo.entity", "Solo submarine", "Water"), ("submarineduo.entity", "Duo submarine", "Water"),
        ("pedalbike", "Pedal bike", "Land"), ("pedaltrike", "Pedal trike", "Land"), ("motorbike", "Motorbike", "Land"), ("motorbike_sidecar", "Motorbike with sidecar", "Land"),
        ("snowmobile", "Snowmobile", "Land"), ("tomahasnowmobile", "Tomaha snowmobile", "Land"), ("ridablehorse", "Horse", "Land"), ("magnetcrane.entity", "Magnet crane", "Land"),
        ("sedanrail.entity", "Sedan on rails", "Rail"), ("workcart.entity", "Work cart", "Rail"), ("workcart_aboveground.entity", "Above ground work cart", "Rail"), ("locomotive.entity", "Locomotive", "Rail"),
        ("batteringram.entity", "Battering ram", "Siege"), ("siegetower.entity", "Siege tower", "Siege"), ("catapult.entity", "Catapult", "Siege"), ("ballista.entity", "Ballista", "Siege"),
    ];

    public static List<object> Vehicles(GameFiles game, Prefabs prefabs, Items items)
    {
        var byName = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var path in prefabs.Parts.Keys.Order(StringComparer.Ordinal)) byName.TryAdd(Path.GetFileNameWithoutExtension(path), path);
        var found = new List<object>();
        foreach (var (prefab, name, group) in Listed)
        {
            if (!byName.TryGetValue(prefab, out var path) || prefabs.Find(path, "startHealth", "baseProtection") is not var (at, body)) continue;
            double? Number(params string[] fields) => fields.Select(f => body[f]).Where(f => !f.IsDummy).Select(f => (double?)Json.Number(f)).FirstOrDefault(n => n > 0);
            var protection = game.Follow(at.File, body["baseProtection"]) is { } asset
                ? game.Read(asset)["amounts.Array"].Children.Select(Json.Number).ToArray() : null;
            found.Add(new
            {
                Name = name, Group = group, Prefab = path, Health = Json.Number(body["startHealth"]), Protection = protection,
                Seats = body["mountPoints.Array"].IsDummy ? 0 : body["mountPoints.Array"].Children.Count,
                Fuel = Number("fuelPerSec", "maxFuelPerSec"), IdleFuel = Number("idleFuelPerSec"),
            });
        }
        return found;
    }

    /// <summary>
    /// The computer station codes of the cameras that come with the map, with the prefab each stands in.
    /// "#ID" in a code is replaced by a number that differs on every server.
    /// </summary>
    public static List<object> Cameras(GameFiles game)
    {
        var found = new SortedSet<(string Place, string Code)>();
        foreach (var scene in game.Scenes)
            foreach (var camera in game.Behaviours(scene, "CCTV_RC"))
            {
                var data = game.Read(camera);
                var code = data["rcIdentifier"].AsString;
                if (code.Length == 0 || !data["isStatic"].AsBool || game.Follow(camera.File, data["m_GameObject"]) is not { } owner) continue;
                // Up through the transforms to the prefab the camera was placed in.
                var at = game.Components(owner.File, game.Read(owner)).First();
                var root = "";
                for (var depth = 0; depth < 40; depth++)
                {
                    var transform = game.Read(at);
                    if (game.Follow(at.File, transform["m_GameObject"]) is { } holder) root = game.Read(holder)["m_Name"].AsString;
                    if (game.Follow(at.File, transform["m_Father"]) is not { } father) break;
                    at = father;
                }
                // Other copies are parts for map makers and the deployable cameras themselves.
                if (root.StartsWith("assets/bundled/prefabs/autospawn/") || root.Contains("/desertbasedwelling/")) found.Add((root, code));
            }
        return [.. found.Select(f => (object)new { f.Place, f.Code })];
    }

    /// <summary>What deployables draw from a circuit, and what the power sources and batteries give.</summary>
    public static Dictionary<string, object> Power(Prefabs prefabs, Items items, GameFiles game, GameCode code)
    {
        var used = new SortedDictionary<string, int>(StringComparer.Ordinal);
        var sources = new SortedDictionary<string, object>(StringComparer.Ordinal);
        var batteries = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var (item, use) in items.Uses)
        {
            if (use.Deployable is null || !prefabs.Parts.TryGetValue(use.Deployable, out var parts)) continue;
            foreach (var part in parts)
            {
                var type = game.ClassOf(part);
                if (!code.IsA(type, "IOEntity")) continue;
                var data = game.Read(part);
                if (!data["maxCapactiySeconds"].IsDummy)
                    batteries[item] = new { Output = data["maxOutput"].AsInt, Capacity = Json.Number(data["maxCapactiySeconds"]) };
                else if (!data["maximalPowerOutput"].IsDummy) sources[item] = new { Output = data["maximalPowerOutput"].AsInt };
                else if (!data["maxPowerGeneration"].IsDummy) sources[item] = new { Output = data["maxPowerGeneration"].AsInt };
                else if (!data["maxPowerGenerationFromWater"].IsDummy) sources[item] = new { Output = data["maxPowerGenerationFromWater"].AsInt };
                else if (!data["outputEnergy"].IsDummy) sources[item] = new { Output = data["outputEnergy"].AsInt, Fuel = data["fuelPerSec"].IsDummy ? 0 : Json.Number(data["fuelPerSec"]) };
                else if (code.PowerUse(type) is var (value, field))
                {
                    var draw = field is null ? value : data[field].IsDummy ? 0 : data[field].AsInt;
                    if (draw > 0) used[item] = draw;
                }
                break;
            }
        }
        return new() { ["used"] = used, ["sources"] = sources, ["batteries"] = batteries };
    }

    /// <summary>Recipes of the mixing table and the cooking workbench, with what eating or drinking the result does.</summary>
    public static List<object> Recipes(GameFiles game, Prefabs prefabs, Items items)
    {
        var recipes = new List<object>();
        foreach (var (station, use) in items.Uses.OrderBy(u => u.Key, StringComparer.Ordinal))
        {
            if (prefabs.Find(use.Deployable, "Recipes", "TableType") is not var (at, table)) continue;
            var seen = new HashSet<(string, long)>();
            var lists = new Queue<Asset>();
            if (game.Follow(at.File, table["Recipes"]) is { } first) lists.Enqueue(first);
            while (lists.TryDequeue(out var list))
            {
                if (!seen.Add(list.Key)) continue;
                var data = game.Read(list);
                foreach (var more in data["AdditionalRecipeLists.Array"].Children)
                    if (game.Follow(list.File, more) is { } next) lists.Enqueue(next);
                foreach (var pointer in data["Recipes.Array"].Children)
                {
                    if (game.Follow(list.File, pointer) is not { } asset) continue;
                    var recipe = game.Read(asset);
                    if (items.ShortNameOf(asset.File, recipe["ProducedItem"]) is not { } product) continue;
                    var parts = recipe["Ingredients.Array"].Children
                        .Select(i => new { Item = items.ShortNameOf(asset.File, i["Ingredient"]), Amount = i["Count"].AsInt }).ToArray();
                    if (parts.Any(p => p.Item is null)) continue;
                    recipes.Add(new
                    {
                        Station = station, Item = product, Amount = recipe["ProducedItemCount"].AsInt, Seconds = Json.Number(recipe["MixingDuration"]),
                        Blueprint = recipe["RequiresBlueprint"].AsBool, Ingredients = parts,
                    });
                }
            }
        }
        return recipes;
    }
}
