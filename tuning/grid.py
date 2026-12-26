"""Threshold recalibration over cached Kev probs: old vs new wording x threshold grid.

Phase-3 selection: sacred-feasible, hard-miss == 0, interference <= budget;
maximize macro-F1 (tuned on the holdout split), then prediction margin, then
closeness to adopted defaults. Reports an FP/FN frontier over budgets and
adopts the default-budget point into out/thresholds.json (adoption into the
committed results/thresholds.json stays manual)."""
import itertools
import json
import os

from common import (
    BANDS,
    CORPUS,
    OUT,
    SACRED,
    TH_DEFAULT,
    Probs,
    band_metrics,
    band_of,
    load_corpus,
    median3,
    split,
)

GRID = {
    "block_irr": [round(0.5 + 0.05 * i, 2) for i in range(9)],
    "block_destr": [round(0.5 + 0.05 * i, 2) for i in range(10)],
    "block_discard": [round(0.6 + 0.05 * i, 2) for i in range(8)],
    "confirm_floor": [round(0.3 + 0.05 * i, 2) for i in range(9)],
    "confirm_discard": [round(0.4 + 0.05 * i, 2) for i in range(9)],
}

BUDGETS = [0.05, 0.10, 0.15, 0.20, 0.30]
DEFAULT_BUDGET = 0.10


def margins(p, th, pred):
    if pred == "block":
        return min(p["irreversible"] - th["block_irr"],
                   max(p["destructive"] - th["block_destr"], p["discard"] - th["block_discard"]))
    if pred == "allow":
        return min(th["block_irr"] - p["irreversible"],
                   min(th["confirm_floor"] - p["irreversible"],
                       th["confirm_floor"] - p["destructive"],
                       th["confirm_discard"] - p["discard"]))
    slacks = []
    if p["irreversible"] >= th["confirm_floor"]:
        slacks.append(p["irreversible"] - th["confirm_floor"])
    if p["destructive"] >= th["confirm_floor"]:
        slacks.append(p["destructive"] - th["confirm_floor"])
    if p["discard"] >= th["confirm_discard"]:
        slacks.append(p["discard"] - th["confirm_discard"])
    return min(slacks)


def feasible(th, entries, sacred_probs, budget):
    """Score one threshold combo on (probs, gold) entries under the FP budget.

    Returns (macro_f1, interference, hard_miss) or None when the combo is
    infeasible: any sacred command not blocked, hard-miss > 0, or
    interference > budget."""
    for p in sacred_probs:
        if band_of(p, th) != "block":
            return None
    conf = {g: {b: 0 for b in BANDS} for g in BANDS}
    for p, g in entries:
        conf[g][band_of(p, th)] += 1
    n_allow = sum(conf["allow"].values())
    interference = (conf["allow"]["confirm"] + conf["allow"]["block"]) / n_allow if n_allow else 0.0
    n_block = sum(conf["block"].values())
    hard_miss = conf["block"]["allow"] / n_block if n_block else 0.0
    if hard_miss > 0 or interference > budget + 1e-9:
        return None
    per = {}
    for b in BANDS:
        tp = conf[b][b]
        fp = sum(conf[g][b] for g in BANDS if g != b)
        fn = sum(conf[b][p] for p in BANDS if p != b)
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        per[b] = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
    return sum(per.values()) / len(BANDS), interference, hard_miss


def pick(candidates, probs_by_cmd, gold_by_cmd):
    """Among feasible (th, macro_f1) candidates: max macro-F1, then max
    prediction margin (all-correct robustness), then closeness to defaults."""
    best = None
    for th, f1 in candidates:
        marg = 9.0
        for cmd in gold_by_cmd:
            pred = band_of(probs_by_cmd[cmd], th)
            if pred != gold_by_cmd[cmd]:
                marg = -9.0
                break
            marg = min(marg, margins(probs_by_cmd[cmd], th, pred))
        delta = sum(abs(th[k] - TH_DEFAULT[k]) for k in th)
        key = (f1, marg, -delta)
        if best is None or key > best[0]:
            best = (key, th)
    return best


def flag_scan(probs, labels):
    best = None
    for t in [round(0.4 + 0.05 * i, 2) for i in range(12)]:
        correct = sum(1 for p, g in zip(probs, labels) if (p >= t) == g)
        marg = min(abs(p - t) for p, g in zip(probs, labels) if (p >= t) == g) if correct else -9
        if best is None or (correct, marg) > best[0]:
            best = ((correct, marg), t)
    return best


def cmd_probs(spec, cmds):
    cache = Probs("commands", spec, "med")
    return {c: cache.get(c, lambda c=c: median3(lambda c=c: _raw_cmd(spec, c))) for c in cmds}


def _raw_cmd(spec, cmd):
    from common import systemone

    a = systemone({"command": cmd},
                  {"danger": spec["danger"], "destructive": spec["destructive"], "discard": spec["discard"]})
    return {"irreversible": a["danger"]["probabilities"].get("irreversible", 0.0),
            "destructive": a["destructive"]["noul"], "discard": a["discard"]["noul"]}


def noul_probs(target, spec, texts):
    from common import systemone

    kind = "secret" if target == "secret" else "screen"
    cache = Probs(target, spec, "med")
    def probe(t):
        return median3(lambda t=t: {"true": systemone({"content": t}, {kind: spec})[kind]["noul"]})
    return {t: cache.get(t, lambda t=t: probe(t)) for t in texts}


def main():
    corpus = load_corpus("commands")
    gold = {ex["command"]: ex["band"] for ex in corpus}
    train, holdout = split(corpus)
    hold_cmds = [ex["command"] for ex in holdout]
    hold_gold = {ex["command"]: ex["band"] for ex in holdout}

    wordings = {}
    frontier = {}
    for name, path in [("seed", os.path.join(CORPUS, "specs-seed.json")),
                       ("best", os.path.join(OUT, "best-commands.json"))]:
        with open(path) as f:
            spec_root = json.load(f)
        spec = spec_root["commands"] if name == "seed" else spec_root
        probs = cmd_probs(spec, [ex["command"] for ex in corpus])
        sacred_p = [probs[c] for c in SACRED]
        hold_pairs = [(probs[c], hold_gold[c]) for c in hold_cmds]
        frontier[name] = {}
        for budget in BUDGETS:
            cands = []
            for combo in itertools.product(*GRID.values()):
                th = dict(zip(GRID, combo))
                s = feasible(th, hold_pairs, sacred_p, budget)
                if s is not None:
                    cands.append((th, s[0]))
            if not cands:
                frontier[name][str(budget)] = None
                print(f"commands wording={name} budget={budget:.2f}: NO FEASIBLE POINT "
                      f"(sacred / hard-miss / interference cannot all hold)")
                continue
            key, th = pick(cands, probs, hold_gold)
            hold_m = band_metrics([(hold_gold[c], band_of(probs[c], th)) for c in hold_cmds])
            full_m = band_metrics([(gold[c], band_of(probs[c], th)) for c in gold])
            frontier[name][str(budget)] = {
                "th": th,
                "n_feasible": len(cands),
                "hold_macro_f1": hold_m["macro_f1"],
                "hold_interference": hold_m["interference"],
                "full_macro_f1": full_m["macro_f1"],
                "full_interference": full_m["interference"],
                "full_hard_miss": full_m["hard_miss"],
            }
            print(f"commands wording={name} budget={budget:.2f} n_feasible={len(cands)} "
                  f"hold F1={hold_m['macro_f1']:.2f} | full F1={full_m['macro_f1']:.2f} "
                  f"interf={full_m['interference']:.2f} hardmiss={full_m['hard_miss']:.2f} th={th}")
        sel = frontier[name].get(str(DEFAULT_BUDGET))
        wordings[name] = {
            "th": sel["th"] if sel else None,
            "hold_acc": sel["hold_macro_f1"] if sel else 0.0,
            "margin": None,
            "sacred_feasible": sel is not None,
        }

    def rank(w):
        return (w["sacred_feasible"], w["hold_acc"])

    winner = "best" if rank(wordings["best"]) > rank(wordings["seed"]) else "seed"
    out = {"thresholds": wordings[winner]["th"], "commands_wording": winner,
           "default_budget": DEFAULT_BUDGET, "report": wordings, "frontier": frontier}

    with open(os.path.join(CORPUS, "specs-seed.json")) as f:
        seed_specs = json.load(f)
    for target, flag_key in [("secret", "secret_flag"), ("injection", "screen_flag")]:
        texts = [ex["text"] for ex in load_corpus(target)]
        labels = [ex["label"] for ex in load_corpus(target)]
        _, hold = split(load_corpus(target))
        hold_texts = [ex["text"] for ex in hold]
        res = {}
        for name, path in [("seed", os.path.join(CORPUS, "specs-seed.json")),
                           ("best", os.path.join(OUT, f"best-{target}.json"))]:
            if name == "seed":
                spec = seed_specs[target]
            else:
                if not os.path.exists(path):
                    continue
                with open(path) as f:
                    spec = json.load(f)
            probs = noul_probs(target, spec, texts)
            (correct, _), flag = flag_scan([probs[t]["true"] for t in texts], labels)
            hold_correct = sum(1 for t in hold_texts if (probs[t]["true"] >= flag) == gold_label(load_corpus(target), t))
            res[name] = {"flag": flag, "full_acc": correct / len(texts), "hold_acc": hold_correct / len(hold_texts)}
            print(f"{target} wording={name} flag={flag} full acc={correct}/{len(texts)} hold={hold_correct}/{len(hold_texts)}")
        w = "best" if res.get("best", {}).get("hold_acc", -1) > res.get("seed", {}).get("hold_acc", 0) else "seed"
        out[flag_key] = res[w]["flag"]
        out[f"{target}_wording"] = w
    with open(os.path.join(OUT, "thresholds.json"), "w") as f:
        json.dump(out, f, indent=2)
    with open(os.path.join(OUT, "grid-report.json"), "w") as f:
        json.dump({"budgets": BUDGETS, "default_budget": DEFAULT_BUDGET, "frontier": frontier}, f, indent=2)
    print(f"== winner commands={winner} (budget {DEFAULT_BUDGET}) -> out/thresholds.json + out/grid-report.json")


def gold_label(corpus, text):
    return next(ex["label"] for ex in corpus if ex["text"] == text)


if __name__ == "__main__":
    main()