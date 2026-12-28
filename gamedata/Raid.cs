using AssetsTools.NET;

/// <summary>Health and protection of what gets raided, and the damage of what raids it.</summary>
static class Raid
{
    public static Dictionary<string, object> Read(GameFiles game, Prefabs prefabs, Items items)
    {
        double[]? Protection(Asset owner, AssetTypeValueField pointer) => game.Follow(owner.File, pointer) is { } asset
            ? game.Read(asset)["amounts.Array"].Children.Select(Json.Number).ToArray() : null;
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
            if (prefabs.Find(use.Deployable, "startHealth", "baseProtection") is var (entity, combat)
                && Protection(entity, combat["baseProtection"]) is { } protection)
                deployables[item] = new { Health = Json.Number(combat["startHealth"]), Protection = protection };

            var thrown = prefabs.Find(use.Held, "prefabToThrow") is var (_, weapon) ? prefabs.PathOf(weapon["prefabToThrow"]) : null;
            if ((prefabs.Find(thrown, "explosionRadius", "damageTypes") ?? prefabs.Find(use.Projectile, "explosionRadius", "damageTypes")) is var (_, blast))
                explosives[item] = new
                {
                    Damage = Prefabs.Damage(blast["damageTypes"]),
                    DudChance = blast["dudChance"].IsDummy ? 0 : Json.Number(blast["dudChance"]),
                };
            else if (prefabs.Find(use.Projectile, "damageTypes", "penetrationPower") is var (_, bullet))
                {
                var damage = Prefabs.Damage(bullet["damageTypes"]);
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
