import picomatch from "picomatch";
import { adapterFor, isAdapterRunnerConfig } from "./languages/index.js";
import type { AdapterLanguage } from "./languages/types.js";

export type Language = "ts" | "js" | "py" | AdapterLanguage;
export type Role = "source" | "test" | "config";

export interface Classification {
  language: Language;
  role: Role;
}

const JS_EXT = "{ts,tsx,js,jsx,mjs,cjs,mts,cts}";

export const DEFAULT_TEST_GLOBS = [
  `**/*.{test,spec}.${JS_EXT}`,
  "**/__tests__/**",
  "**/test_*.py",
  "**/*_test.py",
  "**/tests/**/*.py",
  "**/conftest.py",
];

const isRunnerConfig = picomatch(`**/{vitest,jest,playwright}.config.${JS_EXT}`, { dot: true });
const isStrykerConfig = picomatch(`**/stryker.{config,conf}.${JS_EXT}`, { dot: true });
const isDefaultJestTest = picomatch("**/?(*.)+(spec|test).?([mc])[jt]s?(x)", { dot: true });

export function isDefaultJsTest(path: string): boolean {
  return isDefaultJestTest(path);
}

export function createTestMatcher(testGlobs: readonly string[]): (path: string) => boolean {
  return picomatch([...testGlobs], { dot: true });
}

export function isScriptLanguage(language: Language | undefined): boolean {
  return language === "ts" || language === "js";
}

export function isTestRunnerConfig(path: string): boolean {
  const name = path.split("/").at(-1) ?? "";
  return (
    isAdapterRunnerConfig(path) ||
    /^\.?pytest\.(?:ini|toml)$/.test(name) ||
    name === "mocha.opts" ||
    /^\.mocharc\.(?:[cm]?js|jsonc?|ya?ml)$/.test(name) ||
    /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/.test(
      name,
    )
  );
}

const LANGUAGES: Record<string, Language> = {
  ts: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  py: "py",
};

export function createClassifier(
  testGlobs: readonly string[] = DEFAULT_TEST_GLOBS,
): (path: string) => Classification | undefined {
  const isTest = createTestMatcher(testGlobs);
  return (path) => {
    if (/\.d\.[mc]?ts$/.test(path)) return undefined;
    const adapter = adapterFor(path);
    if (adapter) {
      const role = adapter.classify(path);
      return role ? { language: adapter.id, role } : undefined;
    }
    const language = LANGUAGES[path.slice(path.lastIndexOf(".") + 1)];
    if (!language || !path.includes(".")) return undefined;
    if (
      isRunnerConfig(path) ||
      isStrykerConfig(path) ||
      /^\.mocharc\./.test(path.split("/").at(-1) ?? "")
    )
      return { language, role: "config" };
    return { language, role: isTest(path) ? "test" : "source" };
  };
}
