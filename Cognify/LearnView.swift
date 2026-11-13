//
//  LearnView.swift
//  Cognify
//
//  Learn: the tutor session (plan §7: the board, voice and practice cards,
//  run by the tutor engine of Phase 5). Until then it's an honest empty
//  state, a way to start a chat in the meantime (chats already explain,
//  draw on a board, guide through apps and play prepared lessons), and an
//  example of what a session will look like, marked Sample.
//

import SwiftUI

struct LearnView: View {
    /// Starts a new chat and shows it (the window's own New Chat).
    let onStartChat: () -> Void
    /// The talk key as the composer names it ("fn", "Right Option").
    let pushToTalkKeyName: String

    var body: some View {
        FullWindowScreenScroll {
            LearnScreenContent(onStartChat: onStartChat, pushToTalkKeyName: pushToTalkKeyName)
        }
    }
}

/// Learn's page as a pure view.
struct LearnScreenContent: View {
    let onStartChat: () -> Void
    /// The talk key's name as the composer says it ("fn", "Right Option").
    var pushToTalkKeyName = "fn"

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Tutor session",
                title: "Learn",
                subtitle: "Sessions with your tutor: it explains on the board as it talks, points at things on your screen, works examples with you, gives hints a step at a time and checks you've got it."
            )
            notReadyCard
            sessionOutlineCard
        }
    }

    private var notReadyCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Coming in Phase 5", systemImageName: "hourglass")
                Text("Your first tutor session comes after the placement test.")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Until then, a chat can already explain anything, draw it on a board, guide you through an app step by step, and play lessons prepared from a subject's materials.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 560, alignment: .leading)
                HStack(spacing: 14) {
                    Button(action: onStartChat) {
                        Label("Start a Chat", systemImage: "square.and.pencil")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .help("A new chat: hold \(pushToTalkKeyName) and talk, or type")
                    Text("or hold \(pushToTalkKeyName) anywhere and talk")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.tertiaryText)
                }
                .padding(.top, 4)
            }
        }
    }

    private var sessionOutlineCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "What a session looks like", isSample: true)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(LearnSampleData.sessionSteps.enumerated()), id: \.offset) { stepIndex, sessionStep in
                        LearnSessionStepRow(
                            stepNumber: stepIndex + 1,
                            step: sessionStep,
                            isLast: stepIndex == LearnSampleData.sessionSteps.count - 1
                        )
                    }
                }
                SampleDataFootnote("An example outline. Sessions arrive in Phase 5, planned from your placement test (Phase 4).")
            }
        }
    }
}

/// One step of the example session: a numbered dot on a thread, what
/// happens, and about how long it takes.
private struct LearnSessionStepRow: View {
    let stepNumber: Int
    let step: LearnSampleData.SessionStep
    let isLast: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 0) {
                Text("\(stepNumber)")
                    .font(CognifyDesign.Typography.metric(size: 12))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .frame(width: 24, height: 24)
                    .background(Circle().fill(CognifyDesign.Palette.selectedFill))
                    .overlay(Circle().strokeBorder(CognifyDesign.Palette.selectedRim, lineWidth: 1))
                if !isLast {
                    Rectangle()
                        .fill(CognifyDesign.Palette.strongHairline)
                        .frame(width: 1)
                        .frame(maxHeight: .infinity)
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Label(step.title, systemImage: step.systemImageName)
                        .font(CognifyDesign.Typography.body.weight(.semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                    Spacer(minLength: 8)
                    Text("\(step.minutes) min")
                        .font(CognifyDesign.Typography.metric(size: 12))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
                Text(step.detail)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, 3)
            .padding(.bottom, isLast ? 0 : 16)
        }
        // As tall as its words: the thread then fills exactly that, rather than reaching for any space offered.
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

/// The example session outline (Sample).
enum LearnSampleData {
    struct SessionStep {
        let title: String
        let detail: String
        let systemImageName: String
        let minutes: Int
    }

    static let sessionSteps = [
        SessionStep(title: "Warm-up", detail: "Three quick reviews of skills that are due.", systemImageName: "arrow.triangle.2.circlepath", minutes: 4),
        SessionStep(title: "New skill: ratios", detail: "Explained on the board as it talks, building on the fractions you know.", systemImageName: "scribble.variable", minutes: 8),
        SessionStep(title: "Practice", detail: "Five questions in the maths field, with hints a step at a time.", systemImageName: "pencil.and.list.clipboard", minutes: 6),
        SessionStep(title: "Recap", detail: "What you learned, in your words, and what comes next.", systemImageName: "checklist", minutes: 2),
    ]
}
