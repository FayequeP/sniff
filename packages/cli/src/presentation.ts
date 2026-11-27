import { OMITTED, redactSecrets, SECRET_NAME } from "./redact.js";
import type { Verdict } from "./verdict.js";

export function safeText(): (value: string, limit?: number) => string {
  return (value, limit = 500) => {
    const text = redactSecrets(value);
    const characters = Array.from(text, (char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 32 || (code >= 127 && code <= 159) ? " " : char;
    });
    return characters.length > limit
      ? `${characters.slice(0, limit).join("")}…`
      : characters.join("");
  };
}

export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function errorGuidance(code: string): string {
  switch (code) {
    case "budget_exceeded":
      return "Narrow the diff or raise --max-minutes, then rerun Sniff.";
    case "engine_missing":
      return "Install the required engine, then rerun Sniff.";
    case "engine_failed":
      return "Inspect the local engine logs, then rerun Sniff.";
    case "git":
      return "Check the repository and refs, then rerun Sniff.";
    default:
      return "Inspect the local verdict and logs, then rerun Sniff.";
  }
}

export function additionalFields(
  value: object,
  known: readonly string[],
  clean: (value: string, limit?: number) => string,
): string[] {
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object)
    .filter((key) => !known.includes(key))
    .sort(compare);

  function format(item: unknown, depth: number): string {
    if (item === null) return "null";
    if (typeof item === "string") return JSON.stringify(clean(item, 200));
    if (typeof item === "number" || typeof item === "boolean") return String(item);
    if (depth === 0 || typeof item !== "object") return "[…]";
    if (Array.isArray(item)) {
      const entries = item.slice(0, 5).map((entry) => format(entry, depth - 1));
      if (item.length > 5) entries.push(`… ${item.length - 5} more`);
      return `[${entries.join(", ")}]`;
    }
    const entries = Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
      compare(a, b),
    );
    const fields = entries.slice(0, 8).map(([key, entry]) => {
      const label = clean(key, 80);
      return `${label}: ${SECRET_NAME.test(key) ? OMITTED : format(entry, depth - 1)}`;
    });
    if (entries.length > 8) fields.push(`… ${entries.length - 8} more`);
    return `{${fields.join(", ")}}`;
  }

  const lines = keys.slice(0, 20).map((key) => {
    const label = clean(key, 80);
    return `${label}: ${SECRET_NAME.test(key) ? OMITTED : format(object[key], 3)}`;
  });
  if (keys.length > 20) lines.push(`… ${keys.length - 20} more fields`);
  return lines;
}

function column(value: object): number {
  const candidate = (value as { column?: unknown }).column;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : 0;
}

function compareAdditional(a: object, b: object, known: readonly string[]): number {
  const clean = safeText();
  return compare(
    JSON.stringify(additionalFields(a, known, clean)),
    JSON.stringify(additionalFields(b, known, clean)),
  );
}

export function survivors(verdict: Verdict): Verdict["mutants"] {
  return [...verdict.mutants].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.line - b.line ||
      column(a) - column(b) ||
      compare(a.mutator, b.mutator) ||
      compare(a.original, b.original) ||
      compare(a.replacement, b.replacement) ||
      compare(a.status, b.status) ||
      a.endLine - b.endLine ||
      compare(JSON.stringify([...a.tests].sort()), JSON.stringify([...b.tests].sort())) ||
      compareAdditional(a, b, MUTANT_FIELDS),
  );
}

export function findings(verdict: Verdict): Verdict["weakening"] {
  return [...verdict.weakening].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.line - b.line ||
      column(a) - column(b) ||
      compare(a.rule, b.rule) ||
      compare(a.detail, b.detail) ||
      compare(a.severity, b.severity) ||
      compare(a.test ?? "", b.test ?? "") ||
      compareAdditional(a, b, FINDING_FIELDS),
  );
}

export function skippedEntries(verdict: Verdict): Verdict["skipped"] {
  return [...verdict.skipped].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      (a.lines[0] ?? 0) - (b.lines[0] ?? 0) ||
      column(a) - column(b) ||
      compare(a.reason, b.reason) ||
      compare(JSON.stringify(a.lines), JSON.stringify(b.lines)) ||
      compareAdditional(a, b, ["file", "lines", "reason"]),
  );
}

export const VERDICT_FIELDS = [
  "schema",
  "tool",
  "base",
  "head",
  "status",
  "threshold",
  "score",
  "mutants",
  "weakening",
  "skipped",
  "error",
  "durationMs",
];

export const MUTANT_FIELDS = [
  "file",
  "line",
  "endLine",
  "status",
  "mutator",
  "original",
  "replacement",
  "tests",
];

export const FINDING_FIELDS = ["rule", "severity", "file", "line", "test", "detail"];
