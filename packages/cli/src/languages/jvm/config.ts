import type { WeakeningFinding } from "../../verdict.js";

const fileName = (path: string) => path.split("/").at(-1) ?? "";

const BUILD_FILE =
  /^(?:pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle\.properties|junit-platform\.properties)$/;
const MAVEN_DIR = /(?:^|\/)\.mvn\//;

export function isJvmConfig(path: string): boolean {
  return BUILD_FILE.test(fileName(path)) || MAVEN_DIR.test(path);
}

export function jvmConfigFindings(
  path: string,
  base: string | null,
  head: string | null,
): WeakeningFinding[] {
  if (base === head) return [];
  const file = fileName(path);
  const warn = (detail: string): WeakeningFinding[] => [
    { rule: "test_config_changed", severity: "warning", file: path, line: 1, test: null, detail },
  ];
  if (file === "junit-platform.properties")
    return warn(`JUnit Platform configuration ${path} changed`);
  if (file === "gradle.properties")
    return gradleProperties(base) === gradleProperties(head)
      ? []
      : warn(`Gradle test properties in ${path} changed`);
  if (MAVEN_DIR.test(path)) return warn(`Maven configuration ${path} changed`);
  if (file === "pom.xml")
    return mavenSettings(base) === mavenSettings(head)
      ? []
      : warn(`Maven test plugin settings in ${path} changed`);
  if (/^settings\.gradle/.test(file)) return warn(`Gradle settings ${path} changed`);
  if (/^build\.gradle/.test(file))
    return gradleSettings(base) === gradleSettings(head)
      ? []
      : warn(`Gradle test settings in ${path} changed`);
  return [];
}

function mavenSettings(text: string | null): string {
  if (text === null) return "null";
  const clean = text.replace(/<!--[\s\S]*?-->/g, "");
  const plugins = [...clean.matchAll(/<plugin>([\s\S]*?)<\/plugin>/g)]
    .map((match) => match[1] ?? "")
    .filter((block) =>
      /<artifactId>(?:maven-surefire-plugin|maven-failsafe-plugin|pitest-maven)<\/artifactId>/.test(
        block,
      ),
    )
    .map((block) => block.replace(/\s+/g, " ").trim());
  const properties = [
    ...clean.matchAll(
      /<(skipTests|maven\.test\.skip|testFailureIgnore|rerunFailingTestsCount|failIfNoTests|surefire\.failIfNoSpecifiedTests)>([\s\S]*?)<\/\1>/g,
    ),
  ].map((match) => `${match[1]}=${(match[2] ?? "").trim()}`);
  return JSON.stringify({ plugins, properties });
}

const GRADLE_TEST_LINE =
  /^(?:exclude|include|ignoreFailures|retry|failFast|maxFailures|maxParallelForks|filter|useJUnitPlatform|useJUnit|junitXml|reports|test\s*\{|tasks\.(?:named|withType|test)|testOptions|systemProperty|environment)\b/;

function gradleSettings(text: string | null): string {
  if (text === null) return "null";
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => GRADLE_TEST_LINE.test(line))
    .join("\n");
}

function gradleProperties(text: string | null): string {
  if (text === null) return "null";
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(?:junit|test|org\.gradle\.(?:parallel|workers))/.test(line))
    .join("\n");
}
