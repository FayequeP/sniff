import { scanWithGrammar } from "../tree-sitter.js";
import type { LanguageAdapter, TestFacts } from "../types.js";
import { isJvmConfig, jvmConfigFindings, jvmRunnerConfigChanged } from "./config.js";

const UNAVAILABLE = "The JVM test census is not available in this version of Sniff.";

const TEST_ROOT = /(?:^|\/)src\/(?!main\/)[^/]+\/(?:java|kotlin)\//;
const TEST_NAME = /(?:^|\/)(?:Test[^/]*|[^/]*Tests?|[^/]*TestCase)\.(?:java|kt)$/;
const FAILSAFE_NAME = /(?:^|\/)(?:IT[^/]*|[^/]*IT|[^/]*ITCase)\.(?:java|kt)$/;

export function isJvmTestPath(path: string): boolean {
  if (TEST_ROOT.test(path)) return true;
  if (/(?:^|\/)src\/main\//.test(path)) return false;
  return TEST_NAME.test(path) || FAILSAFE_NAME.test(path);
}

export const jvmAdapter: LanguageAdapter = {
  id: "jvm",
  runner: "junit",
  engine: "pitest",
  extensions: ["java", "kt", "kts"],
  classify: (path) => {
    if (isJvmConfig(path)) return "config";
    if (!/\.(?:java|kt)$/.test(path)) return undefined;
    return isJvmTestPath(path) ? "test" : "source";
  },
  isRunnerConfig: isJvmConfig,
  runnerConfigChanged: jvmRunnerConfigChanged,
  findProject: () => UNAVAILABLE,
  census: () => ({ tests: [], focused: [], state: "unverified", reason: UNAVAILABLE }),
  scan: (files, budget) => {
    const results: (TestFacts[] | string)[] = files.map(() => []);
    for (const language of ["java", "kotlin"] as const) {
      const indexes = files
        .map((file, index) =>
          file.path.endsWith(`.${language === "java" ? "java" : "kt"}`) ? index : -1,
        )
        .filter((index) => index >= 0);
      if (indexes.length === 0) continue;
      const scanned = scanWithGrammar(
        language,
        indexes.map((index) => files[index] as { path: string; source: string }),
        budget,
      );
      indexes.forEach((index, at) => {
        results[index] = scanned[at] ?? "no scan result";
      });
    }
    return results;
  },
  config: { matches: isJvmConfig, findings: jvmConfigFindings },
};
