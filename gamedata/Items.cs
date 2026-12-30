using System.Text.Json;

/// <summary>Items, blueprints, item stats and loot tables.</summary>
sealed class Items
{
    readonly GameFiles game;
    readonly Prefabs prefabs;
    readonly GameCode code;
    readonly Dictionary<(string, long), Dictionary<string, object?>> byAsset = [];
    readonly Dictionary<(string, long), Dictionary<string, object?>> spawns = [];

    public List<Dictionary<string, object?>> All { get; } = [];
    public List<Dictionary<string, object?>> Blueprints { get; } = [];
    public Dictionary<string, object> Stats { get; } = [];

    /// <summary>The names in Bundles/items are the ones players see; those inside the item objects are often out of date.</summary>
    sealed record Texts(string? Name, string? Description);
    readonly Dictionary<string, Texts> texts = [];

    public Items(string server, string? names, GameFiles game, Prefabs prefabs, GameCode code)
    {
        (this.game, this.prefabs, this.code) = (game, prefabs, code);
        var definitions = game.Behaviours(game.Items, "ItemDefinition").Select(a => (Asset: a, Data: game.Read(a))).ToList();
        foreach (var (asset, data) in definitions)
        {
            var file = Path.Combine(server, "Bundles/items", data["shortname"].AsString + ".json");
            // Rust on Ferrite ships no such files: take the ones an earlier build had.
            if (!File.Exists(file) && names is not null) file = Path.Combine(names, data["shortname"].AsString + ".json");
            if (File.Exists(file)) texts[data["shortname"].AsString] = JsonSerializer.Deserialize<Texts>(File.ReadAllText(file))!;
            byAsset[asset.Key] = Reference(data);
        }
        foreach (var (asset, data) in definitions) Add(asset.File, data);
        AddResearchCosts();
    }

    readonly Dictionary<string, (int Rarity, bool Starter, bool Researchable)> research = [];

    /// <summary>Items every player knows from the start.</summary>
    public bool IsStarter(string shortName) => research.TryGetValue(shortName, out var rule) && rule.Starter;

    public SortedDictionary<string, object> Cooking { get; } = new(StringComparer.Ordinal);

    public string? ShortNameOf(GameFile from, Node pointer) => Item(from, pointer)?["ShortName"] as string;

    /// <summary>The prefabs an item places, is held as and shoots, by shortname.</summary>
    public Dictionary<string, (string? Deployable, string? Held, string? Projectile, Node? Splash, Node? Ammo)> Uses { get; } = [];

    /// <summary>A skin is researched as its base item. Null means a research table refuses it.</summary>
    void AddResearchCosts()
    {
        if (code.ResearchCosts() is not { } costs)
        {
            Console.Error.WriteLine("Research costs could not be read from this build and are left out.");
            return;
        }
        var bases = All.ToDictionary(i => (string)i["ShortName"]!, i => (i["RedirectOf"] as Dictionary<string, object?>)?["ShortName"] as string);
        foreach (var blueprint in Blueprints)
        {
            var name = (string)((Dictionary<string, object?>)blueprint["Item"]!)["ShortName"]!;
            blueprint["ResearchCost"] = !research.TryGetValue(bases[name] ?? name, out var rule) ? null
                : rule.Starter ? costs.Default : rule.Researchable ? costs.ByRarity[rule.Rarity] : null;
        }
    }

    // A few entries hold an untranslated token such as "#clothingmannequin".
    static string? Known(string? text) => text is { Length: > 0 } && text[0] != '#' ? text : null;

    Dictionary<string, object?> Reference(Node d) => new()
    {
        ["Id"] = d["itemid"].AsInt,
        ["ShortName"] = d["shortname"].AsString,
        ["DisplayName"] = Known(texts.GetValueOrDefault(d["shortname"].AsString)?.Name) ?? game.Text(d["displayName"]) ?? d["shortname"].AsString,
    };

    Dictionary<string, object?>? Item(GameFile from, Node pointer) =>
        game.Follow(from, pointer) is { } asset ? byAsset.GetValueOrDefault(asset.Key) : null;

    void Add(GameFile file, Node d)
    {
        var components = game.Components(file, game.Read(game.Follow(file, d["m_GameObject"])!.Value))
            .Where(c => c.IsScript)
            .Select(c => (Class: game.ClassOf(c), Asset: c)).Where(c => c.Class != "ItemDefinition").ToList();
        Node? Mod(string name) =>
            components.FirstOrDefault(c => c.Class == name) is { Class: not null } found ? game.Read(found.Asset) : null;
        object? Prefab(string name) => Mod(name) is { } mod && prefabs.PathOf(mod["entityPrefab"]) is { } path
            ? new { ResourcePath = path, ResourceID = prefabs.IdOf(path) } : null;

        var item = Reference(d);
        var shortName = d["shortname"].AsString;
        item["Description"] = Known(texts.GetValueOrDefault(shortName)?.Description) ?? game.Text(d["displayDescription"]);
        item["Stack"] = d["stackable"].AsInt;
        item["Hidden"] = d["hidden"].AsBool;
        item["Flags"] = d["flags"].AsInt;
        item["Category"] = d["category"].AsInt;
        item["Rarity"] = d["rarity"].AsInt;
        item["RedirectOf"] = Item(file, d["isRedirectOf"]);
        item["SteamDlcItem"] = game.Follow(file, d["steamDlc"]) is { } dlc && game.Read(dlc) is var pack
            ? new { Name = game.Text(pack["dlcName"]), AppId = pack["dlcAppID"].AsInt } : null;
        item["SteamStoreItem"] = game.Follow(file, d["steamItem"]) is { } store && game.Read(store) is var offer
            ? new { Id = offer["id"].AsInt, Name = game.Text(offer["displayName"]) ?? item["DisplayName"], WorkshopId = offer["workshopID"].AsULong } : null;
        item["ItemMods"] = components.Select(c => c.Class).ToArray();
        item["ItemMod_Deployable"] = Prefab("ItemModDeployable");
        item["ItemMod_Entity"] = Prefab("ItemModEntity");
        item["ItemMod_EntityReference"] = Prefab("ItemModEntityReference");
        item["ItemMod_Repair"] = Mod("ItemModRepair") is { } repair ? new
        {
            ConditionLost = Json.Number(repair["conditionLost"]), WorkbenchLvlRequired = repair["workbenchLvlRequired"].AsInt,
            CanUseRepairBench = repair["canUseRepairBench"].AsBool,
        } : null;
        item["ItemMod_Burnable"] = Mod("ItemModBurnable") is { } burn && Item(file, burn["byproductItem"]) is var ash ? new
        {
            FuelAmount = Json.Number(burn["fuelAmount"]), HasByProduct = ash is not null,
            ByproductItemId = ash?["Id"] ?? 0, ByproductItemShortName = ash?["ShortName"] ?? "",
            ByproductAmount = burn["byproductAmount"].AsInt, ByproductChance = Json.Number(burn["byproductChance"]),
        } : null;
        item["ItemMod_Compostable"] = Mod("ItemModCompostable") is { } compost ? new
        {
            TotalFertilizerProduced = Json.Number(compost["TotalFertilizerProduced"]), BaitValue = Json.Number(compost["BaitValue"]),
            MaxBaitStack = compost["MaxBaitStack"].AsInt,
        } : null;
        item["ItemMod_FoodSpoiling"] = Mod("ItemModFoodSpoiling") is { } spoil && Item(file, spoil["SpoilItem"]) is var spoiled ? new
        {
            TotalSpoilTimeHours = Json.Number(spoil["TotalSpoilTimeHours"]),
            SpoilItemId = spoiled?["Id"] ?? 0, SpoilItemShortName = spoiled?["ShortName"] ?? "",
        } : null;
        All.Add(item);
        string? Path(string mod, string field) => Mod(mod) is { } found ? prefabs.PathOf(found[field]) : null;
        Uses[shortName] = (Path("ItemModDeployable", "entityPrefab"), Path("ItemModEntity", "entityPrefab"), Path("ItemModProjectile", "projectileObject") ?? Path("ItemModProjectileSpawn", "projectileObject"),
            Mod("ItemModProjectileRadialDamage"), Mod("ItemModProjectile") ?? Mod("ItemModProjectileSpawn"));
        if (Mod("ItemModCookable") is { } cook && Item(file, cook["becomeOnCooked"]) is { } cooked)
            Cooking[shortName] = new
            {
                Into = cooked["ShortName"], Amount = Json.Number(cook["amountOfBecome"]), Seconds = Json.Number(cook["cookTime"]),
                LowTemp = cook["lowTemp"].AsInt, HighTemp = cook["highTemp"].AsInt,
            };

        var bp = Mod("ItemBlueprint");
        if (bp is not null) research[shortName] = (d["rarity"].AsInt, bp["defaultBlueprint"].AsBool, bp["isResearchable"].AsBool);
        if (bp is not null && bp["userCraftable"].AsBool) Blueprints.Add(new()
        {
            ["Ingredients"] = bp["ingredients.Array"].Children
                .Select(i => new { Item = Item(file, i["itemDef"]), Amount = Json.Number(i["amount"]) }).Where(i => i.Item is not null).ToArray(),
            ["Item"] = byAsset.Values.First(i => (string)i["ShortName"]! == shortName),
            ["UserCraftable"] = bp["userCraftable"].AsBool,
            ["Rarity"] = bp["rarity"].AsInt,
            ["Time"] = Json.Round(CraftTime(d, bp, Mod("ItemModEntity") is not null || Mod("ItemModConsume") is not null
                || Mod("ItemModConsumeChance") is not null || Mod("ItemModWearable") is not null)),
            ["CraftAmount"] = bp["amountToCreate"].AsInt,
            ["ScrapRequired"] = bp["scrapRequired"].AsInt,
            ["ScrapFromRecycle"] = bp["scrapFromRecycle"].AsInt,
            ["WorkbenchLevelRequired"] = bp["workbenchLevelRequired"].AsInt,
            ["RequireUnlockedItem"] = Item(file, bp["RequireUnlockedItem"]),
            ["NeedsSteamItem"] = bp["NeedsSteamItem"].AsBool,
            ["NeedsSteamDLC"] = item["SteamDlcItem"] is not null,
        });

        // Empty and default values are left out to keep the file small.
        var stats = new Dictionary<string, object>();
        var condition = d["condition"];
        if (condition["enabled"].AsBool) stats["condition"] = new
        {
            max = Json.Number(condition["max"]), repairable = condition["repairable"].AsBool,
            found = new[] { Json.Number(condition["foundCondition"]["fractionMin"]), Json.Number(condition["foundCondition"]["fractionMax"]) },
        };
        if (Mod("ItemModWearable") is { } wear && game.Follow(file, wear["protectionProperties"]) is { } armor)
        {
            var amounts = game.Read(armor)["amounts.Array"].Children.Select(Json.Number).ToArray();
            if (amounts.Any(a => a != 0)) stats["protection"] = amounts;
        }
        var food = Mod("ItemModConsumable");
        if (food is null && Mod("ItemModConsume") is { } consume && game.Follow(file, consume["primaryConsumable"]) is { } primary) food = game.Read(primary);
        if (food?["effects.Array"].Children is { Count: > 0 } effects) stats["effects"] = effects.Select(e => new Dictionary<string, object>
        {
            ["type"] = e["type"].AsInt, ["amount"] = Json.Number(e["amount"]), ["time"] = Json.Number(e["time"]),
        }).ToArray();
        // Boosts are an extra: a build that lays them out differently goes without instead of failing the read.
        try
        {
            if (food?["modifiers.Array"] is { IsDummy: false } boosts && boosts.Children.Count > 0) stats["modifiers"] = boosts.Children
                .Select(m => new { type = code.EnumName(m, "ModifierDefintion", "type"), value = Json.Number(m["value"]), duration = Json.Number(m["duration"]) }).ToArray();
        }
        catch (Exception error) { Console.Error.WriteLine($"Boosts of an item could not be read: {error.Message}"); }
        if (Mod("ItemModBackpack") is not null
            && components.FirstOrDefault(c => c.Class.StartsWith("ItemModContainer")) is { Class: not null } bag
            && game.Read(bag.Asset)["capacity"].AsInt is > 0 and var slots) stats["slots"] = slots;
        if (code.EnumName(d, "ItemDefinition", "era") is { } era) stats["era"] = era;
        if (code.EnumName(d, "ItemDefinition", "lootDistributionType") is { } distribution) stats["distribution"] = distribution;
        if (prefabs.PathOf(d["worldModelPrefab"]) is { } model) stats["worldModel"] = model;
        if (d["quickDespawn"].AsBool) stats["quickDespawn"] = true;
        Stats[shortName] = stats;
    }

    /// <summary>
    /// The time the game really takes, as ItemBlueprint.GetCraftTime works it out: the blueprint's own, capped
    /// at 5 seconds, plus 10 a workbench level (at least one) for gear, buildings, traps and unstackable items.
    /// </summary>
    static float CraftTime(Node item, Node blueprint, bool used)
    {
        var time = blueprint["time"].AsFloat;
        if (blueprint["ForceThisCraftTime"] is { IsDummy: false } forced && forced.AsBool) return time;
        var gear = used || item["stackable"].AsInt == 1 || item["category"].AsInt is 1 or 9;
        return MathF.Min(time, 5 + (gear ? Math.Max(blueprint["workbenchLevelRequired"].AsInt, 1) * 10 : 0));
    }

    // ---------- loot, in the shape assets/shared.mjs works the chances out from ----------

    string[] Eras(Node list, string type, string field) =>
        list["Array"].Children.Select(e => code.EnumName(e.AsInt, type, field) ?? "None").ToArray();

    Dictionary<string, object?>? Spawn(GameFile from, Node pointer)
    {
        if (game.Follow(from, pointer) is not { } asset) return null;
        if (spawns.TryGetValue(asset.Key, out var known)) return known;
        var data = game.Read(asset);
        var spawn = spawns[asset.Key] = [];
        spawn["Items"] = data["items.Array"].Children.Select(i => (Data: i, Item: Item(asset.File, i["itemDef"]))).Where(i => i.Item is not null)
            .Select(i => new { ItemId = i.Item!["ShortName"], Amount = Json.Number(i.Data["amount"]), MaxAmount = Json.Number(i.Data["maxAmount"]), IsBp = i.Data["isBP"].AsBool }).ToArray();
        spawn["SubSpawn"] = data["subSpawn.Array"].Children.Select(s => new
        {
            Weight = s["weight"].AsInt, ExtraSpawns = s["extraSpawns"].AsInt,
            RestrictedEras = Eras(s["restrictedEras"], "LootSpawn/Entry", "restrictedEras"), Category = Spawn(asset.File, s["category"]),
        }).ToArray();
        return spawn;
    }

    public object Loot(Asset container)
    {
        var data = game.Read(container);
        return new
        {
            scrap = data["scrapAmount"].AsInt,
            refresh = data["maxSecondsBetweenRefresh"].AsFloat is > 0 and < float.PositiveInfinity
                ? new[] { Json.Number(data["minSecondsBetweenRefresh"]), Json.Number(data["maxSecondsBetweenRefresh"]) } : null,
            max_definitions_to_spawn = data["maxDefinitionsToSpawn"].AsInt,
            loot_spawn_definition_json_blob = Spawn(container.File, data["lootDefinition"]),
            loot_spawn_slots_json_blob = Slots(container.File, data),
        };
    }

    /// <summary>What a killed NPC carries: the same slots as a container, and nothing else.</summary>
    public object Carried(Asset npc) => new
    {
        scrap = 0,
        refresh = (float[]?)null,
        loot_spawn_slots_json_blob = Slots(npc.File, game.Read(npc)),
    };

    object[] Slots(GameFile file, Node data) => data["LootSpawnSlots.Array"].Children.Select(s => (object)new
    {
        Definition = Spawn(file, s["definition"]), NumberToSpawn = s["numberToSpawn"].AsInt,
        Probability = Json.Number(s["probability"]), Eras = Eras(s["eras"], "LootContainer/LootSpawnSlot", "eras"),
    }).ToArray();
}
