import {
  additionalFields,
  FINDING_FIELDS,
  findings,
  MUTANT_FIELDS,
  safeText,
  skippedEntries,
  survivors,
  VERDICT_FIELDS,
} from "./presentation.js";
import { renderFixPrompt, truncateBytes } from "./prompt.js";
import type { Verdict } from "./verdict.js";

export const MAX_MARKDOWN_BYTES = 65_535;
const MAX_ITEMS = 1_000;

function render(verdict: Verdict, markdown: boolean): string {
  const clean = safeText();
  const formatText = (text: string) =>
    markdown ? clean(text).replace(/[\\`*_{}[\]<>|]/g, "\\$&") : clean(text);
  const header = (text: string) => (markdown ? `## ${text}` : text);
  const detail = markdown ? "  - " : "  ";
  const rate =
    verdict.score.killRate === null ? "n/a" : `${(100 * verdict.score.killRate).toFixed(1)}%`;
  const lines = markdown
    ? [
        `# Sniff: ${formatText(verdict.status)}`,
        "",
        "| Metric | Value |",
        "| --- | ---: |",
        `| Kill rate | ${rate} |`,
        `| Threshold | ${(100 * verdict.threshold).toFixed(1)}% |`,
        `| Killed | ${verdict.score.killed} |`,
        `| Survived | ${verdict.score.survived} |`,
        `| No coverage | ${verdict.score.noCoverage} |`,
        `| Excluded | ${verdict.score.excluded} |`,
      ]
    : [
        `Sniff: ${formatText(verdict.status)}`,
        `Kill rate: ${rate} (threshold ${(100 * verdict.threshold).toFixed(1)}%)`,
        `Killed: ${verdict.score.killed} · Survived: ${verdict.score.survived} · No coverage: ${verdict.score.noCoverage} · Excluded: ${verdict.score.excluded}`,
      ];
  if (verdict.error) {
    lines.push(
      `Run incomplete: ${formatText(verdict.error.code)} — ${formatText(verdict.error.message)}`,
    );
    for (const extra of additionalFields(verdict.error, ["code", "message"], clean)) {
      lines.push(`${detail}${formatText(extra)}`);
    }
  }

  if (markdown) {
    const prompt = renderFixPrompt(verdict)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    lines.push(
      "",
      "<details>",
      "<summary>Fix prompt</summary>",
      "",
      `<pre>${truncateBytes(prompt, 28_000, "\n[Fix prompt truncated.]")}</pre>`,
      "</details>",
    );
  }

  const mutants = survivors(verdict);
  lines.push("", header("Surviving and uncovered mutants"));
  if (!mutants.length) lines.push("- None reported.");
  let previousFile: string | undefined;
  for (const mutant of mutants.slice(0, MAX_ITEMS)) {
    if (markdown && mutant.file !== previousFile) {
      lines.push("", `### ${formatText(mutant.file)}`);
      previousFile = mutant.file;
    }
    lines.push(
      markdown
        ? `- Line ${mutant.line} — ${formatText(mutant.mutator)} (${formatText(mutant.status)})`
        : `- ${formatText(mutant.file)}:${mutant.line} — ${formatText(mutant.mutator)} (${formatText(mutant.status)})`,
      `${detail}Original: ${formatText(JSON.stringify(clean(mutant.original)))}`,
      `${detail}Mutated: ${formatText(JSON.stringify(clean(mutant.replacement)))}`,
    );
    if (mutant.tests.length) {
      const tests = [...mutant.tests]
        .sort()
        .slice(0, 5)
        .map((test) => formatText(test));
      const omitted = mutant.tests.length > 5 ? `; ${mutant.tests.length - 5} more` : "";
      lines.push(`${detail}Covered by: ${tests.join(", ")}${omitted}`);
    }
    for (const extra of additionalFields(mutant, MUTANT_FIELDS, clean))
      lines.push(`${detail}${formatText(extra)}`);
  }
  if (mutants.length > MAX_ITEMS)
    lines.push(`- ${mutants.length - MAX_ITEMS} more mutants omitted.`);

  const ordered = findings(verdict);
  for (const [heading, items] of [
    ["Weakening errors", ordered.filter((finding) => finding.severity === "error")],
    ["Verify", ordered.filter((finding) => finding.severity !== "error")],
  ] as const) {
    lines.push("", header(heading));
    if (!items.length) lines.push("- None reported.");
    for (const finding of items.slice(0, MAX_ITEMS)) {
      lines.push(
        `- ${formatText(finding.file)}:${finding.line} — ${formatText(finding.rule)} (${formatText(finding.severity)}): ${formatText(finding.detail)}`,
      );
      if (finding.test) lines.push(`${detail}Test: ${formatText(finding.test)}`);
      for (const extra of additionalFields(finding, FINDING_FIELDS, clean))
        lines.push(`${detail}${formatText(extra)}`);
    }
    if (items.length > MAX_ITEMS)
      lines.push(`- ${items.length - MAX_ITEMS} more findings omitted.`);
  }
  const skipped = skippedEntries(verdict);
  if (skipped.length) {
    lines.push("", header("Not checked"));
    for (const entry of skipped.slice(0, MAX_ITEMS)) {
      lines.push(`- ${formatText(entry.file)} — ${formatText(entry.reason)}`);
      for (const extra of additionalFields(entry, ["file", "lines", "reason"], clean)) {
        lines.push(`${detail}${formatText(extra)}`);
      }
    }
    if (skipped.length > MAX_ITEMS) {
      lines.push(`- ${skipped.length - MAX_ITEMS} more skipped files omitted.`);
    }
  }
  const extra = [
    ...additionalFields(verdict, VERDICT_FIELDS, clean),
    ...additionalFields(
      verdict.score,
      ["killed", "survived", "noCoverage", "excluded", "killRate"],
      clean,
    ).map((field) => `score.${field}`),
    ...additionalFields(verdict.tool, ["name", "version", "engines"], clean).map(
      (field) => `tool.${field}`,
    ),
  ];
  if (extra.length)
    lines.push(
      "",
      header("Additional verdict information"),
      ...extra.map((s) => `- ${formatText(s)}`),
    );
  return lines.join("\n");
}

export function renderText(verdict: Verdict): string {
  return render(verdict, false);
}

export function renderMarkdown(verdict: Verdict): string {
  return truncateBytes(
    render(verdict, true),
    MAX_MARKDOWN_BYTES,
    "\n\n_Summary truncated to fit the GitHub check limit._",
  );
}
