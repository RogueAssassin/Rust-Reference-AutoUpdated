/// <summary>Farm animals: what each gives, the rare named animals, and which of those cross into a new name.</summary>
static class Livestock
{
    public static Dictionary<string, object> Read(GameFiles game, Prefabs prefabs, Items items, GameCode code)
    {
        var found = new Dictionary<string, object>();
        foreach (var asset in game.Behaviours(game.Content, "Rust.Ai.Gen2.LivestockSpecialTable"))
        {
            var table = game.Read(asset);
            found["specials"] = table["Entries.Array"].Children.Select(entry => new
            {
                Name = entry["Name"].AsString,
                Species = entry["Species.Array"].Children
                    .Select(p => game.Follow(asset.File, p) is { } species ? game.Read(species)["m_Name"].AsString : null).Where(n => n is not null).ToArray(),
                Sex = code.EnumName(entry, "Rust.Ai.Gen2.LivestockSpecial", "Sex"),
                Genes = entry["Genes.Array"].Children.Select(g => new
                {
                    Gene = code.EnumName(g, "Rust.Ai.Gen2.ForcedGene", "Gene"), First = code.EnumName(g, "Rust.Ai.Gen2.ForcedGene", "First"), Second = code.EnumName(g, "Rust.Ai.Gen2.ForcedGene", "Second"),
                }).ToArray(),
                Weight = Json.Number(entry["Weight"]),
            }).ToArray();
            found["crosses"] = table["Crosses.Array"].Children
                .Select(c => new { A = c["ParentA"].AsString, B = c["ParentB"].AsString, Name = c["Name"].AsString }).Where(c => c.Name.Length > 0).ToArray();
        }

        string? Item(GameFile from, Node reference) =>
            game.Follow(from, reference) is { } definition ? game.Read(definition)["shortname"].AsString : null;
        var produce = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var path in prefabs.Parts.Keys.Order(StringComparer.Ordinal))
        {
            if (!produce.ContainsKey("Cow") && prefabs.Find(path, "MilkAmount", "MilkCooldown", "MilkDef") is var (cow, milk))
                produce["Cow"] = new { Item = Item(cow.File, milk["MilkDef"]), Amount = milk["MilkAmount"].AsInt, Seconds = Json.Number(milk["MilkCooldown"]) };
            if (!produce.ContainsKey("Sheep") && prefabs.Find(path, "ShearItems.Array", "ShearCooldown") is var (sheep, wool) && wool["ShearItems.Array"].Children.FirstOrDefault() is { } shorn)
                produce["Sheep"] = new { Item = Item(sheep.File, shorn["itemDef"]), Amount = (int)Json.Number(shorn["amount"]), Seconds = Json.Number(wool["ShearCooldown"]) };
            if (!produce.ContainsKey("Chicken") && prefabs.Find(path, "EggDefinition", "EggDropFrequency") is var (hen, egg))
                produce["Chicken"] = new { Item = Item(hen.File, egg["EggDefinition"]), Amount = 1, Seconds = Json.Number(egg["EggDropFrequency"]) };
        }
        if (produce.Count > 0) found["produce"] = produce;

        // What the vendor can put in an offer. Which of these, and how much, is drawn at random for each sale.
        var sales = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var asset in game.Behaviours(game.Content, "Rust.Ai.Gen2.LivestockSaleTable"))
        {
            var table = game.Read(asset);
            sales[table["m_Name"].AsString] = table["Entries.Array"].Children.Select(entry => new
            {
                Item = Item(asset.File, entry["Item"]), Amount = entry["Amount"].AsInt, Cost = Json.Number(entry["Cost"]),
                Threshold = Json.Number(entry["Threshold"]), MaxBudget = Json.Number(entry["MaxBudget"]), Chance = Json.Number(entry["Chance"]),
            }).Where(e => e.Item is not null).ToArray();
        }
        if (sales.Count > 0) found["sales"] = sales;
        return found;
    }
}
