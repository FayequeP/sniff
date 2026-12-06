import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMochaFiles, runMochaCensus } from "../src/census/mocha.js";
import { resolveTestScript } from "../src/census/script.js";

type Files = Record<string, string>;

const VERSIONS = ["10.8.2", "11.7.5"] as const;
const ADD = 'const assert = require("node:assert/strict");\n';

function write(dir: string, files: Files): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

function suite(name: string): string {
  return `${ADD}describe("${name}", function () {\n  it("passes", function () { assert.equal(1, 1); });\n  it.skip("waits", function () {});\n});\n`;
}

const FORMS: { name: string; test: string; files: Files; manifest?: object; failed?: boolean }[] = [
  {
    name: "a positional directory with --recursive and --timeout",
    test: "mocha test/unit --recursive --timeout 5000",
    files: {
      "test/unit/a.js": suite("unit a"),
      "test/unit/nested/b.js": `${ADD}it("slow", function (done) { setTimeout(done, 2200); });\n`,
      "test/other.js": suite("not selected"),
    },
  },
  {
    name: "a quoted spec glob",
    test: 'mocha "src/**/*.spec.js" --sort',
    files: {
      "src/b/b.spec.js": suite("glob b"),
      "src/a.spec.js": suite("glob a"),
      "src/a.js": "module.exports = 1;\n",
    },
  },
  {
    name: "a .mocharc.yaml spec list",
    test: "mocha",
    files: {
      ".mocharc.yaml": "spec:\n  - 'test/fixtures/*.js'\n  - 'test/specs/*.js'\n",
      "test/fixtures/f.js": suite("fixture"),
      "test/specs/s.js": suite("spec"),
      "test/ignored.js": suite("not selected"),
    },
  },
  {
    name: "a .mocharc.json with extension, ignore and recursive",
    test: "mocha --reporter-option maxDiffSize=25000",
    files: {
      ".mocharc.json":
        '{"spec": "tests", "recursive": true, "extension": ["js", "cjs"], "ignore": ["tests/skip/**"], "checkLeaks": true}\n',
      "tests/a.cjs": suite("cjs"),
      "tests/deep/b.js": suite("deep"),
      "tests/skip/c.js": suite("not selected"),
    },
  },
  {
    name: "a package.json mocha property",
    test: "mocha -R spec --exit",
    manifest: { mocha: { spec: ["checks/*.js"], timeout: "5s", ui: "tdd" } },
    files: {
      "checks/a.js": `${ADD}suite("tdd", function () { test("passes", function () {}); });\nsetInterval(() => {}, 1000);\n`,
    },
  },
  {
    name: "an explicit static --config with a --file setup",
    test: "mocha --config test/.mocharc.jsonc --file test/setup.js",
    files: {
      "test/.mocharc.jsonc": '{\n  // comment\n  "spec": ["test/*.test.js"]\n}\n',
      "test/setup.js": "beforeEach(function () { globalThis.ready = true; });\n",
      "test/a.test.js": `${ADD}it("sees the root hook", function () { assert.equal(globalThis.ready, true); });\n`,
    },
  },
  {
    name: "a --file that registers its own test",
    test: "mocha --file support/setup.js",
    files: {
      "support/setup.js": `${ADD}before(function () { globalThis.ready = true; });\nit("setup sentinel", function () {});\n`,
      "test/a.js": `${ADD}it("sees setup", function () { assert.equal(globalThis.ready, true); });\n`,
    },
  },
  {
    name: "Mocha's precedence between .mocharc.yml and .mocharc.json",
    test: "mocha",
    files: {
      ".mocharc.yml": "spec: 'yaml/*.js'\n",
      ".mocharc.json": '{"spec": "json/*.js"}\n',
      "yaml/a.js": suite("yaml wins"),
      "json/a.js": suite("not selected"),
    },
  },
  {
    name: "--check-leaks with a failing test",
    test: "mocha --check-leaks",
    failed: true,
    files: {
      "test/a.js": `${ADD}it("fails", () => { assert.equal(1, 2); });
it("passes", () => {});
`,
    },
  },
];

const REFUSALS: { name: string; test: string; files?: Files; manifest?: object; reason: RegExp }[] =
  [
    { name: "--require", test: "mocha --require ./test/hooks.js", reason: /--require/ },
    { name: "-r", test: "mocha -r ./test/hooks.js", reason: /--require/ },
    {
      name: "config require",
      test: "mocha",
      files: { ".mocharc.yml": "require: ./test/hooks.js\n" },
      reason: /--require/,
    },
    {
      name: ".mocharc.js",
      test: "mocha",
      files: { ".mocharc.js": "module.exports = {};\n" },
      reason: /JavaScript Mocha configuration/,
    },
    {
      name: ".mocharc.cjs",
      test: "mocha",
      files: { ".mocharc.cjs": "module.exports = {};\n" },
      reason: /JavaScript Mocha configuration/,
    },
    {
      name: "--config JS",
      test: "mocha --config test/config.js",
      reason: /--config must name a JSON or YAML/,
    },
    { name: "--package", test: "mocha --package other.json", reason: /--package/ },
    { name: "--no-config", test: "mocha --no-config", reason: /--no-config/ },
    { name: "--grep", test: "mocha --grep positive", reason: /--grep/ },
    { name: "config fgrep", test: "mocha", manifest: { mocha: { fgrep: "x" } }, reason: /--fgrep/ },
    { name: "--parallel", test: "mocha --parallel", reason: /parallel/ },
    { name: "a Node flag", test: "mocha --enable-source-maps", reason: /enable-source-maps/ },
    { name: "--node-option", test: "mocha --node-option no-warnings", reason: /Node options/ },
    { name: "--delay", test: "mocha --delay", reason: /delays the root suite/ },
    { name: "--dry-run", test: "mocha --dry-run", reason: /skips test execution/ },
    {
      name: "a custom reporter",
      test: "mocha --reporter ./reporter.js",
      reason: /custom reporter/,
    },
    { name: "a custom ui", test: "mocha --ui ./ui.js", reason: /custom interface|--require/ },
    {
      name: "extends",
      test: "mocha",
      files: { ".mocharc.json": '{"extends": "./base.json"}\n' },
      reason: /extends/,
    },
    { name: "an unquoted glob", test: "mocha test/*.js", reason: /unquoted glob/ },
    {
      name: "a --file that does not exist",
      test: "mocha --file test/missing.js",
      reason: /--file/,
    },
  ];

function nativeRun(dir: string, args: string[]) {
  const result = spawnSync(
    process.execPath,
    [join(dir, "node_modules/mocha/bin/mocha.js"), ...args, "--reporter", "json"],
    { cwd: dir, encoding: "utf8", timeout: 120_000, env: { ...process.env, MOCHA_OPTIONS: "" } },
  );
  const report = JSON.parse(result.stdout) as {
    tests: { fullTitle: string; file: string }[];
    passes: { fullTitle: string }[];
    pending: { fullTitle: string }[];
  };
  const passed = new Set(report.passes.map((test) => test.fullTitle));
  const pending = new Set(report.pending.map((test) => test.fullTitle));
  return report.tests
    .map(
      (test) =>
        `${test.fullTitle}|${passed.has(test.fullTitle) ? "passed" : pending.has(test.fullTitle) ? "skipped" : "failed"}`,
    )
    .sort();
}

describe.each(VERSIONS)(
  "Mocha %s real-world configuration forms",
  { timeout: 300_000 },
  (version) => {
    let pool = "";
    const made: string[] = [];

    beforeAll(() => {
      pool = mkdtempSync(join(tmpdir(), `sniff-mocha-forms-${version}-`));
      write(pool, {
        "package.json": JSON.stringify({ private: true, devDependencies: { mocha: version } }),
      });
      execFileSync(
        "npm",
        ["install", "--no-package-lock", "--no-audit", "--no-fund", "--loglevel=error"],
        {
          cwd: pool,
          stdio: "ignore",
          timeout: 300_000,
          shell: process.platform === "win32",
        },
      );
    }, 300_000);

    afterAll(() => {
      for (const dir of [pool, ...made]) rmSync(dir, { recursive: true, force: true });
    });

    function project(test: string, files: Files = {}, manifest: object = {}): string {
      const dir = mkdtempSync(join(tmpdir(), "sniff-mocha-form-"));
      made.push(dir);
      write(dir, {
        "package.json": JSON.stringify({ private: true, scripts: { test }, ...manifest }),
        ...files,
      });
      symlinkSync(
        join(pool, "node_modules"),
        join(dir, "node_modules"),
        process.platform === "win32" ? "junction" : "dir",
      );
      return dir;
    }

    it("installs the pinned Mocha", () => {
      const metadata = JSON.parse(
        readFileSync(join(pool, "node_modules/mocha/package.json"), "utf8"),
      );
      expect(metadata.version).toBe(version);
    });

    it.each(FORMS)("censuses $name like native Mocha", ({ test, files, manifest, failed }) => {
      const dir = project(test, files, manifest);
      const selected = listMochaFiles({ root: dir, cwd: dir, files: [] });
      expect(selected.some((file) => file.includes("not selected"))).toBe(false);
      const run = runMochaCensus({ root: dir, cwd: dir, files: selected });
      expect(run).toMatchObject({
        state: failed ? "failed" : "ok",
        reason: failed ? "Mocha tests failed" : null,
      });
      const script = resolveTestScript({ test });
      if (!script || "reason" in script) throw new Error("expected a Mocha script");
      const census = run.tests
        .map((item) => `${item.name.split(" > ").join(" ")}|${item.status}`)
        .sort();
      expect(census.length).toBeGreaterThan(0);
      expect(census).toEqual(nativeRun(dir, script.args ?? []));
      expect(run.tests.every((item) => !item.name.includes("not selected"))).toBe(true);
    });

    it("validates an absolute --config at the path Mocha reads", () => {
      const dir = project("mocha", {
        "conf/options.json": '{"spec": "checks/*.js"}\n',
        "checks/a.js": suite("absolute"),
      });
      const inside = join(dir, "conf/options.json").split("\\").join("/");
      write(dir, {
        "package.json": JSON.stringify({
          private: true,
          scripts: { test: `mocha --config "${inside}"` },
        }),
      });
      const files = listMochaFiles({ root: dir, cwd: dir, files: [] });
      expect(files).toEqual(["checks/a.js"]);
      const outside = mkdtempSync(join(tmpdir(), "sniff-mocha-outside-"));
      made.push(outside);
      write(outside, { "options.json": '{"spec": "checks/*.js"}\n' });
      const path = join(outside, "options.json").split("\\").join("/");
      write(dir, {
        "package.json": JSON.stringify({
          private: true,
          scripts: { test: `mocha --config "${path}"` },
        }),
      });
      expect(() => listMochaFiles({ root: dir, cwd: dir, files: [] })).toThrow(
        /outside the repository/,
      );
    });

    it("keeps Mocha's argument roles when the witness allows a command-line --require", () => {
      const dir = project("mocha --sort -r ./init.cjs false", {
        "false.js": suite("positional false"),
        "test/a.js": suite("not selected"),
        "init.cjs": "globalThis.ready = true;\n",
      });
      expect(listMochaFiles({ root: dir, cwd: dir, files: [], equivalence: "auto" })).toEqual([
        "false.js",
      ]);
      expect(() => listMochaFiles({ root: dir, cwd: dir, files: [] })).toThrow(/--require/);
      write(dir, { ".mocharc.yml": "require: ./other.cjs\n", "other.cjs": "" });
      expect(() => listMochaFiles({ root: dir, cwd: dir, files: [], equivalence: "auto" })).toThrow(
        /--require/,
      );
    });

    function witnessed(dir: string, args: string[]) {
      const witness = mkdtempSync(join(tmpdir(), "sniff-mocha-witness-"));
      made.push(witness);
      const preload = fileURLToPath(new URL("../census/witness-preload.cjs", import.meta.url));
      const result = spawnSync(
        process.execPath,
        ["--require", preload, join(dir, "node_modules/mocha/bin/mocha.js"), ...args],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...process.env,
            SNIFF_WITNESS_DIR: witness,
            SNIFF_WITNESS_CLAIMED: "",
            MOCHA_OPTIONS: "",
          },
        },
      );
      const events = readFileSync(join(witness, "witness.log"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { event: string; files?: string[] });
      return { result, events };
    }

    it("records the files the witnessed Mocha loads, including a test-free --file", () => {
      const dir = project("mocha --file support/setup.js", {
        "support/setup.js": "before(function () {});\n",
        "test/a.js": suite("witnessed"),
      });
      const { result, events } = witnessed(dir, ["--file", "support/setup.js"]);
      expect(result.status, result.stderr).toBe(0);
      const loaded = events.find((event) => event.event === "files");
      expect(loaded?.files?.map((file) => realpathSync(file))).toEqual(
        [join(dir, "support/setup.js"), join(dir, "test/a.js")].map((file) => realpathSync(file)),
      );
    });

    it("counts a selected file served from the module cache as loaded once", () => {
      const dir = project("mocha", {
        "test/a.js": `${ADD}require("./b.js");\nit("sees b once", function () { assert.equal(globalThis.bodies, 1); });\n`,
        "test/b.js": "globalThis.bodies = (globalThis.bodies || 0) + 1;\n",
      });
      const { result, events } = witnessed(dir, []);
      expect(result.status, result.stderr).toBe(0);
      expect(events.filter((event) => event.event === "files")).toHaveLength(1);
      const loaded = events.find((event) => event.event === "files");
      expect(loaded?.files?.map((file) => realpathSync(file))).toEqual(
        [join(dir, "test/a.js"), join(dir, "test/b.js")].map((file) => realpathSync(file)),
      );
      expect(runMochaCensus({ root: dir, cwd: dir, files: ["test/a.js"] })).toMatchObject({
        state: "ok",
        tests: [{ file: "test/a.js", status: "passed" }],
      });
    });

    it("records a rejected load batch and leaves the census unverified", () => {
      const dir = project("mocha", {
        "test/a.js": suite("loads"),
        "test/b.js": 'throw new Error("cannot load");\n',
      });
      const { result, events } = witnessed(dir, []);
      expect(result.status).not.toBe(0);
      expect(events.map((event) => event.event)).toContain("load-error");
      expect(events.some((event) => event.event === "files")).toBe(false);
      expect(runMochaCensus({ root: dir, cwd: dir, files: ["test/a.js"] })).toMatchObject({
        state: "unverified",
        reason: "Mocha could not load the selected files",
      });
    });

    it("ignores a shadowed config above the original checkout once Mocha's config is known", () => {
      const outer = mkdtempSync(join(tmpdir(), "sniff-mocha-origin-"));
      made.push(outer);
      write(outer, { ".mocharc.json": '{"spec": "elsewhere"}\n', "repo/package.json": "{}\n" });
      const originRoot = join(outer, "repo");
      const local = project("mocha", {
        ".mocharc.yml": "spec: 'checks/*.js'\n",
        "checks/a.js": suite("local"),
      });
      expect(listMochaFiles({ root: local, cwd: local, files: [], originRoot })).toEqual([
        "checks/a.js",
      ]);
      const bare = project("mocha", { "test/a.js": suite("bare") });
      expect(() => listMochaFiles({ root: bare, cwd: bare, files: [], originRoot })).toThrow(
        /Mocha configuration cannot be verified/,
      );
    });

    it.skipIf(process.platform === "win32")(
      "refuses a static config symlinked outside the repository",
      () => {
        const outside = mkdtempSync(join(tmpdir(), "sniff-mocha-outside-"));
        made.push(outside);
        write(outside, { "rc.json": '{"spec": "test"}\n' });
        const dir = project("mocha", { "test/a.js": suite("linked") });
        symlinkSync(join(outside, "rc.json"), join(dir, ".mocharc.json"));
        expect(() => listMochaFiles({ root: dir, cwd: dir, files: [] })).toThrow(
          /outside the repository/,
        );
      },
    );

    it("treats a --check-leaks leak, which Mocha reports as a pass and a failure, as unverified", () => {
      const dir = project("mocha --check-leaks", {
        "test/a.js": `${ADD}it("leaks", function () { globalThis.leaked = 1; });
`,
      });
      expect(runMochaCensus({ root: dir, cwd: dir, files: ["test/a.js"] })).toMatchObject({
        state: "unverified",
        reason: "Mocha did not complete every registered test and hook",
      });
    });

    it.each(REFUSALS)(
      "refuses $name with a specific reason",
      ({ test, files, manifest, reason }) => {
        const dir = project(test, { "test/a.js": suite("refused"), ...files }, manifest);
        expect(() => listMochaFiles({ root: dir, cwd: dir, files: [] })).toThrow(reason);
        const run = runMochaCensus({ root: dir, cwd: dir, files: ["test/a.js"] });
        expect(run).toMatchObject({
          state: "unverified",
          tests: [],
          reason: expect.stringMatching(reason),
        });
      },
    );
  },
);
