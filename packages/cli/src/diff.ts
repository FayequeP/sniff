import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "./budget.js";

export type FileStatus = "A" | "M" | "D" | "R";

export interface LineRange {
  start: number;
  end: number;
}

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: FileStatus;
  ranges: LineRange[];
}

export interface Diff {
  root: string;
  base: string;
  head: string;
  files: ChangedFile[];
  changedPaths: string[];
}

export interface DiffOptions {
  cwd: string;
  base: string;
  head?: string;
  budget?: RunBudget;
}

export class GitError extends Error {}

const DIFF_FLAGS = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-relative",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--inter-hunk-context=0",
  "-M",
];

export function git(cwd: string, args: string[], budget?: RunBudget): string {
  try {
    if (budget) {
      const run = spawnWithBudget(
        "git",
        ["-C", cwd, "-c", "core.quotePath=false", ...args],
        { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] },
        budget,
      );
      if (run.error || run.status !== 0) {
        throw Object.assign(run.error ?? new Error(`exit code ${run.status ?? run.signal}`), {
          stderr: run.stderr,
        });
      }
      return run.stdout;
    }
    return execFileSync("git", ["-C", cwd, "-c", "core.quotePath=false", ...args], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    const stderr = String((error as { stderr?: unknown }).stderr ?? "").trim();
    throw new GitError(`git ${args[0]} failed: ${stderr || (error as Error).message}`);
  }
}

export function computeDiff({ cwd, base, head, budget }: DiffOptions): Diff {
  const root = git(cwd, ["rev-parse", "--show-toplevel"], budget).trim();
  const baseSha = git(
    root,
    ["rev-parse", "--verify", "--quiet", `${base}^{commit}`],
    budget,
  ).trim();
  const headSha = git(
    root,
    ["rev-parse", "--verify", "--quiet", `${head ?? "HEAD"}^{commit}`],
    budget,
  ).trim();
  const mergeBase = git(root, ["merge-base", baseSha, headSha], budget).trim();
  const range = head ? [mergeBase, headSha] : [mergeBase];

  const ranges = parsePatch(git(root, ["diff", ...DIFF_FLAGS, "-U0", ...range, "--"], budget));
  const binary = parseNumstatBinaries(
    git(root, ["diff", ...DIFF_FLAGS, "--numstat", "-z", ...range, "--"], budget),
  );
  const nameStatus = git(
    root,
    ["diff", ...DIFF_FLAGS, "--name-status", "-z", ...range, "--"],
    budget,
  );
  const changedPaths = parseNameStatus(nameStatus).flatMap((file) =>
    file.oldPath === undefined ? [file.path] : [file.oldPath, file.path],
  );
  const files = parseNameStatus(nameStatus)
    .filter((file) => !binary.has(file.path))
    .map((file) => ({ ...file, ranges: ranges.get(file.path) ?? [] }));

  if (!head) {
    for (const path of git(
      root,
      ["ls-files", "--others", "--exclude-standard", "-z"],
      budget,
    ).split("\0")) {
      if (!path) continue;
      changedPaths.push(path);
      const file = untrackedFile(root, path);
      if (file) files.push(file);
    }
  }

  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { root, base: mergeBase, head: headSha, files, changedPaths };
}

export function parseNameStatus(output: string): Omit<ChangedFile, "ranges">[] {
  const tokens = output.split("\0");
  const files: Omit<ChangedFile, "ranges">[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const code = tokens[i]?.[0];
    if (!code) continue;
    if (code === "R" || code === "C") {
      const oldPath = tokens[++i] ?? "";
      const path = tokens[++i] ?? "";
      files.push(code === "R" ? { path, oldPath, status: "R" } : { path, status: "A" });
    } else {
      const path = tokens[++i] ?? "";
      files.push({ path, status: code === "A" || code === "D" ? code : "M" });
    }
  }
  return files;
}

export function parseNumstatBinaries(output: string): Set<string> {
  const tokens = output.split("\0");
  const binary = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const record = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(tokens[i] ?? "");
    if (!record) continue;
    let path = record[3];
    if (path === "") {
      i += 2;
      path = tokens[i];
    }
    if (record[1] === "-" && path) binary.add(path);
  }
  return binary;
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parsePatch(output: string): Map<string, LineRange[]> {
  const result = new Map<string, LineRange[]>();
  const lines = output.split("\n");
  let current: LineRange[] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.startsWith("diff --git ")) {
      current = undefined;
    } else if (line.startsWith("+++ ")) {
      const path = parsePatchPath(line.slice(4));
      current = path === undefined ? undefined : [];
      if (path !== undefined && current) result.set(path, current);
    } else {
      const hunk = HUNK.exec(line);
      if (!hunk) continue;
      const oldCount = hunk[1] === undefined ? 1 : Number(hunk[1]);
      const start = Number(hunk[2]);
      const newCount = hunk[3] === undefined ? 1 : Number(hunk[3]);
      if (newCount > 0) current?.push({ start, end: start + newCount - 1 });
      for (let remaining = oldCount + newCount; remaining > 0 && i + 1 < lines.length; ) {
        if (!lines[++i]?.startsWith("\\")) remaining--;
      }
    }
  }
  return result;
}

function parsePatchPath(raw: string): string | undefined {
  if (raw === "/dev/null") return undefined;
  const path = raw.startsWith('"') ? unquote(raw) : raw.replace(/\t$/, "");
  return path.startsWith("b/") ? path.slice(2) : path;
}

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };

function unquote(quoted: string): string {
  const bytes: number[] = [];
  const body = quoted.slice(1, quoted.lastIndexOf('"'));
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? "";
    if (ch !== "\\") {
      const literal = String.fromCodePoint(body.codePointAt(i) ?? 0);
      bytes.push(...Buffer.from(literal, "utf8"));
      i += literal.length - 1;
      continue;
    }
    const next = body[++i] ?? "";
    if (/[0-7]/.test(next)) {
      bytes.push(Number.parseInt(body.slice(i, i + 3), 8));
      i += 2;
    } else {
      bytes.push(ESCAPES[next] ?? next.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function untrackedFile(root: string, path: string): ChangedFile | undefined {
  const absolute = join(root, path);
  if (!lstatSync(absolute).isFile()) return undefined;
  const content = readFileSync(absolute);
  if (content.subarray(0, 8000).includes(0)) return undefined;
  let lines = 0;
  for (const byte of content) if (byte === 10) lines++;
  if (content.length > 0 && content[content.length - 1] !== 10) lines++;
  return { path, status: "A", ranges: lines > 0 ? [{ start: 1, end: lines }] : [] };
}
