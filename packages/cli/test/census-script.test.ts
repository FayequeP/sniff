import { describe, expect, it } from "vitest";
import { resolveTestScript } from "../src/census/script.js";

const resolve = (test: string, scripts: Record<string, string> = {}) =>
  resolveTestScript({ ...scripts, test });
const reasonOf = (result: ReturnType<typeof resolveTestScript>) => {
  expect(result).toHaveProperty("reason");
  return (result as { reason: string }).reason;
};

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

  it("accepts direct runners, runner-only aliases and steps strictly after the runner", () => {
    expect(resolve("jest --coverage --verbose")).toEqual({
      runner: "jest",
      projects: [],
      event: "test",
    });
    expect(resolve("jest --config ./scripts/jest/jest.config.js")).toEqual({
      runner: "jest",
      config: "./scripts/jest/jest.config.js",
      projects: [],
      event: "test",
    });
    expect(
      resolve("vitest run --coverage && pnpm lint && pnpm test:types", {
        lint: "oxlint . && oxfmt --check src test",
        "test:types": "tsc --noEmit",
      }),
    ).toEqual({ runner: "vitest", projects: [], event: "test" });
    expect(
      resolve("npm run test:vi && npm run lint", { lint: "eslint .", "test:vi": "vitest run" }),
    ).toEqual({ runner: "vitest", projects: [], event: "test:vi" });
    expect(
      resolve("jest && npm run check:type:ts", {
        "check:type:ts": "tsd && tsc -p tsconfig.ts.json",
      }),
    ).toEqual({ runner: "jest", projects: [], event: "test" });
    expect(
      resolve("nr test:unit --project=server", { "test:unit": "vitest --project unit" }),
    ).toEqual({ runner: "vitest", projects: ["unit", "server"], event: "test:unit" });
  });

  it.each([
    [
      "tsc -p tsconfig.spec.json && vp test --run",
      "`vp test`, which Sniff's census does not support",
    ],
    ["node --test", "`node --test`, which Sniff's census does not support"],
    ["vitest run && echo done", "`echo done`"],
    ["vitest run src/", "filters the tests it runs"],
    ["vitest run --globals", "`--globals` to vitest, which Sniff cannot preserve"],
    ["jest -t name", "`-t` to jest"],
    ["TZ=UTC jest", "environment variable TZ"],
    ["jest || true", "shell syntax"],
    ["jest; tsc", "shell syntax"],
    ["eslint . & jest", "shell syntax"],
    ["vitest run && jest", "more than once"],
    ["tsc", "does not run Vitest, Jest or Mocha"],
    ["npm test", "recursively"],
    ["npm run missing", "missing"],
    ["pnpm -r test", "cannot classify"],
    ["pnpm --filter pkg test", "cannot classify"],
    ["vitest --config a.ts --config b.ts", "more than once"],
  ])("refuses %s with a specific reason", (script, reason) => {
    expect(reasonOf(resolve(script))).toContain(reason);
  });

  it("refuses pre-runner steps, including checks that were read-only before", () => {
    expect(
      reasonOf(
        resolve("pnpm lint && pnpm typecheck && vitest --run --coverage", {
          lint: "oxlint .",
          typecheck: "tsc --noEmit",
        }),
      ),
    ).toContain("runs `oxlint .` before the tests, which Sniff does not run");
    expect(reasonOf(resolve("eslint --format ./display.cjs . && mocha"))).toContain(
      "runs `eslint --format ./display.cjs .` before the tests",
    );
  });

  it("refuses run-s even where Sniff would order its matches differently from npm-run-all", () => {
    expect(reasonOf(resolve("run-s test:*", { "test:z": "eslint .", "test:a": "jest" }))).toContain(
      "runs scripts through `run-s`, whose order or concurrency Sniff cannot certify",
    );
    expect(
      reasonOf(resolve("run-p build test:unit", { build: "tsup", "test:unit": "vitest" })),
    ).toContain("`run-p`, whose order or concurrency");
    expect(
      reasonOf(resolve("npm-run-all -s lint test:unit", { lint: "eslint", "test:unit": "jest" })),
    ).toContain("`npm-run-all`, whose order or concurrency");
  });

  it("refuses pnpm script patterns, which pnpm can run concurrently with the runner", () => {
    const scripts = { "test:lint": "eslint .", "test:unit": "jest" };
    for (const test of ['pnpm run "/^test:/"', 'pnpm "/^test:/"', 'nr "/^test:/"']) {
      expect(reasonOf(resolve(test, scripts))).toContain(
        "selects scripts with the pattern `/^test:/`, which pnpm can run concurrently",
      );
    }
    expect(reasonOf(resolve('pnpm run "/^unit/"', { unitDefault: "jest" }))).toContain(
      "pattern `/^unit/`",
    );
  });

  it("passes config-selecting flags through script arguments", () => {
    expect(
      resolve("pnpm test:unit --config vitest.unit.ts", { "test:unit": "vitest run --dir src" }),
    ).toEqual({
      runner: "vitest",
      config: "vitest.unit.ts",
      dir: "src",
      projects: [],
      event: "test:unit",
    });
    expect(resolve("npm run unit -- --rootDir packages", { unit: "jest --ci" })).toEqual({
      runner: "jest",
      ci: true,
      root: "packages",
      projects: [],
      event: "unit",
    });
  });

  it.each([
    [
      { test: "npm run unit", preunit: "node prepare.cjs", unit: "mocha" },
      "`preunit` lifecycle script",
    ],
    [
      { test: "vitest", pretest: "node scripts/generate-fixtures.js" },
      "`pretest` lifecycle script",
    ],
    [{ test: "jest", posttest: "eslint ." }, "`posttest` lifecycle script"],
    [{ test: "tsc -p tsconfig.json && mocha" }, "runs `tsc -p tsconfig.json` before the tests"],
    [{ test: "tsup && vitest" }, "runs `tsup` before the tests"],
    [{ test: "tsc --noEmit && vitest" }, "runs `tsc --noEmit` before the tests"],
    [{ test: "prettier --check . && jest" }, "runs `prettier --check .` before the tests"],
    [{ test: "./scripts/vitest" }, "`./scripts/vitest` by path"],
    [{ test: "npm run unit --config=alt.cjs", unit: "jest" }, "to npm without `--`"],
    [{ test: "npm exec jest --config alt.cjs" }, "without `--`"],
    [{ test: "pnpm run unit -- --config=alt.cjs", unit: "jest" }, "`--` to pnpm"],
    [{ test: "jest --ci=false" }, "`--ci=false` to jest"],
  ])("refuses steps that can change what the project's run observes: %j", (scripts, reason) => {
    expect(reasonOf(resolveTestScript(scripts))).toContain(reason);
  });

  it("forwards npm arguments only after the separator and keeps steps after the runner", () => {
    expect(resolveTestScript({ test: "npm run unit -- --config=alt.cjs", unit: "jest" })).toEqual({
      runner: "jest",
      config: "alt.cjs",
      projects: [],
      event: "unit",
    });
    expect(resolveTestScript({ test: "jest && tsc -p tsconfig.json && tsup" })).toEqual({
      runner: "jest",
      projects: [],
      event: "test",
    });
    expect(resolveTestScript({ test: "node_modules/.bin/vitest run" })).toEqual({
      runner: "vitest",
      projects: [],
      event: "test",
    });
    expect(resolveTestScript({ test: "jest --ci" })).toEqual({
      runner: "jest",
      ci: true,
      projects: [],
      event: "test",
    });
  });

  it("resolves npm script names literally", () => {
    const scripts = { "/^unit/": "jest --config alt.cjs", unitDefault: "jest" };
    expect(resolveTestScript({ ...scripts, test: 'npm run "/^unit/"' })).toEqual({
      runner: "jest",
      config: "alt.cjs",
      projects: [],
      event: "/^unit/",
    });
  });
});
