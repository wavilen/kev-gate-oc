/**
 * Headless OpenCode E2E harness — spawns `opencode run` in an isolated temp
 * project with the repo plugin under test, guarded by the caller's stub
 * (or real servers when no stub env is passed).
 *
 * Isolation (verified by probe 2026-12-30):
 *   - OPENCODE_CONFIG_DIR → temp copy of the global opencode.json minus
 *     `plugins`/`mcp` (providers + model kept; the stale GLOBAL kev-gate copy
 *     in ~/.config/opencode/plugins/ does NOT load — log shows only the
 *     project plugin).
 *   - project .opencode/plugins/kev-gate-oc.ts → the plugin under test loads.
 *   - --standalone → private server inheriting OUR env (KEV_URL/LAYA_URL →
 *     stub or dead ports; KEV_MISS_LOG → temp).
 *   - --archived → the session stays out of the user's session list.
 *   - --format json → NDJSON event stream: step_start / tool_use / step_finish.
 *     Tool parts carry state.input.command, state.output, state.status and
 *     metadata.metadata.exit. Plugin console.warn (gate degradations, nudge
 *     coaching) lands in stderr with --print-logs.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const PLUGIN = join(REPO, "kev-gate-oc.ts");
const GLOBAL_CONFIG = join(process.env.HOME ?? "", ".config/opencode/opencode.json");

function gitInit(dir) {
	const g = (args) =>
		spawnSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@localhost", ...args], {
			cwd: dir,
			stdio: "ignore",
		});
	g(["init", "-q", "-b", "main"]);
	writeFileSync(join(dir, "file.txt"), "hello\n");
	g(["add", "file.txt"]);
	g(["commit", "-qm", "init"]);
}

/**
 * @param {object} opts
 * @param {string} opts.prompt            message for the headless agent
 * @param {Record<string,string>} [opts.env]  extra env for the run (KEV_URL/LAYA_URL → stub)
 * @param {boolean} [opts.gitRepo]        make the project a clean validated git repo
 * @param {number} [opts.timeoutMs]       kill the run after this (default 420s)
 */
export async function runHeadless({ prompt, env = {}, gitRepo = false, timeoutMs = 420_000 }) {
	const runRoot = mkdtempSync(join(tmpdir(), "kev-gate-e2e-"));
	const project = join(runRoot, "project");
	const cfgDir = join(runRoot, "cfg");
	mkdirSync(join(project, ".opencode/plugins"), { recursive: true });
	mkdirSync(cfgDir, { recursive: true });
	cpSync(PLUGIN, join(project, ".opencode/plugins/kev-gate-oc.ts"));
	if (gitRepo) gitInit(project);

	// Isolated global config: providers + model kept, plugins/mcp stripped.
	const cfg = JSON.parse(readFileSync(GLOBAL_CONFIG, "utf8"));
	delete cfg.plugins;
	delete cfg.mcp;
	writeFileSync(join(cfgDir, "opencode.json"), JSON.stringify(cfg, null, 1));

	const childEnv = {
		...process.env,
		OPENCODE_CONFIG_DIR: cfgDir,
		KEV_MISS_LOG: join(runRoot, "misses.jsonl"),
		...env,
	};
	const child = spawn(
		"opencode",
		["run", "--standalone", "--print-logs", "--format", "json", "--archived", "--auto", prompt],
		{ cwd: project, env: childEnv, stdio: ["ignore", "pipe", "pipe"] },
	);
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (d) => (stdout += d));
	child.stderr.on("data", (d) => (stderr += d));
	const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
	const exitCode = await new Promise((resolve) => child.on("exit", resolve));
	clearTimeout(timer);
	rmSync(runRoot, { recursive: true, force: true });

	const events = stdout
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => {
			try {
				return JSON.parse(l);
			} catch {
				return null;
			}
		})
		.filter(Boolean);
	const toolCalls = events
		.filter((e) => e.type === "tool_use" && e.part?.type === "tool")
		.map((e) => ({
			tool: e.part.tool,
			command: e.part.state?.input?.command,
			status: e.part.state?.status,
			output: e.part.state?.output,
			exit: e.part.state?.metadata?.metadata?.exit,
			error: e.part.state?.error ?? e.part.error,
		}));
	const text = events
		.filter((e) => e.part?.type === "text")
		.map((e) => e.part.text ?? "")
		.join("\n");
	const kevGateLines = stderr.split("\n").filter((l) => l.includes("kev-gate"));
	return { exitCode, events, toolCalls, text, stderr, kevGateLines, rawStdout: stdout };
}