#!/usr/bin/env bash
# Builds the two tools that read the game: ./gamedata/build.sh OUTPUT_FOLDER
#   DepotDownloader  downloads parts of the Rust Dedicated Server from Steam, without an account
#   RustGameData     this folder: reads items, loot, prefabs and so on from those files
# Everything is pinned: .NET by checksum, DepotDownloader by commit, packages by lock file or version.
# The output has its own small copy of .NET, so nothing is installed on the system.
set -euo pipefail

SDK=10.0.405
SDK_X64=04194d97c08e371b9a91fa0617ad23dc6b228d3f7c776201c01af1433d569f95f3f30c88c6617c3bbc70f54eb8b4c4333a8b02bdb3ec80fb684dce54e2a37da5
SDK_ARM64=edd11c67120c01ca567547f5eaf018fbff6dad7f3bf09b2528b81f4e52c99aec931be3a486552578b988937ef3fabf7a097e9d9fdc91473c79503ae3cee8d7bb
DOWNLOADER=c553ef4d60c00a4f5fd16c9fe017f569001589ff # DepotDownloader 3.4.0

fail() { echo "Error: $*" >&2; exit 1; }
[ $# -eq 1 ] || fail "usage: $0 OUTPUT_FOLDER"
SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$1"; OUT="$(cd "$1" && pwd)"
case "$(uname -m)" in x86_64) ARCH=x64 SUM=$SDK_X64 ;; aarch64) ARCH=arm64 SUM=$SDK_ARM64 ;; *) fail "unsupported processor: $(uname -m)" ;; esac

TEMP="$(mktemp -d)"; trap 'rm -rf "$TEMP"' EXIT
export HOME="$TEMP/home" DOTNET_ROOT="$TEMP/sdk" DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
mkdir -p "$HOME" "$DOTNET_ROOT"

echo "Downloading .NET $SDK..."
curl -fsSL --retry 3 "https://builds.dotnet.microsoft.com/dotnet/Sdk/$SDK/dotnet-sdk-$SDK-linux-$ARCH.tar.gz" -o "$TEMP/sdk.tar.gz"
echo "$SUM  $TEMP/sdk.tar.gz" | sha512sum -c --quiet - || fail "the .NET download is damaged."
tar -xzf "$TEMP/sdk.tar.gz" -C "$DOTNET_ROOT" --no-same-owner
rm "$TEMP/sdk.tar.gz"

echo "Building the game file tools..."
git init -q "$TEMP/downloader"
git -C "$TEMP/downloader" fetch -q --depth 1 https://github.com/SteamRE/DepotDownloader.git "$DOWNLOADER"
git -C "$TEMP/downloader" checkout -q FETCH_HEAD
rm -f "$TEMP/downloader/global.json" # asks for an older SDK
mkdir "$TEMP/reader"
cp "$SOURCE"/*.cs "$SOURCE"/*.csproj "$SOURCE/packages.lock.json" "$TEMP/reader/"
# No shared compiler and no reused build processes: they would stay behind for minutes, with files in /tmp.
publish() { "$DOTNET_ROOT/dotnet" publish "$1" -c Release -o "$2" -p:UseAppHost=false -p:DebugType=none -p:UseSharedCompilation=false -nodeReuse:false -v quiet "${@:3}"; }
publish "$TEMP/downloader/DepotDownloader/DepotDownloader.csproj" "$OUT/downloader"
publish "$TEMP/reader/RustGameData.csproj" "$OUT/reader" -p:RestoreLockedMode=true

mkdir -p "$OUT/dotnet/shared"
cp "$DOTNET_ROOT/dotnet" "$OUT/dotnet/"
cp -r "$DOTNET_ROOT/host" "$OUT/dotnet/"
cp -r "$DOTNET_ROOT/shared/Microsoft.NETCore.App" "$OUT/dotnet/shared/"
"$OUT/dotnet/dotnet" "$OUT/downloader/DepotDownloader.dll" -V >/dev/null || fail "DepotDownloader does not start."
# Changes whenever the reader does, so the game files are read again after an upgrade.
cat "$SOURCE"/*.cs "$SOURCE"/*.csproj "$SOURCE/packages.lock.json" "$SOURCE/build.sh" | sha256sum | cut -c1-16 > "$OUT/version"
echo "Game file tools ready."
