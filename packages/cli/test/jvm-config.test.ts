import { mkdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CensusRequest } from "../src/census/types.js";
import { runCheck } from "../src/check.js";
import { ADAPTERS } from "../src/languages/index.js";
import { isJvmConfig, jvmConfigFindings } from "../src/languages/jvm/config.js";
import { jvmAdapter } from "../src/languages/jvm/index.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const runners = vi.hoisted(() => ({ js: vi.fn() }));
vi.mock("../src/census/js.js", () => ({ runJsCensus: runners.js }));

const vitestPackage = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));

const rules = (findings: ReturnType<typeof jvmConfigFindings>) =>
  findings.map((finding) => `${finding.rule}:${finding.severity}`);

const pom = (exclude: string) => `<project><build><plugins><plugin>
  <artifactId>maven-surefire-plugin</artifactId>
  <configuration><excludes><exclude>${exclude}</exclude></excludes></configuration>
</plugin></plugins></build></project>`;

let repo: Repo;

beforeEach(() => {
  repo = createRepo();
  runners.js.mockReset();
  runners.js.mockImplementation((request: CensusRequest) => ({
    tests: request.files.map((file) => ({
      file,
      name: "works",
      status: "passed",
      assertions: 1,
      line: 1,
    })),
    focused: [],
    state: "ok",
    reason: null,
  }));
});

afterEach(() => {
  ADAPTERS.length = 0;
  repo.cleanup();
});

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
    const block = (inner: string) => `test {\n${inner}}\n`;
    expect(
      rules(jvmConfigFindings("build.gradle", block(""), block('  excludeTags("slow")\n'))),
    ).toEqual(["test_config_changed:warning"]);
    expect(
      rules(
        jvmConfigFindings(
          "build.gradle.kts",
          "pitest {\n}\n",
          'pitest {\n  targetClasses.set(listOf("a"))\n}\n',
        ),
      ),
    ).toEqual(["test_config_changed:warning"]);
  });

  it("recognises every Gradle Test block opener", () => {
    for (const opener of ["tasks.withType<Test>().configureEach {", 'tasks.named("test") {']) {
      const block = (value: string) => `${opener}\n  ignoreFailures = ${value}\n}\n`;
      expect(rules(jvmConfigFindings("build.gradle.kts", block("false"), block("true")))).toEqual([
        "test_config_changed:warning",
      ]);
      expect(
        jvmAdapter.runnerConfigChanged?.("build.gradle.kts", block("false"), block("true")),
      ).toBe(true);
    }
  });

  it("treats only test-setting changes as runner config changes", () => {
    const gradle = (dependency: string) => `dependencies {\n  ${dependency}\n}\n`;
    const changed = (before: string, after: string) =>
      jvmAdapter.runnerConfigChanged?.("android/build.gradle", gradle(before), gradle(after));
    expect(changed("implementation 'x:y:1.0'", "implementation 'x:y:1.1'")).toBe(false);
    expect(changed("testImplementation 'x:y:1.0'", "testImplementation 'x:y:1.1'")).toBe(true);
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

describe("JVM adapter dormancy", () => {
  it("leaves a JVM-only change skipped", () => {
    repo.write(
      "src/test/java/com/x/FooTest.java",
      "class FooTest {\n  @Test\n  void works() {\n    assertEquals(1, 1);\n  }\n}\n",
    );
    const base = repo.commit("base");
    repo.write(
      "src/test/java/com/x/FooTest.java",
      "class FooTest {\n  @Test\n  void works() {\n    assertEquals(1, 2);\n  }\n}\n",
    );
    expect(runCheck({ cwd: repo.dir, base, mutation: false }).status).toBe("skipped");
  });

  it("routes a custom Gradle suite test to the census placeholder", () => {
    repo.write(
      "build.gradle.kts",
      "testing {\n  suites {\n    integration(JvmTestSuite) {\n      useJUnitJupiter()\n    }\n  }\n}\n",
    );
    const spec = (body: string) =>
      `class WalletSpec {\n  @Test\n  void credit() {\n    ${body}\n  }\n}\n`;
    repo.write("src/integration/java/WalletSpec.java", spec("assertTrue(true);"));
    const base = repo.commit("base");
    repo.write("src/integration/java/WalletSpec.java", spec(""));
    const head = repo.commit("head");
    ADAPTERS.push(jvmAdapter);
    expect(runCheck({ cwd: repo.dir, base, head, mutation: false }).error?.code).toBe(
      "census_unverified",
    );
  });

  it("keeps a src/main-only change out of the JVM census", () => {
    repo.write("src/main/java/com/x/App.java", "class App {\n  int x = 1;\n}\n");
    const base = repo.commit("base");
    repo.write("src/main/java/com/x/App.java", "class App {\n  int x = 2;\n}\n");
    const head = repo.commit("head");
    ADAPTERS.push(jvmAdapter);
    const verdict = runCheck({ cwd: repo.dir, base, head, mutation: false });
    expect(verdict.error?.code).not.toBe("census_unverified");
    expect(verdict.status).toBe("skipped");
  });

  it("does not block a passing Jest change next to an Android dependency bump", () => {
    repo.write(".gitignore", "node_modules\n");
    mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
    symlinkSync(vitestPackage, join(repo.dir, "node_modules/vitest"));
    repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "*" } }));
    repo.write("vitest.config.mjs", "export default {};\n");
    repo.write("android/build.gradle", "dependencies {\n  implementation 'x:y:1.0'\n}\n");
    repo.write("src/a.test.js", "test('a', () => expect(1).toBe(1));\n");
    const base = repo.commit("base");
    repo.write("android/build.gradle", "dependencies {\n  implementation 'x:y:1.1'\n}\n");
    repo.write("src/a.test.js", "test('a', () => expect(1).toBe(1)); // moved\n");
    const head = repo.commit("head");
    expect(runCheck({ cwd: repo.dir, base, head, mutation: false }).status).toBe("pass");
  });
});
