import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "@actions/core";
import * as github from "@actions/github";
import { renderMarkdown, serializeVerdict, Verdict } from "@sniffci/cli/output";
import { deletionManifest, MAX_MANIFEST_BYTES, waivableDeletions } from "./deletions.js";
import { MAX_REPORT_BYTES } from "./report-limit.js";

type Result = Verdict;
type Octokit = ReturnType<typeof github.getOctokit>;
type Conclusion = "success" | "failure" | "neutral";
type Annotation = {
  path: string;
  start_line: number;
  end_line: number;
  annotation_level: "warning" | "failure";
  message: string;
};

const LIMIT = 65_535;
const CLI = fileURLToPath(new URL("./cli/dist/main.js", import.meta.url));
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

export function conclusion(status: Result["status"], mode: "gate" | "advisory"): Conclusion {
  if (status === "pass") return "success";
  if (status === "skipped" || (status === "fail" && mode === "advisory")) return "neutral";
  return "failure";
}

export function checkText(verdict: Result): string {
  const wrap = (value: Result & { truncated?: boolean }) =>
    `<!-- sniff-verdict:v1 -->\n\`\`\`json\n${serializeVerdict(value).replaceAll("`", "\\u0060")}\n\`\`\``;
  let text = wrap(verdict);
  if (Buffer.byteLength(text) <= LIMIT) return text;

  let reduced = { ...verdict, truncated: true };
  delete reduced.census;
  text = wrap(reduced);
  if (Buffer.byteLength(text) <= LIMIT) return text;
  for (const key of ["mutants", "weakening", "skipped"] as const) {
    const items = reduced[key];
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const candidate = { ...reduced, [key]: items.slice(0, middle) };
      if (Buffer.byteLength(wrap(candidate)) <= LIMIT) low = middle;
      else high = middle - 1;
    }
    reduced = { ...reduced, [key]: items.slice(0, low) };
    text = wrap(reduced);
    if (Buffer.byteLength(text) <= LIMIT) return text;
  }

  const { schema, tool, base, head, status, threshold, score, error, durationMs } = verdict;
  reduced = {
    schema,
    tool: { name: tool.name, version: tool.version, engines: {} },
    base,
    head,
    status,
    threshold,
    score,
    mutants: [],
    weakening: [],
    skipped: [],
    error,
    durationMs,
    truncated: true,
  };
  text = wrap(reduced);
  if (Buffer.byteLength(text) > LIMIT) throw new Error("Verdict cannot fit in check output");
  return text;
}

export function annotations(
  verdict: Result,
  cwd: string,
  head: string,
): {
  items: Annotation[];
  omitted: number;
} {
  const lengths = new Map<string, number>();
  const candidates: Annotation[] = [
    ...verdict.mutants.map((mutant) => ({
      path: mutant.file,
      start_line: mutant.line,
      end_line: mutant.endLine,
      annotation_level: "warning" as const,
      message: "A mutant survived or was not covered. See the Sniff summary for details.",
    })),
    ...verdict.weakening
      .filter(
        (finding) =>
          finding.severity === "error" &&
          finding.rule !== "test_deleted" &&
          finding.rule !== "test_file_deleted",
      )
      .map((finding) => ({
        path: finding.file,
        start_line: finding.line,
        end_line: finding.line,
        annotation_level: "failure" as const,
        message: "A test was weakened. See the Sniff summary for details.",
      })),
  ];
  let omitted = verdict.weakening.filter(
    (finding) =>
      finding.severity === "error" &&
      (finding.rule === "test_deleted" || finding.rule === "test_file_deleted"),
  ).length;
  const items: Annotation[] = [];
  for (const item of candidates) {
    if (items.length >= 200) {
      omitted++;
      continue;
    }
    const path = item.path;
    if (
      !path ||
      isAbsolute(path) ||
      Array.from(path).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || char === "\\",
      ) ||
      path.split("/").some((part) => !part || part === "." || part === "..") ||
      path.includes("[redacted]") ||
      path.includes("[truncated]") ||
      !Number.isSafeInteger(item.start_line) ||
      !Number.isSafeInteger(item.end_line) ||
      item.start_line < 1 ||
      item.end_line < item.start_line
    ) {
      omitted++;
      continue;
    }
    if (!lengths.has(path)) {
      const blob = spawnSync("git", ["cat-file", "blob", `${head}:${path}`], {
        cwd,
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const content = blob.status === 0 ? blob.stdout : "";
      const lines = content ? content.split("\n").length - (content.endsWith("\n") ? 1 : 0) : 0;
      lengths.set(path, lines);
    }
    if (item.end_line > (lengths.get(path) ?? 0)) {
      omitted++;
    } else {
      items.push(item);
    }
  }
  return { items, omitted };
}

export async function updateCheck(
  octokit: Octokit,
  repository: { owner: string; repo: string },
  checkRunId: number,
  verdict: Result,
  mode: "gate" | "advisory",
  report: ReturnType<typeof annotations>,
  routed: Result["status"] = verdict.status,
  routing = "",
): Promise<void> {
  const title = `Sniff: ${verdict.status} · ${verdict.score.survived} surviving mutants`;
  const note = `${routing}${
    report.omitted
      ? `_${report.omitted} annotations omitted; see the findings below and the complete verdict artifact._\n\n`
      : ""
  }`;
  const summary = renderMarkdown(verdict);
  const safeSummary = note
    ? `${note}${Buffer.from(summary)
        .subarray(0, Math.max(0, LIMIT - Buffer.byteLength(note) - 4))
        .toString("utf8")
        .replace(/\uFFFD$/, "")}`
    : summary;
  const output = { title, summary: safeSummary, text: checkText(verdict) };
  const count = Math.max(1, Math.ceil(report.items.length / 50));
  for (let index = 0; index < count; index++) {
    await octokit.rest.checks.update({
      ...repository,
      check_run_id: checkRunId,
      ...(index === count - 1
        ? { conclusion: conclusion(routed, mode), status: "completed" as const }
        : { status: "in_progress" as const }),
      output: { ...output, annotations: report.items.slice(index * 50, (index + 1) * 50) },
    });
  }
}

export async function run(): Promise<void> {
  let octokit: Octokit | undefined;
  let checkRunId: number | undefined;
  let repository: { owner: string; repo: string } | undefined;
  let failureMessage =
    "Sniff could not complete the check. Verify the Action inputs, checkout, and permissions.";
  try {
    const threshold = core.getInput("threshold") || "0.8";
    const failOnWeakening = core.getInput("fail-on-weakening") || "true";
    const mode = core.getInput("mode") || "gate";
    const reporting = core.getInput("reporting") || "checks";
    const maxMinutes = core.getInput("max-minutes") || "10";
    const concurrency = core.getInput("concurrency");
    const equivalence = core.getInput("equivalence") || "auto";
    const token = core.getInput("token", { required: reporting === "checks" });
    const directory = core.getInput("working-directory") || ".";
    const deletions = core.getInput("deletions") || "inline";
    if (
      !["inline", "separate"].includes(deletions) ||
      !Number.isFinite(Number(threshold)) ||
      Number(threshold) < 0 ||
      Number(threshold) > 1 ||
      !["true", "false"].includes(failOnWeakening) ||
      !["gate", "advisory"].includes(mode) ||
      !["checks", "summary"].includes(reporting) ||
      !["auto", "native", "off"].includes(equivalence) ||
      !Number.isFinite(Number(maxMinutes)) ||
      Number(maxMinutes) <= 0 ||
      (concurrency !== "" &&
        (!/^[1-9]\d*$/.test(concurrency) || !Number.isSafeInteger(Number(concurrency))))
    ) {
      throw new Error("Invalid Action inputs");
    }
    if (github.context.eventName === "pull_request_target") {
      throw new Error("Unsupported privileged pull request event");
    }
    const pr = github.context.payload.pull_request;
    if (
      github.context.eventName === "pull_request" &&
      (typeof pr?.head?.sha !== "string" || !SHA.test(pr.head.sha))
    ) {
      failureMessage = "Pull request head SHA is missing or invalid; no check was created.";
      throw new Error("Missing or invalid PR head SHA");
    }
    const head = pr?.head?.sha ?? github.context.sha;
    const base = core.getInput("base") || pr?.base?.sha;
    if (typeof head !== "string" || !SHA.test(head) || typeof base !== "string" || !base) {
      throw new Error("Missing commit references");
    }
    const workspace = realpathSync(process.env.GITHUB_WORKSPACE || process.cwd());
    const cwd = realpathSync(resolve(workspace, directory));
    const within = relative(workspace, cwd);
    if (
      within === ".." ||
      within.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) ||
      isAbsolute(within)
    ) {
      throw new Error("Working directory is outside the workspace");
    }
    repository = github.context.repo;
    let fallback = reporting === "summary";
    if (!fallback) {
      octokit = github.getOctokit(token);
      try {
        const response = await octokit.rest.checks.create({
          ...repository,
          name: "Sniff",
          head_sha: head,
          status: "in_progress",
        });
        checkRunId = response.data.id;
      } catch (error) {
        const headRepo = pr?.head?.repo?.full_name;
        const baseRepo = pr?.base?.repo?.full_name;
        const fork =
          typeof headRepo === "string" && typeof baseRepo === "string" && headRepo !== baseRepo;
        if (!pr || !fork || (error as { status?: number }).status !== 403) throw error;
        fallback = true;
        core.warning(
          "Checks write permission is unavailable for this fork; using the job summary.",
        );
      }
    }
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (
        [
          "INPUT_TOKEN",
          "GITHUB_TOKEN",
          "GH_TOKEN",
          "ACTIONS_RUNTIME_TOKEN",
          "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
        ].includes(key) ||
        (token !== "" && env[key] === token)
      )
        delete env[key];
    }
    const args = [
      CLI,
      "check",
      "--base",
      base,
      "--head",
      head,
      "--threshold",
      threshold,
      "--fail-on-weakening",
      failOnWeakening,
      "--max-minutes",
      maxMinutes,
      "--format",
      "json",
      "--equivalence",
      equivalence,
      ...(concurrency ? ["--concurrency", concurrency] : []),
    ];
    const child = spawnSync(process.execPath, args, {
      cwd,
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const parsed: unknown = JSON.parse(child.stdout);
    if (!Verdict.safeParse(parsed).success) throw new Error("Invalid CLI verdict");
    const scrubbed: unknown = JSON.parse(
      JSON.stringify(parsed, (_key, value: unknown) =>
        typeof value === "string" && token ? value.replaceAll(token, "[redacted]") : value,
      ),
    );
    if (!Verdict.safeParse(scrubbed).success) throw new Error("Invalid masked verdict");
    const verdict = JSON.parse(serializeVerdict(scrubbed as Result)) as Result;
    const expectedExit =
      verdict.status === "pass" || verdict.status === "skipped"
        ? 0
        : verdict.status === "fail"
          ? 1
          : 2;
    if (
      child.error ||
      child.status !== expectedExit ||
      (verdict.head === null &&
        verdict.status !== "error" &&
        verdict.status !== "budget_exceeded") ||
      (verdict.head !== null && verdict.head.toLowerCase() !== head.toLowerCase())
    ) {
      throw new Error("CLI result does not match the selected head or exit status");
    }
    const outputDirectory = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "sniff-"));
    const verdictPath = join(outputDirectory, "verdict.json");
    writeFileSync(verdictPath, `${serializeVerdict(verdict, 2)}\n`, { mode: 0o600 });
    let commentPath = "";
    const runId = process.env.GITHUB_RUN_ID ?? "";
    const attempt = process.env.GITHUB_RUN_ATTEMPT ?? "";
    if (
      github.context.eventName === "pull_request" &&
      typeof pr?.base?.sha === "string" &&
      SHA.test(pr.base.sha) &&
      base.toLowerCase() === pr.base.sha.toLowerCase() &&
      /^[1-9]\d*$/.test(runId) &&
      /^[1-9]\d*$/.test(attempt)
    ) {
      try {
        const report = `${JSON.stringify({ schema: "sniff.comment/v1", runId, attempt, base: pr.base.sha, head, verdict })}\n`;
        if (Buffer.byteLength(report) > MAX_REPORT_BYTES) {
          core.warning("Sniff's optional PR report is too large; this scope will be incomplete.");
        } else {
          const path = join(outputDirectory, "report.json");
          writeFileSync(path, report, { mode: 0o600 });
          commentPath = path;
        }
      } catch {
        core.warning(
          "Sniff could not create the optional PR report; this scope will be incomplete.",
        );
      }
    }
    core.setOutput("status", verdict.status);
    core.setOutput("kill-rate", verdict.score.killRate ?? "");
    core.setOutput("verdict-path", verdictPath);
    core.setOutput("comment-path", commentPath);
    core.setOutput("check-run-id", checkRunId ?? "");
    const eligible = deletions === "separate" ? waivableDeletions(verdict) : null;
    const waived =
      eligible && Buffer.byteLength(deletionManifest(head, eligible)) <= MAX_MANIFEST_BYTES
        ? eligible
        : null;
    const routed = waived ? "pass" : verdict.status;
    core.setOutput("deletion-count", waived?.length ?? 0);
    core.setOutput("deletion-findings", deletionManifest(head, waived ?? []));
    const note = waived
      ? `_${waived.length} blocking test deletions are reported by the separate **Sniff test deletions** check._\n\n`
      : "";
    const report = annotations(verdict, cwd, head);
    if (fallback) {
      await core.summary.addRaw(`${note}${renderMarkdown(verdict)}`).write();
      let warnings = 0;
      let failures = 0;
      for (const item of report.items) {
        const properties = { file: item.path, startLine: item.start_line, endLine: item.end_line };
        if (item.annotation_level === "warning" && warnings++ < 10)
          core.warning(item.message, properties);
        if (item.annotation_level === "failure" && failures++ < 10)
          core.error(item.message, properties);
      }
    } else if (checkRunId !== undefined && octokit) {
      await updateCheck(
        octokit,
        repository,
        checkRunId,
        verdict,
        mode as "gate" | "advisory",
        report,
        routed,
        note,
      );
    }
    if (conclusion(routed, mode as "gate" | "advisory") === "failure") {
      core.setFailed("Sniff reported a failing or incomplete verdict.");
    }
  } catch {
    core.setOutput("status", "error");
    core.setOutput("kill-rate", "");
    core.setOutput("verdict-path", "");
    core.setOutput("comment-path", "");
    core.setOutput("check-run-id", checkRunId ?? "");
    core.setOutput("deletion-count", "");
    core.setOutput("deletion-findings", "");
    if (octokit && repository && checkRunId !== undefined) {
      try {
        await octokit.rest.checks.update({
          ...repository,
          check_run_id: checkRunId,
          conclusion: "failure",
          status: "completed",
          output: { title: "Sniff: error", summary: "Sniff could not complete the check." },
        });
      } catch {}
    }
    core.setFailed(failureMessage);
  }
}
