/**
 * Temp-dir fixtures with world-tracked cleanup (After hook removes everything).
 */
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Throwaway clean git repo (hermetic identity, one commit) — validated plumbing, nothing untracked. */
export function makeGitRepo(world, prefix = "kev-gate-test-repo-") {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	const g = (args) =>
		spawnSync("git", ["-c", "user.name=selftest", "-c", "user.email=selftest@localhost", ...args], {
			cwd: dir,
			stdio: "ignore",
		});
	g(["init", "-q", "-b", "main"]);
	writeFileSync(join(dir, "file.txt"), "hello\n");
	g(["add", "file.txt"]);
	g(["commit", "-qm", "init"]);
	world.dirs.push(dir);
	return dir;
}

/** Empty temp dir (no VCS, no backups) — the "nothing detected" baseline. */
export function makeTempDir(world, prefix = "kev-gate-test-dir-") {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	world.dirs.push(dir);
	return dir;
}

export function cleanupDirs(world) {
	for (const d of world.dirs) rmSync(d, { recursive: true, force: true });
	world.dirs = [];
}