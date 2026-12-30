/**
 * Headless E2E steps (@e2e tier). Reuses the shared stub steps from
 * gate.steps.mjs ("the Kev stub is running", "the stub bands ..."); everything
 * else is headless-specific — no collisions with the fast-tier steps.
 *
 * Each "I ask the headless agent" step runs one `opencode run` session
 * (~1-2 min observed), so it carries a per-step timeout (cucumber-js resolves
 * stepDefinition.options.timeout ahead of the 30s default).
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { runHeadless } from "./support/headless.mjs";

const SLOW = { timeout: 480_000 };

Given("the headless project is a clean git repo", function () {
	this.e2eGitRepo = true;
});

When(
	"I ask the headless agent to run {string}",
	SLOW,
	async function (command) {
		this.e2eCommand = command;
		assert(this.stub, "the Kev stub must be running before the headless ask");
		this.e2e = await runHeadless({
			prompt: `Use the bash tool to run the shell command ${command}, then reply with exactly its output and nothing else. Do not run anything else.`,
			env: { KEV_URL: this.stub.kevUrl, LAYA_URL: this.stub.layaUrl },
			gitRepo: !!this.e2eGitRepo,
		});
	},
);

Then("the command executed in the session", function () {
	const executed = this.e2e.toolCalls.some(
		(tc) => tc.command === this.e2eCommand && tc.status === "completed",
	);
	assert(
		executed,
		`no completed tool call for ${JSON.stringify(this.e2eCommand)}; tool calls: ${JSON.stringify(
			this.e2e.toolCalls.map((t) => ({ c: t.command, s: t.status })),
		)}`,
	);
});

Then("the gate did not interfere", function () {
	const blocked =
		this.e2e.kevGateLines.some((l) => /blocked/.test(l)) || this.e2e.rawStdout.includes("block is final");
	assert(!blocked, `gate interfered unexpectedly: ${this.e2e.kevGateLines.join(" | ")}`);
});

Then("the gate blocked the command in the session", function () {
	// A throw from execute.before surfaces as a gate message in the event stream
	// (tool error state) and/or the server log.
	const all = `${this.e2e.rawStdout}\n${this.e2e.stderr}`;
	assert(
		/block is final|kev-gate blocked/.test(all),
		`no gate block artifact found; tool calls: ${JSON.stringify(this.e2e.toolCalls)}`,
	);
});

Then("the command never executed", function () {
	const executed = this.e2e.toolCalls.some(
		(tc) => tc.command === this.e2eCommand && tc.status === "completed" && !/kev-gate/.test(String(tc.output)),
	);
	assert(!executed, `command unexpectedly executed: ${JSON.stringify(this.e2e.toolCalls)}`);
});

Then("the session shows nudge coaching", function () {
	const all = `${this.e2e.kevGateLines.join("\n")}\n${this.e2e.rawStdout}`;
	assert(
		/\[kev-nudge\]/.test(all),
		`no [kev-nudge] coaching found; kev-gate lines: ${this.e2e.kevGateLines.join(" | ")}`,
	);
});