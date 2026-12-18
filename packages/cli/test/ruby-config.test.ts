import { describe, expect, it } from "vitest";
import { isRubyConfig, rubyConfigFindings } from "../src/languages/ruby/config.js";
import { isRubyTestPath, rubyAdapter } from "../src/languages/ruby/index.js";

const details = (path: string, base: string | null, head: string | null): string[] =>
  rubyConfigFindings(path, base, head).map(
    ({ rule, severity, detail }) => `${rule}:${severity}:${detail}`,
  );

const EXCLUDES = "The RSpec configuration now excludes examples from the run.";
const STOPS = "The RSpec configuration now stops at the first failure.";
const GEMFILE = "The Gemfile changed in a way that affects the test group.";

describe("Ruby configuration findings", () => {
  it("warns when .rspec adds fail-fast or only-failures", () => {
    expect(details(".rspec", "--format progress\n", "--format progress\n--fail-fast\n")).toEqual([
      `test_config_changed:warning:${STOPS}`,
    ]);
    expect(details(".rspec", "", "--only-failures\n")).toEqual([
      `test_config_changed:warning:${EXCLUDES}`,
    ]);
  });

  it("warns when spec_helper adds an exclusion filter", () => {
    expect(
      details(
        "spec/spec_helper.rb",
        "RSpec.configure do |config|\nend\n",
        "RSpec.configure do |config|\n  config.filter_run_excluding :slow\nend\n",
      ),
    ).toEqual([`test_config_changed:warning:${EXCLUDES}`]);
  });

  it("warns when the Gemfile test group changes", () => {
    expect(
      details(
        "Gemfile",
        'group :test do\n  gem "rspec"\nend\n',
        'group :test do\n  gem "rspec"\n  gem "minitest"\nend\n',
      ),
    ).toEqual([`test_config_changed:warning:${GEMFILE}`]);
  });

  it("stays quiet for unchanged config", () => {
    const rspec = "--fail-fast\n--tag ~slow\n";
    const gemfile = 'group :test do\n  gem "rspec"\nend\n';
    expect(rubyConfigFindings(".rspec", rspec, rspec)).toEqual([]);
    expect(rubyConfigFindings("Gemfile", gemfile, gemfile)).toEqual([]);
    expect(rubyConfigFindings("spec/spec_helper.rb", "a\n", "a\n")).toEqual([]);
  });
});

describe("Ruby classification", () => {
  it.each([
    ["spec/models/user_spec.rb", true],
    ["test/user_test.rb", true],
    ["lib/user_test.rb", true],
    ["lib/user.rb", false],
  ])("%s is a test file: %s", (path, expected) => {
    expect(isRubyTestPath(path)).toBe(expected);
    expect(rubyAdapter.classify(path)).toBe(expected ? "test" : "source");
  });

  it.each([
    ".rspec",
    "spec/spec_helper.rb",
    "Gemfile",
    "Gemfile.lock",
    "Rakefile",
    ".bundle/config",
  ])("%s is runner configuration", (path) => {
    expect(isRubyConfig(path)).toBe(true);
    expect(rubyAdapter.isRunnerConfig(path)).toBe(true);
    expect(rubyAdapter.classify(path)).toBe("config");
  });

  it("keeps the adapter scaffold at rspec with no mutation engine", () => {
    expect(rubyAdapter.id).toBe("ruby");
    expect(rubyAdapter.runner).toBe("rspec");
    expect(rubyAdapter.extensions).toEqual(["rb", "rake", "gemspec", "ru"]);
    expect(rubyAdapter.engine).toBeUndefined();
    expect(rubyAdapter.mutate).toBeUndefined();
  });
});
