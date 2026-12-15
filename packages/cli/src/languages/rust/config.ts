import { parse } from "smol-toml";
import type { WeakeningFinding } from "../../verdict.js";

const TARGETS = ["lib", "bin", "test", "bench", "example"] as const;
const TARGET_KEYS = ["name", "path", "test", "harness", "doctest", "required-features"] as const;
const PACKAGE_KEYS = ["autotests", "autobins", "autobenches", "autoexamples", "autolib"] as const;

const name = (path: string) => path.split("/").at(-1) ?? "";
const isNextest = (path: string) => /(?:^|\/)\.config\/nextest\.toml$/.test(path);
const isMutants = (path: string) => /(?:^|\/)\.cargo\/mutants\.toml$/.test(path);

export function isRustConfig(path: string): boolean {
  return name(path) === "Cargo.toml" || isNextest(path) || isMutants(path);
}

export function isNextestConfig(path: string): boolean {
  return isNextest(path);
}

export function rustConfigFindings(
  path: string,
  base: string | null,
  head: string | null,
): WeakeningFinding[] {
  if (base === head) return [];
  const finding = (detail: string): WeakeningFinding[] => [
    { rule: "test_config_changed", severity: "warning", file: path, line: 1, test: null, detail },
  ];
  if (isNextest(path)) return finding(`nextest configuration ${path} changed`);
  if (isMutants(path)) return finding(`cargo-mutants configuration ${path} changed`);
  if (testSettings(base) === testSettings(head)) return [];
  return finding(`test target settings in ${path} changed`);
}

function testSettings(text: string | null): string {
  if (text === null) return "null";
  let manifest: Record<string, unknown>;
  try {
    manifest = parse(text) as Record<string, unknown>;
  } catch {
    return "unparsable";
  }
  const pick = (value: unknown, keys: readonly string[]) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          keys.map((key) => [key, (value as Record<string, unknown>)[key] ?? null]),
        )
      : (value ?? null);
  const settings: Record<string, unknown> = {
    package: pick(manifest.package, PACKAGE_KEYS),
  };
  for (const target of TARGETS) {
    const value = manifest[target];
    settings[target] = Array.isArray(value)
      ? value.map((entry) => pick(entry, TARGET_KEYS))
      : pick(value, TARGET_KEYS);
  }
  return JSON.stringify(settings);
}
