#!/usr/bin/env node
import { parseArgs } from "node:util";
import { VERSION } from "./version.js";

const USAGE = `Usage: sniff [--version] [--help]
`;

export function run(argv: string[]): number {
  let values: { version?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" } },
      strict: true,
    }));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  process.stdout.write(USAGE);
  return 0;
}

process.exitCode = run(process.argv.slice(2));
