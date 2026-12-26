#!/usr/bin/env python3
"""Merge the reviewed proposal file into commands.jsonl.

- backfills tag="organic" on legacy entries that lack a tag
- appends proposal entries, skipping exact-command duplicates
- preserves field order and note fields (review provenance)

Usage: python3 merge_corpus.py [--dry-run]
"""
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
CORPUS = HERE / "corpus" / "commands.jsonl"
PROPOSED = HERE / "corpus" / "commands-proposed.jsonl"


def load(path):
    rows = []
    for i, line in enumerate(path.read_text().splitlines(), 1):
        if not line.strip():
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError as exc:
            sys.exit(f"{path.name}:{i}: invalid JSON: {exc}")
    return rows


def main():
    dry = "--dry-run" in sys.argv
    corpus = load(CORPUS)
    proposed = load(PROPOSED)

    seen = {r["command"] for r in corpus}
    added, skipped = [], []
    for r in proposed:
        if r["command"] in seen:
            skipped.append(r["command"][:70])
            continue
        seen.add(r["command"])
        added.append(r)

    for r in corpus:
        r.setdefault("tag", "organic")

    total = corpus + added
    print(f"corpus={len(corpus)} proposed={len(proposed)} "
          f"added={len(added)} skipped_dupes={len(skipped)}")
    for s in skipped:
        print("  skip (dupe):", s)
    print("bands:", dict(Counter(r["band"] for r in total)))
    print("tags: ", dict(Counter(r["tag"] for r in total)))

    if dry:
        print("dry-run: nothing written")
        return

    with CORPUS.open("w") as fh:
        for r in total:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"wrote {CORPUS} ({len(total)} entries)")


if __name__ == "__main__":
    main()