import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { buildFixtureRepo } from "./harness.js";

const hasMutmut =
  spawnSync("python3", ["-I", "-c", "import mutmut"], { encoding: "utf8" }).status === 0;
if (!hasMutmut && process.env.SNIFF_REQUIRE_MUTMUT) {
  throw new Error("SNIFF_REQUIRE_MUTMUT is set but python3 cannot import mutmut");
}
const bin = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
const schema = JSON.parse(
  readFileSync(new URL("../../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

it.runIf(hasMutmut)(
  "keeps a failing pytest environment value out of CLI, hook, and MCP results",
  { timeout: 120_000 },
  async () => {
    const fixture = buildFixtureRepo("py-pytest-strong");
    const marker = "synthetic_runtime_marker_8f54c70e";
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
      SNIFF_TEST_SYNTHETIC_VALUE: marker,
    };
    const testPath = "tests/test_subtotal.py";
    fixture.repo.write(
      testPath,
      `${readFileSync(`${fixture.repo.dir}/${testPath}`, "utf8")}\nimport os\ndef test_private_diagnostic():\n    assert os.environ["SNIFF_TEST_SYNTHETIC_VALUE"] == "different"\n`,
    );
    fixture.repo.commit("add a failing pytest baseline");
    let client: Client | undefined;
    try {
      for (const format of ["json", "text", "markdown", "prompt"]) {
        const result = spawnSync(
          process.execPath,
          [bin, "check", "--base", fixture.base, "--format", format, "--max-minutes", "1"],
          { cwd: fixture.repo.dir, env, encoding: "utf8" },
        );
        expect(result.status).toBe(2);
        expect(result.stdout).not.toContain(marker);
        expect(result.stderr).not.toContain(marker);
        expect(result.stderr).toContain("mutmut run exited");
        if (format === "json") {
          const verdict = JSON.parse(result.stdout);
          expect(validate(verdict), JSON.stringify(validate.errors)).toBe(true);
          expect(verdict).toMatchObject({
            status: "error",
            error: {
              code: "engine_failed",
              message: "Inspect the local engine logs, then rerun Sniff.",
            },
          });
        }
      }

      const hook = spawnSync(
        process.execPath,
        [bin, "hook", "claude", "--base", fixture.base, "--max-minutes", "1"],
        {
          cwd: fixture.repo.dir,
          env: { ...env, SNIFF_HOOK_MODE: "full" },
          encoding: "utf8",
          input: '{"stop_hook_active":false}',
        },
      );
      expect(hook.status).toBe(0);
      expect(JSON.parse(hook.stdout)).toHaveProperty("systemMessage");
      expect(hook.stdout + hook.stderr).not.toContain(marker);

      client = new Client({ name: "sniff-privacy-test", version: "1.0.0" });
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [bin, "mcp"],
        cwd: fixture.repo.dir,
        env,
        stderr: "pipe",
      });
      let stderr = "";
      transport.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      await client.connect(transport);
      await client.listTools();
      const result = await client.callTool({
        name: "sniff_check",
        arguments: { base: fixture.base, maxMinutes: 1 },
      });
      expect(result.isError).toBe(true);
      expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: "error",
        error: {
          code: "engine_failed",
          message: "Inspect the local engine logs, then rerun Sniff.",
        },
      });
      expect(JSON.stringify(result) + stderr).not.toContain(marker);
    } finally {
      await client?.close();
      fixture.repo.cleanup();
    }
  },
);
