import { scanWithGrammar } from "../tree-sitter.js";
import type { LanguageAdapter } from "../types.js";
import { isPhpConfig, isPhpRunnerConfig, phpConfigFindings } from "./config.js";

const UNAVAILABLE = "The PHP test census is not available in this version of Sniff.";

export function isPhpTestPath(path: string): boolean {
  return /(?:^|\/)tests\//.test(path) || /Test\.php$/.test(path);
}

export const phpAdapter: LanguageAdapter = {
  id: "php",
  runner: "phpunit",
  engine: "infection",
  extensions: ["php"],
  classify: (path) => {
    if (isPhpRunnerConfig(path)) return "config";
    if (isPhpTestPath(path)) return "test";
    if (path.endsWith(".php")) return "source";
    return undefined;
  },
  isRunnerConfig: isPhpRunnerConfig,
  findProject: () => UNAVAILABLE,
  census: () => ({ tests: [], focused: [], state: "unverified", reason: UNAVAILABLE }),
  scan: (files, budget) => scanWithGrammar("php", files, budget),
  config: { matches: isPhpConfig, findings: phpConfigFindings },
};
