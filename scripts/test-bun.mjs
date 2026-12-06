import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [fixture, format] = process.argv.slice(2);
assert(["vitest", "jest-29", "jest-30"].includes(fixture), "Choose a Bun fixture");
assert(["text", "binary"].includes(format), "Choose text or binary lockfile format");
assert(fixture !== "vitest" || format === "text", "The Vitest fixture uses a text lockfile");

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtures = join(root, "fixtures/bun");
const cli = join(root, "packages/cli/dist/main.js");
assert(existsSync(cli), "Build the CLI before running the Bun fixtures");
const temporary = mkdtempSync(join(tmpdir(), "sniff-bun-"));
const inherited = { ...process.env, SNIFF_FIXTURE_SECRET: "synthetic" };
const env = {
  CI: "true",
  HOME: join(temporary, "home"),
  NO_COLOR: "1",
  PATH: inherited.PATH ?? "",
  TMPDIR: temporary,
};
for (const name of [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
]) {
  const value = inherited[name];
  if (!value) continue;
  if (/^https?_proxy$/i.test(name)) {
    const url = new URL(value);
    if (url.username || url.password) continue;
  }
  env[name] = value;
}
env.GIT_CONFIG_NOSYSTEM = "1";
env.GIT_CONFIG_GLOBAL = "/dev/null";
env.BUN_INSTALL_CACHE_DIR = join(temporary, "bun-cache");
mkdirSync(env.HOME, { recursive: true });

async function run(command, args, cwd, timeout = 180_000) {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, timeout);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`${command} timed out after ${timeout}ms`));
      else resolve({ status, signal, stdout, stderr });
    });
  });
}

async function ok(command, args, cwd, timeout) {
  const result = await run(command, args, cwd, timeout);
  assert.equal(
    result.status,
    0,
    `${command} ${args.join(" ")} failed:\n${result.stderr}\n${result.stdout}`,
  );
  return result.stdout.trim();
}

async function makeRepo(name, source, base, head) {
  const origin = join(temporary, `${name}-origin`);
  const clone = join(temporary, name);
  mkdirSync(origin);
  cpSync(source, origin, { recursive: true });
  cpSync(base, origin, { recursive: true });
  writeFileSync(join(origin, ".gitignore"), "node_modules/\n");
  await ok("git", ["init", "-q", "-b", "main"], origin);
  await ok("git", ["config", "user.name", "Sniff Test"], origin);
  await ok("git", ["config", "user.email", "test@sniff.invalid"], origin);
  await ok("git", ["config", "commit.gpgsign", "false"], origin);
  await ok("git", ["add", "-A"], origin);
  await ok("git", ["commit", "-q", "-m", "fixture base"], origin);
  const baseSha = await ok("git", ["rev-parse", "HEAD"], origin);
  cpSync(head, origin, { recursive: true });
  await ok("git", ["add", "-A"], origin);
  await ok("git", ["commit", "-q", "-m", "fixture head"], origin);
  await ok("git", ["clone", "-q", "--no-hardlinks", origin, clone], temporary);
  return { clone, baseSha };
}

function requireLock(cwd) {
  assert(
    existsSync(join(cwd, "bun.lock")) || existsSync(join(cwd, "bun.lockb")),
    "Missing Bun lockfile",
  );
}

function digest(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

try {
  assert.equal(await ok("bun", ["--version"], temporary), "1.4.4");
  const source = join(temporary, "project");
  mkdirSync(source);
  for (const file of [
    "package.json",
    "stryker.config.json",
    ...(fixture === "vitest" ? ["vitest.config.mjs"] : []),
  ]) {
    cpSync(join(fixtures, fixture, file), join(source, file));
  }
  const lockName = format === "text" ? "bun.lock" : "bun.lockb";
  const lockSource = format === "text" ? lockName : join("binary", lockName);
  cpSync(join(fixtures, fixture, lockSource), join(source, lockName));
  const base = join(temporary, "base");
  const head = join(temporary, "head");
  cpSync(join(fixtures, "base"), base, { recursive: true });
  cpSync(join(fixtures, "head"), head, { recursive: true });
  if (fixture === "vitest") {
    cpSync(join(fixtures, fixture, "base"), base, { recursive: true });
    cpSync(join(fixtures, fixture, "head"), head, { recursive: true });
  }
  const { clone, baseSha } = await makeRepo("project-clone", source, base, head);
  assert(!existsSync(join(clone, "node_modules")), "The clone must start without dependencies");
  const lock = join(clone, lockName);
  const lockHash = digest(lock);
  renameSync(lock, `${lock}.missing`);
  assert.throws(() => requireLock(clone), /Missing Bun lockfile/);
  renameSync(`${lock}.missing`, lock);
  requireLock(clone);
  await ok("bun", ["install", "--frozen-lockfile"], clone);
  assert.equal(digest(lock), lockHash, "A frozen install must not modify the lockfile");

  const manifestPath = join(clone, "package.json");
  const originalManifest = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(originalManifest);
  const runner = fixture === "vitest" ? "vitest" : "jest";
  const originalVersion = manifest.devDependencies[runner];
  const alternativeVersion = { vitest: "5.1.1", "jest-29": "29.6.4", "jest-30": "30.0.0" }[fixture];
  manifest.devDependencies[runner] = alternativeVersion;
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const mismatch = await run("bun", ["install", "--frozen-lockfile"], clone);
  assert.notEqual(mismatch.status, 0, "A mismatched manifest must reject a frozen install");
  assert.match(mismatch.stderr, /lockfile had changes, but lockfile is frozen/i);
  await ok("bun", ["install", "--no-save"], clone);
  const installedManifest = join(clone, "node_modules", runner, "package.json");
  assert.equal(JSON.parse(readFileSync(installedManifest, "utf8")).version, alternativeVersion);
  assert.equal(digest(lock), lockHash);
  writeFileSync(manifestPath, originalManifest);
  await ok("bun", ["install", "--frozen-lockfile"], clone);
  assert.equal(JSON.parse(readFileSync(installedManifest, "utf8")).version, originalVersion);
  assert.equal(digest(lock), lockHash);

  const result = await run(
    process.execPath,
    [cli, "check", "--base", baseSha, "--concurrency", "1", "--max-minutes", "2"],
    clone,
  );
  const verdict = JSON.parse(result.stdout);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(verdict.status, "fail");
  assert.equal(verdict.error, null);
  assert(verdict.score.killed > 0, `Expected killed mutants: ${JSON.stringify(verdict.score)}`);
  assert(
    verdict.score.survived > 0,
    `Expected surviving mutants: ${JSON.stringify(verdict.score)}`,
  );
  for (const side of ["base", "head"]) {
    assert.equal(verdict.census[side].state, "ok");
    const tests = verdict.census[side].tests.filter((test) => test.name === "observes assertions");
    assert.equal(tests.length, 1, `Expected one ${side} census test`);
    assert.equal(tests[0].status, "passed");
    assert.equal(tests[0].runner, fixture === "vitest" ? "vitest" : "jest");
    assert.equal(tests[0].assertions, side === "base" ? 1 : 2);
  }

  const witnessed = await run(
    process.execPath,
    [
      cli,
      "check",
      "--base",
      baseSha,
      "--no-mutation",
      "--equivalence",
      "native",
      "--max-minutes",
      "4",
    ],
    clone,
  );
  const witnessedVerdict = JSON.parse(witnessed.stdout);
  for (const side of ["base", "head"]) {
    assert.equal(
      witnessedVerdict.census[side].state,
      "ok",
      `bun run test must witness the ${side} census: ${JSON.stringify(witnessedVerdict.census[side])}`,
    );
  }

  if (fixture === "vitest") {
    const empty = join(temporary, "empty-project");
    mkdirSync(empty);
    writeFileSync(
      join(empty, "package.json"),
      JSON.stringify({
        name: "empty",
        private: true,
        scripts: {
          preinstall: `node -e "require('node:fs').writeFileSync('install-marker', process.env.SNIFF_FIXTURE_SECRET || 'clean')"`,
        },
      }),
    );
    await ok("bun", ["install", "--frozen-lockfile"], empty);
    assert.equal(readFileSync(join(empty, "install-marker"), "utf8"), "clean");
    assert.throws(() => requireLock(empty), /Missing Bun lockfile/);
    const native = join(fixtures, "native");
    const nativeSource = join(temporary, "native-project");
    mkdirSync(nativeSource);
    cpSync(join(native, "package.json"), join(nativeSource, "package.json"));
    const project = await makeRepo(
      "native-clone",
      nativeSource,
      join(native, "base"),
      join(native, "head"),
    );
    await ok("bun", ["test"], project.clone);
    const unsupported = await run(
      process.execPath,
      [cli, "check", "--base", project.baseSha, "--max-minutes", "1"],
      project.clone,
    );
    const nativeVerdict = JSON.parse(unsupported.stdout);
    assert.equal(unsupported.status, 2);
    assert.equal(nativeVerdict.status, "error");
    assert.equal(nativeVerdict.error.code, "census_unverified");
    const bunCli = await run(
      "bun",
      [cli, "check", "--base", project.baseSha, "--max-minutes", "1"],
      project.clone,
    );
    const bunVerdict = JSON.parse(bunCli.stdout);
    assert.equal(bunCli.status, 2);
    assert.equal(bunVerdict.status, "error");
    assert.equal(bunVerdict.error.code, "git");
    assert.match(bunCli.stderr, /process supervisor failed/i);
  }
  console.log(
    `Bun ${await ok("bun", ["--version"], temporary)}, Node ${process.version}, ${fixture}, ${format}: verified`,
  );
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
