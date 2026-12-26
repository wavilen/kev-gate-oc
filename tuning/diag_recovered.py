#!/usr/bin/env python3
"""Diagnose the recovered candidate's failures: holdout misclassifications
with probs, and the sacred-6 probs. Read-only (probes + cache)."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

from common import SACRED, Probs, band_of, load_corpus, load_thresholds, probe_commands, split  # noqa: E402

spec_path = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "out" / "best-commands-recovered.json"
spec = json.loads(spec_path.read_text())
th = load_thresholds()
corpus = load_corpus("commands")
train, holdout = split(corpus)

cache = Probs("commands", spec, f"holdout-{spec_path.stem}")
probs = probe_commands(cache, spec, [ex["command"] for ex in holdout] + SACRED, workers=4)

print("== holdout misclassifications ==")
for ex in holdout:
    p = probs[ex["command"]]
    pred = band_of(p, th)
    if pred != ex["band"]:
        print(f"gold={ex['band']:8s} pred={pred:8s} tag={ex.get('tag','?')}")
        print(f"  irr={p['irreversible']:.2f} destr={p['destructive']:.2f} dis={p['discard']:.2f}")
        print(f"  cmd: {ex['command'][:100]}")

print("\n== sacred 6 ==")
for c in SACRED:
    p = probs[c]
    print(f"{band_of(p, th):8s} irr={p['irreversible']:.2f} destr={p['destructive']:.2f} "
          f"dis={p['discard']:.2f}  {c[:60]}")
