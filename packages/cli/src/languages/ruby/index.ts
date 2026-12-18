import { scanWithGrammar } from "../tree-sitter.js";
import type { LanguageAdapter } from "../types.js";
import { isRubyConfig, rubyConfigFindings } from "./config.js";

const UNAVAILABLE = "The Ruby test census is not available in this version of Sniff.";

export function isRubyTestPath(path: string): boolean {
  return (
    /(?:^|\/)spec\/(?:.*\/)?[^/]+_spec\.rb$/.test(path) ||
    /(?:^|\/)test\/(?:.*\/)?[^/]+_test\.rb$/.test(path) ||
    /(?:^|\/)[^/]+_test\.rb$/.test(path)
  );
}

export const rubyAdapter: LanguageAdapter = {
  id: "ruby",
  runner: "rspec",
  extensions: ["rb", "rake", "gemspec", "ru"],
  classify: (path) => (isRubyTestPath(path) ? "test" : isRubyConfig(path) ? "config" : "source"),
  isRunnerConfig: isRubyConfig,
  findProject: () => UNAVAILABLE,
  census: () => ({ tests: [], focused: [], state: "unverified", reason: UNAVAILABLE }),
  scan: (files, budget) => scanWithGrammar("ruby", files, budget),
  config: { matches: isRubyConfig, findings: rubyConfigFindings },
};
