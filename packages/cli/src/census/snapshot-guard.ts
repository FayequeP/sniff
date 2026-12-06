import { createHash } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { RunBudget } from "../budget.js";
import { git } from "../diff.js";
import { liveNodeModules } from "../workspace.js";

const DEPTH = 4;
const LIMIT = 100_000;

export function fingerprintCheckout(
  root: string,
  budget?: RunBudget,
  record?: Map<string, string>,
): string | null {
  const hash = createHash("sha256");
  const status = git(root, ["status", "--porcelain=v2", "-z", "--untracked-files=all"], budget);
  hash.update(status);
  record?.set("git status", status.split("\0").filter(Boolean).join("\n"));
  let entries = 0;
  const walk = (dir: string, depth: number): boolean => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return true;
    }
    for (const name of names) {
      if (++entries > LIMIT) return false;
      if (entries % 1_000 === 0) budget?.check();
      const path = join(dir, name);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) continue;
      const entry = `${stat.mode}\0${stat.size}\0${stat.mtimeMs}\0${stat.ino}`;
      hash.update(`${path}\0${entry}\0`);
      record?.set(path, entry.replaceAll("\0", " "));
      if (stat.isDirectory() && depth < DEPTH && !walk(path, depth + 1)) return false;
    }
    return true;
  };
  for (const dir of liveNodeModules(root, budget)) {
    hash.update(`${dir}\0`);
    if (!walk(join(root, dir), 1)) return null;
  }
  return hash.digest("hex");
}
