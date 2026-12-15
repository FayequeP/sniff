import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { thirdPartyNotices } from "./notices.mjs";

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
  metafile: true,
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
};
const wrapper = await build({
  ...common,
  entryPoints: [`${root}packages/action/src/main.ts`],
  outfile: `${dist}/index.js`,
  external: ["./action.js", "./comment.js", "./deletions.js", "./gate.js"],
});
cpSync(`${cli}/census`, `${dist}/census`, { recursive: true });
cpSync(`${cli}/grammars`, `${dist}/grammars`, { recursive: true });
writeFileSync(
  `${dist}/grammars/web-tree-sitter.wasm`,
  readFileSync(
    createRequire(`${cli}/package.json`).resolve("web-tree-sitter/web-tree-sitter.wasm"),
  ),
);
const shared = await build({
  ...common,
  entryPoints: {
    action: `${root}packages/action/src/action.ts`,
    comment: `${root}packages/action/src/comment.ts`,
    deletions: `${root}packages/action/src/deletions.ts`,
    gate: `${root}packages/action/src/gate.ts`,
    "cli/dist/main": `${cli}/src/main.ts`,
    "cli/dist/budget": `${cli}/src/budget.ts`,
    "cli/dist/diff": `${cli}/src/diff.ts`,
    "cli/dist/weakening/js": `${cli}/src/weakening/js.ts`,
    "dist/weakening/js": `${cli}/src/weakening/js.ts`,
    "dist/census/js-attribution": `${cli}/src/census/js-attribution.ts`,
    "dist/languages/worker": `${cli}/src/languages/worker.ts`,
    "census/vitest-driver": `${cli}/census/vitest-driver.mjs`,
  },
  outdir: dist,
  splitting: true,
  chunkNames: "cli/dist/chunk-[hash]",
});
writeFileSync(
  `${dist}/THIRD_PARTY_NOTICES`,
  thirdPartyNotices([wrapper.metafile, shared.metafile]),
);
writeFileSync(`${dist}/census/vitest-driver.mjs`, 'import "./vitest-driver.js";\n');
for (const file of [
  "sniff_pyscan.py",
  "sniff_mutmut.py",
  "sniff_census.py",
  "sniff_census_child.py",
]) {
  cpSync(`${cli}/py/${file}`, `${dist}/py/${file}`);
}
