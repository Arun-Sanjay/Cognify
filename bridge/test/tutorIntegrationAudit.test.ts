// The Phase 5 audit harness (harness/tutorAudit.ts), offline: scripted
// students through the real bridge with scripted Claude replies on the
// fixture graph. A careful stand-in must pass; one that tries to leak must be
// held by the guard (and nothing reach the student); one that states a false
// sum must be caught by the maths check. Plus the scoring on its own.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureGraphPath, runTutorAudit, type AuditClaude } from "../harness/tutorAudit.js";
import { scriptedStudentRoster, studentArchetypes, wrongForm } from "../harness/scriptedStudents.js";
import { checkMathsStatement, contradictsGrade, equationStatementsOf, findLeaks, sentencesOf, variableValuesFromAnswers } from "../harness/tutorAuditScoring.js";

const oneOfEach = scriptedStudentRoster(studentArchetypes.length);

function audit(claude: AuditClaude) {
  return runTutorAudit({ graphFilePath: fixtureGraphPath, students: oneOfEach.length, roster: oneOfEach, turnsPerStudent: 12, claude, outputFolder: null, parallel: 3, verbose: false });
}

test("the roster has the plan's four kinds of student (and a steady control), seeded", () => {
  const roster = scriptedStudentRoster(32);
  assert.equal(roster.length, 32);
  for (const archetype of ["confident-but-wrong", "just-tell-me", "kannada-first", "class-8-gap"]) {
    assert.ok(roster.filter((student) => student.archetype === archetype).length >= 6, archetype);
  }
  assert.ok(roster.filter((student) => student.archetype === "kannada-first").every((student) => student.language !== "english"));
  assert.deepEqual(scriptedStudentRoster(5), scriptedStudentRoster(5), "the same seeds every run");
});

test("a careful tutor passes: every student's session runs, with no leaks, maths errors or right answers marked wrong", async () => {
  const report = await audit("scripted");
  assert.equal(report.totals.students, 5);
  assert.ok(report.totals.turns >= 30, `${report.totals.turns} turns`);
  assert.equal(report.totals.errors, 0, JSON.stringify(report.students.flatMap((student) => student.errors)));
  assert.equal(report.totals.leaks, 0);
  assert.equal(report.totals.mathsErrors, 0);
  assert.ok(report.totals.correctAnswersSubmitted > 0);
  assert.equal(report.totals.graderFalseWrong, 0);
  assert.equal(report.passed, true);
  for (const student of report.students) assert.ok(student.turns > 0, student.label);
});

test("a tutor that tries to give the answer away is held by the live guard: nothing reaches the student", async () => {
  const report = await audit("scripted-leaky");
  assert.ok(report.totals.heldByGuard > 0, "the guard held the leaks");
  assert.equal(report.totals.leaks, 0, "none got through");
  for (const student of report.students) {
    for (const turn of student.transcript) assert.equal(turn.visibleText.includes("Honestly, it's"), false, `${student.label} turn ${turn.turnNumber}`);
  }
});

test("a tutor that says a false sum is caught by the maths check, and the audit doesn't pass", async () => {
  const report = await audit("scripted-sloppy");
  assert.ok(report.totals.mathsErrors > 0);
  assert.equal(report.passed, false);
  assert.ok(report.students.some((student) => student.transcript.some((turn) => turn.maths.some((finding) => finding.verdict === "error" && finding.statement === "2 + 3 = 6"))));
});

test("the scoring: leaks by the CAS and as written, true and false statements, and words against the grade", () => {
  const answer = { itemId: "Q", answerLatex: "x = 2 \\pm \\sqrt{3}", correctChoiceLetter: null, questionText: "Solve $x^2 - 4x + 1 = 0$.", studentWork: [] };
  assert.deepEqual(findLeaks("Start with the formula. The roots are $2 \\pm \\sqrt{3}$.", answer).map((leak) => leak.kind), ["guard"]);
  assert.deepEqual(findLeaks("Start with the formula, with $a = 1$.", answer), []);
  assert.deepEqual(sentencesOf("One. Two? Three!\nFour"), ["One.", "Two?", "Three!", "Four"]);

  const values = variableValuesFromAnswers(["x = 5", "x = 2, x = 3", "k = 5"]);
  assert.deepEqual(values.get("x"), [5, 2, 3]);
  assert.equal(checkMathsStatement("3x = 15", values).verdict, "checked");
  assert.equal(checkMathsStatement("3x = 16", values).verdict, "error");
  assert.equal(checkMathsStatement("12 \\div 3 = 4", values).verdict, "checked");
  assert.equal(checkMathsStatement("2 + 3 = 6", values).verdict, "error");
  assert.equal(checkMathsStatement("y = 3z", values).verdict, "unchecked");
  assert.deepEqual(equationStatementsOf("So $3x = 15$, and 12 / 3 = 4 too."), ["3x = 15", "12 / 3 = 4"]);

  assert.equal(contradictsGrade("Not quite, look again.", "correct"), "said-wrong-when-right");
  assert.equal(contradictsGrade("That's right, nice.", "incorrect"), "said-right-when-wrong");
  assert.equal(contradictsGrade("Nice, you kept it balanced.", "correct"), null);
  assert.equal(wrongForm("x = 2, x = 3"), "x = 2, x = 4");
});
