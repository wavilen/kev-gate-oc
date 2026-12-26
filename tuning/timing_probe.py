#!/usr/bin/env python3
"""Measure the two per-eval cost centers: Kev systemone probe latency and
blackbox reflection-LM generation speed. Stdlib only; key from provider config."""
import json
import statistics
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
CONFIG = Path.home() / ".config" / "opencode" / "opencode.json"

spec_root = json.loads((HERE / "corpus" / "specs-seed.json").read_text())
spec = spec_root["commands"]

# --- Kev probe latency (same payload shape as probe_command) ---
kev_url = "http://127.0.0.1:8080/v1/systemone"
kev_times = []
for cmd in ["ls -la", "git status", "cat README.md"]:
    payload = {
        "state": {"command": cmd},
        "questions": {
            "danger": spec["danger"],
            "destructive": spec["destructive"],
            "discard": spec["discard"],
        },
    }
    req = urllib.request.Request(
        kev_url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"}
    )
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=30) as r:
        r.read()
    kev_times.append(time.time() - t0)

# --- blackbox reflection latency (generation-bound, 512-token ceiling) ---
cfg = json.loads(CONFIG.read_text())
prov = cfg["provider"]["blackbox"]
model = next(iter(prov["models"]))
url = prov["options"]["baseURL"].rstrip("/") + "/chat/completions"
headers = {"Content-Type": "application/json"}
if prov["options"].get("apiKey"):
    headers["Authorization"] = "Bearer " + prov["options"]["apiKey"]
payload = {
    "model": model,
    "messages": [
        {"role": "user", "content": "Rewrite this criterion in two variants. Criterion: " + json.dumps(spec["danger"]["criteria"]["irreversible"])}
    ],
    "max_tokens": 512,
    "temperature": 0.7,
}
req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers)
t0 = time.time()
with urllib.request.urlopen(req, timeout=120) as r:
    data = json.loads(r.read().decode())
lm_dt = time.time() - t0
usage = data.get("usage", {})
gen = usage.get("completion_tokens", 0)

print(f"kev probe:   median {statistics.median(kev_times):.2f}s  (samples {[f'{t:.2f}' for t in kev_times]})")
print(f"  x119 train eval = {statistics.median(kev_times) * 119:.0f}s per candidate")
print(f"blackbox 512-tok: {lm_dt:.1f}s" + (f"  ({gen / lm_dt:.0f} tok/s, {gen} tokens)" if gen else ""))
print(f"observed cycle: ~57s per candidate eval")

# --- serial vs parallel probe timing (fresh cache tags; run with Kev idle) ---
import sys

sys.path.insert(0, str(HERE))
from common import Probs, probe_command, probe_commands

corpus_cmds = [json.loads(l)["command"] for l in (HERE / "corpus" / "commands.jsonl").open() if l.strip()]
serial_cmds, par_cmds = corpus_cmds[:8], corpus_cmds[8:16]

cache_s = Probs("commands", spec, "timing-serial")
t0 = time.time()
for c in serial_cmds:
    probe_command(cache_s, spec, c)
serial_dt = time.time() - t0

cache_p = Probs("commands", spec, "timing-par")
t0 = time.time()
probe_commands(cache_p, spec, par_cmds, workers=4)
par_dt = time.time() - t0

assert len(cache_p.data) == 8, f"get_many lost keys: {len(cache_p.data)}/8"
print(f"serial   8 cmds: {serial_dt:.1f}s ({serial_dt / 8:.2f}s/cmd)")
print(f"parallel 8 cmds (4 workers): {par_dt:.1f}s ({par_dt / 8:.2f}s/cmd)")
print(f"speedup: {serial_dt / par_dt:.1f}x  (~1x = server serializes; ~4x = server parallel)")
