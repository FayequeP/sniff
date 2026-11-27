import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createIsolatedVitest } from "./vitest-isolated.mjs";

const input = JSON.parse(process.env.SNIFF_CENSUS_INPUT);
const setup = fileURLToPath(new URL("./vitest-setup.mjs", import.meta.url));
const scratch = dirname(input.output);
const focusMessage = "[Vitest] Unexpected .only modifier.";
let vitest;
let suiteAssertionFailed = false;

function problem(message) {
  throw new Error(message);
}

function assertionError(error) {
  return (
    error &&
    error.name === "AssertionError" &&
    (error.ok === false ||
      error.code === "ERR_ASSERTION" ||
      "actual" in error ||
      "expected" in error)
  );
}

function scanTasks(task, file, tests, parents = []) {
  const isFile = task.filepath === file;
  if (!isFile && typeof task.name !== "string") problem("Unexpected Vitest task");
  const names = isFile ? parents : [...parents, task.name];
  if (task.type === "suite") {
    const errors = task.result?.errors || [];
    const emptyFile =
      task.filepath === file &&
      task.containsTest === false &&
      errors.length === 1 &&
      errors[0].message === `No test suite found in file ${file}`;
    if (errors.length && !emptyFile) {
      const failedSuiteHook = Object.entries(task.result?.hooks || {}).some(
        ([name, state]) => (name === "beforeAll" || name === "afterAll") && state !== "pass",
      );
      if (task.result?.state !== "fail" || !failedSuiteHook || !errors.every(assertionError)) {
        problem("A Vitest suite or hook failed");
      }
      suiteAssertionFailed = true;
    }
    if (!Array.isArray(task.tasks)) problem("Incomplete Vitest task tree");
    for (const child of task.tasks) scanTasks(child, file, tests, names);
    return;
  }
  if (task.type !== "test" || typeof task.fullTestName !== "string") {
    problem("Unexpected Vitest task");
  }
  const result = task.result?.state;
  let status;
  if (task.mode === "todo") status = "todo";
  else if (result === "pass") status = "passed";
  else if (result === "fail") status = "failed";
  else if (task.mode === "skip" || result === "skip" || result === "todo") status = "skipped";
  else problem("Vitest did not finish a collected test");
  const meta = task.meta?.__sniffCensus;
  let assertions = null;
  if (status === "passed" || status === "failed") {
    if (!task.result?.hooks) problem("A Vitest test hook failed");
    if (Object.values(task.result.hooks).some((state) => state !== "pass")) {
      const errors = task.result.errors;
      if (
        status !== "failed" ||
        !Array.isArray(errors) ||
        !errors.length ||
        !errors.every(assertionError)
      ) {
        problem("A Vitest test hook failed");
      }
      tests.push({
        file,
        name: task.fullTestName,
        identity: JSON.stringify(names),
        status,
        assertions: null,
        line: Number.isSafeInteger(task.location?.line) ? task.location.line : null,
        fileUnobservable: false,
        unsafeConcurrent: false,
        concurrent: false,
      });
      return;
    }
    if (status === "passed" && task.fails === true) status = "skipped";
    if (
      status !== "skipped" &&
      meta?.instrumented === true &&
      (meta.assertions === null ||
        (Number.isSafeInteger(meta.assertions) && meta.assertions >= 0)) &&
      meta.matcherInstrumentation &&
      meta.matchersVerified &&
      typeof meta.concurrent === "boolean" &&
      meta.nativeInstrumentation &&
      !meta.nativeAssertion &&
      !meta.unsupportedChaiAssertion &&
      !(meta.concurrent && (!meta.local || meta.unsafeConcurrentExpect))
    ) {
      assertions = meta.assertions;
    }
  }
  tests.push({
    file,
    name: task.fullTestName,
    identity: JSON.stringify(names),
    status,
    assertions,
    line: Number.isSafeInteger(task.location?.line) ? task.location.line : null,
    fileUnobservable:
      meta &&
      (!meta.nativeInstrumentation || meta.nativeAssertion || meta.unattributedChaiAssertion),
    unsafeConcurrent: Boolean(meta?.unsafeConcurrentExpect),
    concurrent: Boolean(meta?.concurrent),
  });
}

function scanFocus(task, file, focused, parents = []) {
  const isFile = task.filepath === file;
  if (!isFile && typeof task.name !== "string") problem("Incomplete Vitest focus collection");
  const names = isFile ? parents : [...parents, task.name];
  const errors = task.result?.errors || [];
  const focusErrors = errors.filter(
    (error) => typeof error.message === "string" && error.message.startsWith(focusMessage),
  );
  if (errors.length !== focusErrors.length) problem("Vitest focus collection failed");
  if (focusErrors.length) {
    if (isFile || (task.type !== "suite" && task.type !== "test"))
      problem("Incomplete Vitest focus collection");
    focused.push({
      file,
      name: typeof task.fullTestName === "string" ? task.fullTestName : null,
      identity: JSON.stringify([task.type, names]),
      line: Number.isSafeInteger(task.location?.line) ? task.location.line : null,
    });
  }
  if (task.type === "suite") {
    if (!Array.isArray(task.tasks)) problem("Incomplete Vitest focus collection");
    for (const child of task.tasks) scanFocus(child, file, focused, names);
  }
}

try {
  vitest = await createIsolatedVitest(input.runner, scratch);
  const unobservableProjects = new Set();
  for (const project of vitest.projects) {
    const config = project.config;
    if (
      config.testNamePattern ||
      config.tagsFilter ||
      config.shard ||
      config.isolate === false ||
      config.sequence?.hooks !== "stack" ||
      (config.sequence?.setupFiles && config.sequence.setupFiles !== "list")
    ) {
      problem("Vitest selection or setup configuration cannot be observed safely");
    }
    const inline = config.server?.deps?.inline;
    if (
      inline === true ||
      (Array.isArray(inline) && inline.length > 0) ||
      config.deps?.optimizer?.ssr?.enabled ||
      config.deps?.optimizer?.client?.enabled
    ) {
      unobservableProjects.add(project);
    }
    config.setupFiles.unshift(setup);
  }
  await vitest.standalone();
  const all = await vitest.globTestSpecifications();
  const wanted = new Set(input.files);
  const specifications = all.filter((spec) => wanted.has(spec.moduleId));
  if (
    specifications.length !== wanted.size ||
    new Set(specifications.map((spec) => spec.moduleId)).size !== wanted.size
  ) {
    problem("Vitest could not uniquely select every requested test file");
  }
  const unobservableFiles = new Set(
    specifications
      .filter((spec) => unobservableProjects.has(spec.project))
      .map((spec) => spec.moduleId),
  );
  const run = await vitest.runTestSpecifications(specifications);
  if (run.unhandledErrors?.length) problem("Vitest reported an unhandled error");
  const files = vitest.state.getFiles();
  if (
    files.length !== wanted.size ||
    new Set(files.map((file) => file.filepath)).size !== wanted.size ||
    files.some((file) => !wanted.has(file.filepath) || typeof file.containsOnly !== "boolean")
  ) {
    problem("Vitest returned incomplete file or focus evidence");
  }
  const tests = [];
  for (const file of files) {
    const start = tests.length;
    scanTasks(file, file.filepath, tests);
    const fileTests = tests.slice(start);
    const fileUnobservable =
      unobservableFiles.has(file.filepath) || fileTests.some((test) => test.fileUnobservable);
    const unsafeConcurrent = fileTests.some((test) => test.unsafeConcurrent);
    for (const test of fileTests) {
      if (fileUnobservable || (unsafeConcurrent && test.concurrent)) test.assertions = null;
      delete test.fileUnobservable;
      delete test.unsafeConcurrent;
      delete test.concurrent;
    }
  }
  const focusedFiles = new Set(
    files.filter((file) => file.containsOnly).map((file) => file.filepath),
  );
  const focused = [];
  if (focusedFiles.size) {
    for (const project of vitest.projects) project.config.allowOnly = false;
    vitest.config.allowOnly = false;
    const collected = await vitest.collectTests(
      specifications.filter((spec) => focusedFiles.has(spec.moduleId)),
    );
    if (collected.unhandledErrors?.length) problem("Vitest focus collection failed");
    const collectedFiles = vitest.state
      .getFiles()
      .filter((file) => focusedFiles.has(file.filepath));
    if (collectedFiles.length !== focusedFiles.size)
      problem("Vitest focus collection was incomplete");
    for (const file of collectedFiles) {
      const start = focused.length;
      scanFocus(file, file.filepath, focused);
      if (focused.length === start) problem("Vitest did not identify the focused task");
    }
  }
  await vitest.close();
  vitest = undefined;
  writeFileSync(input.output, JSON.stringify({ tests, focused, suiteAssertionFailed }));
  process.exitCode = 0;
} catch (error) {
  if (vitest) await vitest.close().catch(() => {});
  writeFileSync(
    input.output,
    JSON.stringify({ error: error instanceof Error ? error.message : "Vitest failed" }),
  );
  process.exitCode = 0;
}
