import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { witnessSides } from "../src/census/index.js";
import { runNativeTests } from "../src/census/native.js";
import type { Workspace } from "../src/workspace.js";
import { createRepo, type Repo } from "./helpers/repo.js";

vi.mock("../src/census/native.js", () => ({
  runNativeTests: vi.fn(() => ({
    tests: [],
    files: new Map(),
    fileErrors: new Set(),
    failed: false,
    exit: 0,
  })),
}));

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const step of cleanup.splice(0)) step();
});

function witness(diagnostics?: string) {
  const repo: Repo = createRepo();
  repo.write("a.txt", "a\n");
  repo.commit("base");
  const snapshots = ["base", "head"].map((name) => {
    const root = mkdtempSync(path.join(tmpdir(), `sniff-diagnostics-${name}-`));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    return root;
  });
  cleanup.push(() => repo.cleanup());
  const sides = snapshots.map((root) => ({
    at: { root, cwd: root } as Workspace,
    side: {
      evidence: { tests: [], focused: [], state: "ok" as const, reason: null },
      witnesses: [{ runner: "jest" as const, cwd: root, files: [], tests: [] }],
    },
  }));
  const warnings: string[] = [];
  vi.mocked(runNativeTests).mockClear();
  const target = typeof diagnostics === "string" ? diagnostics : undefined;
  witnessSides(
    repo.dir,
    sides,
    undefined,
    target?.replace("<repo>", repo.dir).replace("<head>", snapshots[1] as string),
    (message) => warnings.push(message),
  );
  return {
    repo,
    states: sides.map(({ side }) => side.evidence.state),
    launches: vi.mocked(runNativeTests).mock.calls.length,
    warnings,
  };
}

describe("witness diagnostics placement", () => {
  it("keeps the census and launches unchanged, refusing destinations inside the checkout or a snapshot", () => {
    const off = witness();
    expect(off).toMatchObject({ states: ["ok", "ok"], launches: 2, warnings: [] });

    const outside = mkdtempSync(path.join(tmpdir(), "sniff-diagnostics-out-"));
    cleanup.push(() => rmSync(outside, { recursive: true, force: true }));
    const on = witness(path.join(outside, "evidence"));
    expect(on).toMatchObject({ states: ["ok", "ok"], launches: 2, warnings: [] });
    const [run] = readdirSync(path.join(outside, "evidence"));
    expect(run).toMatch(/^run-/);
    if (process.platform !== "win32") {
      expect(statSync(path.join(outside, "evidence")).mode & 0o777).toBe(0o700);
      expect(statSync(path.join(outside, "evidence", run as string)).mode & 0o777).toBe(0o700);
    }

    for (const destination of ["<repo>/sniff-diagnostics", "<head>/evidence"]) {
      const inside = witness(destination);
      expect(inside.states).toEqual(["ok", "ok"]);
      expect(inside.launches).toBe(2);
      expect(inside.warnings).toEqual([
        expect.stringContaining("is inside the checkout or a Sniff snapshot"),
      ]);
      expect(inside.repo.git("status", "--porcelain", "--untracked-files=all")).toBe("");
    }
  });
});
