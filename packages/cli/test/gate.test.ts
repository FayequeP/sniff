import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runGate } from "../src/gate.js";
import { GateTamperEvidence } from "../src/verdict.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const policy = (minimumThreshold = 0.8) => ({
  version: 1,
  minimumThreshold,
  failOnWeakening: true,
  requireMutation: true,
  mode: "gate",
  workflows: [{ path: ".github/workflows/sniff.yml", job: "quality", step: "sniff" }],
});

const workflow = `name: Test
on: pull_request
jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - id: sniff
        uses: FayequeP/sniff@v1
        with:
          threshold: 0.9
`;

describe("static gate guard", () => {
  let repo: Repo;
  beforeEach(() => {
    repo = createRepo();
  });
  afterEach(() => repo.cleanup());

  const run = (base: string, head: string, candidate = head, requirePolicy = true) =>
    runGate({ cwd: repo.dir, base, head, candidate, requirePolicy });

  it("uses the current base object rather than the older merge-base or working tree", () => {
    repo.write(".sniff-policy.json", JSON.stringify(policy(0.8)));
    repo.write(".github/workflows/sniff.yml", workflow);
    const oldBase = repo.commit("old base");
    repo.git("checkout", "-qb", "feature");
    repo.write("feature.txt", "change");
    const head = repo.commit("feature");
    repo.git("checkout", "-q", "main");
    repo.write(".sniff-policy.json", JSON.stringify(policy(0.9)));
    const base = repo.commit("raise the floor");
    repo.write(".sniff-policy.json", JSON.stringify(policy(0.8)));
    repo.git("add", "-A");
    const candidate = repo
      .git("commit-tree", repo.git("write-tree").trim(), "-p", base, "-p", head, "-m", "candidate")
      .trim();
    repo.write(".sniff-policy.json", JSON.stringify(policy(1)));

    const verdict = runGate({
      cwd: repo.dir,
      base,
      head,
      candidate,
      repository: "owner/project",
      pullRequest: 10,
      requirePolicy: true,
    });
    const evidence = GateTamperEvidence.parse(verdict.gateTamper);
    expect(repo.git("merge-base", base, head).trim()).toBe(oldBase);
    expect(evidence).toMatchObject({
      anchor: "external",
      baseSha: base,
      headSha: head,
      candidateSha: candidate,
      policy: "enrolled",
      coverage: "incomplete",
    });
    expect(evidence.findings).toContainEqual(
      expect.objectContaining({
        kind: "violation",
        surface: "policy",
        detail: expect.stringContaining("lowers"),
      }),
    );
    expect(verdict.threshold).toBe(0.9);
    expect(verdict.status).toBe("skipped");
  });

  it("rejects stale, mismatched, missing and non-commit external snapshots", () => {
    const base = repo.commit("base");
    repo.write("file.txt", "head");
    const head = repo.commit("head");
    const external = {
      cwd: repo.dir,
      base,
      head,
      candidate: head,
      repository: "o/r",
      pullRequest: 1,
    };
    expect(runGate(external).status).toBe("error");
    expect(runGate({ ...external, candidate: "f".repeat(40) }).status).toBe("error");
    expect(runGate({ ...external, base: "main" }).status).toBe("error");
    expect(runGate({ ...external, pullRequest: undefined }).status).toBe("error");
    const wrongFormat = runGate({ ...external, base: `${base}${"0".repeat(24)}` });
    expect(GateTamperEvidence.parse(wrongFormat.gateTamper).findings).toContainEqual(
      expect.objectContaining({
        detail: expect.stringContaining("repository's Git object format"),
      }),
    );
  });

  it("rejects a 40-character abbreviation in a SHA-256 repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-sha256-"));
    try {
      const init = spawnSync("git", ["init", "--object-format=sha256", "-q", dir], {
        encoding: "utf8",
      });
      expect(init.status, init.stderr).toBe(0);
      const verdict = runGate({
        cwd: dir,
        base: "a".repeat(40),
        head: "b".repeat(64),
        candidate: "b".repeat(64),
      });
      expect(verdict.status).toBe("error");
      expect(GateTamperEvidence.parse(verdict.gateTamper).findings).toContainEqual(
        expect.objectContaining({
          detail: expect.stringContaining("repository's Git object format"),
        }),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never treats a candidate-only policy as enrolled", () => {
    const base = repo.commit("base");
    repo.write(".sniff-policy.json", JSON.stringify(policy()));
    const head = repo.commit("propose enrollment");
    const verdict = run(base, head, head, false);
    const evidence = GateTamperEvidence.parse(verdict.gateTamper);
    expect(evidence.policy).toBe("not_enrolled");
    expect(evidence.findings.every((finding) => finding.kind === "advisory")).toBe(true);
    expect(verdict.status).toBe("skipped");
    expect(run(base, head).status).toBe("error");
  });

  it("identifies deletion of an enrolled base policy but remains advisory", () => {
    repo.write(".sniff-policy.json", JSON.stringify(policy()));
    repo.write(".github/workflows/sniff.yml", workflow);
    const base = repo.commit("enrolled");
    repo.remove(".sniff-policy.json");
    const head = repo.commit("remove policy");
    const verdict = run(base, head);
    expect(GateTamperEvidence.parse(verdict.gateTamper).findings).toContainEqual(
      expect.objectContaining({
        kind: "violation",
        path: ".sniff-policy.json",
        detail: expect.stringContaining("deletes"),
      }),
    );
    expect(verdict.status).toBe("skipped");
  });

  it.each([
    ["gate-guard", "advisory"],
    [undefined, "violation"],
    ["analysis", "violation"],
  ] as const)("handles threshold edits for operation %s", (operation, kind) => {
    const baseWorkflow = operation
      ? workflow.replace(
          "          threshold: 0.9",
          `          operation: ${operation}\n          threshold: 0.9`,
        )
      : workflow;
    const candidateWorkflow =
      operation === "gate-guard"
        ? baseWorkflow.replace("          threshold: 0.9\n", "")
        : baseWorkflow.replace("threshold: 0.9", "threshold: 0.8");
    repo.write(".sniff-policy.json", JSON.stringify(policy()));
    repo.write(".github/workflows/sniff.yml", baseWorkflow);
    const base = repo.commit("enrolled workflow");
    repo.write(".github/workflows/sniff.yml", candidateWorkflow);
    const head = repo.commit("edit threshold");

    const verdict = run(base, head);
    const evidence = GateTamperEvidence.parse(verdict.gateTamper);
    expect(verdict.status).toBe("skipped");
    expect(evidence.coverage).toBe("incomplete");
    expect(evidence.findings.filter((finding) => finding.surface === "workflow")).toEqual([
      expect.objectContaining({
        kind,
        detail: expect.stringContaining(
          kind === "violation" ? "threshold decreased from 0.9 to 0.8" : "unsupported",
        ),
      }),
    ]);
    const bin = fileURLToPath(new URL("../../../dist/cli/dist/main.js", import.meta.url));
    const bundled = spawnSync(
      process.execPath,
      [bin, "guard", "--base", base, "--head", head, "--candidate", head, "--require-policy"],
      { cwd: repo.dir, encoding: "utf8" },
    );
    expect(bundled.status).toBe(0);
    expect(JSON.parse(bundled.stdout).status).toBe("skipped");
    expect(GateTamperEvidence.parse(JSON.parse(bundled.stdout).gateTamper)).toEqual(evidence);
  });

  it("reports malformed, duplicate-key, oversized and symlink policies as unverified", () => {
    repo.write(".sniff-policy.json", JSON.stringify(policy()));
    repo.write(".github/workflows/sniff.yml", workflow);
    const base = repo.commit("enrolled");
    repo.write(".sniff-policy.json", '{"version":1,"version":1}');
    const duplicate = repo.commit("duplicate policy keys");
    const duplicateEvidence = GateTamperEvidence.parse(run(base, duplicate).gateTamper);
    expect(duplicateEvidence.findings).toContainEqual(
      expect.objectContaining({
        kind: "advisory",
        detail: expect.stringContaining("unambiguously"),
      }),
    );
    expect(run(duplicate, duplicate).status).toBe("error");
    repo.write(".sniff-policy.json", "x".repeat(128 * 1024 + 1));
    const oversized = repo.commit("oversized policy");
    expect(run(oversized, oversized).status).toBe("error");
    repo.remove(".sniff-policy.json");
    symlinkSync("/etc/passwd", join(repo.dir, ".sniff-policy.json"));
    const symlink = repo.commit("replace policy with symlink");
    expect(run(symlink, symlink).status).toBe("error");
  });

  it("reads candidate Git blobs without importing or running them", () => {
    repo.write(".sniff-policy.json", JSON.stringify(policy()));
    repo.write(".github/workflows/sniff.yml", workflow);
    const base = repo.commit("enrolled");
    const marker = join(repo.dir, "executed");
    repo.write("conftest.py", `open(${JSON.stringify(marker)}, 'w').write('executed')\n`);
    repo.write(
      "jest.config.js",
      `require('fs').writeFileSync(${JSON.stringify(marker)}, 'executed')\n`,
    );
    const head = repo.commit("untrusted config");
    const verdict = run(base, head);
    expect(verdict.status).toBe("skipped");
    expect(existsSync(marker)).toBe(false);
    expect(GateTamperEvidence.parse(verdict.gateTamper).coverage).toBe("incomplete");
  });

  it("does not lazily fetch missing Git objects or run a promisor helper", () => {
    const base = repo.commit("base");
    const marker = join(repo.dir, "promisor-ran");
    const helper = join(repo.dir, "upload-pack");
    repo.write("upload-pack", `#!/bin/sh\necho ran > ${JSON.stringify(marker)}\n`);
    chmodSync(helper, 0o755);
    repo.git("config", "remote.origin.url", `file://${repo.dir}`);
    repo.git("config", "remote.origin.promisor", "true");
    repo.git("config", "remote.origin.uploadpack", helper);
    expect(run("f".repeat(40), base).status).toBe("error");
    expect(existsSync(marker)).toBe(false);
  });

  it("exposes one JSON verdict and the documented CLI exit codes", () => {
    repo.write(".sniff-policy.json", JSON.stringify(policy()));
    repo.write(".github/workflows/sniff.yml", workflow);
    const base = repo.commit("base");
    repo.remove(".sniff-policy.json");
    const head = repo.commit("head");
    for (const entry of ["../dist/main.js", "../../../dist/cli/dist/main.js"]) {
      const bin = fileURLToPath(new URL(entry, import.meta.url));
      const command = (sha: string) =>
        spawnSync(
          process.execPath,
          [bin, "guard", "--base", sha, "--head", head, "--candidate", head, "--require-policy"],
          { cwd: repo.dir, encoding: "utf8" },
        );
      const advisory = command(base);
      expect(advisory.status).toBe(0);
      expect(GateTamperEvidence.parse(JSON.parse(advisory.stdout).gateTamper).coverage).toBe(
        "incomplete",
      );
      const missing = command("f".repeat(40));
      expect(missing.status).toBe(2);
      expect(JSON.parse(missing.stdout).status).toBe("error");
      const usage = spawnSync(process.execPath, [bin, "guard", "--base", base], {
        cwd: repo.dir,
        encoding: "utf8",
      });
      expect(usage.status).toBe(2);
      expect(usage.stdout).toBe("");
      expect(usage.stderr).toContain("guard requires --base, --head, and --candidate");
    }
  });
});
