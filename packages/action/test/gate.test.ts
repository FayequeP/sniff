import { buildVerdict } from "@sniffci/cli";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  input: {} as Record<string, string>,
  outputs: {} as Record<string, string>,
  summary: [] as string[],
  warning: vi.fn(),
  spawn: vi.fn(),
  get: vi.fn(),
  context: {
    eventName: "pull_request",
    payload: {
      pull_request: { number: 12, base: { sha: "b".repeat(40) }, head: { sha: "a".repeat(40) } },
    },
    repo: { owner: "owner", repo: "repo" },
  },
}));

vi.mock("@actions/core", () => ({
  getInput: (key: string) => mocks.input[key] ?? "",
  setOutput: (key: string, value: unknown) => {
    mocks.outputs[key] = String(value);
  },
  warning: mocks.warning,
  summary: {
    addRaw: (text: string) => {
      mocks.summary.push(text);
      return { write: async () => {} };
    },
  },
}));
vi.mock("@actions/github", () => ({
  context: mocks.context,
  getOctokit: () => ({ rest: { pulls: { get: mocks.get } } }),
}));
vi.mock("node:child_process", () => ({ spawnSync: mocks.spawn }));
vi.mock("@sniffci/cli/output", async (original) => ({
  ...(await original<typeof import("@sniffci/cli/output")>()),
  GateTamperEvidence: {
    safeParse(value: unknown) {
      if (!value || typeof value !== "object") return { success: false };
      const data = value as Record<string, unknown>;
      if (
        data.version !== 1 ||
        !["local", "external"].includes(String(data.anchor)) ||
        !["enrolled", "not_enrolled", "unverified"].includes(String(data.policy)) ||
        data.coverage !== "incomplete" ||
        !Array.isArray(data.findings) ||
        !data.findings.every(
          (item: Record<string, unknown>) =>
            ["violation", "advisory"].includes(String(item.kind)) &&
            ["policy", "sniff", "stryker", "mutmut", "test_selection", "workflow"].includes(
              String(item.surface),
            ) &&
            typeof item.path === "string" &&
            typeof item.detail === "string",
        )
      )
        return { success: false };
      return { success: true, data };
    },
  },
}));

import { parseTrustedEvidence, renderGate, runGate } from "../src/gate.js";

const head = "a".repeat(40);
const base = "b".repeat(40);
const candidate = "c".repeat(40);
const binding = { repo: "owner/repo", pr: 12, base, head };
const secret = `ghp_${"Z".repeat(36)}`;
const evidence = {
  version: 1,
  anchor: "external",
  repository: "owner/repo",
  pullRequest: 12,
  baseSha: base,
  headSha: head,
  candidateSha: candidate,
  policy: "enrolled",
  coverage: "incomplete",
  findings: [
    { kind: "advisory", surface: "policy", path: "config.yml", detail: secret },
    {
      kind: "violation",
      surface: "policy",
      path: ".sniff-policy.json",
      detail: "The candidate policy lowers the minimum mutation threshold.",
    },
  ],
};

beforeEach(() => {
  mocks.input = { token: "test-credential", "require-policy": "false" };
  mocks.outputs = {};
  mocks.summary = [];
  mocks.warning.mockReset();
  mocks.spawn.mockReset();
  mocks.get.mockReset();
  mocks.context.eventName = "pull_request";
  mocks.get.mockResolvedValue({
    data: {
      state: "open",
      base: { sha: base, repo: { full_name: "owner/repo" } },
      head: { sha: head },
    },
  });
  mocks.spawn.mockImplementation((command: string, args: string[]) => {
    if (command !== "git") {
      const verdict = buildVerdict({ base, head, durationMs: 1 });
      return { status: 0, stdout: JSON.stringify({ ...verdict, gateTamper: evidence }) };
    }
    if (args[0] === "rev-parse") return { status: 0, stdout: candidate };
    if (args[0] === "ls-remote") return { status: 0, stdout: `${candidate}\trefs/pull/12/merge\n` };
    return { status: 0, stdout: "" };
  });
});

describe("independent gate guard", () => {
  it("validates the externally bound evidence and labels incomplete coverage", () => {
    const result = parseTrustedEvidence(JSON.stringify(evidence), binding);
    expect(result).toMatchObject({ ...binding, candidate, policy: "enrolled" });
    expect(renderGate(result)).toContain("Coverage is incomplete; findings are advisory");
    expect(renderGate(result)).toContain("config\\.yml");
    expect(renderGate(result)).toContain("lowers the minimum mutation threshold");
    expect(renderGate(result)).not.toContain(secret);
    for (const other of [
      { ...evidence, anchor: "local" },
      { ...evidence, repository: "other/repo" },
      { ...evidence, pullRequest: 13 },
      { ...evidence, baseSha: head },
      { ...evidence, candidateSha: "bad" },
      { ...evidence, coverage: "complete" },
      { ...evidence, findings: [{ ...evidence.findings[0], kind: "unknown" }] },
    ])
      expect(parseTrustedEvidence(JSON.stringify(other), binding)).toBeNull();
  });

  it("fetches and checks out only the base, runs the guard, and removes credentials from its process", async () => {
    process.env.CUSTOM_TOKEN_FOR_GATE_TEST = "test-credential";
    try {
      await runGate("trusted-cli.js");
      expect(mocks.outputs["gate-status"]).toBe("complete");
      const output = JSON.parse(mocks.outputs["gate-evidence"] ?? "{}");
      expect(output).toMatchObject({ baseSha: base, headSha: head, candidateSha: candidate });
      expect(JSON.stringify(output)).not.toContain(secret);
      expect(mocks.summary.join("")).toContain("Coverage is incomplete");
      const calls = mocks.spawn.mock.calls;
      expect(
        calls.some(([, args]) => args.join(" ").includes(`checkout --quiet --detach ${base}`)),
      ).toBe(true);
      const fetch = calls.find(([, args]) => args[0] === "fetch");
      expect(fetch?.[1]).toContain("+refs/pull/12/merge:refs/sniff/candidate");
      expect(JSON.stringify(fetch?.[1])).not.toContain("test-credential");
      expect(fetch?.[2].env.GIT_CONFIG_VALUE_0).toContain("AUTHORIZATION: basic ");
      const guard = calls.find(([command]) => command !== "git");
      expect(guard?.[1]).toEqual(
        expect.arrayContaining(["guard", "--base", base, "--head", head, "--candidate", candidate]),
      );
      expect(guard?.[2].env.CUSTOM_TOKEN_FOR_GATE_TEST).toBeUndefined();
      expect(guard?.[2].env.GIT_CONFIG_VALUE_0).toBeUndefined();
    } finally {
      delete process.env.CUSTOM_TOKEN_FOR_GATE_TEST;
    }
  });

  it("fails closed when the PR or candidate changes while the guard runs", async () => {
    mocks.get.mockResolvedValueOnce({
      data: {
        state: "open",
        base: { sha: base, repo: { full_name: "owner/repo" } },
        head: { sha: head },
      },
    });
    mocks.get.mockResolvedValueOnce({
      data: {
        state: "open",
        base: { sha: base, repo: { full_name: "owner/repo" } },
        head: { sha: "d".repeat(40) },
      },
    });
    await runGate("trusted-cli.js");
    expect(mocks.outputs["gate-status"]).toBe("unverified");
    expect(mocks.outputs["gate-evidence"]).toBe("");
    expect(mocks.summary.join("")).toContain("coverage is unverified");
  });

  it("does not treat a missing validator as a verified scan", async () => {
    expect(parseTrustedEvidence(JSON.stringify(evidence), binding, null as never)).toBeNull();
  });
});
