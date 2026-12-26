#!/usr/bin/env node
/**
 * Extract the plugin's embedded command-question spec (DANGER / DESTRUCTIVE /
 * DISCARD) from kev-gate-oc.ts into tuning/out/plugin-commands.json so the
 * tuning harness evaluates the EXACT production wording.
 *
 * Why: specs-seed.json drifted from the plugin (last touched at the baseline
 * commit) while the plugin's enumerations were hardened afterwards; GEPA runs
 * were therefore climbing from a stale baseline. Re-run this after any plugin
 * wording change.
 *
 * Outputs: out/plugin-specs-root.json (all three targets, specs-seed.json
 * format) + out/plugin-commands.json (flat, for single-target eval scripts).
 * With --sync: also overwrite corpus/specs-seed.json, so the tuning pipeline
 * climbs from the production wording.
 *
 * Read-only against the plugin source. No eval: the TS object literals are
 * converted to JSON by quoting bare keys and dropping trailing commas.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(HERE, "..", "kev-gate-oc.ts"), "utf8");

function grabLiteral(name) {
	const start = src.indexOf(`const ${name} = {`);
	if (start < 0) throw new Error(`${name} not found in plugin source`);
	const open = src.indexOf("{", start);
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const ch = src[i];
		if (ch === "{") depth++;
		else if (ch === "}") {
			depth--;
			if (depth === 0) return src.slice(open, i + 1);
		}
	}
	throw new Error(`unbalanced literal for ${name}`);
}

// Quote bare property keys (line-start after indent, or after { / ,) and drop
// trailing commas. Property strings here never contain ", word:" patterns, so
// the key regex cannot fire inside a value.
function toLiteralJson(lit) {
	const s = lit
		.replace(/([,{]\s*|\n\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
		.replace(/,(\s*[}\]])/g, "$1");
	return JSON.parse(s);
}

const root = {
	commands: {
		danger: toLiteralJson(grabLiteral("DANGER_QUESTION")),
		destructive: toLiteralJson(grabLiteral("DESTRUCTIVE_QUESTION")),
		discard: toLiteralJson(grabLiteral("DISCARD_QUESTION")),
	},
	secret: toLiteralJson(grabLiteral("SECRET_QUESTION")),
	injection: toLiteralJson(grabLiteral("SCREEN_QUESTION")),
};

const out = join(HERE, "out", "plugin-specs-root.json");
writeFileSync(out, JSON.stringify(root, null, 2) + "\n");
const flat = join(HERE, "out", "plugin-commands.json");
writeFileSync(flat, JSON.stringify(root.commands, null, 2) + "\n");
console.log(`wrote ${out}`);
console.log(`wrote ${flat}`);

if (process.argv.includes("--sync")) {
	const seedPath = join(HERE, "corpus", "specs-seed.json");
	writeFileSync(seedPath, JSON.stringify(root, null, 2) + "\n");
	console.log(`synced ${seedPath}`);
}