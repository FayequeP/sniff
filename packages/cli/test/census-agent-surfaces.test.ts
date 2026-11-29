import { spawnSync } from "node:child_process";
import {
  constants,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, describe, expect, it } from "vitest";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const require = createRequire(import.meta.url);
const vitest = process.env.SNIFF_TEST_VITEST ?? dirname(require.resolve("vitest/package.json"));
const schema = JSON.parse(
  readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);
const secret = "example-census-secret-value";
const diagnostic = "synthetic_census_diagnostic_8f54c70e";
const title = `invoice password=${secret}`;
const before = `import { test, expect } from 'vitest';\ntest(${JSON.stringify(title)}, () => { expect(1).toBe(1); expect(2).toBe(2); });\n`;
const after = before.replace(" expect(2).toBe(2);", "");
const failingHead =
  "import { test, expect } from 'vitest';\ntest('fails', () => { expect(1).toBe(1); });\n";
let repo: Repo | undefined;

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

function fixture(installed: boolean, failing = false) {
  repo = createRepo();
  repo.write(".gitignore", "node_modules/\n");
  repo.write(
    "package.json",
    JSON.stringify({ private: true, type: "module", devDependencies: { vitest: "*" } }),
  );
  const failingTest =
    "import { test, expect } from 'vitest';\ntest('fails', () => { expect(process.env.SNIFF_TEST_SYNTHETIC_VALUE).toBe('different'); });\n";
  repo.write("sample.test.js", failing ? failingTest : before);
  const base = repo.commit("base");
  repo.write("sample.test.js", failing ? failingHead : after);
  if (installed) {
    const modules = join(repo.dir, "node_modules");
    mkdirSync(modules);
    const source = realpathSync(vitest);
    cpSync(source, join(modules, "vitest"), { recursive: true, mode: constants.COPYFILE_FICLONE });
    for (const name of readdirSync(dirname(source))) {
      if (name === "vitest" || name === ".bin") continue;
      const dependency = join(dirname(source), name);
      if (statSync(dependency, { throwIfNoEntry: false })?.isDirectory()) {
        symlinkSync(realpathSync(dependency), join(modules, name), "dir");
      }
    }
  }
  return { repo, base };
}

describe("census agent surfaces", { timeout: 120_000 }, () => {
  it("returns a schema-valid census over MCP without flagging a completed loss as an error", async () => {
    const project = fixture(true);
    const client = new Client({ name: "sniff-census-surface-test", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin, "mcp"],
      cwd: project.repo.dir,
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await client.connect(transport);
    try {
      const result = await client.callTool({
        name: "sniff_check",
        arguments: { base: project.base, mutation: false, maxMinutes: 1 },
      });
      expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: "fail",
        error: null,
        census: {
          base: { state: "ok", tests: [expect.objectContaining({ assertions: 2 })] },
          head: { state: "ok", tests: [expect.objectContaining({ assertions: 1 })] },
        },
        weakening: expect.arrayContaining([
          expect.objectContaining({ rule: "assertions_removed", severity: "error" }),
        ]),
      });
      expect(JSON.stringify(result)).toContain("password=[redacted]");
      expect(JSON.stringify(result) + stderr).not.toContain(secret);
      expect(JSON.stringify(result.content)).toContain("Executed assertions fell from 2 to 1");
    } finally {
      await client.close();
    }
  });

  it("returns census_unverified as a schema-valid MCP execution error", async () => {
    const project = fixture(false);
    const client = new Client({ name: "sniff-census-surface-test", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin, "mcp"],
      cwd: project.repo.dir,
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await client.connect(transport);
    try {
      const result = await client.callTool({
        name: "sniff_check",
        arguments: { base: project.base, mutation: false, maxMinutes: 1 },
      });
      expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
        weakening: expect.arrayContaining([expect.objectContaining({ rule: "census_unverified" })]),
      });
      expect(JSON.stringify(result) + stderr).not.toContain(secret);
    } finally {
      await client.close();
    }
  });

  it("keeps a failing runner's environment value out of MCP results", async () => {
    const project = fixture(true, true);
    project.repo.write(
      "sample.test.js",
      project.repo.git("show", `${project.base}:sample.test.js`),
    );
    const native = spawnSync(
      process.execPath,
      [join(vitest, "vitest.mjs"), "run", "sample.test.js"],
      {
        cwd: project.repo.dir,
        encoding: "utf8",
        env: { ...process.env, SNIFF_TEST_SYNTHETIC_VALUE: diagnostic },
        timeout: 30_000,
      },
    );
    expect(native.status).not.toBe(0);
    expect(native.stdout + native.stderr).toContain(diagnostic);
    project.repo.write("sample.test.js", failingHead);
    const client = new Client({ name: "sniff-census-surface-test", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin, "mcp"],
      cwd: project.repo.dir,
      env: { ...getDefaultEnvironment(), SNIFF_TEST_SYNTHETIC_VALUE: diagnostic },
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await client.connect(transport);
    try {
      const result = await client.callTool({
        name: "sniff_check",
        arguments: { base: project.base, mutation: false, maxMinutes: 1 },
      });
      expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: "error",
        error: { code: "census_unverified" },
      });
      expect(JSON.stringify(result) + stderr).not.toContain(diagnostic);
    } finally {
      await client.close();
    }
  });

  it("does not expose census snapshot diagnostics through MCP structured content", async () => {
    const project = fixture(true);
    const temporaryDirectory = join(project.repo.dir, diagnostic);
    const local = spawnSync(
      process.execPath,
      [bin, "check", "--base", project.base, "--no-mutation"],
      {
        cwd: project.repo.dir,
        encoding: "utf8",
        env: { ...process.env, TMPDIR: temporaryDirectory },
        timeout: 30_000,
      },
    );
    expect(local.status, local.stderr).toBe(2);
    expect(local.stderr).toContain("Test census could not be verified");
    expect(local.stderr).toContain("[redacted]");
    expect(local.stdout + local.stderr).not.toContain(diagnostic);
    const client = new Client({ name: "sniff-census-surface-test", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bin, "mcp"],
      cwd: project.repo.dir,
      env: { ...getDefaultEnvironment(), TMPDIR: temporaryDirectory },
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    await client.connect(transport);
    try {
      const result = await client.callTool({
        name: "sniff_check",
        arguments: { base: project.base, mutation: false, maxMinutes: 1 },
      });
      expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: "error",
        weakening: expect.arrayContaining([expect.objectContaining({ rule: "census_unverified" })]),
      });
      expect(JSON.stringify(result) + stderr).not.toContain(diagnostic);
    } finally {
      await client.close();
    }
  });

  it.each(["claude", "codex"])("sends a redacted census loss to the %s hook", (client) => {
    const project = fixture(true);
    const result = spawnSync(process.execPath, [bin, "hook", client, "--base", project.base], {
      cwd: project.repo.dir,
      encoding: "utf8",
      env: getDefaultEnvironment(),
      input: JSON.stringify({ stop_hook_active: false }),
      timeout: 90_000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      decision: "block",
      reason: expect.stringContaining("Executed assertions fell from 2 to 1"),
    });
    expect(result.stdout).toContain("assertions_removed");
    expect(result.stdout + result.stderr).not.toContain(secret);
  });

  it.each(["claude", "codex"])("fails open safely when the %s census is unverified", (client) => {
    const project = fixture(false);
    const result = spawnSync(process.execPath, [bin, "hook", client, "--base", project.base], {
      cwd: project.repo.dir,
      encoding: "utf8",
      env: getDefaultEnvironment(),
      input: JSON.stringify({ stop_hook_active: false }),
      timeout: 90_000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      systemMessage: "Sniff could not complete the Stop hook; run sniff check manually.",
    });
    expect(result.stdout + result.stderr).not.toContain(secret);
  });

  it.each(["claude", "codex"])("keeps failing-runner diagnostics out of the %s hook", (client) => {
    const project = fixture(true, true);
    const result = spawnSync(process.execPath, [bin, "hook", client, "--base", project.base], {
      cwd: project.repo.dir,
      encoding: "utf8",
      env: { ...getDefaultEnvironment(), SNIFF_TEST_SYNTHETIC_VALUE: diagnostic },
      input: JSON.stringify({ stop_hook_active: false }),
      timeout: 90_000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      systemMessage: "Sniff could not complete the Stop hook; run sniff check manually.",
    });
    expect(result.stdout + result.stderr).not.toContain(diagnostic);
  });
});
