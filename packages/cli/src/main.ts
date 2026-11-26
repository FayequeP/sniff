#!/usr/bin/env node
import { parseArgs } from "node:util";
import { runCheck } from "./check.js";
import { VERSION } from "./version.js";

const USAGE = `Usage:
  sniff check [--base <ref>] [--head <ref>] [--threshold <0-1>] [--no-mutation]
  sniff --version

check   Compare the working tree (or --head) against its merge-base with --base
        (default origin/HEAD) and print a sniff.verdict/v1 JSON verdict.
        Exit code: 0 pass or skipped, 1 fail, 2 error or bad usage.
`;

const EXIT_CODES = { pass: 0, skipped: 0, fail: 1, error: 2 } as const;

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
  const verdict = runCheck({
    cwd: process.cwd(),
    base: values.base,
    head: values.head,
    threshold,
    mutation: values.mutation,
  });
  process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
  return EXIT_CODES[verdict.status];
}

process.exitCode = run(process.argv.slice(2));
