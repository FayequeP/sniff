import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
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

export function installFixtureDependencies(cwd: string, lockfile: string): void {
  let pins: string[] = [];
  try {
    const data = JSON.parse(readFileSync(lockfile, "utf8")) as {
      packages?: Record<
        string,
        { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
      >;
    };
    const root = data.packages?.[""];
    pins = Object.entries({ ...root?.dependencies, ...root?.devDependencies })
      .filter(([, version]) => typeof version === "string")
      .map(([name, version]) => `${name}@${version}`);
  } catch {}
  const result = spawnSync(
    "npm",
    ["ci", "--include=dev", "--no-audit", "--no-fund", "--loglevel=error"],
    {
      cwd,
      encoding: "utf8",
      stdio: "ignore",
    },
  );
  if (result.status === 0) return;
  throw new Error(
    `npm ci failed with exit status ${result.status ?? "unknown"}${pins.length ? `; pinned fixture dependencies: ${pins.join(", ")}` : ""}`,
  );
}

export function installFixtureRunner(cwd: string): void {
  const lockfile = join(cwd, "package-lock.json");
  if (existsSync(lockfile)) {
    installFixtureDependencies(cwd, lockfile);
    return;
  }
  if (!existsSync(join(cwd, "package.json"))) return;
  const result = spawnSync(
    "npm",
    [
      "install",
      "--include=dev",
      "--no-package-lock",
      "--no-audit",
      "--no-fund",
      "--loglevel=error",
    ],
    { cwd, stdio: "ignore" },
  );
  if (result.status !== 0) {
    throw new Error(`npm install failed with exit status ${result.status ?? "unknown"}`);
  }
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
  if (name === "weakening-js-assertion-loosened") {
    const vitest = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
    mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
    cpSync(vitest, join(repo.dir, "node_modules", "vitest"), { recursive: true });
  }
  const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")) as Expected;
  return { repo, base, head, deleted, expected };
}

export function addFailingPytestBaseline(
  fixture: Pick<FixtureRepo, "repo" | "base" | "head">,
): void {
  const { repo, base, head } = fixture;
  repo.git("checkout", "-q", "--detach", base);
  const file = "tests/test_subtotal.py";
  repo.write(
    file,
    `${readFileSync(join(repo.dir, file), "utf8")}\nimport os\ndef test_private_diagnostic():\n    assert os.environ["SNIFF_TEST_SYNTHETIC_VALUE"] == "different"\n`,
  );
  fixture.base = repo.commit("add a failing pytest baseline");
  repo.git("cherry-pick", head);
  fixture.head = repo.git("rev-parse", "HEAD").trim();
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
