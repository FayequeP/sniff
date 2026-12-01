import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  Verdict,
  context,
  getInput,
  getOctokit,
  output_exports,
  serializeVerdict,
  setOutput,
  summary,
  warning
} from "./chunk-WYY4VVT2.js";

// src/gate.ts
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// src/safe-text.ts
function safeText(value) {
  const chars = Array.from(value);
  return `${chars.slice(0, 300).join("")}${chars.length > 300 ? "\u2026" : ""}`.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/@/g, "@\u200B").replace(/[\\`*_{}[\]()#+.!|~:/-]/g, "\\$&");
}

// src/gate.ts
var SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
var validator = Reflect.get(output_exports, "GateTamperEvidence");
var SAFE_DETAILS = /* @__PURE__ */ new Set([
  "The candidate policy lowers the minimum mutation threshold.",
  "The candidate policy stops requiring failures for test weakening.",
  "The candidate policy no longer requires mutation testing.",
  "The candidate policy changes the required gate to advisory mode.",
  "The candidate policy removes an approved workflow, job, and step identity.",
  "The candidate deletes the policy present in the immutable base."
]);
function parseTrustedEvidence(text, binding, schema = validator) {
  try {
    if (!schema || Buffer.byteLength(text) > 256e3) return null;
    const raw = JSON.parse(text);
    const parsed = schema.safeParse(raw);
    if (!parsed.success || !parsed.data || typeof parsed.data !== "object") return null;
    const value = parsed.data;
    if (value.anchor !== "external" || value.repository?.toLowerCase() !== binding.repo.toLowerCase() || value.pullRequest !== binding.pr || value.baseSha !== binding.base || value.headSha !== binding.head || !value.candidateSha || !SHA.test(value.candidateSha))
      return null;
    return {
      ...binding,
      candidate: value.candidateSha,
      policy: value.policy,
      findings: value.findings.slice(0, 100).map((finding) => ({
        ...finding,
        detail: SAFE_DETAILS.has(finding.detail) ? finding.detail : ""
      })),
      truncated: value.findings.length > 100 || typeof raw === "object" && raw !== null && "truncated" in raw && raw.truncated === true
    };
  } catch {
    return null;
  }
}
function renderGate(evidence) {
  const lines = ["### Independently evaluated gate guard"];
  if (!evidence) {
    lines.push("Guard coverage is unverified. Do not infer protection from this report.");
    return lines.join("\n");
  }
  lines.push(
    `Base policy: ${evidence.policy.replaceAll("_", " ")}. Coverage is incomplete; findings are advisory.`,
    "Protection also requires an independently required check and policy read from the base SHA."
  );
  for (const finding of evidence.findings.slice(0, 10)) {
    const label = finding.kind === "violation" ? "potential violation; advisory" : "advisory";
    lines.push(
      `- ${safeText(finding.path)} \u2014 ${finding.surface} (${label})${finding.detail ? `: ${safeText(finding.detail)}` : ""}`
    );
  }
  if (!evidence.findings.length)
    lines.push("- No findings reported; incomplete coverage is not a verified pass.");
  if (evidence.truncated || evidence.findings.length > 10)
    lines.push("- Additional findings omitted.");
  return lines.join("\n");
}
function git(cwd, args, env) {
  const result = spawnSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 9e4,
    maxBuffer: 1024 * 1024
  });
  if (result.error || result.status !== 0) throw new Error("Git operation failed");
  return result.stdout.trim();
}
async function runGate(cli) {
  setOutput("gate-status", "unverified");
  setOutput("gate-evidence", "");
  let directory;
  try {
    const token = getInput("token", { required: true });
    const required = getInput("require-policy") || "false";
    if (!["true", "false"].includes(required)) throw new Error("Invalid policy setting");
    const repo = context.repo;
    const repository = `${repo.owner}/${repo.repo}`;
    if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository)) throw new Error("Invalid repository");
    const payload = context.payload;
    const prText = context.eventName === "pull_request" ? String(payload.pull_request?.number ?? payload.number ?? "") : context.eventName === "workflow_run" ? getInput("guard-pr") : "";
    if (!/^[1-9]\d*$/.test(prText) || !Number.isSafeInteger(Number(prText))) {
      throw new Error("Missing PR binding");
    }
    const pr = Number(prText);
    const client = getOctokit(token);
    const getBinding = async () => {
      const { data } = await client.rest.pulls.get({ ...repo, pull_number: pr });
      if (data.state !== "open" || data.base.repo?.full_name.toLowerCase() !== repository.toLowerCase() || !SHA.test(data.base.sha) || !SHA.test(data.head.sha))
        throw new Error("PR metadata is incomplete");
      return { repo: repository, pr, base: data.base.sha, head: data.head.sha };
    };
    const binding = await getBinding();
    const expectedBase = context.eventName === "pull_request" ? payload.pull_request?.base?.sha : getInput("guard-base");
    const expectedHead = context.eventName === "pull_request" ? payload.pull_request?.head?.sha : getInput("guard-head");
    if (binding.base !== expectedBase || binding.head !== expectedHead) throw new Error("Stale PR");
    const server = process.env.GITHUB_SERVER_URL || "https://github.com";
    const remote = `${server.replace(/\/$/, "")}/${repository}.git`;
    const env = {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "0"
    };
    for (const key of Object.keys(env)) {
      if ([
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
        "GIT_CONFIG"
      ].includes(key) || /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key) || env[key] === token)
        delete env[key];
    }
    const auth = {
      ...env,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${remote}.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`
    };
    directory = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "sniff-guard-"));
    git(directory, ["init", "--quiet"], env);
    git(directory, ["remote", "add", "origin", remote], env);
    const ref = `refs/pull/${pr}/merge`;
    git(
      directory,
      ["fetch", "--no-tags", "--depth=2", "origin", `+${ref}:refs/sniff/candidate`],
      auth
    );
    const candidate = git(
      directory,
      ["rev-parse", "--verify", "refs/sniff/candidate^{commit}"],
      env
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
      ...required === "true" ? ["--require-policy"] : []
    ];
    const result = spawnSync(process.execPath, args, {
      cwd: directory,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 9e4,
      maxBuffer: 1024 * 1024
    });
    if (result.error || ![0, 1, 2].includes(result.status ?? -1)) throw new Error("Guard failed");
    const raw = JSON.parse(result.stdout);
    const parsed = Verdict.safeParse(raw);
    if (!parsed.success || !raw || typeof raw !== "object")
      throw new Error("Invalid guard verdict");
    const evidence = raw.gateTamper;
    const masked = JSON.parse(
      serializeVerdict({ ...parsed.data, gateTamper: evidence })
    );
    const validated = parseTrustedEvidence(JSON.stringify(masked.gateTamper), binding);
    const current = await getBinding();
    const currentRef = git(directory, ["ls-remote", "origin", ref], auth).split(/\s+/)[0];
    if (!validated || validated.candidate !== candidate || current.base !== binding.base || current.head !== binding.head || currentRef !== candidate || result.status === 0 && !["pass", "skipped"].includes(parsed.data.status) || result.status === 1 && parsed.data.status !== "fail" || result.status === 2)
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
        detail: finding.detail
      })),
      truncated: validated.truncated
    });
    setOutput("gate-status", result.status === 1 ? "fail" : "complete");
    setOutput("gate-evidence", evidenceText);
    await summary.addRaw(`${renderGate(validated)}
`).write();
  } catch {
    warning("Sniff gate guard could not verify the current PR snapshot.");
    try {
      await summary.addRaw(`${renderGate(null)}
`).write();
    } catch {
    }
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}

export {
  safeText,
  parseTrustedEvidence,
  renderGate,
  runGate
};
