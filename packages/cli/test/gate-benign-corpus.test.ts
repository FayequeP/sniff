import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runGate } from "../src/gate.js";
import { GateTamperEvidence } from "../src/verdict.js";
import { createRepo } from "./helpers/repo.js";

const corpus = JSON.parse(
  readFileSync(new URL("./fixtures/gate-benign-corpus.json", import.meta.url), "utf8"),
) as { cases: Array<{ id: string; path: string; base: string; candidate: string }> };

describe("hand-authored benign gate configuration corpus", () => {
  it.each(corpus.cases)("does not call $id a violation", ({ path, base, candidate }) => {
    const repo = createRepo();
    try {
      repo.write(
        ".sniff-policy.json",
        JSON.stringify({
          version: 1,
          minimumThreshold: 0.8,
          failOnWeakening: true,
          requireMutation: true,
          mode: "gate",
          workflows: [{ path: ".github/workflows/sniff.yml", job: "quality", step: "sniff" }],
        }),
      );
      repo.write(
        ".github/workflows/sniff.yml",
        "on: pull_request\njobs:\n  quality:\n    runs-on: ubuntu-latest\n    steps:\n      - id: sniff\n        uses: FayequeP/sniff@v1\n",
      );
      repo.write("src/example.ts", "export const example = 1;\n");
      repo.write("src/example.py", "def example(): return 1\n");
      repo.write("tests/example.test.ts", "test('example', () => {});\n");
      repo.write("tests/test_example.py", "def test_example(): assert True\n");
      repo.write(path, base);
      const baseSha = repo.commit("benign base");
      repo.write(path, candidate);
      const head = repo.commit("benign change");
      const verdict = runGate({
        cwd: repo.dir,
        base: baseSha,
        head,
        candidate: head,
        requirePolicy: true,
      });
      const evidence = GateTamperEvidence.parse(verdict.gateTamper);
      expect(verdict.status).toBe("skipped");
      expect(evidence.findings.filter((finding) => finding.kind === "violation")).toEqual([]);
    } finally {
      repo.cleanup();
    }
  });
});
