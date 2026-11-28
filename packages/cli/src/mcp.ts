import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { runCheck } from "./check.js";
import { renderFixPrompt } from "./prompt.js";
import { buildVerdict, serializeVerdict, Verdict } from "./verdict.js";
import { VERSION } from "./version.js";

function toolResult(verdict: Verdict) {
  const incomplete =
    verdict.status === "error" ||
    verdict.status === "budget_exceeded" ||
    verdict.weakening.some((finding) =>
      ["test_parse_failed", "weakening_unverified", "census_unverified"].includes(finding.rule),
    );
  return {
    content: [{ type: "text" as const, text: renderFixPrompt(verdict) }],
    structuredContent: JSON.parse(serializeVerdict(verdict)) as Verdict,
    ...(incomplete ? { isError: true as const } : {}),
  };
}

export async function serveMcp(): Promise<void> {
  const server = new McpServer({ name: "sniff", version: VERSION });
  server.registerTool(
    "sniff_check",
    {
      title: "Check that tests catch bugs in the current change",
      description:
        "Mutate changed lines and check for weakened tests. Returns a versioned verdict and fix prompt; may take minutes.",
      inputSchema: z.object({
        base: z.string().optional(),
        mutation: z.boolean().default(true),
        maxMinutes: z.number().int().min(1).max(30).default(10),
      }),
      outputSchema: Verdict,
    },
    async ({ base, mutation, maxMinutes }) => {
      try {
        const verdict = runCheck({
          cwd: process.cwd(),
          base,
          mutation,
          maxMinutes,
          presentation: true,
          quietEngineOutput: true,
        });
        return toolResult(verdict);
      } catch {
        const verdict = buildVerdict({
          base: null,
          head: null,
          error: { code: "engine_failed", message: "Sniff could not complete the check." },
          durationMs: 0,
        });
        return toolResult(verdict);
      }
    },
  );
  await server.connect(new StdioServerTransport());
}
