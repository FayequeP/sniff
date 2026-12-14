const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const input = JSON.parse(process.env.SNIFF_MOCHA_CENSUS);
const Mocha = require(input.runner);
const wanted = new Set(input.wanted);
const controls = new Set(input.controls ?? []);
const files = new Set([...(input.files ?? []), ...controls]);
const cases = new Map();
const focused = [];
let loaded = [];
let incomplete = false;
let finished = false;
let mutationSafe = true;

function identity(item, type) {
  const title = item.titlePath();
  if (!Array.isArray(title) || title.some((part) => typeof part !== "string")) {
    throw new Error("Invalid Mocha title path");
  }
  return {
    file: item.file,
    name: title.join(" > "),
    identity: JSON.stringify(type ? [type, title] : title),
    line: null,
  };
}

function collect(suite) {
  if (!Array.isArray(suite.tests) || !Array.isArray(suite.suites)) {
    throw new Error("Invalid Mocha suite");
  }
  for (const test of suite.tests) {
    const entry = identity(test);
    if (!files.has(entry.file)) throw new Error("Invalid Mocha test file");
    cases.set(test, { ...entry, status: null, assertions: null, ended: false });
  }
  for (const test of suite._onlyTests) focused.push(identity(test, "test"));
  for (const child of suite._onlySuites) focused.push(identity(child, "suite"));
  for (const child of suite.suites) collect(child);
}

function write(state, reason) {
  writeFileSync(
    input.output,
    JSON.stringify({
      tests: [...cases.values()]
        .filter((test) => wanted.has(test.file) && test.status !== null && test.ended)
        .map(({ ended, ...test }) => test),
      controls: [...cases.values()]
        .filter((test) => controls.has(test.file) && test.status !== null && test.ended)
        .map(({ ended, ...test }) => test),
      focused,
      loaded,
      mutationSafe,
      state,
      reason,
    }),
  );
}

async function main() {
  const events = Mocha.Runner.constants;
  class Reporter {
    constructor(runner) {
      const observe = (test, status) => {
        const entry = cases.get(test);
        if (!entry || entry.status !== null) incomplete = true;
        else entry.status = status;
      };
      runner.on(events.EVENT_TEST_PASS, (test) => observe(test, "passed"));
      runner.on(events.EVENT_TEST_PENDING, (test) => observe(test, "skipped"));
      runner.on(events.EVENT_TEST_FAIL, (test) => {
        if (test.type === "test") observe(test, "failed");
        else incomplete = true;
      });
      runner.on(events.EVENT_TEST_RETRY, () => {
        incomplete = true;
      });
      runner.on(events.EVENT_TEST_END, (test) => {
        const entry = cases.get(test);
        if (!entry || entry.ended) incomplete = true;
        else entry.ended = true;
      });
      runner.on(events.EVENT_RUN_END, () => {
        finished = true;
      });
    }
  }
  const mocha = new Mocha({ ...input.options, reporter: Reporter });
  mocha.cleanReferencesAfterRun(false);
  for (const file of [...input.files, ...controls]) mocha.addFile(file);
  try {
    await mocha.loadFilesAsync();
  } catch {
    write("unverified", "Mocha could not load the selected files");
    return;
  }
  loaded = mocha.files.filter((file) => !controls.has(file));
  collect(mocha.suite);
  const seen = new Set();
  const fullTitles = new Set();
  for (const [test, entry] of cases) {
    const key = JSON.stringify([entry.file, entry.identity]);
    if (seen.has(key)) incomplete = true;
    seen.add(key);
    const fullTitle = test.fullTitle();
    if (fullTitles.has(fullTitle)) mutationSafe = false;
    fullTitles.add(fullTitle);
  }
  if (!cases.size) incomplete = true;
  if (focused.some((item) => !files.has(item.file))) incomplete = true;
  if (mocha.suite.hasOnly() || focused.length) {
    write("unverified", "Mocha exclusive tests prevent a complete census");
    return;
  }
  if (incomplete) {
    write("unverified", "Mocha registration was empty or ambiguous");
    return;
  }
  const failures = await new Promise((resolve) => mocha.run(resolve));
  if (process.listenerCount("beforeExit") > 0) incomplete = true;
  const finish = () => {
    const current = new Map(cases);
    cases.clear();
    collect(mocha.suite);
    const changed = [...cases].some(([test, entry]) => {
      const before = current.get(test);
      return (
        !before?.ended ||
        !before.status ||
        before.identity !== entry.identity ||
        before.file !== entry.file
      );
    });
    const complete =
      finished && !incomplete && !focused.length && cases.size === current.size && !changed;
    cases.clear();
    for (const [test, entry] of current) cases.set(test, entry);
    if (!complete) {
      write("unverified", "Mocha did not complete every registered test and hook");
      return;
    }
    const failed = [...cases.values()].some(
      (test) => test.status === "failed" && !controls.has(test.file),
    );
    const anyFailed = [...cases.values()].some((test) => test.status === "failed");
    if (Boolean(failures) !== anyFailed) {
      write("unverified", "Mocha returned inconsistent failure evidence");
      return;
    }
    write(failed ? "failed" : "ok", failed ? "Mocha tests failed" : null);
  };
  if (!input.exit) {
    process.once("beforeExit", finish);
    return;
  }
  finish();
  process.exit(0);
}

const SELECTION = new Set(["spec", "extension", "ignore", "recursive", "sort", "file"]);
const RUN = new Set([
  "ui",
  "timeout",
  "slow",
  "bail",
  "retries",
  "check-leaks",
  "global",
  "async-only",
  "forbid-only",
  "forbid-pending",
  "fail-zero",
]);
const OUTPUT = new Set([
  "reporter",
  "reporter-option",
  "color",
  "no-colors",
  "diff",
  "inline-diffs",
  "full-trace",
  "posix-exit-codes",
  "watch-files",
  "watch-ignore",
  "exit",
  "config",
  "package",
]);
const REFUSED = {
  require: "loads `--require` modules or root hooks, which can change test registration",
  "node-option": "passes Node options",
  grep: "filters tests with `--grep`",
  fgrep: "filters tests with `--fgrep`",
  invert: "inverts a test filter",
  parallel: "runs files in parallel",
  delay: "delays the root suite",
  "dry-run": "skips test execution",
  "allow-uncaught": "changes uncaught error handling",
  watch: "watches files",
  "pass-on-failing-test-suite": "passes failing suites",
  "fail-hook-affected-tests": "changes how hook failures are reported",
};

function select() {
  const { loadOptions } = require(join(input.mochaDir, "lib/cli/options.js"));
  const collectFiles = require(join(input.mochaDir, "lib/cli/collect-files.js"));
  const { types, aliases } = require(join(input.mochaDir, "lib/cli/run-option-metadata.js"));
  const canonical = new Map();
  for (const name of Object.values(types).flat()) {
    canonical.set(name, name);
    canonical.set(
      name.replace(/-([a-z])/g, (_, c) => c.toUpperCase()),
      name,
    );
  }
  for (const [name, list] of Object.entries(aliases))
    for (const alias of list) canonical.set(alias, name);
  const refuse = (reason) => {
    writeFileSync(input.output, JSON.stringify({ reason }));
  };
  const args = loadOptions(input.args);
  let config = [];
  if (input.witness && args.require?.length) {
    const own = loadOptions([...input.args, "--list-reporters"]);
    if (own["list-reporters"] !== true)
      return refuse("passes `--require` with arguments Sniff cannot separate from configuration");
    config = args.require.filter((module) => !(own.require ?? []).includes(module));
  }
  const values = new Map();
  for (const [key, value] of Object.entries(args)) {
    if (key === "_") continue;
    const name = canonical.get(key);
    if (!name || key === "extends")
      return refuse(`passes the option \`${key}\`, which Sniff does not model`);
    if (values.has(name) && JSON.stringify(values.get(name)) !== JSON.stringify(value))
      return refuse(`sets \`${name}\` inconsistently`);
    values.set(name, value);
  }
  for (const [name, value] of values) {
    const set = Array.isArray(value) ? value.length > 0 : value !== undefined && value !== false;
    if (name in REFUSED) {
      if (set && !(name === "require" && input.witness && !config.length))
        return refuse(REFUSED[name]);
    } else if (name === "jobs") {
      if (values.get("parallel")) return refuse(REFUSED.parallel);
    } else if (!SELECTION.has(name) && !RUN.has(name) && !OUTPUT.has(name)) {
      return refuse(`passes the option \`${name}\`, which Sniff does not model`);
    }
  }
  const ui = values.get("ui");
  if (ui !== undefined && !Object.hasOwn(Mocha.interfaces, ui))
    return refuse(`uses the custom interface \`${ui}\``);
  const reporter = values.get("reporter");
  if (reporter !== undefined && !Object.hasOwn(Mocha.reporters, reporter))
    return refuse(`uses the custom reporter \`${reporter}\``);
  const collected = collectFiles({
    ignore: values.get("ignore") ?? [],
    extension: values.get("extension") ?? [],
    file: values.get("file") ?? [],
    recursive: Boolean(values.get("recursive")),
    sort: Boolean(values.get("sort")),
    spec: args._.length ? args._ : ["test"],
  });
  const files = Array.isArray(collected) ? collected : collected.files;
  if (!Array.isArray(collected) && collected.unmatchedFiles.length)
    return refuse("names a `--file` that does not exist");
  const options = {};
  for (const name of RUN) {
    if (values.has(name))
      options[name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = values.get(name);
  }
  writeFileSync(
    input.output,
    JSON.stringify({
      files,
      options,
      exit: Boolean(values.get("exit")),
    }),
  );
}

(input.mode === "select" ? Promise.resolve().then(select) : main()).catch(() => {
  process.exitCode = 1;
});
