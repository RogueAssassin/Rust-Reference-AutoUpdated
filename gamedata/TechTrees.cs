/// <summary>The tech tree of each workbench: its items, how they are connected and where the game draws them.</summary>
static class TechTrees
{
    public static List<object> Read(GameFiles game, Prefabs prefabs, Items items)
    {
        var trees = new SortedDictionary<int, object>();
        foreach (var (_, use) in items.Uses)
        {
            if (prefabs.Find(use.Deployable, "techTrees", "Workbenchlevel") is not var (at, bench)) continue;
            foreach (var pointer in bench["techTrees.Array"].Children)
            {
                if (game.Follow(at.File, pointer) is not { } asset) continue;
                var tree = game.Read(asset);
                // Trees for special game modes are not on an ordinary server.
                if (tree["RequireGameMode"].AsBool) continue;
                var level = tree["techTreeLevel"].AsInt;
                trees[level] = new
                {
                    Level = level,
                    Nodes = tree["nodes.Array"].Children.Select(n =>
                    {
                        var item = items.ShortNameOf(asset.File, n["itemDef"]);
                        return new
                        {
                            Id = n["id"].AsInt, Item = item,
                            Group = item is null && n["groupName"].AsString is { Length: > 0 } name ? name : null,
                            Free = item is not null && items.IsStarter(item),
                            X = Json.Number(n["graphPosition"]["x"]), Y = Json.Number(n["graphPosition"]["y"]),
                            Inputs = n["inputs.Array"].Children.Select(i => i.AsInt).ToArray(),
                            Outputs = n["outputs.Array"].Children.Select(i => i.AsInt).ToArray(),
                        };
                    }).ToArray(),
                };
            }
        }
        return [.. trees.Values];
    }
}
