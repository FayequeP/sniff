import { spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("executes the pinned CLI from the copied Action bundle, not a split chunk's directory", async () => {
  const root = mkdtempSync(join(tmpdir(), "sniff-gate-bundle-"));
  const dist = join(root, "dist");
  const bin = join(root, "bin");
  const head = "a".repeat(40);
  const base = "b".repeat(40);
  const candidate = "c".repeat(40);
  cpSync(fileURLToPath(new URL("../../../dist", import.meta.url)), dist, { recursive: true });
  mkdirSync(bin);
  writeFileSync(
    join(dist, "cli/dist/main.js"),
    'require("node:fs").writeFileSync(process.env.GATE_TEST_MARKER, "ran"); process.stdout.write("{}");\n',
  );
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\ncase "$1" in\n  rev-parse) echo "${candidate}";;\n  ls-remote) printf '${candidate}\\trefs/pull/12/merge\\n';;\nesac\n`,
  );
  chmodSync(join(bin, "git"), 0o755);
  const event = join(root, "event.json");
  const outputs = join(root, "outputs");
  const summary = join(root, "summary");
  const marker = join(root, "marker");
  writeFileSync(
    event,
    JSON.stringify({ pull_request: { number: 12, base: { sha: base }, head: { sha: head } } }),
  );
  writeFileSync(outputs, "");
  writeFileSync(summary, "");
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        state: "open",
        base: { sha: base, repo: { full_name: "owner/repo" } },
        head: { sha: head },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing server address");
    const child = spawn(process.execPath, [join(dist, "index.js")], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GATE_TEST_MARKER: marker,
        GITHUB_API_URL: `http://127.0.0.1:${address.port}`,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: event,
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_OUTPUT: outputs,
        GITHUB_STEP_SUMMARY: summary,
        INPUT_OPERATION: "gate-guard",
        INPUT_TOKEN: "fixture-token",
        RUNNER_TEMP: root,
      },
    });
    const exit = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    expect(exit).toBe(0);
    expect(existsSync(marker)).toBe(true);
    expect(readFileSync(summary, "utf8")).toContain("coverage is unverified");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});
