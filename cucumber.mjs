/**
 * cucumber-js config — test pyramid for kev-gate-oc.
 *
 * Tiers (tags):
 *   @unit         pure exported functions, no servers (repoContext, contextPolicy, …)
 *   @integration  gate flows against the hermetic Kev/laya stub (stub-server.mjs)
 *   @e2e          opencode headless execs in an isolated temp project (stub guard)
 *   @live         real Kev + laya + real model (drift monitoring)
 *
 * Tag selection lives in the npm scripts (config `tags` AND-combines with CLI
 * --tags, which cancels @live runs — hence no `tags` key here):
 *   npm test        → not @live and not @e2e   (fast, deterministic)
 *   npm run test:e2e  → @e2e and not @live
 *   npm run test:live → @live
 */
export default {
	paths: ["test/features"],
	import: ["test/step-definitions/**/*.mjs"],
	format: ["progress"],
};