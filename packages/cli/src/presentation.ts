import { redactSecrets } from "./redact.js";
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

export function findingDetail(finding: Verdict["weakening"][number]): string {
  if (finding.rule === "test_parse_failed") {
    return "Test source could not be parsed or verified; inspect the local JSON verdict for details.";
  }
  if (["census_unverified", "weakening_unverified"].includes(finding.rule)) {
    return "Verification was incomplete; inspect the local JSON verdict for details.";
  }
  return finding.detail;
}

function column(value: object): number {
  const candidate = (value as { column?: unknown }).column;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : 0;
}

function stableText(value: object): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => compare(a, b)))
      : item,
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
      compare(stableText(a), stableText(b)),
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
      compare(stableText(a), stableText(b)),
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
      compare(stableText(a), stableText(b)),
  );
}
