using System.IO.MemoryMappedFiles;
using AssetsTools.NET;
using AssetsTools.NET.Extra;

/// <summary>Reads the asset bundles of Rust on Unity. They are not compressed, so nothing is unpacked.</summary>
sealed class UnityFiles : GameFiles
{
    sealed class Bundled(AssetsFileInstance instance) : GameFile
    {
        public AssetsFileInstance Instance => instance;
        public override string Name => instance.name;
    }

    sealed class Field(AssetTypeValueField source) : Node
    {
        public override Node this[string path] => new Field(source[path]);
        public override IReadOnlyList<Node> Children => source.Children.Select(c => (Node)new Field(c)).ToArray();
        public override bool IsDummy => source.IsDummy;
        public override string AsString => source.AsString;
        public override int AsInt => source.AsInt;
        public override uint AsUInt => source.AsUInt;
        public override ulong AsULong => source.AsULong;
        public override float AsFloat => source.AsFloat;
        public override bool AsBool => source.AsBool;
        public long Long => source.AsLong;
    }

    readonly AssetsManager manager = new() { UseTemplateFieldCache = true };
    readonly Dictionary<string, Bundled> files = new(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<(string, int), string> scripts = [];
    readonly List<GameFile> scenes = [];
    readonly Bundled items, content;

    public override GameFile Items => items;
    public override GameFile Content => content;
    public override IReadOnlyList<GameFile> Scenes => scenes;

    public UnityFiles(string server)
    {
        List<Bundled> Load(string bundle)
        {
            // Mapped into memory: millions of tiny reads are far too slow as separate file reads.
            var path = Path.Combine(server, "Bundles/shared", bundle + ".bundle");
            var view = MemoryMappedFile.CreateFromFile(path, FileMode.Open, null, 0, MemoryMappedFileAccess.Read)
                .CreateViewStream(0, new FileInfo(path).Length, MemoryMappedFileAccess.Read);
            var file = manager.LoadBundleFile(view, path, false);
            var loaded = new List<Bundled>();
            for (var i = 0; i < file.file.BlockAndDirInfo.DirectoryInfos.Count; i++)
            {
                var name = file.file.BlockAndDirInfo.DirectoryInfos[i].Name;
                if (name.EndsWith(".resS") || name.EndsWith(".resource")) continue;
                if (manager.LoadAssetsFileFromBundle(file, i, false) is not { } assets) continue;
                assets.file.GenerateQuickLookup(); // without it every lookup searches the whole file
                loaded.Add(files[name] = new Bundled(assets));
            }
            return loaded;
        }
        items = Load("items.preload")[0];
        content = Load("content")[0];
        var index = Of(content, content.Instance.file.GetAssetsOfType(AssetClassID.AssetBundle)[0]);
        foreach (var entry in Read(index)["m_Container.Array"].Children)
            if (IsEnglish(entry[0].AsString)) AddEnglish(Read(Follow(content, entry[1]["asset"])!.Value)["m_Script"].AsString);
        scenes.AddRange(Load("assetscenes").Where(f => !f.Name.EndsWith(".sharedAssets")));
    }

    static Asset Of(Bundled file, AssetFileInfo info) => new(file, info.PathId, info.TypeId == (int)AssetClassID.MonoBehaviour);
    static (AssetsFileInstance File, AssetFileInfo Info) Raw(Asset asset)
    {
        var file = ((Bundled)asset.File).Instance;
        return (file, file.file.GetAssetInfo(asset.Id));
    }

    public override Node Read(Asset asset)
    {
        var (file, info) = Raw(asset);
        return new Field(manager.GetBaseField(file, info));
    }

    public override string ClassOf(Asset asset)
    {
        var (file, info) = Raw(asset);
        if (!asset.IsScript) return ((AssetClassID)info.TypeId).ToString();
        var index = info.GetScriptIndex(file.file);
        if (scripts.TryGetValue((file.name, index), out var known)) return known;
        var types = file.file.Metadata.ScriptTypes;
        var name = "";
        if (index < types.Count && Follow((Bundled)asset.File, types[index].FileId, types[index].PathId) is { } script)
        {
            var data = Read(script);
            name = data["m_Namespace"].AsString is { Length: > 0 } space ? $"{space}.{data["m_ClassName"].AsString}" : data["m_ClassName"].AsString;
        }
        return scripts[(file.name, index)] = name;
    }

    public override Asset? Follow(GameFile from, Node pointer) =>
        Follow((Bundled)from, pointer["m_FileID"].AsInt, pointer["m_PathID"] is Field path ? path.Long : 0);

    Asset? Follow(Bundled from, int file, long path)
    {
        if (path == 0) return null;
        var target = from;
        if (file > 0)
        {
            var external = from.Instance.file.Metadata.Externals[file - 1].PathName;
            if (!files.TryGetValue(external[(external.LastIndexOf('/') + 1)..], out target)) return null;
        }
        return target.Instance.file.GetAssetInfo(path) is { } info ? Of(target, info) : null;
    }

    public override IEnumerable<Asset> Behaviours(GameFile file, params string[] classes) =>
        from info in ((Bundled)file).Instance.file.GetAssetsOfType(AssetClassID.MonoBehaviour)
        let asset = Of((Bundled)file, info)
        where classes.Length == 0 || classes.Contains(ClassOf(asset))
        select asset;

    public override IEnumerable<Asset> Components(GameFile file, Node gameObject) =>
        gameObject["m_Component.Array"].Children.Select(c => Follow(file, c["component"])).OfType<Asset>();

    /// <summary>Reads only the name first: there are hundreds of thousands of GameObjects.</summary>
    public override IEnumerable<(string Path, GameFile File, Node Data)> PrefabRoots(GameFile scene)
    {
        var file = (Bundled)scene;
        foreach (var info in file.Instance.file.GetAssetsOfType(AssetClassID.GameObject))
        {
            var reader = file.Instance.file.Reader;
            reader.Position = info.GetAbsoluteByteOffset(file.Instance.file);
            var components = reader.ReadInt32();
            reader.Position += components * 12L + 4; // component pointers, then the layer
            if (reader.ReadInt32() is < 14 or > 400 || reader.ReadInt32() != 0x65737361) continue; // "asse"
            var data = Read(Of(file, info));
            if (data["m_Name"].AsString is var path && path.StartsWith("assets/") && path.EndsWith(".prefab")) yield return (path, scene, data);
        }
    }
}
