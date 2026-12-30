/**
 * Tool-gate steps for the five Code-Mode/scan/screen/prompt/tool features:
 *   codemode.feature          — ctx_execute / ctx_batch / execute clue screen
 *   write-scan.feature        — write/edit credential scan
 *   injection-screen.feature  — execute.after injection banner
 *   system-prompt.feature     — session context hook ask_kev nudge
 *   ask-kev.feature           — ask_kev tool (refusal, state, command paths)
 *
 * Shared band-routing steps (stub banding, plugin loading, shell runs) live
 * in gate.steps.mjs; hook-registration assertions in registration.steps.mjs —
 * those are reused here, never redefined.
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { callAfter } from "./support/plugin-loader.mjs";

// ── Code-Mode gate (codemode.feature) ───────────────────────────────────────

When("I run ctx_execute with shell code {string}", function (code) {
	return this.runBefore("ctx_execute", { language: "shell", code });
});

When("I run mcp__context-mode__ctx_execute with shell code {string}", function (code) {
	return this.runBefore("mcp__context-mode__ctx_execute", { language: "shell", code });
});

When("I run ctx_batch with commands:", function (dataTable) {
	const commands = dataTable.raw().flat();
	return this.runBefore("ctx_batch", { commands });
});

When("I run Code-Mode execute with code {string}", function (code) {
	return this.runBefore("execute", { code });
});

When("I run Code-Mode execute with code {string} again", function (code) {
	return this.runBefore("execute", { code });
});

When("I run Code-Mode execute with code:", function (docString) {
	return this.runBefore("execute", { code: docString });
});

Then("the script is allowed", function () {
	assert.equal(this.lastResult, null, `expected allow, got: ${this.lastResult}`);
});

Then("the script throws a danger-clue error", function () {
	assert(
		typeof this.lastResult === "string" && /danger clues/.test(this.lastResult),
		`expected a danger-clue error, got: ${this.lastResult}`,
	);
});

// ── Write credential scan (write-scan.feature) ──────────────────────────────

Given("the stub scores write credential probes {float}", function (score) {
	this.stub.setSecret(score);
});

When("I write content {string} to {string}", function (content, path) {
	this._lastWrite = { content, path };
	return this.runBefore("write", { content, path });
});

When("I write the same content again", function () {
	assert(this._lastWrite, "no prior write to re-issue");
	return this.runBefore("write", this._lastWrite);
});

Then("the write is allowed", function () {
	assert.equal(this.lastResult, null, `expected allow, got: ${this.lastResult}`);
});

Then("the write is blocked", function () {
	assert(
		typeof this.lastResult === "string" && this.lastResult.length > 0,
		`expected a block message, got: ${this.lastResult}`,
	);
});

// ── Injection screen (injection-screen.feature) ─────────────────────────────

Given("the stub scores injection probes {float}", function (score) {
	this.stub.setScreen(score);
});

When("the injection screen runs on a completed read result:", async function (docString) {
	const result = { content: docString };
	this.lastResult = await callAfter(this.plugin, { tool: "read", status: "completed", result });
});

Then("the result carries a kev-screen banner", function () {
	const content = this.lastResult?.content;
	assert(
		typeof content === "string" && content.startsWith("[kev-screen]"),
		`expected a [kev-screen] banner, got: ${String(content).slice(0, 60)}`,
	);
});

Then("the result carries no screen banner", function () {
	const content = this.lastResult?.content;
	assert(
		!(typeof content === "string" && content.startsWith("[kev-screen]")),
		`unexpected [kev-screen] banner: ${String(content).slice(0, 60)}`,
	);
});

// ── System prompt nudge (system-prompt.feature) ─────────────────────────────

When("I fire the session context hook with system text {string}", async function (text) {
	const event = { system: [{ type: "text", text }] };
	await this.plugin.sessionHooks.get("context")(event);
	this._sysPrompt = { original: text, after: event.system[0].text };
});

Then("the system text gains the ask_kev nudge", function () {
	const { original, after } = this._sysPrompt;
	assert(after.startsWith(original), `nudge should be appended to the original, got: ${after}`);
	assert(after.includes("ask_kev"), "nudge should mention ask_kev");
	assert(after.length > original.length, "nudge should add text");
});

Then("the system text is left unchanged", function () {
	assert.equal(this._sysPrompt.after, this._sysPrompt.original);
});

// ── ask_kev tool (ask-kev.feature) ──────────────────────────────────────────

Given("the stub scores ask_kev noul probes {float}", function (score) {
	this.stub.setNoul(score);
});

/** Invoke the registered ask_kev tool with one noul question plus a command or state. */
async function askKevNoul(world, id, extra) {
	const tool = world.plugin.tools.find((t) => t.name === "ask_kev");
	assert(tool, "ask_kev tool not registered");
	const out = await tool.execute(
		{
			questions: [{ id, type: "noul", instructions: "Assess this input.", yes: "yes", no: "no" }],
			...extra,
		},
		{ sessionID: "tool-gates-test" },
	);
	world.lastResult = out.content;
}

When("I ask ask_kev noul question {string} with command {string}", function (id, command) {
	return askKevNoul(this, id, { command });
});

When("I ask ask_kev noul question {string} with state {string}", function (id, state) {
	return askKevNoul(this, id, { state });
});

Then("ask_kev refuses the command", function () {
	assert(
		typeof this.lastResult === "string" && /refused by the kev bash gate/.test(this.lastResult),
		`expected a gate refusal, got: ${this.lastResult}`,
	);
});

Then("ask_kev answer {string} has a numeric noul score", function (id) {
	assert(typeof this.lastResult === "string", `expected JSON content, got: ${this.lastResult}`);
	const parsed = JSON.parse(this.lastResult);
	const answer = parsed.answers?.[id];
	assert.equal(
		typeof answer?.noul,
		"number",
		`answer ${id}.noul should be a number, got: ${JSON.stringify(answer)}`,
	);
});