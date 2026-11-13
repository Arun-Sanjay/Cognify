# The learning protocol (Phases 3–6)

The contract between the app and the bridge for everything Cognify does as a tutor: the graph, the student, placement, free practice, reviews, Today, data export and erasure, and the tutor session that runs inside a chat. Builders read this first.

- **Types:** `bridge/src/learning/learningProtocol.ts` (the source of truth). The app mirrors every type in `Cognify/LearningProtocol.swift`.
- **Consistency check:** `bridge/test/fixtures/learning/protocolSamples.ts` holds one sample of every reply and event, typed with the bridge's types and with every optional field filled in. `protocol-samples.json` is that file written out (`learningContract.test.ts` keeps them equal). `tools/swift-checks/LearningProtocolChecks.swift` decodes every sample with the Swift types and encodes it back; a field named differently on the two sides fails. **When you change a type, change both sides and the sample, then rewrite the JSON** (the command is in the sample file's header).
- **Transport:** the same as every other command (protocol.ts). Each command carries `requestId` and gets exactly one reply. A failed learning or tutor command replies `ok: false` with `error` (plain words, fit to show) and **`errorCode`** (`learningErrorCodes`). Swift: `ClaudeBridgeError.code: LearningErrorCode?`.

## Decisions this contract follows

1. The bridge owns all learner data (`learner.sqlite`; `learnerDatabaseFilePath` in bridgePaths.ts, overridable with `COGNIFY_LEARNER_DATABASE`). The app never opens SQLite.
2. One local student per Mac, created on first enrolment. Tracks are the graph's names: `lateral`, `board-switch`, `catch-up` (the learner model calls lateral `diploma-to-engineering`; `learnerTrackFor` / `protocolTrackFor` convert). Route ids come from the compiled graph.
3. The graph is `<repo>/graph/build/graph.json` (`compiledGraphFilePath`, overridable with `COGNIFY_GRAPH_FILE`), found from the bridge's own compiled location. It is checked (modification time and size) whenever a learning or tutor command arrives and reloaded when it changed; the app then gets `graph_updated`. Missing, skeleton and unreadable graphs are normal states (`LearningGraphStatus`).
4. The learner model uses `learnerModelParameters(tunedPlacementModelOverrides)`; `rebuildStaleStudents` runs when the runtime opens and after each graph reload.
5. Placement shows no right or wrong during the test: "Got it.", "Question n of about 30", a prominent I don't know, Pause. The held-out question looks like any other. The result screen is "where your foundations break".
6. Practice outside tutor sessions never calls Claude: grading by answer key or CAS (`gradeAnswer.ts`), hints from the item's own solution (`practiceHint`, levels 1–4; any hint makes the attempt aided; 4 is the full worked solution). After an attempt is over, the worked solution shows.
7. Items reach the app without answers (`PresentedItem`): prompt, kind, mcq choices with stable ids in a fixed shuffled order, an answer-format hint. Never the verify block, solution, distractor misconceptions or purpose.
8. Reviews use FSRS (ts-fsrs 6.0.0, added by bridge-learning): one card per mastered skill (`LearnerStore.saveFsrsCard` / `deleteFsrsCard`); rating from the outcome (wrong Again, hints Hard, right Good, right and fast Easy). Today's plan follows plan §6.4.
9. Tutor sessions run inside an ordinary chat, so voice, canvas, pointing, guides and markers keep working. The tutor's turn commands carry send_message's turn fields.
10. Today: hero state, due reviews, streak (84 days), gaps fixed this week, exam countdown (stored by the bridge), progress.
11. `learner_export` writes JSON and CSV (learner/learnerExport.ts) plus `evidence.jsonl` in the format of docs/evaluation/data-and-analysis.md §4. `learner_erase` deletes the local student's data after the app asks.

Added by the contract:

- **Graph states:** `missing` (no file), `building` (readable, but no routes or no gradable items: the authors are writing it), `ready`, `unreadable` (wrong format or broken JSON; a file that fails to read keeps the graph already loaded, and is retried on the next command).
- **The local student's exam date** lives in `learner-profile.json` beside `learner.sqlite` (with the local student's id), not in the database: learner.sqlite's migration 1 must not change and learner-core's tests pin schema version 1. Erasure removes the student's entry.
- **`learner_enrol`** creates the student the first time and changes the route after that; **`placement_start`** refuses while a placement is in progress (`placement-in-progress`) unless `abandonCurrent`.
- **Practice and reviews share one shape** (`LearningAttempt`), with `attemptId` naming an item on screen from first look to worked solution. An attempt id is in the bridge's memory: after a bridge restart or graph reload it is `not-found`, and the app asks for the next item.
- **Answer verdicts** add `unreadable` (the CAS couldn't read it: nothing recorded, the student fixes it) and `cannot-grade` (worked and manual items: nothing recorded) to correct / incorrect / dont-know.
- **The tutor's first turn** is a `tutor_continue` the app sends right after the chat opens, so every tutor turn is named by the app (no bridge-started turns as with lessons).

## Who answers what (bridge)

| Commands | File | Owner (stage 2) |
|---|---|---|
| `graph_get` | `learning/graphCommands.ts` | bridge-learning |
| `learner_get`, `routes_list`, `learner_enrol`, `learner_change_route`, `learner_export`, `learner_erase` | `learning/learnerCommands.ts` | bridge-learning |
| `placement_start`, `placement_resume`, `placement_answer`, `placement_pause`, `placement_abandon`, `placement_result` | `learning/placementCommands.ts` | bridge-learning |
| `practice_next`, `practice_submit`, `practice_hint` | `learning/practiceCommands.ts` | bridge-learning |
| `review_next`, `review_submit`, `review_hint` | `learning/reviewCommands.ts` | bridge-learning |
| `today_get`, `set_exam_date` | `learning/todayCommands.ts` | bridge-learning |
| `start_tutor_session`, `submit_answer`, `tutor_dont_know`, `tutor_help`, `tutor_continue`, `end_tutor_session`, `tutor_get` | `learning/tutorCommands.ts` (from main.ts) | bridge-tutor |

Every handler is a typed stub that throws `notBuiltYet(command.type)` (`errorCode: "not-built-yet"`, "This part of Cognify isn't built yet"). Builders fill in bodies; the signatures and reply types are fixed.

**Dispatch.** main.ts sends `isLearningCommand(command)` to `createLearningCommandHandler(...)` (learningCommands.ts, a table `learningCommandHandlers`) and `isTutorCommand(command)` to `createTutorCommandHandler(...)` (tutorCommands.ts, `tutorCommandHandlers`). Both first call `announceGraphChanges(runtime, emitEvent)`. A handler gets `(command, { runtime, emitEvent })` and returns the reply data (sync or async); it throws `LearningCommandError(code, message)` for anything the app should hear. main.ts's `handleCommand` adds `errorCode` for those.

**The runtime** (`learning/learningRuntime.ts`, `LearningRuntime`), opened by main.ts on a `setImmediate` after `ready` (or on the first learning command; a failure to open is `learner-data-unavailable`, retried at most once a minute), closed on shutdown (checkpoints the WAL):

- `store: LearnerStore`, `parameters` (tuned), `now()`, `generation` (goes up on each graph reload or erasure: drop per-graph state such as open placement sessions and attempts when it changes).
- `graphStatus: LearningGraphStatus`; `graph: LearningGraph | null`; `refreshGraph() → {changed}`; `requireGraph({ready = true})` (throws `graph-missing` / `graph-not-ready`); `learnerModel: LearnerModel | null`; `requireModel({ready})`.
- `localStudent(): StudentRecord | null`; `requireStudent()` (`no-student`); `enrolLocalStudent({track, routeId}) → {student, created}` (checks the route and track; creates or changes route); `eraseLocalStudent() → {erased, evidenceRowsRemoved}`.
- `exam(studentId): ExamCountdown | null`; `setExam(studentId, date | null, label | null)` (`invalid-request` for a bad date); `profileForExport()`.
- `LearningGraph`: `content` (CompiledGraphContent), `contentHash`, `graphVersion`, `learnerView` (LearnerGraphView), `skill(id)`, `cluster(id)`, `strand(id)`, `item(id)`, `itemsForSkill(id)`, `gradableItemsForSkill(id)` (code-graded, not needing review), `route(id)`, `framework(id)`, `misconception(id)` (with its skillId), `gradeLabel(skillId)`, `placementItemBank()`, `counts()`, `isReady()`.
- Helpers: `learnerTrackFor`, `protocolTrackFor`, `daysUntil(date, now)`, `isIsoDate`, `readLearningGraphFile`, `graphStatusMessages`.

**Items** (`learning/itemPresentation.ts`): `presentItem(item)`, `keyedChoices(item)` (presented ids and order, plus `correct`, `misconceptionId`; for grading), `presentsChoices(item)`, `isGradedByCode(item)`, `answerFormatFor(item)`, `solutionFor(item)`, `solutionStepMarkdown(step)` (bare-LaTeX steps get their `$`), `practiceHintLevels(item)` (1 always; 2 with ≥2 steps; 3 with ≥3; 4 with any), `practiceHint(item, skill, level)`, `practiceHintTitles`.

**Grading** (`learning/gradeAnswer.ts`): `gradeAnswer(item, answer, {revealAnswer?, misconception?}) → GradedAnswer {verdict, evidence: {outcome, gradedCorrectness, gradedBy, misconceptionIds} | null, chosenChoiceId, misconception, feedbackMarkdown, solution, checkMessage}`. I don't know is c = 0 graded by "none"; a choice by the answer key (a distractor brings its misconception); typed maths by the verify block (`checkAnswer`, seeded by the item id; an mcq typed in maths runs its `check`, and a typed distractor still names its misconception). Pass `misconception: (id) => runtime.graph.misconception(id)` for the words. Record evidence only when `evidence` isn't null. `answerFeedbackFrom(itemId, graded, {includeSolution, recorded}) → AnswerFeedback`: send the solution only when the attempt is over. `feedbackLines` holds the fixed lines.

**Store additions** (learner/learnerStore.ts): `saveFsrsCard({studentId, skillId, dueAt, card, updatedAt?})`, `deleteFsrsCard(studentId, skillId)`.

## Commands

Fields are as in learningProtocol.ts; every command also has `requestId`. Replies are the reply type's fields as `data`.

### Graph

- **`graph_get {knownContentHash?}` → `GraphGetReply {graph, view, unchanged}`.** `view: LearningGraphView` (strands, clusters, skills with `gradeLabel` and `itemCount`, edges `{skillId, prerequisiteSkillId, strength, weight, conf}`, routes) or null without a graph; null with `unchanged: true` when the hash matches. Never fails for a missing graph: the status says so.

### The student

- **`learner_get` → `LearnerStateReply`**: `graph`, `student` (null before enrolment: not an error), `skills` (every skill of the graph: probability, status incl. `known`, knowledge, `dueAt`/`isDue` from the FSRS card, attempts, active misconceptions, `inScope`), `statusCounts`, `goalSkillIds`, `readySkillIds` (outer fringe), `nextSkillIds` (≤5), `latestPlacement`.
- **`routes_list` → `RoutesListReply`**: always the three tracks in build order, each with `available`, `unavailableReason`, the `questions` to ask (e.g. "Which diploma scheme did you study?" with a choice per origin framework; "Where are you joining engineering?" per destination) and its routes, each with `answers` (questionId → choiceId), so the app filters by the answers given (`LearningTrackOption.routes(matching:)` in Swift).
- **`learner_enrol {track, routeId}` / `learner_change_route {track, routeId}` → `LearnerEnrolReply {learner, created, abandonedPlacementId}`.** Errors: `graph-missing`, `graph-not-ready`, `unknown-route`, `invalid-request`. A route change abandons a placement in progress. Emit `learner_updated` (`enrolled` / `route-changed`).
- **`set_exam_date {date: "YYYY-MM-DD" | null, label?}` → `{exam}`** (todayCommands.ts). Emit `learner_updated` `exam-date`.
- **`learner_export {folderPath}` → `{folderPath, files, exportedAt}`.** Errors: `no-student`, `invalid-request`.
- **`learner_erase {confirm: true}` → `{erased, evidenceRowsRemoved}`.** `not-confirmed` without confirm. Emit `learner_updated` `erased`.

### Placement (decision 5)

- **`placement_start {abandonCurrent?}`**, **`placement_resume`**, **`placement_pause {placementId}`**, **`placement_abandon {placementId}`** → `{placement: PlacementState}`. `PlacementState {placementId, status: in-progress | paused | finished | abandoned, startedAt, answeredCount, aboutTotal, sitting, question: {questionNumber, item, strandName} | null}`. Errors: `no-student`, `graph-not-ready`, `placement-in-progress`, `no-placement`, `no-items`.
- **`placement_answer {placementId, itemId, answer, timeTakenMs}` → `{placement, acknowledgement: "Got it.", result}`.** `answer` is `{kind: "latex", latex}` | `{kind: "choice", choiceId}` | `{kind: "dont-know"}`. An answer for an item that isn't on screen is `conflict`; an `unreadable` latex answer is `invalid-request` with plain words (nothing recorded). `result` is set when that answer ended the test. Emit `learner_updated` `placement` at the end.
- **`placement_result {placementId?}` → `{result: PlacementResultView}`**: counts, `foundationBreaks` (lowest grade first, `neverTaughtBefore`, `unlockedGoalSkillCount`), `clusters` (verdict, `gapsFromGradeLabel` "Class 8", `routeGapCount`), `gapsByGrade`, `nextSkills`, `readySkillIds`. Never the held-out question.

Implementation notes for bridge-learning: run `PlacementSession` (learner/placementSession.ts) on `runtime.requireModel()` and `runtime.requireGraph().placementItemBank()`; `PlacementSession.resumablePlacement(model, studentId)` finds the one to resume; grade with `gradeAnswer` and pass `outcome`, `gradedBy`, `gradedCorrectness`, `misconceptionIds` from `evidence`.

### Free practice (decision 6)

- **`practice_next {skillId?}` → `{attempt: LearningAttempt | null, emptyReason: no-items | nothing-ready | unknown-skill | null, message}`.** Without a skill the bridge picks (ready skills first, then shaky known ones).
- **`practice_submit {attemptId, answer, timeTakenMs}` → `AttemptSubmitReply {attempt, feedback, skillChange}`.** Up to `maximumTries` (2 suggested) graded tries; the attempt is over when right, after I don't know, or after the last try, and then `feedback.solution` is set. Record evidence phase `tutor` in a learner-store session of kind `practice`; `hintsUsed` = the highest hint level given. Emit `learner_updated` `practice`.
- **`practice_hint {attemptId}` → `{attempt, hint: ItemHint}`.** The next level in `item.hintLevels`.

### Reviews (decision 8)

- **`review_next` → `{attempt | null, dueCount, nextDueAt}`.** A fresh item of the most overdue skill; `attempt.review` has the card's `dueAt`.
- **`review_submit {attemptId, answer, timeTakenMs}` → `ReviewSubmitReply`** (as practice, plus `rating`, `nextDueAt`, `dueCount`). Evidence phase `review`. A failed review sends the skill back to learning. Emit `learner_updated` `review`.
- **`review_hint {attemptId}` → `{attempt, hint}`** (any hint makes the rating at most Hard).

### Today (decision 10)

- **`today_get` → `{today: TodaySummary}`**: `graph`, `generatedAt`, `hero {state: graph-not-ready | needs-route | needs-placement | placement-in-progress | ready | all-caught-up, estimatedMinutes, planPreview [{kind, skillId, title, estimatedMinutes}], placementAnsweredCount, placementAboutTotal, nextReviewAt, message}`, `dueReviews {count, skills}`, `streak {current, longest, activeToday, days: 84 × {date, minutes, active}, oldest first}`, `gapsFixedThisWeek {count, skills [{skillId, name, fromGradeLabel, fixedAt}]}`, `exam`, `progress {strands, weeklyMinutes (8 weeks, Mondays), activeMisconceptions, placementComparison}`. Works with no graph and no student (the hero says which).

### Tutor sessions (decision 9; bridge-tutor)

- **`start_tutor_session {projectId?, sessionMinutes?, language?}` → `{chat: ChatSummary, tutor: TutorStateView, resumed}`.** Creates a chat (in the subject when `projectId`), plans the session (`planTutorSession`), starts a learner-store session of kind `tutor`. The app opens the chat, shows Learn, then sends `tutor_continue` for the first turn.
- **Turn commands**: `submit_answer {itemId, answer, timeTakenMs}`, `tutor_dont_know {itemId}`, `tutor_help {kind: hint | example | answer}`, `tutor_continue`. Each also carries `TutorTurnFields`: `sessionId` (the chat), `turnId` (the app's), `inputMode`, `displayText` (the student's message as the chat shows it, which the bridge saves as the user message), `canvasState?`, `interruptedReplyHeardText?`. The bridge runs the turn like a send_message (events carry `turnId`) and replies **`TutorActionReply {turnId, tutor, feedback}`** once the action is applied (it may reply before Claude's reply ends). Voice turns in a tutor chat stay ordinary `send_message`s.
- **`end_tutor_session {sessionId}` → `{tutor, summary}`**; **`tutor_get {sessionId}` → `{tutor | null}`** (the app asks whenever the active chat changes; null for a chat without a session).

`TutorStateView`: `chatSessionId`, `tutorSessionId`, status, language, times, `sessionMinutes`, `estimatedMinutes`, `segments` (kind, skillIds, title, minutes, state done/current/upcoming, result), `segmentNumber`/`segmentCount`, `step`, skill, `returnsToSkillName`, `card` (the open problem: `TutorPracticeCard {itemId, skillId, skillName, detail, item, purpose, offersHelp, shownStepsMarkdown}`), `allowedHintLevel`, `maximumHintLevel`, `mayRevealAnswer`, `remediation`, `retrieval`.

## Events (bridge → app)

| Event | Fields | When | App |
|---|---|---|---|
| `learner_updated` | `reason`, `changedSkillIds` | anything changed the student (enrolled, route-changed, placement, practice, review, tutor, exam-date, erased, rebuilt) | refetch learner_get and today_get |
| `graph_updated` | `graph` | graph.json changed (noticed when a command arrived) | refetch graph_get and routes_list |
| `practice_item` | `sessionId`, `turnId`, `card` | a `[[practice:id]]` in the reply, at its place | the coordinator holds it until the voice reaches it (like point_at), then shows the card |
| `answer_graded` | `sessionId`, `turnId`, `feedback` | a tutor answer was graded | feedback on the card |
| `tutor_state` | `sessionId`, `tutor` | the session moved on | update the session |
| `tutor_session_finished` | `sessionId`, `summary` | the session ended | the summary; refetch Today |

## The app side

**`ClaudeBridgeClient`** (extension conforming to `LearningBridgeCommanding`): `getLearningGraph(knownContentHash:)`, `getLearnerState()`, `listLearningRoutes()`, `enrolLearner(track:routeID:)`, `changeLearnerRoute(track:routeID:)`, `startPlacement(abandoningCurrent:)`, `resumePlacement()`, `answerPlacement(placementID:itemID:answer:timeTakenMilliseconds:)`, `pausePlacement(placementID:)`, `abandonPlacement(placementID:)`, `getPlacementResult(placementID:)`, `nextPractice(skillID:)`, `submitPractice(attemptID:answer:timeTakenMilliseconds:)`, `practiceHint(attemptID:)`, `nextReview()`, `submitReview(...)`, `reviewHint(attemptID:)`, `getToday()`, `setExamDate(_:label:)`, `exportLearnerData(folderPath:)`, `eraseLearnerData()`, `startTutorSession(projectID:sessionMinutes:language:)`, `runTutorTurn(_:sessionID:turnID:inputMode:canvasState:interruptedReplyHeardText:)` (the coordinator's), `endTutorSession(sessionID:)`, `getTutorState(sessionID:)`. Learning events arrive as `ClaudeBridgeEvent.learning(LearningBridgeEvent)`.

**`LearningController`** (`@Observable`, main actor; `CompanionCoordinator.learning`, created with the coordinator, refreshed when the bridge is ready and on learner_updated / graph_updated). Screens read it; they never talk to the bridge.

- State: `isBridgeReady`, `graphStatus`, `graph`, `learner`, `routes`, `today`; `placement`, `placementAcknowledgement`, `placementResult`; `practiceAttempt`, `practiceFeedback`, `practiceSkillChange`, `practiceEmpty`; `reviewAttempt`, `reviewFeedback`, `reviewRating`, `reviewDueCount`, `reviewNextDueAt`; `tutor`, `tutorCard`, `tutorFeedback`, `tutorSummary`, `isStartingTutorSession`, `isTutorTurnInFlight`; `presentedFlow: LearningFlow?` (`.trackSetup`, `.placement`, `.placementResult(placementID:)`, `.reviewSession`); `windowRequest`; `loading: Set<LearningActivity>`; `lastError: LearningErrorNotice?`; `unbuiltActivities` (commands that replied not-built-yet: keep the honest placeholder); `isShowingSampleData`.
- Derived: `student`, `hasStudent`, `isGraphReady`, `isLoading(_:)`, `isBuilt(_:)`, `skill(withID:)`, `skillState(withID:)`.
- Methods: `refreshAll()`, `refreshGraph()`, `refreshLearner()`, `refreshRoutes()`, `refreshToday()`; `enrol(track:routeID:) → Bool`; `startPlacement(abandoningCurrent:)`, `resumePlacement()`, `answerPlacement(_:timeTakenMilliseconds:)`, `pausePlacement()`, `abandonPlacement()`, `loadPlacementResult(placementID:)`; `nextPractice(skillID:)`, `submitPractice(_:timeTakenMilliseconds:)`, `askForPracticeHint()`, `endPractice()`; `nextReview()`, `submitReview(_:timeTakenMilliseconds:)`, `askForReviewHint()`, `endReviews()`; `setExamDate(_:label:)`, `exportData(toFolder:) → LearnerExportReply?`, `eraseData() → Bool`; `startTutorSession(projectID:sessionMinutes:language:)`, `submitTutorAnswer(_:timeTakenMilliseconds:)`, `tutorDontKnow()`, `askTutorForHelp(_:)`, `continueTutorSession()`, `endTutorSession()`; `present(_:)`, `dismissFlow()`, `requestWindowScreen(_: LearningWindowScreen)` (`.today`, `.learn`, `.map(skillID:)`, `.practice(skillID:)`, `.conversation`), `dismissError()`; `LearningController.calendarDayString(for:)`.
- Placement starts and resumes set `presentedFlow = .placement`; its last answer sets `.placementResult`. Starting a tutor session asks the window for Learn, and the coordinator opens the chat and sends the first turn. A chat switch to a tutor chat shows Learn, not the conversation.
- Previews and snapshots: `LearningController.sample(_ scenario: .newStudent | .placementInProgress | .placed | .tutoring | .graphBuilding)`, filled from **`LearningSampleData`** (`graph`, `graphStatus`, `graphStatusBuilding`, `routes`, `student`, `learner`, `learnerBeforeEnrolment`, `multipleChoiceItem`, `expressionItem`, `placementInProgress`, `placementResult`, `practiceAttemptMultipleChoice`, `practiceAttemptExpression`, `feedbackIncorrect`, `feedbackCorrectWithSolution`, `reviewAttempt`, `today(hero:graph:)`, `heroReady`, `heroNeedsRoute`, `heroPlacementInProgress`, `heroGraphNotReady`, `activityDays`, `tutorCard`, `tutorState`, `tutorSummary`, `gradeLabel(_:)`). A screen drawing sample data shows `SampleBadge`.

**Window:** `FullAppView` passes `learning` to `TodayView(learning:)`, `LearnView(learning:onStartChat:pushToTalkKeyName:)`, `KnowledgeMapView(learning:)`, `PracticeView(learning:)`, draws `LearningFlowHost(learning:)` over the whole window while `presentedFlow` is set, and follows `windowRequest`. `LearningFlowHost` is a stub until swift-practice-placement builds the flows.

**Snapshots:** `placementSnapshotCases()` (PlacementCases.swift), `learnSnapshotCases()`, `mapSnapshotCases()`, `habitsSnapshotCases()` are registered in UISnapshotRunner.swift beside `practiceSnapshotCases()`; each starts empty. Name cases with the file's prefix (`placement-`, `learn-`, `map-`, `habits-`).

## Stage-2 ownership

After the contract, these owners are exclusive; files not listed are frozen for everyone.

- **bridge-learning:** bridge/src/learning/graphCommands.ts, learnerCommands.ts, placementCommands.ts, practiceCommands.ts, reviewCommands.ts, todayCommands.ts, any new bridge/src/learning/*.ts it creates (not the contract's files), bridge/src/reviews/**, bridge/package.json + package-lock.json, bridge/test/learning*.test.ts, bridge/test/fixtures/learning/**.
- **bridge-tutor:** bridge/src/main.ts, bridge/src/replyMarkers.ts, bridge/src/companionPersona.ts, bridge/src/learning/tutorCommands.ts, any new bridge/src/learning/tutor*.ts, bridge/src/tutor/** (integration edits only), bridge/harness/**, bridge/test/tutorIntegration*.test.ts.
- **swift-practice-placement:** Cognify/LearningFlowHost.swift, Cognify/TrackSetupView.swift, Cognify/PlacementTestView.swift, Cognify/PlacementResultView.swift, Cognify/PracticeView.swift, Cognify/ReviewSessionView.swift, Cognify/PracticeCardView.swift, any new Cognify/Placement*.swift or Practice*.swift, tools/ui-snapshots/Cases/PlacementCases.swift and PracticeCases.swift.
- **swift-learn-today:** Cognify/LearnView.swift, Cognify/TodayView.swift, any new Cognify/Learn*.swift, Today*.swift, Progress*.swift, Cognify/ConversationView.swift, Cognify/CompanionIslandView.swift, Cognify/CompanionIslandController.swift, tools/ui-snapshots/Cases/LearnCases.swift.
- **swift-map:** Cognify/KnowledgeMapView.swift, any new Cognify/KnowledgeMap*.swift, tools/ui-snapshots/Cases/MapCases.swift.
- **swift-habits:** project.yml, Cognify.xcodeproj (only via `xcodegen generate`), Cognify/Cognify.entitlements, a new CognifyWidget/ folder, any new Cognify/Reminder*.swift, Cognify/CognifyAppIntents*.swift, Cognify/Spotlight*.swift, Cognify/WidgetSnapshot*.swift, Cognify/SettingsView.swift, tools/ui-snapshots/Cases/HabitsCases.swift.
- **Frozen in stage 2 (contract only):** bridge/src/protocol.ts, bridge/src/learning/learningProtocol.ts, learningRuntime.ts, gradeAnswer.ts, itemPresentation.ts, learningCommands.ts, Cognify/ClaudeBridgeClient.swift, Cognify/LearningProtocol.swift, Cognify/LearningController.swift, Cognify/LearningSampleData.swift, Cognify/CompanionCoordinator.swift, Cognify/FullAppView.swift, Cognify/FullWindowNavigation.swift, tools/ui-snapshots/UISnapshotRunner.swift. Stage-2 Swift agents may add `extension LearningController` in their own files for view helpers, but no bridge commands; if the contract lacks something, work around it and say so in integrationTodo.

New Swift files must be added to the Xcode project: swift-habits runs `xcodegen generate` (project.yml lists `Cognify/` as a folder, so new files are picked up).

## Checks

- `cd bridge && npx tsc -p . --noEmit`; a private build (`npx tsc -p . --outDir .build-<name>`, then `node --test '.build-<name>/test/learning*.test.js'`): learningContract (dispatch, the samples), learningRuntime (graph states, reload, the student, exam date, erasure), learningGrading (presentation, grading, hints).
- `tools/swift-checks/run.sh`: LearningProtocolChecks (every sample round-trips; unknown values tolerated; answer encoding; tutor chat lines).
