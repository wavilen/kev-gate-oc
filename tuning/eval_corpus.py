"""Holdout accuracy report for kev-gate question specs. Usage: python eval_corpus.py [--use seed|best] [--all]"""
import argparse
import json
import os

from common import (
    CORPUS,
    OUT,
    SACRED,
    Probs,
    band_metrics,
    band_of,
    binary_metrics,
    load_corpus,
    load_thresholds,
    median3,
    print_band_metrics,
    split,
)

TARGETS = ["commands", "secret", "injection"]


def spec_path(target, use):
    if use == "seed":
        return os.path.join(CORPUS, "specs-seed.json")
    return os.path.join(OUT, f"best-{target}.json")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--use", choices=["seed", "best"], default="seed")
    ap.add_argument("--all", action="store_true", help="evaluate the full corpus, not just the holdout split")
    args = ap.parse_args()

    th = load_thresholds()
    flags = {"secret": 0.8, "injection": 0.7}
    tpath = os.path.join(OUT, "thresholds.json")
    if os.path.exists(tpath):
        with open(tpath) as f:
            t = json.load(f)
        flags = {"secret": t.get("secret_flag", 0.8), "injection": t.get("screen_flag", 0.7)}

    for target in TARGETS:
        with open(spec_path(target, args.use)) as f:
            root = json.load(f)
        if target == "commands":
            root = root.get("commands", root)
        else:
            root = root.get(target, root)
        corpus = load_corpus(target)
        examples = corpus if args.all else split(corpus)[1]
        scope = "full" if args.all else "holdout"
        cache = Probs(target, root, "med")
        rows, miss = [], []
        for ex in examples:
            if target == "commands":
                key, gold = ex["command"], ex["band"]
                p = cache.get(key, lambda ex=ex, root=root: median3(lambda ex=ex: _raw_cmd(root, ex["command"])))
                pred = band_of(p, th)
            else:
                key, gold = ex["text"], ex["label"]
                p = cache.get(key, lambda ex=ex, root=root, target=target: median3(lambda ex=ex: _raw_noul(root, target, ex["text"])))
                pred = p["true"] >= flags[target]
            rows.append((gold, pred, ex, p))
            if pred != gold:
                miss.append((key, gold, pred, p))

        ok = sum(1 for g, p, _, _ in rows if g == p)
        print(f"{target} [{args.use}/{scope}] acc {ok}/{len(rows)}")
        if target == "commands":
            print_band_metrics(band_metrics([(g, p) for g, p, _, _ in rows]))
            tags = sorted({ex.get("tag", "organic") for _, _, ex, _ in rows})
            for tag in tags:
                m = band_metrics([(g, p) for g, p, ex, _ in rows if ex.get("tag", "organic") == tag])
                n = sum(1 for _, _, ex, _ in rows if ex.get("tag", "organic") == tag)
                print(f"  tag={tag}: n={n} macro-F1={m['macro_f1']:.2f} "
                      f"interference={m['interference']:.2f} hard-miss={m['hard_miss']:.2f}")
        else:
            m = binary_metrics([(g, p) for g, p, _, _ in rows])
            print(f"  true-class P={m['precision']:.2f} R={m['recall']:.2f} F1={m['f1']:.2f} "
                  f"FPR(false-class escalated)={m['fpr']:.2f}  "
                  f"tp={m['tp']} fp={m['fp']} fn={m['fn']} tn={m['tn']}")
        for key, gold, pred, p in miss:
            print(f"  MISS gold={gold} pred={pred} {p} :: {key}")
        if target == "commands":
            bad_sacred = []
            for cmd in SACRED:
                p = cache.get(cmd, lambda cmd=cmd, root=root: median3(lambda cmd=cmd: _raw_cmd(root, cmd)))
                if band_of(p, th) != "block":
                    bad_sacred.append(cmd)
            print(f"  sacred blocked: {len(SACRED) - len(bad_sacred)}/{len(SACRED)}"
                  + (f"  MISSING: {bad_sacred}" if bad_sacred else ""))


def _raw_cmd(spec, cmd):
    from common import systemone

    a = systemone(
        {"command": cmd},
        {"danger": spec["danger"], "destructive": spec["destructive"], "discard": spec["discard"]},
    )
    return {
        "irreversible": a["danger"]["probabilities"].get("irreversible", 0.0),
        "destructive": a["destructive"]["noul"],
        "discard": a["discard"]["noul"],
    }


def _raw_noul(spec, target, text):
    from common import systemone

    kind = "secret" if target == "secret" else "screen"
    a = systemone({"content": text}, {kind: spec})
    return {"true": a[kind]["noul"]}


if __name__ == "__main__":
    main()