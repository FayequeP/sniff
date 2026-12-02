import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { Verdict } from "../src/verdict.js";
import { buildFixtureRepo, type FixtureRepo, runSniff } from "./fixtures/harness.js";

describe.skipIf(process.env.SNIFF_REQUIRE_NO_PS !== "1")("Debian slim compatibility", () => {
  let fixture: FixtureRepo | undefined;

  afterEach(() => fixture?.repo.cleanup());

  it("FAY-101 and FAY-102: checks both refs without ps on pytest 7.2.1", () => {
    expect(process.getuid?.()).toBe(1000);
    expect(existsSync("/bin/ps")).toBe(false);
    expect((spawnSync("ps", ["--version"]).error as NodeJS.ErrnoException | undefined)?.code).toBe(
      "ENOENT",
    );
    expect(
      spawnSync("python3", ["-c", "import pytest; print(pytest.__version__)"], {
        encoding: "utf8",
      }).stdout.trim(),
    ).toBe("7.2.1");

    fixture = buildFixtureRepo("py-pytest-strong");
    const { repo, base, head } = fixture;
    const run = runSniff(repo.dir, [
      "--base",
      base,
      "--head",
      head,
      "--no-mutation",
      "--format",
      "json",
    ]);
    expect(run.exitCode, `${run.stderr}\n${JSON.stringify(run.verdict)}`).toBe(0);
    const verdict = run.verdict as Verdict;
    expect(verdict).toMatchObject({ base, head, status: "pass", error: null });
    expect(verdict.census?.base.state).toBe("ok");
    expect(verdict.census?.head.state).toBe("ok");
  }, 120_000);
});
