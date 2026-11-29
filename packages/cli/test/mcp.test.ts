import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { installRealVitest } from "./helpers/real-vitest.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const schema = JSON.parse(
  readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

describe("sniff mcp", () => {
  let repo: Repo;
  let client: Client;
  let base: string;
  let stderr: string;

  beforeEach(async () => {
    repo = createRepo();
    repo.write("src/a.ts", "export const a = 1;\n");
    base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
    client = new Client({ name: "sniff-test", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin, "mcp"],
      cwd: repo.dir,
      stderr: "pipe",
    });
    stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await client.connect(transport);
  });

  afterEach(async () => {
    await client.close();
    repo.cleanup();
  });

  it("advertises one tool and returns a real, schema-valid verdict and fix prompt", async () => {
    installFakeStryker(repo.dir);
    appendFileSync(
      join(repo.dir, "node_modules/@stryker-mutator/core/bin/stryker.mjs"),
      '\nconsole.log("engine-stdout-secret-sentinel"); console.error("engine-stderr-secret-sentinel");\n',
    );
    repo.write(
      "canned.json",
      cannedReport("src/a.ts", "export const a = 2;\n", [
        {
          mutatorName: "StringLiteral",
          replacement: "password=example-secret-value",
          status: "Survived",
          location: { start: { line: 1, column: 18 }, end: { line: 1, column: 19 } },
        },
      ]),
    );
    const listing = await client.listTools();
    expect(listing.tools.map((tool) => tool.name)).toEqual(["sniff_check"]);
    expect(listing.tools[0]?.outputSchema).toBeDefined();
    const result = await client.callTool({
      name: "sniff_check",
      arguments: { base, maxMinutes: 1 },
    });
    expect(result.isError).not.toBe(true);
    expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      schema: "sniff.verdict/v1",
      status: "fail",
      mutants: [{ replacement: "password=[redacted]" }],
    });
    expect(result.content).toEqual([
      expect.objectContaining({
        type: "text",
        text: expect.stringContaining("Sniff status: fail"),
      }),
    ]);
    expect(JSON.stringify(result)).not.toContain("example-secret-value");
    expect(stderr).not.toContain("engine-stdout-secret-sentinel");
    expect(stderr).not.toContain("engine-stderr-secret-sentinel");
  }, 30_000);

  it("returns weakening-only and engine-error verdicts without breaking the protocol", async () => {
    const quick = await client.callTool({
      name: "sniff_check",
      arguments: { base, mutation: false, maxMinutes: 1 },
    });
    expect(validate(quick.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(quick.structuredContent).toMatchObject({ status: "skipped", mutants: [] });

    const error = await client.callTool({
      name: "sniff_check",
      arguments: { base: "missing-password=example-secret-value", mutation: false },
    });
    expect(validate(error.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(error.isError).toBe(true);
    expect(error.structuredContent).toMatchObject({ status: "error", error: { code: "git" } });
    expect(JSON.stringify(error)).not.toContain("example-secret-value");

    const invalid = await client.callTool({
      name: "sniff_check",
      arguments: { base, mutation: "wrong" },
    });
    expect(invalid.isError).toBe(true);
    const again = await client.callTool({
      name: "sniff_check",
      arguments: { base, mutation: false },
    });
    expect(validate(again.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(stderr).not.toContain("example-secret-value");
  }, 30_000);

  it("marks incomplete verification as an error but not a completed weakening failure", async () => {
    installRealVitest(repo);
    const runnerBase = repo.commit("install the Vitest runner");
    repo.write("src/broken.test.ts", 'it("broken", () => {{{{\n');
    const unverified = await client.callTool({
      name: "sniff_check",
      arguments: { base: runnerBase, mutation: false },
    });
    expect(validate(unverified.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(unverified.isError).toBe(true);
    expect(unverified.structuredContent).toMatchObject({
      status: "error",
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "test_parse_failed" }),
        expect.objectContaining({ rule: "census_unverified" }),
      ]),
    });

    repo.remove("src/broken.test.ts");
    repo.write("src/skipped.test.ts", 'it("works", () => { expect(1).toBe(1); });\n');
    const testBase = repo.commit("add test");
    repo.write("src/skipped.test.ts", 'it.skip("works", () => { expect(1).toBe(1); });\n');
    const failure = await client.callTool({
      name: "sniff_check",
      arguments: { base: testBase, mutation: false },
    });
    expect(validate(failure.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(failure.isError).not.toBe(true);
    expect(failure.structuredContent).toMatchObject({
      status: "fail",
      weakening: expect.arrayContaining([expect.objectContaining({ rule: "test_skipped" })]),
    });
  }, 30_000);

  it("flags an unverified generated-test change even when the verdict passes", async () => {
    installRealVitest(repo);
    const original = readFileSync(
      new URL("../../../fixtures/weakening-js-unverified/base/src/rows.test.ts", import.meta.url),
      "utf8",
    ).replace("const fewerRows = () => [1];", "const fewerRows = () => [1, 2];");
    const changed = readFileSync(
      new URL("../../../fixtures/weakening-js-unverified/head/src/rows.test.ts", import.meta.url),
      "utf8",
    ).replace("const fewerRows = () => [1];", "const fewerRows = () => [1, 2];");
    repo.write("src/rows.test.ts", original);
    const testBase = repo.commit("generated tests");
    repo.write("src/rows.test.ts", changed);
    const result = await client.callTool({
      name: "sniff_check",
      arguments: { base: testBase, mutation: false },
    });
    expect(result.isError).toBe(true);
    expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: "pass",
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "weakening_unverified" }),
      ]),
    });
  }, 30_000);

  it("flags incomplete verification even when another finding fails the check", async () => {
    installRealVitest(repo);
    const valid = 'it("works", () => { expect(1).toBe(1); });\n';
    const original = readFileSync(
      new URL("../../../fixtures/weakening-js-unverified/base/src/rows.test.ts", import.meta.url),
      "utf8",
    ).replace("const fewerRows = () => [1];", "const fewerRows = () => [1, 2];");
    const changed = readFileSync(
      new URL("../../../fixtures/weakening-js-unverified/head/src/rows.test.ts", import.meta.url),
      "utf8",
    ).replace("const fewerRows = () => [1];", "const fewerRows = () => [1, 2];");
    repo.write("src/rows.test.ts", original);
    repo.write("src/skipped.test.ts", valid);
    const testBase = repo.commit("add test files");
    repo.write("src/rows.test.ts", changed);
    repo.write("src/skipped.test.ts", valid.replace("it(", "it.skip("));
    const result = await client.callTool({
      name: "sniff_check",
      arguments: { base: testBase, mutation: false },
    });
    expect(result.isError).toBe(true);
    expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: "fail",
      weakening: expect.arrayContaining([
        expect.objectContaining({ rule: "weakening_unverified" }),
        expect.objectContaining({ rule: "test_skipped" }),
      ]),
    });
  }, 30_000);

  it("flags a missing mutation engine while retaining a schema-valid verdict", async () => {
    const result = await client.callTool({ name: "sniff_check", arguments: { base } });
    expect(result.isError).toBe(true);
    expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: "error",
      error: { code: "engine_missing", message: "Install the required engine, then rerun Sniff." },
    });
  }, 30_000);

  it("flags budget expiry while retaining a schema-valid verdict", async () => {
    await client.close();
    const shim = join(repo.dir, "clock-shim.cjs");
    repo.write(
      "clock-shim.cjs",
      `const now = process.hrtime.bigint;
let calls = 0n;
process.hrtime.bigint = () => now() + calls++ * 120_000_000_000n;
`,
    );
    client = new Client({ name: "sniff-budget-test", version: "1.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [bin, "mcp"],
        cwd: repo.dir,
        env: { ...getDefaultEnvironment(), NODE_OPTIONS: `--require=${shim}` },
        stderr: "pipe",
      }),
    );
    const result = await client.callTool({
      name: "sniff_check",
      arguments: { base, mutation: false, maxMinutes: 1 },
    });
    expect(result.isError).toBe(true);
    expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: "budget_exceeded",
      error: { code: "budget_exceeded" },
    });
  }, 30_000);

  it("marks an unexpected check failure as an error with a schema-valid verdict", async () => {
    await client.close();
    const marker = join(repo.dir, "fail-cwd");
    const shim = join(repo.dir, "cwd-shim.cjs");
    repo.write(
      "cwd-shim.cjs",
      `const fs = require('node:fs');
const cwd = process.cwd;
process.cwd = () => { if (fs.existsSync(${JSON.stringify(marker)})) throw new Error('synthetic-private-cwd-error'); return cwd(); };
`,
    );
    client = new Client({ name: "sniff-fallback-test", version: "1.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [bin, "mcp"],
        cwd: repo.dir,
        env: { ...getDefaultEnvironment(), NODE_OPTIONS: `--require=${shim}` },
        stderr: "pipe",
      }),
    );
    repo.write("fail-cwd", "");
    const result = await client.callTool({
      name: "sniff_check",
      arguments: { base, mutation: false },
    });
    expect(result.isError).toBe(true);
    expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
    expect(result.structuredContent).toMatchObject({
      status: "error",
      error: { code: "engine_failed" },
    });
    expect(JSON.stringify(result)).not.toContain("synthetic-private-cwd-error");
  }, 30_000);
});
