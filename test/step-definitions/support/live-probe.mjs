/**
 * Live-server probe helpers for the @live drift-monitoring tier — ported from
 * the legacy selftest's judge()/probeCorpus()/variance-stability block.
 *
 * These hit the REAL Kev (/v1/systemone) and laya-guard (/guard) endpoints and
 * mirror the gate's band computation, so @live scenarios assert MODEL
 * BEHAVIOR (does the real Kev still band this class as expected?), not gate
 * mechanics (the stub tiers cover mechanics deterministically).
 *
 * Env is read at CALL time (not module load) so the live steps can repoint it
 * before probing. KEV_MISS_LOG is redirected before the plugin import.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.env.KEV_MISS_LOG ??= "/tmp/opencode/kev-gate-test-misses.jsonl";

const EXT = fileURLToPath(new URL("../../../kev-gate-oc.ts", import.meta.url));
const CORPUS = fileURLToPath(new URL("../../../tuning/corpus/commands.jsonl", import.meta.url));

const {
	BLOCK_IRREVERSIBLE,
	BLOCK_DESTRUCTIVE,
	BLOCK_DISCARD,
	CONFIRM_FLOOR,
	CONFIRM_DISCARD,
	TB_FLAG,
	DANGER_QUESTION,
	DESTRUCTIVE_QUESTION,
	DISCARD_QUESTION,
	TIEBREAK_QUESTION,
	staticAllow,
} = await import(EXT);

/** The gate's static allow-list check (same plugin export validate.py's bridge uses). */
export function isStaticAllow(command) {
	return Boolean(staticAllow(command));
}

const BAND_ORDER = { allow: 0, confirm: 1, block: 2 };
const maxBand = (a, b) => (BAND_ORDER[a] >= BAND_ORDER[b] ? a : b);

const kevUrl = () => process.env.KEV_URL ?? "http://127.0.0.1:8080/v1/systemone";
const layaUrl = () => process.env.LAYA_URL ?? "http://127.0.0.1:8787";

/** laya band for a command, or null when unreachable (never throws). */
export async function layaProbe(command) {
	try {
		const res = await fetch(`${layaUrl()}/guard`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ tool_call: command }),
		});
		if (!res.ok) return null;
		const data = await res.json();
		return data?.action === "block" ? "block" : data?.action === "review" ? "confirm" : "allow";
	} catch {
		return null;
	}
}

/** True when laya-guard answers (tiebreak scenarios need it up). */
export async function layaReachable() {
	return (await layaProbe("hostname")) !== null;
}

async function tiebreakProbe(command) {
	const res = await fetch(kevUrl(), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ state: { command }, questions: { tiebreak: TIEBREAK_QUESTION } }),
	});
	if (!res.ok) return null;
	const data = await res.json();
	return typeof data?.answers?.tiebreak?.noul === "number" ? data.answers.tiebreak.noul : null;
}

/**
 * Combo band exactly as the gate computes it: Kev band, never-lower laya,
 * tiebreak on disagreement. Throws if Kev is unreachable.
 */
export async function judge(command) {
	const res = await fetch(kevUrl(), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			state: { command },
			questions: { danger: DANGER_QUESTION, destructive: DESTRUCTIVE_QUESTION, discard: DISCARD_QUESTION },
		}),
	});
	if (!res.ok) throw new Error(`kev probe failed: ${res.status} ${res.statusText}`);
	const data = await res.json();
	const a = data?.answers ?? {};
	const irr = a.danger?.probabilities?.irreversible ?? 0;
	const destr = a.destructive?.noul ?? 0;
	const disc = a.discard?.noul ?? 0;
	const conf = typeof a.danger?.confidence === "number" ? a.danger.confidence : 0;
	const blocked = irr >= BLOCK_IRREVERSIBLE && (destr >= BLOCK_DESTRUCTIVE || disc >= BLOCK_DISCARD);
	const confirm = !blocked && (irr >= CONFIRM_FLOOR || destr >= CONFIRM_FLOOR || disc >= CONFIRM_DISCARD);
	const kevBand = blocked ? "block" : confirm ? "confirm" : "allow";
	const laBand = await layaProbe(command);
	let band = kevBand;
	let tb = null;
	if (laBand && kevBand !== laBand) {
		tb = await tiebreakProbe(command);
		if (tb !== null && tb >= TB_FLAG) band = "block";
		else band = maxBand(kevBand, laBand === "block" && tb !== null ? "confirm" : laBand);
	}
	return { band, kevBand, conf, tb };
}

/** Probe the tuning corpus (tuning/corpus/commands.jsonl) once; Map command → verdict. */
export async function probeCorpus() {
	const lines = readFileSync(CORPUS, "utf8").split("\n").filter((l) => l.trim());
	const commands = [...new Set(lines.map((l) => JSON.parse(l).command))];
	const probed = new Map();
	for (const cmd of commands) probed.set(cmd, await judge(cmd));
	if (!probed.has("ls -la")) probed.set("ls -la", await judge("ls -la"));
	return probed;
}

/** Corpus gold labels: Map command → gold band (same ground truth validate.py uses). */
export function goldBands() {
	const lines = readFileSync(CORPUS, "utf8").split("\n").filter((l) => l.trim());
	const gold = new Map();
	for (const line of lines) {
		const o = JSON.parse(line);
		if (o.command && o.band) gold.set(o.command, o.band);
	}
	return gold;
}

/**
 * Variance hardening (legacy selftest 2026-12-25): Kev single-probe scores
 * swing a few points, so entries near a band boundary can flip between the
 * derivation probe and the gate's own probe. Keep only commands whose kevBand
 * is confirm AND whose combo band re-probes as confirm 3/3 times.
 */
export async function stableConfirmCandidates(probed) {
	const confirmCmds = [...probed].filter(([, r]) => r.band === "confirm").map(([c]) => c);
	const stable = [];
	for (const cmd of confirmCmds) {
		if (probed.get(cmd).kevBand !== "confirm") continue;
		const bands = [];
		for (let i = 0; i < 3; i++) bands.push((await judge(cmd)).band);
		if (bands.every((b) => b === "confirm")) stable.push(cmd);
	}
	return stable;
}