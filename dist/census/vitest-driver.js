import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  parse
} from "../cli/dist/chunk-XOKCZAYZ.js";
import "../cli/dist/chunk-WX5NAWU6.js";

// ../cli/census/vitest-driver.mjs
import { existsSync as existsSync2, readFileSync as readFileSync2, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname as dirname2, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";

// ../cli/census/vitest-isolated.mjs
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
async function createIsolatedVitest(runner, scratch2, viteOptions = {}, cliOptions = {}) {
  const problem2 = () => {
    throw new Error("Vitest caches could not be isolated");
  };
  const isolated = (path) => {
    if (typeof path !== "string" || !isAbsolute(path)) return false;
    const location = relative(scratch2, path);
    return location !== ".." && !location.startsWith(`..${sep}`) && !isAbsolute(location);
  };
  const assertIsolatedCache = (config, viteConfig) => {
    if (config?.fsModuleCache !== false || !isolated(config.fsModuleCachePath) || !isolated(viteConfig?.cacheDir) || config.cache !== false && !isolated(config.cache?.dir) || config.browser?.enabled) {
      problem2();
    }
  };
  if (!isAbsolute(scratch2)) problem2();
  const { createVitest, resolveConfig, PluginHarness } = await import(pathToFileURL(runner).href);
  if (typeof createVitest !== "function" || typeof resolveConfig !== "function" || typeof PluginHarness !== "function") {
    problem2();
  }
  const options = {
    ...cliOptions,
    watch: false,
    reporters: [],
    allowOnly: true,
    includeTaskLocation: true,
    bail: 0,
    cache: false,
    fsModuleCache: false,
    fsModuleCachePath: join(scratch2, "module-cache")
  };
  let loader = viteOptions.configLoader;
  if (loader === void 0) {
    const files = ["vitest.config", "vite.config"].flatMap(
      (name) => [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"].map((ext) => `${name}${ext}`)
    );
    const root = resolve(cliOptions.root ?? ".");
    const configured = typeof viteOptions.configFile === "string" ? resolve(viteOptions.configFile) : viteOptions.configFile === false ? void 0 : typeof cliOptions.config === "string" ? resolve(root, cliOptions.config) : files.map((file) => resolve(root, file)).find(existsSync);
    let commonjs = Boolean(configured && /\.(?:cjs|cts)$/.test(configured));
    if (configured?.endsWith(".js")) {
      commonjs = true;
      let current = dirname(configured);
      while (true) {
        const manifest = join(current, "package.json");
        if (existsSync(manifest)) {
          commonjs = JSON.parse(readFileSync(manifest, "utf8")).type !== "module";
          break;
        }
        const parent = dirname(current);
        if (parent === current) break;
        current = parent;
      }
    }
    loader = commonjs ? "native" : "runner";
  }
  if (loader !== "runner" && loader !== "native") problem2();
  const overrides = {
    ...viteOptions,
    configLoader: loader,
    server: { ...viteOptions.server, watch: null },
    cacheDir: join(scratch2, "vite-cache")
  };
  const bootstrapRoot = join(scratch2, "bootstrap");
  mkdirSync(bootstrapRoot, { recursive: true });
  const bootstrap = await createVitest(
    "test",
    { ...options, root: bootstrapRoot },
    { ...overrides, configFile: false }
  );
  const Vitest = bootstrap.constructor;
  const canStart = typeof Vitest === "function" && typeof bootstrap._start === "function";
  await bootstrap.close();
  if (!canStart) problem2();
  const harness = new PluginHarness();
  const resolved = await resolveConfig(options, overrides, harness);
  if (resolved.test?.cache !== false || !Array.isArray(resolved.test.resolvedProjects) || !resolved.test.resolvedProjects.length) {
    problem2();
  }
  assertIsolatedCache(resolved.test, resolved);
  for (const project of resolved.test.resolvedProjects)
    assertIsolatedCache(project.projectConfig, project.viteConfig);
  const vitest2 = new Vitest(harness, resolved);
  try {
    await vitest2._start(resolved);
    for (const project of vitest2.projects) assertIsolatedCache(project.config, project.vite.config);
    return vitest2;
  } catch (error) {
    await vitest2.close().catch(() => {
    });
    throw error;
  }
}

// ../cli/census/vitest-driver.mjs
var input = JSON.parse(process.env.SNIFF_CENSUS_INPUT);
var setup = fileURLToPath(new URL("./vitest-setup.mjs", import.meta.url));
var scratch = dirname2(input.output);
var focusMessage = "[Vitest] Unexpected .only modifier.";
var vitest;
var suiteAssertionFailed = false;
function problem(message) {
  throw new Error(message);
}
function simpleConfig(file, source) {
  if (!file) return true;
  if (typeof source !== "string") return false;
  try {
    const program = parse(source, {
      sourceType: "module",
      plugins: /\.[cm]?ts$/.test(file) ? ["typescript"] : []
    }).program;
    let config;
    if (program.body.length === 1 && program.body[0].type === "ExportDefaultDeclaration") {
      config = program.body[0].declaration;
    } else if (program.body.length === 2) {
      const [imported, exported] = program.body;
      if (imported.type !== "ImportDeclaration" || !["vitest/config", "vite"].includes(imported.source.value) || imported.importKind === "type" || imported.attributes?.length || imported.specifiers.length !== 1 || imported.specifiers[0].type !== "ImportSpecifier" || imported.specifiers[0].importKind === "type" || imported.specifiers[0].imported.type !== "Identifier" || imported.specifiers[0].imported.name !== "defineConfig" || imported.specifiers[0].local.name !== "defineConfig" || exported.type !== "ExportDefaultDeclaration" || exported.declaration.type !== "CallExpression" || exported.declaration.callee.type !== "Identifier" || exported.declaration.callee.name !== "defineConfig" || exported.declaration.typeArguments || exported.declaration.arguments.length !== 1)
        return false;
      if (realpathSync(createRequire(file).resolve(imported.source.value)) !== realpathSync(createRequire(input.runner).resolve(imported.source.value)))
        return false;
      [config] = exported.declaration.arguments;
    } else return false;
    if (!config) return false;
    if (config.type !== "ObjectExpression") return false;
    if (config.properties.length === 0) return true;
    if (config.properties.length !== 1) return false;
    const test = config.properties[0];
    if (test.type !== "ObjectProperty" || test.computed || test.key.type !== "Identifier" || test.key.name !== "test" || test.value.type !== "ObjectExpression")
      return false;
    return test.value.properties.every((property) => {
      if (property.type !== "ObjectProperty" || property.computed || property.key.type !== "Identifier")
        return false;
      if (property.key.name === "globals") return property.value.type === "BooleanLiteral";
      if (property.key.name === "environment")
        return property.value.type === "StringLiteral" && property.value.value === "node";
      if (["include", "exclude"].includes(property.key.name))
        return property.value.type === "ArrayExpression" && property.value.elements.every((value) => value?.type === "StringLiteral");
      return false;
    });
  } catch {
    return false;
  }
}
function sameConfig(file, source, resolved) {
  if (!file) return !resolved;
  try {
    return Boolean(resolved) && resolve2(resolved) === file && readFileSync2(file, "utf8") === source;
  } catch {
    return false;
  }
}
function assertionError(error) {
  return error && error.name === "AssertionError" && (error.ok === false || error.code === "ERR_ASSERTION" || "actual" in error || "expected" in error);
}
function scanTasks(task, file, tests, parents = []) {
  const isFile = task.filepath === file;
  if (!isFile && typeof task.name !== "string") problem("Unexpected Vitest task");
  const names = isFile ? parents : [...parents, task.name];
  if (task.type === "suite") {
    const errors = task.result?.errors || [];
    const emptyFile = task.filepath === file && task.containsTest === false && errors.length === 1 && errors[0].message === `No test suite found in file ${file}`;
    if (errors.length && !emptyFile) {
      const failedSuiteHook = Object.entries(task.result?.hooks || {}).some(
        ([name, state]) => (name === "beforeAll" || name === "afterAll") && state !== "pass"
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
      if (status !== "failed" || !Array.isArray(errors) || !errors.length || !errors.every(assertionError)) {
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
        concurrent: false
      });
      return;
    }
    if (status === "passed" && task.fails === true) status = "skipped";
    if (status === "passed" && meta?.instrumented === true && (meta.assertions === null || Number.isSafeInteger(meta.assertions) && meta.assertions >= 0) && meta.matcherInstrumentation && meta.matchersVerified && typeof meta.concurrent === "boolean" && meta.nativeInstrumentation && !meta.unsupportedChaiAssertion && !(meta.concurrent && (!meta.local || meta.unsafeConcurrentExpect))) {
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
    fileUnobservable: meta && (!meta.nativeInstrumentation || meta.unattributedChaiAssertion),
    nativeAssertion: Boolean(meta?.nativeAssertion),
    nativeAssertionDuringTest: Boolean(meta?.nativeAssertionDuringTest),
    unattributedNativeAssertion: Boolean(meta?.unattributedNativeAssertion),
    unsafeConcurrent: Boolean(meta?.unsafeConcurrentExpect),
    concurrent: Boolean(meta?.concurrent)
  });
}
function scanFocus(task, file, focused, parents = []) {
  const isFile = task.filepath === file;
  if (!isFile && typeof task.name !== "string") problem("Incomplete Vitest focus collection");
  const names = isFile ? parents : [...parents, task.name];
  const errors = task.result?.errors || [];
  const focusErrors = errors.filter(
    (error) => typeof error.message === "string" && error.message.startsWith(focusMessage)
  );
  if (errors.length !== focusErrors.length) problem("Vitest focus collection failed");
  if (focusErrors.length) {
    if (isFile || task.type !== "suite" && task.type !== "test")
      problem("Incomplete Vitest focus collection");
    focused.push({
      file,
      name: typeof task.fullTestName === "string" ? task.fullTestName : null,
      identity: JSON.stringify([task.type, names]),
      line: Number.isSafeInteger(task.location?.line) ? task.location.line : null
    });
  }
  if (task.type === "suite") {
    if (!Array.isArray(task.tasks)) problem("Incomplete Vitest focus collection");
    for (const child of task.tasks) scanFocus(child, file, focused, names);
  }
}
try {
  const options = input.options ?? {};
  const root = resolve2(options.root ?? ".");
  const configFile = typeof options.config === "string" ? resolve2(root, options.config) : ["vitest.config", "vite.config"].flatMap(
    (name) => [".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"].map(
      (ext) => resolve2(root, `${name}${ext}`)
    )
  ).find(existsSync2);
  let configSource;
  try {
    if (configFile) configSource = readFileSync2(configFile, "utf8");
  } catch {
  }
  const configSafe = simpleConfig(configFile, configSource);
  vitest = await createIsolatedVitest(input.runner, scratch, {}, options);
  const unobservableProjects = /* @__PURE__ */ new Set();
  const attributableProjects = /* @__PURE__ */ new Set();
  for (const project of vitest.projects) {
    const config = project.config;
    if (config.isolate === false) {
      problem(
        `Vitest project ${JSON.stringify(config.name ?? "")} sets isolate: false, so its test files share state and cannot be censused file by file`
      );
    }
    if (config.testNamePattern || config.tagsFilter || config.shard || config.sequence?.hooks !== "stack" || config.sequence?.setupFiles && config.sequence.setupFiles !== "list") {
      problem("Vitest selection or setup configuration cannot be observed safely");
    }
    const inline = config.server?.deps?.inline;
    if (inline === true || Array.isArray(inline) && inline.length > 0 || config.deps?.optimizer?.ssr?.enabled || config.deps?.optimizer?.client?.enabled) {
      unobservableProjects.add(project);
    }
    if (config.setupFiles.length === 0 && config.environment === "node" && configSafe && sameConfig(configFile, configSource, project.vite.config.configFile))
      attributableProjects.add(project);
    config.setupFiles.unshift(setup);
  }
  await vitest.standalone();
  const all = await vitest.globTestSpecifications();
  const wanted = new Set(input.files);
  const specifications = all.filter((spec) => wanted.has(spec.moduleId));
  if (specifications.length !== wanted.size || new Set(specifications.map((spec) => spec.moduleId)).size !== wanted.size) {
    problem("Vitest could not uniquely select every requested test file");
  }
  const unobservableFiles = new Set(
    specifications.filter((spec) => unobservableProjects.has(spec.project)).map((spec) => spec.moduleId)
  );
  const attributableFiles = new Set(
    specifications.filter((spec) => attributableProjects.has(spec.project)).map((spec) => spec.moduleId)
  );
  const run = await vitest.runTestSpecifications(specifications);
  if (run.unhandledErrors?.length) problem("Vitest reported an unhandled error");
  const files = vitest.state.getFiles();
  if (files.length !== wanted.size || new Set(files.map((file) => file.filepath)).size !== wanted.size || files.some((file) => !wanted.has(file.filepath) || typeof file.containsOnly !== "boolean")) {
    problem("Vitest returned incomplete file or focus evidence");
  }
  const tests = [];
  for (const file of files) {
    const start = tests.length;
    scanTasks(file, file.filepath, tests);
    const fileTests = tests.slice(start);
    const fileUnobservable = unobservableFiles.has(file.filepath) || fileTests.some((test) => test.fileUnobservable) || !attributableFiles.has(file.filepath);
    const unsafeConcurrent = fileTests.some((test) => test.unsafeConcurrent);
    for (const test of fileTests) {
      if (fileUnobservable || unsafeConcurrent && test.concurrent) test.assertions = null;
      test.fileUnobservable = fileUnobservable;
      delete test.unsafeConcurrent;
      delete test.concurrent;
      delete test.nativeAssertion;
    }
  }
  const focusedFiles = new Set(
    files.filter((file) => file.containsOnly).map((file) => file.filepath)
  );
  const focused = [];
  if (focusedFiles.size) {
    for (const project of vitest.projects) project.config.allowOnly = false;
    vitest.config.allowOnly = false;
    const collected = await vitest.collectTests(
      specifications.filter((spec) => focusedFiles.has(spec.moduleId))
    );
    if (collected.unhandledErrors?.length) problem("Vitest focus collection failed");
    const collectedFiles = vitest.state.getFiles().filter((file) => focusedFiles.has(file.filepath));
    if (collectedFiles.length !== focusedFiles.size)
      problem("Vitest focus collection was incomplete");
    for (const file of collectedFiles) {
      const start = focused.length;
      scanFocus(file, file.filepath, focused);
      if (focused.length === start) problem("Vitest did not identify the focused task");
    }
  }
  await vitest.close();
  vitest = void 0;
  writeFileSync(input.output, JSON.stringify({ tests, focused, suiteAssertionFailed }));
  process.exitCode = 0;
} catch (error) {
  if (vitest) await vitest.close().catch(() => {
  });
  writeFileSync(
    input.output,
    JSON.stringify({ error: error instanceof Error ? error.message : "Vitest failed" })
  );
  process.exitCode = 0;
}
