import { describe, expect, it } from "vitest";
import { resolveTestScript } from "../src/census/script.js";

const readEmptyTsconfig = (file: string) => (file === "tsconfig.json" ? "{}" : undefined);
const resolve = (test: string, scripts: Record<string, string> = {}) =>
  resolveTestScript({ ...scripts, test }, readEmptyTsconfig);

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

  it("classifies the pilot scripts that were refused on 1.0", () => {
    expect(
      resolve("pnpm lint && pnpm typecheck && vitest --run --coverage", {
        lint: "oxlint . && oxfmt --check .",
        typecheck: "tsc --noEmit",
      }),
    ).toEqual({ runner: "vitest", projects: [] });
    expect(
      resolve("pnpm lint && vitest run --coverage && pnpm test:types", {
        lint: "oxlint . && oxfmt --check src test",
        "test:types": "tsc --noEmit",
      }),
    ).toEqual({ runner: "vitest", projects: [] });
    expect(
      resolve("npm run lint && npm run test:vi", {
        lint: "npm run lint:es && npm run lint:ts && npm run lint:biome",
        "lint:es": "eslint .",
        "lint:ts": "tsc --noEmit",
        "lint:biome": "biome check .",
        "test:vi": "vitest run",
      }),
    ).toEqual({ runner: "vitest", projects: [] });
    expect(
      resolve('pnpm run "/^test:.*/"', {
        "test:format": "prettier . --list-different",
        "test:types": "tsc --noEmit",
        "test:lint": "eslint .",
        "test:spec": "vitest run",
      }),
    ).toEqual({ runner: "vitest", projects: [] });
    expect(resolve("jest --coverage")).toEqual({ runner: "jest", projects: [] });
    expect(resolve("jest --coverage --verbose")).toEqual({ runner: "jest", projects: [] });
    expect(resolve("jest --config ./scripts/jest/jest.config.js")).toEqual({
      runner: "jest",
      config: "./scripts/jest/jest.config.js",
      projects: [],
    });
    expect(
      resolve("jest && npm run check:type:ts", {
        "check:type:ts": "tsd && tsc -p tsconfig.ts.json",
      }),
    ).toEqual({ runner: "jest", projects: [] });
    expect(
      resolve("nr test:unit --project=server", { "test:unit": "vitest --project unit" }),
    ).toEqual({
      runner: "vitest",
      projects: ["unit", "server"],
    });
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
    ["vitest run && jest", "more than once"],
    ["tsc", "does not run Vitest, Jest or Mocha"],
    ["npm test", "recursively"],
    ["npm run missing", "missing"],
    ["vitest --config a.ts --config b.ts", "more than once"],
  ])("refuses %s with a specific reason", (script, reason) => {
    const result = resolve(script);
    expect(result).toHaveProperty("reason");
    expect((result as { reason: string }).reason).toContain(reason);
  });

  it("refuses unknown steps reached through run-s globs", () => {
    const result = resolve("run-s lint build test:*", {
      lint: "eslint",
      build: "run-s build:*",
      "build:dist": "rollup -c",
      "build:prepare": "./resources/prepare-dist.sh",
      "test:unit": "jest",
    });
    expect(result).toEqual({
      reason:
        "The test script runs `./resources/prepare-dist.sh`, which Sniff cannot classify as a test run or a non-test step.",
    });
  });

  it("passes config-selecting flags through script arguments", () => {
    expect(
      resolve("pnpm test:unit --config vitest.unit.ts", { "test:unit": "vitest run --dir src" }),
    ).toEqual({
      runner: "vitest",
      config: "vitest.unit.ts",
      dir: "src",
      projects: [],
    });
    expect(resolve("npm run unit -- --rootDir packages", { unit: "jest --ci" })).toEqual({
      runner: "jest",
      ci: true,
      root: "packages",
      projects: [],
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
    [{ test: "prettier --write . && vitest" }, "runs `prettier --write .` before the tests"],
    [{ test: "run-p build test:unit", build: "tsup", "test:unit": "vitest" }, "in parallel"],
    [{ test: "./scripts/vitest" }, "`./scripts/vitest` by path"],
    [{ test: "npm run unit --config=alt.cjs", unit: "jest" }, "to npm without `--`"],
    [{ test: "npm exec jest --config alt.cjs" }, "without `--`"],
    [{ test: "pnpm run unit -- --config=alt.cjs", unit: "jest" }, "`--` to pnpm"],
    [{ test: "jest --ci=false" }, "`--ci=false` to jest"],
  ])("refuses steps that can change what the project's run observes: %j", (scripts, reason) => {
    const result = resolveTestScript(scripts);
    expect(result).toHaveProperty("reason");
    expect((result as { reason: string }).reason).toContain(reason);
  });

  it("forwards npm arguments only after the separator and keeps steps after the runner", () => {
    expect(resolveTestScript({ test: "npm run unit -- --config=alt.cjs", unit: "jest" })).toEqual({
      runner: "jest",
      config: "alt.cjs",
      projects: [],
    });
    expect(resolveTestScript({ test: "jest && tsc -p tsconfig.json && tsup" })).toEqual({
      runner: "jest",
      projects: [],
    });
    expect(
      resolveTestScript(
        { test: "tsc --noEmit && node_modules/.bin/vitest run" },
        readEmptyTsconfig,
      ),
    ).toEqual({
      runner: "vitest",
      projects: [],
    });
    expect(resolveTestScript({ test: "jest --ci" })).toEqual({
      runner: "jest",
      ci: true,
      projects: [],
    });
  });

  it.each([
    [
      "eslint settings.js --format json --output-file report.json && mocha",
      "`eslint settings.js --format json --output-file report.json` before the tests",
    ],
    ["eslint . -o report.json && mocha", "`eslint . -o report.json` before the tests"],
    ["eslint --cache . && vitest", "`eslint --cache .` before the tests"],
    ["tsc --noEmit --incremental && vitest", "`tsc --noEmit --incremental` before the tests"],
    ["tsc --noEmit src/index.ts && vitest", "before the tests"],
    ["biome format --write . && vitest", "before the tests"],
    ["tsd && vitest", "`tsd` before the tests"],
  ])(
    "refuses the pre-runner step in %s unless it is a known read-only invocation",
    (test, reason) => {
      const result = resolveTestScript({ test }, readEmptyTsconfig);
      expect(result).toHaveProperty("reason");
      expect((result as { reason: string }).reason).toContain(reason);
    },
  );

  it("accepts tsc --noEmit only when its configuration writes no build information", () => {
    const scripts = { test: "tsc --noEmit -p tsconfig.test.json && vitest run" };
    const files: Record<string, string> = {
      "tsconfig.test.json":
        '{\n  // test types\n  "extends": "./tsconfig.base",\n  "compilerOptions": { "strict": true, },\n}\n',
      "tsconfig.base.json": '{ "compilerOptions": { "target": "es2022" } }',
    };
    const read = (file: string) => files[file];
    expect(resolveTestScript(scripts, read)).toEqual({ runner: "vitest", projects: [] });
    files["tsconfig.base.json"] = '{ "compilerOptions": { "composite": true } }';
    expect(resolveTestScript(scripts, read)).toMatchObject({
      reason: expect.stringContaining(
        "cannot show from tsconfig.test.json that it writes no build information",
      ),
    });
    files["tsconfig.base.json"] = '{ "compilerOptions": { "incremental": false } }';
    expect(resolveTestScript(scripts, read)).toEqual({ runner: "vitest", projects: [] });
    expect(resolveTestScript({ test: "tsc --noEmit && vitest" })).toHaveProperty("reason");
    expect(resolveTestScript({ test: "tsc --noEmit && vitest" }, () => undefined)).toHaveProperty(
      "reason",
    );
  });

  it("resolves npm script names literally and refuses an ambiguous pnpm pattern", () => {
    const scripts = { "/^unit/": "jest --config alt.cjs", unitDefault: "jest" };
    expect(resolveTestScript({ ...scripts, test: 'npm run "/^unit/"' })).toEqual({
      runner: "jest",
      config: "alt.cjs",
      projects: [],
    });
    expect(resolveTestScript({ ...scripts, test: 'pnpm run "/^unit/"' })).toMatchObject({
      reason: expect.stringContaining("could read as a script name or a pattern"),
    });
    expect(resolveTestScript({ unitDefault: "jest", test: 'pnpm run "/^unit/"' })).toEqual({
      runner: "jest",
      projects: [],
    });
  });
});
