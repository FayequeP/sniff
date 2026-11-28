import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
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
});
