using System.Text.Json;

/// <summary>One field of an object in the game files, whichever engine wrote them.</summary>
abstract class Node
{
    /// <summary>A field by name, or a path such as "m_Children.Array". A missing one is a dummy.</summary>
    public abstract Node this[string path] { get; }
    public Node this[int index] => Children[index];
    public abstract IReadOnlyList<Node> Children { get; }
    public abstract bool IsDummy { get; }
    public abstract string AsString { get; }
    public abstract int AsInt { get; }
    public abstract uint AsUInt { get; }
    public abstract ulong AsULong { get; }
    public abstract float AsFloat { get; }
    public abstract bool AsBool { get; }
}

/// <summary>A file that objects point into: an asset file of a Unity bundle, or one Ferrite asset.</summary>
abstract class GameFile
{
    public abstract string Name { get; }
}

/// <summary>One object in the game files. IsScript is true for a component written in C#.</summary>
readonly record struct Asset(GameFile File, long Id, bool IsScript)
{
    public (string, long) Key => (File.Name, Id);
}

/// <summary>Reads Rust's content files. They describe their own fields, so no game code runs.</summary>
abstract class GameFiles
{
    protected readonly Dictionary<string, string> English = [];

    /// <summary>Unity keeps the content in bundles; Rust on the Ferrite engine has one pack and a store.</summary>
    public static GameFiles Open(string server) =>
        File.Exists(Path.Combine(server, FerriteFiles.Pack)) ? new FerriteFiles(server) : new UnityFiles(server);

    /// <summary>Where to look for item definitions.</summary>
    public abstract GameFile Items { get; }
    /// <summary>Where to look for everything else that is not a prefab.</summary>
    public abstract GameFile Content { get; }
    public abstract IReadOnlyList<GameFile> Scenes { get; }

    public abstract Node Read(Asset asset);
    /// <summary>The C# class of a component, or the engine's own type name.</summary>
    public abstract string ClassOf(Asset asset);
    public abstract Asset? Follow(GameFile from, Node pointer);
    public abstract IEnumerable<Asset> Behaviours(GameFile file, params string[] classes);
    /// <summary>The components on a GameObject, in the order the game lists them.</summary>
    public abstract IEnumerable<Asset> Components(GameFile file, Node gameObject);
    /// <summary>GameObjects named after a prefab file, with the file that holds them.</summary>
    public abstract IEnumerable<(string Path, GameFile File, Node Data)> PrefabRoots(GameFile scene);

    /// <summary>The names built into items are often out of date; the game itself shows these.</summary>
    protected static bool IsEnglish(string path) =>
        path is "assets/localization/en/engine.json" or "assets/localization/en/engine-generated.json";

    protected void AddEnglish(string json)
    {
        foreach (var (token, value) in JsonSerializer.Deserialize<Dictionary<string, string>>(json.TrimStart('\uFEFF'))!) English[token] = value;
    }

    /// <summary>The English text of a phrase, or null when it is empty.</summary>
    public string? Text(Node phrase) =>
        (English.TryGetValue(phrase["token"].AsString, out var text) ? text : phrase["legacyEnglish"].AsString) is { Length: > 0 } found ? found : null;
}
