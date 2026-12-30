/// <summary>The animals and NPCs players fight: health and armour from each prefab, and what an animal's corpse gives.</summary>
static class Animals
{
    // Prefab name, the name players use, group, and the corpse prefab an animal leaves (none for NPCs: their loot is in loot.json).
    static readonly (string Prefab, string Name, string Group, string? Corpse)[] Listed =
    [
        ("bear", "Bear", "Animals", "bear.corpse"), ("polarbear", "Polar bear", "Animals", "polarbear.corpse"), ("wolf2", "Wolf", "Animals", "wolf.corpse"),
        ("boar", "Boar", "Animals", "boar.corpse"), ("stag", "Stag", "Animals", "stag.corpse"), ("tiger", "Tiger", "Animals", "tiger.corpse"), ("panther", "Panther", "Animals", "panther.corpse"),
        ("crocodile", "Crocodile", "Animals", "crocodile.corpse"), ("snake.entity", "Snake", "Animals", "snake.corpse"), ("simpleshark", "Shark", "Animals", "shark.corpse"),
        ("chicken", "Chicken", "Animals", "chicken.corpse"), ("ridablehorse", "Horse", "Animals", "horse.corpse"),
        ("cow", "Cow", "Farm animals", "cow.corpse"), ("bull", "Bull", "Farm animals", "bull.corpse"),
        ("sheep", "Sheep", "Farm animals", "sheep.corpse"),
        ("scientistnpc_roam", "Scientist", "NPCs", null), ("scientistnpc_heavy", "Heavy Scientist", "NPCs", null), ("scientistnpc_oilrig", "Scientist (Oil Rig)", "NPCs", null),
        ("scientistnpc_cargo", "Scientist (Cargo Ship)", "NPCs", null), ("scientistnpc_excavator", "Scientist (Excavator)", "NPCs", null), ("scientistnpc_ch47_gunner", "Chinook Gunner", "NPCs", null),
        ("scientistnpc_bradley", "Scientist (Bradley)", "NPCs", null), ("scientistnpc_bradley_heavy", "Heavy Scientist (Bradley)", "NPCs", null), ("scientistnpc_peacekeeper", "Peacekeeper Scientist", "NPCs", null),
        ("npc_tunneldweller", "Tunnel Dweller", "NPCs", null), ("npc_underwaterdweller", "Underwater Dweller", "NPCs", null), ("npc_bandit_guard", "Bandit Guard", "NPCs", null),
        ("scarecrow", "Scarecrow", "NPCs", null), ("gingerbread_dungeon", "Gingerbread Man", "NPCs", null),
    ];

    public static List<object> Read(GameFiles game, Prefabs prefabs, Items items)
    {
        var byName = new Dictionary<string, string>(StringComparer.Ordinal);
        // The game's own copy first: tutorial and content folders repeat some names.
        foreach (var path in prefabs.Parts.Keys.OrderBy(p => !p.StartsWith("assets/rust.ai/") && !p.Contains("/npc/")).ThenBy(p => p, StringComparer.Ordinal))
            byName.TryAdd(Path.GetFileNameWithoutExtension(path), path);
        var found = new List<object>();
        foreach (var (prefab, name, group, corpse) in Listed)
        {
            if (!byName.TryGetValue(prefab, out var path) || prefabs.Find(path, "startHealth", "baseProtection") is not var (at, body)) continue;
            object[]? harvest = null;
            if (corpse is not null && byName.TryGetValue(corpse, out var remains) && prefabs.Find(remains, "containedItems.Array", "finishBonus.Array") is var (dead, dispenser))
                harvest = [.. new[] { "containedItems.Array", "finishBonus.Array" }.SelectMany(list => dispenser[list].Children)
                    .Select(c => (Item: game.Follow(dead.File, c["itemDef"]) is { } definition ? game.Read(definition)["shortname"].AsString : null, Amount: Json.Number(c["amount"])))
                    .Where(c => c.Item is not null).GroupBy(c => c.Item!).Select(g => (object)new { Item = g.Key, Amount = g.Sum(c => c.Amount) })];
            var protection = game.Follow(at.File, body["baseProtection"]) is { } armour
                ? game.Read(armour)["amounts.Array"].Children.Select(Json.Number).ToArray() : null;
            found.Add(new { Name = name, Group = group, Prefab = path, Health = Json.Number(body["startHealth"]), Protection = protection, Harvest = harvest });
        }
        return found;
    }
}
