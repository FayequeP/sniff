const { writeFileSync } = require("node:fs");

const input = JSON.parse(process.env.SNIFF_MOCHA_CENSUS);
const Mocha = require(input.runner);
const wanted = new Set(input.wanted);
const files = new Set(input.files);
const cases = new Map();
const focused = [];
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
      focused,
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
  const mocha = new Mocha({ reporter: Reporter });
  mocha.cleanReferencesAfterRun(false);
  for (const file of input.files) mocha.addFile(file);
  await mocha.loadFilesAsync();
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
  if (
    !cases.size ||
    [...wanted].some((file) => ![...cases.values()].some((test) => test.file === file))
  ) {
    incomplete = true;
  }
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
  process.once("beforeExit", () => {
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
    const failed = [...cases.values()].some((test) => test.status === "failed");
    if (Boolean(failures) !== failed) {
      write("unverified", "Mocha returned inconsistent failure evidence");
      return;
    }
    write(failed ? "failed" : "ok", failed ? "Mocha tests failed" : null);
  });
}

main().catch(() => {
  process.exitCode = 1;
});
