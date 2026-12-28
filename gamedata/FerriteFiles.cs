using System.Buffers.Binary;
using System.Globalization;
using System.Text;
using Mono.Cecil;

/// <summary>
/// Reads the content of Rust on the Ferrite engine: an index of assets (server.fpack), the blocks and blobs
/// they are stored in, and in each asset a table of objects and their fields, named as they were in Unity.
/// The layouts are little-endian structures; only the offsets used here are read.
/// </summary>
sealed class FerriteFiles : GameFiles
{
    public const string Pack = "data/content/server.fpack";

    const uint PackMagic = 0x4B415046, CookedMagic = 0x42414346, TextMagic = 1415074886; // "FPAK", "FCAB"
    const ushort PackVersion = 6;
    const uint OwnFile = uint.MaxValue, InPack = uint.MaxValue - 1, MaxBuckets = 1 << 24;
    enum Kind : ushort { Prefab = 1, Scene = 2, Data = 3, ScriptIndex = 8, Text = 12 }
    enum Value : byte { Null, String, Map, List, Ref, LocalRef, NullRef }

    readonly record struct Entry(UInt128 Guid, long Object, string Hash, long Offset, long Length, Kind Kind, bool Deleted, string Path, uint Block);

    readonly string store;
    readonly byte[] pack;
    readonly List<Entry> entries = [];
    readonly Dictionary<(UInt128, long), int> byId = [];
    readonly Dictionary<UInt128, string> scripts = [];
    readonly Dictionary<string, string> namespaced = [];
    readonly Dictionary<int, Cooked?> loaded = [];
    // Tens of thousands of assets are opened, and all of them at once take gigabytes. Only the latest keep
    // their bytes; an older one is read from disk again when something asks.
    const long CacheLimit = 192 << 20;
    readonly Queue<Cooked> held = new();
    long heldBytes;
    readonly Dictionary<uint, FileStream> blocks = [];
    readonly Root items = new("items"), content = new("content"), scenes = new("prefabs");

    /// <summary>Stands for "search all assets".</summary>
    sealed class Root(string name) : GameFile { public override string Name => name; }

    public override GameFile Items => items;
    public override GameFile Content => content;
    public override IReadOnlyList<GameFile> Scenes => [scenes];

    static int Int(ReadOnlySpan<byte> b, long at) => BinaryPrimitives.ReadInt32LittleEndian(b[(int)at..]);
    static uint UInt(ReadOnlySpan<byte> b, long at) => BinaryPrimitives.ReadUInt32LittleEndian(b[(int)at..]);
    static ushort Short(ReadOnlySpan<byte> b, long at) => BinaryPrimitives.ReadUInt16LittleEndian(b[(int)at..]);
    static long Long(ReadOnlySpan<byte> b, long at) => BinaryPrimitives.ReadInt64LittleEndian(b[(int)at..]);
    static UInt128 Guid(ReadOnlySpan<byte> b, long at) => new((ulong)Long(b, at), (ulong)Long(b, at + 8));

    /// <summary>A string from a table of start offsets followed, elsewhere, by the UTF-8 text.</summary>
    static string Text(ReadOnlySpan<byte> b, long offsets, long data, int index)
    {
        if (index < 0) return "";
        int start = Int(b, offsets + index * 4L), end = Int(b, offsets + index * 4L + 4);
        return Encoding.UTF8.GetString(b.Slice((int)data + start, end - start));
    }

    public FerriteFiles(string server)
    {
        var folder = Path.Combine(server, "data/content");
        store = Path.Combine(folder, "store");
        pack = File.ReadAllBytes(Path.Combine(server, Pack));
        if (UInt(pack, 0) != PackMagic || Short(pack, 4) != PackVersion)
            throw new InvalidDataException("This version of the content pack cannot be read yet.");
        long table = Long(pack, 32), count = Long(pack, 40), offsets = Long(pack, 64), text = Long(pack, 80);
        for (long i = 0; i < count; i++)
        {
            var at = table + i * 120;
            var entry = new Entry(Guid(pack, at), Long(pack, at + 16), Convert.ToHexStringLower(pack.AsSpan((int)at + 24, 32)),
                Long(pack, at + 88), Long(pack, at + 96), (Kind)Short(pack, at + 104), (Short(pack, at + 106) & 1) != 0,
                Text(pack, offsets, text, Int(pack, at + 108)).ToLowerInvariant(), UInt(pack, at + 112));
            entries.Add(entry);
            if (!entry.Deleted && entry.Kind is Kind.Prefab or Kind.Scene or Kind.Data or Kind.Text) byId.TryAdd((entry.Guid, entry.Object), entries.Count - 1);
        }
        ReadScripts();
        ReadNamespaces(Path.Combine(server, "bin/Assembly-CSharp.dll"));
        for (var i = 0; i < entries.Count; i++)
            if (entries[i].Kind == Kind.Text && IsEnglish(entries[i].Path)) AddEnglish(ReadText(entries[i]));
        if (English.Count == 0) throw new InvalidDataException("The English text could not be read.");
    }

    /// <summary>A text file is not a set of objects: a header says where its bytes are.</summary>
    string ReadText(Entry entry) => Blob(entry) is { } b && UInt(b, 0) == TextMagic
        ? Encoding.UTF8.GetString(b, (int)Long(b, 24), (int)Long(b, 32))
        : throw new InvalidDataException($"{entry.Path} could not be read.");

    byte[]? Blob(Entry e)
    {
        var data = new byte[e.Length];
        if (e.Block == InPack) return pack.AsSpan((int)e.Offset, (int)e.Length).ToArray();
        if (e.Block == OwnFile)
        {
            var file = Path.Combine(store, "blobs", e.Hash[..2], e.Hash);
            return File.Exists(file) ? File.ReadAllBytes(file) : null;
        }
        if (e.Block >= MaxBuckets) return null;
        var key = e.Block * 64 + (uint)e.Kind;
        if (!blocks.TryGetValue(key, out var stream))
        {
            var kind = e.Kind switch { Kind.Prefab => "prefab", Kind.Scene => "scene", Kind.Data => "data", Kind.Text => "text", _ => "script-index" };
            var path = Path.Combine(store, kind, e.Block.ToString("D4", CultureInfo.InvariantCulture) + ".fblk");
            if (!File.Exists(path)) return null;
            blocks[key] = stream = File.OpenRead(path);
        }
        stream.Position = e.Offset;
        stream.ReadExactly(data);
        return data;
    }

    /// <summary>Which class each script ID stands for, taken from the script's file name.</summary>
    void ReadScripts()
    {
        foreach (var entry in entries.Where(e => e.Kind == Kind.ScriptIndex && !e.Deleted))
        {
            if (Blob(entry) is not { } b || UInt(b, 0) != CookedMagic) continue;
            long table = Long(b, 24), count = Long(b, 32), offsets = Long(b, 40), text = Long(b, 56);
            for (long i = 0; i < count; i++)
            {
                var at = table + i * 32;
                scripts[Guid(b, at)] = Text(b, offsets, text, Int(b, at + 16));
            }
        }
        if (scripts.Count == 0) throw new InvalidDataException("The list of scripts could not be read.");
    }

    /// <summary>A script's file name lacks the namespace; the game's code has it.</summary>
    void ReadNamespaces(string assembly)
    {
        using var module = ModuleDefinition.ReadModule(assembly);
        foreach (var group in module.Types.GroupBy(t => t.Name))
            if (group.All(t => t.Namespace.Length > 0) && group.Count() == 1) namespaced[group.Key] = group.First().FullName;
    }

    Cooked? Load(int entry)
    {
        if (loaded.TryGetValue(entry, out var known)) return known;
        var file = new Cooked(this, entry);
        return loaded[entry] = file.Open() ? file : null;
    }

    void Hold(Cooked file, long bytes)
    {
        held.Enqueue(file);
        heldBytes += bytes;
        while (heldBytes > CacheLimit && held.Count > 1) heldBytes -= held.Dequeue().Release();
    }

    /// <summary>One asset: its objects, and the values of their fields.</summary>
    sealed class Cooked : GameFile
    {
        readonly FerriteFiles game;
        readonly int entry;
        byte[]? data;
        long objects, links, values, keys, offsets, text, refs, guids;
        Dictionary<long, int>? byFileId;

        public static (Cooked, int) Identify(Node node) => node is Map { Self: >= 0 } map ? (map.File, map.Self) : throw new InvalidOperationException("Not an object.");

        public int Count { get; private set; }
        public override string Name { get; }
        public string Path { get; }

        public Cooked(FerriteFiles game, int entry)
        {
            (this.game, this.entry) = (game, entry);
            Name = entry.ToString(CultureInfo.InvariantCulture);
            Path = game.entries[entry].Path;
        }

        byte[] b => data ?? Fetch() ?? throw new InvalidDataException($"{Path} could no longer be read.");

        public bool Open() => Fetch() is not null;

        byte[]? Fetch()
        {
            if (game.Blob(game.entries[entry]) is not { Length: > 184 } read || UInt(read, 0) != CookedMagic) return null;
            (objects, links, values, keys) = (Long(read, 24), Long(read, 40), Long(read, 56), Long(read, 72));
            (offsets, text, refs, guids) = (Long(read, 88), Long(read, 104), Long(read, 120), Long(read, 136));
            Count = (int)Long(read, 32);
            data = read;
            game.Hold(this, read.Length);
            return read;
        }

        /// <summary>Lets the bytes go and says how many they were.</summary>
        public long Release()
        {
            var length = data?.Length ?? 0;
            (data, byFileId) = (null, null);
            return length;
        }

        long At(int index) => objects + index * 64L;
        public long FileId(int index) => Long(b, At(index));
        public int ClassId(int index) => Int(b, At(index) + 16);
        public string TypeName(int index) => Text(b, offsets, text, Int(b, At(index) + 20));
        public int Flags(int index) => Int(b, At(index) + 24);
        public int Owner(int index) => Int(b, At(index) + 28);
        int[] Links(int first, int count) => Enumerable.Range(first, count).Select(i => Int(b, links + i * 4L)).ToArray();
        public int[] ComponentsOf(int index) => Links(Int(b, At(index) + 36), Int(b, At(index) + 40));
        public int[] ChildrenOf(int index) => Links(Int(b, At(index) + 44), Int(b, At(index) + 48));
        public UInt128? Script(int index) => Int(b, At(index) + 60) is >= 0 and var s ? Guid(b, guids + s * 16L) : null;

        public int? Find(long fileId)
        {
            if (byFileId is null)
            {
                byFileId = [];
                for (var i = 0; i < Count; i++) byFileId.TryAdd(FileId(i), i);
            }
            return byFileId.TryGetValue(fileId, out var found) ? found : null;
        }

        public Node Read(int index) => new Map(this, Int(b, At(index) + 52), Int(b, At(index) + 56), index);

        Node Field(int value)
        {
            var at = values + value * 12L;
            var (kind, a, second) = ((Value)b[at], Int(b, at + 4), Int(b, at + 8));
            return kind switch
            {
                Value.String => new Leaf(Text(b, offsets, text, a)),
                Value.Map => new Map(this, a, second, -1),
                Value.List => new List(Enumerable.Range(a, second).Select(Field).ToArray()),
                Value.Ref => Pointer(a),
                Value.LocalRef => new Reference(this, a, 0, 0),
                _ => new Leaf(""),
            };
        }

        Reference Pointer(int index)
        {
            var at = refs + index * 16L;
            var guid = Int(b, at + 8) is >= 0 and var g ? Guid(b, guids + g * 16L) : default;
            return new Reference(this, -1, guid, Long(b, at));
        }

        /// <summary>The fields of an object or of a structure in one. An object also gets the links Unity kept as fields.</summary>
        sealed class Map(Cooked file, int first, int count, int self) : Node
        {
            public int Self => self;
            public Cooked File => file;

            public override Node this[string path]
            {
                get
                {
                    var dot = path.IndexOf('.');
                    var name = dot < 0 ? path : path[..dot];
                    var found = Child(name);
                    return dot < 0 ? found : found[path[(dot + 1)..]];
                }
            }

            Node Child(string name)
            {
                for (var i = first; i < first + count; i++)
                    if (Int(file.b, file.keys + i * 4L) is >= 0 and var key && Text(file.b, file.offsets, file.text, key) == name) return file.Field(i);
                if (self >= 0 && name == "m_GameObject" && file.Owner(self) is >= 0 and var owner) return new Reference(file, owner, 0, 0);
                // The pack links GameObjects to their parts and children; Unity's walk goes from one Transform to the next.
                if (self >= 0 && name == "m_Children")
                    return new List(file.ChildrenOf(file.Owner(self) is >= 0 and var go ? go : self)
                        .Select(c => file.ComponentsOf(c)).Where(parts => parts.Length > 0)
                        .Select(parts => (Node)new Reference(file, parts[0], 0, 0)).ToArray());
                return Missing.Instance;
            }

            public override IReadOnlyList<Node> Children => Enumerable.Range(first, count).Select(file.Field).ToArray();
            public override bool IsDummy => false;
            public override string AsString => "";
            public override int AsInt => 0;
            public override uint AsUInt => 0;
            public override ulong AsULong => 0;
            public override float AsFloat => 0;
            public override bool AsBool => false;
        }
    }

    /// <summary>A value written as text. A list of whole numbers is written as hex, four bytes each.</summary>
    class Leaf(string value) : Node
    {
        public override Node this[string path] => path == "Array" ? new List(Numbers()) : Missing.Instance;
        public override IReadOnlyList<Node> Children => [];
        public override bool IsDummy => false;
        // Text written over several lines in the editor keeps its last line break here; Unity's build drops it.
        public override string AsString => value.TrimEnd('\r', '\n');
        public override int AsInt => long.TryParse(value, CultureInfo.InvariantCulture, out var n) ? unchecked((int)n) : (int)AsFloat;
        public override uint AsUInt => unchecked((uint)AsInt);
        public override ulong AsULong => ulong.TryParse(value, CultureInfo.InvariantCulture, out var n) ? n : 0;
        public override float AsFloat => float.TryParse(value, CultureInfo.InvariantCulture, out var n) ? n
            : value is "Infinity" or ".inf" ? float.PositiveInfinity : 0;
        public override bool AsBool => value is "1" or "true";

        Node[] Numbers()
        {
            if (value.Length == 0 || value.Length % 8 != 0) return [];
            var bytes = Convert.FromHexString(value);
            return Enumerable.Range(0, bytes.Length / 4).Select(i => (Node)new Leaf(Int(bytes, i * 4L).ToString(CultureInfo.InvariantCulture))).ToArray();
        }
    }

    sealed class List(Node[] items) : Node
    {
        public override Node this[string path] => path == "Array" ? this : Missing.Instance;
        public override IReadOnlyList<Node> Children => items;
        public override bool IsDummy => false;
        public override string AsString => "";
        public override int AsInt => 0;
        public override uint AsUInt => 0;
        public override ulong AsULong => 0;
        public override float AsFloat => 0;
        public override bool AsBool => false;
    }

    sealed class Missing : Leaf
    {
        public static readonly Missing Instance = new();
        Missing() : base("") { }
        public override bool IsDummy => true;
        public override Node this[string path] => this;
    }

    /// <summary>A pointer to an object: one in the same asset, or an asset ID and the object's number in it.</summary>
    sealed class Reference(GameFile from, int local, UInt128 guid, long fileId) : Leaf("")
    {
        public GameFile From => from;
        public int Local => local;
        public UInt128 Target => guid;
        public long Object => fileId;
    }

    public override Node Read(Asset asset) => ((Cooked)asset.File).Read((int)asset.Id);

    static Asset Of(Cooked file, int index) => new(file, index, file.Script(index) is not null);

    public override string ClassOf(Asset asset)
    {
        var (file, index) = ((Cooked)asset.File, (int)asset.Id);
        if (file.Script(index) is not { } script) return file.TypeName(index);
        if (!scripts.TryGetValue(script, out var path)) return "";
        var name = Path.GetFileNameWithoutExtension(path);
        return namespaced.GetValueOrDefault(name, name);
    }

    public override Asset? Follow(GameFile from, Node pointer)
    {
        if (pointer is not Reference target) return null;
        if (target.Local >= 0) return Of((Cooked)target.From, target.Local);
        if (target.Target == default) return null;
        if (!byId.TryGetValue((target.Target, target.Object), out var entry) && !byId.TryGetValue((target.Target, 0), out entry)) return null;
        if (Load(entry) is not { } file) return null;
        if (file.Find(target.Object) is { } index) return Of(file, index);
        return file.Count == 1 ? Of(file, 0) : null;
    }

    public override IEnumerable<Asset> Behaviours(GameFile scope, params string[] classes)
    {
        for (var i = 0; i < entries.Count; i++)
        {
            var e = entries[i];
            // A few items are not in a file named *.item.prefab.
            var wanted = scope == items ? e.Kind == Kind.Prefab : e.Kind == Kind.Data;
            if (!wanted || e.Deleted || Load(i) is not { } file) continue;
            for (var o = 0; o < file.Count; o++)
                if (file.Script(o) is not null && (classes.Length == 0 || classes.Contains(ClassOf(Of(file, o))))) yield return Of(file, o);
        }
    }

    public override IEnumerable<Asset> Components(GameFile file, Node gameObject)
    {
        // Every object node is a Map that knows its own number; its asset is the authority on what hangs off it.
        var (cooked, index) = Cooked.Identify(gameObject);
        return cooked.ComponentsOf(index).Select(c => Of(cooked, c));
    }

    public override IEnumerable<(string Path, GameFile File, Node Data)> PrefabRoots(GameFile scene)
    {
        const int gameObject = 1, root = 0x40;
        for (var i = 0; i < entries.Count; i++)
        {
            var e = entries[i];
            if (e.Kind != Kind.Prefab || e.Deleted || !e.Path.EndsWith(".prefab") || Load(i) is not { } file) continue;
            for (var o = 0; o < file.Count; o++)
                if ((file.Flags(o) & (gameObject | root)) == (gameObject | root))
                {
                    yield return (e.Path, file, file.Read(o));
                    break;
                }
        }
    }
}
