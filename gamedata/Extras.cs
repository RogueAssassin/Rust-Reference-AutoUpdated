
/// <summary>Weapon and ammo stats, ovens and cooking, building costs, and what the NPC shops sell.</summary>
static class Extras
{
    static readonly (string Label, string Field)[] Modifiers =
    [
        ("Damage", "projectileDamage"), ("Delay", "repeatDelay"), ("Velocity", "projectileVelocity"), ("Magazine", "magazineCapacity"),
        ("Recoil", "recoil"), ("AimCone", "sightAimCone"), ("HipAimCone", "hipAimCone"),
    ];

    public static Dictionary<string, object> Arsenal(GameFiles game, Prefabs prefabs, Items items)
    {
        var weapons = new SortedDictionary<string, object>(StringComparer.Ordinal);
        var ammo = new SortedDictionary<string, object>(StringComparer.Ordinal);
        var mods = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var (item, use) in items.Uses)
        {
            if (prefabs.Find(use.Held, "primaryMagazine", "repeatDelay") is var (_, gun))
                weapons[item] = new
                {
                    Damage = Json.Number(gun["damageScale"]), Delay = Json.Number(gun["repeatDelay"]), Reload = Json.Number(gun["reloadTime"]),
                    PerShell = gun["fractionalReload"].AsBool ? Json.Number(gun["reloadFractionDuration"]) : 0,
                    Magazine = gun["primaryMagazine"]["definition"]["builtInSize"].AsInt,
                    AmmoTypes = gun["primaryMagazine"]["definition"]["ammoTypes"].AsInt,
                    Automatic = gun["automatic"].AsBool, Velocity = Json.Number(gun["projectileVelocityScale"]),
                    AimCone = Json.Number(gun["aimCone"]), HipAimCone = Json.Number(gun["hipAimCone"]),
                };
            else if (prefabs.Find(use.Held, "damageTypes", "repeatDelay", "attackRadius") is var (_, melee))
                weapons[item] = new { Melee = Prefabs.Damage(melee["damageTypes"]), Delay = Json.Number(melee["repeatDelay"]), Reach = Json.Number(melee["maxDistance"]) };

            // Attachments: only what each one changes is kept, as "multiply by Scale, then add Offset".
            if (prefabs.Find(use.Held, "magazineCapacity", "repeatDelay", "projectileDamage") is var (_, attachment))
            {
                var changes = new Dictionary<string, object>();
                foreach (var (label, field) in Modifiers)
                    if (attachment[field] is var change && !change.IsDummy && change["enabled"].AsBool)
                        changes[label] = new { Scale = Json.Number(change["scalar"]), Offset = Json.Number(change["offset"]) };
                if (changes.Count > 0) mods[item] = changes;
            }

            if (use.Ammo is { } mod && mod["ammoType"].AsInt != 0 && prefabs.Find(use.Projectile, "damageTypes") is var (_, shot))
                ammo[item] = new
                {
                    Type = mod["ammoType"].AsInt, Count = mod["numProjectiles"].AsInt, Velocity = Json.Number(mod["projectileVelocity"]),
                    Damage = Prefabs.Damage(shot["damageTypes"]),
                };
        }
        return new() { ["weapons"] = weapons, ["ammo"] = ammo, ["mods"] = mods };
    }

    public static Dictionary<string, object> Industry(GameFiles game, Prefabs prefabs, Items items)
    {
        var ovens = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var (item, use) in items.Uses)
            if (prefabs.Find(use.Deployable, "smeltSpeed", "temperature", "inputSlots") is var (at, oven))
                ovens[item] = new
                {
                    Speed = oven["smeltSpeed"].AsInt, Temperature = oven["temperature"].AsInt, InputSlots = oven["inputSlots"].AsInt,
                    Fuel = items.ShortNameOf(at.File, oven["fuelType"]),
                };

        // External walls and gates pay upkeep on their own crafting cost, times this.
        var walls = new SortedDictionary<string, double>(StringComparer.Ordinal);
        foreach (var (item, use) in items.Uses)
            if (prefabs.Find(use.Deployable, "upkeepMultiplier", "highWall") is var (_, upkeep) && upkeep["highWall"].AsBool)
                walls[item] = Json.Number(upkeep["upkeepMultiplier"]);

        // Block name (wall, foundation...) -> how many times the grade's base cost it takes.
        var blocks = new SortedDictionary<string, double>(StringComparer.Ordinal);
        foreach (var path in prefabs.Parts.Keys)
            if (path.StartsWith("assets/prefabs/building core/") && prefabs.Find(path, "costMultiplier", "healthMultiplier") is var (_, block))
                blocks[Path.GetFileNameWithoutExtension(path)] = Json.Number(block["costMultiplier"]);

        var grades = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var asset in game.Behaviours(game.Content, "BuildingGrade"))
        {
            var grade = game.Read(asset);
            if (grade["m_Name"].AsString is var name && name is "wood" or "stone" or "metal" or "toptier")
                foreach (var cost in grade["baseCost.Array"].Children)
                    if (items.ShortNameOf(asset.File, cost["itemDef"]) is { } part) grades[name] = new { Item = part, Amount = Json.Number(cost["amount"]) };
        }
        return new() { ["ovens"] = ovens, ["cooking"] = items.Cooking, ["blocks"] = blocks, ["grades"] = grades, ["walls"] = walls };
    }

    /// <summary>
    /// NPC vending machines and where they stand. A machine is either part of a monument or a prefab that
    /// spawns in one, so both the monuments and every prefab with a list of orders are read.
    /// </summary>
    public static List<object> Shops(GameFiles game, Prefabs prefabs, Items items)
    {
        var shops = new List<object>();
        foreach (var (path, place, machine) in prefabs.Vendors)
        {
            var data = game.Read(machine);
            var offers = new List<object>();
            var lists = data["vendingOrders"].IsDummy ? [] : new[] { data["vendingOrders"] };
            foreach (var pointer in lists)
            {
                if (game.Follow(machine.File, pointer) is not { } asset) continue;
                foreach (var order in game.Read(asset)["orders.Array"].Children)
                {
                    var sells = items.ShortNameOf(asset.File, order["sellItem"]);
                    var costs = items.ShortNameOf(asset.File, order["currencyItem"]);
                    if (sells is null || costs is null) continue;
                    var random = order["randomDetails"];
                    offers.Add(new
                    {
                        Item = sells, Amount = order["sellItemAmount"].AsInt, Blueprint = order["sellItemAsBP"].AsBool,
                        Currency = costs, Price = order["currencyAmount"].AsInt, CurrencyBlueprint = order["currencyAsBP"].AsBool,
                        Min = random["useRandom"].AsBool ? random["minPrice"].AsInt : 0, Max = random["useRandom"].AsBool ? random["maxPrice"].AsInt : 0,
                    });
                }
            }
            var dynamic = data["BypassDynamicPricing"] is { IsDummy: false } bypass && !bypass.AsBool;
            if (offers.Count > 0) shops.Add(new { Name = data["shopName"].IsDummy ? null : data["shopName"].AsString, Prefab = path, Place = place, Dynamic = dynamic, Offers = offers });
        }
        return shops;
    }
}
