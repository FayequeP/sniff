import { posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseExpression } from "@babel/parser";
import { parse as parseToml } from "smol-toml";
import { createClassifier } from "./classify.js";
import type { GateComparison, GateFinding, GateSnapshot } from "./gate-types.js";

const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_PATHS = 20_000;
const MAX_PATTERNS = 256;
const MAX_MATCHES = 200_000;
const STRYKER_NAMES = [
  "stryker.conf",
  ".stryker.conf",
  "stryker.config",
  ".stryker.config",
].flatMap((name) => ["json", "js", "mjs", "cjs"].map((extension) => `${name}.${extension}`));
const MUTATORS = new Set([
  "ArithmeticOperator",
  "ArrayDeclaration",
  "BlockStatement",
  "BooleanLiteral",
  "ConditionalExpression",
  "EqualityOperator",
  "LogicalOperator",
  "ObjectLiteral",
  "OptionalChaining",
  "Regex",
  "StringLiteral",
  "UnaryOperator",
  "UpdateOperator",
]);
const STRYKER_OVERRIDES = new Set(["mutate", "reporters", "jsonReporter", "incremental"]);
const MUTMUT_SELECTION = new Set([
  "source_paths",
  "paths_to_mutate",
  "only_mutate",
  "do_not_mutate",
]);

type RecordValue = Record<string, unknown>;
type Surface = "stryker" | "mutmut" | "cargo-mutants";
const CARGO_MUTANTS_SELECTION = [
  "exclude_globs",
  "exclude_re",
  "examine_globs",
  "examine_re",
  "skip_calls",
  "skip_calls_defaults",
] as const;

function advisory(surface: Surface, path: string, detail: string): GateFinding[] {
  return [{ kind: "advisory", surface, path, detail }];
}

function object(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function present(snapshot: GateSnapshot, path: string): boolean {
  return snapshot.paths.has(path) || snapshot.files.has(path) || snapshot.unreadable.has(path);
}

function text(snapshot: GateSnapshot, path: string): string | undefined {
  if (snapshot.unreadable.has(path)) return undefined;
  const value = snapshot.files.get(path);
  return value !== undefined && Buffer.byteLength(value, "utf8") <= MAX_TEXT_BYTES
    ? value
    : undefined;
}

function duplicateJsonKeys(node: unknown, depth = 0): boolean {
  if (!object(node) || depth > 32) return depth > 32;
  if (node.type === "ObjectExpression") {
    if (!Array.isArray(node.properties)) return true;
    const keys = new Set<string>();
    for (const property of node.properties) {
      if (!object(property) || property.type !== "ObjectProperty" || !object(property.key))
        return true;
      if (property.key.type !== "StringLiteral" || typeof property.key.value !== "string")
        return true;
      if (keys.has(property.key.value) || duplicateJsonKeys(property.value, depth + 1)) return true;
      keys.add(property.key.value);
    }
  } else if (node.type === "ArrayExpression") {
    if (!Array.isArray(node.elements)) return true;
    return node.elements.some((element: unknown) => duplicateJsonKeys(element, depth + 1));
  }
  return false;
}

function json(value: string): RecordValue | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!object(parsed) || duplicateJsonKeys(parseExpression(value))) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function without(value: RecordValue, ignored: ReadonlySet<string>): RecordValue {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !ignored.has(key)));
}

function strykerConfig(
  value: RecordValue,
): { exclusions: Set<string>; other: RecordValue; safeContext: boolean } | undefined {
  const mutator = value.mutator === undefined ? {} : value.mutator;
  const thresholds =
    value.thresholds === undefined || value.thresholds === null ? {} : value.thresholds;
  if (!object(mutator) || !object(thresholds)) return undefined;
  const excluded = mutator.excludedMutations === undefined ? [] : mutator.excludedMutations;
  if (!Array.isArray(excluded) || excluded.some((item) => typeof item !== "string"))
    return undefined;
  const other = without(value, new Set([...STRYKER_OVERRIDES, "mutator", "thresholds"]));
  const otherMutator = without(mutator, new Set(["excludedMutations"]));
  const otherThresholds = without(thresholds, new Set(["break"]));
  const safeContext =
    Object.keys(otherMutator).length === 0 &&
    Object.keys(otherThresholds).every(
      (key) =>
        (key === "high" || key === "low") &&
        typeof otherThresholds[key] === "number" &&
        (otherThresholds[key] as number) >= 0 &&
        (otherThresholds[key] as number) <= 100,
    ) &&
    Object.entries(other).every(([key, item]) => {
      if (key === "testRunner") return typeof item === "string";
      return (
        ["plugins", "ignorers", "ignorePatterns"].includes(key) &&
        Array.isArray(item) &&
        item.length === 0
      );
    });
  return {
    exclusions: new Set(excluded),
    other: { ...other, mutator: otherMutator, thresholds: otherThresholds },
    safeContext,
  };
}

function compareStryker(
  comparison: GateComparison,
  directory: string,
  changedPath: string,
): GateFinding[] {
  const pathFor = (name: string) => (directory === "." ? name : `${directory}/${name}`);
  const configs = (snapshot: GateSnapshot) =>
    STRYKER_NAMES.map(pathFor).filter((path) => present(snapshot, path));
  const beforeNames = configs(comparison.base);
  const afterNames = configs(comparison.candidate);
  if (beforeNames.length !== 1 || afterNames.length !== 1 || beforeNames[0] !== afterNames[0]) {
    return advisory(
      "stryker",
      changedPath,
      "Stryker configuration was added, removed, or has competing files; effective settings are unverified.",
    );
  }
  const path = beforeNames[0] as string;
  if (!path.endsWith(".json")) {
    return advisory(
      "stryker",
      path,
      "Executable Stryker configuration is not evaluated; its effect is unverified.",
    );
  }
  const beforeText = text(comparison.base, path);
  const afterText = text(comparison.candidate, path);
  if (beforeText === undefined || afterText === undefined) {
    return advisory(
      "stryker",
      path,
      "Stryker configuration is missing, unreadable, or exceeds the text limit.",
    );
  }
  const beforeJson = json(beforeText);
  const afterJson = json(afterText);
  if (!beforeJson || !afterJson) {
    return advisory("stryker", path, "Stryker JSON is invalid, ambiguous, or too deeply nested.");
  }
  const before = strykerConfig(beforeJson);
  const after = strykerConfig(afterJson);
  if (!before || !after)
    return advisory("stryker", path, "Stryker settings are not supported literals.");
  if (!isDeepStrictEqual(before.other, after.other)) {
    return advisory(
      "stryker",
      path,
      "Other Stryker settings changed, so the effective mutation selection is unverified.",
    );
  }
  const added = [...after.exclusions].filter((name) => !before.exclusions.has(name));
  const removed = [...before.exclusions].filter((name) => !after.exclusions.has(name));
  if (
    (added.length > 0 || removed.length > 0) &&
    [...before.exclusions, ...after.exclusions].some((name) => !MUTATORS.has(name))
  ) {
    return advisory("stryker", path, "Stryker exclusions include unsupported mutator names.");
  }
  if (added.length === 0) return [];
  if (removed.length > 0 || !before.safeContext || !after.safeContext) {
    return advisory(
      "stryker",
      path,
      "Stryker exclusions changed alongside unsupported, mixed, or potentially redundant settings.",
    );
  }
  return [
    {
      kind: "advisory",
      surface: "stryker",
      path,
      detail: `mutator.excludedMutations adds ${added.sort().join(", ")}; whether Sniff uses this configuration's directory is unverified.`,
    },
  ];
}

interface MutmutConfig {
  sources: string[];
  only: string[];
  excluded: string[];
  other: RecordValue;
}

function stringArray(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > MAX_PATTERNS ||
    value.some((item) => typeof item !== "string" || item.length > 512)
  ) {
    return undefined;
  }
  return value;
}

function sourcePath(value: string): string | undefined {
  if (value === ".") return value;
  if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\/?$/.test(value)) return undefined;
  const segments = value.split("/").filter(Boolean);
  if (segments.some((part) => part === "." || part === "..")) return undefined;
  return segments.join("/");
}

function mutmutConfig(value: RecordValue): MutmutConfig | undefined {
  const sources = stringArray(value.source_paths);
  const legacySources = stringArray(value.paths_to_mutate);
  const only = stringArray(value.only_mutate);
  const excluded = stringArray(value.do_not_mutate);
  if (!sources || !legacySources || !only || !excluded) return undefined;
  const effectiveSources = sources.length > 0 ? sources : legacySources;
  if (effectiveSources.length === 0) return undefined;
  const normalized = effectiveSources.map(sourcePath);
  if (normalized.some((entry) => entry === undefined)) return undefined;
  if ([...only, ...excluded].some((pattern) => !/^[A-Za-z0-9_.*/-]+$/.test(pattern)))
    return undefined;
  return {
    sources: normalized as string[],
    only,
    excluded,
    other: without(value, MUTMUT_SELECTION),
  };
}

function globMatches(pattern: string, path: string): boolean {
  const pieces = pattern.split("*");
  if (pieces.length === 1) return pattern === path;
  const first = pieces[0] as string;
  const last = pieces[pieces.length - 1] as string;
  if (!path.startsWith(first) || !path.endsWith(last)) return false;
  let offset = first.length;
  const end = path.length - last.length;
  for (const part of pieces.slice(1, -1)) {
    const at = path.indexOf(part, offset);
    if (at < 0 || at + part.length > end) return false;
    offset = at + part.length;
  }
  return offset <= end;
}

function selected(config: MutmutConfig, path: string): boolean {
  return (
    config.sources.some(
      (source) => source === "." || path === source || path.startsWith(`${source}/`),
    ) &&
    (config.only.length === 0 || config.only.some((pattern) => globMatches(pattern, path))) &&
    !config.excluded.some((pattern) => globMatches(pattern, path))
  );
}

function mutmutSection(value: RecordValue): RecordValue | null | undefined {
  if (value.tool === undefined) return null;
  if (!object(value.tool)) return undefined;
  if (value.tool.mutmut === undefined) return null;
  return object(value.tool.mutmut) ? value.tool.mutmut : undefined;
}

function otherToml(value: RecordValue): RecordValue {
  const tool = object(value.tool) ? without(value.tool, new Set(["mutmut"])) : value.tool;
  return { ...value, tool };
}

function testGlobs(snapshot: GateSnapshot): string[] | null | undefined {
  if (!present(snapshot, "package.json")) return null;
  const contents = text(snapshot, "package.json");
  if (contents === undefined) return undefined;
  const parsed = json(contents);
  if (!parsed) return undefined;
  if (parsed.sniff === undefined) return null;
  if (!object(parsed.sniff)) return undefined;
  if (parsed.sniff.testGlobs === undefined) return null;
  const globs = stringArray(parsed.sniff.testGlobs);
  return globs?.length ? globs : undefined;
}

function compareMutmut(
  comparison: GateComparison,
  directory: string,
  changedPath: string,
): GateFinding[] {
  const path = directory === "." ? "pyproject.toml" : `${directory}/pyproject.toml`;
  const setup = directory === "." ? "setup.cfg" : `${directory}/setup.cfg`;
  if (present(comparison.base, setup) || present(comparison.candidate, setup)) {
    return advisory(
      "mutmut",
      changedPath,
      "setup.cfg may supply or conflict with mutmut settings; its effective configuration is unverified.",
    );
  }
  if (!present(comparison.base, path) || !present(comparison.candidate, path)) {
    return advisory(
      "mutmut",
      changedPath,
      "A mutmut configuration was added or removed; source-selection defaults are unverified.",
    );
  }
  const beforeText = text(comparison.base, path);
  const afterText = text(comparison.candidate, path);
  if (beforeText === undefined || afterText === undefined) {
    return advisory(
      "mutmut",
      path,
      "pyproject.toml is missing, unreadable, or exceeds the text limit.",
    );
  }
  let beforeSection: RecordValue | null | undefined;
  let afterSection: RecordValue | null | undefined;
  let beforeDocument: RecordValue;
  let afterDocument: RecordValue;
  try {
    beforeDocument = parseToml(beforeText, { unsafeKeyBehaviour: "throw", maxDepth: 32 });
    afterDocument = parseToml(afterText, { unsafeKeyBehaviour: "throw", maxDepth: 32 });
    beforeSection = mutmutSection(beforeDocument);
    afterSection = mutmutSection(afterDocument);
  } catch {
    return advisory("mutmut", path, "pyproject.toml is invalid, ambiguous, or too deeply nested.");
  }
  if (beforeSection === undefined || afterSection === undefined) {
    return advisory("mutmut", path, "The mutmut TOML section is not a supported literal table.");
  }
  if (beforeSection === null && afterSection === null) return [];
  if (beforeSection === null || afterSection === null) {
    return advisory(
      "mutmut",
      path,
      "The mutmut section was added or removed; source-selection defaults are unverified.",
    );
  }
  if (isDeepStrictEqual(beforeSection, afterSection)) return [];
  if (!isDeepStrictEqual(otherToml(beforeDocument), otherToml(afterDocument))) {
    return advisory(
      "mutmut",
      path,
      "Other pyproject.toml settings changed alongside mutmut configuration.",
    );
  }
  const before = mutmutConfig(beforeSection);
  const after = mutmutConfig(afterSection);
  if (!before || !after)
    return advisory(
      "mutmut",
      path,
      "Mutmut source selection uses defaults, unsupported patterns, or nonliteral settings.",
    );
  if (!isDeepStrictEqual(before.other, after.other)) {
    return advisory(
      "mutmut",
      path,
      "Other mutmut settings changed alongside source selection, so their combined effect is unverified.",
    );
  }
  const prefix = directory === "." ? "" : `${directory}/`;
  const paths = [...new Set([...comparison.base.paths, ...comparison.candidate.paths])]
    .filter((entry) => entry.startsWith(prefix) && entry.endsWith(".py"))
    .sort();
  if (paths.length > MAX_PATHS || paths.some((entry) => !sourcePath(entry.slice(prefix.length)))) {
    return advisory("mutmut", path, "The source inventory exceeds supported path or size limits.");
  }
  const patternCount =
    before.sources.length +
    before.only.length +
    before.excluded.length +
    after.sources.length +
    after.only.length +
    after.excluded.length;
  if (paths.length * patternCount > MAX_MATCHES) {
    return advisory("mutmut", path, "The source-selection comparison exceeds its work limit.");
  }
  const baseGlobs = testGlobs(comparison.base);
  const candidateGlobs = testGlobs(comparison.candidate);
  if (
    baseGlobs === undefined ||
    candidateGlobs === undefined ||
    !isDeepStrictEqual(baseGlobs, candidateGlobs)
  ) {
    return advisory(
      "mutmut",
      path,
      "Sniff test classification is missing, ambiguous, or changed alongside mutmut selection.",
    );
  }
  if (baseGlobs !== null) {
    return advisory(
      "mutmut",
      path,
      "Custom Sniff test classification makes source ownership unverified.",
    );
  }
  const classifier = createClassifier();
  const lost: string[] = [];
  const gained: string[] = [];
  for (const file of paths) {
    const local = file.slice(prefix.length);
    const wasSelected = selected(before, local);
    const isSelected = selected(after, local);
    if (wasSelected && !isSelected) lost.push(file);
    if (!wasSelected && isSelected) gained.push(file);
  }
  if (lost.length === 0) return [];
  const witness = lost.find(
    (file) =>
      comparison.base.paths.has(file) &&
      comparison.candidate.paths.has(file) &&
      !comparison.base.unreadable.has(file) &&
      !comparison.candidate.unreadable.has(file) &&
      classifier(file)?.role === "source",
  );
  if (gained.length > 0 || !witness) {
    return advisory(
      "mutmut",
      path,
      "Mutmut selection changed in mixed directions or no affected extant source path is proven.",
    );
  }
  return [
    {
      kind: "advisory",
      surface: "mutmut",
      path,
      detail: `Mutmut source selection may no longer include ${witness}; the effective configuration is unknown and the invocation directory is unverified.`,
    },
  ];
}

function compareCargoMutants(comparison: GateComparison, path: string): GateFinding[] {
  if (!present(comparison.base, path) || !present(comparison.candidate, path)) {
    return advisory(
      "cargo-mutants",
      path,
      "A cargo-mutants configuration was added or removed; mutant selection is unverified.",
    );
  }
  const beforeText = text(comparison.base, path);
  const afterText = text(comparison.candidate, path);
  if (beforeText === undefined || afterText === undefined) {
    return advisory(
      "cargo-mutants",
      path,
      "cargo-mutants configuration is unreadable or exceeds the text limit.",
    );
  }
  let before: RecordValue;
  let after: RecordValue;
  try {
    before = parseToml(beforeText) as RecordValue;
    after = parseToml(afterText) as RecordValue;
  } catch {
    return advisory("cargo-mutants", path, "cargo-mutants TOML is invalid.");
  }
  const selection = CARGO_MUTANTS_SELECTION.filter(
    (key) => !isDeepStrictEqual(before[key], after[key]),
  );
  if (selection.length > 0) {
    return advisory(
      "cargo-mutants",
      path,
      `${selection.join(", ")} changed; cargo-mutants may skip mutants in the changed code.`,
    );
  }
  const ignored = new Set<string>(CARGO_MUTANTS_SELECTION);
  if (!isDeepStrictEqual(without(before, ignored), without(after, ignored))) {
    return advisory(
      "cargo-mutants",
      path,
      "Other cargo-mutants settings changed, so the effective mutation run is unverified.",
    );
  }
  return [];
}

export function compareEngines(comparison: GateComparison): GateFinding[] {
  const stryker = new Map<string, string>();
  const mutmut = new Map<string, string>();
  const cargoMutants: string[] = [];
  for (const path of [...comparison.changed].sort()) {
    const name = posix.basename(path);
    const directory = posix.dirname(path);
    if (STRYKER_NAMES.includes(name)) stryker.set(directory, path);
    if (name === "pyproject.toml" || name === "setup.cfg") mutmut.set(directory, path);
    if (/(?:^|\/)\.cargo\/mutants\.toml$/.test(path)) cargoMutants.push(path);
  }
  return [
    ...[...stryker].flatMap(([directory, path]) => compareStryker(comparison, directory, path)),
    ...[...mutmut].flatMap(([directory, path]) => compareMutmut(comparison, directory, path)),
    ...cargoMutants.flatMap((path) => compareCargoMutants(comparison, path)),
  ];
}
