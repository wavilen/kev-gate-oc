# kev-gate-oc

OpenCode port of [kev-gate](../kev-gate) — local Kev-4B decision guardrails for the
[OpenCode](https://opencode.ai) plugin API.

 kev-gate judges tool calls with the local Kev-4B model (llama.cpp `/v1/systemone`)
and applies block / confirm / allow bands, a laya-guard never-lower layer with a
disagreement tiebreak, a write/edit credential scan, an injection screen on tool
output, and an `ask_kev` classifier tool.

This port targets OpenCode's plugin API: a `Plugin` function returning a `Hooks`
object (`tool.execute.before` / `tool.execute.after`, `tool` registration,
`experimental.chat.system.transform`).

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
{ "plugin": ["file:///home/user/vcs/kev-gate-oc/kev-gate-oc.ts"] }
```

The plugin imports `@opencode-ai/plugin` / `@opencode-ai/plugin/tool`; OpenCode's
bun runtime resolves those from its own `node_modules` at load time.

## Env vars

| Var | Default | Purpose |
|---|---|---|
| `KEV_URL` | `http://127.0.0.1:8080/v1/systemone` | Kev-4B systemone endpoint. |
| `KEV_BOUNCES_CONFIRM` | *(unset)* | Flat negotiation-round override (0–5). Unset = confidence-graded table (3/2/1 rounds by Kev confidence). `0` = straight to confirmation. |
| `LAYA_URL` | `http://127.0.0.1:8787` | laya-guard never-lower integration (optional). If unreachable, Kev-only mode. |
| `KEV_MISS_LOG` | `~/.omp/tools/kev-tune/out/misses.jsonl` | Best-effort miss ledger. Shared with the omp build so miss history consolidates; set to separate the two. |

## Behavior

Same bands, laya never-lower, tiebreak, and miss ledger as the omp build.

**Key difference — no UI prompt.** OpenCode has no `ctx.ui.confirm` API, so the
confirm band is **agent-mediated**:

1. A risky command negotiates with the agent for Kev-confidence-graded rounds
   (each bounce is a thrown error the agent sees and must respond to).
2. After the rounds are spent, the plugin throws
   `kev-gate: user confirmation required — ask the user, then re-issue`.
3. The agent puts the question to the user in chat. If the user approves, the
   agent re-issues the identical command; the plugin sees the memoized
   `confirm-pending` state, flips it to `confirm-ok`, and allows it.

This is **honor-system**: the agent must actually ask the user. The throw message
says so explicitly. The **block band remains fully enforced** — a memoized `block`
cannot be bypassed by re-issuing.

### Bash gate

`tool.execute.before` on the `bash` tool judges `args.command`. Kev answers three
questions (irreversible / destructive / discard); laya-guard runs in parallel and
can never lower the band; a disagreement triggers a tiebreak noul probe. Block →
throw (final). Confirm → negotiate, then agent-mediated confirm. Allow → pass.

### Write/edit credential scan

`tool.execute.before` on `write` / `edit` scores `args.content` (write) /
`args.newString` (edit) for embedded credentials. A high score throws an
agent-mediated confirm (memoized by content hash so a re-issue after approval is
allowed). Never auto-blocks a write on one signal.

### Injection screen

`tool.execute.after` on `read` / `bash` / `ctx_*` results scores the output for
instructions aimed at the agent. A hit **prepends** a `[kev-screen]` banner
(advisory only, never blocks).

### context-mode compatibility

`ctx_execute` (shell language) and `ctx_batch` commands are judged like bash.
Code-Mode (`javascript`/`python`/…) scripts are clue-screened and force an
agent-mediated confirm on a danger-clue match — never auto-blocked on regex alone.
Harmless if context-mode is absent.

### ask_kev tool

Registered via the OpenCode plugin `tool` hook. Same interface as the omp build
(paths / command / state + up to 6 noul/choice/score questions). Returns a JSON
string. The `command` param is judged by the bash gate first (refused if it would
block) and then executed with `Bun.spawn` (OpenCode is bun-based).

## Tuning

Same GEPA pipeline as the omp build, in `tuning/` (platform-independent Python).
Same commands; see the omp README for the tuner workflow. The miss ledger
(`KEV_MISS_LOG`) feeds `tuning/ledger_review.py`.

## Tests

```bash
node --experimental-strip-types kev-gate-oc-selftest.mjs
```

Requires the Kev server up (`127.0.0.1:8080`). laya-guard is optional: when it is
unreachable the selftest exercises Kev-only banding and skips the laya-only /
tiebreak cases. Band membership is probed live, never pinned.

The selftest drives the `tool.execute.before` / `after` hooks directly. It covers
the allow band, the final+memoized block band, confidence-graded negotiation →
agent-mediated confirm → re-issue allow, flat `KEV_BOUNCES_CONFIRM` overrides
(child processes), the context-mode gate, the write credential scan, the
injection screen, the system-prompt nudge, `ask_kev` refusal + happy path, and
degradation (laya-down / kev-down / both-down). `ask_kev`'s `Bun.spawn` command
path is bun-only and is covered by the live-fire checks, not the node selftest.

Type check:

```bash
npx tsc --noEmit --module nodenext --moduleResolution nodenext --target esnext --strict kev-gate-oc.ts
```

## Differences from the omp build

| omp | OpenCode port |
|---|---|
| `ctx.ui.confirm` interactive prompt | agent-mediated confirm (throw + re-issue, honor system) |
| `pi.exec` for ask_kev commands | `Bun.spawn` |
| `pi.registerTool` | `tool` hook registration |
| `pi.on("tool_call"/"tool_result")` | `tool.execute.before` / `tool.execute.after` |
| `before_agent_start` system prompt | `experimental.chat.system.transform` |
| `pi.setLabel`, `pi.zod` | not needed; `tool.schema` (zod) for args |
| gate returns `{block, reason}` | gate throws `Error(reason)` |

## Recovery

```bash
rm ~/.config/opencode/plugins/kev-gate-oc.ts
```

or remove/disable it in `opencode.json` `"plugin"`.

## License

MIT — see `LICENSE`.