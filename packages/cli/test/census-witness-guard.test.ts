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
});
