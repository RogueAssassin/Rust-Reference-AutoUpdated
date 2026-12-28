using AssetsTools.NET;

/// <summary>Health and protection of what gets raided, and the damage of what raids it.</summary>
static class Raid
{
    public static Dictionary<string, object> Read(GameFiles game, Prefabs prefabs, Items items)
    {
        // The first component of a prefab that has all these fields.
        (Asset Asset, AssetTypeValueField Data)? Component(string? path, params string[] fields)
        {
            if (path is null || !prefabs.Parts.TryGetValue(path, out var parts)) return null;
            foreach (var part in parts)
            {
                var data = game.Read(part);
                if (fields.All(f => !data[f].IsDummy)) return (part, data);
            }
            return null;
        }
        double[]? Protection(Asset owner, AssetTypeValueField pointer) => game.Follow(owner.File, pointer) is { } asset
            ? game.Read(asset)["amounts.Array"].Children.Select(Json.Number).ToArray() : null;
        // Damage type number -> amount.
        Dictionary<int, double> Damage(AssetTypeValueField list)
        {
            var total = new Dictionary<int, double>();
            foreach (var entry in list["Array"].Children)
                total[entry["type"].AsInt] = total.GetValueOrDefault(entry["type"].AsInt) + Json.Number(entry["amount"]);
            return total;
        }

        var structures = new List<object>();
        foreach (var asset in game.Behaviours(game.Content, "BuildingGrade"))
        {
            var grade = game.Read(asset);
            // The other grades are skins and boat hulls of these.
            if (grade["m_Name"].AsString is var name && name is "twigs" or "wood" or "stone" or "metal" or "toptier" && Protection(asset, grade["damageProtecton"]) is { } protection)
                structures.Add(new { Name = name, Grade = grade["type"].AsInt, Health = Json.Number(grade["baseHealth"]), Protection = protection });
        }

        var deployables = new SortedDictionary<string, object>(StringComparer.Ordinal);
        var explosives = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var (item, use) in items.Uses)
        {
            if (Component(use.Deployable, "startHealth", "baseProtection") is var (entity, combat)
                && Protection(entity, combat["baseProtection"]) is { } protection)
                deployables[item] = new { Health = Json.Number(combat["startHealth"]), Protection = protection };

            var thrown = Component(use.Held, "prefabToThrow") is var (_, weapon) ? prefabs.PathOf(weapon["prefabToThrow"]) : null;
            if ((Component(thrown, "explosionRadius", "damageTypes") ?? Component(use.Projectile, "explosionRadius", "damageTypes")) is var (_, blast))
                explosives[item] = new
                {
                    Damage = Damage(blast["damageTypes"]),
                    DudChance = blast["dudChance"].IsDummy ? 0 : Json.Number(blast["dudChance"]),
                };
            else if (Component(use.Projectile, "damageTypes", "penetrationPower") is var (_, bullet))
                {
                var damage = Damage(bullet["damageTypes"]);
                // Explosive ammo does most of its work with a small blast where it lands.
                if (use.Splash is { } splash && !splash["ignoreHitObject"].AsBool && !splash["onlyDoors"].AsBool)
                {
                    var type = splash["damage"]["type"].AsInt;
                    damage[type] = damage.GetValueOrDefault(type) + Json.Number(splash["damage"]["amount"]);
                }
                explosives[item] = new { Damage = damage, DudChance = 0d };
            }
        }
        return new() { ["structures"] = structures, ["deployables"] = deployables, ["explosives"] = explosives };
    }
}
