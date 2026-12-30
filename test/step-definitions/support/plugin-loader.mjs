/**
 * Plugin loading harness — extracted from the legacy kev-gate-oc-selftest.mjs.
 *
 * Isolation model: the plugin keeps module-level state (degradeWarned set,
 * lastKevStatus) and setup()-closure state (memo/negotiation/nudge maps).
 * Every loadPluginFresh() call imports the plugin with a UNIQUE query string,
 * which Node treats as a distinct module → a completely fresh instance with
 * empty caches. No plugin-side test seam needed.
 *
 * The miss ledger is redirected out of the real one BEFORE the first import
 * (the plugin reads env at module load).
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

process.env.KEV_MISS_LOG ??= "/tmp/opencode/kev-gate-test-misses.jsonl";

export const EXT = fileURLToPath(new URL("../../../kev-gate-oc.ts", import.meta.url));

let instanceCounter = 0;

/** Mock plugin context capturing what setup() registers (V2 Plugin.define shape). */
export function mockCtx(cwd = "/tmp") {
	const toolHooks = new Map();
	const sessionHooks = new Map();
	const tools = [];
	const ctx = {
		location: { directory: process.cwd() },
		tool: {
			hook: async (name, cb) => {
				toolHooks.set(name, cb);
				return { dispose: async () => {} };
			},
			transform: async (cb) => {
				cb({
					add: (def) => {
						tools.push(def);
					},
				});
				return { dispose: async () => {} };
			},
		},
		session: {
			hook: async (name, cb) => {
				sessionHooks.set(name, cb);
				return { dispose: async () => {} };
			},
			get: async () => ({ directory: cwd }),
		},
	};
	return { ctx, toolHooks, sessionHooks, tools };
}

/** Import the plugin as a fresh instance (unique query => fresh caches) and run setup(). */
export async function loadPluginFresh(cwd = "/tmp") {
	const query = `?test${++instanceCounter}`;
	const mod = await import(EXT + query);
	const def = mod.default;
	assert(def && typeof def.setup === "function", "plugin default export must be a Plugin.define {id, setup} object");
	const h = mockCtx(cwd);
	await def.setup(h.ctx);
	return h;
}

/** Run the execute.before shell gate; null when allowed, the thrown message when blocked. */
export async function gateShell(h, command) {
	try {
		await h.toolHooks.get("execute.before")({ tool: "shell", input: { command } });
		return null;
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}

/** Run execute.before for an arbitrary tool+input; null when allowed, message when blocked. */
export async function callBefore(h, toolName, input) {
	try {
		await h.toolHooks.get("execute.before")({ tool: toolName, input });
		return null;
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}

/** Run execute.after for a tool result (in-place mutation); returns the (possibly bannered) result. */
export async function callAfter(h, event) {
	await h.toolHooks.get("execute.after")(event);
	return event.result;
}