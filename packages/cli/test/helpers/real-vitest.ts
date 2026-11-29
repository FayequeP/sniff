import {
  constants,
  cpSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Repo } from "./repo.js";

const require = createRequire(import.meta.url);
const vitest = process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json"));

export function installRealVitest(repo: Repo): void {
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({ private: true, type: "module", devDependencies: { vitest: "*" } }),
  );
  repo.write("vitest.config.mjs", "export default { test: { globals: true } };\n");
  const modules = join(repo.dir, "node_modules");
  mkdirSync(modules, { recursive: true });
  const source = realpathSync(vitest);
  cpSync(source, join(modules, "vitest"), { recursive: true, mode: constants.COPYFILE_FICLONE });
  for (const name of readdirSync(dirname(source))) {
    if (name === "vitest" || name === ".bin") continue;
    const dependency = join(dirname(source), name);
    if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory()) {
      symlinkSync(realpathSync(dependency), join(modules, name), "dir");
    }
  }
}
