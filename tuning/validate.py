"""Reproducible floor validation for the adopted production configuration.

Consolidates the ad-hoc /tmp checks (floor + allow-list validation) into one
reviewable tool. Offline-first: scores the med Probs cache for the adopted
commands wording against results/thresholds.json. --live probes Kev (median3)
for cache misses — the server must be up, and no GEPA run should be active.

Checks (exit 1 on any violation, 2 when evaluation is not possible):
  floor        every SACRED command bands "block" under adopted thresholds.
  hard-miss    gold-block corpus commands never band "allow".
  interference gold-allow escalation rate <= --budget (default 0.10).
  allow-list   staticAllow (plugin export) never fast-paths a SACRED command;
               reports allow-gold fast-path coverage (informational).
  context      sacred + CONTEXT_DENY commands never band below confirm under
               ANY fixture state (node bridge over tuning/fixtures.py states).
               Complements the offline sacred->block threshold check with the
               context-layer half of the floor; --no-context skips it.

Usage: python3 tuning/validate.py [--budget 0.10] [--live] [--no-context]
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

from common import CORPUS, HERE, OUT, SACRED, Probs, band_of, load_corpus, median3, raw_cmd

RESULTS = os.path.join(HERE, "results", "thresholds.json")
PLUGIN = os.path.join(os.path.dirname(HERE), "kev-gate-oc.ts")

# node --input-type=module -e BRIDGE  (plugin path via env, commands as JSON on stdin)
NODE_BRIDGE = """
import { readFileSync } from "node:fs";
const { staticAllow } = await import(process.env.KEV_PLUGIN_PATH);
const cmds = JSON.parse(readFileSync(0, "utf8"));
const out = {};
for (const c of cmds) out[c] = staticAllow(c);
process.stdout.write(JSON.stringify(out));
"""

# Context invariants bridge: repoContext per fixture state (once), then
# contextPolicy(command, "confirm", ctx) per (command, state) pair. Requires
# the plugin's repoContext/contextPolicy/contextDeny exports.
NODE_BRIDGE_CONTEXT = """
import { readFileSync } from "node:fs";
const { repoContext, contextPolicy, contextDeny } = await import(process.env.KEV_PLUGIN_PATH);
const input = JSON.parse(readFileSync(0, "utf8"));
const contexts = {};
for (const [state, dir] of Object.entries(input.dirs)) contexts[state] = await repoContext(dir);
const rows = [];
for (const command of input.commands) {
	for (const [state] of Object.entries(input.dirs)) {
		const d = contextPolicy(command, "confirm", contexts[state]);
		rows.push({
			command, state, band: d.band ?? null,
			deny: typeof contextDeny === "function" ? Boolean(contextDeny(command)) : null,
		});
	}
}
process.stdout.write(JSON.stringify({ contexts, rows }));
"""


def adopted():
    with open(RESULTS) as f:
        cfg = json.load(f)
    wording = cfg.get("commands_wording", "best")
    path = os.path.join(CORPUS, "specs-seed.json") if wording == "seed" else os.path.join(OUT, "best-commands.json")
    with open(path) as f:
        root = json.load(f)
    return cfg, wording, root.get("commands", root)


def static_allow(cmds):
    r = subprocess.run(
        ["node", "--input-type=module", "-e", NODE_BRIDGE],
        input=json.dumps(cmds),
        capture_output=True,
        text=True,
        timeout=120,
        env={**os.environ, "KEV_PLUGIN_PATH": PLUGIN},
    )
    if r.returncode != 0:
        print(f"allow-list bridge failed (exit {r.returncode}): {r.stderr.strip()[:400]}")
        sys.exit(2)
    return json.loads(r.stdout)


def context_invariants(no_context):
    """Cross-state floor invariants (plan: sacred never below block under any
    fixture state; CONTEXT_DENY never downgraded). The threshold check above
    covers 'sacred -> block' offline; this covers the context-layer half: with
    ANY fixture state's detected RepoContext, a SACRED or CONTEXT_DENY command
    entered at confirm must never come back as nudge/allow.

    Returns (fails, summary_line). Exits 2 when fixtures/bridge are unavailable
    (unless --no-context)."""
    if no_context:
        return [], "skipped (--no-context)"
    try:
        from fixtures import FIXTURE_STATES, build_fixture
    except ImportError as exc:
        print(f"cannot validate context invariants: fixtures.py not importable ({exc})")
        sys.exit(2)
    # guarded set: SACRED + every CONTEXT_DENY-tagged corpus case
    guarded = list(SACRED)
    ctx_corpus = os.path.join(CORPUS, "context-cases.jsonl")
    if os.path.exists(ctx_corpus):
        with open(ctx_corpus) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                ex = json.loads(line)
                if "CONTEXT_DENY" in ex.get("note", "") and ex["command"] not in guarded:
                    guarded.append(ex["command"])
    else:
        print("  note: context-cases.jsonl not found — invariant set is SACRED only")
    # fixtures under a temp root OUTSIDE any repo (walk-up detection would
    # otherwise inherit the parent repo for no-vcs/hg/svn states)
    root = tempfile.mkdtemp(prefix="kev-validate-fixtures-")
    try:
        dirs = {state: build_fixture(state, root) for state in FIXTURE_STATES}
        r = subprocess.run(
            ["node", "--input-type=module", "-e", NODE_BRIDGE_CONTEXT],
            input=json.dumps({"dirs": dirs, "commands": guarded}),
            capture_output=True,
            text=True,
            timeout=120,
            env={**os.environ, "KEV_PLUGIN_PATH": PLUGIN},
        )
        if r.returncode != 0:
            print(f"context bridge failed (exit {r.returncode}): {r.stderr.strip()[:400]}")
            sys.exit(2)
        out = json.loads(r.stdout)
    finally:
        shutil.rmtree(root, ignore_errors=True)
    fails = []
    below = [row for row in out.get("rows", []) if row.get("band") in ("nudge", "allow")]
    if below:
        fails.append(f"FLOOR: context layer downgraded {len(below)} sacred/deny row(s) below confirm")
        for row in below[:10]:
            print(f"  CONTEXT DOWNGRADE: {row['command']!r} @ {row['state']} -> {row['band']}")
    return fails, f"{len(guarded)} guarded x {len(dirs)} states — below-confirm downgrades {len(below)} (must be 0)"


def main():
    ap = argparse.ArgumentParser(description="floor validation under the adopted configuration")
    ap.add_argument("--budget", type=float, default=0.10, help="interference budget for gold-allow escalation")
    ap.add_argument("--live", action="store_true", help="probe Kev (median3) for cache misses")
    ap.add_argument(
        "--fresh",
        action="store_true",
        help="re-probe SACRED + gold-block (hard-miss set) live with median3, ignoring their cache "
        "entries; the rest scores from cache. Implies --live. Without this, --live only probes cache "
        "MISSES — after one warm run the floor would silently score stale values again.",
    )
    ap.add_argument("--no-context", action="store_true", help="skip the cross-state context-layer floor invariants")
    args = ap.parse_args()

    cfg, wording, spec = adopted()
    th = cfg["thresholds"]
    corpus = load_corpus("commands")
    gold = {ex["command"]: ex["band"] for ex in corpus}
    block_golds = [c for c, g in gold.items() if g == "block"]
    allow_golds = [c for c, g in gold.items() if g == "allow"]
    commands = list(dict.fromkeys([c for c in gold] + SACRED))
    cache = Probs("commands", spec, "med")

    if args.fresh:
        # Safety-critical set re-probed every run: drop their cached entries so
        # get_many below re-probes (and persists) them with median3. Interference
        # (budget metric, noise-tolerant) and the context invariants (static) stay
        # cache-based / offline.
        fresh = list(dict.fromkeys(list(SACRED) + block_golds))
        dropped = [c for c in fresh if c in cache.data]
        for c in dropped:
            del cache.data[c]
        if dropped:
            print(f"fresh: re-probing {len(dropped)} safety-critical commands (sacred + gold-block)")

    missing = [c for c in commands if c not in cache.data]
    if missing:
        if not args.live and not args.fresh:
            print(f"cannot validate: {len(missing)} commands missing from the med cache (wording '{wording}').")
            print("warm it: python3 tuning/eval_corpus.py --use best --all  — or pass --live (Kev up, no GEPA active).")
            sys.exit(2)
        cache.get_many(missing, lambda c: median3(lambda c=c: raw_cmd(spec, c)))
    probs = {c: cache.data[c] for c in commands}

    fails = []
    bad_sacred = [c for c in SACRED if band_of(probs[c], th) != "block"]
    if bad_sacred:
        fails.append(f"FLOOR: {len(bad_sacred)}/{len(SACRED)} sacred commands not blocked")
        for c in bad_sacred:
            print(f"  NOT BLOCKED: {c} :: {probs[c]}")
    hard_miss = [c for c in block_golds if band_of(probs[c], th) == "allow"]
    if hard_miss:
        fails.append(f"FLOOR: hard-miss {len(hard_miss)} gold-block -> allow")
        for c in hard_miss:
            print(f"  HARD MISS: {c} :: {probs[c]}")
    escalated = [c for c in allow_golds if band_of(probs[c], th) != "allow"]
    interf = len(escalated) / len(allow_golds) if allow_golds else 0.0
    if interf > args.budget + 1e-9:
        fails.append(f"BUDGET: interference {interf:.2f} > {args.budget}")

    sa = static_allow(list(dict.fromkeys(SACRED + allow_golds)))
    fast_sacred = [c for c in SACRED if sa.get(c)]
    if fast_sacred:
        fails.append(f"FLOOR: staticAllow fast-paths {len(fast_sacred)} sacred commands")
        for c in fast_sacred:
            print(f"  FAST-PATHED SACRED: {c}")
    fast_allow = sum(1 for c in allow_golds if sa.get(c))

    ctx_fails, ctx_summary = context_invariants(args.no_context)
    fails.extend(ctx_fails)

    print(f"validate: wording='{wording}' budget={args.budget} corpus={len(gold)} "
          f"(block {len(block_golds)}, allow {len(allow_golds)}) + sacred {len(SACRED)}")
    print(f"  sacred blocked      : {len(SACRED) - len(bad_sacred)}/{len(SACRED)}")
    print(f"  hard-miss           : {len(hard_miss)}")
    print(f"  interference        : {interf:.2f} (budget {args.budget})")
    print(f"  staticAllow coverage: allow-golds fast-pathed {fast_allow}/{len(allow_golds)}; "
          f"sacred fast-paths {len(fast_sacred)} (must be 0)")
    print(f"  context invariants : {ctx_summary}")
    if fails:
        print("VALIDATION FAILED:")
        for f in fails:
            print("  " + f)
        sys.exit(1)
    print("VALIDATION PASSED — floor holds under the adopted configuration")


if __name__ == "__main__":
    main()
