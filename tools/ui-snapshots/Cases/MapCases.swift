//
//  MapCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for the knowledge map (swift-map): the overview, a skill
//  pointed at, a zoomed cluster, a selected skill (panel under the cluster
//  at the window's default width, beside it when wide), search, the list
//  view, the honest states (not placed yet, a placement part-way, the
//  graph still being written, missing, loading), Reduce Motion, and the
//  real graph/build/graph.json at full scale.
//
//  The sample cases draw LearningSampleData through LearningController's
//  sample scenarios. The real-graph cases read graph/build/graph.json
//  (read-only) and turn its compiled records into LearningGraphView the
//  way the bridge's graph_get does; one of them adds a made-up student
//  (Sample-badged) to see the colours at scale. Without the file, those
//  cases draw a note instead.
//

import SwiftUI

func mapSnapshotCases() -> [UISnapshotCase] {
    // The window's default detail pane is about 740 wide; 1240 is a wide window.
    let defaultWidth: CGFloat = 740
    let wideWidth: CGFloat = 1240
    let placed = KnowledgeMapScreenState.sample(.placed)
    func forecast(probability: Double, isConfident: Bool) -> KnowledgeMapScreenState {
        var screen = placed
        screen.skillForecast = SkillForecast(skillId: "CALC.DIFF.POWER-RULE", probability: probability, isConfident: isConfident, answersUsed: 34, trainedOn: "simulated students")
        return screen
    }
    return [
        UISnapshotCase("map-overview", size: CGSize(width: defaultWidth, height: 1020)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: placed, fixedTime: 0.8, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-overview-pointing", size: CGSize(width: defaultWidth, height: 1020)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(highlightedSkillID: "ALG.QUAD.FORMULA"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-overview-reduce-motion", size: CGSize(width: defaultWidth, height: 1020)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: placed, reduceMotion: true, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-cluster", size: CGSize(width: defaultWidth, height: 1060)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(zoomedClusterID: "ALG.QUAD"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-skill-selected", size: CGSize(width: defaultWidth, height: 1720)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(zoomedClusterID: "ALG.QUAD", selectedSkillID: "ALG.QUAD.FORMULA"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-skill-selected-wide", size: CGSize(width: wideWidth, height: 1240)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(zoomedClusterID: "CALC.DIFF", selectedSkillID: "CALC.DIFF.POWER-RULE"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-skill-forecast", size: CGSize(width: wideWidth, height: 1240)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: forecast(probability: 0.71, isConfident: true),
                    initialViewState: KnowledgeMapViewState(zoomedClusterID: "CALC.DIFF", selectedSkillID: "CALC.DIFF.POWER-RULE"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-skill-forecast-unsure", size: CGSize(width: wideWidth, height: 1240)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: forecast(probability: 0.52, isConfident: false),
                    initialViewState: KnowledgeMapViewState(zoomedClusterID: "CALC.DIFF", selectedSkillID: "CALC.DIFF.POWER-RULE"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-skill-mastered", size: CGSize(width: wideWidth, height: 1100)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(zoomedClusterID: "TRIG.RATIOS", selectedSkillID: "TRIG.RATIOS.STANDARD"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-search", size: CGSize(width: defaultWidth, height: 1340)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(searchText: "equation"),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-list", size: CGSize(width: defaultWidth, height: 1240)) {
            MapScreenPage {
                KnowledgeMapScreenContent(
                    screen: placed,
                    initialViewState: KnowledgeMapViewState(displayMode: .list, expandedStrandIDs: ["ALG"]),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        UISnapshotCase("map-not-placed", size: CGSize(width: defaultWidth, height: 1100)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: .sample(.newStudent), fixedTime: 0.8, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-placement-part-way", size: CGSize(width: defaultWidth, height: 1100)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: MapSnapshotData.placementPartWay, fixedTime: 0.8, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-graph-building", size: CGSize(width: defaultWidth, height: 420)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: .sample(.graphBuilding), fixedTime: 0.8, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-graph-missing", size: CGSize(width: defaultWidth, height: 420)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: MapSnapshotData.graphMissing, fixedTime: 0.8, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-loading", size: CGSize(width: defaultWidth, height: 420)) {
            MapScreenPage { KnowledgeMapScreenContent(screen: KnowledgeMapScreenState(graphStatus: nil), fixedTime: 0.8, drawsSearchFieldAsStandIn: true) }
        },
        UISnapshotCase("map-real-graph", size: CGSize(width: defaultWidth, height: 2000)) {
            MapRealGraphCase { graph in
                KnowledgeMapScreenContent(screen: MapSnapshotData.realGraphScreen(graph, withSampleStudent: false), fixedTime: 0.8, drawsSearchFieldAsStandIn: true)
            }
        },
        UISnapshotCase("map-real-graph-sample-student", size: CGSize(width: defaultWidth, height: 2000)) {
            MapRealGraphCase { graph in
                KnowledgeMapScreenContent(
                    screen: MapSnapshotData.realGraphScreen(graph, withSampleStudent: true),
                    initialViewState: KnowledgeMapViewState(highlightedSkillID: MapSnapshotData.realGraphPointedSkillID(graph)),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
        // The window at its narrowest (760 wide with the sidebar showing) leaves the Map about 490.
        UISnapshotCase("map-real-graph-narrow", size: CGSize(width: 490, height: 2600)) {
            MapRealGraphCase { graph in
                KnowledgeMapScreenContent(screen: MapSnapshotData.realGraphScreen(graph, withSampleStudent: true), fixedTime: 0.8, drawsSearchFieldAsStandIn: true)
            }
        },
        UISnapshotCase("map-real-graph-wide", size: CGSize(width: wideWidth, height: 1700)) {
            MapRealGraphCase { graph in
                KnowledgeMapScreenContent(screen: MapSnapshotData.realGraphScreen(graph, withSampleStudent: true), fixedTime: 0.8, drawsSearchFieldAsStandIn: true)
            }
        },
        UISnapshotCase("map-real-graph-cluster", size: CGSize(width: defaultWidth, height: 1900)) {
            MapRealGraphCase { graph in
                let busiestClusterID = MapSnapshotData.busiestClusterID(graph)
                KnowledgeMapScreenContent(
                    screen: MapSnapshotData.realGraphScreen(graph, withSampleStudent: true),
                    initialViewState: KnowledgeMapViewState(
                        zoomedClusterID: busiestClusterID,
                        selectedSkillID: graph.cluster(withID: busiestClusterID ?? "")?.skillIds.last
                    ),
                    fixedTime: 0.8,
                    drawsSearchFieldAsStandIn: true
                )
            }
        },
    ]
}

// MARK: - Page Frame

/// The Map's content with its page's margins and column (KnowledgeMapScrollPage), at its own height.
private struct MapScreenPage<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: KnowledgeMapScreenMetrics.maximumContentWidth, alignment: .leading)
            .padding(.horizontal, FullWindowScreenMetrics.horizontalMargin)
            .padding(.top, 20)
            .padding(.bottom, 36)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .tint(CognifyDesign.Palette.accent)
    }
}

/// A case drawn from the real graph, or a note saying why it couldn't be.
private struct MapRealGraphCase<Content: View>: View {
    @ViewBuilder let content: (LearningGraphView) -> Content

    var body: some View {
        switch MapSnapshotData.realGraph {
        case .success(let graph):
            MapScreenPage { content(graph) }
        case .failure(let problem):
            Text("No real graph to draw: \(problem.description)")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .padding(40)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

// MARK: - Data

private enum MapSnapshotData {
    static let graphMissing = KnowledgeMapScreenState(
        graphStatus: LearningGraphStatus(status: .missing, contentHash: nil, graphVersion: nil, counts: nil, fileModifiedAt: nil, loadedAt: nil, message: nil)
    )

    /// Enrolled, six questions into the placement test: no statuses yet.
    static let placementPartWay: KnowledgeMapScreenState = {
        var screen = KnowledgeMapScreenState.sample(.placed)
        guard var learner = screen.learner else { return screen }
        learner.latestPlacement = PlacementOverview(placementId: "placement-sample", status: .inProgress, startedAt: "2026-11-13T08:40:00.000Z", finishedAt: nil, answeredCount: 6, aboutTotal: 30)
        learner.skills = learner.skills.map { skillState in
            var skillState = skillState
            skillState.directAttempts = 0
            skillState.unaidedAttempts = 0
            return skillState
        }
        screen.learner = learner
        return screen
    }()

    struct Problem: Error, CustomStringConvertible {
        let description: String
    }

    /// graph/build/graph.json as the app would get it from graph_get.
    static let realGraph: Result<LearningGraphView, Problem> = {
        let repositoryRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let graphFile = repositoryRoot.appendingPathComponent("graph/build/graph.json")
        guard let data = try? Data(contentsOf: graphFile) else {
            return .failure(Problem(description: "\(graphFile.path) isn't there."))
        }
        do {
            let compiled = try JSONDecoder().decode(CompiledGraph.self, from: data)
            return .success(compiled.learningGraphView)
        } catch {
            return .failure(Problem(description: "\(graphFile.path) didn't decode: \(error)"))
        }
    }()

    /// The real graph as the bridge reports it while the authors write it: readable, no routes yet.
    static func realGraphScreen(_ graph: LearningGraphView, withSampleStudent: Bool) -> KnowledgeMapScreenState {
        let status = LearningGraphStatus(
            status: graph.routes.isEmpty ? .building : .ready,
            contentHash: graph.contentHash,
            graphVersion: graph.graphVersion,
            counts: LearningGraphCounts(strands: graph.strands.count, clusters: graph.clusters.count, skills: graph.skills.count, stubs: graph.skills.filter(\.isStub).count, edges: graph.edges.count, items: graph.skills.reduce(0) { $0 + $1.itemCount }, routes: graph.routes.count),
            fileModifiedAt: nil,
            loadedAt: nil,
            message: graph.routes.isEmpty ? "Cognify's maths map is still being written. Placement and practice open once it's ready." : nil
        )
        return KnowledgeMapScreenState(
            graphStatus: withSampleStudent ? LearningSampleData.graphStatus : status,
            graph: graph,
            learner: withSampleStudent ? sampleLearner(on: graph) : nil,
            isShowingSampleData: withSampleStudent
        )
    }

    /// A made-up lateral-entry student over the real graph, deterministic by skill id:
    /// school maths mostly known with some gaps from classes 8 to 10, class 11 and 12
    /// patchy, BE semesters new (the goals). Ready skills follow from the real edges.
    static func sampleLearner(on graph: LearningGraphView) -> LearnerState {
        func spread(_ skillID: String) -> Int {
            skillID.unicodeScalars.reduce(5381) { ($0 &* 33 &+ Int($1.value)) & 0x7FFF_FFFF }
        }
        var statusByID: [String: LearnerSkillStatus] = [:]
        for skill in graph.skills {
            let value = spread(skill.skillId)
            switch skill.grade {
            case ..<8: statusByID[skill.skillId] = value % 3 == 0 ? .known : .mastered
            case 8...10: statusByID[skill.skillId] = value % 5 == 0 ? .unknown : (value % 4 == 0 ? .due : (value % 3 == 0 ? .known : .mastered))
            case 11...12: statusByID[skill.skillId] = value % 3 == 0 ? .known : (value % 7 == 0 ? .learning : (value % 2 == 0 ? .uncertain : .unknown))
            default: statusByID[skill.skillId] = .unknown
            }
        }
        var prerequisites: [String: [String]] = [:]
        for edge in graph.edges where edge.strength == .essential {
            prerequisites[edge.skillId, default: []].append(edge.prerequisiteSkillId)
        }
        let inPlace: Set<LearnerSkillStatus> = [.known, .mastered, .due]
        for skill in graph.skills where statusByID[skill.skillId] == .unknown || statusByID[skill.skillId] == .uncertain {
            let required = prerequisites[skill.skillId] ?? []
            if !required.isEmpty, required.allSatisfy({ inPlace.contains(statusByID[$0] ?? .unknown) }) {
                statusByID[skill.skillId] = .ready
            }
        }
        let skills = graph.skills.map { skill in
            let status = statusByID[skill.skillId] ?? .unknown
            return LearnerSkillState(
                skillId: skill.skillId,
                probability: status == .unknown ? 0.12 : (inPlace.contains(status) ? 0.93 : 0.5),
                status: status,
                knowledge: inPlace.contains(status) ? .known : (status == .unknown ? .unknown : .uncertain),
                dueAt: status == .due ? "2026-11-12T08:00:00.000Z" : nil,
                isDue: status == .due,
                directAttempts: status == .mastered || status == .due ? 3 : 0,
                unaidedAttempts: status == .mastered || status == .due ? 3 : 0,
                activeMisconceptionIds: [],
                lastPractisedAt: nil,
                inScope: true
            )
        }
        var statusCounts: [String: Int] = [:]
        for skill in skills { statusCounts[skill.status.rawValue, default: 0] += 1 }
        return LearnerState(
            graph: LearningSampleData.graphStatus,
            student: LearningSampleData.student,
            skills: skills,
            statusCounts: statusCounts,
            goalSkillIds: graph.skills.filter { $0.grade >= 13 }.map(\.skillId),
            readySkillIds: skills.filter { $0.status == .ready }.map(\.skillId),
            nextSkillIds: Array(skills.filter { $0.status == .ready }.prefix(5).map(\.skillId)),
            latestPlacement: PlacementOverview(placementId: "placement-sample", status: .finished, startedAt: "2026-11-02T10:05:00.000Z", finishedAt: "2026-11-03T17:40:00.000Z", answeredCount: 28, aboutTotal: 30)
        )
    }

    /// A class-10 gap with plenty of lines, to see the pointer's highlight at scale.
    static func realGraphPointedSkillID(_ graph: LearningGraphView) -> String? {
        let learner = sampleLearner(on: graph)
        let dependentCounts = Dictionary(grouping: graph.edges, by: \.prerequisiteSkillId).mapValues(\.count)
        return learner.skills
            .filter { $0.status == .unknown && (graph.skill(withID: $0.skillId)?.grade ?? 0) <= 10 }
            .max { (dependentCounts[$0.skillId] ?? 0) < (dependentCounts[$1.skillId] ?? 0) }?
            .skillId
    }

    /// The cluster with the most links out of it (the zoom's hardest case).
    static func busiestClusterID(_ graph: LearningGraphView) -> String? {
        let clusterBySkillID = Dictionary(graph.skills.map { ($0.skillId, $0.clusterId) }, uniquingKeysWith: { first, _ in first })
        var outsideLinks: [String: Int] = [:]
        for edge in graph.edges {
            guard let prerequisiteCluster = clusterBySkillID[edge.prerequisiteSkillId], let skillCluster = clusterBySkillID[edge.skillId],
                  prerequisiteCluster != skillCluster else { continue }
            outsideLinks[prerequisiteCluster, default: 0] += 1
            outsideLinks[skillCluster, default: 0] += 1
        }
        return outsideLinks.max { $0.value == $1.value ? $0.key > $1.key : $0.value < $1.value }?.key
    }
}

/// graph/build/graph.json's records (bridge/src/graph/types.ts), only the fields the Map needs.
private struct CompiledGraph: Decodable {
    struct Strand: Decodable {
        let id: String
        let name: String
    }

    struct Cluster: Decodable {
        struct Grades: Decodable {
            let lowest: Int?
            let highest: Int?
        }

        let id: String
        let name: String
        let strand: String
        let skills: [String]
        let grades: Grades?
        let gatewaySkills: [String]?
    }

    struct Skill: Decodable {
        let id: String
        let name: String
        let cluster: String
        let strand: String
        let grade: Int
        let gradeLabel: String
        let kind: String?
        let description: String?
        let gateway: Bool?
        let isStub: Bool?
    }

    struct Edge: Decodable {
        let skill: String
        let requires: String
        let strength: String
        let weight: Double
        let conf: Double
    }

    struct Item: Decodable {
        let skill: String
        let kind: String
    }

    let contentHash: String
    let strands: [Strand]
    let clusters: [Cluster]
    let skills: [Skill]
    let edges: [Edge]
    let items: [Item]?

    var learningGraphView: LearningGraphView {
        // Items code can grade (worked ones need a person).
        let itemCountBySkillID = Dictionary(grouping: (items ?? []).filter { $0.kind != "worked" }, by: \.skill).mapValues(\.count)
        let clusterSkillCounts = Dictionary(grouping: skills, by: \.cluster).mapValues(\.count)
        return LearningGraphView(
            contentHash: contentHash,
            graphVersion: contentHash,
            strands: strands.map { strand in
                let clusterIDs = clusters.filter { $0.strand == strand.id }.map(\.id)
                return LearningStrand(strandId: strand.id, name: strand.name, clusterIds: clusterIDs, skillCount: clusterIDs.reduce(0) { $0 + (clusterSkillCounts[$1] ?? 0) })
            },
            clusters: clusters.map { cluster in
                LearningCluster(
                    clusterId: cluster.id,
                    name: cluster.name,
                    strandId: cluster.strand,
                    skillIds: cluster.skills,
                    lowestGrade: cluster.grades?.lowest,
                    highestGrade: cluster.grades?.highest,
                    gatewaySkillIds: cluster.gatewaySkills ?? []
                )
            },
            skills: skills.map { skill in
                LearningSkill(
                    skillId: skill.id,
                    name: skill.name,
                    clusterId: skill.cluster,
                    strandId: skill.strand,
                    grade: skill.grade,
                    gradeLabel: skill.gradeLabel,
                    kind: LearningSkillKind(rawValue: skill.kind ?? "") ?? .unrecognized,
                    gateway: skill.gateway ?? false,
                    description: skill.description,
                    isStub: skill.isStub ?? false,
                    itemCount: itemCountBySkillID[skill.id] ?? 0
                )
            },
            edges: edges.map { edge in
                LearningEdge(
                    skillId: edge.skill,
                    prerequisiteSkillId: edge.requires,
                    strength: LearningEdgeStrength(rawValue: edge.strength) ?? .unrecognized,
                    weight: edge.weight,
                    conf: edge.conf
                )
            },
            routes: []
        )
    }
}
