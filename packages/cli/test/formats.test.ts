import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_MARKDOWN_BYTES } from "../src/render.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));

describe("sniff check formats", () => {
  let repo: Repo;
  let base: string;

  beforeEach(() => {
    repo = createRepo();
    repo.write("src/a.ts", "export const a = 1;\n");
    base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
  });

  afterEach(() => repo.cleanup());

  function sniff(args: string[]) {
    return spawnSync(process.execPath, [bin, "check", "--base", base, "--no-mutation", ...args], {
      cwd: repo.dir,
      encoding: "utf8",
    });
  }

  it("keeps JSON as the default and preserves its schema", () => {
    const implicit = JSON.parse(sniff([]).stdout);
    const explicit = JSON.parse(sniff(["--format", "json"]).stdout);
    expect({ ...implicit, durationMs: 0 }).toEqual({ ...explicit, durationMs: 0 });
    expect(implicit).toMatchObject({ schema: "sniff.verdict/v1", status: "skipped" });
  });

  it.each([
    ["text", "Sniff: skipped"],
    ["markdown", "# Sniff: skipped"],
    ["prompt", "Sniff status: skipped"],
  ])("prints %s without changing the exit code", (format, firstLine) => {
    const result = sniff(["--format", format]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(firstLine);
    expect(result.stderr).toBe("");
  });

  it("reports invalid formats as usage errors", () => {
    for (const value of ["", "yaml", "JSON"]) {
      const result = sniff(["--format", value]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("--format");
    }
  });

  it("uses error exit codes for human-readable formats too", () => {
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--base", "missing", "--format", "text"],
      {
        cwd: repo.dir,
        encoding: "utf8",
      },
    );
    expect(result.status).toBe(2);
    expect(result.stdout).toContain("Run incomplete: git");
  });

  it("limits final Markdown stdout including its newline", () => {
    installFakeStryker(repo.dir);
    repo.write(
      "canned.json",
      cannedReport(
        "src/a.ts",
        "export const a = 2;\n",
        Array.from({ length: 120 }, () => ({
          mutatorName: "NumberLiteral",
          replacement: "🐕".repeat(500),
          status: "Survived",
          location: { start: { line: 1, column: 18 }, end: { line: 1, column: 19 } },
        })),
      ),
    );
    const result = spawnSync(
      process.execPath,
      [bin, "check", "--base", base, "--format", "markdown"],
      {
        cwd: repo.dir,
        encoding: "utf8",
      },
    );
    expect(result.status, result.stderr).toBe(1);
    expect(Buffer.byteLength(result.stdout, "utf8")).toBeLessThanOrEqual(MAX_MARKDOWN_BYTES);
    expect(result.stdout).toContain("Summary truncated");
    expect(result.stdout).toMatch(/\n$/);
    expect(result.stdout).not.toContain("\uFFFD");
  }, 15_000);
});
