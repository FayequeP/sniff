import { describe, expect, it } from "vitest";
import { isJvmConfig, jvmConfigFindings } from "../src/languages/jvm/config.js";
import { jvmAdapter } from "../src/languages/jvm/index.js";

const rules = (findings: ReturnType<typeof jvmConfigFindings>) =>
  findings.map((finding) => `${finding.rule}:${finding.severity}`);

const pom = (exclude: string) => `<project><build><plugins><plugin>
  <artifactId>maven-surefire-plugin</artifactId>
  <configuration><excludes><exclude>${exclude}</exclude></excludes></configuration>
</plugin></plugins></build></project>`;

describe("JVM configuration findings", () => {
  it("warns when pom.xml Surefire excludes change", () => {
    expect(
      rules(jvmConfigFindings("pom.xml", pom("**/SlowTest.java"), pom("**/FlakyTest.java"))),
    ).toEqual(["test_config_changed:warning"]);
    expect(jvmConfigFindings("pom.xml", pom("**/SlowTest.java"), pom("**/SlowTest.java"))).toEqual(
      [],
    );
  });

  it("warns when Gradle test filters change", () => {
    const gradle = (exclude: string) =>
      `plugins { id 'java' }\ntest {\n  exclude '${exclude}'\n}\n`;
    expect(
      rules(jvmConfigFindings("build.gradle", gradle("**/slow/**"), gradle("**/integration/**"))),
    ).toEqual(["test_config_changed:warning"]);
    expect(
      jvmConfigFindings(
        "build.gradle",
        "dependencies { implementation 'x:y:1.0' }",
        "dependencies { implementation 'x:y:2.0' }",
      ),
    ).toEqual([]);
  });

  it("warns when junit-platform.properties changes", () => {
    expect(
      rules(
        jvmConfigFindings(
          "src/test/resources/junit-platform.properties",
          "junit.jupiter.conditions.deactivate=org.junit.*DisabledCondition",
          "junit.jupiter.conditions.deactivate=",
        ),
      ),
    ).toEqual(["test_config_changed:warning"]);
  });

  it("stays quiet for unchanged config", () => {
    expect(jvmConfigFindings("pom.xml", pom("**/SlowTest.java"), pom("**/SlowTest.java"))).toEqual(
      [],
    );
    expect(jvmConfigFindings("build.gradle.kts", null, null)).toEqual([]);
  });
});

describe("JVM adapter", () => {
  it.each([
    ["src/test/java/com/x/FooTest.java", "test"],
    ["src/test/kotlin/com/x/FooTest.kt", "test"],
    ["src/integrationTest/java/com/x/FooIT.java", "test"],
    ["src/it/java/com/x/FooITCase.java", "test"],
    ["src/main/java/com/x/FooTest.java", "source"],
    ["src/main/java/com/x/Foo.java", "source"],
    ["pom.xml", "config"],
    ["build.gradle.kts", "config"],
    ["gradle.properties", "config"],
    ["scratch.kts", undefined],
  ])("classifies %s as %s", (path, role) => {
    expect(jvmAdapter.classify(path)).toBe(role);
  });

  it("matches build configuration and keeps the census unavailable", () => {
    expect(isJvmConfig("pom.xml")).toBe(true);
    expect(isJvmConfig("settings.gradle.kts")).toBe(true);
    expect(isJvmConfig("src/Main.java")).toBe(false);
    expect(jvmAdapter.isRunnerConfig("pom.xml")).toBe(true);
    expect(jvmAdapter.findProject({} as never, "a/B.java")).toBe(
      "The JVM test census is not available in this version of Sniff.",
    );
    expect(jvmAdapter.census({} as never)).toMatchObject({
      tests: [],
      state: "unverified",
      reason: "The JVM test census is not available in this version of Sniff.",
    });
  });
});
