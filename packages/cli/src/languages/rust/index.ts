import { scanWithGrammar } from "../tree-sitter.js";
import type { LanguageAdapter } from "../types.js";
import { isNextestConfig, isRustConfig, rustConfigFindings } from "./config.js";

const UNAVAILABLE = "The Rust test census is not available in this version of Sniff.";

export function isRustTestPath(path: string): boolean {
  if (/(?:^|\/)benches\//.test(path)) return false;
  return (
    /(?:^|\/)tests\/(?:.*\/)?[^/]+\.rs$/.test(path) ||
    /(?:^|\/)(?:tests|[^/]+_tests?)\.rs$/.test(path)
  );
}

export const rustAdapter: LanguageAdapter = {
  id: "rust",
  runner: "nextest",
  engine: "cargo-mutants",
  extensions: ["rs"],
  classify: (path) => (isRustTestPath(path) ? "test" : "source"),
  isRunnerConfig: isNextestConfig,
  findProject: () => UNAVAILABLE,
  census: () => ({ tests: [], focused: [], state: "unverified", reason: UNAVAILABLE }),
  scan: (files, budget) => scanWithGrammar("rust", files, budget),
  config: { matches: isRustConfig, findings: rustConfigFindings },
};
