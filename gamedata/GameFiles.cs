using System.IO.MemoryMappedFiles;
using System.Text.Json;
using AssetsTools.NET;
using AssetsTools.NET.Extra;

/// <summary>One object inside the game's asset bundles.</summary>
readonly record struct Asset(AssetsFileInstance File, AssetFileInfo Info)
{
    public (string, long) Key => (File.name, Info.PathId);
}

/// <summary>
/// Reads Rust's asset bundles. They are not compressed and describe their own fields, so nothing is
/// unpacked and no game code runs.
/// </summary>
sealed class GameFiles
{
    readonly AssetsManager manager = new() { UseTemplateFieldCache = true };
    readonly Dictionary<string, AssetsFileInstance> files = new(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<(string, int), string> scripts = [];
    readonly Dictionary<string, string> english = [];

    public List<AssetsFileInstance> Scenes { get; } = [];
    public AssetsFileInstance Items { get; }
    public AssetsFileInstance Content { get; }

    public GameFiles(string server)
    {
        List<AssetsFileInstance> Load(string bundle)
        {
            // Mapped into memory: millions of tiny reads are far too slow as separate file reads.
            var path = Path.Combine(server, "Bundles/shared", bundle + ".bundle");
            var view = MemoryMappedFile.CreateFromFile(path, FileMode.Open, null, 0, MemoryMappedFileAccess.Read)
                .CreateViewStream(0, new FileInfo(path).Length, MemoryMappedFileAccess.Read);
            var file = manager.LoadBundleFile(view, path, false);
            var loaded = new List<AssetsFileInstance>();
            for (var i = 0; i < file.file.BlockAndDirInfo.DirectoryInfos.Count; i++)
            {
                var name = file.file.BlockAndDirInfo.DirectoryInfos[i].Name;
                if (name.EndsWith(".resS") || name.EndsWith(".resource")) continue;
                if (manager.LoadAssetsFileFromBundle(file, i, false) is not { } assets) continue;
                assets.file.GenerateQuickLookup(); // without it every lookup searches the whole file
                files[name] = assets;
                loaded.Add(assets);
            }
            return loaded;
        }
        Items = Load("items.preload")[0];
        Content = Load("content")[0];
        foreach (var entry in Read(new Asset(Content, Content.file.GetAssetsOfType(AssetClassID.AssetBundle)[0]))["m_Container.Array"].Children)
        {
            // The names built into items are often out of date; the game itself shows these.
            if (entry[0].AsString is not ("assets/localization/en/engine.json" or "assets/localization/en/engine-generated.json")) continue;
            var text = Read(Follow(Content, entry[1]["asset"])!.Value)["m_Script"].AsString;
            foreach (var (token, value) in JsonSerializer.Deserialize<Dictionary<string, string>>(text)!) english[token] = value;
        }
        Scenes.AddRange(Load("assetscenes").Where(f => !f.name.EndsWith(".sharedAssets")));
    }

    public AssetTypeValueField Read(Asset asset) => manager.GetBaseField(asset.File, asset.Info);

    /// <summary>The C# class of a component, or Unity's own type name.</summary>
    public string ClassOf(Asset asset)
    {
        if (asset.Info.TypeId != (int)AssetClassID.MonoBehaviour) return ((AssetClassID)asset.Info.TypeId).ToString();
        var index = asset.Info.GetScriptIndex(asset.File.file);
        if (scripts.TryGetValue((asset.File.name, index), out var known)) return known;
        var types = asset.File.file.Metadata.ScriptTypes;
        var name = "";
        if (index < types.Count && Follow(asset.File, types[index].FileId, types[index].PathId) is { } script)
        {
            var data = Read(script);
            name = data["m_Namespace"].AsString is { Length: > 0 } space ? $"{space}.{data["m_ClassName"].AsString}" : data["m_ClassName"].AsString;
        }
        return scripts[(asset.File.name, index)] = name;
    }

    public Asset? Follow(AssetsFileInstance from, AssetTypeValueField pointer) =>
        Follow(from, pointer["m_FileID"].AsInt, pointer["m_PathID"].AsLong);

    Asset? Follow(AssetsFileInstance from, int file, long path)
    {
        if (path == 0) return null;
        var target = from;
        if (file > 0)
        {
            var external = from.file.Metadata.Externals[file - 1].PathName;
            if (!files.TryGetValue(external[(external.LastIndexOf('/') + 1)..], out target)) return null;
        }
        return target.file.GetAssetInfo(path) is { } info ? new Asset(target, info) : null;
    }

    public IEnumerable<Asset> Behaviours(AssetsFileInstance file, params string[] classes) =>
        from info in file.file.GetAssetsOfType(AssetClassID.MonoBehaviour)
        let asset = new Asset(file, info)
        where classes.Length == 0 || classes.Contains(ClassOf(asset))
        select asset;

    /// <summary>The components on a GameObject, in the order the game lists them.</summary>
    public IEnumerable<Asset> Components(AssetsFileInstance file, AssetTypeValueField gameObject) =>
        gameObject["m_Component.Array"].Children.Select(c => Follow(file, c["component"])).OfType<Asset>();

    /// <summary>The English text of a phrase, or null when it is empty.</summary>
    public string? Text(AssetTypeValueField phrase) =>
        (english.TryGetValue(phrase["token"].AsString, out var text) ? text : phrase["legacyEnglish"].AsString) is { Length: > 0 } found ? found : null;

    /// <summary>GameObjects named after a prefab file. Reads only the name first: there are hundreds of thousands.</summary>
    public IEnumerable<(string Path, AssetTypeValueField Data)> PrefabRoots(AssetsFileInstance file)
    {
        foreach (var info in file.file.GetAssetsOfType(AssetClassID.GameObject))
        {
            var reader = file.file.Reader;
            reader.Position = info.GetAbsoluteByteOffset(file.file);
            var components = reader.ReadInt32();
            reader.Position += components * 12L + 4; // component pointers, then the layer
            if (reader.ReadInt32() is < 14 or > 400 || reader.ReadInt32() != 0x65737361) continue; // "asse"
            var data = Read(new Asset(file, info));
            if (data["m_Name"].AsString is var path && path.StartsWith("assets/") && path.EndsWith(".prefab")) yield return (path, data);
        }
    }
}
