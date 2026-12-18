import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import { BudgetExceeded, type RunBudget, spawnWithBudget } from "../../budget.js";
import type { CensusCase, CensusRequest, CensusRun } from "../../census/types.js";
import type { Workspace } from "../../workspace.js";
import { scanWithGrammar } from "../tree-sitter.js";
import type { AdapterRunner, TestFacts } from "../types.js";

type RustRun = CensusRun<AdapterRunner>;
type RustCase = CensusCase<AdapterRunner>;

const MINIMUM_PATCH = 143;
export const PROFILE = "sniff";
export const toolConfig = (store: string) => `[store]
dir = ${JSON.stringify(store.split(sep).join("/"))}

[profile.${PROFILE}]
retries = 0
fail-fast = false

[profile.${PROFILE}.junit]
path = "junit.xml"
report-skipped = "ignored"
flaky-fail-status = "failure"
store-success-output = false
store-failure-output = false
`;
const LIBRARY_KINDS = new Set(["lib", "rlib", "dylib", "cdylib", "staticlib"]);
const REFUSED_PROFILE_KEYS = [
  "default-filter",
  "retries",
  "flaky-result",
  "junit",
  "overrides",
  "scripts",
];

const ListSummary = z.object({
  "rust-suites": z.record(
    z.string(),
    z.object({
      "package-name": z.string(),
      "binary-id": z.string(),
      "binary-name": z.string(),
      kind: z.string(),
      status: z.string().optional(),
      testcases: z.record(
        z.string(),
        z.object({
          ignored: z.boolean(),
          "filter-match": z
            .object({ status: z.string(), reason: z.string().optional() })
            .optional(),
        }),
      ),
    }),
  ),
});

const Metadata = z.object({
  workspace_root: z.string(),
  packages: z.array(
    z.object({
      name: z.string(),
      manifest_path: z.string(),
      targets: z.array(
        z.object({ name: z.string(), kind: z.array(z.string()), src_path: z.string() }),
      ),
    }),
  ),
});

type Suite = z.infer<typeof ListSummary>["rust-suites"][string];
type Outcome = "passed" | "failed" | "skipped";

export function findRustProject(at: Workspace, file: string): { cwd: string } | string {
  let dir = dirname(join(at.root, file));
  for (;;) {
    if (existsSync(join(dir, "Cargo.lock"))) return { cwd: dir };
    if (dir === at.root || !relative(at.root, dir) || relative(at.root, dir).startsWith(".."))
      break;
    dir = dirname(dir);
  }
  return `Cannot find the Cargo workspace (Cargo.lock) for ${file}.`;
}

export function nextestConfigRefusal(text: string | null): string | null {
  if (text === null) return null;
  let config: Record<string, unknown>;
  try {
    config = parseToml(text) as Record<string, unknown>;
  } catch {
    return "the repository's .config/nextest.toml cannot be parsed";
  }
  const profiles = (config.profile ?? {}) as Record<string, Record<string, unknown> | undefined>;
  if (profiles[PROFILE])
    return `the repository's nextest configuration defines a ${PROFILE} profile`;
  const found = REFUSED_PROFILE_KEYS.filter((key) => profiles.default?.[key] !== undefined);
  if (found.length)
    return `the repository's default nextest profile sets ${found.join(", ")}, which can change which tests run or how outcomes are reported`;
  if (config.scripts !== undefined || config.script !== undefined)
    return "the repository's nextest configuration defines scripts";
  if (config.store !== undefined)
    return "the repository's nextest configuration sets the store directory Sniff reads the JUnit report from";
  return null;
}

export function parseJunit(xml: string): Map<string, Outcome> | string {
  const outcomes = new Map<string, Outcome>();
  const pattern = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(pattern)) {
    const attributes = match[1] ?? "";
    const name = attribute(attributes, "name");
    const suite = attribute(attributes, "classname");
    if (name === null || suite === null) return "a JUnit testcase has no name or classname";
    const body = match[3] ?? "";
    const outcome: Outcome = /<(?:failure|error|flakyFailure|flakyError)\b/.test(body)
      ? "failed"
      : /<skipped\b/.test(body)
        ? "skipped"
        : "passed";
    const key = `${suite}\0${name}`;
    if (outcomes.has(key)) return `JUnit reports ${suite} ${name} more than once`;
    outcomes.set(key, outcome);
  }
  return outcomes;
}

function attribute(attributes: string, name: string): string | null {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(attributes);
  return match?.[1] === undefined ? null : decode(match[1]);
}

function decode(text: string): string {
  return text.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[\da-f]+);/gi, (entity, code: string) => {
    const named: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    if (named[code]) return named[code] as string;
    return String.fromCodePoint(
      code.startsWith("#x") ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1)),
    );
  });
}

function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

export function rustPackageScope(
  changedPaths: readonly string[],
  metadata: {
    workspace_root: string;
    packages: readonly { name: string; manifest_path: string }[];
  },
  root: string,
): Set<string> | string {
  const base = canonical(root);
  const workspace = canonical(metadata.workspace_root);
  const dirs = metadata.packages.map((pkg) => ({
    name: pkg.name,
    dir: canonical(dirname(pkg.manifest_path)),
  }));
  const owned = new Set<string>();
  for (const path of new Set(changedPaths.map((path) => canonical(join(base, path))))) {
    if (!path.endsWith(".rs")) continue;
    const inside = relative(workspace, path);
    if (inside.startsWith("..") || isAbsolute(inside)) continue;
    let owner: { name: string; dir: string } | undefined;
    for (const pkg of dirs) {
      const rest = relative(pkg.dir, path);
      if (rest.startsWith("..") || isAbsolute(rest)) continue;
      if (!owner || pkg.dir.length > owner.dir.length) owner = pkg;
    }
    if (!owner) return "could not map changed Rust files to Cargo packages";
    owned.add(owner.name);
  }
  return owned;
}

export function modulePath(targetRoot: string, file: string): string | null {
  if (file === targetRoot) return "";
  const base = dirname(targetRoot);
  const rel = relative(base, file).split(sep).join("/");
  if (rel.startsWith("..") || !rel.endsWith(".rs")) return null;
  const parts = rel.slice(0, -3).split("/");
  if (parts.at(-1) === "mod") parts.pop();
  if (parts.length === 0 || parts.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part)))
    return null;
  return parts.join("::");
}

interface Attribution {
  tests: RustCase[];
  problems: string[];
}

export function attributeTests(
  files: readonly string[],
  facts: (TestFacts[] | string)[],
  suites: Suite[],
  targets: Map<string, string>,
  outcomes: Map<string, Outcome>,
  root: string,
): Attribution {
  const tests: RustCase[] = [];
  const problems: string[] = [];
  files.forEach((file, index) => {
    const scanned = facts[index];
    if (typeof scanned === "string" || scanned === undefined) {
      problems.push(`tests in ${file} cannot be attributed: ${scanned ?? "no scan result"}`);
      return;
    }
    const seen = new Map<string, string>();
    const eligible = scanned.filter((test) => !test.disabled);
    for (const suite of suites) {
      const targetRoot = targets.get(
        `${suite["package-name"]}\0${suite["binary-name"]}\0${suite.kind}`,
      );
      if (!targetRoot) continue;
      const prefix = modulePath(targetRoot, join(root, file));
      if (prefix === null) continue;
      const qualify = (name: string) => (prefix ? `${prefix}::${name}` : name);
      const scannedNames = new Set(eligible.map((test) => qualify(test.name)));
      const claims = new Map<string, TestFacts[]>();
      for (const test of eligible) {
        const full = qualify(test.name);
        const rows = suite.testcases[full]
          ? [full]
          : Object.keys(suite.testcases).filter(
              (name) => name.startsWith(`${full}::`) && !scannedNames.has(name),
            );
        for (const row of rows) claims.set(row, [...(claims.get(row) ?? []), test]);
      }
      for (const [row, claimants] of claims) {
        const listed = suite.testcases[row];
        const owner = claimants[0];
        if (!listed || !owner) continue;
        const name = prefix ? row.slice(prefix.length + 2) : row;
        const previous = seen.get(name);
        if (previous) {
          problems.push(
            `test ${name} in ${file} runs in both ${previous} and ${suite["binary-id"]}`,
          );
          continue;
        }
        seen.set(name, suite["binary-id"]);
        const outcome = listed.ignored ? "skipped" : outcomes.get(`${suite["binary-id"]}\0${row}`);
        if (!outcome) {
          problems.push(`nextest did not report ${suite["binary-id"]} ${row}`);
          continue;
        }
        tests.push({
          file,
          name,
          identity: JSON.stringify([suite["binary-id"], row]),
          status: outcome,
          assertions: null,
          line: owner.line,
          ...(claimants.length > 1
            ? { claimants: claimants.map((test) => `${test.name}\0${test.hash}`).sort() }
            : {}),
        });
      }
    }
  });
  return { tests, problems };
}

export function runRustCensus(request: CensusRequest): RustRun {
  const unverified = (reason: string): RustRun => ({
    tests: [],
    focused: [],
    state: "unverified",
    reason,
    unverified: [reason],
  });
  const failed = (reason: string): RustRun => ({ tests: [], focused: [], state: "failed", reason });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("NEXTEST_")),
  ) as NodeJS.ProcessEnv;
  env.CARGO_TERM_COLOR = "never";
  const cargo = (args: string[], budget?: RunBudget) =>
    spawnWithBudget(
      "cargo",
      args,
      { cwd: request.cwd, env, encoding: "utf8", maxBuffer: 1 << 28 },
      budget,
    );

  const version = cargo(["nextest", "--version"], request.budget);
  const match = /cargo-nextest (\d+)\.(\d+)\.(\d+)/.exec(version.stdout ?? "");
  if (version.error || version.status !== 0 || !match)
    return unverified("cargo-nextest is not installed; install cargo-nextest 0.9.143 or later");
  if (match[1] !== "0" || match[2] !== "9" || Number(match[3]) < MINIMUM_PATCH)
    return unverified(
      `cargo-nextest ${match[1]}.${match[2]}.${match[3]} is not supported; install 0.9.143 or later in 0.9.x`,
    );

  const configPath = join(request.cwd, ".config", "nextest.toml");
  const refusal = nextestConfigRefusal(
    existsSync(configPath) ? readFileSync(configPath, "utf8") : null,
  );
  if (refusal) return unverified(refusal);

  const scratch = mkdtempSync(join(tmpdir(), "sniff-nextest-"));
  try {
    const configFile = join(scratch, "nextest.toml");
    const store = join(scratch, "store");
    writeFileSync(configFile, toolConfig(store));
    env.CARGO_TARGET_DIR = join(scratch, "target");
    const metadata = cargo(
      ["metadata", "--format-version", "1", "--no-deps", "--locked", "--offline"],
      request.budget,
    );
    if (metadata.error || metadata.status !== 0)
      return unverified("could not map changed Rust files to Cargo packages");
    const parsedMetadata = Metadata.safeParse(JSON.parse(metadata.stdout));
    if (!parsedMetadata.success) return unverified("cargo metadata returned an unexpected format");
    const packages = rustPackageScope(
      [...request.files, ...(request.scopeFiles ?? [])],
      parsedMetadata.data,
      request.root,
    );
    if (typeof packages === "string") return unverified(packages);
    if (packages.size === 0)
      return unverified("could not map changed Rust files to Cargo packages");
    const common = [
      ...[...packages].sort().flatMap((name) => ["-p", name]),
      "--tool-config-file",
      `sniff:${configFile}`,
      "--profile",
      PROFILE,
      "--ignore-default-filter",
    ];
    const targets = new Map<string, string>();
    for (const pkg of parsedMetadata.data.packages)
      for (const target of pkg.targets)
        for (const kind of target.kind)
          targets.set(
            `${pkg.name}\0${target.name}\0${LIBRARY_KINDS.has(kind) ? "lib" : kind}`,
            canonical(target.src_path),
          );

    const list = cargo(["nextest", "list", ...common, "--message-format", "json"], request.budget);
    if (list.error || list.status !== 0)
      return failed("cargo nextest could not build or list the tests");
    let summary: z.infer<typeof ListSummary>;
    try {
      const parsed = ListSummary.safeParse(JSON.parse(list.stdout));
      if (!parsed.success) return unverified("cargo nextest list returned an unexpected format");
      summary = parsed.data;
    } catch {
      return unverified("cargo nextest list did not return JSON");
    }
    const suites = Object.values(summary["rust-suites"]);

    const run = cargo(
      ["nextest", "run", ...common, "--no-fail-fast", "--retries", "0", "--no-tests", "pass"],
      request.budget,
    );
    if (run.error) return unverified(`cargo nextest run failed to start: ${run.error.message}`);
    const junitPath = join(store, PROFILE, "junit.xml");
    if (!existsSync(junitPath))
      return failed("cargo nextest run produced no JUnit report; the build may have failed");
    const outcomes = parseJunit(readFileSync(junitPath, "utf8"));
    rmSync(junitPath, { force: true });
    if (typeof outcomes === "string") return unverified(outcomes);

    const problems: string[] = [];
    const expected = new Set<string>();
    for (const suite of suites) {
      for (const [name, testcase] of Object.entries(suite.testcases)) {
        const match = testcase["filter-match"];
        if (match && match.status !== "matches" && match.reason !== "ignored") continue;
        const key = `${suite["binary-id"]}\0${name}`;
        expected.add(key);
        const outcome = outcomes.get(key);
        if (outcome === undefined)
          problems.push(`nextest did not report ${suite["binary-id"]} ${name}`);
        else if ((outcome === "skipped") !== testcase.ignored)
          problems.push(
            `nextest reported ${suite["binary-id"]} ${name} as ${outcome} against its listing`,
          );
      }
    }
    for (const key of outcomes.keys())
      if (!expected.has(key))
        problems.push(`nextest reported an unlisted test ${key.replace("\0", " ")}`);
    if (run.status !== 0 && ![...outcomes.values()].includes("failed"))
      problems.push(`cargo nextest run exited with ${run.status} without a failing test`);

    const sources = request.files.map((file) => {
      try {
        return { path: file, source: readFileSync(join(request.root, file), "utf8") };
      } catch {
        return { path: file, source: "" };
      }
    });
    const attributed = attributeTests(
      request.files,
      scanWithGrammar("rust", sources, request.budget),
      suites,
      targets,
      outcomes,
      canonical(request.root),
    );
    problems.push(...attributed.problems);
    if (problems.length) return { ...unverified(problems.join("; ")), tests: attributed.tests };
    const failing = [...outcomes.values()].filter((outcome) => outcome === "failed").length;
    return {
      tests: attributed.tests,
      focused: [],
      state: failing ? "failed" : "ok",
      reason: failing ? `${failing} Rust test${failing === 1 ? "" : "s"} failed` : null,
    };
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return unverified(`the Rust census failed: ${(error as Error).message}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
