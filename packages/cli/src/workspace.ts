import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { git } from "./diff.js";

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

  const scratch = mkdtempSync(join(tmpdir(), "sniff-head-"));
  const tree = join(scratch, "tree");
  try {
    git(root, ["worktree", "add", "--detach", "--quiet", tree, head]);
    const parts = local ? local.split(sep) : [];
    for (let depth = 0; depth <= parts.length; depth++) {
      const dir = join(...parts.slice(0, depth), "node_modules");
      const live = join(root, dir);
      const linked = join(tree, dir);
      if (!existsSync(live) || existsSync(linked)) continue;
      mkdirSync(dirname(linked), { recursive: true });
      symlinkSync(live, linked, "dir");
    }
    return run({ root: tree, cwd: join(tree, local) });
  } finally {
    try {
      git(root, ["worktree", "remove", "--force", tree]);
    } catch {
      rmSync(tree, { recursive: true, force: true });
      git(root, ["worktree", "prune"]);
    }
    rmSync(scratch, { recursive: true, force: true });
  }
}
