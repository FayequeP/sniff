import type { WeakeningFinding } from "../../verdict.js";

const CONFIG_NAMES = new Set([
  ".rspec",
  ".rspec-local",
  "spec_helper.rb",
  "rails_helper.rb",
  "test_helper.rb",
  "Gemfile",
  "Gemfile.lock",
  "Rakefile",
]);

const EXCLUDES = "The RSpec configuration now excludes examples from the run.";
const STOPS = "The RSpec configuration now stops at the first failure.";
const GEMFILE = "The Gemfile changed in a way that affects the test group.";
const MINITEST_PLUGIN = "A Minitest plugin was added that can rewrite results.";

const basename = (path: string) => path.split("/").at(-1) ?? "";

export function isRubyConfig(path: string): boolean {
  return CONFIG_NAMES.has(basename(path)) || /(?:^|\/)\.bundle\/config$/.test(path);
}

export function rubyConfigFindings(
  path: string,
  base: string | null,
  head: string | null,
): WeakeningFinding[] {
  if (base === head) return [];
  const finding = (detail: string): WeakeningFinding[] => [
    { rule: "test_config_changed", severity: "warning", file: path, line: 1, test: null, detail },
  ];
  const before = base ?? "";
  const after = head ?? "";
  const name = basename(path);
  if (name === ".rspec" || name === ".rspec-local") {
    const added = addedOptions(before, after);
    if (
      added.some((option) =>
        /^--(?:only-failures|next-failure|example-status-persistence)/.test(option),
      )
    )
      return finding(EXCLUDES);
    if (added.some((option) => /^--fail-fast/.test(option))) return finding(STOPS);
    if (added.some((option) => /^(?:--tag|--example|-e$)/.test(option))) return finding(EXCLUDES);
    return [];
  }
  if (name === "spec_helper.rb" || name === "rails_helper.rb") {
    if (count(after, "filter_run_excluding") > count(before, "filter_run_excluding"))
      return finding(EXCLUDES);
    return [];
  }
  if (name === "test_helper.rb" || name === "spec_helper.rb") {
    const plugins = (text: string) =>
      [...text.matchAll(/require\s+["'](minitest[^"']*)["']/g)].map((match) => match[1] as string);
    const added = plugins(after).filter((plugin) => !plugins(before).includes(plugin));
    if (added.some((plugin) => /(?:focus|retry)/.test(plugin))) return finding(MINITEST_PLUGIN);
    return [];
  }
  if (name === "Gemfile") {
    if (testGems(before).join("\n") !== testGems(after).join("\n")) return finding(GEMFILE);
    return [];
  }
  return [];
}

function addedOptions(before: string, after: string): string[] {
  const options = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("-"));
  const remaining = options(before);
  return options(after).filter((option) => {
    const at = remaining.indexOf(option);
    if (at === -1) return true;
    remaining.splice(at, 1);
    return false;
  });
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function testGems(text: string): string[] {
  const gems: string[] = [];
  let inTest = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!inTest) {
      const group = /^group\s+(.+?)\s+do\b/.exec(line);
      if (group?.[1] && /:test\b/.test(group[1])) inTest = true;
      continue;
    }
    if (/^end\b/.test(line)) {
      inTest = false;
      continue;
    }
    const gem = /^gem\s+["']([^"']+)["']/.exec(line);
    if (gem?.[1]) gems.push(gem[1]);
  }
  return gems.sort();
}
