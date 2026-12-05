import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  require_picomatch
} from "./chunk-PDPN23NM.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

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
function isTestRunnerConfig(path) {
  const name = path.split("/").at(-1) ?? "";
  return /^\.?pytest\.(?:ini|toml)$/.test(name) || name === "mocha.opts" || /^\.mocharc\.(?:[cm]?js|jsonc?|ya?ml)$/.test(name) || /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/.test(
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
    const language = LANGUAGES[path.slice(path.lastIndexOf(".") + 1)];
    if (!language || !path.includes(".")) return void 0;
    if (isRunnerConfig(path) || isStrykerConfig(path) || /^\.mocharc\./.test(path.split("/").at(-1) ?? ""))
      return { language, role: "config" };
    return { language, role: isTest(path) ? "test" : "source" };
  };
}

export {
  DEFAULT_TEST_GLOBS,
  isDefaultJsTest,
  createTestMatcher,
  isTestRunnerConfig,
  createClassifier
};
