import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { compareNative, type NativeObservation } from "../src/census/equivalence.js";
import { runNativeTests } from "../src/census/native.js";
import { resolveTestScript } from "../src/census/script.js";
import type { AnyCensusCase } from "../src/census/types.js";

const preload = fileURLToPath(new URL("../census/witness-preload.cjs", import.meta.url));
const roots: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const fakeJest = `
const fs = require("node:fs");
const out = process.argv.find((arg) => arg.startsWith("--outputFile="));
const tests = JSON.parse(process.env.FAKE_TESTS || "[]");
if (out) fs.writeFileSync(out.slice("--outputFile=".length), JSON.stringify({ testResults: tests }));
process.stdout.write(JSON.stringify(process.argv.slice(2)));
process.exit(Number(process.env.FAKE_EXIT || 0));
`;

function project(version = "29.7.0", test = "node node_modules/jest/bin/jest.js") {
  const root = temp("sniff-witness-project-");
  mkdirSync(path.join(root, "node_modules", "jest", "bin"), { recursive: true });
  writeFileSync(
    path.join(root, "node_modules", "jest", "package.json"),
    JSON.stringify({ version }),
  );
  writeFileSync(path.join(root, "node_modules", "jest", "bin", "jest.js"), fakeJest);
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { test } }));
  writeFileSync(path.join(root, "package-lock.json"), "{}");
  return root;
}

const fakeMocha = `
const fs = require("node:fs");
const flag = "--reporter-option=output=";
const out = process.argv.find((arg) => arg.startsWith(flag));
if (out) fs.writeFileSync(out.slice(flag.length), process.env.FAKE_MOCHA || "{}");
if (process.env.FAKE_LOG)
  fs.appendFileSync(
    require("node:path").join(process.env.SNIFF_WITNESS_DIR, "witness.log"),
    process.env.FAKE_LOG.replace("PID", process.pid) + "\\n",
  );
process.stdout.write(JSON.stringify(process.argv.slice(2)));
process.exit(Number(process.env.FAKE_EXIT || 0));
`;

function mochaProject(version = "11.7.5", bin = "mocha.js") {
  const root = temp("sniff-witness-mocha-");
  mkdirSync(path.join(root, "node_modules", "mocha", "bin"), { recursive: true });
  writeFileSync(
    path.join(root, "node_modules", "mocha", "package.json"),
    JSON.stringify({ version }),
  );
  writeFileSync(path.join(root, "node_modules", "mocha", "bin", bin), fakeMocha);
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ scripts: { test: `node node_modules/mocha/bin/${bin}` } }),
  );
  writeFileSync(path.join(root, "package-lock.json"), "{}");
  return root;
}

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

const report = (root: string, file: string, tests: object[], extra: object = {}) => ({
  name: path.join(root, file),
  assertionResults: tests,
  ...extra,
});
const passing = (title: string, line: number, numPassingAsserts = 1) => ({
  ancestorTitles: ["suite"],
  title,
  status: "passed",
  numPassingAsserts,
  location: { line, column: 3 },
});

describe("witness preload", () => {
  const node = (args: string[], env: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, ...env } });

  it("leaves a non-runner process byte-identical", () => {
    const dir = temp("sniff-witness-log-");
    const script = path.join(dir, "plain.js");
    writeFileSync(
      script,
      "process.stdout.write('out'); process.stderr.write('err'); process.exit(3);",
    );
    const plain = node([script], {});
    const loaded = node(["--require", preload, script], { SNIFF_WITNESS_DIR: dir });
    expect([loaded.stdout, loaded.stderr, loaded.status]).toEqual([
      plain.stdout,
      plain.stderr,
      plain.status,
    ]);
    expect(readdirSync(dir)).toEqual(["plain.js"]);
  });

  it("appends report flags once to a supported runner and records its exit", () => {
    const root = project();
    const dir = temp("sniff-witness-log-");
    const bin = path.join(root, "node_modules", "jest", "bin", "jest.js");
    const run = node(["--require", preload, bin, "--ci"], {
      SNIFF_WITNESS_DIR: dir,
      SNIFF_WITNESS_CLAIMED: "",
      FAKE_EXIT: "4",
    });
    const report = path.join(dir, `jest-${run.pid}.json`);
    expect(JSON.parse(run.stdout)).toEqual([
      "--ci",
      "--json",
      `--outputFile=${report}`,
      "--testLocationInResults",
    ]);
    expect(run.status).toBe(4);
    const log = readFileSync(path.join(dir, "witness.log"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(log).toEqual([
      { event: "start", pid: run.pid, runner: "jest", version: "29.7.0", report },
      { event: "exit", pid: run.pid, code: 4 },
    ]);
    const claimed = node(["--require", preload, bin], {
      SNIFF_WITNESS_DIR: dir,
      SNIFF_WITNESS_CLAIMED: "1",
    });
    expect(JSON.parse(claimed.stdout)).toEqual([]);
  });

  it("reads the Vitest version from the package root", () => {
    const root = temp("sniff-witness-vitest-");
    const vitest = path.join(root, "node_modules", "vitest");
    mkdirSync(vitest, { recursive: true });
    writeFileSync(path.join(vitest, "package.json"), JSON.stringify({ version: "5.1.2" }));
    writeFileSync(
      path.join(vitest, "vitest.mjs"),
      "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n",
    );
    const dir = temp("sniff-witness-log-");
    const run = node(["--require", preload, path.join(vitest, "vitest.mjs"), "run"], {
      SNIFF_WITNESS_DIR: dir,
      SNIFF_WITNESS_CLAIMED: "",
    });
    const report = path.join(dir, `vitest-${run.pid}.json`);
    expect(JSON.parse(run.stdout)).toEqual([
      "run",
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${report}`,
      "--includeTaskLocation",
    ]);
    expect(readFileSync(path.join(dir, "witness.log"), "utf8")).toContain('"version":"5.1.2"');
  });

  it("does nothing without a witness directory and records unsupported versions without flags", () => {
    const root = project("28.1.3");
    const bin = path.join(root, "node_modules", "jest", "bin", "jest.js");
    const plain = node(["--require", preload, bin], { SNIFF_WITNESS_DIR: "" });
    expect(JSON.parse(plain.stdout)).toEqual([]);
    const dir = temp("sniff-witness-log-");
    const old = node(["--require", preload, bin], { SNIFF_WITNESS_DIR: dir });
    expect(JSON.parse(old.stdout)).toEqual([]);
    expect(readFileSync(path.join(dir, "witness.log"), "utf8")).toContain('"report":null');
  });

  it("recognises Mocha entries and injects the JSON reporter only from Mocha 9.1", () => {
    for (const [version, bin, injected] of [
      ["11.7.5", "mocha.js", true],
      ["9.2.2", "mocha", true],
      ["10.8.2", "_mocha", true],
      ["9.0.3", "mocha", false],
      ["12.0.0", "mocha.js", false],
    ] as const) {
      const root = mochaProject(version, bin);
      const dir = temp("sniff-witness-log-");
      const run = node(
        ["--require", preload, path.join(root, "node_modules", "mocha", "bin", bin)],
        {
          SNIFF_WITNESS_DIR: dir,
          SNIFF_WITNESS_CLAIMED: "",
        },
      );
      const report = path.join(dir, `mocha-${run.pid}.json`);
      expect(JSON.parse(run.stdout)).toEqual(
        injected ? ["--reporter=json", `--reporter-option=output=${report}`] : [],
      );
      expect(
        JSON.parse(readFileSync(path.join(dir, "witness.log"), "utf8").split("\n")[0] as string),
      ).toEqual({
        event: "start",
        pid: run.pid,
        runner: "mocha",
        version,
        report: injected ? report : null,
      });
    }
  });

  it("keeps the host process running when the log cannot be written", () => {
    const root = project();
    const bin = path.join(root, "node_modules", "jest", "bin", "jest.js");
    const missing = path.join(temp("sniff-witness-log-"), "missing");
    const run = node(["--require", preload, bin, "--ci"], { SNIFF_WITNESS_DIR: missing });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(["--ci"]);
  });
});

describe("native test command", () => {
  const native = (root: string, tests: object[], env: Record<string, string> = {}) =>
    withEnv({ FAKE_TESTS: JSON.stringify(tests), FAKE_EXIT: "0", ...env }, () =>
      runNativeTests({ root, cwd: root, runner: "jest" }),
    );

  it("observes the runner inside the project's own npm script", () => {
    const root = project("29.7.0", "node -e 0 && npm run unit");
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    pkg.scripts.unit = "node node_modules/jest/bin/jest.js";
    writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg));
    const result = native(root, [report(root, "a.test.js", [passing("one", 2)])]);
    expect(result).toEqual({
      tests: [
        {
          file: "a.test.js",
          identity: JSON.stringify(["suite", "one"]),
          status: "passed",
          line: 2,
          assertions: 1,
        },
      ],
      files: new Map([["a.test.js", 1]]),
      fileErrors: new Set(),
      failed: false,
      exit: 0,
    });
  }, 60_000);

  it("keeps Vitest todo tests as todo", () => {
    const root = temp("sniff-witness-vitest-todo-");
    const vitest = path.join(root, "node_modules", "vitest");
    mkdirSync(vitest, { recursive: true });
    writeFileSync(path.join(vitest, "package.json"), JSON.stringify({ version: "5.1.2" }));
    writeFileSync(
      path.join(vitest, "vitest.mjs"),
      `import { writeFileSync } from "node:fs";
const out = process.argv.find((arg) => arg.startsWith("--outputFile.json="));
writeFileSync(out.slice("--outputFile.json=".length), process.env.FAKE_VITEST);
`,
    );
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { test: "node -e 0 && node node_modules/vitest/vitest.mjs" } }),
    );
    writeFileSync(path.join(root, "package-lock.json"), "{}");
    const test = (title: string, status: string, line: number) => ({
      ancestorTitles: ["suite"],
      title,
      status,
      location: { line, column: 3 },
    });
    const data = {
      testResults: [
        {
          name: path.join(root, "a.test.js"),
          status: "passed",
          message: "",
          assertionResults: [test("later", "todo", 2), test("off", "skipped", 3)],
        },
      ],
    };
    const result = withEnv({ FAKE_VITEST: JSON.stringify(data) }, () =>
      runNativeTests({ root, cwd: root, runner: "vitest" }),
    );
    expect("tests" in result && result.tests.map((t) => [t.identity, t.status])).toEqual([
      [JSON.stringify(["suite", "later"]), "todo"],
      [JSON.stringify(["suite", "off"]), "skipped"],
    ]);
  }, 60_000);

  it("refuses runs it could not observe", () => {
    const root = project("29.7.0", "node -e 0");
    expect(native(root, [])).toEqual({
      reason: "the project's test command did not start jest under Sniff's observation",
    });
    const old = project("28.1.3");
    expect(native(old, [])).toEqual({ reason: "jest 28.1.3 is not supported by Sniff's witness" });
  }, 60_000);

  it("refuses a runner that fails without a failing test, and package managers it does not run", () => {
    const root = project();
    expect(
      native(root, [report(root, "a.test.js", [passing("one", 2)])], { FAKE_EXIT: "1" }),
    ).toEqual({
      reason: "a jest run started by the project's test command failed without a failing test",
    });
    writeFileSync(path.join(root, "yarn.lock"), "");
    expect(native(root, [])).toEqual({
      reason: "Sniff cannot tell which package manager runs the project's test script",
    });
  }, 60_000);

  it("asks Yarn for its linker before running Yarn, and runs Bun through bun run", () => {
    const bin = temp("sniff-witness-bin-");
    const log = path.join(bin, "args.log");
    for (const name of ["yarn", "bun"]) {
      writeFileSync(
        path.join(bin, name),
        [
          "#!/bin/sh",
          'printf "%s " "$0" "$@" >> "$SHIM_LOG"',
          'case "$1" in',
          '  --version) echo "$FAKE_YARN_VERSION"; exit 0;;',
          '  config) echo "$FAKE_YARN_LINKER"; exit 0;;',
          "esac",
          "exec node node_modules/jest/bin/jest.js",
          "",
        ].join("\n"),
        { mode: 0o755 },
      );
      writeFileSync(
        path.join(bin, `${name}.cmd`),
        [
          '@echo %~n0 %* >> "%SHIM_LOG%"',
          '@if "%1"=="--version" (echo %FAKE_YARN_VERSION%& exit /b 0)',
          '@if "%1"=="config" (echo %FAKE_YARN_LINKER%& exit /b 0)',
          "@node node_modules\\jest\\bin\\jest.js",
          "",
        ].join("\r\n"),
      );
    }
    const yarnProject = (files: Record<string, string> = {}, manifest: object = {}) => {
      const root = project();
      rmSync(path.join(root, "package-lock.json"));
      const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
      writeFileSync(path.join(root, "package.json"), JSON.stringify({ ...pkg, ...manifest }));
      for (const [name, text] of Object.entries({ "yarn.lock": "", ...files }))
        writeFileSync(path.join(root, name), text);
      return root;
    };
    const run = (root: string, version: string, linker = "") => {
      writeFileSync(log, "");
      const result = native(root, [report(root, "a.test.js", [passing("one", 2)])], {
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
        SHIM_LOG: log,
        FAKE_YARN_VERSION: version,
        FAKE_YARN_LINKER: linker,
      });
      const calls = readFileSync(log, "utf8")
        .replace(/\S*[\\/]/g, "")
        .split(/\s+/)
        .filter(Boolean)
        .join(" ");
      return { result, calls };
    };
    const ran = { files: new Map([["a.test.js", 1]]), failed: false, exit: 0 };
    const berry = run(yarnProject(), "4.9.1", "node-modules");
    expect(berry.result).toMatchObject(ran);
    expect(berry.calls).toBe("yarn --version yarn config get nodeLinker yarn test");
    expect(run(yarnProject(), "4.9.1", "pnp")).toEqual({
      result: {
        reason: "Sniff runs Yarn test scripts natively only with the node-modules linker, not pnp",
      },
      calls: "yarn --version yarn config get nodeLinker",
    });
    expect(run(yarnProject(), "4.9.1", "pnpm").result).toEqual({
      reason: "Sniff runs Yarn test scripts natively only with the node-modules linker, not pnpm",
    });
    expect(run(yarnProject(), "4.9.1", "").result).toEqual({
      reason: "Sniff could not determine the project's Yarn linker",
    });
    expect(run(yarnProject(), "warning: something").result).toEqual({
      reason: "Sniff could not determine the project's Yarn version",
    });
    const classic = run(yarnProject(), "1.22.22");
    expect(classic.result).toMatchObject(ran);
    expect(classic.calls).toBe("yarn --version yarn test");
    for (const root of [
      yarnProject({ ".pnp.cjs": "" }),
      yarnProject({}, { installConfig: { pnp: true } }),
    ])
      expect(run(root, "1.22.22").result).toEqual({
        reason: "Sniff runs Yarn test scripts natively only with the node-modules linker, not pnp",
      });

    const bunRoot = project();
    rmSync(path.join(bunRoot, "package-lock.json"));
    writeFileSync(path.join(bunRoot, "bun.lock"), "{}");
    const bun = run(bunRoot, "");
    expect(bun.result).toMatchObject(ran);
    expect(bun.calls).toBe("bun run test");
  }, 120_000);

  it("only runs package managers it knows", () => {
    for (const declared of ["constructor@1.0.0", "toString@1.0.0", "deno@2.0.0"]) {
      const root = project();
      rmSync(path.join(root, "package-lock.json"));
      const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
      writeFileSync(
        path.join(root, "package.json"),
        JSON.stringify({ ...pkg, packageManager: declared }),
      );
      expect(native(root, [])).toEqual({
        reason: `Sniff does not run ${declared.split("@")[0]} test scripts natively`,
      });
    }
  }, 60_000);

  it("refuses a Mocha run whose load batch was rejected", () => {
    const root = mochaProject();
    const empty = { tests: [], passes: [], pending: [], failures: [] };
    expect(
      withEnv(
        {
          FAKE_MOCHA: JSON.stringify(empty),
          FAKE_EXIT: "1",
          FAKE_LOG: JSON.stringify({ event: "load-error", pid: "PID" }).replace('"PID"', "PID"),
        },
        () => runNativeTests({ root, cwd: root, runner: "mocha" }),
      ),
    ).toEqual({
      reason: "a mocha run started by the project's test command could not load its test files",
    });
  }, 60_000);

  it("reads Mocha's JSON report and treats hook failures as file errors", () => {
    const root = mochaProject();
    const file = path.join(root, "test", "a.js");
    const entry = (fullTitle: string, currentRetry = 0) => ({
      fullTitle,
      file,
      currentRetry,
      err: {},
    });
    const mocha = (data: object, exit = "0") =>
      withEnv({ FAKE_MOCHA: JSON.stringify(data), FAKE_EXIT: exit }, () =>
        runNativeTests({ root, cwd: root, runner: "mocha" }),
      );
    const tests = [entry("s one"), entry("s one"), entry("s two"), entry("s three")];
    const observed = (status: string, title: string) => ({
      file: "test/a.js",
      identity: JSON.stringify([title]),
      status,
      line: null,
      assertions: null,
    });
    expect(
      mocha(
        {
          tests,
          passes: [entry("s one"), entry("s one")],
          pending: [entry("s two")],
          failures: [entry("s three")],
        },
        "1",
      ),
    ).toEqual({
      tests: [
        observed("passed", "s one"),
        observed("passed", "s one"),
        observed("skipped", "s two"),
        observed("failed", "s three"),
      ],
      files: new Map([["test/a.js", 1]]),
      fileErrors: new Set(),
      failed: true,
      exit: 1,
    });
    const hook = mocha(
      {
        tests: [entry("s one")],
        passes: [entry("s one")],
        pending: [],
        failures: [entry('s "after each" hook for "one"')],
      },
      "1",
    );
    expect(hook).toMatchObject({ fileErrors: new Set(["test/a.js"]), failed: true });
    expect(
      mocha(
        {
          tests: [],
          passes: [],
          pending: [],
          failures: [{ fullTitle: "root hook", currentRetry: 0, err: {} }],
        },
        "1",
      ),
    ).toEqual({
      reason: "a mocha run started by the project's test command wrote an invalid report",
    });
    expect(
      mocha({ tests: [entry("s one", 1)], passes: [entry("s one", 1)], pending: [], failures: [] }),
    ).toEqual({ reason: "a mocha run started by the project's test command retried a test" });
  }, 60_000);

  it("keeps the command's output and witness evidence only when diagnostics are requested", () => {
    const root = project();
    const diagnostics = path.join(temp("sniff-witness-diagnostics-"), "run");
    const result = withEnv({ FAKE_TESTS: "[]", FAKE_EXIT: "0" }, () =>
      runNativeTests({ root, cwd: root, runner: "jest", diagnostics }),
    );
    expect(result).toMatchObject({ exit: 0 });
    expect(readFileSync(path.join(diagnostics, "stdout.log"), "utf8")).toContain("--outputFile=");
    expect(readdirSync(path.join(diagnostics, "witness")).sort()).toEqual([
      expect.stringMatching(/^jest-\d+\.json$/),
      "witness.log",
    ]);
    expect(JSON.parse(readFileSync(path.join(diagnostics, "command.json"), "utf8"))).toMatchObject({
      command: "npm test",
      status: 0,
      signal: null,
      error: null,
    });
  }, 60_000);

  it("keeps only expected, regular, size-limited files from the witness directory", () => {
    const root = project("29.7.0", "node extra.cjs && node node_modules/jest/bin/jest.js");
    const secret = path.join(temp("sniff-witness-secret-"), "secret.txt");
    writeFileSync(secret, "secret\n");
    writeFileSync(
      path.join(root, "extra.cjs"),
      [
        'const fs = require("node:fs");',
        'const path = require("node:path");',
        "const dir = process.env.SNIFF_WITNESS_DIR;",
        'fs.writeFileSync(path.join(dir, "notes.txt"), "unexpected");',
        'fs.writeFileSync(path.join(dir, "jest-1.json"), Buffer.alloc(16 * 1024 * 1024 + 1));',
        `if (process.platform !== "win32") fs.symlinkSync(${JSON.stringify(secret)}, path.join(dir, "jest-2.json"));`,
        'fs.mkdirSync(path.join(dir, "jest-3.json"));',
        "",
      ].join("\n"),
    );
    const diagnostics = path.join(temp("sniff-witness-diagnostics-"), "run");
    const result = withEnv({ FAKE_TESTS: "[]", FAKE_EXIT: "0" }, () =>
      runNativeTests({ root, cwd: root, runner: "jest", diagnostics }),
    );
    expect(result).toEqual({
      reason: "the witness directory holds a report Sniff did not request",
    });
    expect(readdirSync(path.join(diagnostics, "witness")).sort()).toEqual([
      expect.stringMatching(/^jest-\d{2,}\.json$/),
      "witness.log",
    ]);
  }, 60_000);

  it("runs pnpm without its pre-run dependency install", () => {
    const root = project();
    rmSync(path.join(root, "package-lock.json"));
    writeFileSync(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    const bin = temp("sniff-witness-bin-");
    const log = path.join(bin, "env.log");
    writeFileSync(
      path.join(bin, "pnpm"),
      '#!/bin/sh\necho "$pnpm_config_verify_deps_before_run" > "$SHIM_LOG"\nexec node node_modules/jest/bin/jest.js\n',
      { mode: 0o755 },
    );
    writeFileSync(
      path.join(bin, "pnpm.cmd"),
      '@echo %pnpm_config_verify_deps_before_run%> "%SHIM_LOG%"\r\n@node node_modules\\jest\\bin\\jest.js\r\n',
    );
    const result = native(root, [report(root, "a.test.js", [passing("one", 2)])], {
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
      SHIM_LOG: log,
    });
    expect(result).toMatchObject({ files: new Map([["a.test.js", 1]]), exit: 0 });
    expect(readFileSync(log, "utf8").trim()).toBe("false");
  }, 60_000);
});

describe("native comparison", () => {
  const census = (
    status: AnyCensusCase["status"],
    line: number | null = 2,
    assertions: number | null = 1,
    title = "one",
  ): AnyCensusCase => ({
    file: "a.test.js",
    name: `suite ${title}`,
    identity: JSON.stringify(["suite", title]),
    status,
    assertions,
    line,
  });
  const observed = (tests: AnyCensusCase[], overrides: Partial<NativeObservation> = {}) => ({
    tests: tests.map(({ file, identity, status, line, assertions }) => ({
      file,
      identity: identity as string,
      status,
      line,
      assertions,
    })),
    files: new Map([["a.test.js", 1]]),
    fileErrors: new Set<string>(),
    failed: tests.some((test) => test.status === "failed"),
    exit: tests.some((test) => test.status === "failed") ? 1 : 0,
    ...overrides,
  });

  it("accepts an exact match, including duplicate titles told apart by line", () => {
    const ours = [census("passed", 2), census("skipped", 3)];
    expect(compareNative(["a.test.js"], ours, observed(ours))).toBeNull();
    const failing = [census("failed", 2, null)];
    expect(compareNative(["a.test.js"], failing, observed(failing))).toBeNull();
  });

  it("accepts a test-free Mocha file only with native evidence that it loaded exactly once", () => {
    const ours = [census("passed")];
    const files = ["setup.js", "a.test.js"];
    const missing = "did not run 1 selected test file exactly once";
    expect(compareNative(files, ours, observed(ours))).toContain(missing);
    for (const count of [0, 2])
      expect(
        compareNative(files, ours, observed(ours, { loaded: new Map([["setup.js", count]]) })),
      ).toContain(missing);
    expect(
      compareNative(files, ours, observed(ours, { loaded: new Map([["setup.js", 1]]) })),
    ).toBeNull();
    expect(
      compareNative(
        ["setup.js", "a.test.js"],
        ours,
        observed([...ours, { ...census("passed"), file: "setup.js" }], {
          files: new Map([
            ["a.test.js", 1],
            ["setup.js", 1],
          ]),
        }),
      ),
    ).toBe(
      "1 test in setup.js ran differently under the project's test command than in Sniff's census",
    );
  });

  it("refuses status, line and count differences", () => {
    expect(compareNative(["a.test.js"], [census("passed")], observed([census("skipped")]))).toBe(
      "1 test in a.test.js ran differently under the project's test command than in Sniff's census",
    );
    expect(
      compareNative(
        ["a.test.js"],
        [census("passed", 2), census("skipped", 3)],
        observed([census("skipped", 2), census("passed", 3)]),
      ),
    ).toContain("ran differently");
    expect(
      compareNative(["a.test.js"], [census("passed", 2, 2)], observed([census("passed", 2, 1)])),
    ).toBe(
      "1 test in a.test.js counted different assertions under the project's test command than in Sniff's census",
    );
    expect(
      compareNative(
        ["a.test.js"],
        [census("passed", null, 2)],
        observed([census("passed", 2, null)]),
      ),
    ).toBeNull();
    expect(
      compareNative(
        ["a.test.js"],
        [census("passed")],
        observed([census("passed"), census("passed", 4, 1, "two")]),
      ),
    ).toContain("ran differently");
  });

  it("compares counts of repeated titles by line and refuses ambiguous repeats", () => {
    const twins = (first: number | null, second: number | null, lines = [2, 3] as const) => [
      census("passed", lines[0], first),
      census("passed", lines[1], second),
    ];
    expect(compareNative(["a.test.js"], twins(1, 2), observed(twins(1, 2)))).toBeNull();
    expect(compareNative(["a.test.js"], twins(1, 2), observed(twins(1, 3)))).toBe(
      "1 test in a.test.js counted different assertions under the project's test command than in Sniff's census",
    );
    expect(compareNative(["a.test.js"], twins(1, 2), observed(twins(2, 1)))).toContain(
      "counted different assertions",
    );
    const unlined = (first: number | null, second: number | null) =>
      twins(first, second, [null, null] as unknown as readonly [2, 3]);
    expect(compareNative(["a.test.js"], unlined(1, 1), observed(unlined(1, 1)))).toBeNull();
    expect(compareNative(["a.test.js"], unlined(1, 2), observed(unlined(1, 2)))).toBe(
      "1 repeated test title in a.test.js could not be matched unambiguously between the project's test command and Sniff's census",
    );
    const mixed = [census("passed", null), census("failed", null, null)];
    expect(compareNative(["a.test.js"], mixed, observed(mixed))).toContain(
      "could not be matched unambiguously",
    );
  });

  it("pairs class-validator's repeated titles when only the native side reports counts", () => {
    const loop = (line: number, title: string, counts: (number | null)[]) =>
      counts.map((count) => census("passed", line, count, title));
    const invalid = [6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7];
    const errors = [30, 30, 30, 30, 35, 35, 35, 35, 35, 35, 35, 35, 35];
    const masked = (counts: number[]) => counts.map(() => null);
    const ours = [
      census("passed", 3176, null, "should return error object with proper data"),
      census("passed", 3181, null, "should return error object with proper data"),
      ...loop(3445, "should fail if validator.validate said that its invalid", masked(invalid)),
      ...loop(3454, "should return error object with proper data", masked(errors)),
    ];
    const theirs = [
      census("passed", 3176, 10, "should return error object with proper data"),
      census("passed", 3181, 10, "should return error object with proper data"),
      ...loop(3445, "should fail if validator.validate said that its invalid", invalid),
      ...loop(3454, "should return error object with proper data", errors),
    ];
    expect(compareNative(["a.test.js"], ours, observed(theirs))).toBeNull();
    const counted = loop(3445, "invalid", invalid);
    expect(compareNative(["a.test.js"], counted, observed(counted))).toContain(
      "1 repeated test title in a.test.js could not be matched unambiguously",
    );
    const partly = loop(3445, "invalid", [6, ...masked(invalid).slice(1)]);
    expect(
      compareNative(["a.test.js"], partly, observed(loop(3445, "invalid", invalid))),
    ).toContain("could not be matched unambiguously");
  });
  it("refuses missing, repeated or broken files and unexplained command failures", () => {
    const ours = [census("passed")];
    expect(compareNative(["a.test.js"], ours, observed(ours, { files: new Map() }))).toContain(
      "did not run 1 selected test file exactly once",
    );
    expect(
      compareNative(["a.test.js"], ours, observed(ours, { files: new Map([["a.test.js", 2]]) })),
    ).toContain("exactly once");
    expect(
      compareNative(["a.test.js"], ours, observed(ours, { fileErrors: new Set(["a.test.js"]) })),
    ).toBe("the project's test command could not run a.test.js");
    expect(compareNative(["a.test.js"], ours, observed(ours, { exit: 1 }))).toBe(
      "the project's test command failed outside the test runs Sniff observed",
    );
  });
});

describe("witnessed test scripts", () => {
  const YARN_ONE_LOCK =
    "# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n";
  const installed = (files: Record<string, string> = {}, bins = ["jest", "vitest", "mocha"]) => {
    const root = temp("sniff-witness-bins-");
    mkdirSync(path.join(root, "node_modules", ".bin"), { recursive: true });
    for (const bin of bins) writeFileSync(path.join(root, "node_modules", ".bin", bin), "");
    for (const [name, text] of Object.entries({ "yarn.lock": YARN_ONE_LOCK, ...files })) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    }
    return root;
  };
  const resolve = (scripts: Record<string, string>, equivalence: "auto" | "native" | "off") =>
    resolveTestScript(scripts, equivalence, installed());

  it("keeps bare scripts modeled unless native equivalence is requested", () => {
    expect(resolve({ test: "vitest run" }, "auto")).toEqual({ runner: "vitest", projects: [] });
    expect(resolve({ test: "vitest run" }, "native")).toEqual({
      runner: "vitest",
      projects: [],
      witness: true,
    });
  });

  it.each([
    [{ test: "oxlint . && vitest run" }],
    [{ test: "eslint . && vitest run --config vitest.config.ts" }],
    [{ test: "npm run unit", unit: "vitest run" }],
    [{ test: "pnpm unit", unit: "jest --ci" }],
    [{ test: "pnpm run /^test:.*/", "test:lint": "eslint .", "test:spec": "vitest run" }],
    [{ test: "run-s lint test:*", lint: "eslint .", "test:unit": "jest" }],
    [{ test: "jest", pretest: "npm run build", build: "tsc" }],
    [{ test: "cross-env TZ=UTC jest" }],
    [{ test: "TZ=UTC jest" }],
    [{ test: "npx jest" }],
    [{ test: "npm exec -- jest" }],
    [{ test: "node ./build.cjs && jest" }],
    [{ test: "c8 mocha" }],
    [{ test: "c8 --reporter=lcov -r text --all --lines 90 mocha" }],
    [{ test: "c8 --check-coverage true jest --ci" }],
    [{ test: "nyc --reporter=html --require @babel/register vitest run" }],
    [{ test: "nyc -s -a --no-clean mocha" }],
    [{ test: "nyc npm run unit", unit: "jest" }],
    [{ test: "vitest run && c8 report" }],
    [{ test: "c8 npm exec -- mocha" }],
    [{ test: "npm exec --yes -- mocha" }],
    [{ test: "npx -y mocha" }],
    [{ test: "bunx --no-install mocha" }],
    [{ test: "nyc npm exec -- mocha" }],
  ])("witnesses %j", (scripts) => {
    expect(resolve(scripts, "off")).toHaveProperty("reason");
    expect(resolve(scripts, "auto")).toMatchObject({ witness: true });
  });

  it("leaves Mocha's arguments to Mocha's parser and names command-line --require modules", () => {
    expect(
      resolve(
        {
          test: "c8 npx mocha --config .mocharc.yml -r ./setup.cjs --file test/setup.js 'test/**/*.spec.js'",
        },
        "auto",
      ),
    ).toEqual({
      runner: "mocha",
      projects: [],
      args: [
        "--config",
        ".mocharc.yml",
        "-r",
        "./setup.cjs",
        "--file",
        "test/setup.js",
        "test/**/*.spec.js",
      ],
      requires: ["./setup.cjs"],
      witness: true,
    });
    expect(resolve({ test: "mocha --sort -r ./init.cjs false" }, "auto")).toEqual({
      runner: "mocha",
      projects: [],
      args: ["--sort", "-r", "./init.cjs", "false"],
      requires: ["./init.cjs"],
      witness: true,
    });
    for (const [test, args] of [
      ["mocha -r=./setup.cjs", ["-r=./setup.cjs"]],
      ["mocha -r -x", ["-r", "-x"]],
      ["mocha -- -r ./setup.cjs", ["--", "-r", "./setup.cjs"]],
    ] as const)
      expect(resolve({ test }, "auto")).toEqual({ runner: "mocha", projects: [], args });
  });

  it.each([
    "c8 mocha test/*.js",
    "nyc npx mocha -r ./setup.cjs test/*.js",
    "cross-env TZ=UTC npm exec -- mocha test/*.js",
    "yarn exec mocha test/*.js",
  ])("keeps refusing the unquoted glob in `%s` through launchers", (test) => {
    expect(resolve({ test }, "auto")).toEqual({
      reason:
        "The test script passes an unquoted glob to mocha, which shells expand differently; quote it so Mocha expands it.",
    });
  });

  it("finds the command a coverage wrapper runs and the modules Mocha requires", () => {
    expect(resolve({ test: "c8 -r lcov jest --ci" }, "auto")).toEqual({
      runner: "jest",
      ci: true,
      projects: [],
      witness: true,
    });
    expect(
      resolve({ test: "nyc -r text mocha -r ts-node/register --require=./setup.cjs" }, "auto"),
    ).toEqual({
      runner: "mocha",
      projects: [],
      args: ["-r", "ts-node/register", "--require=./setup.cjs"],
      requires: ["ts-node/register", "./setup.cjs"],
      witness: true,
    });
    for (const test of ["npm exec -- mocha -r ./setup.cjs", "c8 npm exec -- mocha -r ./setup.cjs"])
      expect(resolve({ test }, "auto")).toEqual({
        runner: "mocha",
        projects: [],
        args: ["-r", "./setup.cjs"],
        requires: ["./setup.cjs"],
        witness: true,
      });
    expect(resolve({ test: "mocha -r ./setup.cjs" }, "off")).toEqual({
      runner: "mocha",
      projects: [],
      args: ["-r", "./setup.cjs"],
    });
    expect(resolve({ test: "mocha --require ./setup.cjs" }, "auto")).toEqual({
      runner: "mocha",
      projects: [],
      args: ["--require", "./setup.cjs"],
      requires: ["./setup.cjs"],
      witness: true,
    });
    expect(resolve({ test: "mocha --require ./setup.cjs" }, "native")).toEqual({
      runner: "mocha",
      projects: [],
      args: ["--require", "./setup.cjs"],
      requires: ["./setup.cjs"],
      witness: true,
    });
    expect(resolve({ test: "c8 mocha" }, "off")).toEqual({
      reason:
        "The test script runs `c8 mocha`, which Sniff cannot classify as a test run or a non-test step.",
    });
  });

  it.each([
    ["npx", "npx -w a mocha", "npx -w a mocha"],
    ["npm exec --", "npm exec --workspaces -- mocha", "npm exec --workspaces -- mocha"],
    ["npm x --", "npm x -w a -- mocha", "npm x -w a -- mocha"],
    ["bunx", "bunx --filter a mocha", "bunx --filter a mocha"],
    ["pnpm exec", "pnpm exec -r mocha", "pnpm exec -r mocha"],
    ["yarn exec", "yarn -w exec mocha", "yarn -w exec mocha"],
    ["yarnpkg exec", "yarnpkg -w exec mocha", "yarnpkg -w exec mocha"],
    ["cross-env TZ=UTC", "cross-env TZ=UTC pnpm --filter a mocha", "pnpm --filter a mocha"],
    ["npx npm exec --", "npx npm exec -w a -- mocha", "npm exec -w a -- mocha"],
  ])(
    "passes the child's arguments through `%s` and refuses its own scope flags",
    (launcher, scope, refused) => {
      for (const flag of ["-r", "--require"])
        expect(resolve({ test: `${launcher} mocha ${flag} ./setup.cjs` }, "auto")).toEqual({
          runner: "mocha",
          projects: [],
          args: [flag, "./setup.cjs"],
          requires: ["./setup.cjs"],
          witness: true,
        });
      const refusal = (command: string) => ({
        reason: `The test script runs \`${command}\` in another package or directory.`,
      });
      expect(resolve({ test: scope }, "auto")).toEqual(refusal(refused));
      expect(resolve({ test: `${launcher} pnpm -r test` }, "auto")).toEqual(
        refusal("pnpm -r test"),
      );
    },
  );

  it.each([
    ["npm exec mocha", "npm exec"],
    ["npm exec --yes false -- mocha", "npm exec"],
    ["npm exec -y=true -- mocha", "npm exec"],
    ["npm x --package=mocha -- mocha", "npm x"],
    ["npx --yes false mocha", "npx"],
    ["npx --package mocha mocha", "npx"],
    ["bunx --bun mocha", "bunx"],
    ["bunx -p mocha mocha", "bunx"],
  ])("refuses `%s`, whose launcher arguments Sniff can't parse", (test, launcher) => {
    expect(resolve({ test }, "auto")).toEqual({
      reason: `The test script runs \`${test}\` with ${launcher} arguments Sniff can't parse unambiguously.`,
    });
  });

  describe("pnpm and Yarn binary shorthand", () => {
    const at = (cwd: string | undefined, scripts: Record<string, string>) =>
      resolveTestScript(scripts, "auto", cwd);
    const refused = (test: string, manager: string, word: string) => ({
      reason: `The test script runs \`${test}\`, which ${manager} can resolve to a built-in command or a workspace script before a binary; use \`${manager} exec ${word}\`.`,
    });

    it("resolves `yarn jest` and `pnpm vitest` to the installed binary", () => {
      const root = installed();
      expect(at(root, { test: "yarn jest --ci" })).toEqual({
        runner: "jest",
        ci: true,
        projects: [],
        witness: true,
      });
      expect(at(root, { test: "pnpm vitest run" })).toEqual({
        runner: "vitest",
        projects: [],
        witness: true,
      });
      expect(at(root, { test: "yarnpkg mocha -r ./setup.cjs" })).toEqual({
        runner: "mocha",
        projects: [],
        args: ["-r", "./setup.cjs"],
        requires: ["./setup.cjs"],
        witness: true,
      });
    });

    it("refuses built-in commands even when a binary has the same name", () => {
      const root = installed({}, ["workspaces", "install", "test", "run", "catalog"]);
      expect(at(root, { test: "yarn workspaces" })).toEqual(
        refused("yarn workspaces", "yarn", "workspaces"),
      );
      expect(at(root, { test: "pnpm install" })).toEqual(
        refused("pnpm install", "pnpm", "install"),
      );
      expect(at(root, { test: "pnpm catalog" })).toEqual(
        refused("pnpm catalog", "pnpm", "catalog"),
      );
      expect(at(root, { test: "yarn run jest" })).toEqual({
        reason: "The test script runs the script `jest`, which is not defined.",
      });
      expect(at(root, { test: "pnpm test" })).toEqual({
        reason: "The test script runs the script `test` recursively.",
      });
    });

    it("runs a package script rather than a binary with the same name", () => {
      expect(at(installed(), { test: "yarn jest", jest: "vitest run" })).toEqual({
        runner: "vitest",
        projects: [],
        witness: true,
      });
    });

    it("runs a built-in command rather than a script with the same name", () => {
      const scripts = { info: "jest", start: "jest" };
      for (const test of ["yarn info", "yarnpkg info", "pnpm info"]) {
        const manager = test.split(" ")[0];
        expect(at(installed(), { test, ...scripts })).toEqual({
          reason: `The test script runs \`${test}\`, which ${manager} dispatches to its built-in \`info\` command rather than a script.`,
        });
      }
      for (const test of ["yarn run info", "pnpm run info", "pnpm start", "yarn start"])
        expect(at(installed(), { test, ...scripts })).toMatchObject({
          runner: "jest",
          witness: true,
        });
    });

    it("refuses Yarn colon names and unproven binaries", () => {
      const yarn = (cwd: string | undefined, word = "jest") =>
        expect(at(cwd, { test: `yarn ${word}` })).toEqual(refused(`yarn ${word}`, "yarn", word));
      yarn(installed(), "test:unit");
      yarn(installed({}, []));
      yarn(undefined);
    });

    it("accepts `yarn <bin>` only in a project pinned to Yarn 1", () => {
      const berry = (cwd: string) =>
        expect(at(cwd, { test: "yarn jest" })).toEqual({
          reason:
            "The test script runs `yarn jest`, which Yarn 2 and later resolve from their install state rather than node_modules/.bin, and the project isn't pinned to Yarn 1; use `yarn exec jest`.",
        });
      const nested = installed({
        ".yarnrc.yml": "nodeLinker: node-modules\n",
        "packages/a/package.json": "{}",
        "packages/a/node_modules/.bin/jest": "",
      });
      for (const cwd of [
        installed({ ".yarnrc.yml": "nodeLinker: node-modules\n" }),
        installed({ "yarn.lock": "__metadata:\n  version: 8\n  cacheKey: 10\n" }),
        installed({ "package.json": JSON.stringify({ packageManager: "yarn@4.19.0" }) }),
        installed({ "yarn.lock": "" }),
        path.join(nested, "packages", "a"),
      ]) {
        berry(cwd);
        expect(at(cwd, { test: "pnpm jest" })).toMatchObject({ runner: "jest", witness: true });
      }
      const pinned = installed({
        "yarn.lock": "",
        "package.json": JSON.stringify({ packageManager: "yarn@1.22.22" }),
      });
      expect(at(pinned, { test: "yarn jest" })).toMatchObject({ runner: "jest", witness: true });
    });
  });

  it.each(["pnpx", "pnpm dlx", "yarn dlx", "yarnpkg dlx"])(
    "refuses `%s`, which downloads the runner",
    (launcher) => {
      const test = `${launcher} mocha -r ./setup.cjs`;
      expect(resolve({ test }, "auto")).toEqual({
        reason: `The test script runs \`${test}\`, which downloads a package instead of running the installed one.`,
      });
    },
  );

  it("returns the census leaf's options", () => {
    expect(
      resolve({ test: "npm run unit", unit: "vitest run --config a.ts --project x" }, "auto"),
    ).toEqual({
      runner: "vitest",
      config: "a.ts",
      projects: ["x"],
      witness: true,
    });
  });

  it.each([
    [{ test: "vitest run && jest" }, "runs the test runner more than once"],
    [{ test: "npm run a", a: "npm run b", b: "npm run a" }, "runs the script `a` recursively"],
    [{ test: "pnpm -r test" }, "runs `pnpm -r test` in another package or directory"],
    [
      { test: "npm run unit -- --coverage", unit: "jest" },
      "runs `npm run unit -- --coverage`, whose script selection Sniff cannot resolve",
    ],
    [
      { test: "nx run-many -t test" },
      "runs no Vitest, Jest or Mocha command that Sniff can identify",
    ],
    [{ test: "vp test" }, "runs `vp test`, which Sniff's census does not support"],
    [
      { test: "vitest run src/a.test.ts" },
      "passes `src/a.test.ts` to vitest, which filters the tests it runs",
    ],
    [{ test: "jest --watch" }, "passes `--watch` to jest, which Sniff cannot preserve"],
    [
      { test: "./node_modules/jest/bin/jest.js" },
      "runs no Vitest, Jest or Mocha command that Sniff can identify",
    ],
    [{ test: "npm run missing" }, "runs the script `missing`, which is not defined"],
    [
      { test: "c8 -r mocha mocha" },
      "runs `c8 -r mocha mocha`, whose command Sniff cannot tell from c8's options",
    ],
    [{ test: "nyc -sa mocha" }, "passes `-sa` to nyc, which Sniff cannot interpret"],
    [{ test: "c8 --reporter" }, "passes `--reporter` to c8 without a value"],
    [{ test: "nyc --all" }, "runs `nyc` without a command"],
    [{ test: "c8 report" }, "runs no Vitest, Jest or Mocha command that Sniff can identify"],
    [{ test: "c8 -- mocha" }, "forwards arguments through `c8`"],
    [{ test: "c8 pnpm -r test" }, "runs `pnpm -r test` in another package or directory"],
    [{ test: "npm exec -- pnpm -r test" }, "runs `pnpm -r test` in another package or directory"],
    [
      { test: "npm exec -w a -- mocha -r ./setup.cjs" },
      "runs `npm exec -w a -- mocha -r ./setup.cjs` in another package or directory",
    ],
    [
      { test: "jest && yarn jest --config b.js", pretest: "yarn build", build: "tsup" },
      "runs the test runner more than once",
    ],
  ])("keeps refusing %j with the witnessed reason", (scripts, reason) => {
    expect(resolve(scripts, "off")).toHaveProperty("reason");
    expect(resolve(scripts, "auto")).toEqual({ reason: `The test script ${reason}.` });
    expect(resolve(scripts, "native")).toEqual(resolve(scripts, "auto"));
  });

  it("keeps the off-mode reason for scripts the witness would expand", () => {
    const scripts = { test: "jest && yarn jest --config b.js", pretest: "yarn build" };
    expect(resolve(scripts, "off")).toEqual({
      reason: "The test script has a `pretest` lifecycle script, which Sniff cannot verify.",
    });
  });
});
