/// <summary>What is gathered in the world, what fishing and gambling pay, and the figures of the event vehicles.</summary>
static class Outdoors
{
    static IEnumerable<string> Paths(Prefabs prefabs) => prefabs.Parts.Keys.Order(StringComparer.Ordinal);

    static string? ShortName(GameFiles game, Asset owner, Node definition) =>
        game.Follow(owner.File, definition) is { } asset ? game.Read(asset)["shortname"].AsString : null;

    static SortedDictionary<string, double> Amounts(GameFiles game, Asset owner, params Node[] lists)
    {
        var total = new SortedDictionary<string, double>(StringComparer.Ordinal);
        foreach (var entry in lists.SelectMany(l => l.Children))
            if (ShortName(game, owner, entry["itemDef"]) is { } item)
                total[item] = total.GetValueOrDefault(item) + Json.Number(entry["amount"]);
        return total;
    }

    /// <summary>Ore nodes, logs, trees and pickups that spawn on the map, with the full yield of one.</summary>
    public static Dictionary<string, object> Gathering(GameFiles game, Prefabs prefabs)
    {
        var nodes = new List<object>();
        var pickups = new List<object>();
        foreach (var path in Paths(prefabs).Where(p => p.Contains("/autospawn/")))
        {
            if (prefabs.Find(path, "containedItems.Array", "finishBonus.Array") is var (at, dispenser) && prefabs.Find(path, "startHealth", "baseProtection") is not null)
            {
                var yield = Amounts(game, at, dispenser["containedItems.Array"], dispenser["finishBonus.Array"]);
                if (yield.Count > 0) nodes.Add(new { Prefab = path, Yield = yield });
            }
            else if (prefabs.Find(path, "itemList.Array", "pickupEffect") is var (found, plant))
            {
                var yield = Amounts(game, found, plant["itemList.Array"]);
                if (yield.Count > 0) pickups.Add(new { Prefab = path, Yield = yield, Fixed = plant["suppressGatherRateMultiplier"] is { IsDummy: false } f && f.AsBool });
            }
        }
        return nodes.Count == 0 ? [] : new() { ["nodes"] = nodes, ["pickups"] = pickups };
    }

    /// <summary>The fish a line can catch and their conditions, the big wheel's segments and the slot machine's reels.</summary>
    public static Dictionary<string, object> Odds(GameFiles game, Prefabs prefabs, Items items)
    {
        var fish = new List<object>();
        foreach (var asset in game.Behaviours(game.Items, "ItemModFishable"))
        {
            var mod = game.Read(asset);
            if (!mod["CanBeFished"].AsBool || game.Follow(asset.File, mod["m_GameObject"]) is not { } owner) continue;
            var definition = game.Components(owner.File, game.Read(owner)).FirstOrDefault(c => c.IsScript && game.ClassOf(c) == "ItemDefinition");
            if (definition.File is null) continue;
            fish.Add(new
            {
                Item = game.Read(definition)["shortname"].AsString, Chance = Json.Number(mod["Chance"]), Tag = mod["RequiredTag"].AsInt,
                MinBait = Json.Number(mod["MinimumBaitLevel"]), MaxBait = Json.Number(mod["MaximumBaitLevel"]),
                MinDepth = Json.Number(mod["MinimumWaterDepth"]), MaxDepth = Json.Number(mod["MaximumWaterDepth"]),
            });
        }

        var wheel = new List<int>();
        if (Paths(prefabs).Select(p => prefabs.Find(p, "hitNumbers.Array")).FirstOrDefault(f => f is not null) is var (big, data))
            foreach (var pointer in data["hitNumbers.Array"].Children)
                if (game.Follow(big.File, pointer) is { } hit) wheel.Add(game.Read(hit)["hitType"].AsInt);

        object? slots = null;
        var machine = Paths(prefabs).Where(p => p.EndsWith("/slotmachine.prefab")).Select(p => prefabs.Find(p, "PayoutSettings", "Reel1")).FirstOrDefault(f => f is not null);
        if (machine is var (at, body) && game.Follow(at.File, body["PayoutSettings"]) is { } settings)
        {
            var table = game.Read(settings);
            slots = new
            {
                Cost = Json.Number(table["SpinCost"]["amount"]), Stops = table["TotalStops"].AsInt,
                Faces = table["VirtualFaces.Array"].Children.Select(f => f.AsInt).ToArray(),
                Triples = table["Payouts.Array"].Children.Select(p => new
                {
                    Faces = new[] { p["Result1"].AsInt, p["Result2"].AsInt, p["Result3"].AsInt }, Amount = Json.Number(p["Item"]["amount"]),
                }).ToArray(),
                Singles = table["FacePayouts.Array"].Children.Select(p => new { Face = p["Result"].AsInt, Amount = Json.Number(p["Item"]["amount"]) }).ToArray(),
            };
        }
        return fish.Count == 0 ? [] : new() { ["fish"] = fish, ["wheel"] = wheel, ["slots"] = slots! };
    }

    /// <summary>The patrol helicopter and Bradley: health, armour, weak spots and crates.</summary>
    public static Dictionary<string, object> Events(GameFiles game, Prefabs prefabs, GameCode code)
    {
        var found = new List<object>();
        foreach (var (file, name) in new[] { ("/patrolhelicopter.prefab", "Patrol Helicopter"), ("/bradleyapc.prefab", "Bradley APC") })
        {
            var path = Paths(prefabs).FirstOrDefault(p => p.EndsWith(file) && prefabs.Find(p, "startHealth", "maxCratesToSpawn") is not null);
            if (path is null || prefabs.Find(path, "startHealth", "maxCratesToSpawn") is not var (at, body)) continue;
            found.Add(new
            {
                Name = name, Prefab = path, Health = Json.Number(body["startHealth"]), Crates = body["maxCratesToSpawn"].AsInt,
                Protection = game.Follow(at.File, body["baseProtection"]) is { } armour ? game.Read(armour)["amounts.Array"].Children.Select(Json.Number).ToArray() : null,
                WeakSpots = body["weakspots.Array"] is { IsDummy: false } spots
                    ? spots.Children.Select(s => new { Bone = s["bonenames.Array"].Children.FirstOrDefault()?.AsString, Health = Json.Number(s["maxHealth"]) }).ToArray() : null,
            });
        }
        return found.Count == 0 ? [] : new() { ["vehicles"] = found, ["radiation"] = code.Radiation() };
    }
}
