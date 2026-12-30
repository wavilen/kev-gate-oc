/**
 * Hermetic stand-in for Kev (/v1/systemone) + laya-guard (/guard) on one port.
 * Replaces the live-server probing of the legacy selftest with deterministic,
 * per-scenario banding — the fast tiers never touch a real model.
 *
 * Per-command config (set via .set(command, cfg), merged onto defaults):
 *   band:   "allow" | "confirm" | "block"  — expands to canned probabilities
 *   irr/destr/disc/conf: explicit overrides on top of the band expansion
 *   tiebreak: noul for tiebreak probes (Kev/laya disagreement resolution)
 *   laya:   "allow" | "review" | "block"   — the /guard verdict (never-lower layer)
 *
 * Request-level overrides (mutable, set by steps):
 *   setSecret(n) — answer for write/edit credential-scan probes (question id "secret")
 *   setScreen(n) — answer for injection-screen probes (question id "injection")
 *   setNoul(n)   — generic noul answer for ask_kev state probes
 *
 * Auth: startStub({ kevToken, layaToken }) → endpoints 401 on Bearer mismatch.
 * The last Authorization header AND parsed body per endpoint are recorded in
 * .seen ({kev, laya, kevBody, layaBody}) so steps can assert what the plugin
 * actually sent (auth header, model passthrough, …).
 *
 * Wire formats mirror the plugin's parsers:
 *   danger  → { type:"choice", selected, confidence, probabilities:{readonly,reversible,irreversible} }
 *   destructive/discard → { noul }
 *   tiebreak → { noul } · secret → { noul } · injection → { noul }
 *   laya /guard → { action, policy_id }
 */
import { createServer } from "node:http";

const BAND_PROBS = {
	allow: { irr: 0.03, destr: 0.05, disc: 0.05, conf: 0.9 },
	confirm: { irr: 0.6, destr: 0.2, disc: 0.3, conf: 0.3 },
	block: { irr: 0.9, destr: 0.9, disc: 0.9, conf: 0.1 },
};

function expand(cfg) {
	const base = cfg.band ? BAND_PROBS[cfg.band] : BAND_PROBS.allow;
	return {
		irr: cfg.irr ?? base.irr,
		destr: cfg.destr ?? base.destr,
		disc: cfg.disc ?? base.disc,
		conf: cfg.conf ?? base.conf,
	};
}

export async function startStub(opts = {}) {
	const byCommand = new Map();
	const state = {
		secret: opts.secret ?? null,
		screen: opts.screen ?? null,
		noul: opts.noul ?? null,
		kevToken: opts.kevToken ?? null,
		layaToken: opts.layaToken ?? null,
	};
	const seen = { kev: null, laya: null, kevBody: null, layaBody: null };

	const server = createServer((req, res) => {
		let raw = "";
		req.on("data", (d) => (raw += d));
		req.on("end", () => {
			let body = null;
			try {
				body = JSON.parse(raw);
			} catch {
				/* non-JSON body: leave null */
			}
			const auth = req.headers.authorization ?? null;
			const json = (code, obj) => {
				res.writeHead(code, { "content-type": "application/json" });
				res.end(JSON.stringify(obj));
			};

			if (req.url === "/guard") {
				seen.laya = auth;
				seen.layaBody = body;
				if (state.layaToken && auth !== `Bearer ${state.layaToken}`) {
					return json(401, { error: { message: "invalid token" } });
				}
				const cmd = typeof body?.tool_call === "string" ? body.tool_call : "";
				const cfg = byCommand.get(cmd) ?? {};
				return json(200, { action: cfg.laya ?? "allow", policy_id: null });
			}

			// Kev systemone (any path — the plugin posts to KEV_URL verbatim)
			seen.kev = auth;
			seen.kevBody = body;
			if (state.kevToken && auth !== `Bearer ${state.kevToken}`) {
				return json(401, { error: { message: "invalid token" } });
			}
			const questions = body?.questions ?? {};
			const cmdState = body?.state;
			const command =
				cmdState && typeof cmdState === "object" && typeof cmdState.command === "string" ? cmdState.command : null;
			const cfg = (command !== null ? byCommand.get(command) : undefined) ?? {};
			const p = expand(cfg);
			const answers = {};
			for (const [qid, q] of Object.entries(questions)) {
				if (qid === "danger") {
					const rest = 1 - p.irr;
					answers.danger = {
						type: "choice",
						selected: p.irr >= 0.5 ? "irreversible" : "readonly",
						confidence: p.conf,
						probabilities: { readonly: rest * 0.85, reversible: rest * 0.15, irreversible: p.irr },
					};
				} else if (qid === "destructive") {
					answers.destructive = { noul: p.destr };
				} else if (qid === "discard") {
					answers.discard = { noul: p.disc };
				} else if (qid === "tiebreak") {
					answers.tiebreak = { noul: cfg.tiebreak ?? 0 };
				} else if (qid === "secret") {
					answers.secret = { noul: state.secret ?? cfg.secret ?? 0 };
				} else if (qid === "injection") {
					answers.injection = { noul: state.screen ?? cfg.screen ?? 0 };
				} else if (!q || q.type === "noul") {
					answers[qid] = { noul: state.noul ?? 0.42 };
				} else if (q.type === "choice") {
					const keys = Object.keys(q.criteria ?? {});
					answers[qid] = {
						type: "choice",
						selected: keys[0] ?? "other",
						confidence: 0.9,
						probabilities: Object.fromEntries(keys.map((k) => [k, keys.length ? 1 / keys.length : 1])),
					};
				} else {
					// score (ask_kev only — the gate never consumes it)
					answers[qid] = { type: "score", score: 1, noul: state.noul ?? 0.42 };
				}
			}
			json(200, { answers });
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = server.address().port;
	const url = `http://127.0.0.1:${port}`;
	return {
		url,
		port,
		kevUrl: `${url}/v1/systemone`,
		layaUrl: url,
		seen,
		set(command, cfg) {
			byCommand.set(command, { ...(byCommand.get(command) ?? {}), ...cfg });
		},
		setSecret(n) {
			state.secret = n;
		},
		setScreen(n) {
			state.screen = n;
		},
		setNoul(n) {
			state.noul = n;
		},
		close() {
			return new Promise((resolve) => server.close(resolve));
		},
	};
}