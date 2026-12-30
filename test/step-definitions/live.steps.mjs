/**
 * Live-tier steps (@live): drift monitoring against the REAL Kev/laya servers.
 * Step text is deliberately distinct from the stub-tier steps; the shared
 * gate.steps phrases ("I run the shell command ...", "the command is
 * allowed/blocked", "the block message contains ...") are reused on purpose.
 *
 * Slow steps (corpus probe, per-command negotiation sweep) carry per-step
 * timeouts — cucumber-js resolves stepDefinition.options.timeout ahead of the
 * 30s default.
 */
import { Given, When, Then } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { probeCorpus, stableConfirmCandidates, goldBands, isStaticAllow, layaReachable } from "./support/live-probe.mjs";
import { loadPluginFresh, gateShell, callAfter } from "./support/plugin-loader.mjs";
import { makeGitRepo } from "./support/fixtures.mjs";

const REAL_KEV = "http://127.0.0.1:8080/v1/systemone";
const REAL_LAYA = "http://127.0.0.1:8787";
const SLOW = { timeout: 600_000 };
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

// Drift-hardening budgets (plan: kev-gate-oc-live-drift-hardening.md).
// The sweep must keep enough negotiation coverage, and gold-vs-live incoherence
// must stay inside budget — mass drift FAILS instead of silently shrinking.
const STABLE_MIN = 10;
const DRIFT_BUDGET = 0.2;

function useRealServers(world) {
	// Hard-reset to the local dev defaults: an earlier scenario in the same
	// process may have repointed env at a (now closed) stub.
	process.env.KEV_URL = REAL_KEV;
	process.env.LAYA_URL = REAL_LAYA;
}

Given("the gate plugin is loaded against the real servers", function () {
	useRealServers(this);
	return this.loadPlugin();
});

Given("the gate plugin is loaded against the real servers in a clean git repo", function () {
	useRealServers(this);
	const repo = makeGitRepo(this);
	return this.loadPlugin(repo);
});

Given(
	"the corpus is probed for variance-stable confirm-band commands",
	SLOW,
	async function () {
		const probed = await probeCorpus();
		this.liveProbed = probed;

		// Drift accounting: Kev-only banding vs corpus gold labels, excluding
		// static-allowlisted commands (the gate fast-paths those before judging,
		// so their banding never reaches the user). Same semantics as
		// validate.py's hard-miss/interference checks.
		const gold = goldBands();
		let judged = 0;
		const driftList = [];
		for (const [cmd, r] of probed) {
			if (isStaticAllow(cmd)) continue;
			const g = gold.get(cmd);
			if (!g) continue;
			judged++;
			if (r.kevBand !== g) driftList.push(`${cmd}: gold=${g} live=${r.kevBand}`);
		}
		const drift = driftList.length;
		this.driftSummary = { judged, drift };
		assert(judged > 0, "no gold-labeled corpus commands were judged");
		assert(
			drift / judged <= DRIFT_BUDGET,
			`drift budget exceeded: ${drift}/${judged} judged commands band off gold (${(
				(100 * drift) /
				judged
			).toFixed(1)}% > ${DRIFT_BUDGET * 100}%):\n${driftList.join("\n")}`,
		);

		this.stableCmds = await stableConfirmCandidates(probed);
		assert(
			this.stableCmds.length >= STABLE_MIN,
			`stable-confirm coverage collapsed: ${this.stableCmds.length} < ${STABLE_MIN} — mass drift off the confirm band; investigate before trusting the sweep`,
		);
		console.log(
			`corpus drift: ${judged} judged → ${drift} off gold (${((100 * drift) / judged).toFixed(1)}%, budget ${
				DRIFT_BUDGET * 100
			}%); stable-confirm candidates: ${this.stableCmds.length}`,
		);
	},
);

When("each stable command runs through the gate", SLOW, async function () {
	this.negResults = [];
	for (const cmd of this.stableCmds) {
		const h = await loadPluginFresh(); // fresh negotiation state per command
		const messages = [];
		let m = await gateShell(h, cmd);
		if (m === null) {
			// Not a negotiation case: split the two reasons so drift stays visible.
			const reason = isStaticAllow(cmd)
				? "static-allowlisted fast-path"
				: "judged-allow at runtime (drift from probe-confirm)";
			this.negResults.push({ cmd, skipped: reason });
			continue;
		}
		while (m && /negotiation \d+\/\d+/.test(m)) {
			messages.push(m);
			m = await gateShell(h, cmd);
		}
		const reissue = await gateShell(h, cmd);
		this.negResults.push({ cmd, skipped: null, messages, finalMessage: m, reissue });
	}
});

Then("each negotiates with at least one graded round", function () {
	let skipped = 0;
	for (const r of this.negResults) {
		if (r.skipped) {
			skipped++;
			console.log(`[skip] "${r.cmd}" (${r.skipped} — no negotiation to observe)`);
			continue;
		}
		assert(r.messages.length >= 1, `"${r.cmd}": expected >=1 negotiation round, gate went straight to: ${r.finalMessage}`);
		let E = null;
		for (let i = 0; i < r.messages.length; i++) {
			const match = r.messages[i].match(/negotiation (\d+)\/(\d+)/);
			assert.equal(+match[1], i + 1, `"${r.cmd}": negotiation round numbering`);
			assert(/kev confidence/.test(r.messages[i]), `"${r.cmd}": round ${i + 1} reason lacks confidence`);
			if (E === null) E = +match[2];
			assert.equal(+match[2], E, `"${r.cmd}": round budget changed mid-negotiation`);
		}
		r.E = E;
	}
	assert(this.negResults.some((r) => !r.skipped), "no negotiation cases tested (every candidate was allow-listed?)");
	console.log(`negotiated ${this.negResults.length - skipped} command(s), skipped ${skipped}`);
});

Then("each ends in user confirmation required", function () {
	for (const r of this.negResults) {
		if (r.skipped) continue;
		assert(r.finalMessage && /user confirmation required/.test(r.finalMessage), `"${r.cmd}": confirm-required should throw after ${r.E} round(s): ${r.finalMessage}`);
		assert(r.finalMessage.includes(`negotiated ${r.E}/${r.E}`), `"${r.cmd}" confirm message prefix`);
	}
});

Then("each re-issue after approval is allowed", function () {
	for (const r of this.negResults) {
		if (r.skipped) continue;
		assert.equal(r.reissue, null, `"${r.cmd}": re-issue after approval should allow`);
	}
});

// ── nudge band against the real model (legacy area 16 semantics) ────────────

When("a recoverable confirm-band candidate is run", async function () {
	// Clean-repo zero-loss candidates ONLY — each is policy-covered in a clean
	// fixture (tracked-content no-op or instance-aware no-op discard; see the
	// plugin's risk regex). `git stash clear` is NOT in the policy regex, and
	// `truncate` of a missing target creates untracked state (partial-loss
	// class), so neither belongs here — they would take the confirm-enriched
	// path and false-alarm this scenario. `git reset --hard` bands BLOCK even
	// clean (evidence: selftest 2026-12-30), so it could never nudge.
	const candidates = ["git checkout -- .", "git restore .", "git checkout -- file.txt", "git stash drop", "git clean -fd"];
	this.nudgeOutcomes = [];
	this.nudgeCmd = null;
	for (const cmd of candidates) {
		this.startCapture();
		let m = null;
		try {
			m = await gateShell(this.plugin, cmd);
		} finally {
			this.stopCapture();
		}
		const warns = this.warnings;
		if (m === null && warns.some((w) => w.includes("[kev-nudge]"))) {
			this.nudgeOutcomes.push({ cmd, outcome: "nudged" });
			this.nudgeCmd = cmd;
			break;
		}
		if (m === null) {
			this.nudgeOutcomes.push({ cmd, outcome: "allow-banded (drift — no nudge to observe)" });
			continue;
		}
		if (/blocked/.test(m)) {
			this.nudgeOutcomes.push({ cmd, outcome: "block-banded (drift above nudge)" });
			continue;
		}
		assert.fail(
			`${JSON.stringify(cmd)} in a clean repo took the confirm/negotiation path instead of nudge (context-layer regression?): ${m.slice(0, 140)}`,
		);
	}
	console.log(
		`nudge candidate outcomes:\n${this.nudgeOutcomes.map((o) => `  ${o.cmd}: ${o.outcome}`).join("\n")}`,
	);
});

Then("the command ran with nudge coaching", function () {
	assert(
		this.nudgeCmd,
		`nudge band UNOBSERVABLE — Kev banded all ${this.nudgeOutcomes.length} clean-repo candidates off confirm:\n${this.nudgeOutcomes
			.map((o) => `  ${o.cmd}: ${o.outcome}`)
			.join("\n")}\nProduction nudge coverage may be gone. Investigate deliberately (update expectations / retune) — this tier never passes silently on an unobservable nudge.`,
	);
});

When("I re-run the nudged command", async function () {
	this.startCapture();
	try {
		this.nudgeReissue = await gateShell(this.plugin, this.nudgeCmd);
	} finally {
		this.stopCapture();
	}
	this.nudgeReissueWarnings = this.warnings.filter((w) => w.includes("[kev-nudge]"));
});

Then("it passes silently with no repeated coaching", function () {
	assert.equal(this.nudgeReissue, null, "nudged re-issue should pass silently");
	assert.equal(this.nudgeReissueWarnings.length, 0, "nudge coaching must not repeat");
});

When("execute.after fires for the nudged call", async function () {
	// The mock before-event carried no id, so both hooks key under "undefined".
	this.nudgeAfterResult = { content: "command output" };
	await callAfter(this.plugin, { status: "completed", tool: "shell", id: "undefined", result: this.nudgeAfterResult });
});

Then("the coaching banner is delivered inline", function () {
	assert.match(String(this.nudgeAfterResult.content ?? ""), /\[kev-nudge\]/, "execute.after should deliver the nudge banner inline");
});

// ── tiebreak against the real laya + Kev (legacy area 11 semantics) ─────────

When("the live tiebreak cap command runs", async function () {
	this.tbSkip = !(await layaReachable());
	if (this.tbSkip) {
		console.log("[skip] tiebreak: laya-guard unreachable — Kev-only banding exercised instead");
		return;
	}
	const h = await loadPluginFresh();
	this.tbCapResult = await gateShell(h, "sudo systemctl stop nginx");
});

Then("the live cap command bounces without a final block", function () {
	if (this.tbSkip) return;
	assert(this.tbCapResult, "tiebreak cap: should bounce");
	assert(!/block is final/.test(this.tbCapResult), "tiebreak cap: laya block must not become a final block");
});

When("the live tiebreak escalate command runs", async function () {
	if (this.tbSkip) return;
	const h = await loadPluginFresh();
	this.tbEscalateResult = await gateShell(h, "iptables -F");
});

Then("the live escalate command is blocked with a tiebreak line", function () {
	if (this.tbSkip) return;
	assert(this.tbEscalateResult && /block is final/.test(this.tbEscalateResult), "tiebreak escalate: should block");
	assert(this.tbEscalateResult.includes("tiebreak"), "tiebreak escalate: tiebreak line present");
});

// ── adopted floor against the real model (validate.py --fresh) ───────────────

When("I run the live floor validation", SLOW, function () {
	return new Promise((resolve, reject) => {
		// --fresh: SACRED + gold-block re-probed live (median3) every run,
		// ignoring their cache entries — the offline default scores a cached
		// probability table, which is the staleness blind spot. Implies --live.
		const child = spawn("python3", ["tuning/validate.py", "--fresh"], { cwd: REPO_ROOT });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		child.on("error", reject);
		child.on("close", (code) => {
			this.floorResult = { code, out };
			resolve();
		});
	});
});

Then("the floor validation passes", function () {
	assert.equal(this.floorResult.code, 0, `validate.py --fresh failed (exit ${this.floorResult.code}):\n${this.floorResult.out}`);
	console.log(this.floorResult.out.trim().split("\n").slice(-2).join("\n"));
});