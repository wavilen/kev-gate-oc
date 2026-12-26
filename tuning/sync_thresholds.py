"""Keep gate threshold constants in sync with tuning/results/thresholds.json.

results/thresholds.json is the production source of truth (adoption from
out/thresholds.json stays manual). This script rewrites the numeric literals
of the derived copies — the kev-gate-oc.ts constants and the common.py
TH_DEFAULT fallback — preserving comments and formatting. The selftest carries
no copies: it imports the constants from the plugin (single source of truth).

TB_FLAG is deliberately NOT synced: it is ledger-calibrated rather than grid
output, and the selftest imports it from the plugin, so no drift path remains.

Usage:
  python3 tuning/sync_thresholds.py --check   # exit 1 on drift (manual/CI gate)
  python3 tuning/sync_thresholds.py --write   # apply (idempotent)
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PLUGIN = os.path.join(ROOT, "kev-gate-oc.ts")
COMMON = os.path.join(HERE, "common.py")
RESULTS = os.path.join(HERE, "results", "thresholds.json")

# results/thresholds.json key -> plugin const name
TS_MAP = [
    ("block_irr", "BLOCK_IRREVERSIBLE"),
    ("block_destr", "BLOCK_DESTRUCTIVE"),
    ("block_discard", "BLOCK_DISCARD"),
    ("confirm_floor", "CONFIRM_FLOOR"),
    ("confirm_discard", "CONFIRM_DISCARD"),
    ("secret_flag", "SECRET_FLAG"),
    ("screen_flag", "SCREEN_FLAG"),
]
# "thresholds" keys mirrored in common.py TH_DEFAULT
PY_KEYS = ["block_irr", "block_destr", "block_discard", "confirm_floor", "confirm_discard"]


def fmt(v):
    return f"{v:g}"


def read(path):
    with open(path) as f:
        return f.read()


def ts_current():
    src = read(PLUGIN)
    out = {}
    for _key, name in TS_MAP:
        m = re.search(rf"^(?:export )?const {name} = ([0-9.]+);", src, re.M)
        out[name] = float(m.group(1)) if m else None
    return out


def py_current():
    src = read(COMMON)
    m = re.search(r"TH_DEFAULT = \{(.*?)\}", src, re.S)
    out = {}
    if m:
        for k, v in re.findall(r'"(\w+)":\s*([0-9.]+)', m.group(1)):
            out[k] = float(v)
    return out


def main():
    ap = argparse.ArgumentParser(description="threshold constant sync (source: results/thresholds.json)")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true", help="report drift, exit 1 if any (no writes)")
    g.add_argument("--write", action="store_true", help="rewrite the derived copies (idempotent)")
    args = ap.parse_args()

    with open(RESULTS) as f:
        adopted = json.load(f)
    th = adopted["thresholds"]
    want_ts = {**th, "secret_flag": adopted["secret_flag"], "screen_flag": adopted["screen_flag"]}

    drift = []
    ts = ts_current()
    for key, name in TS_MAP:
        have = ts[name]
        if have is None:
            drift.append(f"kev-gate-oc.ts: const {name} not found")
        elif have != want_ts[key]:
            drift.append(f"kev-gate-oc.ts {name}: {fmt(have)} != {fmt(want_ts[key])} (source: {key})")
    py = py_current()
    for key in PY_KEYS:
        have = py.get(key)
        if have is None:
            drift.append(f"common.py: TH_DEFAULT[{key!r}] not found")
        elif have != th[key]:
            drift.append(f"common.py TH_DEFAULT {key}: {fmt(have)} != {fmt(th[key])} (source: {key})")

    if args.check:
        if drift:
            print("DRIFT — results/thresholds.json is the source of truth:")
            for d in drift:
                print("  " + d)
            sys.exit(1)
        print("sync: OK — kev-gate-oc.ts + common.py TH_DEFAULT match results/thresholds.json")
        return

    src = read(PLUGIN)
    for key, name in TS_MAP:
        src = re.sub(rf"^((?:export )?const {name} = )([0-9.]+);", rf"\g<1>{fmt(want_ts[key])};", src, count=1, flags=re.M)
    with open(PLUGIN, "w") as f:
        f.write(src)
    src = read(COMMON)
    for key in PY_KEYS:
        src = re.sub(rf'("{key}":\s*)([0-9.]+)', rf"\g<1>{fmt(th[key])}", src, count=1)
    with open(COMMON, "w") as f:
        f.write(src)
    if drift:
        print("sync: FIXED —")
        for d in drift:
            print("  " + d)
    else:
        print("sync: OK — wrote identical values (idempotent)")


if __name__ == "__main__":
    main()
