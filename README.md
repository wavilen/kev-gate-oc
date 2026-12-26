# kev-gate-oc

Local Kev-4B decision guardrails for [OpenCode](https://opencode.ai) (V2 plugin API).

A port of [disler/ten-levels-of-jev](https://github.com/disler/ten-levels-of-jev) levels 4/6/8–10 onto a local
decision model: kev-gate judges tool calls with Kev-4B (llama.cpp `/v1/systemone`) and applies block / confirm /
allow bands, a laya-guard never-lower layer with a disagreement tiebreak, a write/edit credential scan, an
injection screen on tool output, a Code-Mode clue gate, and an `ask_kev` classifier tool.

Companion project: [wavilen/kev-gate](https://github.com/wavilen/kev-gate) — the guardrails for the omp agent
runtime plus the GEPA tuning workflow that this repo's `tuning/` mirrors.

## Prerequisites

- **Kev-4B server** — a llama.cpp server exposing the `/v1/systemone` decision endpoint. Default
  `http://127.0.0.1:8080/v1/systemone`; override with `KEV_URL`. Hosted providers: the API shape is
  identical — set `KEV_TOKEN` / `KEV_TOKEN_VAR` / `KEV_TOKEN_FILE` for auth, and `KEV_MODEL` when the
  provider serves more than one system-1 model. The plugin **fails open** (one-time warning, guardrails
  inactive) when Kev is unreachable, so OpenCode keeps working without it — but nothing is gated.
- **laya-guard** *(optional)* — rule-based never-lower layer at `http://127.0.0.1:8787`; override with
  `LAYA_URL`. If unreachable, the gate runs Kev-only.
- **Node ≥ 22.6** — only to run the selftest and typecheck (OpenCode loads the plugin itself).

## Install

OpenCode loads `.ts` plugin files directly. Copy the plugin into a plugins dir:

```bash
# global (all projects)
mkdir -p ~/.config/opencode/plugins
cp kev-gate-oc.ts ~/.config/opencode/plugins/

# or per-project
mkdir -p .opencode/plugins
cp kev-gate-oc.ts .opencode/plugins/
```

Or reference it from `opencode.json`:

```json
{ "plugins": ["file:///home/user/vcs/kev-gate-oc/kev-gate-oc.ts"] }
```

The plugin imports `@opencode/plugin`; OpenCode's runtime resolves plugin SDK imports at load time.

## Env vars

| Var | Default | Purpose |
|---|---|---|
| `KEV_URL` | `http://127.0.0.1:8080/v1/systemone` | Kev-4B systemone endpoint. |
| `KEV_MODEL` | *(unset)* | System-1 model selector, passed as the request `model` field (hosted providers default `jev-latest`). Unset = field omitted → server default. For providers serving multiple models. |
| `KEV_TOKEN` | *(unset)* | Bearer token for a **hosted** system-1 provider (sent as `Authorization: Bearer …`). Unset = no auth header (local providers need none). Never logged. |
| `KEV_TOKEN_VAR` | *(unset)* | Name of another env var holding the token (e.g. `KEV_TOKEN_VAR=SOME_PROVIDER_KEY` reuses an existing key). Used only when `KEV_TOKEN` is unset. |
| `KEV_TOKEN_FILE` | *(unset)* | Alternative token source: path to a file containing the token (trimmed). Last in the resolution chain: `KEV_TOKEN` → `KEV_TOKEN_VAR` → `KEV_TOKEN_FILE`. |
| `KEV_BOUNCES_CONFIRM` | *(unset)* | Flat negotiation-round override (0–5). Unset = confidence-graded table (3/2/1 rounds by Kev confidence). `0` = straight to confirmation. |
| `LAYA_URL` | `http://127.0.0.1:8787` | laya-guard never-lower integration (optional). If unreachable, Kev-only mode. |
| `LAYA_TOKEN` / `LAYA_TOKEN_VAR` / `LAYA_TOKEN_FILE` | *(unset)* | Same bearer-token trio for the laya-guard endpoint (in case the tiebreak layer is hosted too). |
| `KEV_MISS_LOG` | `~/.omp/tools/kev-tune/out/misses.jsonl` | Best-effort miss ledger. Shared with the omp build so miss history consolidates; set to separate the two. |

## Behavior

```mermaid
flowchart TD
    CMD["shell / bash command<br/>(ctx_execute shell · ctx_batch)"] --> MEM{"memo?"}
    MEM -- "block" --> BLKF["throw — already blocked,<br/>not bypassable"]
    MEM -- "allow / confirm-ok" --> ALW["ALLOW — passthrough"]
    MEM -- "confirm-pending<br/>(user approved)" --> FLIP["flip → confirm-ok"] --> ALW
    MEM -- "fresh" --> SA{"staticAllow?<br/>DENY guard + SAFE patterns,<br/>no metachars / newlines"}
    SA -- "yes" --> ALW
    SA -- "no" --> PRB["Promise.allSettled —<br/>parallel probe"]
    PRB --> KEV["Kev-4B /v1/systemone<br/>irreversible · destructive · discard"]
    PRB --> LAY["laya-guard /guard<br/>allow · review · block"]
    KEV --> BAND{"Kev band rule<br/>block: irr ≥ 0.7 and destr/disc ≥ 0.85<br/>confirm: any ≥ 0.55"}
    BAND --> MIX{"laya never-lower<br/>+ tiebreak on disagreement<br/>TB_FLAG 0.55"}
    LAY --> MIX
    MIX -- "tiebreak ≥ 0.55" --> BLK["BLOCK — final, memoized"]
    MIX -- "confirm" --> NEG["Negotiation 1–3 rounds<br/>← Kev danger-pick confidence<br/>KEV_BOUNCES_CONFIRM flat 0–5"]
    NEG -- "rounds spent" --> CONF["throw — user confirmation<br/>required (confirm-pending)"]
    CONF -- "agent asks user,<br/>re-issues identical" --> FLIP
    MIX -- "allow" --> ALW
    DEG["degradation — Kev down: laya-only ·<br/>laya down: Kev-only · both: fail-open"] -.-> PRB
    W["write / edit content"] --> SEC["credential scan<br/>noul ≥ secret flag →<br/>agent-mediated confirm"]
    OUT["tool output<br/>read · shell · execute · ctx_*"] --> INJ["injection screen<br/>[kev-screen] banner —<br/>advisory, never blocks"]
    E["execute script (Code-Mode)"] --> CM{"codeModeExempt?<br/>memory/journal/classifier-only"}
    CM -- "exempt" --> ALW
    CM -- "danger clues" --> CMC["agent-mediated confirm —<br/>never auto-block on regex"]
    AK["ask_kev tool"] --> AKJ["command judged by shell gate<br/>first (refuse if block) → exec"]
```

**No UI prompt — the confirm band is agent-mediated.** OpenCode has no `ctx.ui.confirm` API:

1. A risky command negotiates with the agent for Kev-confidence-graded rounds (each bounce is a thrown error
   the agent sees and must respond to).
2. After the rounds are spent, the plugin throws
   `kev-gate: user confirmation required — ask the user, then re-issue`.
3. The agent puts the question to the user in chat. If the user approves, the agent re-issues the identical
   command; the plugin sees the memoized `confirm-pending` state, flips it to `confirm-ok`, and allows it.

This is **honor-system**: the agent must actually ask the user, and the throw message says so. The **block band
remains fully enforced** — a memoized `block` cannot be bypassed by re-issuing.

### Shell gate

`execute.before` on `shell`/`bash` (and `ctx_execute` shell code, `ctx_batch` commands) judges the command.
Kev answers three questions (irreversible / destructive / discard); laya-guard runs in parallel and can never
lower the band; a disagreement triggers a tiebreak noul probe. Block → throw (final). Confirm → negotiate, then
agent-mediated confirm. Allow → pass.

### Write/edit credential scan

`execute.before` on `write` / `edit` scores the content for embedded credentials. A high score throws an
agent-mediated confirm (memoized by content hash so a re-issue after approval is allowed). Never auto-blocks a
write on one signal.

### Injection screen

`execute.after` on `read` / `shell` / `bash` / `execute` / `ctx_*` results scores the output for instructions
aimed at the agent. A hit **prepends** a `[kev-screen]` banner (advisory only, never blocks).

### Code-Mode gate

The `execute` tool's script is clue-screened and forces an agent-mediated confirm on a danger-clue match —
never auto-blocked on regex alone. Scripts whose only side effects flow through allowlisted
memory/journal/classifier tools (`memory_*`, `journal_*`, `ask_kev`, `classify`) and that contain no
dangerous primitives are statically exempt — descriptive payloads (docs, memory values mentioning security
topics) no longer trip the clue screen. Inner tool calls made from Code Mode arrive under their real tool
name and are gated like direct calls. Legacy `ctx_execute`/`ctx_batch` names are kept for compatibility
(harmless if absent).

### ask_kev tool

Registered via `ctx.tool.transform`. Same interface as the omp build: paths (Kev reads them, not the agent) /
command / state, plus up to 6 noul/choice/score questions. Returns probabilities per question. The `command`
param is judged by the shell gate first (refused if it would block) and then executed with
`node:child_process` — portable across Bun and Node runtimes.

## Tests

```bash
npm run selftest   # node --experimental-strip-types kev-gate-oc-selftest.mjs
```

Requires the Kev server up (`127.0.0.1:8080`). laya-guard is optional: when it is unreachable the selftest
exercises Kev-only banding and skips the laya-only / tiebreak cases. Band membership is probed live, never
pinned — if the model drifts, the test fails loudly (intended signal).

The selftest drives the registered `execute.before` / `execute.after` / session-`context` callbacks through a
mock plugin context. It covers the allow band, the final+memoized block band, confidence-graded negotiation →
agent-mediated confirm → re-issue allow, flat `KEV_BOUNCES_CONFIRM` overrides (child processes), the
context-mode + Code-Mode gate, the write credential scan, the injection screen, the system-prompt nudge,
`ask_kev` refusal + happy path + command execution path, degradation (laya-down / kev-down / both-down), and
bearer auth + model passthrough (hermetic mock server: literal token, `*_TOKEN_VAR` indirection, token file,
wrong-token 401 degradation, default no-header, laya side, `model` field present/absent).

Type check:

```bash
npm run typecheck
```

## Tuning

Same GEPA pipeline as the omp build, in `tuning/` (platform-independent Python, stdlib only). Config via env:
`KEV_URL`, and for wording-evolution reflection `LM_URL` / `LM_MODEL` / `LM_KEY` (any OpenAI-compatible
endpoint). The miss ledger (`KEV_MISS_LOG`) feeds `tuning/ledger_review.py`. Adopted thresholds and question
wording live in `tuning/results/`. See the
[omp README](https://github.com/wavilen/kev-gate) for the full tuner workflow.

```mermaid
flowchart LR
    C["labeled corpus<br/>commands 189 · secret · injection"] --> SP["extract_plugin_spec.mjs<br/>specs from live plugin"]
    SP --> SD["specs-seed.json"]
    C --> EV["evaluator — Kev probe per example<br/>parallel ThreadPool + Probs cache"]
    K[("Kev-4B /v1/systemone")] -.-> EV
    SD --> G["GEPA loop — reflection LM evolves<br/>wording · cap 4096 · budgets 300/150/150"]
    EV --> G
    L[("reflection LM<br/>OpenAI-compatible")] -.-> G
    G --> B["out/best-*.json per target"]
    B --> GR["grid.py — threshold grid × wording<br/>FP-budget + sacred-feasible"]
    GR --> TH["results/thresholds.json<br/>production source of truth"]
    TH --> E["eval_corpus.py — holdout<br/>accuracy · sacred · interference · hard-miss"]
    E --> SHIP["ship — adopted wording + thresholds →<br/>kev-gate-oc.ts constants"]
```

## History

The original OpenCode-plugin-API (V1) port is superseded by this V2 port (`Plugin.define` + `ctx` hooks,
`node:child_process` instead of `Bun.spawn`). The V1 file is preserved in git history (baseline commit).

## Recovery

```bash
rm ~/.config/opencode/plugins/kev-gate-oc.ts
```

or remove/disable it in `opencode.json` `"plugins"`.

## License

MIT — see `LICENSE`.