import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";

const dist = fileURLToPath(new URL("../../../dist", import.meta.url));

it("shares the parser, traversal and Zod modules across the distribution", () => {
  const files = readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".js") || path.endsWith(".mjs"))
    .map((path) => readFileSync(join(dist, path), "utf8"));
  for (const module of [
    "node_modules/@babel/parser/lib/index.js",
    "node_modules/@babel/traverse/lib/index.js",
    "node_modules/zod/v4/classic/external.js",
  ]) {
    expect(files.filter((contents) => contents.includes(module))).toHaveLength(1);
  }
});

it("keeps Babel traversal outside the Action wrapper's dependency graph", async () => {
  const result = await build({
    entryPoints: [join(dist, "action.js")],
    bundle: true,
    platform: "node",
    format: "esm",
    metafile: true,
    write: false,
    logLevel: "silent",
  });
  for (const input of Object.keys(result.metafile.inputs)) {
    expect(readFileSync(resolve(input), "utf8")).not.toContain("@babel/traverse");
  }
});
