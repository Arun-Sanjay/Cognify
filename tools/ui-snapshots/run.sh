#!/bin/bash
# Offscreen pictures of Cognify's UI: a way to SEE a change without
# xcodebuild (off limits: it can invalidate the app's permission grants) and
# without opening a window on the screen. See README.md.
#
#   tools/ui-snapshots/run.sh <output-dir> [name-filter]
#
# 1. Compiles Cognify/EdgeGlow.metal into a metallib (xcrun metal), so the
#    screen-edge glow can be drawn with the real shader.
# 2. Builds one command-line program from every Cognify/*.swift except
#    CognifyApp.swift (it holds the app's @main), plus this folder's
#    *.swift and Cases/*.swift, with the app's own compiler settings.
# 3. Runs it: each registered case is rendered with SwiftUI's ImageRenderer
#    (offscreen) to <output-dir>/<case>.png at 2x. With a name filter, only
#    cases whose name starts with it (island-, window-subject). The PNG
#    paths are printed, one per line.
#
# Nothing is launched, no window opens, the app's data and permissions are
# untouched. The program is built in a throwaway folder.
#
# swift-markdown: MarkdownMessageView imports Markdown, so the program links
# swift-markdown's object files. Set MD to the `.build` folder of a SwiftPM
# package that depends on swift-markdown (the one the typecheck in AGENTS.md
# uses). Without MD, a throwaway package is built once in
# ${TMPDIR}/cognify-ui-snapshots-markdown (the first time needs the network).
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "usage: $0 <output-dir> [name-filter]" >&2
  exit 2
fi
OUTPUT_DIRECTORY="$1"
NAME_FILTER="${2:-}"

SNAPSHOTS_DIRECTORY="$(cd "$(dirname "$0")" && pwd)"
REPOSITORY_ROOT="$(cd "$SNAPSHOTS_DIRECTORY/../.." && pwd)"
DEVELOPER_DIRECTORY="/Applications/Xcode.app/Contents/Developer"
SWIFT_COMPILER="$DEVELOPER_DIRECTORY/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
MACOS_SDK="$DEVELOPER_DIRECTORY/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"
TARGET="$(uname -m)-apple-macos27.0"

BUILD_DIRECTORY="$(mktemp -d "${TMPDIR:-/tmp}/cognify-ui-snapshots.XXXXXX")"
trap 'rm -rf "$BUILD_DIRECTORY"' EXIT

# --- swift-markdown -----------------------------------------------------------
MARKDOWN_BUILD_DIRECTORY="${MD:-}"
if [ -z "$MARKDOWN_BUILD_DIRECTORY" ]; then
  MARKDOWN_PACKAGE_DIRECTORY="${TMPDIR:-/tmp}/cognify-ui-snapshots-markdown"
  MARKDOWN_BUILD_DIRECTORY="$MARKDOWN_PACKAGE_DIRECTORY/.build"
  if [ ! -d "$MARKDOWN_BUILD_DIRECTORY/debug" ]; then
    echo "== building swift-markdown once in $MARKDOWN_PACKAGE_DIRECTORY (set MD to reuse another build)" >&2
    mkdir -p "$MARKDOWN_PACKAGE_DIRECTORY/Sources/MarkdownDependency"
    cat > "$MARKDOWN_PACKAGE_DIRECTORY/Package.swift" <<'PACKAGE'
// swift-tools-version:5.9
import PackageDescription
let package = Package(
  name: "MarkdownDependency",
  platforms: [.macOS(.v14)],
  dependencies: [.package(url: "https://github.com/swiftlang/swift-markdown", from: "0.9.0")],
  targets: [.target(name: "MarkdownDependency", dependencies: [.product(name: "Markdown", package: "swift-markdown")])]
)
PACKAGE
    echo "import Markdown" > "$MARKDOWN_PACKAGE_DIRECTORY/Sources/MarkdownDependency/MarkdownDependency.swift"
    # The Command Line Tools' swift is broken on this machine; use Xcode's.
    (cd "$MARKDOWN_PACKAGE_DIRECTORY" && DEVELOPER_DIR="$DEVELOPER_DIRECTORY" xcrun swift build >&2)
  fi
fi
MARKDOWN_PRODUCTS="$MARKDOWN_BUILD_DIRECTORY/debug"
MARKDOWN_CHECKOUTS="$MARKDOWN_BUILD_DIRECTORY/checkouts"
MARKDOWN_INCLUDE_FLAGS=(
  -I "$MARKDOWN_PRODUCTS"
  -I "$MARKDOWN_CHECKOUTS/swift-cmark/src/include"
  -I "$MARKDOWN_CHECKOUTS/swift-cmark/extensions/include"
  -I "$MARKDOWN_CHECKOUTS/swift-markdown/Sources/CAtomic/include"
)
if [ -d "$MARKDOWN_PRODUCTS/Modules" ]; then
  MARKDOWN_INCLUDE_FLAGS+=(-I "$MARKDOWN_PRODUCTS/Modules")
fi
# Swift Build (Xcode's swift build) leaves one merged object per target;
# the older native build system leaves a folder of objects per target.
MARKDOWN_OBJECT_FILES=()
for markdown_target in Markdown cmark-gfm cmark-gfm-extensions CAtomic; do
  if [ -f "$MARKDOWN_PRODUCTS/$markdown_target.o" ]; then
    MARKDOWN_OBJECT_FILES+=("$MARKDOWN_PRODUCTS/$markdown_target.o")
  elif [ -d "$MARKDOWN_PRODUCTS/$markdown_target.build" ]; then
    while IFS= read -r object_file; do
      MARKDOWN_OBJECT_FILES+=("$object_file")
    done < <(find "$MARKDOWN_PRODUCTS/$markdown_target.build" -name '*.o')
  else
    echo "Couldn't find swift-markdown's $markdown_target objects in $MARKDOWN_PRODUCTS" >&2
    exit 1
  fi
done

# --- the edge-glow shader -----------------------------------------------------
SHADER_LIBRARY="$BUILD_DIRECTORY/EdgeGlow.metallib"
if xcrun -sdk macosx metal -c "$REPOSITORY_ROOT/Cognify/EdgeGlow.metal" -o "$BUILD_DIRECTORY/EdgeGlow.air" \
    && xcrun -sdk macosx metallib "$BUILD_DIRECTORY/EdgeGlow.air" -o "$SHADER_LIBRARY"; then
  :
else
  echo "Couldn't compile Cognify/EdgeGlow.metal (is the Metal toolchain installed?); edge-glow cases will show a note." >&2
  SHADER_LIBRARY=""
fi

# --- the program --------------------------------------------------------------
SOURCE_FILES=()
for app_source_file in "$REPOSITORY_ROOT"/Cognify/*.swift; do
  # CognifyApp.swift holds the app's @main; the snapshot runner has its own.
  if [ "$(basename "$app_source_file")" != "CognifyApp.swift" ]; then
    SOURCE_FILES+=("$app_source_file")
  fi
done
SOURCE_FILES+=("$SNAPSHOTS_DIRECTORY"/*.swift "$SNAPSHOTS_DIRECTORY"/Cases/*.swift)

echo "== compiling ${#SOURCE_FILES[@]} Swift files" >&2
"$SWIFT_COMPILER" -parse-as-library \
  -sdk "$MACOS_SDK" -target "$TARGET" \
  -swift-version 5 -default-isolation MainActor \
  -enable-upcoming-feature NonisolatedNonsendingByDefault -enable-upcoming-feature InferIsolatedConformances \
  "${MARKDOWN_INCLUDE_FLAGS[@]}" \
  "${SOURCE_FILES[@]}" "${MARKDOWN_OBJECT_FILES[@]}" \
  -o "$BUILD_DIRECTORY/cognify-ui-snapshots"

echo "== rendering to $OUTPUT_DIRECTORY" >&2
COGNIFY_SNAPSHOT_SHADER_LIBRARY="$SHADER_LIBRARY" \
  "$BUILD_DIRECTORY/cognify-ui-snapshots" "$OUTPUT_DIRECTORY" ${NAME_FILTER:+"$NAME_FILTER"}
