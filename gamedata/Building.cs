/// <summary>The building grades and pieces: a piece's health and cost are its grade's, times the piece's own multipliers.</summary>
static class Building
{
    public static Dictionary<string, object> Read(GameFiles game, Prefabs prefabs, Items items)
    {
        var grades = new List<(int Order, object Grade)>();
        foreach (var asset in game.Behaviours(game.Content, "BuildingGrade"))
        {
            var grade = game.Read(asset);
            // The other grades are skins and boat hulls of these.
            if (grade["m_Name"].AsString is not (("twigs" or "wood" or "stone" or "metal" or "toptier") and var name)) continue;
            var cost = grade["baseCost.Array"].Children
                .Select(c => new { Item = game.Follow(asset.File, c["itemDef"]) is { } item ? game.Read(item)["shortname"].AsString : null, Amount = Json.Number(c["amount"]) })
                .Where(c => c.Item is not null).ToArray();
            grades.Add((grade["type"].AsInt, new { Name = name, Health = Json.Number(grade["baseHealth"]), Cost = cost }));
        }
        var blocks = new List<object>();
        foreach (var path in prefabs.Parts.Keys.Where(p => p.Contains("/building core/") && !p.Contains("/mirrored/")).Order(StringComparer.Ordinal))
            if (prefabs.Find(path, "healthMultiplier", "costMultiplier") is var (_, block))
                blocks.Add(new { Prefab = path, Health = Json.Number(block["healthMultiplier"]), Cost = Json.Number(block["costMultiplier"]) });
        if (grades.Count == 0 || blocks.Count == 0) return [];
        return new() { ["grades"] = grades.OrderBy(g => g.Order).Select(g => g.Grade).ToArray(), ["blocks"] = blocks };
    }
}
