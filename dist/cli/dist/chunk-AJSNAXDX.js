import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  require_picomatch
} from "./chunk-PDPN23NM.js";
import {
  BudgetExceeded,
  spawnWithBudget
} from "./chunk-VYCLKLQG.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

// ../cli/src/languages/tree-sitter.ts
import { fileURLToPath } from "node:url";
var WORKER = fileURLToPath(new URL("../../dist/languages/worker.js", import.meta.url));
var GRAMMARS = fileURLToPath(new URL("../../grammars", import.meta.url));
function scanWithGrammar(language, files, budget) {
  if (files.length === 0) return [];
  const failed = (reason) => files.map(() => `the ${language} scanner failed: ${reason}`);
  let run;
  try {
    run = spawnWithBudget(
      process.execPath,
      [WORKER],
      {
        input: JSON.stringify({ grammars: GRAMMARS, language, files }),
        encoding: "utf8",
        maxBuffer: 1 << 28
      },
      budget
    );
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return failed(error.message);
  }
  if (run.error) return failed(run.error.message);
  if (run.status !== 0) return failed(run.stderr.trim().split("\n").at(-1) ?? `exit ${run.status}`);
  try {
    const results = JSON.parse(run.stdout);
    if (!Array.isArray(results) || results.length !== files.length) return failed("invalid output");
    return results;
  } catch {
    return failed("invalid output");
  }
}

// ../cli/src/languages/jvm/config.ts
var fileName = (path) => path.split("/").at(-1) ?? "";
var BUILD_FILE = /^(?:pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle\.properties|junit-platform\.properties)$/;
var MAVEN_DIR = /(?:^|\/)\.mvn\//;
function isJvmConfig(path) {
  return BUILD_FILE.test(fileName(path)) || MAVEN_DIR.test(path);
}
function jvmConfigFindings(path, base, head) {
  if (base === head) return [];
  const file = fileName(path);
  const warn = (detail) => [
    { rule: "test_config_changed", severity: "warning", file: path, line: 1, test: null, detail }
  ];
  if (file === "junit-platform.properties")
    return warn(`JUnit Platform configuration ${path} changed`);
  if (file === "gradle.properties")
    return gradleProperties(base) === gradleProperties(head) ? [] : warn(`Gradle test properties in ${path} changed`);
  if (MAVEN_DIR.test(path)) return warn(`Maven configuration ${path} changed`);
  if (file === "pom.xml")
    return mavenSettings(base) === mavenSettings(head) ? [] : warn(`Maven test plugin settings in ${path} changed`);
  if (/^settings\.gradle/.test(file)) return warn(`Gradle settings ${path} changed`);
  if (/^build\.gradle/.test(file))
    return gradleSettings(base) === gradleSettings(head) ? [] : warn(`Gradle test settings in ${path} changed`);
  return [];
}
function mavenSettings(text) {
  if (text === null) return "null";
  const clean = text.replace(/<!--[\s\S]*?-->/g, "");
  const plugins = [...clean.matchAll(/<plugin>([\s\S]*?)<\/plugin>/g)].map((match) => match[1] ?? "").filter(
    (block) => /<artifactId>(?:maven-surefire-plugin|maven-failsafe-plugin|pitest-maven)<\/artifactId>/.test(
      block
    )
  ).map((block) => block.replace(/\s+/g, " ").trim());
  const properties = [
    ...clean.matchAll(
      /<(skipTests|maven\.test\.skip|testFailureIgnore|rerunFailingTestsCount|failIfNoTests|surefire\.failIfNoSpecifiedTests)>([\s\S]*?)<\/\1>/g
    )
  ].map((match) => `${match[1]}=${(match[2] ?? "").trim()}`);
  return JSON.stringify({ plugins, properties });
}
var GRADLE_TEST_LINE = /^(?:exclude|include|ignoreFailures|retry|failFast|maxFailures|maxParallelForks|filter|useJUnitPlatform|useJUnit|junitXml|reports|test\s*\{|tasks\.(?:named|withType|test)|testOptions|systemProperty|environment)\b/;
function gradleSettings(text) {
  if (text === null) return "null";
  return text.split("\n").map((line) => line.trim()).filter((line) => GRADLE_TEST_LINE.test(line)).join("\n");
}
function gradleProperties(text) {
  if (text === null) return "null";
  return text.split("\n").map((line) => line.trim()).filter((line) => /^(?:junit|test|org\.gradle\.(?:parallel|workers))/.test(line)).join("\n");
}

// ../cli/src/languages/jvm/index.ts
var UNAVAILABLE = "The JVM test census is not available in this version of Sniff.";
var TEST_ROOT = /(?:^|\/)src\/(?:test|it|[^/]*[Tt]est[^/]*)\/(?:java|kotlin)\//;
var TEST_NAME = /(?:^|\/)(?:Test[^/]*|[^/]*Tests?|[^/]*TestCase)\.(?:java|kt)$/;
var FAILSAFE_NAME = /(?:^|\/)(?:IT[^/]*|[^/]*IT|[^/]*ITCase)\.(?:java|kt)$/;
function isJvmTestPath(path) {
  if (TEST_ROOT.test(path)) return true;
  if (/(?:^|\/)src\/main\//.test(path)) return false;
  return TEST_NAME.test(path) || FAILSAFE_NAME.test(path);
}
var jvmAdapter = {
  id: "jvm",
  runner: "junit",
  engine: "pitest",
  extensions: ["java", "kt", "kts"],
  classify: (path) => {
    if (isJvmConfig(path)) return "config";
    if (!/\.(?:java|kt)$/.test(path)) return void 0;
    return isJvmTestPath(path) ? "test" : "source";
  },
  isRunnerConfig: isJvmConfig,
  findProject: () => UNAVAILABLE,
  census: () => ({ tests: [], focused: [], state: "unverified", reason: UNAVAILABLE }),
  scan: (files, budget) => {
    const results = files.map(() => []);
    for (const language of ["java", "kotlin"]) {
      const indexes = files.map(
        (file, index) => file.path.endsWith(`.${language === "java" ? "java" : "kt"}`) ? index : -1
      ).filter((index) => index >= 0);
      if (indexes.length === 0) continue;
      const scanned = scanWithGrammar(
        language,
        indexes.map((index) => files[index]),
        budget
      );
      indexes.forEach((index, at) => {
        results[index] = scanned[at] ?? "no scan result";
      });
    }
    return results;
  },
  config: { matches: isJvmConfig, findings: jvmConfigFindings }
};

// ../cli/src/languages/index.ts
var ADAPTERS = [jvmAdapter];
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
