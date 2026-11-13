#!/bin/bash
# Offline Swift checks. There is no Swift test target, and xcodebuild from the
# terminal is off limits (it can invalidate Cognify's permission grants), so
# each check program here is compiled together with the app sources it checks
# into a small command-line program, which is run. Nothing is built into the
# app, nothing is launched, nothing goes over the network.
#
#   tools/swift-checks/run.sh        (from anywhere; exit status 0 = all passed)
#
# Uses Xcode's own swiftc (the Command Line Tools' swift is broken on this
# machine) with the app's language settings (Swift 5 mode, main-actor default
# isolation, the same upcoming features), so the sources compile as in Xcode.
set -euo pipefail

CHECKS_DIRECTORY="$(cd "$(dirname "$0")" && pwd)"
REPOSITORY_ROOT="$(cd "$CHECKS_DIRECTORY/../.." && pwd)"
DEVELOPER_DIRECTORY="/Applications/Xcode.app/Contents/Developer"
SWIFT_COMPILER="$DEVELOPER_DIRECTORY/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
MACOS_SDK="$DEVELOPER_DIRECTORY/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"

# The programs are built in a throwaway folder outside the repository.
BUILD_DIRECTORY="$(mktemp -d "${TMPDIR:-/tmp}/cognify-swift-checks.XXXXXX")"
trap 'rm -rf "$BUILD_DIRECTORY"' EXIT

FAILED_CHECK_PROGRAMS=""

# compile_and_run NAME SOURCE…: builds NAME from the sources and runs it.
compile_and_run() {
  local check_program_name="$1"
  shift
  echo "== $check_program_name"
  if ! "$SWIFT_COMPILER" -parse-as-library \
      -sdk "$MACOS_SDK" -target "$(uname -m)-apple-macos27.0" \
      -swift-version 5 -default-isolation MainActor \
      -enable-upcoming-feature NonisolatedNonsendingByDefault -enable-upcoming-feature InferIsolatedConformances \
      "$@" -o "$BUILD_DIRECTORY/$check_program_name"; then
    echo "FAIL  $check_program_name did not compile"
    FAILED_CHECK_PROGRAMS="$FAILED_CHECK_PROGRAMS $check_program_name"
    return 0
  fi
  if ! "$BUILD_DIRECTORY/$check_program_name"; then
    FAILED_CHECK_PROGRAMS="$FAILED_CHECK_PROGRAMS $check_program_name"
  fi
}

# What of a voice reply is spoken: code fences, marker-shaped text, citations.
compile_and_run SpokenReplyTextFilterChecks \
  "$CHECKS_DIRECTORY/SpokenReplyTextFilterChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/SpokenReplyTextFilter.swift"

# The maths answer field's message protocol with its web page.
compile_and_run MathAnswerFieldChecks \
  "$CHECKS_DIRECTORY/MathAnswerFieldChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/MathAnswerFieldProtocol.swift"

# How MathPromptView finds maths in a question (paragraphs, display and inline formulas, Markdown across formulas) and trims a formula's picture to its ink.
compile_and_run MathPromptChecks \
  "$CHECKS_DIRECTORY/MathPromptChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/MathPromptMarkup.swift" \
  "$REPOSITORY_ROOT/Cognify/MathAnswerFieldProtocol.swift"

# The learning protocol's mirrors read what the bridge writes (bridge/test/fixtures/learning/protocol-samples.json).
compile_and_run LearningProtocolChecks \
  "$CHECKS_DIRECTORY/LearningProtocolChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/LearningProtocol.swift"

# On-device speech: locale matching, asset states, transcript drafts and finals.
compile_and_run OnDeviceSpeechChecks \
  "$CHECKS_DIRECTORY/OnDeviceSpeechChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/OnDeviceSpeechSupport.swift"

# The Kannada voice's socket messages, cues and PCM decoding, and the shared sentence splitter (। and ॥).
compile_and_run ElevenLabsDialogueChecks \
  "$CHECKS_DIRECTORY/ElevenLabsDialogueChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/ElevenLabsDialogueMessages.swift" \
  "$REPOSITORY_ROOT/Cognify/SpokenReplyTextFilter.swift"

# The student's language for the voice: Scribe's language, the on-device locale and which voice speaks (Kannada on Text to Dialogue); English when unknown.
compile_and_run VoiceLanguageChoiceChecks \
  "$CHECKS_DIRECTORY/VoiceLanguageChoiceChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/ElevenLabsVoiceLanguage.swift" \
  "$REPOSITORY_ROOT/Cognify/OnDeviceSpeechSupport.swift"

# The widget and reminder snapshot moved forward in time, its file, cognify:// links, the reminder's words and week.
compile_and_run HabitsChecks \
  "$CHECKS_DIRECTORY/HabitsChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/WidgetSnapshot.swift" \
  "$REPOSITORY_ROOT/Cognify/ReminderDigest.swift"

# The welcome tour: steps, launch gate and saved record, permission words, microphone results, talk-key practice, sample lesson, placement offer.
compile_and_run OnboardingChecks \
  "$CHECKS_DIRECTORY/OnboardingChecks.swift" \
  "$REPOSITORY_ROOT/Cognify/OnboardingFlow.swift"

# Learn, Today and the tutor's card: pure logic in SwiftUI files, so it's built from every app source (like the UI snapshots) by its own script; MD as for the snapshots.
echo "== LearnScreenChecks"
if ! "$CHECKS_DIRECTORY/run-learn-screen-checks.sh"; then
  FAILED_CHECK_PROGRAMS="$FAILED_CHECK_PROGRAMS LearnScreenChecks"
fi

echo ""
if [ -n "$FAILED_CHECK_PROGRAMS" ]; then
  echo "Swift checks FAILED:$FAILED_CHECK_PROGRAMS"
  exit 1
fi
echo "All Swift checks passed."
