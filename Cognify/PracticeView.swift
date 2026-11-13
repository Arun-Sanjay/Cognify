//
//  PracticeView.swift
//  Cognify
//
//  Practice: free practice by skill, with maths input (plan §7; practice
//  cards, grading and the maths field are Phase 3). Until then, an honest
//  empty state and two Sample previews: the list by skill, and a practice
//  card answered right (the meaning colours: Mint right, Amber almost, soft
//  red wrong).
//

import SwiftUI

struct PracticeView: View {
    var body: some View {
        FullWindowScreenScroll {
            PracticeScreenContent()
        }
    }
}

/// Practice's page as a pure view (everything on it is sample data).
struct PracticeScreenContent: View {
    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Free practice",
                title: "Practice",
                subtitle: "Pick a skill and practise it: questions at your level, your working in a maths field, hints a step at a time, and grading that checks the maths."
            )
            CognifyCard {
                VStack(alignment: .leading, spacing: 10) {
                    CardTitleLine(title: "Coming in Phase 3", systemImageName: "hourglass")
                    Text("Practice arrives with the learner model and grading.")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                    Text("Each answer becomes evidence for your map, so practice and the map stay in step.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            FullWindowCardRow(minimumCardWidth: 300) {
                skillListCard
                practiceCardPreview
            }
        }
    }

    private var skillListCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Practice by skill", isSample: true)
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(PracticeSampleData.skills, id: \.title) { sampleSkill in
                        PracticeSkillRow(skill: sampleSkill)
                    }
                }
                Spacer(minLength: 0)
                SampleDataFootnote("Example skills. Your own list comes from your map (Phase 2) and practice from Phase 3.")
            }
            .fillsCardHeight()
        }
    }

    private var practiceCardPreview: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "A practice card", isSample: true)
                Text("Solve for x")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
                Text(PracticeSampleData.question)
                    .font(.system(size: 20, weight: .medium, design: .serif))
                    .foregroundStyle(Palette.primaryText)
                // The maths field, as it will look with an answer in it.
                HStack(spacing: 8) {
                    Image(systemName: "function")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Palette.tertiaryText)
                    Text(PracticeSampleData.answer)
                        .font(.system(size: 15, design: .serif))
                        .foregroundStyle(Palette.primaryText)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 12)
                .frame(height: 36)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Palette.surface1))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.correct.opacity(0.5), lineWidth: 1))
                MeaningLabel(.correct, "Right: 3 × 6 − 7 = 11")
                Spacer(minLength: 0)
                SampleDataFootnote("An example card. Practice cards arrive in Phase 3.")
            }
            .fillsCardHeight()
        }
    }
}

/// A skill in the practice list: its name and strand, how much is mastered, and Practise (not yet).
private struct PracticeSkillRow: View {
    let skill: PracticeSampleData.Skill

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(skill.title)
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                Text("\(skill.strand) · \(skill.questionCount) questions")
                    .font(CognifyDesign.Typography.meta.weight(.regular))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
            Spacer(minLength: 8)
            Text(skill.masteredFraction.formatted(.percent.precision(.fractionLength(0))))
                .font(CognifyDesign.Typography.metric(size: 13))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
            Button("Practise") {}
                .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                .disabled(true)
                .accessibilityHint("Available in Phase 3")
        }
        .accessibilityElement(children: .combine)
    }
}

/// The practice previews' example data (Sample).
enum PracticeSampleData {
    struct Skill {
        let title: String
        let strand: String
        let questionCount: Int
        let masteredFraction: Double
    }

    static let skills = [
        Skill(title: "Linear equations", strand: "Algebra", questionCount: 24, masteredFraction: 0.35),
        Skill(title: "Ratios and proportion", strand: "Number", questionCount: 18, masteredFraction: 0.6),
        Skill(title: "Negative numbers", strand: "Number", questionCount: 15, masteredFraction: 0.2),
        Skill(title: "Area and perimeter", strand: "Geometry", questionCount: 20, masteredFraction: 0.75),
    ]

    static let question = "3x − 7 = 11"
    static let answer = "x = 6"
}
