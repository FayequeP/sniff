import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@actions/core";
import * as github from "@actions/github";
import * as output from "@sniffci/cli/output";
import { safeText } from "./safe-text.js";

type Binding = { repo: string; pr: number; base: string; head: string };
type Evidence = Binding & {
  candidate: string;
  policy: "enrolled" | "not_enrolled" | "unverified";
  findings: { kind: "violation" | "advisory"; surface: string; path: string; detail: string }[];
  truncated: boolean;
};
type Validator = { safeParse: (value: unknown) => { success: boolean; data?: unknown } };

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const validator = Reflect.get(output, "GateTamperEvidence") as Validator | undefined;
const SAFE_DETAILS = new Set([
  "The candidate policy lowers the minimum mutation threshold.",
  "The candidate policy stops requiring failures for test weakening.",
  "The candidate policy no longer requires mutation testing.",
  "The candidate policy changes the required gate to advisory mode.",
  "The candidate policy removes an approved workflow, job, and step identity.",
  "The candidate deletes the policy present in the immutable base.",
]);

export function parseTrustedEvidence(
  text: string,
  binding: Binding,
  schema: Validator | undefined = validator,
): Evidence | null {
  try {
    if (!schema || Buffer.byteLength(text) > 256_000) return null;
    const raw: unknown = JSON.parse(text);
    const parsed = schema.safeParse(raw);
    if (!parsed.success || !parsed.data || typeof parsed.data !== "object") return null;
    const value = parsed.data as {
      anchor: string;
      repository: string | null;
      pullRequest: number | null;
      baseSha: string | null;
      headSha: string | null;
      candidateSha: string | null;
      policy: Evidence["policy"];
      findings: { kind: "violation" | "advisory"; surface: string; path: string; detail: string }[];
    };
    if (
      value.anchor !== "external" ||
      value.repository?.toLowerCase() !== binding.repo.toLowerCase() ||
      value.pullRequest !== binding.pr ||
      value.baseSha !== binding.base ||
      value.headSha !== binding.head ||
      !value.candidateSha ||
      !SHA.test(value.candidateSha)
    )
      return null;
    return {
      ...binding,
      candidate: value.candidateSha,
      policy: value.policy,
      findings: value.findings.slice(0, 100).map((finding) => ({
        ...finding,
        detail: SAFE_DETAILS.has(finding.detail) ? finding.detail : "",
      })),
      truncated:
        value.findings.length > 100 ||
        (typeof raw === "object" && raw !== null && "truncated" in raw && raw.truncated === true),
    };
  } catch {
    return null;
  }
}

export function renderGate(evidence: Evidence | null): string {
  const lines = ["### Independently evaluated gate guard"];
  if (!evidence) {
    lines.push("Guard coverage is unverified. Do not infer protection from this report.");
    return lines.join("\n");
  }
  lines.push(
    `Base policy: ${evidence.policy.replaceAll("_", " ")}. Coverage is incomplete; findings are advisory.`,
    "Protection also requires an independently required check and policy read from the base SHA.",
  );
  for (const finding of evidence.findings.slice(0, 10)) {
    const label = finding.kind === "violation" ? "potential violation; advisory" : "advisory";
    lines.push(
      `- ${safeText(finding.path)} — ${finding.surface} (${label})${finding.detail ? `: ${safeText(finding.detail)}` : ""}`,
    );
  }
  if (!evidence.findings.length)
    lines.push("- No findings reported; incomplete coverage is not a verified pass.");
  if (evidence.truncated || evidence.findings.length > 10)
    lines.push("- Additional findings omitted.");
  return lines.join("\n");
}

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 90_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error("Git operation failed");
  return result.stdout.trim();
}

export async function runGate(cli: string): Promise<void> {
  core.setOutput("gate-status", "unverified");
  core.setOutput("gate-evidence", "");
  let directory: string | undefined;
  try {
    const token = core.getInput("token", { required: true });
    const required = core.getInput("require-policy") || "false";
    if (!["true", "false"].includes(required)) throw new Error("Invalid policy setting");
    const repo = github.context.repo;
    const repository = `${repo.owner}/${repo.repo}`;
    if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository)) throw new Error("Invalid repository");
    const payload = github.context.payload;
    const prText =
      github.context.eventName === "pull_request"
        ? String(payload.pull_request?.number ?? payload.number ?? "")
        : github.context.eventName === "workflow_run"
          ? core.getInput("guard-pr")
          : "";
    if (!/^[1-9]\d*$/.test(prText) || !Number.isSafeInteger(Number(prText))) {
      throw new Error("Missing PR binding");
    }
    const pr = Number(prText);
    const client = github.getOctokit(token);
    const getBinding = async (): Promise<Binding> => {
      const { data } = await client.rest.pulls.get({ ...repo, pull_number: pr });
      if (
        data.state !== "open" ||
        data.base.repo?.full_name.toLowerCase() !== repository.toLowerCase() ||
        !SHA.test(data.base.sha) ||
        !SHA.test(data.head.sha)
      )
        throw new Error("PR metadata is incomplete");
      return { repo: repository, pr, base: data.base.sha, head: data.head.sha };
    };
    const binding = await getBinding();
    const expectedBase =
      github.context.eventName === "pull_request"
        ? payload.pull_request?.base?.sha
        : core.getInput("guard-base");
    const expectedHead =
      github.context.eventName === "pull_request"
        ? payload.pull_request?.head?.sha
        : core.getInput("guard-head");
    if (binding.base !== expectedBase || binding.head !== expectedHead) throw new Error("Stale PR");
    const server = process.env.GITHUB_SERVER_URL || "https://github.com";
    const remote = `${server.replace(/\/$/, "")}/${repository}.git`;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "0",
    };
    for (const key of Object.keys(env)) {
      if (
        [
          "INPUT_TOKEN",
          "GITHUB_TOKEN",
          "GH_TOKEN",
          "ACTIONS_RUNTIME_TOKEN",
          "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
          "GIT_DIR",
          "GIT_WORK_TREE",
          "GIT_INDEX_FILE",
          "GIT_OBJECT_DIRECTORY",
          "GIT_ALTERNATE_OBJECT_DIRECTORIES",
          "GIT_CONFIG",
        ].includes(key) ||
        /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key) ||
        env[key] === token
      )
        delete env[key];
    }
    const auth = {
      ...env,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${remote}.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
    };
    directory = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "sniff-guard-"));
    git(directory, ["init", "--quiet"], env);
    git(directory, ["remote", "add", "origin", remote], env);
    const ref = `refs/pull/${pr}/merge`;
    git(
      directory,
      ["fetch", "--no-tags", "--depth=2", "origin", `+${ref}:refs/sniff/candidate`],
      auth,
    );
    const candidate = git(
      directory,
      ["rev-parse", "--verify", "refs/sniff/candidate^{commit}"],
      env,
    );
    if (!SHA.test(candidate)) throw new Error("Invalid candidate");
    git(directory, ["checkout", "--quiet", "--detach", binding.base], env);
    const args = [
      cli,
      "guard",
      "--base",
      binding.base,
      "--head",
      binding.head,
      "--candidate",
      candidate,
      "--repository",
      repository,
      "--pull-request",
      prText,
      ...(required === "true" ? ["--require-policy"] : []),
    ];
    const result = spawnSync(process.execPath, args, {
      cwd: directory,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 90_000,
      maxBuffer: 1024 * 1024,
    });
    if (result.error || ![0, 1, 2].includes(result.status ?? -1)) throw new Error("Guard failed");
    const raw: unknown = JSON.parse(result.stdout);
    const parsed = output.Verdict.safeParse(raw);
    if (!parsed.success || !raw || typeof raw !== "object")
      throw new Error("Invalid guard verdict");
    const evidence = (raw as { gateTamper?: unknown }).gateTamper;
    const masked = JSON.parse(
      output.serializeVerdict({ ...parsed.data, gateTamper: evidence } as output.Verdict),
    ) as { gateTamper?: unknown };
    const validated = parseTrustedEvidence(JSON.stringify(masked.gateTamper), binding);
    const current = await getBinding();
    const currentRef = git(directory, ["ls-remote", "origin", ref], auth).split(/\s+/)[0];
    if (
      !validated ||
      validated.candidate !== candidate ||
      current.base !== binding.base ||
      current.head !== binding.head ||
      currentRef !== candidate ||
      (result.status === 0 && !["pass", "skipped"].includes(parsed.data.status)) ||
      (result.status === 1 && parsed.data.status !== "fail") ||
      result.status === 2
    )
      throw new Error("Unverified guard output");
    const evidenceText = JSON.stringify({
      version: 1,
      anchor: "external",
      repository,
      pullRequest: pr,
      baseSha: binding.base,
      headSha: binding.head,
      candidateSha: candidate,
      policy: validated.policy,
      coverage: "incomplete",
      findings: validated.findings.map((finding) => ({
        ...finding,
        path: Array.from(finding.path).slice(0, 300).join(""),
        detail: finding.detail,
      })),
      truncated: validated.truncated,
    });
    core.setOutput("gate-status", result.status === 1 ? "fail" : "complete");
    core.setOutput("gate-evidence", evidenceText);
    await core.summary.addRaw(`${renderGate(validated)}\n`).write();
  } catch {
    core.warning("Sniff gate guard could not verify the current PR snapshot.");
    try {
      await core.summary.addRaw(`${renderGate(null)}\n`).write();
    } catch {}
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}
