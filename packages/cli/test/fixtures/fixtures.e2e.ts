import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderFixPrompt } from "../../src/prompt.js";
import { renderMarkdown, renderText } from "../../src/render.js";
import type { Verdict } from "../../src/verdict.js";
import {
  buildFixtureRepo,
  type FixtureRepo,
  listFixtures,
  ruleSet,
  runSniff,
  type SniffRun,
} from "./harness.js";

const schema = JSON.parse(
  readFileSync(new URL("../../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

describe.each(listFixtures())("%s", (name) => {
  let fixture: FixtureRepo;
  let run: SniffRun;

  beforeAll(() => {
    fixture = buildFixtureRepo(name);
    run = runSniff(fixture.repo.dir, ["--base", fixture.base, "--head", "HEAD", "--no-mutation"]);
  });

  afterAll(() => fixture?.repo.cleanup());

  it("becomes a temp git repo with a base commit and a head commit", () => {
    const { repo, base, deleted } = fixture;
    expect(repo.git("rev-list", "--count", "HEAD").trim()).toBe("2");
    expect(repo.git("rev-parse", "HEAD~1").trim()).toBe(base);
    expect(repo.git("status", "--porcelain")).toBe("");
    const tracked = repo.git("ls-files").split("\n");
    for (const path of deleted) expect(tracked).not.toContain(path);
  });

  it("runs sniff check end to end and matches the expected weakening rules", () => {
    const { base, head, expected } = fixture;
    const status = expected.rules.length === 0 ? "skipped" : expected.status;
    expect(run.exitCode, run.stderr).toBe(status === "fail" ? 1 : 0);
    expect(validate(run.verdict), JSON.stringify(validate.errors)).toBe(true);
    const verdict = run.verdict as Verdict;
    expect(verdict).toMatchObject({ base, head, status, error: null });
    expect(ruleSet(verdict.weakening)).toEqual([...expected.rules].sort());
  });

  it("renders the fixture verdict in every human-readable format", async () => {
    const verdict = run.verdict as Verdict;
    await expect(renderFixPrompt(verdict)).toMatchFileSnapshot(`./golden/${name}.prompt.txt`);
    await expect(renderText(verdict)).toMatchFileSnapshot(`./golden/${name}.text.txt`);
    await expect(renderMarkdown(verdict)).toMatchFileSnapshot(`./golden/${name}.markdown.txt`);
  });
});
