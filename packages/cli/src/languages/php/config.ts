import type { WeakeningFinding } from "../../verdict.js";

const fileName = (path: string) => path.split("/").at(-1) ?? "";
const isPhpunit = (file: string) => file === "phpunit.xml" || file === "phpunit.xml.dist";
const isInfection = (file: string) => file === "infection.json5" || file === "infection.json";

export function isPhpConfig(path: string): boolean {
  const file = fileName(path);
  return isPhpunit(file) || isInfection(file);
}

export function isPhpRunnerConfig(path: string): boolean {
  const file = fileName(path);
  return isPhpunit(file) || file.startsWith("phpunit.xml.") || isInfection(file);
}

interface PhpunitSettings {
  attributes: Map<string, string>;
  excludes: Set<string>;
  extensions: boolean;
}

interface InfectionSettings {
  excludes: unknown;
  ignores: unknown;
  minMsi: unknown;
  minCoveredMsi: unknown;
}

export function phpConfigFindings(
  path: string,
  base: string | null,
  head: string | null,
): WeakeningFinding[] {
  if (base === head) return [];
  const findings: WeakeningFinding[] = [];
  const add = (detail: string) =>
    findings.push({
      rule: "test_config_changed",
      severity: "warning",
      file: path,
      line: 1,
      test: null,
      detail,
    });
  const file = fileName(path);
  if (file.startsWith("phpunit.xml")) {
    const before = phpunitSettings(base ?? "");
    const after = phpunitSettings(head ?? "");
    for (const exclude of after.excludes) {
      if (!before.excludes.has(exclude)) add(`the test suite excludes ${exclude}`);
    }
    for (const flag of ["failOnRisky", "beStrictAboutTestsThatDoNotTestAnything"]) {
      if (before.attributes.get(flag) === "true" && after.attributes.get(flag) !== "true")
        add(`${flag} is turned off`);
    }
    const order = (settings: PhpunitSettings) =>
      settings.attributes.get("executionOrder") ?? "default";
    if (order(before) !== order(after))
      add(`executionOrder changed from ${order(before)} to ${order(after)}`);
    if (!before.extensions && after.extensions) add("PHPUnit extensions were added");
    return findings;
  }
  const before = infectionSettings(base);
  const after = infectionSettings(head);
  if (!before || !after) {
    add("the Infection configuration changed and could not be parsed");
    return findings;
  }
  if (JSON.stringify(before.excludes) !== JSON.stringify(after.excludes))
    add("the Infection source excludes changed");
  if (JSON.stringify(before.ignores) !== JSON.stringify(after.ignores))
    add("the Infection mutator ignores changed");
  if (before.minMsi !== after.minMsi)
    add(`minMsi changed from ${show(before.minMsi)} to ${show(after.minMsi)}`);
  if (before.minCoveredMsi !== after.minCoveredMsi)
    add(`minCoveredMsi changed from ${show(before.minCoveredMsi)} to ${show(after.minCoveredMsi)}`);
  return findings;
}

const show = (value: unknown) =>
  value === null || value === undefined ? "default" : String(value);

function phpunitSettings(text: string): PhpunitSettings {
  const attributes = new Map<string, string>();
  const root = /<phpunit\b([^>]*)>/.exec(text)?.[1] ?? "";
  for (const match of root.matchAll(/([\w.-]+)="([^"]*)"/g)) {
    if (match[1] !== undefined) attributes.set(match[1], match[2] ?? "");
  }
  const excludes = new Set<string>();
  for (const match of text.matchAll(/<exclude>([^<]*)<\/exclude>/g)) {
    excludes.add((match[1] ?? "").trim());
  }
  return { attributes, excludes, extensions: /<extensions\b/.test(text) };
}

function infectionSettings(text: string | null): InfectionSettings | null {
  const empty: InfectionSettings = {
    excludes: null,
    ignores: null,
    minMsi: null,
    minCoveredMsi: null,
  };
  if (text === null) return empty;
  const parsed = parseJson5(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const json = parsed as Record<string, unknown>;
  const source = (json.source ?? {}) as Record<string, unknown>;
  const mutators = (json.mutators ?? {}) as Record<string, unknown>;
  return {
    excludes: source.excludes ?? null,
    ignores: mutators.ignore ?? null,
    minMsi: json.minMsi ?? null,
    minCoveredMsi: json.minCoveredMsi ?? null,
  };
}

function parseJson5(text: string): unknown {
  try {
    let out = "";
    let quote: string | null = null;
    for (let index = 0; index < text.length; index++) {
      const char = text[index] as string;
      const next = text[index + 1];
      if (quote) {
        out += char;
        if (char === "\\") {
          out += next ?? "";
          index++;
        } else if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        out += char;
        continue;
      }
      if (char === "/" && next === "/") {
        while (index < text.length && text[index] !== "\n") index++;
        out += "\n";
        continue;
      }
      if (char === "/" && next === "*") {
        index += 2;
        while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) index++;
        index++;
        continue;
      }
      out += char;
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
}
