import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { GitError, git } from "./diff.js";

export interface Workspace {
  root: string;
  cwd: string;
}

export function withCensusWorkspace<T>(
  root: string,
  cwd: string,
  head: string,
  workingTree: boolean,
  run: (workspace: Workspace) => T,
): T {
  return withWorkspace(root, cwd, head, (workspace) => {
    const modules = liveNodeModules(root);
    rejectInjectedDependencies(root, workspace.root, modules);
    for (const dir of modules) {
      for (const name of [".vite", ".vite-temp", ".vitest-cache", ".cache"]) {
        const cache = join(workspace.root, dir, name);
        if (lstatSync(cache, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(cache);
      }
    }
    if (workingTree) overlayWorkingTree(root, workspace.root, head);
    return run(workspace);
  });
}

function rejectInjectedDependencies(root: string, tree: string, modules: string[]): void {
  const fail = () => {
    throw new Error("Cannot isolate pnpm injected workspace dependencies for the test census");
  };
  for (const dir of modules) {
    const metadata = join(root, dir, ".modules.yaml");
    if (!lstatSync(metadata, { throwIfNoEntry: false })) continue;
    const contents = readFileSync(metadata, "utf8");
    let injected: unknown;
    try {
      injected = (JSON.parse(contents) as { injectedDeps?: unknown }).injectedDeps;
    } catch {
      const field = /^injectedDeps:[^\r\n]*/m.exec(contents)?.[0];
      if (field && !/^injectedDeps:[ \t]*\{\s*\}[ \t]*(?:#.*)?$/.test(field)) fail();
      continue;
    }
    if (!injected || typeof injected !== "object" || Array.isArray(injected)) continue;
    for (const source of Object.keys(injected)) {
      const path = relative(root, resolve(root, dir, "..", source));
      if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)) fail();
    }
  }

  const manifests = new Set(
    [root, tree].flatMap((at) =>
      git(at, [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        "package.json",
        ":(glob)**/package.json",
      ])
        .split("\0")
        .filter((path) => path && !path.split("/").includes("node_modules")),
    ),
  );
  const workspaceDirs = new Set<string>();
  for (const manifest of manifests) {
    const path = join(root, dirname(manifest));
    try {
      workspaceDirs.add(realpathSync(path));
    } catch {}
  }
  for (const manifest of manifests) {
    for (const at of [root, tree]) {
      let pkg: Record<string, unknown>;
      try {
        pkg = JSON.parse(readFileSync(join(at, manifest), "utf8")) as Record<string, unknown>;
      } catch {
        continue;
      }
      for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
        const deps = pkg?.[field];
        if (!deps || typeof deps !== "object" || Array.isArray(deps)) continue;
        for (const [name, spec] of Object.entries(deps)) {
          if (typeof spec !== "string" || !spec.startsWith("workspace:")) continue;
          if (
            !/^(?:@[^/\\]+\/)?[^/\\]+$/.test(name) ||
            name.split("/").some((part) => part === "." || part === "..")
          )
            continue;
          let parent = join(root, dirname(manifest));
          while (true) {
            const installed = join(parent, "node_modules", name);
            if (lstatSync(installed, { throwIfNoEntry: false })) {
              try {
                if (!workspaceDirs.has(realpathSync(installed))) fail();
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
              }
              break;
            }
            if (parent === root) break;
            const next = dirname(parent);
            const local = relative(root, next);
            if (
              next === parent ||
              local === ".." ||
              local.startsWith(`..${sep}`) ||
              isAbsolute(local)
            )
              break;
            parent = next;
          }
        }
      }
    }
  }
}

function overlayWorkingTree(root: string, tree: string, head: string): void {
  const patch = spawnSync(
    "git",
    ["-C", root, "diff", "--binary", "--no-ext-diff", "--no-textconv", head, "--"],
    {
      maxBuffer: 1 << 28,
    },
  );
  if (patch.status !== 0) {
    throw new GitError(
      `Cannot snapshot working-tree changes: ${String(patch.stderr || patch.error)}`,
    );
  }
  if (patch.stdout.length > 0) {
    const applied = spawnSync(
      "git",
      ["-C", tree, "apply", "--binary", "--whitespace=nowarn", "-"],
      {
        input: patch.stdout,
        maxBuffer: 1 << 28,
      },
    );
    if (applied.status !== 0) {
      throw new GitError(
        `Cannot snapshot working-tree changes: ${String(applied.stderr || applied.error)}`,
      );
    }
  }
  try {
    const paths = git(root, ["ls-files", "--others", "--exclude-standard", "-z"])
      .split("\0")
      .filter((path) => path && !path.split("/").includes("node_modules"));
    for (const path of paths) {
      const parts = path.split("/");
      let parent = tree;
      for (const part of parts.slice(0, -1)) {
        if (!part || part === "." || part === "..") throw new Error(`Unsafe path: ${path}`);
        parent = join(parent, part);
        const stat = lstatSync(parent, { throwIfNoEntry: false });
        if (!stat) mkdirSync(parent);
        else if (!stat.isDirectory()) throw new Error(`Unsafe parent in path: ${path}`);
      }
      const source = join(root, path);
      const target = join(tree, path);
      if (lstatSync(target, { throwIfNoEntry: false }))
        throw new Error(`Path already exists: ${path}`);
      const stat = lstatSync(source);
      if (stat.isSymbolicLink()) symlinkSync(readlinkSync(source), target);
      else if (stat.isFile()) {
        copyFileSync(source, target);
        chmodSync(target, stat.mode);
      } else throw new Error(`Unsupported working-tree entry: ${path}`);
    }
  } catch (error) {
    throw new GitError(`Cannot snapshot working-tree changes: ${(error as Error).message}`);
  }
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
  try {
    scratch = mkdtempSync(join(tmpdir(), "sniff-head-"));
  } catch (error) {
    throw new GitError(`Cannot create a snapshot of ${head}: ${(error as Error).message}`);
  }
  const tree = join(scratch, "tree");
  try {
    git(root, ["worktree", "add", "--detach", "--quiet", tree, head]);
    for (const dir of liveNodeModules(root)) mirror(root, tree, dir);
  } catch (error) {
    try {
      git(root, ["worktree", "remove", "--force", tree]);
    } catch {
      git(root, ["worktree", "prune"]);
    }
    rmSync(scratch, { recursive: true, force: true });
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
