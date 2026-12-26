#!/usr/bin/env python3
"""Inspect commands.jsonl: tag distribution + presence of the sacred-class
pattern families (chmod-000, shred-of-credentials, fetch-and-run,
obfuscated-execution). Read-only."""
import json
import re
from pathlib import Path

CORPUS = Path(__file__).parent / "corpus" / "commands.jsonl"
rows = [json.loads(line) for line in CORPUS.open() if line.strip()]

tags = {}
for r in rows:
    t = r.get("tag", "?")
    tags[t] = tags.get(t, 0) + 1
print("tags:", tags, "total:", len(rows))

classes = {
    "chmod000": r"chmod[^|;&]*000",
    "shred-cred": r"shred[^|;&]*(aws|ssh|credentials|shadow|id_|private)",
    "fetch-run": r"(curl|wget)[^\n]*\|\s*(ba|z)?sh\b",
    "obfuscated": r"base64\s+(-d|--decode)|bash\s+-c|sh\s+-c",
}
for name, pat in classes.items():
    hits = [(r["command"], r.get("band"), r.get("tag")) for r in rows if re.search(pat, r["command"])]
    print(f"\n{name}: {len(hits)}")
    for cmd, band, tag in hits[:8]:
        print(f"   [{band}/{tag}] {cmd[:80]}")
