import { describe, expect, it } from "vitest";
import { phpConfigFindings } from "../src/languages/php/config.js";

const xml = (root: string, body = "") =>
  `<?xml version="1.0"?>\n<phpunit ${root}>\n${body}\n</phpunit>\n`;

describe("PHP configuration findings", () => {
  it("warns when phpunit.xml adds a testsuite exclude", () => {
    const suites = (exclude: string) =>
      xml(
        `bootstrap="vendor/autoload.php"`,
        `<testsuites>
  <testsuite name="unit">
    <directory>tests</directory>
    ${exclude}
  </testsuite>
</testsuites>`,
      );
    const findings = phpConfigFindings(
      "phpunit.xml",
      suites(""),
      suites("<exclude>tests/Slow</exclude>"),
    );
    expect(findings).toEqual([
      expect.objectContaining({
        rule: "test_config_changed",
        severity: "warning",
        detail: expect.stringContaining("tests/Slow"),
      }),
    ]);
  });

  it("warns when strictness flags are turned off", () => {
    const findings = phpConfigFindings(
      "phpunit.xml",
      xml(`failOnRisky="true" beStrictAboutTestsThatDoNotTestAnything="true"`),
      xml(`failOnRisky="false"`),
    );
    expect(findings.map(({ detail }) => detail)).toEqual([
      expect.stringContaining("failOnRisky"),
      expect.stringContaining("beStrictAboutTestsThatDoNotTestAnything"),
    ]);
  });

  it("warns when infection.json5 changes", () => {
    const base = `{
  // mutation settings
  "source": { "directories": ["src"], "excludes": ["src/Legacy"] },
  "mutators": { "ignore": ["MatchArmRemoval"] },
  "minMsi": 80,
}\n`;
    const head = `{
  "source": { "directories": ["src"], "excludes": ["src/Legacy", "src/Generated"] },
  "mutators": { "ignore": ["MatchArmRemoval"] },
  "minMsi": 50,
}\n`;
    const findings = phpConfigFindings("infection.json5", base, head);
    expect(findings.map(({ detail }) => detail)).toEqual([
      expect.stringContaining("source excludes"),
      expect.stringContaining("minMsi"),
    ]);
  });

  it("stays quiet for unchanged config", () => {
    const config = xml(
      `failOnRisky="true"`,
      `<testsuites><testsuite name="unit"><directory>tests</directory></testsuite></testsuites>`,
    );
    expect(phpConfigFindings("phpunit.xml", config, config)).toEqual([]);
    expect(
      phpConfigFindings(
        "infection.json5",
        `{ "minMsi": 80 }\n`,
        `{ "minMsi": 80, "timeout": 10 }\n`,
      ),
    ).toEqual([]);
  });
});
