import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createRepo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));

it.skipIf(process.platform === "win32")(
  "keeps mutmut runtime output out of human formats and masks JSON diagnostics",
  () => {
    const repo = createRepo();
    const fakeBin = mkdtempSync(join(tmpdir(), "sniff-privacy-"));
    try {
      const realPython = execFileSync("which", ["python3"], { encoding: "utf8" }).trim();
      const fakePython = join(fakeBin, "python3");
      writeFileSync(
        fakePython,
        `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const code = args[1] || '';
if (args[0] === '-I' && code.endsWith('sniff_pyscan.py')) {
  process.exit(spawnSync(${JSON.stringify(realPython)}, args, { stdio: 'inherit' }).status ?? 1);
}
const stage = args[0] === '-I' ? args[2]
  : code.includes('m.version') ? 'version'
  : code.includes('walk_mutatable_files') ? 'source'
  : 'run';
if (stage === 'version') console.log('3.8.1');
else if (stage === 'scan') console.log(JSON.stringify({ functions: [{ file: 'src/a.py', class: null, name: 'f', lines: [1] }], skipped: [] }));
else if (stage === 'source') console.log(JSON.stringify(['src/a.py']));
else if (stage === 'map') console.log(JSON.stringify({ meta_files: 0, matched: 0, mutants: [] }));
else { console.log('runtime-sentinel-71c2'); console.log('password=example-secret-value'); process.exitCode = 1; }
`,
      );
      chmodSync(fakePython, 0o755);
      repo.write("src/a.py", "def f(): return 1\n");
      const base = repo.commit("base");
      repo.write("src/a.py", "def f(): return 2\n");
      const run = (format: string) =>
        spawnSync(process.execPath, [bin, "check", "--base", base, "--format", format], {
          cwd: repo.dir,
          encoding: "utf8",
          env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ""}` },
        });
      for (const format of ["text", "markdown", "prompt"]) {
        const result = run(format);
        expect(result.status, result.stderr).toBe(2);
        expect(result.stdout).not.toContain("runtime-sentinel-71c2");
        expect(result.stdout).not.toContain("example-secret-value");
        expect(result.stdout).toContain("Inspect the local engine logs");
      }
      const result = run("json");
      expect(result.status, result.stderr).toBe(2);
      const verdict = JSON.parse(result.stdout);
      expect(verdict.error.message).toContain("runtime-sentinel-71c2");
      expect(verdict.error.message).toContain("password=[redacted]");
      expect(verdict.error.message).not.toContain("example-secret-value");
    } finally {
      repo.cleanup();
      rmSync(fakeBin, { recursive: true, force: true });
    }
  },
  30_000,
);
