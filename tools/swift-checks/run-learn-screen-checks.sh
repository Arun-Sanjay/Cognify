#!/bin/bash
# LearnScreenChecks: offline checks of the learning screens' pure logic
# (tutor chats' readable maths, the streak heat map, the tutor's practice
# card, the explanation-language words, the window's learning requests).
#
#   tools/swift-checks/run-learn-screen-checks.sh     (exit status 0 = all passed)
#
# Those pieces live in app files that import SwiftUI and reach the rest of
# the app, so unlike run.sh's small programs this one is built from every
# Cognify/*.swift except CognifyApp.swift (the app's @main), the way
# tools/ui-snapshots builds its program, plus LearnScreenChecks.swift.
# Nothing is launched, no window opens, nothing touches the app's data.
#
# swift-markdown: MarkdownMessageView imports Markdown, so the program links
# swift-markdown's objects. Set MD to the `.build` folder of a SwiftPM
# package that depends on swift-markdown (the typecheck's, see AGENTS.md).
# Without MD it uses the snapshot tool's throwaway package in
# ${TMPDIR}/cognify-ui-snapshots-markdown, building it once if it's missing
# (that needs the network the first time).
set -euo pipefail

CHECKS_DIRECTORY="$(cd "$(dirname "$0")" && pwd)"
REPOSITORY_ROOT="$(cd "$CHECKS_DIRECTORY/../.." && pwd)"
DEVELOPER_DIRECTORY="/Applications/Xcode.app/Contents/Developer"
SWIFT_COMPILER="$DEVELOPER_DIRECTORY/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
MACOS_SDK="$DEVELOPER_DIRECTORY/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"

BUILD_DIRECTORY="$(mktemp -d "${TMPDIR:-/tmp}/cognify-learn-screen-checks.XXXXXX")"
trap 'rm -rf "$BUILD_DIRECTORY"' EXIT

# --- swift-markdown (as tools/ui-snapshots/run.sh) ----------------------------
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

# --- the program --------------------------------------------------------------
SOURCE_FILES=()
for app_source_file in "$REPOSITORY_ROOT"/Cognify/*.swift; do
  # CognifyApp.swift holds the app's @main; the check program has its own.
  if [ "$(basename "$app_source_file")" != "CognifyApp.swift" ]; then
    SOURCE_FILES+=("$app_source_file")
  fi
done
SOURCE_FILES+=("$CHECKS_DIRECTORY/LearnScreenChecks.swift")

echo "== LearnScreenChecks (compiling ${#SOURCE_FILES[@]} Swift files)"
"$SWIFT_COMPILER" -parse-as-library \
  -sdk "$MACOS_SDK" -target "$(uname -m)-apple-macos27.0" \
  -swift-version 5 -default-isolation MainActor \
  -enable-upcoming-feature NonisolatedNonsendingByDefault -enable-upcoming-feature InferIsolatedConformances \
  "${MARKDOWN_INCLUDE_FLAGS[@]}" \
  "${SOURCE_FILES[@]}" "${MARKDOWN_OBJECT_FILES[@]}" \
  -o "$BUILD_DIRECTORY/LearnScreenChecks"

"$BUILD_DIRECTORY/LearnScreenChecks"
