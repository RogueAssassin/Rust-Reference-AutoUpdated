/// <summary>The NPCs you talk to at monuments: what they sell for scrap in their dialogue, and the missions they give.</summary>
static class Vendors
{
    public static List<object> Read(GameFiles game, Prefabs prefabs, Items items)
    {
        var found = new SortedDictionary<string, object>(StringComparer.Ordinal);
        foreach (var (path, place, kind, component) in prefabs.Talkers)
        {
            var data = game.Read(component);
            var sells = new SortedDictionary<string, int>(StringComparer.Ordinal);
            if (!data["conversationResultActions.Array"].IsDummy)
                foreach (var result in data["conversationResultActions.Array"].Children)
                    if (result["scrapCost"].AsInt > 0) sells[result["action"].AsString] = result["scrapCost"].AsInt;
            var missions = new List<object>();
            foreach (var list in new[] { "FallbackMissions.Array", "availableMissions.Array" })
                if (!data[list].IsDummy)
                    foreach (var pointer in data[list].Children)
                        if (game.Follow(component.File, pointer) is { } mission) missions.Add(Mission(game, items, mission));
            var name = data["NPCName"].IsDummy ? null : game.Text(data["NPCName"]);
            // Every monument of a kind has the same people, so each is listed once per place.
            var key = $"{place}|{kind}|{name}|{string.Join(',', sells.Keys)}|{missions.Count}";
            found.TryAdd(key, new { Place = place, Kind = kind, Name = name, Prefab = path, Sells = sells.Select(s => new { Action = s.Key, Scrap = s.Value }).ToList(), Missions = missions });
        }
        return [.. found.Values];
    }

    static object Mission(GameFiles game, Items items, Asset asset)
    {
        var data = game.Read(asset);
        var rewards = new List<List<object>>();
        foreach (var choice in data["defaultRewardChoices.Array"].Children)
        {
            var goods = new List<object>();
            foreach (var reward in choice["rewards.Array"].Children)
                if (items.ShortNameOf(asset.File, reward["Item"]["itemDef"]) is { } item)
                    goods.Add(new { Item = item, Amount = Json.Number(reward["Item"]["amount"]) });
            if (goods.Count > 0) rewards.Add(goods);
        }
        return new
        {
            Name = game.Text(data["missionName"]), Description = game.Text(data["missionDesc"]),
            Minutes = data["timeLimitSeconds"].AsInt / 60, Wait = data["repeatDelaySecondsSuccess"].AsInt / 60, Rewards = rewards,
        };
    }
}
