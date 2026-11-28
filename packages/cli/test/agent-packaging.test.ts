import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const json = (path: string) =>
  JSON.parse(readFileSync(new URL(`../../../plugin/${path}`, import.meta.url), "utf8"));

describe("Claude Code plugin", () => {
  it("registers the MCP server and a budgeted Stop hook", () => {
    expect(json(".claude-plugin/plugin.json")).toMatchObject({ name: "sniff" });
    expect(json(".mcp.json")).toMatchObject({
      mcpServers: { sniff: { command: "npx", args: ["-y", "@sniffci/cli@1", "mcp"] } },
    });
    expect(json("hooks/hooks.json")).toMatchObject({
      hooks: {
        Stop: [
          {
            hooks: [
              {
                type: "command",
                command: "npx -y @sniffci/cli@1 hook claude --max-minutes 1",
                timeout: 120,
              },
            ],
          },
        ],
      },
    });
  });
});
