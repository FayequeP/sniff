import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderFixPrompt } from "../../src/prompt.js";
import { renderMarkdown, renderText } from "../../src/render.js";
import type { Verdict } from "../../src/verdict.js";
import {
  buildFixtureRepo,
  FIXTURES_DIR,
  type FixtureRepo,
  installFixtureDependencies,
  listFixtures,
  runSniff,
} from "./harness.js";

const schema = JSON.parse(
  readFileSync(new URL("../../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const strykerFixtures = listFixtures().filter((name) => {
  const manifest = join(FIXTURES_DIR, name, "base", "package.json");
  return existsSync(manifest) && readFileSync(manifest, "utf8").includes('"@stryker-mutator/core"');
});

const survivorKeys = (mutants: readonly { file: string; line: number; mutator: string }[]) =>
  [...new Set(mutants.map(({ file, line, mutator }) => `${file}:${line}:${mutator}`))].sort();

describe.each(strykerFixtures)("%s with Stryker", (name) => {
  let fixture: FixtureRepo;

  beforeAll(() => {
    fixture = buildFixtureRepo(name);
  });

  afterAll(() => fixture?.repo.cleanup());

  it("reports engine_missing with the install command before dependencies are installed", () => {
    const run = runSniff(fixture.repo.dir, ["--base", fixture.base, "--head", "HEAD"]);
    const verdict = run.verdict as Verdict;
    expect(run.exitCode).toBe(2);
    expect(verdict.error?.code).toBe("engine_missing");
    expect(verdict.error?.message).toBe("Install the required engine, then rerun Sniff.");
    expect(run.stderr.trim()).toMatch(
      /install it with: npm install --save-dev @stryker-mutator\/core$/,
    );
  });

  it("matches the pinned survivors, status and score", { timeout: 300_000 }, async () => {
    const { repo, base, expected } = fixture;
    installFixtureDependencies(repo.dir, join(FIXTURES_DIR, name, "base", "package-lock.json"));
    const started = performance.now();
    const run = runSniff(repo.dir, ["--base", base, "--head", "HEAD"]);
    const wallMs = Math.round(performance.now() - started);
    expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
    const verdict = run.verdict as Verdict;
    console.log(
      `[${name}] wall ${wallMs} ms, durationMs ${verdict.durationMs}, score ${JSON.stringify(verdict.score)}`,
    );
    expect(verdict.error).toBeNull();
    expect(verdict.tool.engines.stryker).toBe("10.1.1");
    expect(verdict.status).toBe(expected.status);
    if (name === "ts-out-of-range") {
      expect(verdict.census?.base.tests).toContainEqual(
        expect.objectContaining({
          name: "classify > splits at 80",
          status: "passed",
          assertions: 2,
        }),
      );
      expect(verdict.census?.head.tests).toContainEqual(
        expect.objectContaining({
          name: "classify > splits at 80",
          status: "passed",
          assertions: 4,
        }),
      );
      expect(verdict.weakening).not.toContainEqual(
        expect.objectContaining({ rule: "test_deleted", test: "classify > splits at 80" }),
      );
    }
    expect(survivorKeys(verdict.mutants)).toEqual(survivorKeys(expected.survivors ?? []));
    const changed = new Set(
      repo.git("diff", "--name-only", base, "HEAD").split("\n").filter(Boolean),
    );
    for (const mutant of verdict.mutants) expect(changed).toContain(mutant.file);
    if (expected.status === "pass" && expected.survivors?.length === 0) {
      expect(verdict.score).toMatchObject({ survived: 0, noCoverage: 0, killRate: 1 });
    }
    if (expected.status === "skipped") {
      expect(verdict.score.killRate).toBeNull();
      expect(verdict.skipped.map((entry) => entry.reason)).toContain("stryker_no_mutants");
    }
    await expect(renderFixPrompt(verdict)).toMatchFileSnapshot(
      `./golden/${name}.mutation.prompt.txt`,
    );
    await expect(renderText(verdict)).toMatchFileSnapshot(`./golden/${name}.mutation.text.txt`);
    await expect(renderMarkdown(verdict)).toMatchFileSnapshot(
      `./golden/${name}.mutation.markdown.txt`,
    );
  });
});
