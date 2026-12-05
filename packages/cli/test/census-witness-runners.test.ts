import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Equivalence } from "../src/census/script.js";
import { runCheck } from "../src/check.js";
import { installRealVitest } from "./helpers/real-vitest.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const require = createRequire(import.meta.url);
let jestPackage: string | undefined;
try {
  jestPackage = process.env.SNIFF_TEST_JEST ?? path.dirname(require.resolve("jest/package.json"));
} catch {}

const repos: Repo[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function scenario(
  runner: "vitest" | "jest",
  scripts: Record<string, string>,
  before: string,
  after: string,
  files: Record<string, string> = {},
) {
  const repo = createRepo();
  repos.push(repo);
  const testFile = runner === "vitest" ? "a.test.js" : "a.test.cjs";
  if (runner === "vitest") {
    installRealVitest(repo);
    repo.write(
      "package.json",
      JSON.stringify({ private: true, type: "module", devDependencies: { vitest: "*" }, scripts }),
    );
  } else {
    repo.write(".gitignore", "node_modules/\n");
    repo.write(
      "package.json",
      JSON.stringify({
        private: true,
        type: "commonjs",
        devDependencies: { jest: "*" },
        jest: { testMatch: ["**/*.test.cjs"] },
        scripts,
      }),
    );
    mkdirSync(path.join(repo.dir, "node_modules"), { recursive: true });
    symlinkSync(jestPackage as string, path.join(repo.dir, "node_modules", "jest"), "dir");
  }
  mkdirSync(path.join(repo.dir, "node_modules", ".bin"), { recursive: true });
  symlinkSync(
    runner === "vitest" ? "../vitest/vitest.mjs" : "../jest/bin/jest.js",
    path.join(repo.dir, "node_modules", ".bin", runner),
  );
  for (const [name, text] of Object.entries(files)) repo.write(name, text);
  repo.write(testFile, before);
  const base = repo.commit("base");
  repo.write(testFile, after);
  const head = repo.commit("head");
  return (equivalence: Equivalence) =>
    runCheck({ cwd: repo.dir, base, head, mutation: false, equivalence });
}

const states = (verdict: ReturnType<typeof runCheck>) => [
  verdict.census?.base.state,
  verdict.census?.head.state,
];
const reasons = (verdict: ReturnType<typeof runCheck>) =>
  [verdict.census?.base.reason, verdict.census?.head.reason].join(" | ");
const vitestTest = (body: string) => `describe("suite", () => { ${body} });\n`;

describe.skipIf(process.platform === "win32")("witnessed compare with real runners", () => {
  it("verifies a Vitest census through a pre-runner step and refuses it when off", () => {
    const check = scenario(
      "vitest",
      { test: "node -e 0 && vitest run" },
      vitestTest('it("one", () => expect(1).toBe(1));'),
      vitestTest('it("one", () => expect(1).toBe(1)); it("two", () => expect(2).toBe(2));'),
    );
    const witnessed = check("auto");
    expect(states(witnessed), JSON.stringify(witnessed.census)).toEqual(["ok", "ok"]);
    expect(states(check("off"))).toEqual(["unverified", "unverified"]);
  }, 180_000);

  it("refuses a census that the npm lifecycle environment would change", () => {
    const check = scenario(
      "vitest",
      { test: "npm run unit", unit: "vitest run" },
      vitestTest('it("one", () => expect(1).toBe(1));'),
      vitestTest('it("one", () => expect(process.env.npm_lifecycle_event).toBe("unit"));'),
    );
    const verdict = check("auto");
    expect(verdict.census?.head.state).toBe("unverified");
    expect(verdict.census?.head.reason).toContain(
      "ran differently under the project's test command than in Sniff's census",
    );
  }, 180_000);

  it("refuses a census when omit=dev makes npm set NODE_ENV=production", () => {
    const body = vitestTest(
      'it.skipIf(process.env.NODE_ENV === "production")("dev only", () => expect(1).toBe(1));',
    );
    const wrapped = scenario(
      "vitest",
      { test: "node -e 0 && vitest run" },
      body,
      `${body}// head\n`,
    );
    const verdict = withEnv({ npm_config_omit: "dev", NODE_ENV: undefined }, () => wrapped("auto"));
    expect(states(verdict)).toEqual(["unverified", "unverified"]);
    expect(reasons(verdict)).toContain("ran differently");
    const bare = scenario("vitest", { test: "vitest run" }, body, `${body}// head\n`);
    expect(
      states(withEnv({ npm_config_omit: "dev", NODE_ENV: undefined }, () => bare("auto"))),
    ).toEqual(["ok", "ok"]);
    expect(
      states(withEnv({ npm_config_omit: "dev", NODE_ENV: undefined }, () => bare("native"))),
    ).toEqual(["unverified", "unverified"]);
  }, 300_000);

  it("refuses when .npmrc node-options replaces the witness", () => {
    const check = scenario(
      "vitest",
      { test: "node -e 0 && vitest run" },
      vitestTest('it("one", () => expect(1).toBe(1));'),
      vitestTest('it("one", () => expect(1).toBe(1)); /* head */'),
      { ".npmrc": "node-options=--max-old-space-size=512\n" },
    );
    const verdict = check("auto");
    expect(states(verdict)).toEqual(["unverified", "unverified"]);
    expect(reasons(verdict)).toContain("did not start vitest under Sniff's observation");
  }, 180_000);

  it("refuses a command that fails after passing tests", () => {
    const check = scenario(
      "vitest",
      { test: 'vitest run && node -e "process.exit(1)"' },
      vitestTest('it("one", () => expect(1).toBe(1));'),
      vitestTest('it("one", () => expect(1).toBe(1)); /* head */'),
    );
    expect(reasons(check("auto"))).toContain(
      "the project's test command failed outside the test runs Sniff observed",
    );
  }, 180_000);

  it("verifies todo and skipped tests through a wrapped script", () => {
    const body = (extra: string) =>
      vitestTest(
        `it("one", () => expect(1).toBe(1)); it.todo("later"); it.skip("off", () => expect(1).toBe(2));${extra}`,
      );
    const check = scenario(
      "vitest",
      { test: "node -e 0 && vitest run" },
      body(""),
      body(" /* head */"),
    );
    const verdict = check("auto");
    expect(states(verdict), JSON.stringify(verdict.census)).toEqual(["ok", "ok"]);
    expect(verdict.census?.head.tests.map((test) => test.status).sort()).toEqual([
      "passed",
      "skipped",
      "todo",
    ]);
  }, 180_000);

  it("matches duplicate titles by location", () => {
    const check = scenario(
      "vitest",
      { test: "node -e 0 && vitest run" },
      vitestTest('it("same", () => expect(1).toBe(1)); it("same", () => expect(2).toBe(2));'),
      vitestTest('it("same", () => expect(1).toBe(1)); it("same", () => expect(3).toBe(3));'),
    );
    expect(states(check("auto"))).toEqual(["ok", "ok"]);
  }, 180_000);

  it("refuses when the project's test command writes into the live dependencies", () => {
    const check = scenario(
      "vitest",
      {
        test: "node -e \"require('fs').writeFileSync('node_modules/vitest/sniff-touch', String(Date.now()))\" && vitest run",
      },
      vitestTest('it("one", () => expect(1).toBe(1));'),
      vitestTest('it("one", () => expect(1).toBe(1)); /* head */'),
    );
    expect(reasons(check("auto"))).toContain(
      "the project's test command changed files outside Sniff's snapshot",
    );
  }, 180_000);

  it.skipIf(!jestPackage)(
    "verifies Jest counts through a wrapped script",
    () => {
      const test = (extra: string) =>
        `test("one", () => { expect(1).toBe(1); expect(2).toBe(2); });${extra}\n`;
      const check = scenario("jest", { test: "node -e 0 && jest" }, test(""), test(" // head"));
      const verdict = check("auto");
      expect(states(verdict), JSON.stringify(verdict.census)).toEqual(["ok", "ok"]);
      expect(verdict.census?.head.tests.map((test) => test.assertions)).toEqual([2]);
    },
    180_000,
  );
});
