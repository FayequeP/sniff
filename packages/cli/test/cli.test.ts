import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";
import { cannedReport, installFakeStryker } from "./helpers/fake-stryker.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const schema = JSON.parse(
  readFileSync(new URL("../../../schema/verdict.v1.json", import.meta.url), "utf8"),
);
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const sniff = (args: string[], cwd?: string, env?: NodeJS.ProcessEnv) =>
  spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: "utf8" });

describe("sniff --version", () => {
  it("matches the package version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
  });

  it("prints the version from the built bin", () => {
    expect(execFileSync(process.execPath, [bin, "--version"], { encoding: "utf8" })).toBe(
      `${VERSION}\n`,
    );
  });
});

describe("sniff argument validation", () => {
  it("rejects invalid arguments before loading the check engine", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-usage-"));
    try {
      copyFileSync(bin, join(dir, "main.js"));
      copyFileSync(
        fileURLToPath(new URL("../dist/version.js", import.meta.url)),
        join(dir, "version.js"),
      );
      writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
      const result = spawnSync(
        process.execPath,
        [join(dir, "main.js"), "check", "--concurrency=0"],
        {
          encoding: "utf8",
        },
      );
      expect(result.status).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("--concurrency must be a positive integer");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("sniff hook startup", () => {
  it("returns from an active hook without loading the check engine", () => {
    const dir = mkdtempSync(join(tmpdir(), "sniff-hook-startup-"));
    try {
      copyFileSync(bin, join(dir, "main.js"));
      for (const name of ["version.js", "hook.js"]) {
        copyFileSync(fileURLToPath(new URL(`../dist/${name}`, import.meta.url)), join(dir, name));
      }
      writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
      const hook = (active: boolean) =>
        spawnSync(process.execPath, [join(dir, "main.js"), "hook", "claude"], {
          input: JSON.stringify({ stop_hook_active: active }),
          encoding: "utf8",
        });
      const active = hook(true);
      expect(active.status).toBe(0);
      expect(active.stdout).toBe("");
      expect(active.stderr).toBe("");
      const missingEngine = hook(false);
      expect(missingEngine.status).toBe(0);
      expect(JSON.parse(missingEngine.stdout)).toEqual({
        systemMessage: "Sniff could not complete the Stop hook; run sniff check manually.",
      });
      expect(missingEngine.stderr).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("sniff check", () => {
  let repo: Repo;
  let base: string;

  beforeEach(() => {
    repo = createRepo();
    repo.write("src/a.ts", "export const a = 1;\n");
    base = repo.commit("base");
    repo.write("src/a.ts", "export const a = 2;\n");
  });

  afterEach(() => repo.cleanup());

  it("prints a skipped verdict that validates against schema/verdict.v1.json", () => {
    const result = sniff(["check", "--no-mutation", "--base", base], repo.dir);
    expect(result.status).toBe(0);
    const verdict = JSON.parse(result.stdout);
    expect(validate(verdict), JSON.stringify(validate.errors)).toBe(true);
    expect(verdict.status).toBe("skipped");
  });

  it("exits 2 with an error verdict that still validates", () => {
    const result = sniff(["check", "--base", "missing-ref"], repo.dir);
    expect(result.status).toBe(2);
    expect(validate(JSON.parse(result.stdout))).toBe(true);
  });

  it("exits 2 with an error verdict for a quoted emoji source path", () => {
    repo.git("checkout", "--", "src/a.ts");
    repo.write('src/"🐶".ts', "export const dog = 1;\n");
    repo.commit("head");
    const result = sniff(["check", "--base", base, "--head", "HEAD"], repo.dir);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).error.code).toBe("engine_missing");
  });

  it("rejects bad usage", () => {
    expect(sniff(["check", "--threshold", "2"], repo.dir).status).toBe(2);
    const ok = ["check", "--no-mutation", "--base", base];
    expect(sniff([...ok, "--threshold", ""], repo.dir).status).toBe(2);
    expect(sniff([...ok, "--threshold", "  "], repo.dir).status).toBe(2);
    expect(
      sniff(["check", "--no-mutation", "--threshold", "0", "--base", base], repo.dir).status,
    ).toBe(0);
    expect(sniff(["check", "--bogus"], repo.dir).status).toBe(2);
  });

  it("fails on weakening by default and only disables it when explicitly false", {
    timeout: 60_000,
  }, () => {
    repo.write(".gitignore", "node_modules/\n");
    repo.write(
      "package.json",
      JSON.stringify({ scripts: { test: "vitest" }, devDependencies: { vitest: "*" } }),
    );
    repo.write("vitest.config.mjs", "export default { test: { globals: true } };\n");
    mkdirSync(join(repo.dir, "node_modules"), { recursive: true });
    symlinkSync(
      dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
      join(repo.dir, "node_modules/vitest"),
      "dir",
    );
    repo.write("src/a.test.ts", 'it("works", () => { expect(1).toBe(1); });\n');
    const testBase = repo.commit("test base");
    repo.write("src/a.test.ts", 'it.skip("works", () => { expect(1).toBe(1); });\n');
    const args = ["check", "--no-mutation", "--base", testBase];
    for (const [option, status, verdictStatus] of [
      [[], 1, "fail"],
      [["--fail-on-weakening", "true"], 1, "fail"],
      [["--fail-on-weakening", "false"], 0, "pass"],
      [["--fail-on-weakening=false"], 0, "pass"],
    ] as const) {
      const result = sniff([...args, ...option], repo.dir);
      expect(result.status).toBe(status);
      expect(JSON.parse(result.stdout)).toMatchObject({
        status: verdictStatus,
        census: { base: { state: "ok" }, head: { state: "ok" } },
        weakening: [
          expect.objectContaining({ rule: "test_skipped", severity: "warning" }),
          expect.objectContaining({ rule: "test_skipped", severity: "error", test: "works" }),
        ],
      });
    }

    repo.write("src/a.ts", "export const a = 3;\n");
    installFakeStryker(repo.dir, "@stryker-mutator/vitest-runner");
    repo.write(
      "canned.json",
      cannedReport("src/a.ts", "export const a = 3;\n", [
        {
          mutatorName: "NumberLiteral",
          replacement: "4",
          status: "Survived",
          location: { start: { line: 1, column: 18 }, end: { line: 1, column: 19 } },
        },
      ]),
    );
    const result = sniff(["check", "--base", testBase, "--fail-on-weakening", "false"], repo.dir);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "fail", score: { survived: 1 } });
  });

  it("rejects invalid weakening values before running a check", () => {
    const args = ["check", "--no-mutation", "--base", base];
    for (const value of ["", " ", "TRUE", "False", "yes", "0", "true "]) {
      const result = sniff([...args, `--fail-on-weakening=${value}`], repo.dir);
      expect(result.status, value).toBe(2);
      expect(result.stdout, value).toBe("");
      expect(result.stderr, value).toContain("--fail-on-weakening");
    }
  });

  it("rejects invalid concurrency values before running a check", () => {
    const args = ["check", "--no-mutation", "--base", base];
    for (const value of [
      "",
      " ",
      "0",
      "-1",
      "+1",
      "1.5",
      "1e2",
      "0x10",
      "NaN",
      "Infinity",
      " 1",
      "1 ",
      "1\n",
      "9007199254740992",
    ]) {
      const result = sniff([...args, `--concurrency=${value}`], repo.dir);
      expect(result.status, value).toBe(2);
      expect(result.stdout, value).toBe("");
      expect(result.stderr, value).toContain("--concurrency");
    }
  });

  it("requires values and accepts positive concurrency", () => {
    const args = ["check", "--no-mutation", "--base", base];
    for (const option of ["--fail-on-weakening", "--concurrency", "--no-fail-on-weakening"]) {
      const result = sniff([...args, option], repo.dir);
      expect(result.status, option).toBe(2);
      expect(result.stdout, option).toBe("");
    }
    for (const value of ["1", "001", "9007199254740991"]) {
      expect(sniff([...args, "--concurrency", value], repo.dir).status, value).toBe(0);
    }
  });

  it.skipIf(process.platform === "win32")(
    "passes concurrency to both engines and preserves their defaults",
    { timeout: 30_000 },
    () => {
      repo.write("app/m.py", "def f():\n    return 1\n");
      const engineBase = repo.commit("engine base");
      repo.write("src/a.ts", "export const a = 3;\n");
      repo.write("app/m.py", "def f():\n    return 2\n");
      installFakeStryker(repo.dir);
      repo.write("canned.json", cannedReport("src/a.ts", "export const a = 3;\n", []));
      repo.write(
        "shim/python3",
        `#!/bin/sh
if [ "$1" = "-I" ]; then
  if [ "$3" = "map" ]; then echo '{"meta_files":1,"matched":0,"mutants":[]}'; exit 0; fi
  exec "$SNIFF_TEST_PYTHON" "$@"
fi
case "$2" in
  *importlib.metadata*) echo 3.8.1 ;;
  *walk_mutatable_files*) echo '["app/m.py"]' ;;
  *) printf '%s\\n' "$@" > mutmut.args ;;
esac
`,
      );
      chmodSync(join(repo.dir, "shim/python3"), 0o755);
      const env = {
        ...process.env,
        PATH: `${join(repo.dir, "shim")}${delimiter}${process.env.PATH}`,
        SNIFF_TEST_PYTHON: execFileSync("python3", ["-c", "import sys; print(sys.executable)"], {
          encoding: "utf8",
        }).trim(),
      };
      const args = ["check", "--base", engineBase];
      const run = (extra: string[] = []) => {
        const result = sniff([...args, ...extra], repo.dir, env);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).error).toBeNull();
        return {
          config: JSON.parse(readFileSync(join(repo.dir, "config.dump.json"), "utf8")),
          mutmutArgs: readFileSync(join(repo.dir, "mutmut.args"), "utf8").trim().split("\n"),
        };
      };
      let result = run();
      expect(result.config).not.toHaveProperty("concurrency");
      expect(result.mutmutArgs.slice(2, 5)).toEqual([
        "run",
        "--max-children",
        String(availableParallelism()),
      ]);

      repo.write("stryker.config.json", JSON.stringify({ concurrency: 7 }));
      result = run();
      expect(result.config.concurrency).toBe(7);
      expect(result.mutmutArgs[4]).toBe(String(availableParallelism()));

      result = run(["--concurrency", "2"]);
      expect(result.config.concurrency).toBe(2);
      expect(result.mutmutArgs[4]).toBe("2");
      expect(result.mutmutArgs.slice(5)).toEqual(["app.m.x_f__mutmut_*"]);
    },
  );
});
