import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/check.js";
import { run } from "../src/main.js";

vi.mock("../src/check.js", () => ({
  runCheck: vi.fn(() => {
    throw new Error("stop after argument parsing");
  }),
}));

describe("sniff check --equivalence", () => {
  it("keeps witnessed compare opt-in", async () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const error = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      for (const [args, expected] of [
        [[], "off"],
        [["--equivalence", "auto"], "auto"],
        [["--equivalence", "native"], "native"],
      ] as const) {
        vi.mocked(runCheck).mockClear();
        await run(["check", ...args]).catch(() => undefined);
        expect(vi.mocked(runCheck).mock.calls[0]?.[0]).toMatchObject({ equivalence: expected });
      }
      vi.mocked(runCheck).mockClear();
      await run(["check", "--witness-diagnostics", "witness-out"]).catch(() => undefined);
      expect(vi.mocked(runCheck).mock.calls[0]?.[0]).toMatchObject({
        witnessDiagnostics: resolve("witness-out"),
      });
    } finally {
      write.mockRestore();
      error.mockRestore();
    }
  });
});
