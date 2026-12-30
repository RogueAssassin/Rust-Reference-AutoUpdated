// Reads Rust's data from the files of a dedicated server and writes it as JSON.
// Usage: RustGameData SERVER_FOLDER OUTPUT_FOLDER [ITEM_NAMES_FOLDER]
using System.Text.Encodings.Web;
using System.Text.Json;

if (args.Length is < 2 or > 3)
{
    Console.Error.WriteLine("Usage: RustGameData SERVER_FOLDER OUTPUT_FOLDER [ITEM_NAMES_FOLDER]");
    return 2;
}
var (server, output) = (args[0], args[1]);
var game = GameFiles.Open(server);
var code = new GameCode(server);
var paths = new Prefabs(game, code);
var items = new Items(server, args.ElementAtOrDefault(2), game, paths, code);
var (prefabs, entities, loot, monuments) = paths.Scan(items);
var (convars, commands) = code.Console();
var recyclers = Recyclers.Read(game, code);
var raid = Raid.Read(game, paths, items);
var arsenal = Extras.Arsenal(game, paths, items);
var industry = Extras.Industry(game, paths, items);
var shops = Extras.Shops(game, paths, items);
// Extra pages only: a build laid out differently leaves one out instead of stopping the whole read.
T Optional<T>(string name, Func<T> read) where T : new()
{
    try { return read(); }
    catch (Exception error) { Console.Error.WriteLine($"{name} could not be read from this build and is left out: {error.Message}"); return new(); }
}
var techtree = Optional("Tech tree", () => TechTrees.Read(game, paths, items));
var vehicles = Optional("Vehicles", () => World.Vehicles(game, paths, items));
var cameras = Optional("Camera codes", () => World.Cameras(game));
var power = Optional("Electricity", () => World.Power(paths, items, game, code));
var recipes = Optional("Recipes", () => World.Recipes(game, paths, items));
var livestock = Optional("Livestock", () => Livestock.Read(game, paths, items, code));
var building = Optional("Building", () => Building.Read(game, paths, items));
var gathering = Optional("Gathering", () => Outdoors.Gathering(game, paths));
var odds = Optional("Odds", () => Outdoors.Odds(game, paths, items));
var events = Optional("Events", () => Outdoors.Events(game, paths, code));
var animals = Optional("Animals", () => Animals.Read(game, paths, items));
var vendors = Optional("Vendors", () => Vendors.Read(game, paths, items));

Directory.CreateDirectory(output);
Save("items", items.All, items.All.Count);
Save("blueprints", items.Blueprints, items.Blueprints.Count);
Save("entities", entities, entities.Count);
Save("prefabs", prefabs, prefabs.Count);
Save("convars", convars, convars.Count);
Save("commands", commands, commands.Count);
Save("loot", loot, loot.Count);
Save("stats", items.Stats, items.Stats.Count);
Save("monuments", monuments, monuments.Count);
Save("recyclers", recyclers, recyclers.Count);
Save("raid", raid, raid.Count);
Save("arsenal", arsenal, arsenal.Count);
Save("industry", industry, industry.Count);
Save("shops", new { machines = shops }, shops.Count);
Save("techtree", new { trees = techtree }, techtree.Count);
Save("vehicles", vehicles, vehicles.Count);
Save("cameras", cameras, cameras.Count);
Save("power", power, power.Count);
Save("recipes", recipes, recipes.Count);
Save("livestock", livestock, livestock.Count);
Save("building", building, building.Count);
Save("gathering", gathering, gathering.Count);
Save("odds", odds, odds.Count);
Save("events", events, events.Count);
Save("animals", animals, animals.Count);
Save("vendors", vendors, vendors.Count);
return 0;

void Save(string name, object value, int count)
{
    File.WriteAllText(Path.Combine(output, name + ".json"), JsonSerializer.Serialize(value, Json.Options) + "\n");
    Console.WriteLine($"{name}: {count}");
}

static class Json
{
    public static readonly JsonSerializerOptions Options = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, MaxDepth = 128 };

    /// <summary>Unity stores 0.1 as 0.10000000149; people want to read 0.1.</summary>
    public static double Round(float value) => Math.Round(double.Parse(value.ToString("R", System.Globalization.CultureInfo.InvariantCulture), System.Globalization.CultureInfo.InvariantCulture), 5);
    public static double Number(Node field) => Round(field.AsFloat);
}
