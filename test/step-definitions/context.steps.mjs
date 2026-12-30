// Insurance: keep the miss ledger out of the real one (pure-function imports
// below do not fire gate events, but the redirect must be in place first).
process.env.KEV_MISS_LOG ??= "/tmp/opencode/kev-gate-test-misses.jsonl";

/**
 * Context-aware gate steps: repoContext detection fixtures (@unit), the
 * contextPolicy contract (@unit), and the nudge band through the real gate
 * (@integration). Shared band-routing steps (stub banding, run-shell,
 * allowed/blocked assertions) live in gate.steps.mjs and are reused as-is.
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { repoContext, contextPolicy, contextDeny } from "../../kev-gate-oc.ts";
import { makeGitRepo, makeTempDir } from "./support/fixtures.mjs";
import { callAfter } from "./support/plugin-loader.mjs";

// ── Detection fixtures (area 14) ────────────────────────────────────────────

Given("a clean git repository fixture", function () {
	this.fixtureDir = makeGitRepo(this);
});

Given("a dirty git repository fixture", function () {
	const dir = makeGitRepo(this);
	writeFileSync(join(dir, "file.txt"), "dirty\n"); // uncommitted tracked change
	this.fixtureDir = dir;
});

Given("an empty temporary directory", function () {
	this.fixtureDir = makeTempDir(this);
});

Given("a file {string} in that directory", function (name) {
	writeFileSync(join(this.fixtureDir, name), "old\n");
});

When("I probe the restore-point context of the fixture directory", async function () {
	this.ctx = await repoContext(this.fixtureDir);
});

When("I probe the restore-point context of a nonexistent path", async function () {
	this.missingProbeCount = (this.missingProbeCount ?? 0) + 1;
	this.ctx = await repoContext(join(tmpdir(), `kev-gate-test-missing-${Date.now()}-${this.missingProbeCount}`));
});

Then("the probe reports no error", function () {
	assert.equal(this.ctx.error, null, `clean-repo probe errored: ${this.ctx.error}`);
});

Then("the probe reports an error", function () {
	assert.ok(this.ctx.error, "nonexistent cwd must set error (fail-open to today's confirm)");
});

Then("the context detects {word} as a validated VCS", function (vcs) {
	assert.equal(this.ctx.detected, true);
	assert.equal(this.ctx.vcs, vcs);
	assert.equal(this.ctx.vcsValidated, true, ".git presence alone is not enough — plumbing must validate");
});

Then("the working tree is clean", function () {
	assert.equal(this.ctx.clean, true);
	assert.equal(this.ctx.dirtyTracked, false);
});

Then("nothing is untracked, stashed, or remote", function () {
	assert.equal(this.ctx.untrackedCount, 0);
	assert.equal(this.ctx.stashCount, 0);
	assert.equal(this.ctx.hasRemote, false);
});

Then("the context carries a HEAD short hash and a repo root", function () {
	assert.ok(this.ctx.head && this.ctx.head.length >= 4, "HEAD short hash expected");
	assert.ok(this.ctx.repoRoot, "repoRoot expected");
});

Then("the context is detected", function () {
	assert.equal(this.ctx.detected, true);
});

Then("the context detects no VCS", function () {
	assert.equal(this.ctx.vcs, null);
});

Then("the context detects no VCS and nothing else", function () {
	assert.equal(this.ctx.detected, false, "fresh temp dir has no restore points");
	assert.equal(this.ctx.vcs, null);
	assert.equal(this.ctx.error, null);
});

Then("the backup artifacts are {string}", function (pattern) {
	assert.deepEqual(this.ctx.backupArtifacts, [pattern]);
});

Then("the restore tier is at least {int}", function (tier) {
	assert.ok(this.ctx.restoreTier >= tier, `expected restore tier >= ${tier}, got T${this.ctx.restoreTier}`);
});

Then("the restore tier is {int}", function (tier) {
	assert.equal(this.ctx.restoreTier, tier);
});

// ── Policy contract (area 15) ───────────────────────────────────────────────
// Documented base (legacy selftest area 15): a pristine validated clean repo.
// Per-scenario states are overrides on top of it.

const BASE_CTX = {
	detected: true,
	vcs: "git",
	vcsValidated: true,
	repoRoot: "/r",
	head: "abc1234",
	clean: true,
	dirtyTracked: false,
	untracked: [],
	untrackedCount: 0,
	stashCount: 0,
	hasRemote: false,
	backupArtifacts: [],
	snapshots: false,
	restoreTier: 2,
	error: null,
};

Given("a pristine clean-repo context", function () {
	this.ctx = { ...BASE_CTX };
});

Given("an error context", function () {
	this.ctx = { ...BASE_CTX, error: "boom" };
});

Given("an undetected context", function () {
	this.ctx = { ...BASE_CTX, detected: false };
});

Given("a failed-probe context", function () {
	this.ctx = { ...BASE_CTX, detected: false, error: "probe failed" };
});

Given("a no-VCS context", function () {
	this.ctx = { ...BASE_CTX, vcs: null, vcsValidated: false, detected: true, restoreTier: 0 };
});

Given("a dirty-repo context", function () {
	this.ctx = { ...BASE_CTX, clean: false, dirtyTracked: true };
});

Given("an untracked-files context", function () {
	this.ctx = { ...BASE_CTX, clean: false, untracked: ["scratch.txt"], untrackedCount: 1 };
});

Given("a non-git VCS context", function () {
	this.ctx = { ...BASE_CTX, vcs: "hg", vcsValidated: false, restoreTier: 1 };
});

When("I apply the context policy to {string} from the {word} band", function (command, kevBand) {
	this.policyCommand = command;
	this.policy = contextPolicy(command, kevBand, this.ctx);
});

Then("the policy band is {word}", function (band) {
	assert.equal(this.policy.band, band, `policy for ${JSON.stringify(this.policyCommand)}: ${JSON.stringify(this.policy)}`);
});

Then("the command is on the context-deny list", function () {
	assert.equal(contextDeny(this.policyCommand), true, `contextDeny must flag: ${this.policyCommand}`);
});

Then("the policy message matches the pattern {string}", function (pattern) {
	assert.match(String(this.policy.message ?? ""), new RegExp(pattern));
});

Then("the gate message matches the pattern {string}", function (pattern) {
	assert.match(String(this.lastResult ?? ""), new RegExp(pattern));
});

// ── Nudge band through the real gate (area 16) ──────────────────────────────

Given("the gate plugin is loaded in that repository", function () {
	assert.ok(this.fixtureDir, "fixture directory must exist before loading the plugin in it");
	return this.loadPlugin(this.fixtureDir);
});

When("I start capturing console warnings", function () {
	this.startCapture();
});

When("I clear the captured warnings", function () {
	this.warnings = [];
});

Then("the warnings contain {string}", function (needle) {
	assert(
		this.warnings.some((w) => w.includes(needle)),
		`no captured warning contains ${JSON.stringify(needle)}; got: ${JSON.stringify(this.warnings)}`,
	);
});

Then("no {string} warning is captured", function (needle) {
	assert(
		!this.warnings.some((w) => w.includes(needle)),
		`coaching must not repeat — captured: ${JSON.stringify(this.warnings)}`,
	);
});

When("the shell result completes with content {string}", async function (content) {
	// The mock before-event carries no id, so both hooks key under "undefined".
	this.afterResult = await callAfter(this.plugin, {
		status: "completed",
		tool: "shell",
		id: "undefined",
		result: { content },
	});
});

Then("the result content carries the {string} banner", function (banner) {
	assert.match(String(this.afterResult?.content ?? ""), new RegExp(banner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

Then("the command is bounced for negotiation", function () {
	assert(
		typeof this.lastResult === "string" && /negotiation/.test(this.lastResult),
		`expected a negotiation message, got: ${this.lastResult}`,
	);
});