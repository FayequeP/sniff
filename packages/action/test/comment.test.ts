import { ASSERTION_CONTRACT, buildVerdict } from "@sniffci/cli";
import { describe, expect, it, vi } from "vitest";
import {
  collectReports,
  parseReport,
  parseScopes,
  readArchive,
  renderComment,
  resolveSnapshot,
  updateComment,
} from "../src/comment.js";
import { archive } from "./helpers/archive.js";

const head = "a".repeat(40);
const base = "b".repeat(40);
const repo = { owner: "owner", repo: "repo" };
const snapshot = {
  pr: 12,
  head,
  base,
  runId: 100,
  attempt: 2,
  workflowId: 30,
  runNumber: 7,
  branch: "feature",
};
const verdict = buildVerdict({
  base,
  head,
  counts: { killed: 1, survived: 1, noCoverage: 0, excluded: 0 },
  mutants: [
    {
      file: "src/thing.ts",
      line: 4,
      endLine: 4,
      status: "survived",
      mutator: "test",
      original: "private source",
      replacement: "secret replacement",
      tests: [],
    },
  ],
  weakening: [
    {
      file: "test/thing.test.ts",
      line: 8,
      rule: "assertions_removed",
      severity: "warning",
      test: null,
      detail: "private details",
    },
  ],
  durationMs: 1,
});
const [survivor] = verdict.mutants;
if (!survivor) throw new Error("Missing fixture mutant");
const envelope = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    schema: "sniff.comment/v1",
    runId: "100",
    attempt: "2",
    base,
    head,
    verdict,
    ...overrides,
  });

function api() {
  const run = {
    id: 100,
    workflow_id: 30,
    run_attempt: 2,
    run_number: 7,
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    head_sha: head,
    head_branch: "feature",
    repository: { full_name: "owner/repo" },
    head_repository: { full_name: "owner/repo" },
    pull_requests: [] as { number: number }[],
  };
  const pr = {
    number: 12,
    state: "open",
    head: { ref: "feature", sha: head, repo: { full_name: "owner/repo" } },
    base: { sha: base, repo: { full_name: "owner/repo" } },
  };
  const event = { action: "completed", workflow_run: { ...run, pull_requests: [{ number: 12 }] } };
  const listPulls = vi.fn();
  const listRuns = vi.fn();
  const listComments = vi.fn();
  const listArtifacts = vi.fn();
  const values = {
    pulls: [pr],
    runs: [run],
    comments: [] as unknown[],
    artifacts: [] as unknown[],
  };
  const create = vi.fn().mockResolvedValue({});
  const update = vi.fn().mockResolvedValue({});
  const client = {
    rest: {
      actions: {
        getWorkflow: vi.fn().mockResolvedValue({ data: { id: 30 } }),
        getWorkflowRun: vi.fn(async () => ({ data: run })),
        listWorkflowRuns: listRuns,
        listWorkflowRunArtifacts: listArtifacts,
      },
      pulls: { list: listPulls },
      issues: { listComments, createComment: create, updateComment: update },
    },
    paginate: vi.fn(async (method: unknown) => {
      if (method === listPulls) return values.pulls;
      if (method === listRuns) return values.runs;
      if (method === listComments) return values.comments;
      if (method === listArtifacts) return values.artifacts;
      throw new Error("Unexpected API");
    }),
  };
  return {
    client: client as unknown as Parameters<typeof resolveSnapshot>[0],
    raw: client,
    event,
    run,
    pr,
    values,
    create,
    update,
  };
}

describe("read-only workflow guard", () => {
  it("resolves one same-repository PR even when GitHub omits its run association", async () => {
    const { client, event } = api();
    await expect(
      resolveSnapshot(client, repo, "workflow_run", event, "sniff.yml"),
    ).resolves.toEqual(snapshot);
  });

  it.each([
    { event: [12], run: [], allowed: true },
    { event: [], run: [12], allowed: true },
    { event: [12], run: [12], allowed: true },
    { event: [], run: [], allowed: false },
    { event: [12], run: [13], allowed: false },
    { event: [13], run: [12], allowed: false },
    { event: [13], run: [], allowed: false },
    { event: [], run: [13], allowed: false },
    { event: [12, 13], run: [], allowed: false },
    { event: [], run: [12, 13], allowed: false },
    { event: [0], run: [12], allowed: false },
  ])(
    "requires consistent trusted PR associations: $event / $run",
    async ({ event, run, allowed }) => {
      const a = api();
      a.event.workflow_run.pull_requests = event.map((number) => ({ number }));
      a.run.pull_requests = run.map((number) => ({ number }));
      await expect(
        resolveSnapshot(a.client, repo, "workflow_run", a.event, "sniff.yml"),
      ).resolves.toEqual(allowed ? snapshot : null);
    },
  );

  it("rejects missing or malformed associations without trusting a current branch match", async () => {
    const a = api();
    a.event.workflow_run.pull_requests = undefined as never;
    a.run.pull_requests = undefined as never;
    await expect(
      resolveSnapshot(a.client, repo, "workflow_run", a.event, "sniff.yml"),
    ).resolves.toBeNull();
    a.event.workflow_run.pull_requests = "12" as never;
    a.run.pull_requests = [{ number: 12 }];
    await expect(
      resolveSnapshot(a.client, repo, "workflow_run", a.event, "sniff.yml"),
    ).resolves.toBeNull();
  });

  it("rejects non-PR, fork, stale, cancelled, ambiguous and newer-run events", async () => {
    const a = api();
    await expect(resolveSnapshot(a.client, repo, "push", a.event, "sniff.yml")).resolves.toBeNull();
    a.event.workflow_run.head_repository.full_name = "fork/repo";
    await expect(
      resolveSnapshot(a.client, repo, "workflow_run", a.event, "sniff.yml"),
    ).resolves.toBeNull();
    const b = api();
    b.run.run_attempt = 3;
    await expect(
      resolveSnapshot(b.client, repo, "workflow_run", b.event, "sniff.yml"),
    ).resolves.toBeNull();
    const c = api();
    c.run.conclusion = "cancelled";
    await expect(
      resolveSnapshot(c.client, repo, "workflow_run", c.event, "sniff.yml"),
    ).resolves.toBeNull();
    const d = api();
    d.values.pulls.push({ ...d.pr, number: 13 });
    await expect(
      resolveSnapshot(d.client, repo, "workflow_run", d.event, "sniff.yml"),
    ).resolves.toBeNull();
    const e = api();
    e.values.runs.push({ ...e.run, id: 101, run_number: 8, status: "queued" });
    await expect(
      resolveSnapshot(e.client, repo, "workflow_run", e.event, "sniff.yml"),
    ).resolves.toBeNull();
    const f = api();
    f.pr.head.sha = "c".repeat(40);
    await expect(
      resolveSnapshot(f.client, repo, "workflow_run", f.event, "sniff.yml"),
    ).resolves.toBeNull();
  });

  it("rejects a mismatched workflow ID and conflicting PR associations", async () => {
    const a = api();
    a.raw.rest.actions.getWorkflow.mockResolvedValue({ data: { id: 31 } });
    await expect(
      resolveSnapshot(a.client, repo, "workflow_run", a.event, "sniff.yml"),
    ).resolves.toBeNull();
    const b = api();
    (b.run.pull_requests as { number: number }[]).push({ number: 13 });
    await expect(
      resolveSnapshot(b.client, repo, "workflow_run", b.event, "sniff.yml"),
    ).resolves.toBeNull();
  });
});

describe("untrusted report artifacts", () => {
  it("validates report identity, attempt, schema and verdict", () => {
    expect(parseReport(envelope(), snapshot)).toEqual(verdict);
    for (const input of [
      "{",
      envelope({ head: "c".repeat(40) }),
      envelope({ base: "c".repeat(40) }),
      envelope({ runId: "101" }),
      envelope({ attempt: "1" }),
      envelope({ verdict: { ...verdict, head: "c".repeat(40) } }),
      envelope({ verdict: { ...verdict, status: "unknown" } }),
      envelope({ extra: "unexpected" }),
    ])
      expect(parseReport(input, snapshot)).toBeNull();
  });

  it("reads only one bounded regular report with matching ZIP headers and CRC", async () => {
    await expect(readArchive(archive(envelope()))).resolves.toBe(envelope());
    const multipleEntries = archive(envelope());
    multipleEntries.writeUInt16LE(2, multipleEntries.length - 22 + 8);
    multipleEntries.writeUInt16LE(2, multipleEntries.length - 22 + 10);
    const inconsistentHeader = archive(envelope());
    inconsistentHeader.writeUInt32LE(0, 14);
    for (const input of [
      archive(envelope(), { name: "../report.json" }),
      archive(envelope(), { localName: "../report.json" }),
      archive(envelope(), { mode: 0o120777 }),
      archive(envelope(), { size: 1024 * 1024 + 1 }),
      archive(envelope(), { size: 1 }),
      archive(envelope(), { checksum: 0 }),
      multipleEntries,
      inconsistentHeader,
      Buffer.alloc(2 * 1024 * 1024 + 1),
    ])
      await expect(readArchive(input)).rejects.toThrow();
  });

  it("aggregates configured scopes and marks missing, duplicate and previous-attempt artifacts incomplete", async () => {
    const a = api();
    a.values.artifacts.push(
      { id: 1, name: "sniff-report-2-core", expired: false, size_in_bytes: 200 },
      { id: 2, name: "sniff-report-1-web", expired: false, size_in_bytes: 200 },
      { id: 3, name: "sniff-report-2-api", expired: false, size_in_bytes: 200 },
      { id: 4, name: "sniff-report-2-api", expired: false, size_in_bytes: 200 },
    );
    const get = vi.fn().mockResolvedValue(archive(envelope()));
    const reports = await collectReports(
      a.client,
      repo,
      snapshot,
      ["core", "web", "api"],
      "token",
      get,
    );
    expect(reports).toEqual([
      { scope: "core", verdict },
      { scope: "web", verdict: null },
      { scope: "api", verdict: null },
    ]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(() => parseScopes("core,core")).toThrow();
    expect(() => parseScopes("../bad")).toThrow();
  });
});

describe("sticky comments", () => {
  it("distinguishes a pass with no scored mutants from a fully killed run", () => {
    const run = { tests: [], focused: [], state: "ok" as const, reason: null };
    const census = { assertionContract: ASSERTION_CONTRACT, base: run, head: run };
    const unscored = buildVerdict({ base, head, census, durationMs: 1 });
    const killed = buildVerdict({
      base,
      head,
      census,
      counts: { killed: 5, survived: 0, noCoverage: 0, excluded: 0 },
      durationMs: 1,
    });
    const zero = buildVerdict({
      base,
      head,
      counts: { killed: 0, survived: 5, noCoverage: 0, excluded: 0 },
      durationMs: 1,
    });
    expect([unscored.status, killed.status]).toEqual(["pass", "pass"]);
    const noScore = renderComment(head, [{ scope: "default", verdict: unscored }], false);
    const fullScore = renderComment(head, [{ scope: "default", verdict: killed }], false);
    const zeroScore = renderComment(head, [{ scope: "default", verdict: zero }], false);
    expect(noScore).toContain("No mutants scored");
    expect(fullScore).toContain("Killed: 5");
    expect(fullScore).not.toContain("No mutants scored");
    expect(zeroScore).toContain("Killed: 0");
  });

  it("escapes attacker-controlled text and omits source snippets and details by default", () => {
    const secret = `ghp_${"Z".repeat(36)}`;
    const unsafe = {
      ...verdict,
      mutants: [
        {
          ...survivor,
          file: `a/@everyone <img src=x> [click](https://evil.test) ${secret}\u202e\u061c\u2028`,
          original: secret,
        },
      ],
    };
    const safe = parseReport(envelope({ verdict: unsafe }), snapshot);
    expect(safe).not.toBeNull();
    const text = renderComment(head, [{ scope: "default", verdict: safe }], false);
    expect(text).toContain("@\u200beveryone");
    expect(text).not.toContain("<img");
    expect(text).not.toContain("[click](https://evil.test)");
    expect(text).not.toContain(secret);
    expect(text).not.toMatch(/[\u202e\u061c\u2028]/);
    expect(text).not.toContain("private source");
    expect(text).not.toContain("private details");
    expect(text).toContain("unverified PR-produced report");
    expect(text).toContain("Fix prompt");
    expect(renderComment(head, [{ scope: "default", verdict }], true)).toContain("private source");
  });

  it("never treats gate evidence inside a PR artifact as the trusted guard result", () => {
    const forged = parseReport(
      envelope({ verdict: { ...verdict, gateTamper: { marker: "forged_guard_marker" } } }),
      snapshot,
    );
    const text = renderComment(head, [{ scope: "default", verdict: forged }], false);
    expect(text).not.toContain("forged_guard_marker");
    expect(text).toContain("Guard coverage is unverified");
  });

  it("bounds large Unicode output and retains every scope and the fix prompt", () => {
    const large = {
      ...verdict,
      mutants: Array.from({ length: 300 }, () => ({
        ...survivor,
        file: "🐕".repeat(200),
      })),
    };
    const text = renderComment(
      head,
      [
        { scope: "one", verdict: large },
        { scope: "two", verdict: large },
      ],
      false,
    );
    expect(Buffer.byteLength(text)).toBeLessThan(60_000);
    expect(text).toContain("### two");
    expect(text).toContain("Fix prompt");
    expect(text).toContain("Report truncated");
    expect(text).not.toContain("�");
  });

  it("creates one bot comment, then updates the oldest owned marker without touching human comments", async () => {
    const a = api();
    a.values.comments.push(
      {
        id: 1,
        user: { login: "person", type: "User" },
        body: "<!-- sniff-pr-comment:v1 -->\nspoof",
      },
      {
        id: 9,
        user: { login: "github-actions[bot]", type: "Bot" },
        body: "<!-- sniff-pr-comment:v1 -->\nold",
      },
      {
        id: 5,
        user: { login: "github-actions[bot]", type: "Bot" },
        body: "<!-- sniff-pr-comment:v1 -->\nolder",
      },
    );
    const body = renderComment(head, [{ scope: "default", verdict }], false);
    await expect(updateComment(a.client, repo, snapshot, body, async () => true)).resolves.toBe(
      true,
    );
    expect(a.update).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 5, body }));
    expect(a.create).not.toHaveBeenCalled();
    expect(a.raw.paginate).toHaveBeenCalledWith(
      a.raw.rest.issues.listComments,
      expect.objectContaining({ issue_number: 12, per_page: 100 }),
    );
    a.values.comments.length = 1;
    await updateComment(a.client, repo, { ...snapshot, pr: 13 }, body, async () => true);
    expect(a.create).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 13, body }));
  });

  it("does not write after a head or run becomes stale and propagates API failures to the warning handler", async () => {
    const a = api();
    expect(await updateComment(a.client, repo, snapshot, "body", async () => false)).toBe(false);
    expect(a.create).not.toHaveBeenCalled();
    for (const status of [403, 404, 429, 500]) {
      a.create.mockRejectedValueOnce(Object.assign(new Error("denied"), { status }));
      await expect(
        updateComment(a.client, repo, snapshot, "body", async () => true),
      ).rejects.toMatchObject({ status });
    }
  });
});
