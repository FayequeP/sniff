import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRepo, type Repo } from "../helpers/repo.js";

export const FIXTURES_DIR = fileURLToPath(new URL("../../../../fixtures/", import.meta.url));
const BIN = fileURLToPath(new URL("../../dist/main.js", import.meta.url));

export interface Survivor {
  file: string;
  line: number;
  mutator: string;
}

export interface Expected {
  status: "pass" | "fail" | "skipped" | "error";
  survivors?: Survivor[];
  rules: string[];
}

export interface FixtureRepo {
  repo: Repo;
  base: string;
  head: string;
  deleted: string[];
  expected: Expected;
}

export function listFixtures(): string[] {
  return readdirSync(FIXTURES_DIR, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(FIXTURES_DIR, entry.name, "expected.json")),
    )
    .map((entry) => entry.name)
    .sort();
}

export function installFixtureDependencies(cwd: string): void {
  const result = spawnSync("npm", ["ci", "--no-audit", "--no-fund", "--loglevel=error"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (result.status === 0) return;
  const stderr = result.stderr ?? "";
  const code =
    /(?:^|\n)npm (?:error|ERR!) code ([A-Z][A-Z0-9_]*)\s*(?:\r?\n|$)/i.exec(stderr)?.[1] ??
    (result.error as NodeJS.ErrnoException | undefined)?.code;
  const missing =
    /(?:^|\n)npm (?:error|ERR!) notarget No matching version found for ((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@[0-9a-z.^~*<>=|+-]+)\.\s*(?:\r?\n|$)/i.exec(
      stderr,
    )?.[1];
  const details = [
    code && /^[A-Z][A-Z0-9_]*$/.test(code) ? `npm error code ${code}` : undefined,
    missing ? `No matching version found for ${missing}` : undefined,
  ].filter(Boolean);
  throw new Error(
    `npm ci failed with exit status ${result.status ?? "unknown"}${details.length ? `: ${details.join("; ")}` : ""}`,
  );
}

export function buildFixtureRepo(name: string, fixturesDir = FIXTURES_DIR): FixtureRepo {
  const dir = join(fixturesDir, name);
  const repo = createRepo();
  cpSync(join(dir, "base"), repo.dir, { recursive: true });
  const base = repo.commit(`${name}: base`);
  if (existsSync(join(dir, "head"))) cpSync(join(dir, "head"), repo.dir, { recursive: true });
  const deletions = join(dir, "head.delete");
  const deleted = existsSync(deletions)
    ? readFileSync(deletions, "utf8")
        .split("\n")
        .map((path) => path.trim())
        .filter(Boolean)
    : [];
  for (const path of deleted) {
    try {
      repo.git("--literal-pathspecs", "rm", "-r", "-q", "--", path);
    } catch (error) {
      repo.cleanup();
      throw new Error(
        `${name}/head.delete: "${path}" is not a tracked path inside the fixture repo`,
        {
          cause: error,
        },
      );
    }
  }
  const head = repo.commit(`${name}: head`);
  const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")) as Expected;
  return { repo, base, head, deleted, expected };
}

export interface SniffRun {
  exitCode: number | null;
  verdict: unknown;
  stderr: string;
}

export function runSniff(cwd: string, args: string[]): SniffRun {
  if (!existsSync(BIN)) throw new Error(`${BIN} is missing; run pnpm build first`);
  const result = spawnSync(process.execPath, [BIN, "check", ...args], { cwd, encoding: "utf8" });
  return { exitCode: result.status, verdict: JSON.parse(result.stdout), stderr: result.stderr };
}

export function ruleSet(findings: readonly { rule: string }[]): string[] {
  return [...new Set(findings.map((finding) => finding.rule))].sort();
}
