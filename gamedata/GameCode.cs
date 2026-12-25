using System.Globalization;
using AssetsTools.NET;
using Mono.Cecil;
using Mono.Cecil.Cil;

/// <summary>Reads enum names and console commands out of the game's code without running it.</summary>
sealed class GameCode
{
    readonly ModuleDefinition module;
    readonly Dictionary<string, Dictionary<string, object?>> defaults = [];

    public GameCode(string server)
    {
        var folder = Path.Combine(server, "RustDedicated_Data/Managed");
        var resolver = new DefaultAssemblyResolver();
        resolver.AddSearchDirectory(folder);
        module = ModuleDefinition.ReadModule(Path.Combine(folder, "Assembly-CSharp.dll"), new ReaderParameters { AssemblyResolver = resolver });
    }

    public string? EnumName(AssetTypeValueField owner, string type, string field) => EnumName(owner[field].AsInt, type, field);

    /// <summary>The name of an enum value, or null for "None".</summary>
    public string? EnumName(int value, string type, string field)
    {
        var fieldType = module.GetType(type)?.Fields.FirstOrDefault(f => f.Name == field)?.FieldType;
        if (fieldType is ArrayType array) fieldType = array.ElementType;
        if (fieldType is GenericInstanceType list) fieldType = list.GenericArguments[0];
        var name = fieldType?.Resolve()?.Fields.FirstOrDefault(f => f.HasConstant && Convert.ToInt64(f.Constant) == value)?.Name;
        return name is null or "None" ? null : name;
    }

    // ---------- console ----------

    /// <summary>
    /// The game registers every convar and command in one generated method that fills in Command
    /// objects one after another, so reading that method in order gives the complete list.
    /// </summary>
    public (List<object> Convars, List<object> Commands) Console()
    {
        var build = module.GetType("ConsoleGen").Methods.Single(m => m.Name == "Build");
        var convars = new List<object>();
        var commands = new List<object>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        Dictionary<string, object?>? current = null;
        MethodDefinition? lambda = null;
        object? value = null;
        foreach (var i in build.Body.Instructions)
        {
            switch (i.OpCode.Code)
            {
                case Code.Newobj when i.Operand is MethodReference { DeclaringType.Name: "Command" }:
                    current = [];
                    break;
                case Code.Ldftn: lambda = (i.Operand as MethodReference)?.Resolve(); break;
                case Code.Stfld when current is not null && i.Operand is FieldReference { DeclaringType.Name: "Command" } field:
                    current[field.Name] = field.Name is "GetOveride" or "SetOveride" or "Call" ? lambda : value;
                    break;
                case Code.Stelem_Ref when current is not null:
                    Add(current);
                    current = null;
                    break;
                default:
                    if (Constant(i, out var constant)) value = constant;
                    break;
            }
        }
        // The server's list leaves out what only players' games use, but the attributes are still there.
        foreach (var type in module.GetTypes())
        {
            var factory = type.CustomAttributes.FirstOrDefault(a => a.AttributeType.Name == "Factory");
            var parent = (factory?.ConstructorArguments.FirstOrDefault().Value as string ?? type.Name).ToLowerInvariant();
            foreach (var member in type.Fields.Cast<IMemberDefinition>().Concat(type.Properties).Concat(type.Methods))
            {
                if (member.CustomAttributes.FirstOrDefault(a => a.AttributeType.Name is "ServerVar" or "ServerUserVar" or "ClientVar" or "ReplicatedVar" or "RconVar" or "AdminVar") is not { } mark) continue;
                var options = mark.Properties.Concat(mark.Fields).ToDictionary(p => p.Name, p => p.Argument.Value);
                bool On(string name) => options.GetValueOrDefault(name) is true;
                if (On("EditorOnly")) continue;
                var kind = mark.AttributeType.Name;
                var name = $"{parent}.{(options.GetValueOrDefault("Name") as string ?? member.Name).ToLowerInvariant()}";
                if (!seen.Add(name)) continue;
                var getter = (member as PropertyDefinition)?.GetMethod;
                Add(new()
                {
                    ["FullName"] = name, ["Description"] = options.GetValueOrDefault("Help"), ["Default"] = options.GetValueOrDefault("Default"),
                    ["Variable"] = member is MethodDefinition ? 0 : 1, ["Saved"] = On("Saved") ? 1 : 0,
                    ["Client"] = kind is "ClientVar" or "ReplicatedVar" ? 1 : 0, ["Server"] = kind is "ClientVar" ? 0 : 1,
                    ["ServerAdmin"] = kind is "ServerVar" or "ReplicatedVar" ? 1 : 0, ["ServerUser"] = kind is "ServerUserVar" ? 1 : 0,
                    ["RconOnly"] = kind is "RconVar" ? 1 : 0, ["Replicated"] = kind is "ReplicatedVar" ? 1 : 0,
                    ["Field"] = member as FieldDefinition, ["GetOveride"] = getter,
                });
            }
        }
        return (convars, commands);

        void Add(Dictionary<string, object?> c)
        {
            seen.Add((string)c["FullName"]!);
            bool Is(string name) => c.GetValueOrDefault(name) is 1;
            var help = c.GetValueOrDefault("Description") as string;
            var client = Is("Client") || Is("ClientAdmin");
            var server = Is("ServerAdmin") || Is("ServerUser") || Is("Server") || Is("RconOnly") || !client;
            if (!Is("Variable"))
            {
                commands.Add(new { Name = c["FullName"], Help = help ?? "", ServerUser = Is("ServerUser"), Client = client, Server = server });
                return;
            }
            var (type, initial) = c.GetValueOrDefault("Field") is FieldDefinition direct ? (TypeName(direct.FieldType), Initial(direct)) : Variable(c.GetValueOrDefault("GetOveride") as MethodDefinition);
            if ((c.GetValueOrDefault("DefaultValue") ?? c.GetValueOrDefault("Default")) is string text) initial = Parse(text, type);
            convars.Add(new
            {
                Name = c["FullName"], Help = help, Type = type, Saved = Is("Saved"), ServerAdmin = Is("ServerAdmin"), ServerUser = Is("ServerUser"),
                Clientside = client, Serverside = server, DefaultValue = initial, Replicated = Is("Replicated"), RconOnly = Is("RconOnly"),
            });
        }
    }

    static object? Parse(string text, string? type) => type switch
    {
        "bool" => bool.TryParse(text, out var b) ? b : text is "1" ? true : text is "0" ? false : text,
        "string" or null => text,
        _ => double.TryParse(text, CultureInfo.InvariantCulture, out var n) ? n : text,
    };

    /// <summary>The type and starting value of the field or property a convar's getter returns.</summary>
    (string? Type, object? Value) Variable(MethodDefinition? getter)
    {
        for (var depth = 0; getter?.HasBody == true && depth < 4; depth++)
        {
            MethodDefinition? next = null;
            foreach (var i in getter.Body.Instructions)
            {
                if (i.OpCode.Code is Code.Ldsfld or Code.Ldsflda && i.Operand is FieldReference field && !field.DeclaringType.Name.StartsWith('<'))
                    return (TypeName(field.FieldType), Initial(field));
                if (i.OpCode.Code == Code.Call && i.Operand is MethodReference { Name: var name } call && name.StartsWith("get_") && call.DeclaringType.Scope == module)
                { next = call.Resolve(); break; }
            }
            if (next is null) break;
            // A property that is not backed by a field still has a type.
            if (!next.HasBody || !next.Body.Instructions.Any(i => i.OpCode.Code is Code.Ldsfld or Code.Ldsflda)) return (TypeName(next.ReturnType), null);
            getter = next;
        }
        return (null, null);
    }

    static string TypeName(TypeReference type) => type.FullName switch
    {
        "System.Boolean" => "bool", "System.Int32" => "int", "System.Single" => "float", "System.String" => "string",
        "System.Int64" => "long", "System.UInt64" => "ulong", "System.UInt32" => "uint", "System.Double" => "double",
        var other => other,
    };

    object? Initial(FieldReference reference)
    {
        var field = reference.Resolve();
        if (field is null) return null;
        if (field.HasConstant) return field.Constant;
        var owner = field.DeclaringType;
        if (!defaults.TryGetValue(owner.FullName, out var values)) defaults[owner.FullName] = values = StaticValues(owner);
        var value = values.TryGetValue(field.Name, out var known) ? known : field.FieldType.FullName == "System.String" ? null : 0;
        return field.FieldType.FullName switch
        {
            "System.Boolean" => value is int n ? n != 0 : null,
            "System.Single" when value is float f => Json.Round(f),
            _ => value,
        };
    }

    /// <summary>Values a static constructor assigns directly. A calculated one is unknown (null).</summary>
    static Dictionary<string, object?> StaticValues(TypeDefinition type)
    {
        var values = new Dictionary<string, object?>();
        var constructor = type.Methods.FirstOrDefault(m => m.IsConstructor && m.IsStatic);
        if (constructor?.HasBody != true) return values;
        foreach (var i in constructor.Body.Instructions)
        {
            if (i.OpCode.Code != Code.Stsfld || i.Operand is not FieldReference field) continue;
            var source = i.Previous;
            while (source?.OpCode.Code is Code.Conv_I8 or Code.Conv_U8 or Code.Conv_R4 or Code.Conv_R8) source = source.Previous;
            values[field.Name] = source is not null && Constant(source, out var constant) ? constant : null;
        }
        return values;
    }

    static bool Constant(Instruction i, out object? value)
    {
        value = i.OpCode.Code switch
        {
            Code.Ldstr or Code.Ldc_I4 or Code.Ldc_I8 or Code.Ldc_R4 or Code.Ldc_R8 => i.Operand,
            Code.Ldc_I4_S => (int)(sbyte)i.Operand,
            Code.Ldc_I4_M1 => -1,
            >= Code.Ldc_I4_0 and <= Code.Ldc_I4_8 => i.OpCode.Code - Code.Ldc_I4_0,
            _ => null,
        };
        return value is not null || i.OpCode.Code == Code.Ldnull;
    }
}
