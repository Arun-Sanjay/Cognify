from collections import Counter
from types import SimpleNamespace
import unittest

from build_misconception_graph import BACKEND, build
from app.services.misconceptions import feedback, load_patterns


def response(question, value, correct=False):
    return SimpleNamespace(question_id=question, response=value, is_correct=correct)


class MisconceptionGraphTests(unittest.TestCase):
    def test_sources_and_graph_coverage(self):
        graph, rows = build()
        self.assertEqual(len(rows), 697)
        self.assertEqual(len({row[2] for row in rows}), 11)
        self.assertEqual(Counter(edge["kind"] for edge in graph["edges"])["prerequisite_of"], 18)
        self.assertEqual(sum(node.get("status") == "hypothesis" for node in graph["nodes"]), 48)

    def test_preview_repeat_and_recovery(self):
        patterns = load_patterns(BACKEND / "content/misconceptions", "cs", "os")
        first = response("t06-013", "A")
        self.assertEqual(feedback(patterns, [first]), [])
        repeated = feedback(patterns, [first, first], preview=True)
        self.assertEqual(repeated[0]["evidence_count"], 1)
        self.assertFalse(repeated[0]["recurring"])
        corroborated = [first, response("t06-003", "A")]
        self.assertTrue(feedback(patterns, corroborated, preview=True)[0]["recurring"])
        corrected = [*corroborated, response("t06-003", "D", True), response("t06-013", "C", True)]
        self.assertEqual(feedback(patterns, corrected, preview=True), [])

    def test_numeric_pattern_uses_distinct_contrast_questions(self):
        patterns = load_patterns(BACKEND / "content/misconceptions", "cs", "os")
        wrong = response("t08-006", 5239)
        diagnostic = feedback(patterns, [wrong], preview=True, trigger=("t08-006", 5239))
        self.assertEqual(diagnostic[0]["practice_id"], "t08-007")
        self.assertEqual(feedback(patterns, [response("t08-006", 5238, True)], preview=True), [])

    def test_skips_and_ambiguous_omissions(self):
        patterns = load_patterns(BACKEND / "content/misconceptions", "cs", "os")
        self.assertEqual(feedback(patterns, [response("t06-015", [])], preview=True), [])
        self.assertTrue(feedback(patterns, [response("t06-015", ["B", "C"])], preview=True))


if __name__ == "__main__":
    unittest.main()
