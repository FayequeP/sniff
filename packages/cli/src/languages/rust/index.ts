import type { WeakeningFinding } from "../../verdict.js";
import { scanWithGrammar } from "../tree-sitter.js";
import type { LanguageAdapter } from "../types.js";
import { findRustProject, runRustCensus } from "./census.js";
import { isNextestConfig, isRustConfig, rustConfigFindings } from "./config.js";
import { runCargoMutants } from "./mutate.js";

export function isRustTestPath(path: string): boolean {
  if (/(?:^|\/)benches\//.test(path)) return false;
  return (
    /(?:^|\/)tests\/(?:.*\/)?[^/]+\.rs$/.test(path) ||
    /(?:^|\/)(?:tests|[^/]+_tests?)\.rs$/.test(path)
  );
}

export function docTests(source: string | null): string {
  if (source === null) return "";
  const blocks: string[] = [];
  let open = false;
  for (const line of source.split(/\r?\n/)) {
    const doc = /^\s*\/\/[/!](?!\/)\s?(.*)$/.exec(line);
    if (!doc) {
      open = false;
      continue;
    }
    const text = doc[1] ?? "";
    if (/^\s*```/.test(text)) {
      blocks.push(text.trim());
      open = !open;
    } else if (open) blocks.push(text.trimEnd());
  }
  return blocks.join("\n");
}

function doctestFindings(
  path: string,
  base: string | null,
  head: string | null,
): WeakeningFinding[] {
  if (head === null || docTests(base) === docTests(head)) return [];
  return [
    {
      rule: "census_unverified",
      severity: "warning",
      file: path,
      line: 1,
      test: null,
      detail:
        "Doc tests in this file changed; Sniff's Rust census runs nextest, which does not run doc tests, so they were not verified.",
    },
  ];
}

export const rustAdapter: LanguageAdapter = {
  id: "rust",
  runner: "nextest",
  engine: "cargo-mutants",
  extensions: ["rs"],
  classify: (path) => (isRustTestPath(path) ? "test" : "source"),
  isRunnerConfig: isNextestConfig,
  findProject: findRustProject,
  census: runRustCensus,
  mayContainTests: (source) =>
    /#\s*\[\s*(?:cfg\s*\(\s*test\s*\)|(?:[\w:]*::)?test\b|rstest|test_case)/.test(source),
  sourceFindings: doctestFindings,
  scan: (files, budget) => scanWithGrammar("rust", files, budget),
  config: { matches: isRustConfig, findings: rustConfigFindings },
  mutate: runCargoMutants,
};
