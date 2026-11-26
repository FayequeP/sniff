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
): T {
  const local = relative(root, realpathSync(cwd));
  if (!head) return run({ root, cwd: join(root, local) });

  let scratch: string;
  let tree: string;
  try {
    scratch = mkdtempSync(join(tmpdir(), "sniff-head-"));
    tree = join(scratch, "tree");
    git(root, ["worktree", "add", "--detach", "--quiet", tree, head]);
    for (const dir of liveNodeModules(root)) mirror(root, tree, dir);
  } catch (error) {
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
    remove();
    throw error;
  }
  remove();
  return result;
}

function liveNodeModules(root: string): string[] {
  return git(root, ["ls-files", "--others", "--directory", "-z"])
    .split("\0")
    .map((path) => path.replace(/\/$/, ""))
    .filter((path) => {
      const parts = path.split("/");
      return parts.at(-1) === "node_modules" && parts.indexOf("node_modules") === parts.length - 1;
    });
}

function mirror(root: string, tree: string, dir: string): void {
  mkdirSync(join(tree, dir), { recursive: true });
  for (const name of readdirSync(join(root, dir))) {
    const entry = join(dir, name);
    const live = join(root, entry);
    if ((name.startsWith("@") || name === ".bin") && !lstatSync(live).isSymbolicLink()) {
      mirror(root, tree, entry);
      continue;
    }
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
