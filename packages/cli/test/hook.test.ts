import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { installRealVitest } from "./helpers/real-vitest.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));

describe("sniff hook", () => {
  let repo: Repo;
  let base: string;

  beforeEach(() => {
    repo = createRepo();
    repo.write("src/a.test.ts", 'it("works", () => { expect(1).toBe(1); });\n');
    base = repo.commit("base");
    repo.write("src/a.test.ts", 'it.skip("works", () => { expect(1).toBe(1); });\n');
  });

  afterEach(() => {
    const marker = join(repo.dir, "pids.json");
    if (existsSync(marker)) {
      const pids = JSON.parse(readFileSync(marker, "utf8")) as number[];
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
    repo.cleanup();
  });

  const hook = (client: string, input: string, args: string[] = [], env: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [bin, "hook", client, ...args], {
      cwd: repo.dir,
      encoding: "utf8",
      input,
      env: { ...process.env, ...env },
      timeout: 15_000,
    });

  it.each(["claude", "codex"])("blocks once with the M7 prompt for %s", (client) => {
    repo.git("checkout", "--", "src/a.test.ts");
    installRealVitest(repo);
    base = repo.commit("install the Vitest runner");
    repo.write("src/a.test.ts", 'it.skip("works", () => { expect(1).toBe(1); });\n');
    const first = hook(client, JSON.stringify({ stop_hook_active: false }), ["--base", base]);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({
      decision: "block",
      reason: expect.stringContaining("Sniff status: fail"),
    });
    expect(JSON.parse(first.stdout).reason).toContain("test_skipped");

    const second = hook(client, JSON.stringify({ stop_hook_active: true }), ["--base", "missing"]);
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toBe("");
    expect(second.stderr).toBe("");
  });

  it("allows a clean tree without requesting a continuation", () => {
    repo.git("checkout", "--", "src/a.test.ts");
    const result = hook("claude", '{"stop_hook_active":false}', ["--base", base]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("fails open with fixed guidance for malformed input, bad options and engine errors", () => {
    for (const [input, args, env] of [
      ['{"stop_hook_active":', ["--base", base], {}],
      ['{"stop_hook_active":"false"}', ["--base", base], {}],
      ['{"stop_hook_active":false}', ["--base", "missing-password=example-secret-value"], {}],
      ['{"stop_hook_active":false}', ["--max-minutes", "0"], {}],
      ['{"stop_hook_active":false}', ["--base", base], { SNIFF_HOOK_MODE: "invalid" }],
    ] as const) {
      const result = hook("codex", input, [...args], env);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        systemMessage: "Sniff could not complete the Stop hook; run sniff check manually.",
      });
      expect(result.stdout + result.stderr).not.toContain("example-secret-value");
    }
  });

  it("passes the specified budget through and never blocks on expiry", () => {
    const result = hook("claude", '{"stop_hook_active":false}', [
      "--base",
      base,
      "--max-minutes",
      "0.000000001",
    ]);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      systemMessage: "Sniff could not complete the Stop hook; run sniff check manually.",
    });
  });

  it("allows stopping when a full mutation engine is unavailable", () => {
    repo.write("src/a.ts", "export const a = 2;\n");
    const result = hook("codex", '{"stop_hook_active":false}', ["--base", base], {
      SNIFF_HOOK_MODE: "full",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      systemMessage: "Sniff could not complete the Stop hook; run sniff check manually.",
    });
  });

  it.skipIf(process.platform === "win32")(
    "stops a hung subprocess and its child within the hook budget",
    () => {
      const marker = join(repo.dir, "pids.json");
      repo.write(
        "bin/git",
        `#!${process.execPath}
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
require('node:fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid]));
setInterval(() => {}, 1000);
`,
      );
      chmodSync(join(repo.dir, "bin/git"), 0o755);
      const start = performance.now();
      const result = hook(
        "claude",
        '{"stop_hook_active":false}',
        ["--base", base, "--max-minutes", "0.03"],
        { PATH: `${join(repo.dir, "bin")}${delimiter}${process.env.PATH ?? ""}` },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(performance.now() - start).toBeLessThan(10_000);
      expect(JSON.parse(result.stdout)).toHaveProperty("systemMessage");
      const pids = JSON.parse(readFileSync(marker, "utf8")) as number[];
      expect(pids).toHaveLength(2);
      for (const pid of pids) {
        const ps = spawnSync("/bin/ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" });
        expect(ps.status !== 0 || /^\s*Z/.test(ps.stdout), `process ${pid} survived`).toBe(true);
      }
      rmSync(marker);
    },
    15_000,
  );

  it("supports full mutation mode and masks the M7 fix prompt", () => {
    repo.git("checkout", "--", "src/a.test.ts");
    repo.write("src/a.ts", "export const a = 2;\n");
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
    const result = hook("codex", '{"stop_hook_active":false}', ["--base", base], {
      SNIFF_HOOK_MODE: "full",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ decision: "block" });
    expect(result.stdout).toContain("password=[redacted]");
    expect(result.stdout + result.stderr).not.toContain("example-secret-value");
    expect(result.stdout + result.stderr).not.toContain("engine-stdout-secret-sentinel");
    expect(result.stdout + result.stderr).not.toContain("engine-stderr-secret-sentinel");
  });
});
