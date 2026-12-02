import { crc32 } from "node:zlib";
import * as core from "@actions/core";
import * as github from "@actions/github";
import { serializeVerdict, Verdict } from "@sniffci/cli/output";
import { fromBufferPromise } from "yauzl";
import { parseTrustedEvidence, renderGate } from "./gate.js";
import { MAX_REPORT_BYTES } from "./report-limit.js";
import { safeText } from "./safe-text.js";

type Client = ReturnType<typeof github.getOctokit>;
type Repo = { owner: string; repo: string };
type Snapshot = {
  pr: number;
  head: string;
  base: string;
  runId: number;
  attempt: number;
  workflowId: number;
  runNumber: number;
  branch: string;
};
type Report = { scope: string; verdict: Verdict | null };

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const MARKER = "<!-- sniff-pr-comment:v1 -->";
const MAX_ARCHIVE = 2 * 1024 * 1024;
const MAX_COMMENT = 60_000;

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function sameRepo(value: unknown, repo: Repo): boolean {
  return (
    typeof value === "string" && value.toLowerCase() === `${repo.owner}/${repo.repo}`.toLowerCase()
  );
}

export function parseScopes(input: string): string[] {
  const scopes = input.split(",").map((scope) => scope.trim());
  if (
    scopes.length > 10 ||
    scopes.some((scope) => !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(scope)) ||
    new Set(scopes).size !== scopes.length
  ) {
    throw new Error("Invalid report scopes");
  }
  return scopes;
}

export async function resolveSnapshot(
  client: Client,
  repo: Repo,
  eventName: string,
  payload: typeof github.context.payload,
  workflow: string,
): Promise<Snapshot | null> {
  if (
    eventName !== "workflow_run" ||
    payload.action !== "completed" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.ya?ml$/.test(workflow)
  )
    return null;
  const event = payload.workflow_run;
  if (
    !event ||
    !integer(event.id) ||
    !integer(event.workflow_id) ||
    !integer(event.run_attempt) ||
    event.event !== "pull_request" ||
    event.status !== "completed" ||
    ["cancelled", "skipped"].includes(event.conclusion ?? "") ||
    !sameRepo(event.head_repository?.full_name, repo) ||
    typeof event.head_sha !== "string" ||
    !SHA.test(event.head_sha) ||
    typeof event.head_branch !== "string" ||
    !event.head_branch
  )
    return null;
  const [{ data: allowedWorkflow }, { data: run }] = await Promise.all([
    client.rest.actions.getWorkflow({ ...repo, workflow_id: workflow }),
    client.rest.actions.getWorkflowRun({ ...repo, run_id: event.id }),
  ]);
  if (
    allowedWorkflow.id !== event.workflow_id ||
    run.id !== event.id ||
    run.workflow_id !== allowedWorkflow.id ||
    run.run_attempt !== event.run_attempt ||
    !integer(run.run_number) ||
    run.event !== "pull_request" ||
    run.status !== "completed" ||
    ["cancelled", "skipped"].includes(run.conclusion ?? "") ||
    run.head_sha !== event.head_sha ||
    run.head_branch !== event.head_branch ||
    !sameRepo(run.repository?.full_name, repo) ||
    !sameRepo(run.head_repository?.full_name, repo)
  )
    return null;
  const associations = [event.pull_requests, run.pull_requests];
  if (
    associations.some(
      (pulls) =>
        pulls != null &&
        (!Array.isArray(pulls) || pulls.length > 1 || pulls.some((pull) => !integer(pull?.number))),
    )
  )
    return null;
  const numbers = associations.flatMap((pulls) =>
    Array.isArray(pulls) ? pulls.map((pull) => pull.number) : [],
  );
  if (numbers.length === 0 || numbers.some((number) => number !== numbers[0])) return null;
  const branch = event.head_branch;
  const pulls = await client.paginate(client.rest.pulls.list, {
    ...repo,
    state: "open",
    head: `${repo.owner}:${branch}`,
    per_page: 100,
  });
  const matches = pulls.filter(
    (pr) =>
      pr.state === "open" &&
      pr.head.ref === run.head_branch &&
      pr.head.sha === run.head_sha &&
      sameRepo(pr.head.repo?.full_name, repo) &&
      sameRepo(pr.base.repo?.full_name, repo) &&
      SHA.test(pr.base.sha),
  );
  if (matches.length !== 1) return null;
  const pr = matches[0];
  if (!pr || !integer(pr.number) || pr.number !== numbers[0]) return null;
  const runs = await client.paginate(client.rest.actions.listWorkflowRuns, {
    ...repo,
    workflow_id: allowedWorkflow.id,
    event: "pull_request",
    head_sha: run.head_sha,
    branch,
    per_page: 100,
  });
  if (runs.some((other) => other.run_number > run.run_number)) return null;
  return {
    pr: pr.number,
    head: run.head_sha,
    base: pr.base.sha,
    runId: run.id,
    attempt: event.run_attempt,
    workflowId: run.workflow_id,
    runNumber: run.run_number,
    branch,
  };
}

export async function readArchive(buffer: Buffer): Promise<string> {
  if (buffer.length > MAX_ARCHIVE) throw new Error("Archive too large");
  const zip = await fromBufferPromise(buffer, { strictFileNames: true, validateEntrySizes: true });
  try {
    if (zip.entryCount !== 1) throw new Error("Unexpected archive entries");
    let result: string | undefined;
    for await (const entry of zip.eachEntry()) {
      const type = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (
        entry.fileName !== "report.json" ||
        (type !== 0 && type !== 0x8000) ||
        (entry.externalFileAttributes & 0x10) !== 0 ||
        entry.isEncrypted() ||
        entry.uncompressedSize > MAX_REPORT_BYTES ||
        entry.compressedSize > MAX_ARCHIVE
      )
        throw new Error("Unexpected archive entry");
      const header = await zip.readLocalFileHeaderPromise(entry);
      if (
        !header.fileName.equals(Buffer.from("report.json")) ||
        header.compressionMethod !== entry.compressionMethod ||
        header.generalPurposeBitFlag !== entry.generalPurposeBitFlag ||
        ((entry.generalPurposeBitFlag & 8) === 0 &&
          (header.crc32 !== entry.crc32 ||
            header.compressedSize !== entry.compressedSize ||
            header.uncompressedSize !== entry.uncompressedSize))
      )
        throw new Error("Mismatched archive header");
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk as Uint8Array);
        length += bytes.length;
        if (length > MAX_REPORT_BYTES) {
          stream.destroy();
          throw new Error("Report too large");
        }
        chunks.push(bytes);
      }
      const bytes = Buffer.concat(chunks);
      if (bytes.length !== entry.uncompressedSize || crc32(bytes) !== entry.crc32) {
        throw new Error("Corrupt report");
      }
      result = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    }
    if (result === undefined) throw new Error("Missing report");
    return result;
  } finally {
    zip.close();
  }
}

export function parseReport(text: string, snapshot: Snapshot): Verdict | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const report = value as Record<string, unknown>;
    if (
      Object.keys(report).sort().join(",") !== "attempt,base,head,runId,schema,verdict" ||
      report.schema !== "sniff.comment/v1" ||
      report.runId !== String(snapshot.runId) ||
      report.attempt !== String(snapshot.attempt) ||
      report.head !== snapshot.head ||
      report.base !== snapshot.base
    )
      return null;
    const parsed = Verdict.safeParse(report.verdict);
    if (!parsed.success) return null;
    if (
      parsed.data.head !== snapshot.head &&
      !(parsed.data.head === null && ["error", "budget_exceeded"].includes(parsed.data.status))
    )
      return null;
    return JSON.parse(serializeVerdict(parsed.data)) as Verdict;
  } catch {
    return null;
  }
}

async function download(repo: Repo, id: number, token: string): Promise<Buffer> {
  const api = process.env.GITHUB_API_URL || "https://api.github.com";
  const url = `${api.replace(/\/$/, "")}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/actions/artifacts/${id}/zip`;
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.body) throw new Error("Artifact download failed");
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_ARCHIVE) throw new Error("Archive too large");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > MAX_ARCHIVE) throw new Error("Archive too large");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function collectReports(
  client: Client,
  repo: Repo,
  snapshot: Snapshot,
  scopes: string[],
  token: string,
  getArchive = download,
): Promise<Report[]> {
  const artifacts = await client.paginate(client.rest.actions.listWorkflowRunArtifacts, {
    ...repo,
    run_id: snapshot.runId,
    per_page: 100,
  });
  const reports: Report[] = [];
  for (const scope of scopes) {
    const matches = artifacts.filter(
      (item) => item.name === `sniff-report-${snapshot.attempt}-${scope}`,
    );
    const artifact = matches[0];
    if (
      matches.length !== 1 ||
      !artifact ||
      !integer(artifact.id) ||
      artifact.expired ||
      !Number.isSafeInteger(artifact.size_in_bytes) ||
      artifact.size_in_bytes < 0 ||
      artifact.size_in_bytes > MAX_ARCHIVE
    ) {
      reports.push({ scope, verdict: null });
      continue;
    }
    try {
      const text = await readArchive(await getArchive(repo, artifact.id, token));
      reports.push({ scope, verdict: parseReport(text, snapshot) });
    } catch {
      reports.push({ scope, verdict: null });
    }
  }
  return reports;
}

export function renderComment(
  head: string,
  reports: Report[],
  snippets: boolean,
  gate: ReturnType<typeof parseTrustedEvidence> = null,
): string {
  const lines = [
    MARKER,
    "## Sniff report",
    "",
    `Analyzed head: \`${head}\``,
    "",
    "This is an **unverified PR-produced report**, not an enforcement result. PR code can forge it.",
  ];
  let omitted = false;
  const scopeLimit = Math.floor((MAX_COMMENT - 16_000) / Math.max(1, reports.length));
  for (const { scope, verdict } of reports) {
    const section = ["", `### ${safeText(scope)}`];
    if (!verdict) {
      section.push(
        "Incomplete: this scope has no valid report for the current run and attempt. Rerun all jobs.",
      );
      lines.push(...section);
      continue;
    }
    section.push(
      `Verdict: **${verdict.status}**`,
      verdict.score.killRate === null ? "No mutants scored." : `Killed: ${verdict.score.killed}.`,
      `Surviving: ${verdict.score.survived}; uncovered: ${verdict.score.noCoverage}.`,
      "",
      "**Surviving or uncovered mutants**",
    );
    let length = Buffer.byteLength(section.join("\n"));
    let ceiling = Math.floor(scopeLimit / 2);
    const append = (value: string) => {
      const size = Buffer.byteLength(value) + 1;
      if (length + size > ceiling) {
        omitted = true;
        return;
      }
      section.push(value);
      length += size;
    };
    for (const mutant of verdict.mutants.slice(0, 100)) {
      append(`- ${safeText(mutant.file)}:${mutant.line} (${mutant.status})`);
      if (snippets) {
        append(`  - Original: ${safeText(mutant.original)}`);
        append(`  - Replacement: ${safeText(mutant.replacement)}`);
      }
    }
    if (!verdict.mutants.length) append("- None reported.");
    if (verdict.mutants.length > 100) omitted = true;
    section.push("", "**Test weakening findings**");
    length += Buffer.byteLength("\n\n**Test weakening findings**");
    ceiling = scopeLimit - 100;
    for (const finding of verdict.weakening.slice(0, 100)) {
      append(`- ${safeText(finding.file)}:${finding.line} — ${finding.rule} (${finding.severity})`);
    }
    if (!verdict.weakening.length) append("- None reported.");
    if (verdict.weakening.length > 100) omitted = true;
    lines.push(...section);
  }
  lines.push(
    "",
    renderGate(gate),
    "",
    "**Fix prompt**",
    "Review the reported locations, strengthen the relevant tests, and rerun Sniff. Check incomplete or skipped analysis before relying on the result.",
  );
  return `${lines.join("\n")}${omitted ? "\n\n_Report truncated; see the analysis job for details._" : ""}`;
}

export async function updateComment(
  client: Client,
  repo: Repo,
  snapshot: Snapshot,
  body: string,
  stillCurrent: () => Promise<boolean>,
): Promise<boolean> {
  const comments = await client.paginate(client.rest.issues.listComments, {
    ...repo,
    issue_number: snapshot.pr,
    per_page: 100,
  });
  const canonical = comments
    .filter(
      (comment) =>
        comment.user?.login === "github-actions[bot]" &&
        comment.user.type === "Bot" &&
        comment.body?.startsWith(`${MARKER}\n`),
    )
    .sort((a, b) => a.id - b.id)[0];
  if (!(await stillCurrent())) return false;
  if (canonical) {
    await client.rest.issues.updateComment({ ...repo, comment_id: canonical.id, body });
  } else {
    await client.rest.issues.createComment({ ...repo, issue_number: snapshot.pr, body });
  }
  return true;
}

function sameSnapshot(a: Snapshot | null, b: Snapshot): boolean {
  return (
    !!a && Object.keys(b).every((key) => a[key as keyof Snapshot] === b[key as keyof Snapshot])
  );
}

export async function runComment(operation: "comment-guard" | "comment-publish"): Promise<void> {
  core.setOutput("allowed", "false");
  try {
    const token = core.getInput("token", { required: true });
    const workflow = core.getInput("producer-workflow", { required: true });
    const repo = github.context.repo;
    const client = github.getOctokit(token);
    const resolve = () =>
      resolveSnapshot(client, repo, github.context.eventName, github.context.payload, workflow);
    const snapshot = await resolve();
    if (!snapshot) {
      await core.summary
        .addRaw(
          "Sniff comment skipped: the producer run is not associated with a unique, current same-repository PR. Forks use the analysis job summary.\n",
        )
        .write();
      return;
    }
    if (operation === "comment-guard") {
      core.setOutput("allowed", "true");
      core.setOutput("pr", snapshot.pr);
      core.setOutput("head", snapshot.head);
      core.setOutput("base-sha", snapshot.base);
      core.setOutput("run-id", snapshot.runId);
      core.setOutput("run-attempt", snapshot.attempt);
      return;
    }
    const expected = [
      ["guard-pr", String(snapshot.pr)],
      ["guard-head", snapshot.head],
      ["guard-base", snapshot.base],
      ["guard-run", String(snapshot.runId)],
      ["guard-attempt", String(snapshot.attempt)],
    ];
    if (expected.some(([key, value]) => !key || core.getInput(key) !== value)) return;
    const snippets = core.getInput("include-snippets") || "false";
    if (!["true", "false"].includes(snippets)) throw new Error("Invalid snippet setting");
    const reports = await collectReports(
      client,
      repo,
      snapshot,
      parseScopes(core.getInput("scopes") || "default"),
      token,
    );
    const gate = parseTrustedEvidence(core.getInput("guard-evidence"), {
      repo: `${repo.owner}/${repo.repo}`,
      pr: snapshot.pr,
      base: snapshot.base,
      head: snapshot.head,
    });
    const body = renderComment(snapshot.head, reports, snippets === "true", gate);
    if (
      !(await updateComment(client, repo, snapshot, body, async () =>
        sameSnapshot(await resolve(), snapshot),
      ))
    ) {
      await core.summary
        .addRaw("Sniff comment skipped because the PR or producer run changed.\n")
        .write();
    }
  } catch {
    core.warning("Sniff could not publish the optional PR comment; see the analysis job summary.");
    try {
      await core.summary
        .addRaw("Sniff could not publish the optional comment. See the analysis job summary.\n")
        .write();
    } catch {}
  }
}
