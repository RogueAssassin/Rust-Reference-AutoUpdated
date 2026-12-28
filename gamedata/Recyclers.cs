/// <summary>What each kind of recycler gives back, from the game's RecyclerConfig asset.</summary>
static class Recyclers
{
    public static Dictionary<string, object> Read(GameFiles game, GameCode code)
    {
        var found = new Dictionary<string, object>();
        foreach (var asset in game.Behaviours(game.Content, "RecyclerConfig"))
            foreach (var entry in game.Read(asset)["recyclerTypeConfigs.Array"].Children)
            {
                var type = code.EnumName(entry, "RecyclerConfig/RecyclerTypeConfig", "recyclerType")!;
                found[type] = new Dictionary<string, object>
                {
                    ["Efficiency"] = Json.Number(entry["efficiency"]),
                    ["Seconds"] = Json.Number(entry["duration"]),
                    ["RequiredPowergridStage"] = entry["requiredPowergridStageToUse"].AsInt,
                    ["EfficiencyPowergridStage"] = entry["efficiencyBuffPowergridStage"].AsInt,
                    ["PowergridEfficiency"] = Json.Number(entry["powergridEfficiency"]),
                };
            }
        if (found.Count == 0) Console.Error.WriteLine("Recycler settings could not be read from this build and are left out.");
        return found;
    }
}
