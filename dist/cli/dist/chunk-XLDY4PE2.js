import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  require_picomatch
} from "./chunk-PDPN23NM.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

// ../cli/src/languages/index.ts
var ADAPTERS = [];
function adapterFor(path) {
  const dot = path.lastIndexOf(".");
  if (dot < 0 || dot < path.lastIndexOf("/")) return void 0;
  const extension = path.slice(dot + 1);
  return ADAPTERS.find((adapter) => adapter.extensions.includes(extension));
}
function adapterForLanguage(language) {
  return ADAPTERS.find((adapter) => adapter.id === language);
}
function adapterForRunner(runner) {
  return ADAPTERS.find((adapter) => adapter.runner === runner);
}
function isAdapterRunnerConfig(path) {
  return ADAPTERS.some((adapter) => adapter.isRunnerConfig(path));
}

// ../cli/src/classify.ts
var import_picomatch = __toESM(require_picomatch(), 1);
var JS_EXT = "{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
var DEFAULT_TEST_GLOBS = [
  `**/*.{test,spec}.${JS_EXT}`,
  "**/__tests__/**",
  "**/test_*.py",
  "**/*_test.py",
  "**/tests/**/*.py",
  "**/conftest.py"
];
var isRunnerConfig = (0, import_picomatch.default)(`**/{vitest,jest,playwright}.config.${JS_EXT}`, { dot: true });
var isStrykerConfig = (0, import_picomatch.default)(`**/stryker.{config,conf}.${JS_EXT}`, { dot: true });
var isDefaultJestTest = (0, import_picomatch.default)("**/?(*.)+(spec|test).?([mc])[jt]s?(x)", { dot: true });
function isDefaultJsTest(path) {
  return isDefaultJestTest(path);
}
function createTestMatcher(testGlobs) {
  return (0, import_picomatch.default)([...testGlobs], { dot: true });
}
function isScriptLanguage(language) {
  return language === "ts" || language === "js";
}
function isTestRunnerConfig(path) {
  const name = path.split("/").at(-1) ?? "";
  return isAdapterRunnerConfig(path) || /^\.?pytest\.(?:ini|toml)$/.test(name) || name === "mocha.opts" || /^\.mocharc\.(?:[cm]?js|jsonc?|ya?ml)$/.test(name) || /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/.test(
    name
  );
}
var LANGUAGES = {
  ts: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  py: "py"
};
function createClassifier(testGlobs = DEFAULT_TEST_GLOBS) {
  const isTest = createTestMatcher(testGlobs);
  return (path) => {
    if (/\.d\.[mc]?ts$/.test(path)) return void 0;
    const adapter = adapterFor(path);
    if (adapter) {
      const role = adapter.classify(path);
      return role ? { language: adapter.id, role } : void 0;
    }
    const language = LANGUAGES[path.slice(path.lastIndexOf(".") + 1)];
    if (!language || !path.includes(".")) return void 0;
    if (isRunnerConfig(path) || isStrykerConfig(path) || /^\.mocharc\./.test(path.split("/").at(-1) ?? ""))
      return { language, role: "config" };
    return { language, role: isTest(path) ? "test" : "source" };
  };
}

export {
  ADAPTERS,
  adapterFor,
  adapterForLanguage,
  adapterForRunner,
  DEFAULT_TEST_GLOBS,
  isDefaultJsTest,
  createTestMatcher,
  isScriptLanguage,
  isTestRunnerConfig,
  createClassifier
};
