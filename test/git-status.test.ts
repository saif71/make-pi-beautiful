import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { test, type TestContext } from "node:test";
import { readGitStatus } from "../git-status.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "pi-sidebar-git-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  git("init", "--initial-branch=main");
  git("config", "user.name", "Sidebar test");
  git("config", "user.email", "sidebar@example.invalid");
  git("config", "commit.gpgsign", "false");
  const write = (path: string, text = path) => writeFileSync(join(cwd, path), text);
  const commit = () => { git("add", "."); git("commit", "-m", "Fixture"); };
  return { root, cwd, git, write, commit };
}

test("shows the branch and zero counts before the first commit", async t => {
  const { cwd } = fixture(t);
  assert.deepEqual(await readGitStatus(cwd), {
    state: "ready", branch: "main", worktree: "repo", uncommitted: 0, staged: 0,
  });
});

test("counts staged, unstaged and individual untracked files without double-counting", async t => {
  const { cwd, git, write, commit } = fixture(t);
  write("both.txt", "original");
  write("unstaged.txt", "original");
  commit();
  write("both.txt", "staged");
  write("new.txt");
  git("add", "both.txt", "new.txt");
  write("both.txt", "also unstaged");
  write("unstaged.txt", "changed");
  mkdirSync(join(cwd, "untracked"));
  write("untracked/one.txt");
  write("untracked/two.txt");
  write("line\nbreak.txt");
  assert.deepEqual(await readGitStatus(cwd), {
    state: "ready", branch: "main", worktree: "repo", uncommitted: 6, staged: 2,
  });
});

test("counts a rename once even when its old path looks like a status record", async t => {
  const { cwd, git, write, commit } = fixture(t);
  write("? original\nfile.txt");
  write("deleted.txt");
  commit();
  git("mv", "? original\nfile.txt", "renamed.txt");
  unlinkSync(join(cwd, "deleted.txt"));
  git("add", "deleted.txt");
  assert.deepEqual(await readGitStatus(cwd), {
    state: "ready", branch: "main", worktree: "repo", uncommitted: 2, staged: 2,
  });
});

test("ignores ignored files and reports a clean committed repository", async t => {
  const { cwd, write, commit } = fixture(t);
  write(".gitignore", "ignored.txt\n");
  commit();
  write("ignored.txt");
  assert.deepEqual(await readGitStatus(cwd), {
    state: "ready", branch: "main", worktree: "repo", uncommitted: 0, staged: 0,
  });
});

test("shows the short commit ID for detached HEAD", async t => {
  const { cwd, git, write, commit } = fixture(t);
  write("tracked.txt");
  commit();
  const sha = git("rev-parse", "HEAD");
  git("checkout", "--detach");
  const status = await readGitStatus(cwd);
  assert.equal(status.state, "ready");
  if (status.state === "ready") assert.equal(status.branch, `${sha.slice(0, 7)} (detached)`);
});

test("uses the linked worktree's branch and root when launched from a subdirectory", async t => {
  const { root, git, write, commit } = fixture(t);
  write("tracked.txt");
  commit();
  const worktree = join(root, "feature-worktree");
  git("worktree", "add", "-b", "feature/sidebar", worktree);
  const nested = join(worktree, "nested");
  mkdirSync(nested);
  writeFileSync(join(nested, "new.txt"), "new");
  assert.deepEqual(await readGitStatus(nested), {
    state: "ready", branch: "feature/sidebar", worktree: basename(worktree), uncommitted: 1, staged: 0,
  });
});

test("counts an unresolved conflict as uncommitted, not staged", async t => {
  const { cwd, git, write, commit } = fixture(t);
  write("conflict.txt", "base\n");
  commit();
  git("checkout", "-b", "other");
  write("conflict.txt", "other\n");
  commit();
  git("checkout", "main");
  write("conflict.txt", "main\n");
  commit();
  assert.throws(() => git("merge", "other"));
  assert.deepEqual(await readGitStatus(cwd), {
    state: "ready", branch: "main", worktree: "repo", uncommitted: 1, staged: 0,
  });
});

test("distinguishes a non-repository from a Git read failure", async t => {
  const { root } = fixture(t);
  assert.deepEqual(await readGitStatus(root), { state: "no-repository" });
  assert.deepEqual(await readGitStatus(join(root, "missing")), { state: "unavailable" });
});

test("supports cancellation", async t => {
  const { cwd } = fixture(t);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await readGitStatus(cwd, controller.signal), { state: "unavailable" });
});
