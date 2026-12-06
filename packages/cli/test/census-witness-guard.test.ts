import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { witnessSides } from "../src/census/index.js";
import { runNativeTests } from "../src/census/native.js";
import { fingerprintCheckout } from "../src/census/snapshot-guard.js";
import type { Workspace } from "../src/workspace.js";

vi.mock("../src/census/snapshot-guard.js", () => ({ fingerprintCheckout: vi.fn() }));
vi.mock("../src/census/native.js", () => ({
  runNativeTests: vi.fn(() => ({ reason: "not run in this test" })),
}));

describe("witness checkout guard", () => {
  const side = () => ({
    evidence: { tests: [], focused: [], state: "ok" as const, reason: null },
    witnesses: [{ runner: "jest" as const, cwd: "/snapshot", files: ["a.test.js"], tests: [] }],
  });
  const at = { root: "/snapshot" } as Workspace;

  it("refuses before launching the project's command when there is no baseline", () => {
    vi.mocked(fingerprintCheckout).mockReturnValueOnce(null);
    const base = side();
    const head = side();
    witnessSides("/live", [
      { at, side: base },
      { at, side: head },
    ]);
    expect(runNativeTests).not.toHaveBeenCalled();
    for (const { evidence } of [base, head]) {
      expect(evidence.state).toBe("unverified");
      expect(evidence.reason).toBe(
        "the checkout's dependencies are too large for Sniff to guard the project's test command",
      );
    }
  });

  it("launches once a baseline exists", () => {
    vi.mocked(fingerprintCheckout).mockReturnValue("baseline");
    witnessSides("/live", [{ at, side: side() }]);
    expect(runNativeTests).toHaveBeenCalledTimes(1);
  });
  it("records which live entries changed when diagnostics are requested", () => {
    const diagnostics = mkdtempSync(path.join(tmpdir(), "sniff-guard-diagnostics-"));
    try {
      const states = [
        {
          hash: "a",
          entries: { "git status": "", "/live/node_modules/.pnpm": "1", "/live/x": "1" },
        },
        {
          hash: "b",
          entries: { "git status": "", "/live/node_modules/.pnpm": "2", "/live/y": "1" },
        },
      ];
      vi.mocked(fingerprintCheckout).mockReset();
      for (const state of states)
        vi.mocked(fingerprintCheckout).mockImplementationOnce((_root, _budget, record) => {
          for (const [key, value] of Object.entries(state.entries)) record?.set(key, value);
          return state.hash;
        });
      const base = side();
      witnessSides("/live", [{ at, side: base }], undefined, diagnostics);
      const [runDir] = readdirSync(diagnostics);
      const evidence = path.join(diagnostics, runDir as string);
      expect(base.evidence.reason).toContain(
        "the project's test command changed files outside Sniff's snapshot",
      );
      expect(JSON.parse(readFileSync(path.join(evidence, "guard-0.json"), "utf8"))).toEqual({
        added: ["/live/y"],
        removed: ["/live/x"],
        changed: [{ path: "/live/node_modules/.pnpm", before: "1", after: "2" }],
      });
      expect(
        JSON.parse(readFileSync(path.join(evidence, "1-0-jest", "result.json"), "utf8")),
      ).toMatchObject({ side: "0", runner: "jest", reason: "not run in this test" });
      expect(vi.mocked(runNativeTests).mock.calls.at(-1)?.[0]).toMatchObject({
        diagnostics: path.join(evidence, "1-0-jest"),
      });
    } finally {
      rmSync(diagnostics, { recursive: true, force: true });
    }
  });
});
