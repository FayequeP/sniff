import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Verdict } from "../../src/verdict.js";
import { createRepo, type Repo } from "../helpers/repo.js";
import { FIXTURES_DIR, installFixtureDependencies } from "./harness.js";

const CLI = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
const PACKAGED_CLI = fileURLToPath(new URL("../../../../dist/cli/dist/main.js", import.meta.url));
const pinned = join(FIXTURES_DIR, "ts-vitest-weak", "base");
const fixture = join(FIXTURES_DIR, "vitest-pool");
const env = { ...process.env, TZ: "UTC", NO_COLOR: "1" };
let repo: Repo;
let base: string;

beforeAll(() => {
  repo = createRepo();
  cpSync(join(fixture, "base"), repo.dir, { recursive: true });
  for (const name of ["package.json", "package-lock.json", "stryker.config.json"]) {
    cpSync(join(pinned, name), join(repo.dir, name));
  }
  repo.write(".gitignore", "node_modules/\n.stryker-tmp/\n.vitest/\nreports/\n");
  base = repo.commit("base");
  cpSync(join(fixture, "head"), repo.dir, { recursive: true });
  repo.commit("change the answer");
  installFixtureDependencies(repo.dir, join(pinned, "package-lock.json"));
}, 180_000);

afterAll(() => repo?.cleanup());

function vitest(...args: string[]) {
  execFileSync(
    process.execPath,
    [join(repo.dir, "node_modules/vitest/vitest.mjs"), "run", "--reporter=json", ...args],
    { cwd: repo.dir, env, encoding: "utf8" },
  );
  return JSON.parse(readFileSync(join(repo.dir, ".vitest/json/output.json"), "utf8")) as {
    numPassedTests: number;
    numPendingTests: number;
  };
}

function sniff(bin = CLI) {
  const result = spawnSync(
    process.execPath,
    [bin, "check", "--base", base, "--head", "HEAD", "--concurrency", "2"],
    { cwd: repo.dir, env, encoding: "utf8" },
  );
  return {
    exitCode: result.status,
    verdict: JSON.parse(result.stdout) as Verdict,
    stderr: result.stderr,
  };
}

it("reproduces and fixes the Vitest pool false survivor with the real CLI and engine", {
  timeout: 180_000,
}, () => {
  expect(vitest()).toMatchObject({ numPassedTests: 2, numPendingTests: 0 });
  expect(vitest("--pool", "threads")).toMatchObject({ numPassedTests: 1, numPendingTests: 1 });

  let result = sniff();
  expect(result.exitCode).toBe(0);
  expect(result.verdict).toMatchObject({
    status: "pass",
    error: null,
    score: { killed: 1, survived: 0, noCoverage: 0 },
  });
  expect(result.stderr).toContain("using Stryker vitest.pool=forks");
  result = sniff(PACKAGED_CLI);
  expect(result.exitCode).toBe(0);
  expect(result.verdict).toMatchObject({ status: "pass", score: { killed: 1, survived: 0 } });

  const config = JSON.parse(readFileSync(join(repo.dir, "stryker.config.json"), "utf8"));
  repo.write("stryker.config.json", JSON.stringify({ ...config, vitest: { pool: "threads" } }));
  repo.commit("explicit Stryker threads");
  result = sniff();
  expect(result.exitCode).toBe(1);
  expect(result.verdict).toMatchObject({ status: "fail", score: { survived: 1 } });
  expect(result.verdict.mutants).toContainEqual(
    expect.objectContaining({
      file: "src/answer.js",
      line: 2,
      status: "survived",
      mutator: "BooleanLiteral",
      original: "true",
      replacement: "false",
      tests: [expect.stringContaining("weakly covers the answer")],
    }),
  );
  expect(result.stderr).not.toContain("using Stryker vitest.pool=forks");

  const changedAnswer = readFileSync(join(repo.dir, "src/answer.js"), "utf8");
  repo.write("src/answer.js", repo.git("show", `${base}:src/answer.js`));
  repo.write("stryker.config.json", JSON.stringify(config));
  repo.write("vitest.config.js", 'export default { test: { pool: "threads" } };\n');
  base = repo.commit("configure the normal suite to use threads at baseline");
  repo.write("src/answer.js", changedAnswer);
  repo.commit("change the answer under configured threads");
  expect(vitest()).toMatchObject({ numPassedTests: 1, numPendingTests: 1 });
  result = sniff();
  expect(result.exitCode).toBe(0);
  expect(result.verdict).toMatchObject({ status: "pass", score: { killed: 1, survived: 0 } });

  rmSync(join(repo.dir, "stryker.config.json"));
  repo.commit("use the auto-detected runner");
  result = sniff();
  expect(result.exitCode).toBe(0);
  expect(result.verdict).toMatchObject({ status: "pass", score: { killed: 1, survived: 0 } });

  const metadataPath = join(repo.dir, "node_modules/@stryker-mutator/vitest-runner/package.json");
  const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
  writeFileSync(metadataPath, JSON.stringify({ ...metadata, version: "10.0.0" }));
  result = sniff();
  expect(result.exitCode).toBe(2);
  expect(result.verdict).toMatchObject({
    status: "error",
    error: {
      code: "engine_failed",
      message: "Inspect the local engine logs, then rerun Sniff.",
    },
  });
  expect(result.stderr).toMatch(/10\.1\.0 or newer.*@stryker-mutator\/vitest-runner@latest/);
});
