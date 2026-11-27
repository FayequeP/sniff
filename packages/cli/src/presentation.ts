import type { Verdict } from "./verdict.js";

const SECRET_NAME =
  /(?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))/i;
const OMITTED = "[redacted]";

export function safeText(): (value: string, limit?: number) => string {
  return (value, limit = 500) => {
    const text = value
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/g, OMITTED)
      .replace(/\b(Bearer\s+|Basic\s+)[^\s"']+/gi, `$1${OMITTED}`)
      .replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|sk-[\w-]{12,}|AKIA[\w]{16})\b/g, OMITTED)
      .replace(
        /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))[\w-]*\s*["']?\s*[:=]\s*["'`])[^"'`\r\n]*(["'`])/gi,
        `$1${OMITTED}$2`,
      )
      .replace(
        /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))[\w-]*\s*[:=]\s*)[^\s,"'`;&}]+/gi,
        `$1${OMITTED}`,
      )
      .replace(/([a-z][\w+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, `$1${OMITTED}@`);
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

export function survivors(verdict: Verdict): Verdict["mutants"] {
  return [...verdict.mutants].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.line - b.line ||
      compare(a.mutator, b.mutator) ||
      compare(a.original, b.original) ||
      compare(a.replacement, b.replacement) ||
      compare(a.status, b.status) ||
      a.endLine - b.endLine ||
      compare([...a.tests].sort().join("\0"), [...b.tests].sort().join("\0")),
  );
}

export function findings(verdict: Verdict): Verdict["weakening"] {
  return [...verdict.weakening].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.line - b.line ||
      compare(a.rule, b.rule) ||
      compare(a.detail, b.detail) ||
      compare(a.severity, b.severity) ||
      compare(a.test ?? "", b.test ?? ""),
  );
}

export function skippedEntries(verdict: Verdict): Verdict["skipped"] {
  return [...verdict.skipped].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      compare(a.reason, b.reason) ||
      compare(a.lines.join(","), b.lines.join(",")),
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
