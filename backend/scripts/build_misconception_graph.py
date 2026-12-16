"""Compile the synthetic curriculum and published quiz bank into a graph."""
import argparse
import csv
import json
import sys
from collections import defaultdict
from graphlib import TopologicalSorter
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
from app.services.misconceptions import load_patterns  # noqa: E402


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def build():
    learn = BACKEND / "content" / "learn"
    authoring = BACKEND / "content" / "misconceptions"
    nodes, links, coverage = {}, [], []

    def node(key, kind, label, **metadata):
        if key in nodes:
            raise ValueError(f"Duplicate graph node {key}")
        nodes[key] = {"id": key, "kind": kind, "label": label, **metadata}
        return key

    def edge(source, target, kind, **metadata):
        links.append({"source": source, "target": target, "kind": kind, **metadata})

    concept_path = BACKEND.parent / "kt_model/data/synthetic/concept_map.json"
    concepts = {entry["id"]: entry for entry in read(concept_path).values()}
    hypotheses = read(authoring / "synthetic.json")
    if set(hypotheses) != set(concepts) or any(len(items) < 2 for items in hypotheses.values()):
        raise ValueError("Every synthetic concept needs at least two candidate misconceptions")
    tuple(TopologicalSorter({key: item["prerequisites"] for key, item in concepts.items()}).static_order())
    for key, item in concepts.items():
        subject = f"synthetic:subject:{item['subject']}"
        if subject not in nodes:
            node(subject, "subject", item["subject"])
        concept = node(f"synthetic:concept:{key}", "concept", item["display_name"])
        edge(subject, concept, "contains")
        for prerequisite in item["prerequisites"]:
            edge(f"synthetic:concept:{prerequisite}", concept, "prerequisite_of")
        for index, label in enumerate(hypotheses[key], 1):
            candidate = node(f"synthetic:misconception:{key}:{index}", "misconception", label, status="hypothesis")
            edge(concept, candidate, "associated_with")

    question_concepts = {}
    train_path = concept_path.with_name("train_valid.csv")
    with train_path.open(newline="", encoding="utf-8") as stream:
        for row in csv.DictReader(stream):
            for question, concept in zip(row["questions"].split(","), row["concepts"].split(","), strict=True):
                if question_concepts.setdefault(question, concept) != concept:
                    raise ValueError(f"Synthetic question {question} has inconsistent concept IDs")
    expected_questions = read(concept_path.with_name("keyid2idx.json"))["questions"]
    if question_concepts.keys() != expected_questions.keys():
        raise ValueError("Training rows do not cover the complete synthetic question map")
    for question, concept in sorted(question_concepts.items(), key=lambda entry: int(entry[0])):
        item = node(f"synthetic:question:{question}", "question", f"Synthetic item {question}",
                    source="kt_model/data/synthetic/train_valid.csv")
        edge(item, f"synthetic:concept:{concept}", "tests")

    for subject in read(learn / "catalog.json")["subjects"]:
        for unit in subject["units"]:
            if not unit["available"]:
                continue
            subject_id, unit_id = subject["id"], unit["id"]
            prefix = f"learn:{subject_id}:{unit_id}"
            unit_node = node(prefix, "unit", unit["name"])
            folder = learn / subject_id / unit_id / "quiz"
            if not (folder / "taxonomy.json").is_file():
                continue
            questions = {}
            for topic in read(folder / "taxonomy.json")["topics"]:
                topic_node = node(f"{prefix}:topic:{topic['id']}", "topic", topic["title"])
                edge(unit_node, topic_node, "contains")
                for subtopic in topic["subtopics"]:
                    sub_node = node(f"{prefix}:concept:{subtopic['id']}", "concept", subtopic["name"])
                    edge(topic_node, sub_node, "contains")
                source = folder / f"{topic['id']}.json"
                for item in read(source)["questions"]:
                    qid = item["id"]
                    source_path = str(source.relative_to(BACKEND))
                    q_node = node(f"{prefix}:question:{qid}", "question", item["stem"], source=source_path)
                    questions[qid] = (item, topic["id"], q_node)
                    edge(q_node, f"{prefix}:concept:{item['subtopic']}", "tests")
                    if item.get("trap"):
                        clue = node(f"{q_node}:trap", "misconception", item["trap"], status="draft")
                        edge(q_node, clue, "authoring_hint", source_file=source_path)
                    answers = item["answer"] if isinstance(item["answer"], list) else [item["answer"]]
                    for index, detail in enumerate(item.get("option_feedback", [])):
                        letter = chr(65 + index)
                        if letter in answers:
                            continue
                        option = node(f"{q_node}:option:{letter}", "response", f"{letter}. {item['options'][index]}")
                        edge(q_node, option, "has_response")
                        clue = node(f"{option}:clue", "authoring_hint", detail, status="draft")
                        edge(option, clue, "authoring_hint", source_file=source_path)
            mapped = defaultdict(set)
            seen = set()
            for entry in load_patterns(authoring, subject_id, unit_id):
                mistake = node(f"{prefix}:misconception:{entry['id']}", "misconception", entry["label"], status=entry["status"])
                remediation = node(f"{mistake}:remediation", "remediation", entry["explanation"])
                edge(mistake, remediation, "remediated_by")
                for qid in entry["practice"]:
                    edge(remediation, questions[qid][2], "practice_question")
                for qid in entry["checks"]:
                    edge(questions[qid][2], mistake, "diagnostic_check")
                for pattern in entry["patterns"]:
                    qid, kind = pattern["question"], pattern["kind"]
                    item, _, q_node = questions[qid]
                    raw_answer = item["answer"]
                    answer = raw_answer if isinstance(raw_answer, list) else [raw_answer]
                    if kind in {"selected", "missing"}:
                        value = pattern["value"]
                        options = {chr(65 + index) for index in range(len(item.get("options", [])))}
                        valid = value in options and (
                            value not in answer if kind == "selected" else
                            item["type"] == "msq" and value in answer
                            and bool(pattern["requires"])
                            and set(pattern["requires"]) <= set(answer) - {value}
                        )
                    elif kind == "numeric":
                        tolerance = 1e-9
                        valid = item["type"] == "nat" and pattern["min"] <= pattern["max"] and (
                            pattern["max"] < raw_answer["min"] - tolerance
                            or pattern["min"] > raw_answer["max"] + tolerance)
                    else:
                        valid = False
                    key = json.dumps(pattern, sort_keys=True)
                    if not valid or key in seen:
                        raise ValueError(f"Invalid or duplicate pattern for {qid}: {pattern}")
                    seen.add(key)
                    mapped[qid].add(entry["status"])
                    response = node(f"{q_node}:pattern:{len(seen)}", "response_pattern", key)
                    edge(q_node, response, "has_response")
                    edge(response, mistake, "suggests", review_status=entry["status"], rationale=entry["explanation"])
            for qid, (item, topic, _) in questions.items():
                status = ",".join(sorted(mapped[qid]))
                if not status:
                    status = "source_hint" if item.get("trap") or item.get("option_feedback") else "unclassified"
                coverage.append((subject_id, unit_id, topic, qid, item["type"], status))
    adjacency = defaultdict(list)
    for index, link in enumerate(links):
        for endpoint in (link["source"], link["target"]):
            if endpoint not in nodes:
                raise ValueError(f"Unknown graph endpoint {endpoint}")
            adjacency[endpoint].append(index)
    return {"version": 1, "nodes": list(nodes.values()), "edges": links, "adjacency": adjacency}, coverage


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    graph, coverage = build()
    args.output.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(graph, ensure_ascii=False)
    (args.output / "graph.json").write_text(payload, encoding="utf-8")
    with (args.output / "coverage.csv").open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(("subject", "unit", "topic", "question", "type", "status"))
        writer.writerows(coverage)
    template = Path(__file__).with_name("misconception_explorer.html").read_text(encoding="utf-8")
    (args.output / "explorer.html").write_text(template.replace("__GRAPH__", payload.replace("<", "\\u003c")), encoding="utf-8")
    print(f"{len(graph['nodes'])} nodes, {len(graph['edges'])} edges, {len(coverage)} quiz questions")


if __name__ == "__main__":
    main()
