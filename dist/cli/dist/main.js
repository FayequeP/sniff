#!/usr/bin/env node
import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  TRUNCATED,
  VERSION,
  displayFindingTest,
  displayTestNames,
  errorGuidance,
  findingDetail,
  findings,
  redactEnvironment,
  renderFixPrompt,
  runCheck,
  safeText,
  serializeVerdict,
  skippedEntries,
  survivors,
  truncateBytes
} from "./chunk-P3Y5VOXJ.js";
import "./chunk-XU6PEG7S.js";
import "./chunk-USAXFH7X.js";
import "./chunk-BLDJT6XW.js";
import "./chunk-EBUMQO4B.js";
import "./chunk-2ISY3QXT.js";
import "./chunk-L7PAYJ54.js";
import "./chunk-WX5NAWU6.js";

// ../cli/src/main.ts
import { parseArgs } from "node:util";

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

// ../cli/src/main.ts
var USAGE = `Usage:
  sniff check [--base <ref>] [--head <ref>] [--threshold <0-1>] [--max-minutes <minutes>]
              [--format json|text|markdown|prompt] [--no-mutation]
              [--fail-on-weakening <true|false>] [--concurrency <positive integer>]
  sniff mcp
  sniff hook claude|codex [--base <ref>] [--max-minutes <minutes>]
  sniff --version

check   Compare the working tree (or --head) against its merge-base with --base
        (default origin/HEAD). The default output is a sniff.verdict/v1 JSON verdict.
        On POSIX, the run budget defaults to 10 minutes; override it with --max-minutes.
        Weakening fails by default; engine concurrency is unchanged unless specified.
        Exit code: 0 pass or skipped, 1 fail, 2 error, budget exceeded, or bad usage.
mcp     Serve the sniff_check tool over MCP stdio.
hook    Run a Claude Code or Codex Stop hook; defaults to a one-minute budget.
`;
var EXIT_CODES = { pass: 0, skipped: 0, fail: 1, error: 2, budget_exceeded: 2 };
var UsageError = class extends Error {
};
async function run(argv) {
  if (argv[0] === "hook") {
    try {
      const { runHook } = await import("./chunk-KSVCK5N2.js");
      return runHook(argv.slice(1));
    } catch {
      process.stdout.write(
        `${JSON.stringify({ systemMessage: "Sniff could not complete the Stop hook; run sniff check manually." })}
`
      );
      return 0;
    }
  }
  if (argv[0] === "mcp") {
    try {
      if (argv.length !== 1) throw new UsageError();
      const { serveMcp } = await import("./chunk-YBTE6IHL.js");
      await serveMcp();
      return 0;
    } catch {
      process.stderr.write("Sniff MCP server could not start.\n");
      return 2;
    }
  }
  try {
    return argv[0] === "check" ? check(argv.slice(1)) : top(argv);
  } catch (error) {
    const code = String(error.code ?? "");
    if (!(error instanceof UsageError) && !code.startsWith("ERR_PARSE_ARGS_")) throw error;
    process.stderr.write(`${error.message}
${USAGE}`);
    return 2;
  }
}
function top(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" } },
    strict: true
  });
  process.stdout.write(values.version ? `${VERSION}
` : USAGE);
  return 0;
}
function check(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string" },
      head: { type: "string" },
      threshold: { type: "string" },
      "max-minutes": { type: "string" },
      "fail-on-weakening": { type: "string", default: "true" },
      concurrency: { type: "string" },
      format: { type: "string", default: "json" },
      mutation: { type: "boolean", default: true }
    },
    allowNegative: true,
    strict: true
  });
  const raw = values.threshold;
  const threshold = raw === void 0 || raw.trim() === "" ? void 0 : Number(raw);
  if (raw !== void 0 && !(threshold !== void 0 && threshold >= 0 && threshold <= 1)) {
    throw new UsageError(`--threshold must be a number between 0 and 1, got "${raw}"`);
  }
  const rawMinutes = values["max-minutes"];
  const maxMinutes = rawMinutes === void 0 || rawMinutes.trim() === "" ? void 0 : Number(rawMinutes);
  if (rawMinutes !== void 0 && !(maxMinutes !== void 0 && Number.isFinite(maxMinutes) && maxMinutes > 0)) {
    throw new UsageError(`--max-minutes must be a positive finite number, got "${rawMinutes}"`);
  }
  const failOnWeakening = values["fail-on-weakening"];
  if (failOnWeakening !== "true" && failOnWeakening !== "false") {
    throw new UsageError(`--fail-on-weakening must be true or false, got "${failOnWeakening}"`);
  }
  const rawConcurrency = values.concurrency;
  const concurrency = rawConcurrency === void 0 ? void 0 : Number(rawConcurrency);
  if (rawConcurrency !== void 0 && (!/^\d+$/.test(rawConcurrency) || !Number.isSafeInteger(concurrency) || concurrency === 0)) {
    throw new UsageError(`--concurrency must be a positive integer, got "${rawConcurrency}"`);
  }
  if (!["json", "text", "markdown", "prompt"].includes(values.format)) {
    throw new UsageError(
      `--format must be json, text, markdown, or prompt, got "${values.format}"`
    );
  }
  const verdict = runCheck({
    cwd: process.cwd(),
    base: values.base,
    head: values.head,
    threshold,
    failOnWeakening: failOnWeakening === "true",
    concurrency,
    mutation: values.mutation,
    maxMinutes,
    presentation: values.format !== "json",
    onDiagnostic: (message) => {
      const text = Array.from(redactEnvironment(message));
      const diagnostic = text.length > 2e3 ? `${text.slice(0, 2e3 - Array.from(TRUNCATED).length).join("")}${TRUNCATED}` : text.join("");
      process.stderr.write(`${diagnostic}
`);
    }
  });
  const output = values.format === "text" ? renderText(verdict) : values.format === "markdown" ? renderMarkdown(verdict) : values.format === "prompt" ? renderFixPrompt(verdict) : serializeVerdict(verdict, 2);
  process.stdout.write(`${output}
`);
  return EXIT_CODES[verdict.status];
}
process.exitCode = await run(process.argv.slice(2));
export {
  run
};
