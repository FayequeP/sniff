import * as nodeModule from "node:module";

const {
  afterAll,
  beforeEach,
  chai,
  expect: globalExpect,
} = await import(process.env.SNIFF_CENSUS_VITEST_API);

const active = new Set();
const activeTests = new Set();
const chaiTests = new Set();
const nativeTests = new Set();
const finishedMetadata = [];
const expectations = new Map();
let unsafeConcurrentExpect = false;
let nativeAssertion = false;
let unattributedNativeAssertion = false;
let unattributedChaiAssertion = false;
let instrumented = false;
const states = globalThis[Symbol.for("matchers-object")];
const state = globalExpect.getState();
const originalWithTest = chai.Assertion.prototype.withTest;
const originalAssert = chai.Assertion.prototype.assert;
const matcherInstrumentation =
  typeof originalWithTest === "function" && typeof originalAssert === "function";
let instrumentedWithTest;
let instrumentedAssert;
if (matcherInstrumentation) {
  instrumentedWithTest = function (task, ...args) {
    const result = originalWithTest.call(this, task, ...args);
    const record = { matches: 0, assertion: this };
    chai.util.flag(this, "__sniffCensus", record);
    if (expectations.has(task.id)) expectations.get(task.id).push(record);
    return result;
  };
  instrumentedAssert = function (...args) {
    const record = chai.util.flag(this, "__sniffCensus");
    if (record) record.matches++;
    else if (
      !/(?:[\\/]vitest[\\/]dist[\\/]chunks[\\/](?:index|test)\.[^/:]+\.js|[\\/]@vitest[\\/]expect[\\/]dist[\\/]index\.js)/.test(
        new Error().stack || "",
      )
    ) {
      if (activeTests.size === 1) chaiTests.add(activeTests.values().next().value);
      else unattributedChaiAssertion = true;
    }
    return originalAssert.apply(this, args);
  };
  chai.Assertion.prototype.withTest = instrumentedWithTest;
  chai.Assertion.prototype.assert = instrumentedAssert;
}
const nativeInstrumentation = typeof nodeModule.registerHooks === "function";
const hooks = nativeInstrumentation
  ? nodeModule.registerHooks({
      resolve(specifier, context, nextResolve) {
        const request = specifier.replaceAll("\\", "/");
        if (
          /^(?:(?:node:)?assert(?:\/strict)?|chai(?:\/.*)?|should(?:\/.*)?|power-assert(?:\/.*)?|@power-assert\/.*)$/.test(
            request,
          ) ||
          /(?:^|\/)node_modules\/(?:chai|should|power-assert|@power-assert\/[^/]+)(?:\/|$)/.test(
            request,
          )
        ) {
          nativeAssertion = true;
          if (activeTests.size === 1 && active.size === 0)
            nativeTests.add(activeTests.values().next().value);
          else unattributedNativeAssertion = true;
        }
        return nextResolve(specifier, context);
      },
    })
  : null;

afterAll(() => {
  for (const meta of finishedMetadata) {
    meta.nativeAssertion = nativeAssertion;
    meta.unattributedNativeAssertion = unattributedNativeAssertion;
  }
  hooks?.deregister();
});

if (states instanceof WeakMap && states.get(globalExpect) === state) {
  states.set(
    globalExpect,
    new Proxy(state, {
      defineProperty(target, key, descriptor) {
        if (
          key === "assertionCalls" &&
          typeof descriptor.value === "number" &&
          descriptor.value > target.assertionCalls &&
          active.size > 0
        ) {
          unsafeConcurrentExpect = true;
        }
        return Reflect.defineProperty(target, key, descriptor);
      },
    }),
  );
  instrumented = true;
}

beforeEach((context) => {
  expectations.set(context.task.id, []);
  activeTests.add(context.task.id);
  if (context.task.concurrent) active.add(context.task.id);
  context.onTestFinished(() => {
    const local = context._local === true;
    const globalCount = globalExpect.getState().assertionCalls;
    const localCount = local ? context.expect.getState().assertionCalls : 0;
    const records = expectations.get(context.task.id);
    const countsObservable =
      Array.isArray(records) &&
      records.every(
        (record) =>
          record.matches === 1 ||
          (record.matches === 0 && !chai.util.flag(record.assertion, "_name")),
      );
    context.task.meta.__sniffCensus = {
      assertions: countsObservable ? records.filter((record) => record.matches === 1).length : null,
      concurrent: Boolean(context.task.concurrent),
      local,
      unsafeConcurrentExpect,
      instrumented,
      nativeAssertion,
      nativeAssertionDuringTest: nativeTests.has(context.task.id),
      unattributedNativeAssertion,
      nativeInstrumentation,
      matcherInstrumentation:
        matcherInstrumentation &&
        chai.Assertion.prototype.withTest === instrumentedWithTest &&
        chai.Assertion.prototype.assert === instrumentedAssert,
      unsupportedChaiAssertion: chaiTests.has(context.task.id) || unattributedChaiAssertion,
      unattributedChaiAssertion,
      matchersVerified: Array.isArray(records) && records.length === globalCount + localCount,
    };
    finishedMetadata.push(context.task.meta.__sniffCensus);
    expectations.delete(context.task.id);
    active.delete(context.task.id);
    activeTests.delete(context.task.id);
    chaiTests.delete(context.task.id);
    nativeTests.delete(context.task.id);
  });
});
