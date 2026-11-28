#!/usr/bin/env node
import { parseArgs } from "node:util";
import { runCheck } from "./check.js";
import { renderFixPrompt } from "./prompt.js";
import { renderMarkdown, renderText } from "./render.js";
import { serializeVerdict } from "./verdict.js";
import { VERSION } from "./version.js";

const USAGE = `Usage:
  sniff check [--base <ref>] [--head <ref>] [--threshold <0-1>] [--max-minutes <minutes>]
              [--format json|text|markdown|prompt] [--no-mutation]
              [--fail-on-weakening <true|false>] [--concurrency <positive integer>]
  sniff --version

check   Compare the working tree (or --head) against its merge-base with --base
        (default origin/HEAD). The default output is a sniff.verdict/v1 JSON verdict.
        On POSIX, the run budget defaults to 10 minutes; override it with --max-minutes.
        Weakening fails by default; engine concurrency is unchanged unless specified.
        Exit code: 0 pass or skipped, 1 fail, 2 error, budget exceeded, or bad usage.
`;

const EXIT_CODES = { pass: 0, skipped: 0, fail: 1, error: 2, budget_exceeded: 2 } as const;

class UsageError extends Error {}

export function run(argv: string[]): number {
  try {
    return argv[0] === "check" ? check(argv.slice(1)) : top(argv);
  } catch (error) {
    const code = String((error as { code?: unknown }).code ?? "");
    if (!(error instanceof UsageError) && !code.startsWith("ERR_PARSE_ARGS_")) throw error;
    process.stderr.write(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
}

function top(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: { version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" } },
    strict: true,
  });
  process.stdout.write(values.version ? `${VERSION}\n` : USAGE);
  return 0;
}

function check(argv: string[]): number {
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
      mutation: { type: "boolean", default: true },
    },
    allowNegative: true,
    strict: true,
  });
  const raw = values.threshold;
  const threshold = raw === undefined || raw.trim() === "" ? undefined : Number(raw);
  if (raw !== undefined && !(threshold !== undefined && threshold >= 0 && threshold <= 1)) {
    throw new UsageError(`--threshold must be a number between 0 and 1, got "${raw}"`);
  }
  const rawMinutes = values["max-minutes"];
  const maxMinutes =
    rawMinutes === undefined || rawMinutes.trim() === "" ? undefined : Number(rawMinutes);
  if (
    rawMinutes !== undefined &&
    !(maxMinutes !== undefined && Number.isFinite(maxMinutes) && maxMinutes > 0)
  ) {
    throw new UsageError(`--max-minutes must be a positive finite number, got "${rawMinutes}"`);
  }
  const failOnWeakening = values["fail-on-weakening"];
  if (failOnWeakening !== "true" && failOnWeakening !== "false") {
    throw new UsageError(`--fail-on-weakening must be true or false, got "${failOnWeakening}"`);
  }
  const rawConcurrency = values.concurrency;
  const concurrency = rawConcurrency === undefined ? undefined : Number(rawConcurrency);
  if (
    rawConcurrency !== undefined &&
    (!/^\d+$/.test(rawConcurrency) || !Number.isSafeInteger(concurrency) || concurrency === 0)
  ) {
    throw new UsageError(`--concurrency must be a positive integer, got "${rawConcurrency}"`);
  }
  if (!["json", "text", "markdown", "prompt"].includes(values.format)) {
    throw new UsageError(
      `--format must be json, text, markdown, or prompt, got "${values.format}"`,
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
  });
  const output =
    values.format === "text"
      ? renderText(verdict)
      : values.format === "markdown"
        ? renderMarkdown(verdict)
        : values.format === "prompt"
          ? renderFixPrompt(verdict)
          : serializeVerdict(verdict, 2);
  process.stdout.write(`${output}\n`);
  return EXIT_CODES[verdict.status];
}

process.exitCode = run(process.argv.slice(2));
