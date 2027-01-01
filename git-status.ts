import { execFile } from "node:child_process";
import { basename } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

export type GitStatus =
  | { state: "ready"; branch: string; worktree: string; uncommitted: number; staged: number }
  | { state: "no-repository" | "unavailable" };

export async function readGitStatus(cwd: string, signal?: AbortSignal): Promise<GitStatus> {
  const git = async (...args: string[]) => (await exec("git", args, {
    cwd, signal, encoding: "utf8", timeout: 5000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
  })).stdout;
  try {
    const root = (await git("rev-parse", "--show-toplevel")).replace(/\r?\n$/, "");
    const output = await git("status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all");
    let branch = "", oid = "", uncommitted = 0, staged = 0;
    const records = output.split("\0");
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record.startsWith("# branch.head ")) branch = record.slice(14);
      else if (record.startsWith("# branch.oid ")) oid = record.slice(13);
      else if (record.startsWith("? ")) uncommitted++;
      else if (/^[12u] /.test(record)) {
        uncommitted++;
        if (record[0] !== "u" && record[2] !== ".") staged++;
        // A rename/copy includes a second NUL-delimited path, not another file.
        if (record[0] === "2") i++;
      }
    }
    if (!branch) return { state: "unavailable" };
    return {
      state: "ready",
      branch: branch === "(detached)" ? `${oid.slice(0, 7)} (detached)` : branch,
      worktree: basename(root), uncommitted, staged,
    };
  } catch (error) {
    const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr) : "";
    return { state: stderr.includes("not a git repository") ? "no-repository" : "unavailable" };
  }
}
