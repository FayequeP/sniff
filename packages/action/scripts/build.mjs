import { cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dist = `${root}dist`;
const cli = `${root}packages/cli`;

rmSync(dist, { recursive: true, force: true });
mkdirSync(`${dist}/py`, { recursive: true });
const common = {
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
};
await build({
  ...common,
  entryPoints: [`${root}packages/action/src/main.ts`],
  outfile: `${dist}/index.js`,
  external: ["./action.js"],
});
await build({
  ...common,
  entryPoints: [`${root}packages/action/src/action.ts`],
  outfile: `${dist}/action.js`,
});
await build({
  ...common,
  entryPoints: {
    "cli/dist/main": `${cli}/src/main.ts`,
    "cli/dist/budget": `${cli}/src/budget.ts`,
    "cli/dist/diff": `${cli}/src/diff.ts`,
    "cli/dist/weakening/js": `${cli}/src/weakening/js.ts`,
    "dist/weakening/js": `${cli}/src/weakening/js.ts`,
    "dist/census/js-attribution": `${cli}/src/census/js-attribution.ts`,
  },
  outdir: dist,
  splitting: true,
  chunkNames: "cli/dist/chunk-[hash]",
});
cpSync(`${cli}/census`, `${dist}/census`, { recursive: true });
await build({
  ...common,
  entryPoints: [`${cli}/census/vitest-driver.mjs`],
  outfile: `${dist}/census/vitest-driver.mjs`,
});
for (const file of ["sniff_pyscan.py", "sniff_mutmut.py", "sniff_census.py"]) {
  cpSync(`${cli}/py/${file}`, `${dist}/py/${file}`);
}
