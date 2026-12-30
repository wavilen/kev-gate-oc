import { Given, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";

Given("the gate plugin is loaded", function () {
	return this.loadPlugin();
});

Then("the ask_kev tool is registered", function () {
	assert(this.plugin.tools.some((t) => t.name === "ask_kev"), "ask_kev tool not registered");
});

Then("the execute.before tool hook is registered", function () {
	assert(this.plugin.toolHooks.has("execute.before"), "execute.before hook not registered");
});

Then("the execute.after tool hook is registered", function () {
	assert(this.plugin.toolHooks.has("execute.after"), "execute.after hook not registered");
});

Then("the session context hook is registered", function () {
	assert(this.plugin.sessionHooks.has("context"), "session context hook not registered");
});