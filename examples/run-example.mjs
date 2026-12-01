import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

function filesIn(root, directory = root) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(root, path) : [relative(root, path).replaceAll("\\", "/")];
  });
}

export function runExample(directoryUrl) {
  const example = fileURLToPath(directoryUrl);
  const baseDirectory = join(example, "base");
  const headDirectory = join(example, "head");
  const baseFiles = filesIn(baseDirectory);
  const headFiles = filesIn(headDirectory);
  const temp = mkdtempSync(join(tmpdir(), "sniff-example-"));
  const repo = join(temp, "project");

  try {
    execFileSync("git", [
      "-c",
      "advice.detachedHead=false",
      "clone",
      "--quiet",
      join(example, "history.bundle"),
      repo,
    ]);
    const git = (...args) => execFileSync("git", args, { cwd: repo });

    for (const [ref, files] of [
      ["HEAD^", baseFiles],
      ["HEAD", [...new Set([...baseFiles, ...headFiles])]],
    ]) {
      const tracked = git("ls-tree", "-r", "--name-only", ref).toString().trim().split("\n");
      assert.deepEqual(tracked.sort(), [...files].sort(), `${ref} files differ from the snapshots`);
      for (const file of files) {
        const snapshot = ref === "HEAD" && headFiles.includes(file) ? headDirectory : baseDirectory;
        assert.deepEqual(git("show", `${ref}:${file}`), readFileSync(join(snapshot, file)), file);
      }
    }

    execFileSync("npm", ["ci", "--include=dev", "--no-audit", "--no-fund", "--loglevel=error"], {
      cwd: repo,
      stdio: ["ignore", 2, 2],
    });

    const result = spawnSync(
      process.execPath,
      [
        join(repo, "node_modules", "@sniffci", "cli", "dist", "main.js"),
        "check",
        "--base",
        "HEAD^",
        "--head",
        "HEAD",
        "--no-mutation",
        "--format",
        "json",
      ],
      { cwd: repo, encoding: "utf8" },
    );
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.error) throw result.error;

    const actual = JSON.parse(result.stdout);
    const expected = JSON.parse(readFileSync(join(example, "expected.json"), "utf8"));
    assert.ok(Number.isSafeInteger(actual.durationMs) && actual.durationMs >= 0);
    assert.ok(expected.status === "pass" || expected.status === "fail");
    assert.equal(result.status, expected.status === "pass" ? 0 : 1, "unexpected Sniff exit code");
    assert.deepEqual({ ...actual, durationMs: expected.durationMs }, expected, "verdict changed");
    console.error("Actual verdict matches expected.json (apart from durationMs).");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
