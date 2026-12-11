import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  renderFixPrompt,
  truncateBytes
} from "./chunk-7XHQQAE7.js";
import {
  displayFindingTest,
  displayTestNames
} from "./chunk-RH75AT6U.js";
import {
  errorGuidance,
  findingDetail,
  findings,
  safeText,
  skippedEntries,
  survivors
} from "./chunk-IVGYVJ36.js";
import "./chunk-YXJWSRQE.js";
import "./chunk-WIYMGIUZ.js";
import "./chunk-NCHBOZME.js";
import "./chunk-WX5NAWU6.js";

// ../cli/src/render.ts
var MAX_MARKDOWN_BYTES = 65535;
var MAX_ITEMS = 1e3;
function render(verdict, markdown) {
  const clean = safeText();
  const formatText = (text) => markdown ? clean(text).replace(/[\\`*_{}[\]<>|]/g, "\\$&") : clean(text);
  const header = (text) => markdown ? `## ${text}` : text;
  const detail = markdown ? "  - " : "  ";
  const rate = verdict.score.killRate === null ? "n/a" : `${(100 * verdict.score.killRate).toFixed(1)}%`;
  const lines = markdown ? [
    `# Sniff: ${formatText(verdict.status)}`,
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| Kill rate | ${rate} |`,
    `| Threshold | ${(100 * verdict.threshold).toFixed(1)}% |`,
    `| Killed | ${verdict.score.killed} |`,
    `| Survived | ${verdict.score.survived} |`,
    `| No coverage | ${verdict.score.noCoverage} |`,
    `| Excluded | ${verdict.score.excluded} |`
  ] : [
    `Sniff: ${formatText(verdict.status)}`,
    `Kill rate: ${rate} (threshold ${(100 * verdict.threshold).toFixed(1)}%)`,
    `Killed: ${verdict.score.killed} \xB7 Survived: ${verdict.score.survived} \xB7 No coverage: ${verdict.score.noCoverage} \xB7 Excluded: ${verdict.score.excluded}`
  ];
  if (verdict.error) {
    lines.push(
      `Run incomplete: ${formatText(verdict.error.code)} \u2014 ${errorGuidance(verdict.error.code)}`
    );
  }
  if (markdown) {
    const prompt = renderFixPrompt(verdict).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    lines.push(
      "",
      "<details>",
      "<summary>Fix prompt</summary>",
      "",
      `<pre>${truncateBytes(prompt, 28e3, "\n[Fix prompt truncated.]")}</pre>`,
      "</details>"
    );
  }
  const mutants = survivors(verdict);
  lines.push("", header("Surviving and uncovered mutants"));
  if (!mutants.length) lines.push("- None reported.");
  let previousFile;
  for (const mutant of mutants.slice(0, MAX_ITEMS)) {
    if (markdown && mutant.file !== previousFile) {
      lines.push("", `### ${formatText(mutant.file)}`);
      previousFile = mutant.file;
    }
    lines.push(
      markdown ? `- Line ${mutant.line} \u2014 ${formatText(mutant.mutator)} (${formatText(mutant.status)})` : `- ${formatText(mutant.file)}:${mutant.line} \u2014 ${formatText(mutant.mutator)} (${formatText(mutant.status)})`,
      `${detail}Original: ${formatText(JSON.stringify(clean(mutant.original)))}`,
      `${detail}Mutated: ${formatText(JSON.stringify(clean(mutant.replacement)))}`
    );
    if (mutant.tests.length) {
      const tests = displayTestNames(verdict, mutant).sort().slice(0, 5).map((test) => formatText(test));
      const omitted = mutant.tests.length > 5 ? `; ${mutant.tests.length - 5} more` : "";
      lines.push(`${detail}Covered by: ${tests.join(", ")}${omitted}`);
    }
  }
  if (mutants.length > MAX_ITEMS)
    lines.push(`- ${mutants.length - MAX_ITEMS} more mutants omitted.`);
  const ordered = findings(verdict);
  for (const [heading, items] of [
    ["Weakening errors", ordered.filter((finding) => finding.severity === "error")],
    ["Verify", ordered.filter((finding) => finding.severity !== "error")]
  ]) {
    lines.push("", header(heading));
    if (!items.length) lines.push("- None reported.");
    for (const finding of items.slice(0, MAX_ITEMS)) {
      lines.push(
        `- ${formatText(finding.file)}:${finding.line} \u2014 ${formatText(finding.rule)} (${formatText(finding.severity)}): ${formatText(findingDetail(finding))}`
      );
      if (finding.test)
        lines.push(`${detail}Test: ${formatText(displayFindingTest(verdict, finding))}`);
    }
    if (items.length > MAX_ITEMS)
      lines.push(`- ${items.length - MAX_ITEMS} more findings omitted.`);
  }
  const skipped = skippedEntries(verdict);
  if (skipped.length) {
    lines.push("", header("Not checked"));
    for (const entry of skipped.slice(0, MAX_ITEMS)) {
      lines.push(`- ${formatText(entry.file)} \u2014 ${formatText(entry.reason)}`);
    }
    if (skipped.length > MAX_ITEMS) {
      lines.push(`- ${skipped.length - MAX_ITEMS} more skipped files omitted.`);
    }
  }
  return lines.join("\n");
}
function renderText(verdict) {
  return render(verdict, false);
}
function renderMarkdown(verdict) {
  return truncateBytes(
    render(verdict, true),
    MAX_MARKDOWN_BYTES - 1,
    "\n\n_Summary truncated to fit the GitHub check limit._"
  );
}
export {
  MAX_MARKDOWN_BYTES,
  renderMarkdown,
  renderText
};
