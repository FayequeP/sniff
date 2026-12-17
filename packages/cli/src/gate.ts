import { execFileSync } from "node:child_process";
import { TextDecoder } from "node:util";
import { parseDocument } from "yaml";
import { z } from "zod";
import { compareEngines } from "./gate-engines.js";
import { compareSelection } from "./gate-selection.js";
import type { GateComparison, GateFinding, GatePolicy, GateSnapshot } from "./gate-types.js";
import { compareWorkflows } from "./gate-workflow.js";
import {
  buildVerdict,
  DEFAULT_THRESHOLD,
  type GateTamperEvidence,
  type Verdict,
} from "./verdict.js";

const POLICY_PATH = ".sniff-policy.json";
const MAX_TREE_BYTES = 8 * 1024 * 1024;
const MAX_CONFIG_BYTES = 128 * 1024;
const MAX_CONFIG_FILES = 1024;
const MAX_TEST_WITNESSES = 128;
const MAX_FINDINGS = 100;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const WORKFLOW_PATH = /^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/;
const ID = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const Policy = z.strictObject({
  version: z.literal(1),
  minimumThreshold: z.number().min(0).max(1),
  failOnWeakening: z.boolean(),
  requireMutation: z.boolean(),
  mode: z.enum(["gate", "advisory"]),
  workflows: z
    .array(
      z.strictObject({
        path: z.string().regex(WORKFLOW_PATH),
        job: z.string().regex(ID),
        step: z.string().regex(ID),
      }),
    )
    .min(1)
    .max(32),
});

export interface GateOptions {
  cwd: string;
  base: string;
  head: string;
  candidate: string;
  repository?: string;
  pullRequest?: number;
  requirePolicy?: boolean;
}

interface Entry {
  mode: string;
  type: string;
  oid: string;
}

class GuardError extends Error {}

function relevant(path: string): boolean {
  if (path === POLICY_PATH || WORKFLOW_PATH.test(path)) return true;
  const name = path.slice(path.lastIndexOf("/") + 1);
  return (
    /^(?:package\.json|pyproject\.toml|setup\.cfg|tox\.ini|pytest\.ini|\.pytest\.ini|pytest\.toml|conftest\.py)$/.test(
      name,
    ) ||
    /^\.?stryker\.(?:conf|config)\.(?:json|js|mjs|cjs)$/.test(name) ||
    /(?:^|\/)\.cargo\/mutants\.toml$/.test(path) ||
    /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/.test(
      name,
    )
  );
}

function testWitness(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return /^(?:test_.*\.py|.*_test\.py|.*\.(?:test|spec)\.[cm]?[jt]sx?)$/.test(name);
}

function readPolicy(text: string): GatePolicy | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    const document = parseDocument(text, { uniqueKeys: true, strict: true });
    if (document.errors.length || document.warnings.length) return undefined;
    const result = Policy.safeParse(parsed);
    if (!result.success) return undefined;
    const identities = result.data.workflows.map((workflow) =>
      JSON.stringify([workflow.path, workflow.job, workflow.step]),
    );
    return new Set(identities).size === identities.length ? result.data : undefined;
  } catch {
    return undefined;
  }
}

function comparePolicy(base: GatePolicy, candidate: GatePolicy): GateFinding[] {
  const findings: GateFinding[] = [];
  const violation = (detail: string) =>
    findings.push({ kind: "violation", surface: "policy", path: POLICY_PATH, detail });
  if (candidate.minimumThreshold < base.minimumThreshold) {
    violation("The candidate policy lowers the minimum mutation threshold.");
  }
  if (base.failOnWeakening && !candidate.failOnWeakening) {
    violation("The candidate policy stops requiring failures for test weakening.");
  }
  if (base.requireMutation && !candidate.requireMutation) {
    violation("The candidate policy no longer requires mutation testing.");
  }
  if (base.mode === "gate" && candidate.mode !== "gate") {
    violation("The candidate policy changes the required gate to advisory mode.");
  }
  for (const workflow of base.workflows) {
    if (
      !candidate.workflows.some(
        (next) =>
          next.path === workflow.path && next.job === workflow.job && next.step === workflow.step,
      )
    ) {
      violation("The candidate policy removes an approved workflow, job, and step identity.");
    }
  }
  return findings;
}

export function runGate(options: GateOptions): Verdict {
  const started = performance.now();
  let threshold = DEFAULT_THRESHOLD;
  const external = options.repository !== undefined || options.pullRequest !== undefined;
  const evidence: GateTamperEvidence = {
    version: 1,
    anchor: external ? "external" : "local",
    repository: options.repository ?? null,
    pullRequest: options.pullRequest ?? null,
    baseSha: options.base || null,
    headSha: options.head || null,
    candidateSha: options.candidate || null,
    policy: "unverified",
    coverage: "incomplete",
    findings: [
      {
        kind: "advisory",
        surface: "policy",
        path: POLICY_PATH,
        detail:
          "Coverage is incomplete and blocking is disabled pending the approved corpus. This advisory scan is not protection.",
      },
    ],
  };
  const finish = (error?: string): Verdict => {
    if (error) {
      evidence.findings.push({
        kind: "advisory",
        surface: "policy",
        path: POLICY_PATH,
        detail: error,
      });
    }
    return buildVerdict({
      base: evidence.baseSha,
      head: evidence.headSha,
      threshold,
      gateTamper: evidence,
      error: error ? { code: "git", message: error } : null,
      durationMs: performance.now() - started,
    });
  };
  try {
    if (![options.base, options.head, options.candidate].every((sha) => SHA.test(sha))) {
      throw new GuardError("The base, head, and candidate must be full lowercase Git commit IDs.");
    }
    if (
      external &&
      (!options.repository ||
        !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(options.repository) ||
        !Number.isSafeInteger(options.pullRequest) ||
        (options.pullRequest ?? 0) < 1)
    ) {
      throw new GuardError("Repository and pull request must be supplied together.");
    }

    const deadline = Date.now() + 30_000;
    const environment: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      SYSTEMROOT: process.env.SYSTEMROOT,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
    };
    const runGit = (args: string[], maxBuffer = MAX_TREE_BYTES): Buffer => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new GuardError("The static Git inventory exceeded its time limit.");
      try {
        return execFileSync("git", ["--no-lazy-fetch", "-C", options.cwd, ...args], {
          env: environment,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: remaining,
          maxBuffer,
        });
      } catch {
        throw new GuardError(
          "The immutable Git objects could not be read within the guard limits.",
        );
      }
    };
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const readText = (data: Buffer): string => decoder.decode(data);
    const objectFormat = readText(runGit(["rev-parse", "--show-object-format"], 1024)).trim();
    const objectIdLength = objectFormat === "sha1" ? 40 : objectFormat === "sha256" ? 64 : 0;
    if (
      !objectIdLength ||
      ![options.base, options.head, options.candidate].every((sha) => sha.length === objectIdLength)
    ) {
      throw new GuardError(
        "Commit IDs must be full object IDs for the repository's Git object format.",
      );
    }
    for (const sha of new Set([options.base, options.head, options.candidate])) {
      if (readText(runGit(["cat-file", "-t", sha], 1024)).trim() !== "commit") {
        throw new GuardError("A supplied Git object is not a commit.");
      }
    }
    if (external) {
      const commit = readText(runGit(["cat-file", "commit", options.candidate], MAX_CONFIG_BYTES));
      const parents = commit
        .split("\n\n", 1)[0]
        ?.split("\n")
        .filter((line) => line.startsWith("parent "))
        .map((line) => line.slice(7));
      if (parents?.length !== 2 || parents[0] !== options.base || parents[1] !== options.head) {
        throw new GuardError(
          "The merge candidate does not have the supplied base and head parents.",
        );
      }
    }

    const tree = (sha: string): Map<string, Entry> => {
      const output = readText(runGit(["ls-tree", "-r", "-z", "--full-tree", sha]));
      const entries = new Map<string, Entry>();
      for (const record of output.split("\0")) {
        if (!record) continue;
        const match = /^(\d{6}) (\w+) ([a-f0-9]+)\t([\s\S]+)$/.exec(record);
        if (!match?.[1] || !match[2] || !match[3] || !match[4]) {
          throw new GuardError("The Git tree inventory could not be parsed safely.");
        }
        entries.set(match[4], { mode: match[1], type: match[2], oid: match[3] });
      }
      return entries;
    };
    const baseTree = tree(options.base);
    const candidateTree = tree(options.candidate);
    const changed = new Set<string>();
    for (const path of new Set([...baseTree.keys(), ...candidateTree.keys()])) {
      const before = baseTree.get(path);
      const after = candidateTree.get(path);
      if (!before || !after || before.mode !== after.mode || before.oid !== after.oid) {
        changed.add(path);
      }
    }
    const witnesses = [...baseTree]
      .filter(([path, entry]) => {
        const next = candidateTree.get(path);
        return (
          testWitness(path) &&
          entry.type === "blob" &&
          ["100644", "100755"].includes(entry.mode) &&
          next?.mode === entry.mode &&
          next.oid === entry.oid
        );
      })
      .map(([path]) => path)
      .sort();
    if (witnesses.length > MAX_TEST_WITNESSES) {
      evidence.findings.push({
        kind: "advisory",
        surface: "test_selection",
        path: ".",
        detail:
          "Only a bounded subset of unchanged test files can be inspected as selection witnesses.",
      });
    }
    const witnessPaths = new Set(witnesses.slice(0, MAX_TEST_WITNESSES));
    const blobCache = new Map<string, string | null>();
    const snapshot = (entries: Map<string, Entry>): GateSnapshot => {
      const files = new Map<string, string>();
      const unreadable = new Set<string>();
      for (const [path, entry] of entries) {
        if (
          path.endsWith(".py") &&
          (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode))
        ) {
          unreadable.add(path);
        }
      }
      const configFiles = [...entries].filter(([path]) => relevant(path));
      if (configFiles.length > MAX_CONFIG_FILES) {
        throw new GuardError(
          "The repository has too many configuration files for this static guard.",
        );
      }
      const wanted = [...entries].filter(([path]) => relevant(path) || witnessPaths.has(path));
      for (const [path, entry] of wanted) {
        if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode)) {
          unreadable.add(path);
          continue;
        }
        if (blobCache.has(entry.oid)) {
          const cached = blobCache.get(entry.oid);
          if (cached === null || cached === undefined) unreadable.add(path);
          else files.set(path, cached);
          continue;
        }
        try {
          const size = Number(readText(runGit(["cat-file", "-s", entry.oid], 1024)).trim());
          if (!Number.isSafeInteger(size) || size < 0 || size > MAX_CONFIG_BYTES) {
            blobCache.set(entry.oid, null);
            unreadable.add(path);
            continue;
          }
          const text = readText(runGit(["cat-file", "blob", entry.oid], MAX_CONFIG_BYTES + 1));
          if (text.includes("\0")) {
            blobCache.set(entry.oid, null);
            unreadable.add(path);
          } else {
            blobCache.set(entry.oid, text);
            files.set(path, text);
          }
        } catch (error) {
          if (error instanceof GuardError) throw error;
          blobCache.set(entry.oid, null);
          unreadable.add(path);
        }
      }
      return { paths: new Set(entries.keys()), files, unreadable };
    };
    const comparison: GateComparison = {
      base: snapshot(baseTree),
      candidate: snapshot(candidateTree),
      changed,
    };
    const basePolicyText = comparison.base.files.get(POLICY_PATH);
    const policy = basePolicyText === undefined ? undefined : readPolicy(basePolicyText);
    if (!policy && (comparison.base.paths.has(POLICY_PATH) || options.requirePolicy)) {
      throw new GuardError("The required base policy is missing, unreadable, or invalid.");
    }
    if (policy) {
      evidence.policy = "enrolled";
      threshold = policy.minimumThreshold;
      const candidatePolicyText = comparison.candidate.files.get(POLICY_PATH);
      if (!comparison.candidate.paths.has(POLICY_PATH)) {
        evidence.findings.push({
          kind: "violation",
          surface: "policy",
          path: POLICY_PATH,
          detail: "The candidate deletes the policy present in the immutable base.",
        });
      } else if (candidatePolicyText === undefined) {
        evidence.findings.push({
          kind: "advisory",
          surface: "policy",
          path: POLICY_PATH,
          detail: "The candidate policy is not a readable regular JSON file.",
        });
      } else {
        const candidatePolicy = readPolicy(candidatePolicyText);
        if (candidatePolicy) evidence.findings.push(...comparePolicy(policy, candidatePolicy));
        else {
          evidence.findings.push({
            kind: "advisory",
            surface: "policy",
            path: POLICY_PATH,
            detail: "The candidate policy could not be parsed unambiguously.",
          });
        }
      }
      evidence.findings.push(...compareWorkflows(comparison, policy));
    } else {
      evidence.policy = "not_enrolled";
      evidence.findings.push({
        kind: "advisory",
        surface: "policy",
        path: POLICY_PATH,
        detail:
          "No policy is enrolled in the base; a candidate-only policy cannot protect this scan.",
      });
    }
    evidence.findings.push(...compareEngines(comparison), ...compareSelection(comparison));
    if (!policy) {
      evidence.findings = evidence.findings.map((finding) => ({ ...finding, kind: "advisory" }));
    }
    if (evidence.findings.length > MAX_FINDINGS) {
      evidence.findings = [
        ...evidence.findings.slice(0, MAX_FINDINGS - 1),
        {
          kind: "advisory",
          surface: "policy",
          path: POLICY_PATH,
          detail: "Additional findings were omitted.",
        },
      ];
    }
    return finish();
  } catch (error) {
    return finish(
      error instanceof GuardError
        ? error.message
        : "The static guard could not verify the immutable snapshot.",
    );
  }
}
