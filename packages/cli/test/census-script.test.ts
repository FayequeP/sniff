import { describe, expect, it } from "vitest";
import { resolveTestScript, tokenizeScript } from "../src/census/script.js";

const resolve = (test: string, scripts: Record<string, string> = {}) =>
  resolveTestScript({ ...scripts, test });
const reasonOf = (result: ReturnType<typeof resolveTestScript>) => {
  expect(result).toHaveProperty("reason");
  return (result as { reason: string }).reason;
};
const LAUNCH =
  "through a package manager or wrapper, whose native launch environment Sniff does not establish";

describe("test script classifier", () => {
  it.each([
    ["vitest", {}],
    ["vitest run", {}],
    ["vitest --run", {}],
    ["jest", {}],
    ["jest --runInBand", {}],
  ])("keeps the plain script %s plain", (script) => {
    expect(resolve(script)).toMatchObject({ projects: [] });
    expect(resolve(script)).not.toHaveProperty("config");
  });

  it("accepts a direct runner and steps strictly after it", () => {
    expect(resolve("jest --coverage --verbose")).toEqual({ runner: "jest", projects: [] });
    expect(resolve("jest --config ./scripts/jest/jest.config.js")).toEqual({
      runner: "jest",
      config: "./scripts/jest/jest.config.js",
      projects: [],
    });
    expect(resolve("vitest run --coverage && pnpm lint && pnpm test:types")).toEqual({
      runner: "vitest",
      projects: [],
    });
    expect(resolve("jest && npm run check:type:ts")).toEqual({ runner: "jest", projects: [] });
    expect(resolve("jest && tsc -p tsconfig.json && tsup")).toEqual({
      runner: "jest",
      projects: [],
    });
    expect(resolve("node_modules/.bin/vitest run --dir src")).toEqual({
      runner: "vitest",
      dir: "src",
      projects: [],
    });
    expect(resolve("jest --ci --rootDir packages")).toEqual({
      runner: "jest",
      ci: true,
      root: "packages",
      projects: [],
    });
  });

  it.each([
    ["npm run unit", { unit: "jest" }],
    ["npm test", {}],
    ["npm exec -- mocha", {}],
    ["npx jest", {}],
    ["pnpm unit", { unit: "mocha" }],
    ["pnpm run unit", { unit: "mocha" }],
    ["pnpm -r test", {}],
    ['pnpm run "/^test:/"', { "test:unit": "jest" }],
    ["yarn jest --ci", {}],
    ["nr unit", { unit: "vitest" }],
    ["run-s test:*", { "test:a": "jest" }],
    ["cross-env TZ=UTC jest", {}],
    ["npm run lint && jest", { lint: "eslint ." }],
  ])("refuses the package-manager or wrapper launch %s", (script, scripts) => {
    expect(reasonOf(resolve(script, scripts))).toContain(LAUNCH);
  });

  it.each([
    [
      "tsc -p tsconfig.spec.json && vp test --run",
      "`vp test`, which Sniff's census does not support",
    ],
    ["node --test", "`node --test`, which Sniff's census does not support"],
    ["bun test", "`bun test`, which Sniff's census does not support"],
    ["vitest run && echo done", "`echo done`"],
    ["vitest run src/", "filters the tests it runs"],
    ["vitest run --globals", "`--globals` to vitest, which Sniff cannot preserve"],
    ["jest -t name", "`-t` to jest"],
    ["jest --ci=false", "`--ci=false` to jest"],
    ["TZ=UTC jest", "environment variable TZ"],
    ["jest || true", "shell syntax"],
    ["jest; tsc", "shell syntax"],
    ["eslint . & jest", "shell syntax"],
    ["vitest run && jest", "more than once"],
    ["tsc", "does not run Vitest, Jest or Mocha"],
    ["tsc --noEmit && vitest", "runs `tsc --noEmit` before the tests"],
    [
      "eslint --format ./display.cjs . && mocha",
      "runs `eslint --format ./display.cjs .` before the tests",
    ],
    ["./scripts/vitest", "`./scripts/vitest` by path"],
    ["vitest --config a.ts --config b.ts", "more than once"],
  ])("refuses %s with a specific reason", (script, reason) => {
    expect(reasonOf(resolve(script))).toContain(reason);
  });

  it.each([
    [
      { test: "vitest", pretest: "node scripts/generate-fixtures.js" },
      "`pretest` lifecycle script",
    ],
    [{ test: "jest", posttest: "eslint ." }, "`posttest` lifecycle script"],
  ])("refuses lifecycle hooks around the test script: %j", (scripts, reason) => {
    expect(reasonOf(resolveTestScript(scripts))).toContain(reason);
  });

  it("keeps Mocha's arguments for Mocha to resolve", () => {
    expect(resolve("mocha")).toEqual({ runner: "mocha", projects: [], args: [] });
    expect(resolve('mocha "test/**/*.spec.js" --recursive --timeout 20000 && eslint .')).toEqual({
      runner: "mocha",
      projects: [],
      args: ["test/**/*.spec.js", "--recursive", "--timeout", "20000"],
    });
  });

  it("refuses an unquoted Mocha glob wherever the runner leaf comes from", () => {
    const glob = "passes an unquoted glob to mocha";
    expect(reasonOf(resolve("mocha test/*.js"))).toContain(glob);
    expect(
      reasonOf(resolveTestScript({ test: "npm run unit", unit: "mocha test/*.js" }, "auto")),
    ).toContain(glob);
    expect(
      resolveTestScript(
        { test: "npm run unit", unit: "mocha --file support/setup.js 'test/*.js'" },
        "auto",
      ),
    ).toEqual({
      runner: "mocha",
      projects: [],
      args: ["--file", "support/setup.js", "test/*.js"],
      witness: true,
    });
    for (const unit of [
      "npx mocha test/*.js",
      "cross-env CI=1 mocha test/*.js",
      "NODE_ENV=test mocha test/*.js",
    ])
      expect(reasonOf(resolveTestScript({ test: "npm run unit", unit }, "auto"))).toContain(glob);
    for (const unit of [
      "LABEL=report* mocha 'test/*.js'",
      "FOO='a*' mocha 'test/*.js'",
      "cross-env LABEL=x* mocha 'test/*.js'",
      "LABEL=x* npx mocha 'test/*.js'",
    ])
      expect(resolveTestScript({ test: "npm run unit", unit }, "auto")).toEqual({
        runner: "mocha",
        projects: [],
        args: ["test/*.js"],
        witness: true,
      });
    expect(
      reasonOf(
        resolveTestScript({ test: "npm run unit", unit: "LABEL=x* mocha test/*.js" }, "auto"),
      ),
    ).toContain(glob);
  });

  it("treats an unquoted # that starts a word as a POSIX comment", () => {
    expect(resolve("vitest run # smoke")).toEqual({ runner: "vitest", projects: [] });
    expect(resolve("jest # x && rm -rf dist")).toEqual({ runner: "jest", projects: [] });
    expect(tokenizeScript("vitest run #")).toEqual(["vitest", "run"]);
    expect(tokenizeScript("mocha '#x' \"#y\"")).toEqual(["mocha", "#x", "#y"]);
    expect(tokenizeScript("mocha a#b 'c'#d")).toEqual(["mocha", "a#b", "c#d"]);
    expect(reasonOf(resolve("vitest run\u00a0# smoke"))).toContain("word boundary");
    expect(reasonOf(resolve("vitest run # smoke\nrm -rf dist"))).toContain("another line");
    expect(tokenizeScript("vitest run # smoke\n")).toEqual(["vitest", "run"]);
    expect(resolve("mocha test/a#b.js")).toEqual({
      runner: "mocha",
      projects: [],
      args: ["test/a#b.js"],
    });
  });

  it("tracks quote state per command, not per text", () => {
    expect(resolve("mocha 'test/*.js' && eslint test/*.js")).toEqual({
      runner: "mocha",
      projects: [],
      args: ["test/*.js"],
    });
    expect(
      resolveTestScript(
        {
          test: "npm run unit && npm run lint",
          unit: "mocha 'test/*.js'",
          lint: "eslint test/*.js",
        },
        "auto",
      ),
    ).toMatchObject({ runner: "mocha", args: ["test/*.js"], witness: true });
  });
});
