/**
 * Steps for negotiation.feature, allowlist.feature, and flat-overrides.feature
 * (legacy selftest areas 4, 4b, 5). Shared banding/gate-call steps live in
 * gate.steps.mjs and are reused here, never redefined.
 *
 * Stub-banded -> deterministic: negotiation budgets follow the banded Kev
 * confidence, and the flat-override scenarios spawn test/child-runner.mjs in
 * a fresh process (the plugin reads env at module load) pointed at this
 * world's stub. No real Kev/laya traffic anywhere.
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Repo root (this file lives in test/step-definitions/). */
const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FLAT_TABLE = "test/data/flat-commands.jsonl";
/** Dead port: the child's laya layer is unreachable on purpose (Kev-only). */
const DEAD_LAYA = "http://127.0.0.1:9";
/** Safety cap so a gate bug can never spin the negotiation loop forever. */
const NEGOTIATION_CAP = 10;

// ── negotiation.feature ──────────────────────────────────────────────────────

Given("the stub bands {string} as confirm with confidence {float}", function (command, confidence) {
	this.stub.set(command, { band: "confirm", conf: confidence });
});

When("I run the shell command {string} until the gate stops negotiating", async function (command) {
	const messages = [];
	for (let i = 0; i < NEGOTIATION_CAP; i++) {
		const message = await this.runShell(command);
		if (typeof message === "string" && /negotiation \d+\/\d+/.test(message)) {
			messages.push(message);
			continue;
		}
		// Non-negotiation outcome (user confirmation required, allow, block):
		// the loop is done; this.lastResult holds that final message.
		this.negotiation = { messages, final: message };
		return;
	}
	assert.fail(`negotiation did not terminate within ${NEGOTIATION_CAP} rounds (last: ${this.lastResult})`);
});

Then("the gate negotiated exactly {int} rounds with a stable budget", function (rounds) {
	const messages = this.negotiation.messages;
	assert.equal(
		messages.length,
		rounds,
		`expected ${rounds} negotiation round(s), observed ${messages.length}; final message: ${this.negotiation.final}`,
	);
	let budget = null;
	for (const [i, message] of messages.entries()) {
		const match = message.match(/negotiation (\d+)\/(\d+)/);
		assert.equal(+match[1], i + 1, `round numbering broke at round ${i + 1}: ${message}`);
		if (budget === null) budget = +match[2];
		assert.equal(+match[2], budget, `round budget changed mid-negotiation: ${message}`);
	}
	assert.equal(budget, rounds, `stable budget ${budget} != expected rounds ${rounds}`);
});

Then("every negotiation round cited the kev confidence", function () {
	const messages = this.negotiation.messages;
	assert(messages.length > 0, "no negotiation rounds observed");
	for (const [i, message] of messages.entries()) {
		assert(/kev confidence/.test(message), `round ${i + 1} lacks a kev-confidence citation: ${message}`);
	}
});

Then("the final message contains {string}", function (needle) {
	assert(
		typeof this.lastResult === "string" && this.lastResult.includes(needle),
		`final message lacks ${JSON.stringify(needle)}: ${this.lastResult}`,
	);
});

// ── allowlist.feature ────────────────────────────────────────────────────────

Then("the stub saw no Kev or laya probe", function () {
	// seen.kev is the Authorization header (null on a tokenless stub either
	// way); seen.kevBody/layaBody are only set when a request actually arrives
	// — that is the real proof the fast-path short-circuited before any probe.
	assert.equal(this.stub.seen.kev, null, "the allow-list fast-path must not record a Kev auth header");
	assert.equal(
		this.stub.seen.kevBody,
		null,
		`the static allow-list must short-circuit before any Kev probe (saw: ${JSON.stringify(this.stub.seen.kevBody)})`,
	);
	assert.equal(
		this.stub.seen.layaBody,
		null,
		`the static allow-list must short-circuit before any laya probe (saw: ${JSON.stringify(this.stub.seen.layaBody)})`,
	);
});

// ── flat-overrides.feature ───────────────────────────────────────────────────

Given(
	"the stub bands every command in the flat-command table as confirm with confidence {float}",
	function (confidence) {
		const lines = readFileSync(`${REPO_ROOT}/${FLAT_TABLE}`, "utf8")
			.split("\n")
			.filter((l) => l.trim());
		this.flatCommands = lines.map((line) => JSON.parse(line).command);
		assert(this.flatCommands.length > 0, `${FLAT_TABLE} contains no commands`);
		for (const command of this.flatCommands) {
			this.stub.set(command, { band: "confirm", conf: confidence });
		}
	},
);

// NB: async spawn, NOT spawnSync — the stub HTTP server lives in THIS process,
// so a synchronous spawn would freeze the event loop that must serve the
// child's Kev requests (the child would time out: "Kev unreachable"). Same
// pattern as resilience.steps.mjs.
When("I spawn the child runner with flat budget {int}", { timeout: 120_000 }, function (flat) {
	return new Promise((resolve, reject) => {
		const child = spawn(
			process.execPath,
			["test/child-runner.mjs", "--child", `--flat=${flat}`, `--commands=${FLAT_TABLE}`],
			{
				env: {
					...process.env,
					KEV_URL: this.stub.kevUrl,
					LAYA_URL: DEAD_LAYA,
					KEV_BOUNCES_CONFIRM: String(flat),
				},
				cwd: REPO_ROOT,
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (d) => (stdout += d));
		child.stderr.on("data", (d) => (stderr += d));
		child.on("error", reject);
		child.on("close", (code) => {
			this.childResult = { flat, status: code, stdout, stderr };
			resolve(this.childResult);
		});
	});
});

Then("the child exits 0 with the flat flow passing", function () {
	const { status, stdout, stderr } = this.childResult;
	assert.equal(
		status,
		0,
		`child exited ${status} (expected 0)\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
	);
	assert(
		stdout.includes("ALL PASS"),
		`child did not reach its ALL PASS line\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
	);
});