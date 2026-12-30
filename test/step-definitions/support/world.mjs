/**
 * Cucumber World for the gate test suite: per-scenario stub server, plugin
 * instance, temp dirs, and console.warn capture — with deterministic cleanup.
 *
 * Env contract: the plugin reads KEV_URL / LAYA_URL / tokens / KEV_BOUNCES_CONFIRM
 * at MODULE LOAD, so steps must (1) startStub() — which repoints the env at the
 * stub — and only then (2) loadPlugin(). startStub() sets the env; ordering is
 * enforced by Gherkin step order.
 */
import { World, setWorldConstructor, setDefaultTimeout, Before, After } from "@cucumber/cucumber";
import { startStub } from "./stub-server.mjs";
import { loadPluginFresh, gateShell, callBefore } from "./plugin-loader.mjs";
import { cleanupDirs } from "./fixtures.mjs";

export class GateWorld extends World {
	constructor(options) {
		super(options);
		/** @type {Awaited<ReturnType<typeof startStub>> | null} */
		this.stub = null;
		/** @type {{toolHooks: Map<string, Function>, sessionHooks: Map<string, Function>, tools: Array<{name: string, execute?: Function}>} | null} */
		this.plugin = null;
		/** Temp dirs created this scenario (git repos, plain dirs) — removed in After. */
		this.dirs = [];
		/** console.warn lines captured while capturing is active. */
		this.warnings = [];
		this.capturing = false;
		/** Result of the last gate call: null = allowed, string = thrown message. */
		this.lastResult = undefined;
	}

	/** Start the hermetic Kev+laya stub and repoint the plugin env at it. */
	async startStub(opts) {
		this.stub = await startStub(opts);
		process.env.KEV_URL = this.stub.kevUrl;
		process.env.LAYA_URL = this.stub.layaUrl;
		return this.stub;
	}

	/** Point the gate env at dead ports (degradation scenarios). */
	useDeadServers() {
		process.env.KEV_URL = "http://127.0.0.1:9";
		process.env.LAYA_URL = "http://127.0.0.1:9";
	}

	/** Fresh plugin instance (unique module cache entry => empty memo/negotiation/nudge state). */
	async loadPlugin(cwd = "/tmp") {
		this.plugin = await loadPluginFresh(cwd);
		return this.plugin;
	}

	async runShell(command) {
		this.lastResult = await gateShell(this.plugin, command);
		return this.lastResult;
	}

	async runBefore(tool, input) {
		this.lastResult = await callBefore(this.plugin, tool, input);
		return this.lastResult;
	}

	startCapture() {
		if (this.capturing) return;
		this.capturing = true;
		this.warnings = [];
		this._origWarn = console.warn;
		console.warn = (...a) => {
			this.warnings.push(a.map(String).join(" "));
		};
	}

	stopCapture() {
		if (!this.capturing) return;
		this.capturing = false;
		console.warn = this._origWarn;
	}
}

setWorldConstructor(GateWorld);
setDefaultTimeout(30_000);

Before(() => {
	// Miss ledger out of the real one (plugin reads env at module load; the
	// support import chain sets this too — belt and braces).
	process.env.KEV_MISS_LOG ??= "/tmp/opencode/kev-gate-test-misses.jsonl";
});

After(async function () {
	this.stopCapture();
	if (this.stub) {
		await this.stub.close();
		this.stub = null;
	}
	cleanupDirs(this);
});