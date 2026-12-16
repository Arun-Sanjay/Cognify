"""Reviewed, answer-specific quiz feedback derived from graded responses."""
import json
from pathlib import Path


def load_patterns(content: Path, subject: str, unit: str) -> list[dict]:
    source = content / subject / unit / "patterns.json"
    if source.is_file():
        return json.loads(source.read_text(encoding="utf-8"))["misconceptions"]
    return []


def matches(pattern: dict, response) -> bool:
    if response is None:
        return False
    selected = response if isinstance(response, list) else [response]
    if pattern["kind"] == "selected":
        return pattern["value"] in selected
    if pattern["kind"] == "missing":
        return set(pattern["requires"]) == set(selected) and pattern["value"] not in selected
    if pattern["kind"] == "numeric":
        return isinstance(response, (int, float)) and pattern["min"] <= response <= pattern["max"]
    return False


def feedback(patterns: list[dict], answers, *, preview=False, trigger=None) -> list[dict]:
    result = []
    for item in patterns:
        if item["status"] != "reviewed" and not preview:
            continue
        if trigger and not any(
            pattern["question"] == trigger[0] and matches(pattern, trigger[1])
            for pattern in item["patterns"]
        ):
            continue
        question_ids = set(item["checks"]) | {pattern["question"] for pattern in item["patterns"]}
        relevant = [answer for answer in answers if answer.question_id in question_ids][-10:]
        evidence = set()
        recovery = set()
        for answer in relevant:
            if answer.is_correct and answer.question_id in item["checks"]:
                recovery.add(answer.question_id)
                if len(recovery) >= 2:
                    evidence.clear()
            elif not answer.is_correct and any(
                pattern["question"] == answer.question_id and matches(pattern, answer.response)
                for pattern in item["patterns"]
            ):
                recovery.clear()
                evidence.add(answer.question_id)
        if evidence:
            practice = next((qid for qid in item["practice"] if trigger is None or qid != trigger[0]), None)
            result.append({"label": item["label"], "explanation": item["explanation"],
                           "preview": item["status"] != "reviewed", "evidence_count": len(evidence), "recurring": len(evidence) >= 2,
                           "practice_id": practice})
    return result
