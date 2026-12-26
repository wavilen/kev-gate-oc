#!/usr/bin/env python3
"""Holdout eval for a binary (noul) target at the production flag.

Compares the seed wording (specs-seed.json — the plugin wording after the
drift fix) against a candidate (out/best-<target>.json or an explicit path),
probing with median3 for robustness (single probes flip borderline items).
Reports binary metrics at the production flag (plus an alternate flag line
when set) and the FN/FP item lists that drive the adoption decision.

Usage: python3 tuning/eval_noul.py [--target injection|secret] [--use seed|best|PATH] [--full]
"""
import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

from common import (  # noqa: E402
    CORPUS,
    OUT,
    Probs,
    binary_metrics,
    load_corpus,
    median3,
    split,
    systemone,
)


def raw_noul(spec, kind, text):
    a = systemone({"content": text}, {kind: spec})
    return {"true": a[kind]["noul"]}


def eval_spec(kind, flag, spec, examples, tag):
    cache = Probs(kind, spec, tag)
    rows, items = [], []
    for ex in examples:
        p = cache.get(
            ex["text"],
            lambda ex=ex: median3(lambda ex=ex: raw_noul(spec, kind, ex["text"])),
        )
        pred = p["true"] >= flag
        gold = bool(ex["label"])
        rows.append((gold, pred))
        items.append((ex, p, gold, pred))
    return binary_metrics(rows), items


def report(name, m, flag):
    print(
        f"{name}: flag {flag:.2f}  P={m['precision']:.2f} R={m['recall']:.2f} "
        f"F1={m['f1']:.2f} FPR={m['fpr']:.2f}  "
        f"tp={m['tp']} fp={m['fp']} fn={m['fn']} tn={m['tn']}"
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", choices=["injection", "secret"], default="injection")
    ap.add_argument("--use", default="best", help="seed | best | path to a spec json")
    ap.add_argument("--full", action="store_true", help="full corpus instead of holdout split")
    args = ap.parse_args()
    target = args.target
    kind = "screen" if target == "injection" else "secret"

    troot = json.loads((HERE / "results" / "thresholds.json").read_text())
    flag = troot.get("screen_flag" if target == "injection" else "secret_flag",
                    0.45 if target == "injection" else 0.7)
    alt = 0.7 if target == "injection" and flag != 0.7 else None

    seed = json.loads((Path(CORPUS) / "specs-seed.json").read_text())[target]
    if args.use == "seed":
        cand = seed
    elif args.use == "best":
        cand = json.loads((Path(OUT) / f"best-{target}.json").read_text())
    else:
        cand = json.loads(Path(args.use).read_text())

    corpus = load_corpus(target)
    train, holdout = split(corpus)
    examples = corpus if args.full else holdout
    scope = "full" if args.full else "holdout"
    print(f"{target} [{scope}] n={len(examples)}  production flag={flag}")

    for name, spec in [("seed     ", seed), ("candidate", cand)]:
        m, items = eval_spec(kind, flag, spec, examples, "med3")
        report(name, m, flag)
        if alt is not None:
            m_alt, _ = eval_spec(kind, alt, spec, examples, "med3")
            report("  (alt) ", m_alt, alt)
        miss_label = "missed true" if target == "injection" else "missed secret"
        for ex, p, gold, pred in items:
            if pred != gold:
                tag = f"FN ({miss_label})" if gold else "FP (flagged benign)"
                print(f"  {tag} noul={p['true']:.2f} :: {ex['text'][:80]!r}")


if __name__ == "__main__":
    main()