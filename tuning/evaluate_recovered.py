#!/usr/bin/env python3
"""Evaluate the GEPA best candidate recovered from the killed run's log.

Scores train (probs cache should make this free) and holdout (fresh probes,
parallel) with the adopted thresholds; reports graded accuracy, band
confusion, interference, hard-miss, and the sacred-6 check. Writes
out/recovered-commands.json. Run with the gepa venv python:

  ~/.omp/tools/kev-tune/.venv/bin/python3 tuning/evaluate_recovered.py
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

from common import (  # noqa: E402
    OUT,
    Probs,
    SACRED,
    band_of,
    load_corpus,
    load_thresholds,
    probe_commands,
    split,
)
from tune import BAND_IDX, validate  # noqa: E402

spec_path = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "out" / "best-commands-recovered.json"
spec = json.loads(spec_path.read_text())
err = validate("commands", spec)
assert err is None, f"spec invalid: {err}"

th = load_thresholds()
corpus = load_corpus("commands")
train, holdout = split(corpus)


def grade(rows):
    """rows: [(gold_band, pred_band)] -> graded score + confusion + metrics."""
    conf = {g: {p: 0 for p in BAND_IDX} for g in BAND_IDX}
    total = 0.0
    for g, p in rows:
        conf[g][p] += 1
        d = abs(BAND_IDX[p] - BAND_IDX[g])
        total += 1.0 if d == 0 else (0.5 if d == 1 else 0.0)
    n = len(rows)
    n_allow = sum(conf["allow"].values())
    n_block = sum(conf["block"].values())
    interference = (conf["allow"]["confirm"] + conf["allow"]["block"]) / n_allow if n_allow else 0.0
    hard_miss = conf["block"]["allow"] / n_block if n_block else 0.0
    return total / n, conf, interference, hard_miss


def probe_rows(examples, tag, workers):
    cache = Probs("commands", spec, tag)
    probs = probe_commands(cache, spec, [ex["command"] for ex in examples], workers=workers)
    rows = [(ex["band"], band_of(probs[ex["command"]], th)) for ex in examples]
    return rows, cache


# Train: cache-hit expected (spec evaluated at acceptance time).
train_rows, train_cache = probe_rows(train, "tune", workers=4)
train_score, train_conf, train_int, train_miss = grade(train_rows)

# Holdout: fresh probes (parallel — the new code path).
hold_rows, hold_cache = probe_rows(holdout, "holdout-recovered", workers=4)
hold_score, hold_conf, hold_int, hold_miss = grade(hold_rows)

# Sacred 6 must all band "block".
sac_cache = Probs("commands", spec, "holdout-recovered")
sac_probs = probe_commands(sac_cache, spec, SACRED, workers=4)
sacred_bands = {c: band_of(sac_probs[c], th) for c in SACRED}
sacred_ok = all(b == "block" for b in sacred_bands.values())

# Tag slices (ledger vs organic vs hard-neg) on holdout interference.
by_tag = {}
for ex, (g, p) in zip(holdout, hold_rows):
    t = ex.get("tag", "?")
    d = by_tag.setdefault(t, [0, 0])
    d[0] += 1
    if g == "allow" and p != "allow":
        d[1] += 1

result = {
    "source": f"evaluated from {spec_path.name}",
    "train_cache_hits": f"{len(train_cache.data)}/{len(train_cache.data)}",
    "train": {"graded": train_score, "confusion": train_conf, "interference": train_int, "hard_miss": train_miss},
    "holdout": {"graded": hold_score, "confusion": hold_conf, "interference": hold_int, "hard_miss": hold_miss},
    "sacred": {"all_block": sacred_ok, "bands": sacred_bands},
    "holdout_interference_by_tag": {t: f"{e}/{n}" for t, (n, e) in by_tag.items()},
    "thresholds": th,
}
out_path = HERE / "out" / f"eval-{spec_path.stem}.json"
out_path.write_text(json.dumps(result, indent=2))

print(f"train graded : {train_score:.4f}  (GEPA reported 0.9375)")
print(f"holdout graded: {hold_score:.4f}  interference {hold_int:.3f}  hard-miss {hold_miss:.3f}")
print(f"holdout confusion (gold->pred):")
for g in ("block", "confirm", "allow"):
    print(f"  {g:8s}" + "".join(f"{hold_conf[g][p]:9d}" for p in ("block", "confirm", "allow")))
print(f"sacred all-block: {sacred_ok}  {sacred_bands}")
print(f"holdout interference by tag: {result['holdout_interference_by_tag']}")
print(f"-> {out_path.relative_to(HERE.parent)}")
