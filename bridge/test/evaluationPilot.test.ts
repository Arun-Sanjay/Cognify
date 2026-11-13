// The pilot's marks sheet, its crossover analysis and the Markdown results
// section. The statistics underneath are checked against scipy in
// evaluationStats.test.ts; here the checks are that the right numbers go
// into them (hand-computed on small sheets) and that the crossover estimate
// recovers a known effect from simulated participants.

import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzePilot, crossoverChecks, crossoverParticipants, topicOutcomes } from "../src/evaluation/analyzePilot.js";
import { parsePilotSheet, type PilotScoreRow } from "../src/evaluation/pilotData.js";
import { primarySentence, renderPilotReport } from "../src/evaluation/pilotReport.js";
import { randomStandardNormal, seededRandom } from "../src/evaluation/seededRandom.js";
import { pairedTTest } from "../src/evaluation/stats.js";
import { assertClose, expectOk } from "./evaluationTestHelpers.js";

const HEADER = "participant_id,track,topic,condition,period,pre,post,delayed,max_score";

/** Four lateral entrants, two per sequence, partial fractions always first (so topic and period are confounded). */
const SMALL_SHEET = [
  HEADER,
  "P01,lateral-entry,partial-fractions,cognify,1,4,12,11,16",
  "P01,lateral-entry,integration-by-parts,usual,2,4,8,7,16",
  "P02,lateral-entry,partial-fractions,cognify,1,8,14,12,16",
  "P02,lateral-entry,integration-by-parts,usual,2,6,10,,16",
  "P03,lateral-entry,partial-fractions,usual,1,2,6,6,16",
  "P03,lateral-entry,integration-by-parts,cognify,2,4,12,10,16",
  "P04,lateral-entry,partial-fractions,usual,1,6,10,9,16",
  "P04,lateral-entry,integration-by-parts,cognify,2,0,10,9,16",
].join("\n");

function parsedRows(csvText: string): PilotScoreRow[] {
  const sheet = parsePilotSheet(csvText);
  assert.deepEqual(sheet.errors, []);
  return sheet.rows;
}

test("a clean sheet is read with its numbers, and the delayed column may be blank", () => {
  const sheet = parsePilotSheet(SMALL_SHEET);
  assert.deepEqual(sheet.errors, []);
  assert.deepEqual(sheet.warnings, []);
  assert.equal(sheet.rows.length, 8);
  assert.deepEqual(sheet.rows[0], {
    lineNumber: 2,
    participantId: "P01",
    track: "lateral-entry",
    topic: "partial-fractions",
    condition: "cognify",
    period: 1,
    preScore: 4,
    postScore: 12,
    delayedScore: 11,
    maximumScore: 16,
  });
  assert.equal(sheet.rows[3].delayedScore, null);
});

test("what spreadsheets save is accepted: byte-order mark, CRLF, quoted fields, other header spellings, semicolons, half marks", () => {
  const excelStyle =
    "﻿Participant ID,Track,Topic,Condition,Period,Pre Test,Post Test,Delayed Post,Max\r\n" +
    'P01,"classes 8-10, catch-up",linear-equations,Cognify,1,3.5,9,,10\r\n' +
    'P01,"classes 8-10, catch-up",fractions,usual,2,4,6.5,6,10\r\n';
  const sheet = parsePilotSheet(excelStyle);
  assert.deepEqual(sheet.errors, []);
  assert.equal(sheet.rows[0].track, "classes 8-10, catch-up");
  assert.equal(sheet.rows[0].condition, "cognify");
  assert.equal(sheet.rows[0].preScore, 3.5);
  assert.equal(sheet.rows[1].lineNumber, 3);

  const semicolons = "participant_id;track;topic;condition;period;pre;post;delayed;max_score\nP01;t;a;cognify;1;7,5;9;;10\nP01;t;b;usual;2;5;6;;10\n";
  const semicolonSheet = parsePilotSheet(semicolons);
  assert.deepEqual(semicolonSheet.errors, []);
  assert.equal(semicolonSheet.rows[0].preScore, 7.5);
});

test("row mistakes are all reported with their line numbers, and a name or email is refused as an ID", () => {
  const sheet = parsePilotSheet(
    [
      HEADER,
      "Ravi Kumar,lateral-entry,partial-fractions,cognify,1,4,12,,16",
      "P02,lateral-entry,partial-fractions,tutor,3,4,17,,16",
      "P03,lateral-entry,,usual,1,x,5,,16",
      "student@example.com,lateral-entry,partial-fractions,usual,1,4,5,,0",
    ].join("\n"),
  );
  const messagesByLine = sheet.errors.map((error) => `${error.lineNumber}: ${error.message}`);
  assert.ok(messagesByLine.some((message) => message.startsWith("2: participant_id \"Ravi Kumar\" looks like a name")));
  assert.ok(messagesByLine.includes('3: condition must be "cognify" or "usual", got "tutor"'));
  assert.ok(messagesByLine.includes('3: period must be 1 or 2, got "3"'));
  assert.ok(messagesByLine.includes("3: post 17 is outside 0…16"));
  assert.ok(messagesByLine.includes("4: topic is empty"));
  assert.ok(messagesByLine.includes('4: pre must be a number, got "x"'));
  assert.ok(messagesByLine.some((message) => message.startsWith("5: participant_id \"student@example.com\"")));
  assert.ok(messagesByLine.includes('5: max_score must be a positive number, got "0"'));
  assert.equal(sheet.rows.length, 0);
});

test("a missing column stops the read with one clear message", () => {
  const sheet = parsePilotSheet("participant_id,track,topic,condition,pre,post,max_score\nP01,t,a,cognify,1,2,3\n");
  assert.equal(sheet.errors.length, 1);
  assert.match(sheet.errors[0].message, /missing period, delayed/);
});

test("crossover mistakes across a participant's rows are errors; a missing condition or an odd topic count is a warning", () => {
  const sheet = parsePilotSheet(
    [
      HEADER,
      "P01,le,a,cognify,1,1,2,,10",
      "P01,le,b,cognify,2,1,2,,10",
      "P02,le,a,cognify,1,1,2,,10",
      "P02,le,a,usual,2,1,2,,10",
      "P03,le,a,cognify,1,1,2,,10",
      "P03,le,b,usual,1,1,2,,10",
      "P04,le,a,cognify,1,1,2,,10",
      "P04,bs,b,usual,2,1,2,,10",
      "P05,le,a,cognify,1,1,2,,10",
      "P05,le,b,usual,2,1,2,,10",
      "P05,le,c,usual,2,1,2,,12",
      "P06,le,a,usual,1,1,2,,10",
    ].join("\n"),
  );
  const errors = sheet.errors.map((error) => error.message);
  assert.ok(errors.some((message) => message.startsWith("P01 has two cognify rows")));
  assert.ok(errors.some((message) => message.startsWith("P02 has the same topic twice")));
  assert.ok(errors.some((message) => message.startsWith("P03 has period 1 twice")));
  assert.ok(errors.some((message) => message.startsWith("P04 is in two tracks")));
  assert.ok(errors.some((message) => message.startsWith("P05 has 3 rows")));
  const warnings = sheet.warnings.map((warning) => warning.message);
  assert.ok(warnings.some((message) => message.startsWith("P06 has only a usual row")));
  assert.ok(warnings.some((message) => message.startsWith('track "le" has 3 topics')));
  assert.equal(parsePilotSheet(HEADER).errors[0].message, "the sheet has a header but no rows");
});

test("a topic marked out of two different totals is flagged", () => {
  const sheet = parsePilotSheet([HEADER, "P01,le,a,cognify,1,1,2,,10", "P01,le,b,usual,2,1,2,,10", "P02,le,a,usual,1,1,2,,12", "P02,le,b,cognify,2,1,2,,10"].join("\n"));
  assert.ok(sheet.warnings.some((warning) => warning.message.startsWith('topic "a" is marked out of different totals (10, 12)')));
});

test("each topic's results are put on the percent scale, with gains, normalized gains and retention", () => {
  const outcomes = topicOutcomes(parsedRows(SMALL_SHEET)[0]);
  assert.deepEqual(outcomes, {
    topic: "partial-fractions",
    period: 1,
    prePercent: 25,
    postPercent: 75,
    gainPoints: 50,
    hakeGain: 50 / 75,
    normalizedChange: 50 / 75,
    delayedPercent: 68.75,
    delayedGainPoints: 43.75,
    retentionChangePoints: -6.25,
  });
});

test("the paired comparison uses Cognify − usual per participant; the crossover checks match a hand calculation", () => {
  const rows = parsedRows(SMALL_SHEET);
  const analysis = analyzePilot(rows);
  assert.equal(analysis.participants, 4);
  assert.equal(analysis.completeParticipants, 4);
  assert.equal(analysis.participantsWithBothDelayed, 3);

  // Gains in points (Cognify, usual): P01 50, 25; P02 37.5, 25; P03 50, 25; P04 62.5, 25.
  const gainDifferences = [25, 12.5, 25, 37.5];
  const primary = analysis.comparisons.find((comparison) => comparison.outcome === "gainPoints")!;
  assert.equal(primary.pairs, 4);
  assert.equal(primary.meanCognify, 50);
  assert.equal(primary.meanUsual, 25);
  assert.deepEqual(expectOk(primary.tTest), expectOk(pairedTTest(gainDifferences)));
  const delayed = analysis.delayedComparisons.find((comparison) => comparison.outcome === "delayedPercent")!;
  assert.equal(delayed.pairs, 3);

  // Hills & Armitage: Cognify-first differences 25 and 12.5 (mean 18.75); usual-first 25 and 37.5 (mean 31.25).
  // Effect = (18.75 + 31.25) / 2 = 25; period effect = (18.75 − 31.25) / 2 = −6.25.
  const crossover = analysis.crossover;
  assert.equal(crossover.cognifyFirstCount, 2);
  assert.equal(crossover.usualFirstCount, 2);
  assert.ok("estimate" in crossover.periodAdjustedEffect);
  assertClose(crossover.periodAdjustedEffect.estimate, 25, 1e-12);
  assert.ok("estimate" in crossover.periodEffect);
  assertClose(crossover.periodEffect.estimate, -6.25, 1e-12);
  // Two-topic totals: Cognify-first 75 and 62.5; usual-first 75 and 87.5.
  assertClose(expectOk(crossover.carryover).meanDifference, 68.75 - 81.25, 1e-12);

  // Everyone did partial fractions first, so the topic check is the period check again.
  const [topic] = analysis.topicChecks;
  assert.equal(topic.firstTopic, "integration-by-parts");
  assert.equal(topic.confoundedWithPeriod, true);
  assert.ok("estimate" in topic.topicEffect);
  assertClose(topic.topicEffect.estimate, 6.25, 1e-12);
});

test("a participant with one condition counts per condition but not in the paired comparison", () => {
  const rows = parsedRows(`${SMALL_SHEET}\nP05,lateral-entry,partial-fractions,cognify,1,16,16,,16`);
  const analysis = analyzePilot(rows);
  assert.deepEqual(analysis.incompleteParticipantIds, ["P05"]);
  assert.equal(analysis.completeParticipants, 4);
  const cognifySummary = analysis.conditionSummaries.find((summary) => summary.condition === "cognify")!;
  assert.equal(cognifySummary.participants, 5);
  // P05 started at full marks: left out of the mean of student gains only.
  assert.equal(cognifySummary.normalizedGain.studentsAtCeilingExcluded, 1);
  assert.equal(cognifySummary.normalizedGain.studentsIncluded, 4);
});

/** Simulated participants: true effect `cognifyEffect` points, period 2 easier by `secondPeriodBonus`, topic B harder by 5. */
function simulateCrossover(options: { cognifyFirst: number; usualFirst: number; cognifyEffect: number; secondPeriodBonus: number; seed: number }): PilotScoreRow[] {
  const random = seededRandom(options.seed);
  const rows: PilotScoreRow[] = [];
  let lineNumber = 2;
  const clampToTest = (percent: number): number => Math.min(40, Math.max(0, Math.round((percent / 100) * 40)));
  for (let participant = 0; participant < options.cognifyFirst + options.usualFirst; participant += 1) {
    const cognifyFirst = participant < options.cognifyFirst;
    const ability = 10 * randomStandardNormal(random);
    for (const period of [1, 2] as const) {
      const topic = period === 1 ? "A" : "B";
      const condition = (period === 1) === cognifyFirst ? "cognify" : "usual";
      const pre = 30 + ability + 5 * randomStandardNormal(random);
      const gain = 20 + (condition === "cognify" ? options.cognifyEffect : 0) + (period === 2 ? options.secondPeriodBonus : 0) - (topic === "B" ? 5 : 0);
      const post = pre + gain + 0.5 * ability + 6 * randomStandardNormal(random);
      rows.push({
        lineNumber: lineNumber++,
        participantId: `P${participant}`,
        track: "lateral-entry",
        topic,
        condition,
        period,
        preScore: clampToTest(pre),
        postScore: clampToTest(post),
        delayedScore: null,
        maximumScore: 40,
      });
    }
  }
  return rows;
}

test("with unequal sequences and an easier second period, the period-adjusted effect recovers the truth and the plain mean doesn't", () => {
  const rows = simulateCrossover({ cognifyFirst: 1500, usualFirst: 500, cognifyEffect: 10, secondPeriodBonus: 8, seed: 3 });
  const participants = crossoverParticipants(rows);
  const crossover = crossoverChecks(participants, "gainPoints");
  assert.ok("estimate" in crossover.periodAdjustedEffect);
  // Rounding to whole marks and the 0–40 clamp shrink effects a little; 10 points in, about 10 out.
  assertClose(crossover.periodAdjustedEffect.estimate, 10, 0.12);
  const plainMean = expectOk(pairedTTest(participants.map((participant) => participant.cognify.gainPoints - participant.usual.gainPoints))).meanDifference;
  // Three in four started with Cognify, so the plain mean absorbs half the period-and-topic difference: 10 − ½(8 − 5) ≈ 8.5.
  assert.ok(Math.abs(plainMean - 10) > 1, `plain mean ${plainMean}`);
  assert.ok("estimate" in crossover.periodEffect);
  // Period 1 − period 2, with topic B (always second) 5 points harder: −8 + 5 = −3.
  assertClose(crossover.periodEffect.estimate, -3, 0.25);
});

test("with balanced sequences and no true effect, the interval usually covers zero", () => {
  const rows = simulateCrossover({ cognifyFirst: 15, usualFirst: 15, cognifyEffect: 0, secondPeriodBonus: 0, seed: 11 });
  const analysis = analyzePilot(rows);
  const primary = analysis.comparisons.find((comparison) => comparison.outcome === "gainPoints")!;
  const interval = expectOk(primary.tTest).meanDifferenceInterval;
  assert.ok(interval.lower < 0 && interval.upper > 0, `[${interval.lower}, ${interval.upper}]`);
});

test("the Markdown section has every part, the primary row marked, and an honest sentence about the interval", () => {
  const rows = parsedRows(SMALL_SHEET);
  const markdown = renderPilotReport(analyzePilot(rows), { sourceName: "marks.csv", generatedOn: "2027-02-01" });
  for (const heading of ["## Pilot results", "### Who took part", "### Scores by condition", "### Cognify compared with the usual way", "### Delayed post-test", "### Order and topic checks", "### Notes on method"]) {
    assert.ok(markdown.includes(`${heading}\n`), `missing ${heading}`);
  }
  assert.ok(markdown.includes("from `marks.csv` on 2027-02-01: 8 rows"));
  assert.ok(markdown.includes("| Gain, post − pre (points) **(primary)** | 4 | 50.0 | 25.0 | +25.0 ["));
  assert.ok(markdown.includes("| Pre-test (%) (balance check) | 4 |"));
  assert.match(markdown, /On the primary outcome, participants gained 25\.0 percentage points more with Cognify than the usual way \(95% CI \[[\d.]+, [\d.]+\]; dz = 2\.\d\d/);
  assert.ok(markdown.includes("this is the period effect again"));
  assert.ok(markdown.includes("With 4 participants the paired test only reliably detects large effects"));
  // One track: no per-track section.
  assert.ok(!markdown.includes("### By track"));
  // No number failed to format.
  assert.ok(!/NaN|Infinity|\| undefined|\| null/.test(markdown));
  assert.ok(markdown.includes("| Cognify | 4 | 25.0 (20.4) | 75.0 (10.2) | 50.0 (10.2) | 65.6 (8.1), n 4 | 0.67 | 0.68 |"));
});

test("several tracks get their own subsections, and small ones are flagged as descriptive", () => {
  const schoolRows = SMALL_SHEET.split("\n")
    .slice(1)
    .map((line) => line.replace(/^P0/, "S0").replace("lateral-entry", "classes-8-10").replace("partial-fractions", "linear-equations").replace("integration-by-parts", "fractions"));
  const rows = parsedRows([SMALL_SHEET, ...schoolRows].join("\n"));
  const markdown = renderPilotReport(analyzePilot(rows), { sourceName: "marks.csv", generatedOn: "2027-02-01" });
  assert.ok(markdown.includes("### By track"));
  assert.ok(markdown.includes("#### lateral-entry"));
  assert.ok(markdown.includes("#### classes-8-10"));
  assert.ok(markdown.includes("Fewer than 10 participants: descriptive only."));
});

test("the primary sentence says when the interval includes zero", () => {
  const rows = simulateCrossover({ cognifyFirst: 15, usualFirst: 15, cognifyEffect: 0, secondPeriodBonus: 0, seed: 11 });
  const primary = analyzePilot(rows).comparisons.find((comparison) => comparison.outcome === "gainPoints")!;
  assert.match(primarySentence(primary, 0.95), /The interval includes zero, so this pilot cannot tell the two conditions apart/);
});
