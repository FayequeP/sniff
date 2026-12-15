#!/usr/bin/env node
import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  VERSION
} from "./chunk-TDAHK6EC.js";
import "./chunk-WX5NAWU6.js";

// ../cli/src/main.ts
import { resolve } from "node:path";
import { parseArgs } from "node:util";
var USAGE = `Usage:
  sniff check [--base <ref>] [--head <ref>] [--threshold <0-1>] [--max-minutes <minutes>]
              [--format json|text|markdown|prompt] [--no-mutation]
              [--fail-on-weakening <true|false>] [--concurrency <positive integer>]
              [--equivalence auto|native|off] [--witness-diagnostics <dir>]
  sniff guard --base <sha> --head <sha> --candidate <sha>
              [--repository <owner/repo> --pull-request <number>] [--require-policy]
  sniff init [--yes] [--workspace <dir>] [--runner vitest|jest|mocha|pytest|nextest|all]
             [--package-manager npm|pnpm|yarn|bun]
             [--python <path>] [--python-install <command>] [--base <ref>]
             [--runs-on <label>] [--deletions inline|separate] [--check]
  sniff mcp
  sniff hook claude|codex [--base <ref>] [--max-minutes <minutes>]
  sniff --version

check   Compare the working tree (or --head) against its merge-base with --base
        (default origin/HEAD). The default output is a sniff.verdict/v1 JSON verdict.
        On POSIX, the run budget defaults to 10 minutes; override it with --max-minutes.
        Weakening fails by default; engine concurrency is unchanged unless specified.
        --equivalence off (default) trusts only bare runner commands; auto also runs the
        project's own test script when it is not a bare runner command and verifies the
        census only if both agree; native does so for every test script.
        --witness-diagnostics <dir> (or SNIFF_WITNESS_DIAGNOSTICS) keeps each witnessed
        command's unredacted output, reports and guard changes in an owner-only run
        directory there; they can contain secrets. A dir inside the checkout is refused.
        Exit code: 0 pass or skipped, 1 fail, 2 error, budget exceeded, or bad usage.
guard   Statically compare immutable Git snapshots; current findings are advisory only.
        Run trusted Sniff before project installation or execution. Exit 0 on an
        advisory scan and 2 on unverified input or error. The result is not protection.
init    Detect the project, install the pinned mutation engine after consent, and write
        the Sniff workflows pinned to a reviewed Action commit. --yes accepts only
        unambiguous choices. Exit 0 set up, 1 first check failed, 2 stopped or error.
mcp     Serve the sniff_check tool over MCP stdio.
hook    Run a Claude Code or Codex Stop hook; defaults to a one-minute budget.
`;
var EXIT_CODES = { pass: 0, skipped: 0, fail: 1, error: 2, budget_exceeded: 2 };
var UsageError = class extends Error {
};
async function run(argv) {
  if (argv[0] === "hook") {
    try {
      const { runHook } = await import("./chunk-LXBDMDV4.js");
      return await runHook(argv.slice(1));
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
      const { serveMcp } = await import("./chunk-7ZACCAWH.js");
      await serveMcp();
      return 0;
    } catch {
      process.stderr.write("Sniff MCP server could not start.\n");
      return 2;
    }
  }
  try {
    if (argv[0] === "guard") return await guard(argv.slice(1));
    if (argv[0] === "init") return await init(argv.slice(1));
    return argv[0] === "check" ? await check(argv.slice(1)) : top(argv);
  } catch (error) {
    const code = String(error.code ?? "");
    if (!(error instanceof UsageError) && !code.startsWith("ERR_PARSE_ARGS_")) throw error;
    process.stderr.write(`${error.message}
${USAGE}`);
    return 2;
  }
}
async function guard(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string" },
      head: { type: "string" },
      candidate: { type: "string" },
      repository: { type: "string" },
      "pull-request": { type: "string" },
      "require-policy": { type: "boolean", default: false }
    },
    strict: true
  });
  if (!values.base || !values.head || !values.candidate) {
    throw new UsageError("guard requires --base, --head, and --candidate commit IDs");
  }
  const [{ runGate }, { serializeVerdict }] = await Promise.all([
    import("./chunk-BHEFYBYH.js"),
    import("./chunk-CZOCG4JP.js")
  ]);
  const verdict = runGate({
    cwd: process.cwd(),
    base: values.base,
    head: values.head,
    candidate: values.candidate,
    repository: values.repository,
    pullRequest: values["pull-request"] === void 0 ? void 0 : Number(values["pull-request"]),
    requirePolicy: values["require-policy"]
  });
  process.stdout.write(`${serializeVerdict(verdict, 2)}
`);
  return EXIT_CODES[verdict.status];
}
async function init(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      yes: { type: "boolean", short: "y", default: false },
      check: { type: "boolean", default: false },
      workspace: { type: "string" },
      runner: { type: "string" },
      "package-manager": { type: "string" },
      python: { type: "string" },
      "python-install": { type: "string" },
      base: { type: "string" },
      "runs-on": { type: "string" },
      deletions: { type: "string" }
    },
    strict: true
  });
  if ("bun" in process.versions) {
    process.stderr.write("Running Sniff under Bun is unsupported; run it with Node.\n");
    return 2;
  }
  const { defaultInitIO, runInit } = await import("./chunk-YZNKXSAU.js");
  return runInit(
    {
      cwd: process.cwd(),
      yes: values.yes,
      check: values.check,
      workspace: values.workspace,
      runner: values.runner,
      packageManager: values["package-manager"],
      python: values.python,
      pythonInstall: values["python-install"],
      base: values.base,
      runsOn: values["runs-on"],
      deletions: values.deletions
    },
    defaultInitIO()
  );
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
async function check(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string" },
      head: { type: "string" },
      threshold: { type: "string" },
      "max-minutes": { type: "string" },
      "fail-on-weakening": { type: "string", default: "true" },
      concurrency: { type: "string" },
      equivalence: { type: "string", default: "off" },
      "witness-diagnostics": { type: "string" },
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
  const equivalence = values.equivalence;
  if (equivalence !== "auto" && equivalence !== "native" && equivalence !== "off") {
    throw new UsageError(`--equivalence must be auto, native, or off, got "${equivalence}"`);
  }
  if (!["json", "text", "markdown", "prompt"].includes(values.format)) {
    throw new UsageError(
      `--format must be json, text, markdown, or prompt, got "${values.format}"`
    );
  }
  const [
    { runCheck },
    { renderFixPrompt },
    { redactEnvironment, TRUNCATED },
    { renderMarkdown, renderText },
    { serializeVerdict }
  ] = await Promise.all([
    import("./chunk-UL3OW63N.js"),
    import("./chunk-FQGCMAHB.js"),
    import("./chunk-YWX33HDA.js"),
    import("./chunk-VPUJPLQO.js"),
    import("./chunk-CZOCG4JP.js")
  ]);
  const verdict = runCheck({
    cwd: process.cwd(),
    base: values.base,
    head: values.head,
    threshold,
    failOnWeakening: failOnWeakening === "true",
    concurrency,
    mutation: values.mutation,
    maxMinutes,
    equivalence,
    witnessDiagnostics: values["witness-diagnostics"] === void 0 ? void 0 : resolve(values["witness-diagnostics"]),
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
