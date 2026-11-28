import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { BudgetExceeded, type RunBudget } from "./budget.js";
import { GitError, git } from "./diff.js";

export interface Workspace {
  root: string;
  cwd: string;
}

export function withWorkspace<T>(
  root: string,
  cwd: string,
  head: string | undefined,
  run: (workspace: Workspace) => T,
  budget?: RunBudget,
): T {
  budget?.check();
  const local = relative(root, realpathSync(cwd));
  if (!head) return run({ root, cwd: join(root, local) });

  let scratch: string;
  try {
    scratch = mkdtempSync(join(tmpdir(), "sniff-head-"));
  } catch (error) {
    throw new GitError(`Cannot create a snapshot of ${head}: ${(error as Error).message}`);
  }
  const tree = join(scratch, "tree");
  try {
    git(root, ["worktree", "add", "--detach", "--quiet", tree, head], budget);
    for (const dir of liveNodeModules(root, budget)) mirror(root, tree, dir);
  } catch (error) {
    try {
      try {
        git(root, ["worktree", "remove", "--force", "--force", tree]);
      } catch {
        rmSync(scratch, { recursive: true, force: true });
        git(root, ["worktree", "prune"]);
      }
      rmSync(scratch, { recursive: true, force: true });
    } catch (cleanup) {
      if (error instanceof BudgetExceeded) {
        throw new BudgetExceeded(`${error.message} Cleanup failed: ${(cleanup as Error).message}`);
      }
      throw new GitError(`Cannot clean up the snapshot at ${tree}: ${(cleanup as Error).message}`);
    }
    if (error instanceof BudgetExceeded) throw error;
    throw new GitError(`Cannot create a snapshot of ${head}: ${(error as Error).message}`);
  }
  const remove = () => {
    try {
      git(root, ["worktree", "remove", "--force", tree]);
      rmSync(scratch, { recursive: true, force: true });
    } catch (error) {
      throw new GitError(`Cannot remove the snapshot at ${tree}: ${(error as Error).message}`);
    }
  };
  let result: T;
  try {
    result = run({ root: tree, cwd: join(tree, local) });
  } catch (error) {
    try {
      remove();
    } catch (cleanup) {
      if (error instanceof BudgetExceeded) {
        throw new BudgetExceeded(`${error.message} Cleanup failed: ${(cleanup as Error).message}`);
      }
      throw cleanup;
    }
    throw error;
  }
  remove();
  return result;
}

function liveNodeModules(root: string, budget?: RunBudget): string[] {
  return git(root, ["ls-files", "--others", "--directory", "-z"], budget)
    .split("\0")
    .map((path) => path.replace(/\/$/, ""))
    .filter((path) => {
      const parts = path.split("/");
      return parts.at(-1) === "node_modules" && parts.indexOf("node_modules") === parts.length - 1;
    });
}

function mirror(root: string, tree: string, dir: string): void {
  let current = tree;
  for (const part of dir.split("/")) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) mkdirSync(current);
    else if (!stat.isDirectory()) {
      throw new Error(`${relative(tree, current)} is not a directory in the snapshot`);
    }
  }
  for (const name of readdirSync(join(root, dir))) {
    const entry = join(dir, name);
    const live = join(root, entry);
    if ((name.startsWith("@") || name === ".bin") && !lstatSync(live).isSymbolicLink()) {
      mirror(root, tree, entry);
      continue;
    }
    if (lstatSync(join(tree, entry), { throwIfNoEntry: false })) continue;
    const target = workspaceTarget(root, live);
    symlinkSync(target === undefined ? live : join(tree, target), join(tree, entry));
  }
}

function workspaceTarget(root: string, live: string): string | undefined {
  if (!lstatSync(live).isSymbolicLink()) return undefined;
  let resolved: string;
  try {
    resolved = relative(root, realpathSync(live));
  } catch {
    return undefined;
  }
  const inRepo = resolved !== "" && !resolved.startsWith("..") && !isAbsolute(resolved);
  return inRepo && !resolved.split(sep).includes("node_modules") ? resolved : undefined;
}
