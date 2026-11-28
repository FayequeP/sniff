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
    main: `${cli}/src/main.ts`,
    budget: `${cli}/src/budget.ts`,
    diff: `${cli}/src/diff.ts`,
    "weakening/js": `${cli}/src/weakening/js.ts`,
  },
  outdir: `${dist}/cli/dist`,
  splitting: true,
  chunkNames: "chunk-[hash]",
});
for (const file of ["sniff_pyscan.py", "sniff_mutmut.py"]) {
  cpSync(`${cli}/py/${file}`, `${dist}/py/${file}`);
}
