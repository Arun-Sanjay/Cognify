#!/bin/bash
# Makes the welcome tour's sample lesson PDF (SampleLessonPDF.swift draws it):
#
#   tools/sample-lesson/make-sample-lesson.sh [output.pdf]
#
# Without an argument it writes Cognify/SampleLesson/Adding fractions with
# unlike denominators.pdf, the copy the app bundles (project.yml's
# `sources: Cognify` puts it in the app's resources after `xcodegen
# generate`). The program is compiled with Xcode's swiftc (the Command Line
# Tools' swift is broken on this machine) in a throwaway folder; nothing
# goes over the network, and the same macOS gives the same bytes each run.
set -euo pipefail

TOOL_DIRECTORY="$(cd "$(dirname "$0")" && pwd)"
REPOSITORY_ROOT="$(cd "$TOOL_DIRECTORY/../.." && pwd)"
OUTPUT_PATH="${1:-$REPOSITORY_ROOT/Cognify/SampleLesson/Adding fractions with unlike denominators.pdf}"
DEVELOPER_DIRECTORY="/Applications/Xcode.app/Contents/Developer"
SWIFT_COMPILER="$DEVELOPER_DIRECTORY/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
MACOS_SDK="$DEVELOPER_DIRECTORY/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"

BUILD_DIRECTORY="$(mktemp -d "${TMPDIR:-/tmp}/cognify-sample-lesson.XXXXXX")"
trap 'rm -rf "$BUILD_DIRECTORY"' EXIT

"$SWIFT_COMPILER" -parse-as-library \
  -sdk "$MACOS_SDK" -target "$(uname -m)-apple-macos27.0" \
  "$TOOL_DIRECTORY/SampleLessonPDF.swift" -o "$BUILD_DIRECTORY/sample-lesson-pdf"

mkdir -p "$(dirname "$OUTPUT_PATH")"
"$BUILD_DIRECTORY/sample-lesson-pdf" "$OUTPUT_PATH"
