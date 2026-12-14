const { createHash } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { registerHooks } = require("node:module");
const { join } = require("node:path");

let nativeBeforeEnvironment = false;
const preHooks =
  typeof registerHooks === "function"
    ? registerHooks({
        resolve(specifier, context, nextResolve) {
          if (
            /^(?:(?:node:)?assert(?:\/strict)?|chai(?:\/.*)?|should(?:\/.*)?|power-assert(?:\/.*)?|@power-assert\/.*)$/.test(
              specifier,
            )
          ) {
            nativeBeforeEnvironment = true;
          }
          return nextResolve(specifier, context);
        },
      })
    : null;
let loaded;
try {
  loaded = require(process.env.SNIFF_CENSUS_ENVIRONMENT);
} finally {
  preHooks?.deregister();
}
const Base = typeof loaded === "function" ? loaded : loaded.TestEnvironment || loaded.default;

module.exports = class CensusEnvironment extends Base {
  constructor(config, context) {
    let setupObserved = false;
    let nativeAssertion = nativeBeforeEnvironment;
    let activeTest;
    let activeHook;
    const nativeAssertionTests = new Set();
    const observeUnsupported = () => {
      if (activeTest) nativeAssertionTests.add(activeTest);
      else if (activeHook !== "afterAll") nativeAssertion = true;
    };
    const nativeInstrumentation = typeof registerHooks === "function";
    const hooks = nativeInstrumentation
      ? registerHooks({
          resolve(specifier, context, nextResolve) {
            if (/^(?:node:)?assert(?:\/strict)?$/.test(specifier)) {
              const stack = (new Error().stack || "").replaceAll("\\", "/");
              const jestCacheImport =
                stack.includes("/node_modules/signal-exit/") &&
                stack.includes("/node_modules/@jest/transform/");
              const babelPresetImport =
                !activeTest &&
                /\/node_modules\/@babel\/(?:helper-module-imports\/lib\/(?:index|import-injector|import-builder)|helper-module-transforms\/lib\/index|plugin-transform-regenerator\/lib\/(?:index|regenerator\/(?:visit|emit|leap|meta))|plugin-transform-typescript\/lib\/(?:index|enum))\.js$/.test(
                  (context.parentURL || "").replaceAll("\\", "/"),
                ) &&
                ((stack.includes("loadPreset") &&
                  stack.includes("/node_modules/babel-jest/") &&
                  stack.includes("/node_modules/@jest/transform/")) ||
                  stack.includes("/node_modules/@babel/preset-env/") ||
                  stack.includes("/node_modules/@babel/preset-typescript/"));
              if (
                !stack.includes("Runtime.requireInternalModule") &&
                !jestCacheImport &&
                !babelPresetImport
              )
                observeUnsupported();
            }
            return nextResolve(specifier, context);
          },
        })
      : null;
    try {
      super(config, context);
    } catch (error) {
      hooks?.deregister();
      throw error;
    }
    const handler = this.handleTestEvent?.bind(this);
    const teardown = this.teardown.bind(this);
    const file = context.testPath;
    const previousFile = process.env.SNIFF_CENSUS_ACTIVE_FILE;
    const observerKey = Symbol.for("sniff.census.observeUnsupported");
    const previousObserver = globalThis[observerKey];
    globalThis[observerKey] = observeUnsupported;
    process.env.SNIFF_CENSUS_ACTIVE_FILE = file;
    this.global.__sniffCensusObserveAssertions = () => {
      setupObserved = true;
    };
    this.teardown = (...args) => {
      hooks?.deregister();
      if (previousObserver === undefined) delete globalThis[observerKey];
      else globalThis[observerKey] = previousObserver;
      if (previousFile === undefined) delete process.env.SNIFF_CENSUS_ACTIVE_FILE;
      else process.env.SNIFF_CENSUS_ACTIVE_FILE = previousFile;
      return teardown(...args);
    };
    let observation;
    const outcomes = new WeakMap();
    this.handleTestEvent = (event, state) => {
      const observed = event.test && outcomes.get(event.test);
      if (observed && event.name === "test_done")
        observed.outcome = event.test.errors.length ? "failed" : "passed";
      if (observed && event.name === "test_skip") observed.outcome = "skipped";
      if (observed && event.name === "test_todo") observed.outcome = "todo";
      if (event.name === "hook_start") activeHook = event.hook.type;
      if (event.name === "hook_success" || event.name === "hook_failure") activeHook = undefined;
      if (event.name === "test_start") {
        const names = [event.test.name];
        let parent = event.test.parent;
        while (parent && parent.name !== "ROOT_DESCRIBE_BLOCK") {
          names.unshift(parent.name);
          parent = parent.parent;
        }
        activeTest = JSON.stringify(names);
      }
      if (["test_done", "test_skip", "test_todo"].includes(event.name)) activeTest = undefined;
      if (event.name === "run_start") {
        const focused = [];
        const cases = [];
        let concurrent = false;
        let beforeAll = false;
        const visit = (node, parents, insideOnly, insideSkipped) => {
          const names = node.name === "ROOT_DESCRIBE_BLOCK" ? parents : [...parents, node.name];
          const only = node.mode === "only";
          const skipped = insideSkipped || node.mode === "skip";
          if (only && !insideOnly)
            focused.push({
              name: names.join(" "),
              identity: JSON.stringify([node.type === "test" ? "test" : "suite", names]),
            });
          if (node.type === "test") {
            const entry = { identity: JSON.stringify(names), failing: node.failing, outcome: null };
            outcomes.set(node, entry);
            cases.push(entry);
          }
          if (
            node.type === "describeBlock" &&
            !skipped &&
            node.hooks?.some((hook) => hook.type === "beforeAll")
          )
            beforeAll = true;
          if (node.type === "test" && node.concurrent) concurrent = true;
          if (Array.isArray(node.children)) {
            for (const child of node.children) visit(child, names, insideOnly || only, skipped);
          }
        };
        visit(state.rootDescribeBlock, [], false, false);
        observation = {
          file,
          hasFocusedTests: state.hasFocusedTests,
          focused,
          cases,
          concurrent,
          beforeAll,
          hookFailed: false,
          hookAssertionFailures: [],
          suiteAssertionFailed: false,
          afterAllAssertionFailed: false,
        };
      }
      if (event.name === "hook_failure" && observation) {
        const error = event.error;
        const assertion =
          error &&
          typeof error === "object" &&
          ((error.matcherResult && typeof error.matcherResult.pass === "boolean") ||
            (error.name === "AssertionError" &&
              (error.code === "ERR_ASSERTION" ||
                error.showDiff === true ||
                "actual" in error ||
                "expected" in error)));
        if (assertion && event.test && ["beforeEach", "afterEach"].includes(event.hook.type)) {
          const names = [event.test.name];
          let parent = event.test.parent;
          while (parent && parent.name !== "ROOT_DESCRIBE_BLOCK") {
            names.unshift(parent.name);
            parent = parent.parent;
          }
          observation.hookAssertionFailures.push(names.join(" "));
        } else if (
          assertion &&
          event.describeBlock &&
          ["beforeAll", "afterAll"].includes(event.hook.type)
        ) {
          observation.suiteAssertionFailed = true;
          if (event.hook.type === "afterAll") observation.afterAllAssertionFailed = true;
        } else observation.hookFailed = true;
      }
      if (event.name === "run_finish" && observation) {
        observation.nativeAssertion = nativeAssertion;
        observation.nativeAssertionTests = [...nativeAssertionTests];
        observation.nativeInstrumentation = nativeInstrumentation && setupObserved;
        const name = `${createHash("sha256").update(file).digest("hex")}.json`;
        writeFileSync(join(process.env.SNIFF_CENSUS_OUTPUT, name), JSON.stringify(observation));
      }
      return handler?.(event, state);
    };
  }
};
