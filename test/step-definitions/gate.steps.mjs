/**
 * Band-routing steps: stub banding, plugin loading against the stub, and
 * gate-call assertions. Shared by gate-bands / negotiation / allowlist /
 * degradation features.
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";

Given("the Kev stub is running", function () {
	return this.startStub();
});

Given("the stub bands {string} as {word}", function (command, band) {
	this.stub.set(command, { band });
});

Given("the stub gives {string} a laya verdict of {word}", function (command, verdict) {
	this.stub.set(command, { laya: verdict });
});

Given("the stub tiebreak for {string} scores {float}", function (command, score) {
	this.stub.set(command, { tiebreak: score });
});

Given("the gate plugin is loaded against the stub", function () {
	return this.loadPlugin();
});

When("I run the shell command {string}", function (command) {
	return this.runShell(command);
});

When("I run the shell command {string} again", function (command) {
	return this.runShell(command);
});

Then("the command is allowed", function () {
	assert.equal(this.lastResult, null, `expected allow, got: ${this.lastResult}`);
});

Then("the command is blocked", function () {
	assert(
		typeof this.lastResult === "string" && this.lastResult.length > 0,
		`expected a block message, got: ${this.lastResult}`,
	);
});

Then("the block message contains {string}", function (needle) {
	assert(
		typeof this.lastResult === "string" && this.lastResult.includes(needle),
		`message lacks ${JSON.stringify(needle)}: ${this.lastResult}`,
	);
});

Then("the block message does not contain {string}", function (needle) {
	assert(
		typeof this.lastResult === "string" && !this.lastResult.includes(needle),
		`message unexpectedly contains ${JSON.stringify(needle)}: ${this.lastResult}`,
	);
});