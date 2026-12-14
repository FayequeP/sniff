import { spawnSync } from "node:child_process";
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCheck } from "../src/check.js";
import type { Verdict } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

type Runner = "vitest" | "jest" | "mocha";
type Files = Record<string, string>;

const require = createRequire(import.meta.url);
const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const witness = process.env.SNIFF_TEST_WITNESS || undefined;
const runners: Record<Runner, string | undefined> = {
  vitest: process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json")),
  jest: process.env.SNIFF_TEST_JEST,
  mocha: witness && join(witness, "mocha-11.7", "node_modules"),
};
const repos: Repo[] = [];

afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

function fixture(runner: Runner, before: Files, manifest: object = {}) {
  const repo = createRepo();
  repos.push(repo);
  repo.write(".gitignore", "node_modules\n");
  repo.write(
    "package.json",
    JSON.stringify({
      private: true,
      type: runner === "vitest" ? "module" : "commonjs",
      scripts: { test: runner },
      devDependencies: { [runner]: "*" },
      ...manifest,
    }),
  );
  for (const [name, source] of Object.entries(before)) repo.write(name, source);
  const base = repo.commit("base");
  const modules = join(repo.dir, "node_modules");
  if (runner === "mocha") {
    symlinkSync(runners.mocha as string, modules, "dir");
  } else if (runner === "jest") {
    mkdirSync(modules);
    symlinkSync(runners.jest as string, join(modules, "jest"), "dir");
  } else {
    mkdirSync(modules);
    const source = realpathSync(runners.vitest as string);
    cpSync(source, join(modules, "vitest"), { recursive: true, mode: constants.COPYFILE_FICLONE });
    for (const name of readdirSync(dirname(source))) {
      if (name === "vitest" || name === ".bin") continue;
      const dependency = join(dirname(source), name);
      if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory())
        symlinkSync(realpathSync(dependency), join(modules, name), "dir");
    }
  }
  return { repo, base };
}

function check(project: ReturnType<typeof fixture>, after: Files): Verdict {
  for (const [name, source] of Object.entries(after)) {
    if (source === "") project.repo.remove(name);
    else project.repo.write(name, source);
  }
  const head = project.repo.commit("head");
  const verdict = runCheck({ cwd: project.repo.dir, base: project.base, head, mutation: false });
  expect(
    [verdict.census?.base.state, verdict.census?.head.state],
    JSON.stringify(verdict.census),
  ).toEqual(["ok", "ok"]);
  return verdict;
}

const RULE_S = expect.stringContaining(
  "Restore the assertion, or have a maintainer approve the removal by overriding the required check.",
);
const RULE_S_WARNING = expect.stringContaining("This is a warning and doesn't fail the check.");
const ruleS = (verdict: Verdict) =>
  verdict.weakening.filter(
    (finding) =>
      finding.rule === "assertions_removed" &&
      finding.detail.includes("removed from a test that passed before and after"),
  );
const removals = (verdict: Verdict, file = "sum.test.js") =>
  verdict.weakening.filter(
    (finding) =>
      finding.rule === "assertions_removed" &&
      finding.file === file &&
      !finding.test?.includes(" › "),
  );
const counts = (verdict: Verdict) =>
  (["base", "head"] as const).map(
    (side) => verdict.census?.[side].tests.find((test) => test.name.endsWith("adds"))?.assertions,
  );

const vitestTest = (body: string) =>
  `import { describe, expect, it } from "vitest";\nimport { sum } from "./sum.js";\ndescribe("sum", () => {\n  it("adds", () => {\n${body}\n  });\n});\n`;
const jestTest = (body: string) =>
  `const { sum } = require("./sum.js");\ndescribe("sum", () => {\n  it("adds", () => {\n${body}\n  });\n});\n`;
const two = "    expect(sum(1, 2)).toBe(3);\n    expect(sum(2, 2)).toBe(4);";
const one = "    expect(sum(1, 2)).toBe(3);";
const esmSum = "export const sum = (a, b) => a + b;\n";
const cjsSum = "exports.sum = (a, b) => a + b;\n";

describe.skipIf(!runners.vitest)(
  "rule S blocks for sign-off on Vitest",
  { timeout: 300_000 },
  () => {
    it("keeps the 1.0 two-signal error when observable counts drop by exactly the removed call", () => {
      const verdict = check(
        fixture("vitest", { "sum.js": esmSum, "sum.test.js": vitestTest(two) }),
        {
          "sum.test.js": vitestTest(one),
        },
      );
      expect(counts(verdict)).toEqual([2, 1]);
      expect(removals(verdict)).toEqual([
        expect.objectContaining({
          severity: "error",
          detail:
            "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
        }),
      ]);
      expect(verdict.status).toBe("fail");
    });

    it("blocks for sign-off when a setup file leaves the counts unobservable", () => {
      const verdict = check(
        fixture("vitest", {
          "sum.js": esmSum,
          "setup.js": 'process.env.READY = "1";\n',
          "vitest.config.js": 'export default { test: { setupFiles: ["./setup.js"] } };\n',
          "sum.test.js": vitestTest(two),
        }),
        { "sum.test.js": vitestTest(one) },
      );
      expect(counts(verdict)).toEqual([null, null]);
      expect(removals(verdict)).toEqual([
        expect.objectContaining({ severity: "error", detail: RULE_S }),
      ]);
      expect(verdict.status).toBe("fail");
    });

    it("reports an unconfirmed removal when observable counts drop by more than the removed calls", () => {
      const helper = "function checked(value) {\n  expect(value).toBe(3);\n  return value;\n}\n";
      const source = (body: string) =>
        vitestTest(body).replace('describe("sum"', `${helper}describe("sum"`);
      const verdict = check(
        fixture("vitest", {
          "sum.js": esmSum,
          "sum.test.js": source(
            "    expect(checked(sum(1, 2))).toBe(3);\n    expect(sum(2, 2)).toBe(4);",
          ),
        }),
        { "sum.test.js": source("    expect(sum(2, 2)).toBe(4);") },
      );
      expect(counts(verdict)).toEqual([3, 1]);
      expect(removals(verdict)).toEqual([
        expect.objectContaining({
          severity: "warning",
          detail: expect.stringContaining("so the removal could not be confirmed"),
        }),
      ]);
      expect(verdict.status).toBe("pass");
    });

    it.each<[string, Files]>([
      [
        "a setup file",
        {
          "setup.js":
            'import { afterEach, expect } from "vitest";\nafterEach(() => expect(1).toBe(1));\n',
        },
      ],
      [
        "another test file",
        {
          "other.test.js":
            'import { expect, it } from "vitest";\nit("x", () => { expect(1).toBe(1); expect(4).toBe(4); });\n',
        },
      ],
    ])("refuses an assertion moved to %s in the same PR", (_name, moved) => {
      const verdict = check(
        fixture("vitest", {
          "sum.js": esmSum,
          "setup.js": 'process.env.READY = "1";\n',
          "vitest.config.js": 'export default { test: { setupFiles: ["./setup.js"] } };\n',
          "other.test.js":
            'import { expect, it } from "vitest";\nit("x", () => { expect(1).toBe(1); });\n',
          "sum.test.js": vitestTest(two),
        }),
        { "sum.test.js": vitestTest(one), ...moved },
      );
      expect(ruleS(verdict)).toEqual([]);
      expect(verdict.status).toBe("pass");
    });

    it("refuses the only assertion moved into the root project's globalSetup", () => {
      const declare = 'import { strictEqual as same } from "node:assert/strict";\n';
      const total = (body: string) =>
        `import { expect, test } from "vitest";\ntest("total", () => {${body}});\n`;
      const verdict = check(
        fixture("vitest", {
          "vitest.config.js":
            'export default { test: { globalSetup: ["./root-setup.js"], projects: [{ test: { name: "child", include: ["total.test.js"], globalSetup: ["./child-setup.js"] } }] } };\n',
          "root-setup.js": `${declare}export default function setup() {}\n`,
          "child-setup.js": "export default function setup() {}\n",
          "total.test.js": total(" expect(2 + 2).toBe(4); "),
        }),
        {
          "total.test.js": total(""),
          "root-setup.js": `${declare}export default function setup() { same(2 + 2, 4); }\n`,
        },
      );
      expect(ruleS(verdict)).toEqual([]);
      expect(verdict.status).toBe("pass");
    });
  },
);

describe.skipIf(!runners.jest)("rule S blocks for sign-off on Jest", { timeout: 300_000 }, () => {
  it("keeps the 1.0 two-signal error when observable counts drop by exactly the removed call", () => {
    const verdict = check(fixture("jest", { "sum.js": cjsSum, "sum.test.js": jestTest(two) }), {
      "sum.test.js": jestTest(one),
    });
    expect(counts(verdict)).toEqual([2, 1]);
    expect(removals(verdict)).toEqual([
      expect.objectContaining({
        severity: "error",
        detail:
          "Executed assertions fell from 2 to 1. The test's static assertion loss is corroborated.",
      }),
    ]);
    expect(verdict.status).toBe("fail");
  });

  it("blocks for sign-off when a setup file leaves the counts unobservable", () => {
    const verdict = check(
      fixture(
        "jest",
        {
          "sum.js": cjsSum,
          "setup.js": 'process.env.READY = "1";\n',
          "sum.test.js": jestTest(two),
        },
        { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
      ),
      { "sum.test.js": jestTest(one) },
    );
    expect(counts(verdict)).toEqual([null, null]);
    expect(removals(verdict)).toEqual([
      expect.objectContaining({ severity: "error", detail: RULE_S }),
    ]);
    expect(verdict.status).toBe("fail");
  });

  it("refuses an assertion moved to a helper imported in the same PR", () => {
    const verdict = check(fixture("jest", { "sum.js": cjsSum, "sum.test.js": jestTest(two) }), {
      "sum.test.js": jestTest(one),
      "sum.js": "exports.sum = (a, b) => {\n  const total = a + b;\n  return total;\n};\n",
    });
    expect(ruleS(verdict)).toEqual([]);
    expect(verdict.status).toBe("pass");
  });

  it("refuses the only assertion moved into a configured setupFilesAfterEnv hook", () => {
    const declare =
      'const {strictEqual} = require("node:assert/strict");\nconst actual = Number(process.env.SNIFF_REVIEW_TOTAL ?? 4);\n';
    const verdict = check(
      fixture(
        "jest",
        {
          "spec/total.test.cjs": `${declare}test("total", () => { strictEqual(actual, 4); });\n`,
          "support/lifecycle.cjs": `${declare}function auditTotal() {}\nafterEach(auditTotal);\n`,
        },
        {
          jest: {
            setupFilesAfterEnv: ["<rootDir>/support/lifecycle.cjs"],
            testMatch: ["**/spec/*.test.cjs"],
          },
        },
      ),
      {
        "spec/total.test.cjs": `${declare}test("total", () => {});\n`,
        "support/lifecycle.cjs": `${declare}function auditTotal() { strictEqual(actual, 4); }\nafterEach(auditTotal);\n`,
      },
    );
    expect(ruleS(verdict)).toEqual([]);
    expect(verdict.status).not.toBe("fail");
  });

  it("refuses the only assertion moved into a single project's globalSetup", () => {
    const declare = 'const { strictEqual: same } = require("node:assert/strict");\n';
    const verdict = check(
      fixture(
        "jest",
        {
          "jest.config.cjs":
            'module.exports = { projects: [{ displayName: "one", testMatch: ["**/spec/*.test.cjs"], globalSetup: "<rootDir>/support/global.cjs", globalTeardown: "<rootDir>/support/teardown.cjs" }] };\n',
          "support/global.cjs": `${declare}module.exports = async () => {};\n`,
          "support/teardown.cjs": "module.exports = async () => {};\n",
          "spec/total.test.cjs": 'test("total", () => { expect(2 + 2).toBe(4); });\n',
        },
        { scripts: { test: "jest --config=jest.config.cjs" } },
      ),
      {
        "spec/total.test.cjs": 'test("total", () => {});\n',
        "support/global.cjs": `${declare}module.exports = async () => { same(2 + 2, 4); };\n`,
      },
    );
    expect(ruleS(verdict)).toEqual([]);
    expect(verdict.status).not.toBe("fail");
  });

  it("refuses a removal beside a changed binary fixture", () => {
    const verdict = check(
      fixture("jest", {
        "sum.js": cjsSum,
        "sum.test.js": jestTest(two),
        "fixtures/data.bin": "\u0000\u0001\u0002a",
      }),
      { "sum.test.js": jestTest(one), "fixtures/data.bin": "\u0000\u0001\u0002b" },
    );
    expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
  });

  it("refuses a test moved next to a support module with its own hook", () => {
    const arith = (body: string) =>
      `const { four } = require("./suite-support.js");\ntest("adds", () => {\n  expect(1 + 1).toBe(2);\n});\ntest("four", () => {\n  const value = four();\n${body}});\ntest("subtracts", () => {\n  expect(3 - 1).toBe(2);\n});\n`;
    const verdict = check(
      fixture("jest", {
        "unit/suite-support.js": "exports.four = () => 4;\n",
        "integration/suite-support.js":
          'exports.four = () => 4;\nafterEach(() => {\n  require("node:assert").strictEqual(exports.four(), 4);\n});\n',
        "unit/arith.test.js": arith("  expect(value).toBe(4);\n"),
      }),
      { "unit/arith.test.js": "", "integration/arith.test.js": arith("") },
    );
    expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
  });

  it("keeps node:assert rejects removals advisory, awaited or not", () => {
    const source = (head: string, line: string) =>
      `${head}const { sum } = require("./sum.js");\ndescribe("sum", () => {\n  it("adds", async () => {\n    expect(sum(1, 2)).toBe(3);\n${line}  });\n});\n`;
    const run = (head: string, line: string) =>
      check(fixture("jest", { "sum.js": cjsSum, "sum.test.js": source(head, line) }), {
        "sum.test.js": source(head, ""),
      });
    const destructured = run(
      'const { rejects } = require("node:assert/strict");\n',
      '    rejects(Promise.reject(new Error("x")));\n',
    );
    expect(ruleS(destructured)).toEqual([]);
    const awaited = run(
      'const assert = require("node:assert/strict");\n',
      '    await assert.rejects(Promise.reject(new Error("x")));\n',
    );
    expect(ruleS(awaited)).toEqual([
      expect.objectContaining({ severity: "warning", detail: RULE_S_WARNING }),
    ]);
    expect(awaited.status).toBe("pass");
  });

  it("refuses a custom toBeTypeOf matcher that only Vitest ships as a built-in", () => {
    const verdict = check(
      fixture(
        "jest",
        {
          "sum.js": cjsSum,
          "setup.js":
            'expect.extend({\n  toBeTypeOf(received, type) {\n    return { pass: typeof received === type, message: () => "expected " + type };\n  },\n});\n',
          "sum.test.js": jestTest(`${one}\n    expect(sum(1, 2)).toBeTypeOf("number");`),
        },
        { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
      ),
      { "sum.test.js": jestTest(one) },
    );
    expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
  });

  it("refuses an assertion whose method the test file replaces with a spy", () => {
    const source = (line: string) =>
      `const assert = require("node:assert");\nconst { sum } = require("./sum.js");\ndescribe("sum", () => {\n  it("adds", () => {\n    jest.spyOn(assert, "strictEqual").mockImplementation(() => {});\n    expect(sum(1, 2)).toBe(3);\n${line}  });\n});\n`;
    const verdict = check(
      fixture("jest", {
        "sum.js": cjsSum,
        "sum.test.js": source("    assert.strictEqual(4, 5);\n"),
      }),
      { "sum.test.js": source("") },
    );
    expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
  });

  it("blocks two independent sibling removals with two findings", () => {
    const source = (body: string) =>
      `const { sum } = require("./sum.js");\ndescribe("sum", () => {\n  it("adds", () => {\n${body}\n  });\n  it("doubles", () => {\n${body}\n  });\n});\n`;
    const verdict = check(
      fixture(
        "jest",
        { "sum.js": cjsSum, "setup.js": 'process.env.READY = "1";\n', "sum.test.js": source(two) },
        { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
      ),
      { "sum.test.js": source(one) },
    );
    expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([
      expect.objectContaining({ severity: "error", test: "sum adds", detail: RULE_S }),
      expect.objectContaining({ severity: "error", test: "sum doubles", detail: RULE_S }),
    ]);
    expect(verdict.status).toBe("fail");
  });
});

describe.skipIf(!runners.mocha)(
  "rule S warns on Mocha with node:assert",
  { timeout: 300_000 },
  () => {
    it("keeps a node:assert removal advisory although Mocha counts are never observable", () => {
      const mochaTest = (body: string) =>
        `const assert = require("node:assert");\nconst { sum } = require("../sum.js");\ndescribe("sum", function () {\n  it("adds", function () {\n${body}\n  });\n});\n`;
      const project = fixture("mocha", {
        "sum.js": cjsSum,
        "test/sum.test.js": mochaTest(
          "    assert.strictEqual(sum(1, 2), 3);\n    assert.strictEqual(sum(2, 2), 4);",
        ),
      });
      const verdict = check(project, {
        "test/sum.test.js": mochaTest("    assert.strictEqual(sum(1, 2), 3);"),
      });
      expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([
        expect.objectContaining({ severity: "warning", detail: RULE_S_WARNING }),
      ]);
      expect(verdict.status).toBe("pass");
    });

    it("refuses a generator test callback whose body never runs", () => {
      const mochaTest = (body: string) =>
        `const assert = require("node:assert");\ndescribe("sum", function () {\n  it("adds", function* () {\n${body}\n  });\n});\n`;
      const project = fixture("mocha", {
        "test/sum.test.js": mochaTest(
          "    assert.strictEqual(4, 5);\n    assert.strictEqual(2 + 2, 4);",
        ),
      });
      const verdict = check(project, {
        "test/sum.test.js": mochaTest("    assert.strictEqual(2 + 2, 4);"),
      });
      expect(ruleS(verdict), JSON.stringify(verdict.weakening)).toEqual([]);
    });
  },
);

describe.skipIf(!runners.jest || !existsSync(bin))(
  "rule S end to end",
  { timeout: 300_000 },
  () => {
    it("blocks a genuine removal for sign-off with exit code 1 and a failing verdict", () => {
      const project = fixture(
        "jest",
        {
          "sum.js": cjsSum,
          "setup.js": 'process.env.READY = "1";\n',
          "sum.test.js": jestTest(two),
        },
        { jest: { setupFilesAfterEnv: ["<rootDir>/setup.js"] } },
      );
      project.repo.write("sum.test.js", jestTest(one));
      const head = project.repo.commit("head");
      const result = spawnSync(
        process.execPath,
        [bin, "check", "--base", project.base, "--head", head, "--no-mutation", "--format", "json"],
        { cwd: project.repo.dir, encoding: "utf8", timeout: 240_000 },
      );
      expect(result.status, result.stderr).toBe(1);
      const verdict = JSON.parse(result.stdout) as Verdict;
      expect(verdict.status).toBe("fail");
      expect(removals(verdict)).toEqual([
        expect.objectContaining({
          severity: "error",
          test: "sum adds",
          detail: expect.stringContaining("(base line 5 \u0060expect(sum(2, 2)).toBe(4);\u0060)"),
        }),
      ]);
    });

    it("keeps the deleted-test block when changed test files contain BigInt literals", () => {
      const group = (name: string, where: string) =>
        `describe("GroupService", () => {\n  it("${name}", () => {\n    const query = { where: ${where} };\n    expect(query).toEqual({ where: ${where} });\n  });\n});\n`;
      const stroops = (more = "") =>
        `describe("SorobanService", () => {\n  it("converts XLM to stroops", () => {\n    expect(10n * 10_000_000n).toBe(100_000_000n);\n${more}  });\n});\n`;
      const project = fixture("jest", {
        "sum.js": cjsSum,
        "group.test.js": group("returns memberships", '{ userId: "u1" }'),
        "stroops.test.js": stroops(),
      });
      project.repo.write(
        "group.test.js",
        group("returns active memberships", '{ userId: "u1", status: { not: "LEFT" } }'),
      );
      project.repo.write(
        "stroops.test.js",
        stroops("    expect(10n * 10_000_000n).toBeGreaterThan(0n);\n"),
      );
      project.repo.write("exit.test.js", jestTest(one));
      const head = project.repo.commit("head");
      const result = spawnSync(
        process.execPath,
        [bin, "check", "--base", project.base, "--head", head, "--no-mutation", "--format", "json"],
        { cwd: project.repo.dir, encoding: "utf8", timeout: 240_000 },
      );
      const verdict = JSON.parse(result.stdout) as Verdict;
      expect(verdict.error, result.stderr).toBeNull();
      expect(verdict.status).toBe("fail");
      expect(verdict.weakening).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            rule: "test_deleted",
            severity: "error",
            test: "GroupService returns memberships",
          }),
        ]),
      );
      expect(ruleS(verdict)).toEqual([]);
    });
  },
);
