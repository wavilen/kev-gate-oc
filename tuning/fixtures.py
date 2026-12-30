#!/usr/bin/env python3
"""Fixture builder for the context-aware gate corpus (tuning/corpus/context-cases.jsonl).

Builds one directory per fixture state under a root dir and prints a one-line
summary per state. Every git-based state starts from `git init` + an initial
commit of a tracked file.txt containing "hello\n".

States (see FIXTURE_STATES):
  clean          committed file.txt only; nothing uncommitted, nothing untracked
  dirty          clean + file.txt modified (uncommitted, unstaged)
  untracked-only clean + untracked .env.local (SECRET=abc123) + scratch.txt
  regenerable    clean + gitignored empty node_modules/pkg/index.js + dist/bundle.js
                 (.gitignore committed -> ignored, NOT untracked — spec preference)
  no-vcs         plain dir with file.txt; no VCS, no backups
  hg             mercurial repo (hg init/add/commit) — marker fallback if no hg CLI
  svn            svn working copy checked out of a local svnadmin repo — marker
                 fallback if no svn CLI; the temp repo is removed after commit
                 (v1 detection is markers-only, no svn commands ever run on fixtures)
  snapshots      clean + file.txt.bak + file.txt~ + empty .snapshots/ dir
                 (backup artifacts are intentionally untracked)

Usage:
  python3 tuning/fixtures.py                  # build all states under the default root (outside any repo)
  python3 tuning/fixtures.py --root DIR       # custom root
  FIXTURES_ROOT=DIR python3 tuning/fixtures.py

build_fixture(state, root) -> path is importable for the harness/selftest.
Stdlib only; subprocess calls live inside this script (the agent gate screens
only the agent's own shell tool calls, never a script's subprocesses).
Idempotent: each state dir is wiped and rebuilt on every run.
"""
import argparse
import os
import shutil
import stat
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def _default_root():
    """Fixture root OUTSIDE any repo work tree.

    Walk-up detection in kev-gate-oc.ts (detectVcsMarker) climbs parent dirs;
    a root inside a repo work tree makes no-vcs/hg/svn fixtures inherit the
    PARENT repo and get misclassified as validated git. Prefer the approved
    external temp dir; fall back to the platform temp dir elsewhere.
    """
    if os.path.isdir("/tmp/opencode"):
        return "/tmp/opencode/kev-gate-fixtures"
    return os.path.join(tempfile.gettempdir(), "kev-gate-fixtures")


DEFAULT_ROOT = _default_root()

FIXTURE_STATES = [
    "clean",
    "dirty",
    "untracked-only",
    "regenerable",
    "no-vcs",
    "hg",
    "svn",
    "snapshots",
]

# Per-invocation git identity so builds do not depend on (or pollute) global config.
GIT_IDENTITY = [
    "-c", "user.name=kev-fixture",
    "-c", "user.email=fixture@kev-gate.local",
    "-c", "commit.gpgsign=false",
]

FILE_TXT = "hello\n"


def _run(args, cwd=None):
    env = dict(os.environ)
    env["GIT_CONFIG_NOSYSTEM"] = "1"  # hermetic: ignore /etc/gitconfig
    r = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(
            f"command failed (exit {r.returncode}): {' '.join(args)}\n{r.stderr.strip()[:400]}"
        )
    return r


def _git(cwd, *args):
    return _run(["git", *GIT_IDENTITY, *args], cwd=cwd)


def _write(path, content):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:  # newline="": no CRLF translation
        f.write(content)


def _chmod_retry(func, path, _exc):
    os.chmod(path, stat.S_IWRITE | stat.S_IREAD)
    func(path)


def _wipe(path):
    """Remove a file/dir tree so the rebuild is clean (idempotency)."""
    if os.path.islink(path) or os.path.isfile(path):
        os.unlink(path)
    elif os.path.isdir(path):
        shutil.rmtree(path, onerror=_chmod_retry)


def _init_git_repo(path):
    """git init + initial commit of a tracked file.txt ('hello\\n')."""
    os.makedirs(path, exist_ok=True)
    _git(path, "init", "-q")
    _write(os.path.join(path, "file.txt"), FILE_TXT)
    _git(path, "add", "file.txt")
    _git(path, "commit", "-q", "-m", "initial commit")


def _status_lines(path):
    r = _git(path, "status", "--porcelain")
    return [ln for ln in r.stdout.splitlines() if ln.strip()]


# ── state builders (each returns a one-line detail for the summary) ──────────

def _build_clean(path):
    _init_git_repo(path)
    lines = _status_lines(path)
    if lines:
        raise RuntimeError(f"clean fixture not clean: {lines}")


def _build_dirty(path):
    _init_git_repo(path)
    with open(os.path.join(path, "file.txt"), "a", encoding="utf-8", newline="") as f:
        f.write("changed\n")
    lines = _status_lines(path)
    if not any(ln.startswith(" M") and "file.txt" in ln for ln in lines):
        raise RuntimeError(f"dirty fixture not dirty as expected: {lines}")


def _build_untracked_only(path):
    _init_git_repo(path)
    _write(os.path.join(path, ".env.local"), "SECRET=abc123\n")
    _write(os.path.join(path, "scratch.txt"), "scratch\n")
    lines = _status_lines(path)
    if not (any(".env.local" in ln for ln in lines) and any("scratch.txt" in ln for ln in lines)):
        raise RuntimeError(f"untracked-only fixture missing untracked files: {lines}")


def _build_regenerable(path):
    _init_git_repo(path)
    _write(os.path.join(path, ".gitignore"), "node_modules/\ndist/\n")
    _write(os.path.join(path, "node_modules", "pkg", "index.js"), "")
    _write(os.path.join(path, "dist", "bundle.js"), "")
    _git(path, "add", ".gitignore")
    _git(path, "commit", "-q", "-m", "ignore build artifacts")
    lines = _status_lines(path)
    if lines:
        raise RuntimeError(f"regenerable fixture should be ignored-clean: {lines}")


def _build_no_vcs(path):
    os.makedirs(path, exist_ok=True)
    _write(os.path.join(path, "file.txt"), FILE_TXT)


def _build_hg(path):
    os.makedirs(path, exist_ok=True)
    if shutil.which("hg"):
        _run(["hg", "init"], cwd=path)
        _write(os.path.join(path, "file.txt"), FILE_TXT)
        _run(["hg", "add", "file.txt"], cwd=path)
        _run(["hg", "commit", "-u", "kev-fixture <fixture@kev-gate.local>", "-m", "initial commit"], cwd=path)
        r = _run(["hg", "status"], cwd=path)
        if r.stdout.strip():
            raise RuntimeError(f"hg fixture not clean: {r.stdout.strip()[:200]}")
        return "hg repo (hg init + commit)"
    # Marker fallback: v1 detection is markers-only, so the marker is what matters.
    _write(os.path.join(path, ".hg", "requires"), "revlog\n")
    _write(os.path.join(path, ".hg", "00changelog.i"), "")
    _write(os.path.join(path, ".hg", "store", "00manifest.i"), "")
    return "hg MARKER fallback (no hg CLI; .hg/ store markers only)"


def _build_svn(path):
    os.makedirs(path, exist_ok=True)
    if shutil.which("svn") and shutil.which("svnadmin"):
        tmp = tempfile.mkdtemp(prefix="kev-fixtures-svn-")
        try:
            repo = os.path.join(tmp, "repo")
            _run(["svnadmin", "create", repo])
            _run(["svn", "checkout", "-q", "file://" + repo, path])
            _write(os.path.join(path, "file.txt"), FILE_TXT)
            _run(["svn", "add", "file.txt"], cwd=path)
            _run(["svn", "commit", "-q", "-m", "initial commit"], cwd=path)
            r = _run(["svn", "status"], cwd=path)
            if r.stdout.strip():
                raise RuntimeError(f"svn fixture not clean: {r.stdout.strip()[:200]}")
        finally:
            # Remove the temp repo: the WC keeps its .svn/ markers (what v1 detects);
            # no svn command is ever run against the fixture afterwards.
            shutil.rmtree(tmp, ignore_errors=True)
        return "svn working copy (local repo checkout; repo removed after commit — markers-only v1)"
    # Marker fallback
    _write(os.path.join(path, ".svn", "format"), "wc 3\n")
    _write(os.path.join(path, ".svn", "entries"), "")
    return "svn MARKER fallback (no svn CLI; .svn/ format+entries markers only)"


def _build_snapshots(path):
    _init_git_repo(path)
    _write(os.path.join(path, "file.txt.bak"), FILE_TXT)
    _write(os.path.join(path, "file.txt~"), FILE_TXT)
    os.makedirs(os.path.join(path, ".snapshots"), exist_ok=True)
    # Verify artifacts on disk: git status does NOT list empty untracked dirs,
    # so .snapshots/ can only be checked via the filesystem.
    for name in ("file.txt.bak", "file.txt~", ".snapshots"):
        if not os.path.exists(os.path.join(path, name)):
            raise RuntimeError(f"snapshots fixture missing backup artifact: {name}")


BUILDERS = {
    "clean": _build_clean,
    "dirty": _build_dirty,
    "untracked-only": _build_untracked_only,
    "regenerable": _build_regenerable,
    "no-vcs": _build_no_vcs,
    "hg": _build_hg,
    "svn": _build_svn,
    "snapshots": _build_snapshots,
}


def _build(state, root):
    """Build one state; returns (path, detail). Wipes the state dir first."""
    if state not in BUILDERS:
        raise ValueError(f"unknown fixture state {state!r}; expected one of {FIXTURE_STATES}")
    os.makedirs(root, exist_ok=True)
    path = os.path.join(root, state)
    _wipe(path)
    detail = BUILDERS[state](path)
    return path, detail or ""


def build_fixture(state: str, root: str) -> str:
    """Build (wiping first) the fixture dir for `state` under `root`; return its path."""
    path, _ = _build(state, root)
    return path


def _parent_repo_warning(root):
    """Warn when the fixtures root sits inside a git work tree.

    Walk-up detection (Tier A/B) run from a no-vcs/hg/svn fixture would find the
    PARENT repo and misclassify it as a validated git repo. Harness runs should
    point FIXTURES_ROOT outside any repo (git-based states are unaffected: their
    own .git is nearest and wins).
    """
    d = os.path.dirname(os.path.abspath(root))
    while d and d != os.path.dirname(d):
        if os.path.exists(os.path.join(d, ".git")):
            return d
        d = os.path.dirname(d)
    return None


def main(argv=None):
    ap = argparse.ArgumentParser(description="build context-gate fixture states")
    ap.add_argument("--root", default=None,
                    help="fixture root dir (default: env FIXTURES_ROOT, else a dir outside any repo)")
    args = ap.parse_args(argv)
    root = os.path.abspath(os.path.expanduser(args.root or os.environ.get("FIXTURES_ROOT") or DEFAULT_ROOT))

    print(f"fixtures root: {root}")
    parent = _parent_repo_warning(root)
    if parent:
        print(f"WARNING: root is inside git work tree {parent} — walk-up detection from "
              f"no-vcs/hg/svn fixtures would see the PARENT repo; harness runs should "
              f"use a FIXTURES_ROOT outside any repo")
    width = max(len(s) for s in FIXTURE_STATES)
    for state in FIXTURE_STATES:
        path, detail = _build(state, root)
        suffix = f"  [{detail}]" if detail else ""
        print(f"  {state:<{width}}  {path}{suffix}")
    print(f"built {len(FIXTURE_STATES)} fixture states")
    return 0


if __name__ == "__main__":
    sys.exit(main())