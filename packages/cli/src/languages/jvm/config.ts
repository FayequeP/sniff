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

const GRADLE_TEST_BLOCK = new RegExp(
  "^(?:" +
    [
      "test",
      "tasks\\.test(?:\\.configure)?",
      "tasks\\.withType\\s*<\\s*Test\\s*>\\s*(?:\\(\\s*\\))?(?:\\s*\\.\\s*configureEach)?",
      "tasks\\.withType\\s*\\(\\s*Test(?:\\s*::\\s*class(?:\\.java)?)?\\s*\\)(?:\\s*\\.\\s*configureEach)?",
      'tasks\\.named\\s*(?:<\\s*Test\\s*>\\s*)?\\(\\s*"test"\\s*\\)',
      "withType\\s*\\(\\s*Test\\s*\\)",
      "testing",
      "pitest",
    ].join("|") +
    ")\\s*\\{",
);

const GRADLE_TEST_LINE =
  /^(?:exclude|include|ignoreFailures|retry|failFast|maxFailures|maxParallelForks|filter|useJUnitPlatform|useJUnit|useTestNG|junitXml|reports|excludeTestsMatching|excludeTags|includeTags|targetClasses|targetTests|systemProperty|environment)\b/;

const TEST_FRAMEWORK_LINE =
  /\b(?:testImplementation|testRuntimeOnly|testCompileOnly|androidTestImplementation|useJUnitPlatform|useJUnit|useTestNG)\b/;

export function jvmRunnerConfigChanged(
  path: string,
  base: string | null,
  head: string | null,
): boolean {
  if (base === head) return false;
  if (jvmConfigFindings(path, base, head).some((finding) => finding.rule === "test_config_changed"))
    return true;
  if (!/\.gradle(?:\.kts)?$/.test(path)) return false;
  const before = new Set((base ?? "").split("\n").map((line) => line.trim()));
  const after = new Set((head ?? "").split("\n").map((line) => line.trim()));
  const changed = [
    ...[...before].filter((line) => !after.has(line)),
    ...[...after].filter((line) => !before.has(line)),
  ];
  return changed.some((line) => TEST_FRAMEWORK_LINE.test(line));
}

function gradleSettings(text: string | null): string {
  if (text === null) return "null";
  const kept: string[] = [];
  let depth = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (depth > 0) {
      kept.push(line);
      depth = Math.max(0, depth + braces(line));
    } else if (GRADLE_TEST_BLOCK.test(line)) {
      kept.push(line);
      depth = Math.max(0, depth + braces(line));
    }
  }
  return kept.join("\n");
}

function braces(line: string): number {
  let depth = 0;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"' || char === "'") index = skipQuoted(line, index);
    else if (char === "/" && line[index + 1] === "/") break;
    else if (char === "{") depth++;
    else if (char === "}") depth--;
  }
  return depth;
}

function skipQuoted(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === quote) return index;
  }
  return text.length;
}

function gradleProperties(text: string | null): string {
  if (text === null) return "null";
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(?:junit|test|org\.gradle\.(?:parallel|workers))/.test(line))
    .join("\n");
}
