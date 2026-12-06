import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { runNativeTests } from "../src/census/native.js";
import { runCheck } from "../src/check.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const matrix = process.env.SNIFF_TEST_WITNESS || undefined;
const installs = [
  "vitest-3.2",
  "vitest-4",
  "jest-29.3.1",
  "jest-29.7",
  "jest-30",
  "mocha-9.0",
  "mocha-9.2",
  "mocha-11.7",
  "yarn-1",
  "yarn-4",
  "coverage",
];
const modules = (install: string) => path.join(matrix as string, install, "node_modules");

const roots: string[] = [];
const repos: Repo[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});
afterAll(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(
  install: string | undefined,
  manifest: object,
  files: Record<string, string>,
  lockfile: Record<string, string> = { "package-lock.json": "{}" },
): string {
  const root = mkdtempSync(path.join(tmpdir(), "sniff-witness-matrix-"));
  roots.push(root);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ private: true, ...manifest }));
  for (const [name, text] of Object.entries({ ...lockfile, ...files })) {
    execFileSync("mkdir", ["-p", path.dirname(path.join(root, name))]);
    writeFileSync(path.join(root, name), text);
  }
  if (install) symlinkSync(modules(install), path.join(root, "node_modules"), "dir");
  return root;
}

const suite = (style: "arrow" | "function") => {
  const fn = style === "arrow" ? "() =>" : "function ()";
  return [
    `describe("s", ${fn} {`,
    `  it("passes", ${fn} { ${style === "arrow" ? "expect(1).toBe(1);" : ""} });`,
    `  it.skip("skips", ${fn} {});`,
    `  it("fails", ${fn} { ${style === "arrow" ? "expect(1).toBe(2);" : 'throw new Error("no");'} });`,
    "});",
    "",
  ].join("\n");
};

function observed(root: string, runner: "vitest" | "jest" | "mocha") {
  const result = runNativeTests({ root, cwd: root, runner });
  if ("reason" in result) return result;
  return {
    files: Object.fromEntries(result.files),
    errors: [...result.fileErrors],
    failed: result.failed,
    exit: result.exit,
    tests: result.tests.map((test) => [
      test.file,
      JSON.parse(test.identity),
      test.status,
      test.status === "skipped" ? "-" : test.line,
      test.assertions,
    ]),
  };
}

describe("witness runner matrix", () => {
  it("has every matrix install when CI requires it", () => {
    if (process.env.SNIFF_REQUIRE_WITNESS_MATRIX !== "1") return;
    expect(matrix, "SNIFF_TEST_WITNESS").toBeTruthy();
    for (const install of installs) expect(existsSync(modules(install)), install).toBe(true);
  });
});

describe.skipIf(!matrix || process.platform === "win32")("witness across runner versions", () => {
  it.each(["vitest-3.2", "vitest-4"])(
    "reads the %s JSON report",
    (install) => {
      const root = fixture(
        install,
        { type: "module", scripts: { test: "node -e 0 && vitest run" } },
        { "a.test.js": `import { describe, expect, it } from "vitest";\n${suite("arrow")}` },
      );
      expect(observed(root, "vitest")).toEqual({
        files: { "a.test.js": 1 },
        errors: [],
        failed: true,
        exit: 1,
        tests: [
          ["a.test.js", ["s", "passes"], "passed", 3, null],
          ["a.test.js", ["s", "skips"], "skipped", "-", null],
          ["a.test.js", ["s", "fails"], "failed", 5, null],
        ],
      });
    },
    180_000,
  );

  it.each([
    ["jest-29.3.1", 1],
    ["jest-29.7", 1],
    ["jest-30", 1],
  ])(
    "reads the %s JSON report",
    (install, count) => {
      const root = fixture(
        install,
        { scripts: { test: "node -e 0 && jest" } },
        { "a.test.js": suite("arrow") },
      );
      expect(observed(root, "jest")).toEqual({
        files: { "a.test.js": 1 },
        errors: [],
        failed: true,
        exit: 1,
        tests: [
          ["a.test.js", ["s", "passes"], "passed", 2, count],
          ["a.test.js", ["s", "skips"], "skipped", "-", null],
          ["a.test.js", ["s", "fails"], "failed", 4, null],
        ],
      });
    },
    180_000,
  );

  it.each([
    ["mocha-9.2", "mocha"],
    ["mocha-11.7", "mocha"],
    ["mocha-11.7", "mocha --node-option no-warnings"],
  ])(
    "reads the %s JSON report through `%s`",
    (install, command) => {
      const root = fixture(
        install,
        { scripts: { test: `node -e 0 && ${command}` } },
        { "test/a.js": suite("function") },
      );
      expect(observed(root, "mocha")).toEqual({
        files: { "test/a.js": 1 },
        errors: [],
        failed: true,
        exit: 1,
        tests: [
          ["test/a.js", ["s passes"], "passed", null, null],
          ["test/a.js", ["s skips"], "skipped", "-", null],
          ["test/a.js", ["s fails"], "failed", null, null],
        ],
      });
    },
    180_000,
  );

  it("refuses Mocha 9.0, which cannot write its JSON report to a file", () => {
    const root = fixture(
      "mocha-9.0",
      { scripts: { test: "mocha" } },
      { "test/a.js": suite("function") },
    );
    expect(observed(root, "mocha")).toEqual({
      reason: expect.stringMatching(/^mocha 9\.0\.\d+ is not supported by Sniff's witness$/),
    });
  }, 180_000);

  it.each([
    ["yarn-1", "yarn/bin/yarn.js", {}],
    [
      "yarn-4",
      "@yarnpkg/cli-dist/bin/yarn.js",
      {
        ".yarnrc.yml":
          "nodeLinker: node-modules\nenableGlobalCache: false\nenableTelemetry: false\nenableImmutableInstalls: false\n",
      },
    ],
  ])(
    "runs Jest through %s with the node-modules linker",
    (install, bin, files) => {
      const jest = JSON.parse(
        readFileSync(path.join(modules("jest-30"), "jest", "package.json"), "utf8"),
      );
      const root = fixture(
        undefined,
        {
          name: "witness-yarn",
          scripts: { test: "jest" },
          devDependencies: { jest: jest.version },
        },
        { ...files, "a.test.js": 'test("one", () => { expect(1).toBe(1); });\n' },
        { "yarn.lock": "" },
      );
      const shims = mkdtempSync(path.join(tmpdir(), "sniff-witness-yarn-"));
      roots.push(shims);
      writeFileSync(
        path.join(shims, "yarn"),
        `#!/bin/sh\nexec "${process.execPath}" "${path.join(modules(install), bin)}" "$@"\n`,
        { mode: 0o755 },
      );
      const env = { ...process.env, PATH: `${shims}:${process.env.PATH ?? ""}` };
      execFileSync("yarn", ["install"], {
        cwd: root,
        env: { ...env, YARN_CACHE_FOLDER: path.join(shims, "cache") },
        stdio: "ignore",
        timeout: 300_000,
      });
      const previous = process.env.PATH;
      process.env.PATH = env.PATH;
      try {
        expect(observed(root, "jest")).toEqual({
          files: { "a.test.js": 1 },
          errors: [],
          failed: false,
          exit: 0,
          tests: [["a.test.js", ["one"], "passed", 1, 1]],
        });
      } finally {
        process.env.PATH = previous;
      }
    },
    400_000,
  );

  it("resolves the Yarn 4 linker from the command's directory, as Yarn does", () => {
    const yarn = path.join(modules("yarn-4"), "@yarnpkg/cli-dist");
    const version = JSON.parse(readFileSync(path.join(yarn, "package.json"), "utf8")).version;
    const shims = mkdtempSync(path.join(tmpdir(), "sniff-witness-yarn-"));
    roots.push(shims);
    writeFileSync(
      path.join(shims, "yarn"),
      `#!/bin/sh\nexec "${process.execPath}" "${path.join(yarn, "bin/yarn.js")}" "$@"\n`,
      { mode: 0o755 },
    );
    const resolve = (
      files: Record<string, string>,
      root: object,
      workspace?: object,
      env: Record<string, string> = {},
    ) => {
      const dir = fixture(undefined, root, files, { "yarn.lock": "" });
      if (workspace)
        writeFileSync(
          path.join(dir, "packages/a/package.json"),
          JSON.stringify({ name: "a", scripts: { test: "jest" }, ...workspace }),
        );
      const cwd = workspace ? path.join(dir, "packages/a") : dir;
      const previous = { ...process.env };
      Object.assign(process.env, { PATH: `${shims}:${process.env.PATH ?? ""}`, ...env });
      try {
        const result = runNativeTests({ root: dir, cwd, runner: "jest" });
        return "reason" in result ? result.reason : "observed";
      } finally {
        for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
        Object.assign(process.env, previous);
      }
    };
    const supported = "the project's test command did not start jest under Sniff's observation";
    const refused = (linker: string) =>
      `Sniff runs Yarn test scripts natively only with the node-modules linker, not ${linker}`;
    const manager = { packageManager: `yarn@${version}` };
    const workspaces = { private: true, workspaces: ["packages/*"] };
    const script = { scripts: { test: "jest" } };
    expect(
      resolve(
        { ".yarnrc.yml": "nodeLinker: node-modules\n", "packages/a/.keep": "" },
        workspaces,
        manager,
      ),
      "workspace declaring Yarn 4 inherits the root linker",
    ).toBe(supported);
    expect(
      resolve(
        { "packages/a/.yarnrc.yml": "nodeLinker: node-modules\n" },
        { ...workspaces, ...manager },
        {},
      ),
      "workspace-local rc with the manager declared at the root",
    ).toBe(supported);
    expect(
      resolve({ ".yarnrc.yml": '"nodeLinker": "node-modules"\n' }, { ...manager, ...script }),
      "quoted YAML key",
    ).toBe(supported);
    expect(
      resolve(
        { ".yarnrc.yml": 'nodeLinker: "${SNIFF_TEST_LINKER:-node-modules}"\n' },
        { ...manager, ...script },
      ),
      "environment fallback",
    ).toBe(supported);
    expect(
      resolve({}, { ...manager, ...script }, undefined, { YARN_NODE_LINKER: "node-modules" }),
      "YARN_NODE_LINKER",
    ).toBe(supported);
    expect(resolve({}, { ...manager, ...script }), "default linker").toBe(refused("pnp"));
    expect(
      resolve({ ".yarnrc.yml": "nodeLinker: pnpm\n" }, { ...manager, ...script }),
      "pnpm linker",
    ).toBe(refused("pnpm"));
    expect(
      resolve(
        { ".yarnrc.yml": "nodeLinker: node-modules\n" },
        { ...manager, ...script },
        undefined,
        { YARN_NODE_LINKER: "pnp" },
      ),
      "environment overrides the rc file",
    ).toBe(refused("pnp"));
  }, 300_000);

  it("verifies a wrapped Mocha script end to end and refuses a failing post-step", () => {
    const check = (test: string) => {
      const repo = createRepo();
      repos.push(repo);
      repo.write(".gitignore", "node_modules\n");
      repo.write(
        "package.json",
        JSON.stringify({ private: true, scripts: { test }, devDependencies: { mocha: "*" } }),
      );
      const body = 'describe("s", function () { it("one", function () {}); });\n';
      repo.write("test/a.js", body);
      const base = repo.commit("base");
      repo.write("test/a.js", `${body}// head\n`);
      const head = repo.commit("head");
      symlinkSync(modules("mocha-11.7"), path.join(repo.dir, "node_modules"), "dir");
      return runCheck({ cwd: repo.dir, base, head, mutation: false, equivalence: "auto" });
    };
    const witnessed = check("node -e 0 && mocha");
    expect(
      [witnessed.census?.base.state, witnessed.census?.head.state],
      JSON.stringify(witnessed.census),
    ).toEqual(["ok", "ok"]);
    const failing = check('mocha && node -e "process.exit(1)"');
    expect(failing.census?.head.state).toBe("unverified");
    expect(failing.census?.head.reason).toContain(
      "the project's test command failed outside the test runs Sniff observed",
    );
  }, 300_000);

  describe("Mocha launched through coverage wrappers and --require", () => {
    const check = (test: string, setup = "", body = 'it("one", function () {});') => {
      const repo = createRepo();
      repos.push(repo);
      repo.write(".gitignore", "node_modules\n");
      repo.write(
        "package.json",
        JSON.stringify({
          private: true,
          scripts: { test },
          devDependencies: { mocha: "*", c8: "*", nyc: "*" },
        }),
      );
      if (setup) repo.write("setup.cjs", setup);
      repo.write("test/a.js", `describe("s", function () { ${body} });\n`);
      const base = repo.commit("base");
      repo.write("test/a.js", `describe("s", function () { ${body} });\n// head\n`);
      const head = repo.commit("head");
      symlinkSync(modules("coverage"), path.join(repo.dir, "node_modules"), "dir");
      const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false, equivalence: "auto" });
      return {
        states: [verdict.census?.base.state, verdict.census?.head.state],
        reason: verdict.census?.head.reason ?? "",
        off: runCheck({ cwd: repo.dir, base, head, mutation: false }).census?.head.state,
      };
    };

    it.each(["c8 --reporter=text mocha", "nyc --reporter=text mocha"])(
      "verifies `%s` and keeps refusing it when off",
      (test) => {
        const result = check(test);
        expect(result.states, result.reason).toEqual(["ok", "ok"]);
        expect(result.off).toBe("unverified");
      },
      300_000,
    );

    it("verifies a --require module when the witness matches the census", () => {
      const result = check("mocha --require ./setup.cjs", 'process.env.SNIFF_SETUP = "1";\n');
      expect(result.states, result.reason).toEqual(["ok", "ok"]);
      expect(result.off).toBe("unverified");
    }, 300_000);

    it("refuses a --require module that changes the tests and names it", () => {
      const result = check(
        "mocha --require ./setup.cjs",
        "globalThis.ready = true;\n",
        'it("one", function () { if (!globalThis.ready) throw new Error("not set up"); });',
      );
      expect(result.states).toEqual(["unverified", "unverified"]);
      expect(result.reason).toContain(
        "the test script loads `./setup.cjs` with Mocha's --require, which Sniff's census does not load",
      );
    }, 300_000);
  });
});
