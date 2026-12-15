import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { compareWorkflows } from "../src/gate-workflow.js";
import {
  checkWorkflow,
  type ExecResult,
  type InitIO,
  type InitOptions,
  runInit,
  SNIFF_ACTION_SHA,
  satisfies,
} from "../src/init.js";
import { createRepo, type Repo } from "./helpers/repo.js";

const bin = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const CHECK = ".github/workflows/sniff.yml";
const COMMENT = ".github/workflows/sniff-comment.yml";

interface Fake {
  io: InitIO;
  output: () => string;
  installs: { command: string; args: string[]; cwd: string }[];
  checks: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[];
}

function installPackage(dir: string, name: string, version: string, extra: object = {}) {
  const target = join(dir, "node_modules", name);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "package.json"), JSON.stringify({ name, version, ...extra }));
}

function fake(overrides: Partial<InitIO> & { python?: (args: string[]) => ExecResult } = {}): Fake {
  const out: string[] = [];
  const installs: Fake["installs"] = [];
  const checks: Fake["checks"] = [];
  const io: InitIO = {
    isTTY: false,
    env: {},
    nodeVersion: "v24.11.0",
    out: (text) => out.push(text),
    choose: async () => {
      throw new Error("unexpected question");
    },
    confirm: async () => true,
    exec(command, args, cwd) {
      if (args[0] === "--version") return { status: 0, stdout: "9.15.0\n", stderr: "" };
      if (args[0] === "-I")
        return overrides.python?.(args) ?? { status: 1, stdout: "", stderr: "" };
      installs.push({ command, args, cwd });
      for (const spec of args.filter((arg) => arg.startsWith("@stryker-mutator/"))) {
        const at = spec.lastIndexOf("@");
        installPackage(cwd, spec.slice(0, at), spec.slice(at + 1));
      }
      return { status: 0, stdout: "", stderr: "" };
    },
    check(args, cwd, env) {
      checks.push({ args, cwd, env });
      return 0;
    },
    ...overrides,
  };
  return { io, output: () => out.join(""), installs, checks };
}

function hashTree(dir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const walk = (at: string, rel: string) => {
    for (const name of readdirSync(at, { withFileTypes: true })) {
      if ([".git", "node_modules", ".github"].includes(name.name)) continue;
      const path = join(at, name.name);
      const key = rel ? `${rel}/${name.name}` : name.name;
      if (name.isDirectory()) walk(path, key);
      else hashes[key] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  walk(dir, "");
  return hashes;
}

let repo: Repo;

beforeEach(() => {
  repo = createRepo();
  repo.write(".gitignore", "node_modules/\n");
});

afterEach(() => repo.cleanup());

function vitestProject(lockfile = "package-lock.json", extra: object = {}) {
  repo.write(
    "package.json",
    JSON.stringify({
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "5.1.2" },
      ...extra,
    }),
  );
  repo.write(lockfile, "{}\n");
  repo.write("src/a.ts", "export const a = 1;\n");
  repo.write("src/a.test.ts", 'it("a", () => expect(1).toBe(1));\n');
  installPackage(repo.dir, "vitest", "5.1.2", { engines: { node: "^22.12.0 || >=24.0.0" } });
  return repo.commit("base");
}

const init = (options: Partial<InitOptions>, io: InitIO) =>
  runInit({ cwd: repo.dir, ...options }, io);
const read = (path: string) => readFileSync(join(repo.dir, path), "utf8");

describe("satisfies", () => {
  it("matches Sniff's Node range at the documented boundaries", () => {
    const range = "^22.18.0 || >=24.11.0";
    expect(
      ["22.17.0", "22.18.0", "23.11.0", "24.10.0", "24.11.0", "25.0.0", "26.13.1"].map((v) =>
        satisfies(v, range),
      ),
    ).toEqual([false, true, false, false, true, true, true]);
  });

  it("evaluates runner engine ranges, including ones that skip Node 25", () => {
    const vitest = "^22.12.0 || ^24.0.0 || >=26.0.0";
    expect(satisfies("25.1.0", vitest)).toBe(false);
    expect(satisfies("v24.11.0", vitest)).toBe(true);
    expect(satisfies("20.5.0", "~20.4")).toBe(false);
    expect(satisfies("20.4.9", "~20.4")).toBe(true);
    expect(satisfies("0.3.0", "^0.2.1")).toBe(false);
    expect(satisfies("18.0.0", "16 - 18")).toBe(true);
    expect(satisfies("19.0.0", "16 - 18")).toBe(false);
    expect(satisfies("24.11.0", "24.x")).toBe(true);
    expect(satisfies("24.11.0", ">= 20 < 24")).toBe(false);
    expect(satisfies("24.11.0", "latest")).toBeUndefined();
  });
});

describe("sniff init", () => {
  it("installs exact engines, writes pinned workflows, runs one check, and is idempotent", async () => {
    const base = vitestProject();
    const before = hashTree(repo.dir);
    const first = fake();
    expect(await init({ yes: true, base }, first.io)).toBe(0);
    expect(first.installs).toEqual([
      {
        command: "npm",
        args: [
          "install",
          "--save-dev",
          "--save-exact",
          "@stryker-mutator/core@10.1.1",
          "@stryker-mutator/vitest-runner@10.1.1",
        ],
        cwd: expect.any(String),
      },
    ]);
    expect(first.checks.map((c) => c.args)).toEqual([
      ["check", "--base", base, "--format", "text"],
    ]);
    expect(hashTree(repo.dir)).toEqual(before);

    const check = read(CHECK);
    const comment = read(COMMENT);
    for (const text of [check, comment]) {
      expect(text).not.toMatch(/FayequeP\/sniff@v1\b/);
      expect(
        text.match(/FayequeP\/sniff@[0-9a-f]{40}/g)?.every((use) => use.endsWith(SNIFF_ACTION_SHA)),
      ).toBe(true);
      expect(text).not.toMatch(/(?:checks|contents|id-token): write/);
    }
    expect(SNIFF_ACTION_SHA).toMatch(/^[0-9a-f]{40}$/);
    const workflow = parse(check);
    expect(workflow.permissions).toEqual({});
    expect(workflow.jobs.guard.steps[0].with.operation).toBe("gate-guard");
    expect(workflow.jobs.analysis["runs-on"]).toBe("ubuntu-latest");
    expect(workflow.jobs.analysis.permissions).toEqual({ contents: "read" });
    const steps = workflow.jobs.analysis.steps;
    expect(steps[0].with).toMatchObject({ "fetch-depth": 0, "persist-credentials": false });
    expect(steps.map((s: { run?: string }) => s.run).filter(Boolean)).toEqual(["npm ci"]);
    expect(steps.find((s: { id?: string }) => s.id === "sniff").with).toEqual({
      reporting: "summary",
    });
    const publisher = parse(comment);
    expect(publisher.on.workflow_run.workflows).toEqual(["Sniff analysis"]);
    expect(publisher.jobs.guard.steps[0].with["producer-workflow"]).toBe("sniff.yml");
    expect(publisher.jobs.publish.permissions).toEqual({
      actions: "read",
      "pull-requests": "write",
    });

    const again = fake();
    expect(await init({ yes: true, base }, again.io)).toBe(0);
    expect(again.installs).toEqual([]);
    expect(again.checks).toEqual([]);
    expect(again.output()).toContain("nothing to change");
    expect(read(CHECK)).toBe(check);
  });

  it.each([
    [
      "pnpm-lock.yaml",
      {},
      "pnpm",
      ["add", "--save-dev", "--save-exact"],
      "pnpm install --frozen-lockfile",
    ],
    ["yarn.lock", {}, "yarn", ["add", "--dev", "--exact"], "yarn install --frozen-lockfile"],
    [
      "bun.lock",
      {},
      "bun",
      ["add", "--dev", "--exact"],
      "(test -f bun.lock || test -f bun.lockb) && bun install --frozen-lockfile",
    ],
    [
      "bun.lockb",
      { packageManager: "bun@1.4.4" },
      "bun",
      ["add", "--dev", "--exact"],
      "(test -f bun.lock || test -f bun.lockb) && bun install --frozen-lockfile",
    ],
  ] as const)(
    "uses %s with its own install and frozen CI install",
    async (lockfile, extra, command, args, ci) => {
      vitestProject(lockfile, extra);
      const run = fake();
      expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(0);
      expect(run.installs[0]?.command).toBe(command);
      expect(run.installs[0]?.args.slice(0, 3)).toEqual(args);
      expect(read(CHECK)).toContain(`- run: ${ci}`);
      if (command === "pnpm") expect(read(CHECK)).toContain("pnpm/action-setup@");
      if (command === "bun") {
        const bun = parse(read(CHECK)).jobs.analysis.steps.find((s: { uses?: string }) =>
          s.uses?.startsWith("oven-sh/setup-bun@"),
        );
        expect(bun.with["no-cache"]).toBe(true);
      }
      if (command === "pnpm") {
        const pnpm = parse(read(CHECK)).jobs.analysis.steps.find((s: { uses?: string }) =>
          s.uses?.startsWith("pnpm/action-setup@"),
        );
        expect(pnpm.with).toEqual({ version: "9.15.0" });
      }
    },
  );

  it("supports Yarn with the node-modules linker and rejects Plug'n'Play", async () => {
    vitestProject("yarn.lock", { packageManager: "yarn@4.6.0" });
    repo.write(".yarnrc.yml", "nodeLinker: node-modules\n");
    expect(await init({ yes: true, base: "HEAD" }, fake().io)).toBe(0);
    expect(read(CHECK)).toContain("corepack enable");
    expect(read(CHECK)).toContain("yarn install --immutable");

    rmSync(join(repo.dir, ".github"), { recursive: true });
    repo.write(".yarnrc.yml", "enableTelemetry: false\n");
    const pnp = fake();
    expect(await init({ yes: true, base: "HEAD" }, pnp.io)).toBe(2);
    expect(pnp.output()).toContain("Plug'n'Play is unsupported");
    expect(existsSync(join(repo.dir, CHECK))).toBe(false);
  });

  it("asks for an explicit package manager when the declaration and lockfiles conflict", async () => {
    vitestProject("package-lock.json", { packageManager: "pnpm@12.23.0" });
    repo.write("pnpm-lock.yaml", "lockfileVersion: 9\n");
    const stopped = fake();
    expect(await init({ yes: true, base: "HEAD" }, stopped.io)).toBe(2);
    expect(stopped.output()).toContain("--package-manager <npm|pnpm>");
    expect(stopped.installs).toEqual([]);
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);

    const chosen = fake({ isTTY: true, choose: async (_q, options) => options[0] as string });
    expect(await init({ base: "HEAD" }, chosen.io)).toBe(0);
    expect(chosen.installs[0]?.command).toBe("npm");
  });

  it("stops before any edit without a terminal unless --yes is given", async () => {
    vitestProject();
    const run = fake();
    expect(await init({ runsOn: "namespace-profile-sniff-linux" }, run.io)).toBe(2);
    expect(run.output()).toContain('sniff init --yes --runs-on "namespace-profile-sniff-linux"');
    expect(run.installs).toEqual([]);
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);

    const declined = fake({ isTTY: true, confirm: async () => false });
    expect(await init({}, declined.io)).toBe(2);
    expect(declined.installs).toEqual([]);
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  });

  it("sets up a nested npm workspace from the lockfile root", async () => {
    repo.write("package.json", JSON.stringify({ private: true, workspaces: ["packages/*"] }));
    repo.write("package-lock.json", "{}\n");
    repo.write(
      "packages/app/package.json",
      JSON.stringify({ name: "app", devDependencies: { jest: "30.0.0" } }),
    );
    installPackage(join(repo.dir, "packages/app"), "jest", "30.0.0");
    repo.commit("base");
    const root = fake();
    expect(await init({ yes: true }, root.io)).toBe(2);
    expect(root.output()).toContain("--workspace <dir>");

    const run = fake();
    expect(
      await init(
        { yes: true, workspace: "packages/app", runsOn: "namespace-profile-sniff-linux" },
        run.io,
      ),
    ).toBe(0);
    expect(run.installs[0]?.args).toEqual([
      "install",
      "--save-dev",
      "--save-exact",
      "--workspace",
      "packages/app",
      "@stryker-mutator/core@10.1.1",
      "@stryker-mutator/jest-runner@10.1.1",
    ]);
    const steps = parse(read(CHECK)).jobs.analysis.steps;
    expect(
      steps.find((s: { run?: string }) => s.run === "npm ci")["working-directory"],
    ).toBeUndefined();
    expect(steps.find((s: { id?: string }) => s.id === "sniff").with["working-directory"]).toBe(
      "packages/app",
    );
    expect(parse(read(COMMENT)).jobs.publish["runs-on"]).toBe("namespace-profile-sniff-linux");
  });

  it("installs the Mocha runner and fails closed on runners Sniff cannot tell apart", async () => {
    repo.write(
      "package.json",
      JSON.stringify({ scripts: { test: "mocha" }, devDependencies: { mocha: "11.7.5" } }),
    );
    repo.write("package-lock.json", "{}\n");
    installPackage(repo.dir, "mocha", "11.7.5");
    repo.commit("base");
    const mocha = fake();
    expect(await init({ yes: true, base: "HEAD" }, mocha.io)).toBe(0);
    expect(mocha.installs[0]?.args).toContain("@stryker-mutator/mocha-runner@10.1.1");

    rmSync(join(repo.dir, ".github"), { recursive: true });
    repo.write(
      "package.json",
      JSON.stringify({
        scripts: { test: "mocha" },
        devDependencies: { mocha: "11.7.5", vitest: "5.1.2" },
      }),
    );
    const mixed = fake();
    expect(await init({ yes: true }, mixed.io)).toBe(2);
    expect(mixed.output()).toContain("declares Mocha and Vitest or Jest");
  });

  it("reports native bun:test and an unsupported runner version honestly", async () => {
    repo.write("package.json", JSON.stringify({ scripts: { test: "bun test" } }));
    repo.write("bun.lock", "{}\n");
    repo.commit("base");
    const bun = fake();
    expect(await init({ yes: true }, bun.io)).toBe(2);
    expect(bun.output()).toContain("Native bun:test is unsupported");

    repo.write("package.json", JSON.stringify({ devDependencies: { jest: "27.0.0" } }));
    installPackage(repo.dir, "jest", "27.0.0");
    const old = fake();
    expect(await init({ yes: true, base: "HEAD" }, old.io)).toBe(0);
    expect(old.output()).toContain("outside the census Sniff verifies");
  });

  it("blocks a project whose Node range excludes the Action runtime and skips an unusable local check", async () => {
    vitestProject("package-lock.json", { engines: { node: "^20.0.0" } });
    const blocked = fake();
    expect(await init({ yes: true }, blocked.io)).toBe(2);
    expect(blocked.output()).toContain("bundled Node 24");

    vitestProject("package-lock.json", { engines: { node: ">=22.18.0" } });
    const local = fake({ nodeVersion: "v23.11.0" });
    expect(await init({ yes: true, base: "HEAD" }, local.io)).toBe(0);
    expect(local.output()).toContain("will not run a local check");
    expect(local.checks).toEqual([]);
  });

  it("never upgrades a conflicting Stryker and reports install failure without writing workflows", async () => {
    vitestProject();
    installPackage(repo.dir, "@stryker-mutator/core", "9.0.0");
    const conflict = fake();
    expect(await init({ yes: true }, conflict.io)).toBe(2);
    expect(conflict.output()).toContain("will not upgrade it");

    rmSync(join(repo.dir, "node_modules/@stryker-mutator"), { recursive: true });
    const failing = fake({
      exec: (_c, args) =>
        args[0] === "--version"
          ? { status: 0, stdout: "1\n", stderr: "" }
          : { status: 1, stdout: "", stderr: "ETARGET offline" },
    });
    expect(await init({ yes: true }, failing.io)).toBe(2);
    expect(failing.output()).toContain("ETARGET offline");
    expect(failing.output()).toContain("package.json, package-lock.json");
    expect(failing.output()).not.toContain("Nothing was changed");
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  });

  it("refuses a runner the pinned StrykerJS would not use", async () => {
    repo.write(
      "package.json",
      JSON.stringify({
        scripts: { test: "jest" },
        devDependencies: { jest: "30.0.0", vitest: "5.1.2" },
      }),
    );
    repo.write("package-lock.json", "{}\n");
    installPackage(repo.dir, "jest", "30.0.0");
    repo.commit("base");
    const run = fake();
    expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
    expect(run.output()).toContain("StrykerJS would run vitest");
    expect(run.installs).toEqual([]);

    repo.write("stryker.config.json", JSON.stringify({ testRunner: "jest" }));
    const configured = fake();
    expect(await init({ yes: true, base: "HEAD" }, configured.io)).toBe(0);
    expect(configured.installs[0]?.args).toContain("@stryker-mutator/jest-runner@10.1.1");
  });

  it("stops when an existing Stryker config's runner cannot be read without running it", async () => {
    vitestProject("package-lock.json", {
      devDependencies: { vitest: "5.1.2", jest: "30.0.0" },
    });
    installPackage(repo.dir, "jest", "30.0.0");
    installPackage(repo.dir, "@stryker-mutator/core", "10.1.1");
    installPackage(repo.dir, "@stryker-mutator/vitest-runner", "10.1.1");
    repo.write("stryker.config.cjs", 'module.exports = { testRunner: "jest" };\n');
    const run = fake();
    expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
    expect(run.output()).toContain("cannot verify which test runner stryker.config.cjs");
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  });

  it("reports completed steps when a workflow write fails after the install", async () => {
    vitestProject();
    const blocker = join(repo.dir, `${COMMENT}.sniff-${process.pid}.tmp`);
    const run = fake({
      exec(_command, args) {
        if (args[0] === "--version") return { status: 0, stdout: "1\n", stderr: "" };
        mkdirSync(blocker, { recursive: true });
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    try {
      expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
      const output = run.output();
      expect(output).toContain(`Failed writing ${COMMENT}`);
      expect(output).toContain("Already completed: Install");
      expect(output).toContain(`wrote ${CHECK}`);
      expect(output).toContain("package.json, package-lock.json");
      expect(output).not.toContain("Nothing was changed");
      expect(existsSync(join(repo.dir, COMMENT))).toBe(false);
      expect(run.checks).toEqual([]);
    } finally {
      rmSync(blocker, { recursive: true, force: true });
    }
  });

  it("keeps a temp file it did not create", async () => {
    vitestProject();
    const marker = join(repo.dir, `${CHECK}.sniff-${process.pid}.tmp`);
    const run = fake({
      exec(_command, args) {
        if (args[0] === "--version") return { status: 0, stdout: "1\n", stderr: "" };
        mkdirSync(dirname(marker), { recursive: true });
        writeFileSync(marker, "not sniff's\n");
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
    expect(run.output()).toContain(`Failed writing ${CHECK}`);
    expect(readFileSync(marker, "utf8")).toBe("not sniff's\n");
    expect(existsSync(join(repo.dir, CHECK))).toBe(false);
  });

  it("never replaces a declared StrykerJS version that is not installed", async () => {
    vitestProject("package-lock.json", {
      devDependencies: {
        vitest: "5.1.2",
        "@stryker-mutator/core": "9.0.0",
        "@stryker-mutator/vitest-runner": "9.0.0",
      },
    });
    const run = fake();
    expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
    expect(run.output()).toContain("will not replace the declared version");
    expect(run.installs).toEqual([]);
  });

  it("pins pnpm from a nested workspace manifest", async () => {
    repo.write(
      "web/package.json",
      JSON.stringify({ packageManager: "pnpm@9.15.0", devDependencies: { vitest: "5.1.2" } }),
    );
    repo.write("web/pnpm-lock.yaml", "lockfileVersion: 9\n");
    installPackage(join(repo.dir, "web"), "vitest", "5.1.2");
    repo.commit("base");
    expect(await init({ yes: true, workspace: "web", base: "HEAD" }, fake().io)).toBe(0);
    const pnpm = parse(read(CHECK)).jobs.analysis.steps.find((s: { uses?: string }) =>
      s.uses?.startsWith("pnpm/action-setup@"),
    );
    expect(pnpm.with).toEqual({ package_json_file: "web/package.json" });
  });

  it("warns instead of guessing when a Node range depends on the runner's Node 24 patch", async () => {
    for (const [range, shown] of [
      ["^24.22.0", ">=24.22.0 <25.0.0"],
      ["24.11.0", ">=24.11.0 <24.11.1"],
      ["24.22.1", ">=24.22.1 <24.22.2"],
      [">=24.22.1 <24.22.5", ">=24.22.1 <24.22.5"],
    ]) {
      rmSync(join(repo.dir, ".github"), { recursive: true, force: true });
      vitestProject("package-lock.json", { engines: { node: range } });
      const run = fake({ nodeVersion: "v24.22.1" });
      expect(await init({ yes: true, base: "HEAD" }, run.io), range).toBe(0);
      expect(run.output()).toContain(`Only Node 24 releases ${shown} satisfy`);
    }
  });

  it("blocks Node ranges whose intersection within Node 24 is empty", async () => {
    vitestProject("package-lock.json", { engines: { node: "24.22.x" } });
    installPackage(repo.dir, "vitest", "5.1.2", { engines: { node: "^24.23.0" } });
    const run = fake({ nodeVersion: "v24.22.1" });
    expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
    expect(run.output()).toContain("No Node 24 release satisfies every Node range");
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  });

  it("does not overwrite a workflow created after the preview", async () => {
    vitestProject();
    const run = fake({
      exec(_command, args) {
        if (args[0] === "--version") return { status: 0, stdout: "1\n", stderr: "" };
        mkdirSync(join(repo.dir, ".github/workflows"), { recursive: true });
        writeFileSync(join(repo.dir, CHECK), "name: mine\n");
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(await init({ yes: true, base: "HEAD" }, run.io)).toBe(2);
    expect(read(CHECK)).toBe("name: mine\n");
    expect(run.output()).toContain("created after the preview");
    expect(run.output()).toContain("Already completed: Install");
    expect(readdirSync(join(repo.dir, ".github/workflows"))).toEqual(["sniff.yml"]);
    expect(run.checks).toEqual([]);
  });

  it("verifies --base and rejects Windows runners before any edit", async () => {
    vitestProject();
    const missing = fake();
    expect(await init({ yes: true, base: "no-such-branch" }, missing.io)).toBe(2);
    expect(missing.output()).toContain("--base no-such-branch is not a commit");
    expect(missing.installs).toEqual([]);

    const windows = fake();
    expect(await init({ yes: true, runsOn: "windows-latest" }, windows.io)).toBe(2);
    expect(windows.output()).toContain("needs a Linux or macOS runner");
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  });

  it("passes --deletions separate through and adds the deletion evidence and test deletions jobs", async () => {
    const base = vitestProject();
    const run = fake();
    expect(
      await init(
        { yes: true, base, deletions: "separate", runsOn: "namespace-profile-sniff-linux" },
        run.io,
      ),
    ).toBe(0);
    expect(run.output()).toContain("Install both rulesets in docs/deletion-override.md");
    expect(run.output()).toContain("only as advisory incomplete coverage, not as weakening");
    expect(run.output()).toContain("--deletions");
    const text = read(CHECK);
    expect(
      text.match(/FayequeP\/sniff@[0-9a-f]{40}/g)?.every((use) => use.endsWith(SNIFF_ACTION_SHA)),
    ).toBe(true);
    const workflow = parse(text);
    const analysis = workflow.jobs.analysis;
    expect(analysis.steps.find((s: { id?: string }) => s.id === "sniff").with).toEqual({
      reporting: "summary",
      deletions: "separate",
    });
    const example = parse(
      readFileSync(
        fileURLToPath(
          new URL("../../../examples/workflows/sniff-analysis-deletions.yml", import.meta.url),
        ),
        "utf8",
      ).replaceAll("<REVIEWED_SNIFF_COMMIT_SHA>", SNIFF_ACTION_SHA),
    );
    expect(analysis.outputs).toEqual(example.jobs.analysis.outputs);
    for (const job of ["deletions", "evidence"]) {
      expect(workflow.jobs[job]).toEqual({
        ...example.jobs[job],
        "runs-on": "namespace-profile-sniff-linux",
      });
    }
    expect(Object.keys(workflow.jobs)).toEqual(["guard", "analysis", "deletions", "evidence"]);
    expect(read(COMMENT)).not.toContain("deletion");

    const inline = fake();
    expect(await init({ yes: true, base, deletions: "inline" }, inline.io)).toBe(0);
    expect(inline.output()).toContain("Keeping .github/workflows/sniff.yml");
    expect(read(CHECK)).toBe(text);
  });

  it("keeps the inline workflow by default and rejects an unknown --deletions value", async () => {
    vitestProject();
    const bad = fake();
    expect(await init({ yes: true, deletions: "sometimes" }, bad.io)).toBe(2);
    expect(bad.output()).toContain('--deletions must be inline or separate, got "sometimes"');
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);

    const workflow = { runsOn: "ubuntu-latest", workspace: "." };
    expect(checkWorkflow({ ...workflow, separateDeletions: false })).toBe(checkWorkflow(workflow));
    expect(checkWorkflow(workflow)).not.toContain("deletion");
  });

  it("reports inline to separate deletions in init workflows as advisory incomplete coverage, not weakening", () => {
    const path = ".github/workflows/sniff.yml";
    const snapshot = (text: string) => ({
      files: new Map([[path, text]]),
      paths: new Set([path]),
      unreadable: new Set<string>(),
    });
    const inline = checkWorkflow({ runsOn: "ubuntu-latest", workspace: "." });
    const separate = checkWorkflow({
      runsOn: "ubuntu-latest",
      workspace: ".",
      separateDeletions: true,
    });
    const policy = {
      version: 1 as const,
      minimumThreshold: 0.8,
      failOnWeakening: true,
      requireMutation: true,
      mode: "gate" as const,
      workflows: [{ path, job: "analysis", step: "sniff" }],
    };
    const compare = (base: string, candidate: string) =>
      compareWorkflows(
        { base: snapshot(base), candidate: snapshot(candidate), changed: new Set([path]) },
        policy,
      );
    expect(compare(inline, separate)).toEqual([
      {
        kind: "advisory",
        surface: "workflow",
        path,
        detail: "The selected baseline is not an unambiguous literal Sniff Action step.",
      },
    ]);
  });

  it("keeps an edited workflow and refuses to write through a symlink", async () => {
    vitestProject();
    expect(await init({ yes: true, base: "HEAD" }, fake().io)).toBe(0);
    writeFileSync(join(repo.dir, CHECK), `${read(CHECK)}# mine\n`);
    const edited = fake();
    expect(await init({ yes: true, base: "HEAD" }, edited.io)).toBe(0);
    expect(edited.output()).toContain("Keeping .github/workflows/sniff.yml");
    expect(read(CHECK)).toMatch(/# mine\n$/);
    expect(edited.output()).not.toContain("will not see its runs");
    writeFileSync(
      join(repo.dir, CHECK),
      read(CHECK).replace("name: Sniff analysis", 'name: "Sniff analysis"'),
    );
    const quoted = fake();
    expect(await init({ yes: true, base: "HEAD" }, quoted.io)).toBe(0);
    expect(quoted.output()).not.toContain("will not see its runs");
    writeFileSync(
      join(repo.dir, CHECK),
      read(CHECK).replace('name: "Sniff analysis"', "name: Mine"),
    );
    const renamed = fake();
    expect(await init({ yes: true, base: "HEAD" }, renamed.io)).toBe(0);
    expect(renamed.output()).toContain("will not see its runs");

    rmSync(join(repo.dir, ".github"), { recursive: true });
    const outside = mkdtempSync(join(tmpdir(), "sniff-init-outside-"));
    try {
      try {
        symlinkSync(outside, join(repo.dir, ".github"), "junction");
      } catch {
        return;
      }
      const linked = fake();
      expect(await init({ yes: true }, linked.io)).toBe(2);
      expect(linked.output()).toContain(".github is a symbolic link");
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(join(repo.dir, ".github"), { force: true, recursive: false });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("propagates first-check failures separately from setup and explains a missing base", async () => {
    vitestProject();
    const failed = fake({ check: () => 1 });
    expect(await init({ yes: true, base: "HEAD" }, failed.io)).toBe(1);
    expect(failed.output()).toContain("Setup succeeded, but the first check failed");

    rmSync(join(repo.dir, ".github"), { recursive: true });
    const noBase = fake();
    expect(await init({ yes: true }, noBase.io)).toBe(0);
    expect(noBase.checks).toEqual([]);
    expect(noBase.output()).toContain("No base ref was found");
  });
});

describe("sniff init for pytest", () => {
  let env: string;

  const python =
    (version: [number, number], prefix = env, base = "/usr", mutmut?: string) =>
    (args: string[]): ExecResult =>
      args[2]?.includes("mutmut")
        ? mutmut
          ? { status: 0, stdout: `${mutmut}\n`, stderr: "" }
          : { status: 1, stdout: "", stderr: "" }
        : {
            status: 0,
            stdout: JSON.stringify({
              executable: join(prefix, "bin", "python"),
              prefix,
              base,
              version,
            }),
            stderr: "",
          };

  beforeEach(() => {
    env = mkdtempSync(join(tmpdir(), "sniff-init-env-"));
    mkdirSync(join(env, "bin"));
    writeFileSync(join(env, "bin", "python"), "");
    repo.write("pytest.ini", "[pytest]\n");
    repo.write("requirements-dev.txt", "pytest==9.0.0\n");
    repo.write("app.py", "x = 1\n");
    repo.commit("base");
  });

  afterEach(() => rmSync(env, { recursive: true, force: true }));

  it("installs mutmut into the verified active environment and aligns CI Python through PATH", async () => {
    const before = hashTree(repo.dir);
    const run = fake({ env: { VIRTUAL_ENV: env, PATH: "/bin" }, python: python([3, 12]) });
    expect(
      await init({ yes: true, python: join(env, "bin", "python"), base: "HEAD" }, run.io),
    ).toBe(0);
    expect(run.installs).toEqual([
      {
        command: join(env, "bin", "python"),
        args: ["-m", "pip", "install", "mutmut==3.8.1"],
        cwd: expect.any(String),
      },
    ]);
    expect(run.checks[0]?.env.PATH?.startsWith(join(env, "bin"))).toBe(true);
    expect(hashTree(repo.dir)).toEqual(before);
    const steps = parse(read(CHECK)).jobs.analysis.steps;
    expect(steps.find((s: { id?: string }) => s.id === "python").with["python-version"]).toBe(
      "3.12",
    );
    const install = steps.find((s: { name?: string }) => s.name?.startsWith("Install Python")).run;
    expect(install).toContain("python -m pip install -r requirements-dev.txt");
    expect(install).toContain("python -m pip install mutmut==3.8.1");
    expect(install).toContain('$RUNNER_TEMP/sniff-venv/bin" >> "$GITHUB_PATH"');
    const verify = steps.find((s: { name?: string }) =>
      s.name?.startsWith("Verify the Python"),
    ).run;
    expect(verify).toContain(".venv would replace the prepared environment");
    expect(verify).toContain("mutmut");
  });

  it("refuses missing, old, system, and conflicting environments", async () => {
    const none = fake();
    expect(await init({ yes: true }, none.io)).toBe(2);
    expect(none.output()).toContain("No Python environment is active");

    const old = fake({ env: { VIRTUAL_ENV: env }, python: python([3, 9]) });
    expect(await init({ yes: true, python: join(env, "bin", "python") }, old.io)).toBe(2);
    expect(old.output()).toContain("needs Python 3.10");

    const system = fake({ python: python([3, 12], env, env) });
    expect(await init({ yes: true, python: join(env, "bin", "python") }, system.io)).toBe(2);
    expect(system.output()).toContain("not a virtualenv");

    mkdirSync(join(repo.dir, ".venv"));
    const conflict = fake({ env: { VIRTUAL_ENV: env }, python: python([3, 12]) });
    expect(await init({ yes: true }, conflict.io)).toBe(2);
    expect(conflict.output()).toContain("census always uses it");
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  });

  it("proposes the managed mechanism for uv and Poetry instead of pip", async () => {
    repo.write("uv.lock", "version = 1\n");
    const uv = fake({ env: { VIRTUAL_ENV: env }, python: python([3, 12]) });
    expect(await init({ yes: true, python: join(env, "bin", "python") }, uv.io)).toBe(2);
    expect(uv.output()).toContain("uv add --dev mutmut==3.8.1");
    expect(uv.installs).toEqual([]);

    const ready = fake({
      env: { VIRTUAL_ENV: env },
      python: python([3, 12], env, "/usr", "3.8.1"),
    });
    expect(
      await init(
        {
          yes: true,
          python: join(env, "bin", "python"),
          pythonInstall: "uv export --frozen --dev | python -m pip install -r /dev/stdin",
        },
        ready.io,
      ),
    ).toBe(0);
    expect(read(CHECK)).toContain("uv export --frozen --dev");
  });

  it("sets up both engines in a mixed JavaScript and pytest package", async () => {
    repo.write("package.json", JSON.stringify({ devDependencies: { vitest: "5.1.2" } }));
    repo.write("package-lock.json", "{}\n");
    installPackage(repo.dir, "vitest", "5.1.2");
    const selected = { python: join(env, "bin", "python"), base: "HEAD" };
    const bare = fake({ env: { VIRTUAL_ENV: env }, python: python([3, 12]) });
    expect(await init({ yes: true, ...selected }, bare.io)).toBe(2);
    expect(bare.output()).toContain("--runner <all>");
    expect(bare.installs).toEqual([]);
    expect(existsSync(join(repo.dir, ".github"))).toBe(false);

    const single = fake({ env: { VIRTUAL_ENV: env }, python: python([3, 12]) });
    expect(await init({ yes: true, runner: "vitest", ...selected }, single.io)).toBe(2);
    expect(single.output()).toContain("--runner vitest cannot be honored");

    const declined = fake({
      isTTY: true,
      confirm: async () => false,
      env: { VIRTUAL_ENV: env },
      python: python([3, 12]),
    });
    expect(await init(selected, declined.io)).toBe(2);
    expect(declined.installs).toEqual([]);

    const run = fake({ env: { VIRTUAL_ENV: env }, python: python([3, 12]) });
    expect(await init({ yes: true, runner: "all", ...selected }, run.io)).toBe(0);
    expect(run.installs.map((install) => install.args.at(-1))).toEqual([
      "@stryker-mutator/vitest-runner@10.1.1",
      "mutmut==3.8.1",
    ]);
    const steps = parse(read(CHECK)).jobs.analysis.steps;
    expect(steps.some((s: { run?: string }) => s.run === "npm ci")).toBe(true);
    expect(steps.some((s: { id?: string }) => s.id === "python")).toBe(true);
  });

  it("accepts a venv whose launcher links to the base interpreter", async () => {
    const linked = mkdtempSync(join(tmpdir(), "sniff-init-venv-"));
    const base = mkdtempSync(join(tmpdir(), "sniff-init-base-"));
    try {
      writeFileSync(join(base, "python"), "");
      try {
        symlinkSync(base, join(linked, "bin"), "junction");
      } catch {
        return;
      }
      const run = fake({ python: python([3, 12], linked) });
      expect(
        await init({ yes: true, python: join(linked, "bin", "python"), base: "HEAD" }, run.io),
      ).toBe(0);
      expect(run.output()).not.toContain("does not run from its own environment");
      expect(run.installs[0]?.args).toEqual(["-m", "pip", "install", "mutmut==3.8.1"]);
    } finally {
      rmSync(join(linked, "bin"), { force: true, recursive: false });
      rmSync(linked, { recursive: true, force: true });
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("installs only into the project .venv the census uses", async () => {
    const venv = join(repo.dir, ".venv");
    mkdirSync(venv);
    const other = fake({ python: python([3, 12]) });
    expect(await init({ yes: true, python: join(env, "bin", "python") }, other.io)).toBe(2);
    expect(other.output()).toContain("census always uses it");
    expect(other.installs).toEqual([]);

    const elsewhere = fake({ python: python([3, 12], env) });
    expect(await init({ yes: true, base: "HEAD" }, elsewhere.io)).toBe(2);
    expect(elsewhere.output()).toContain(`runs the environment at ${env}`);
    expect(elsewhere.installs).toEqual([]);
  });

  it("asks before running the project's interpreter", async () => {
    const venv = join(repo.dir, ".venv");
    mkdirSync(venv);
    const calls: string[][] = [];
    const spy = (isTTY: boolean, confirm: () => Promise<boolean>) =>
      fake({
        isTTY,
        confirm,
        python: (args) => {
          calls.push(args);
          return python([3, 12], venv)(args);
        },
      });
    const refused = spy(false, async () => true);
    expect(await init({ base: "HEAD" }, refused.io)).toBe(2);
    expect(calls).toEqual([]);
    expect(refused.output()).toContain("-I -c <read-only environment check>");
    expect(refused.output()).toContain("sniff init --yes");

    const declined = spy(true, async () => false);
    expect(await init({ base: "HEAD" }, declined.io)).toBe(2);
    expect(calls).toEqual([]);

    const prompts: string[] = [];
    const allowed = fake({
      isTTY: true,
      confirm: async (question) => {
        prompts.push(question);
        return true;
      },
      python: python([3, 12], venv),
    });
    expect(await init({ base: "HEAD" }, allowed.io)).toBe(0);
    expect(prompts).toEqual(["Run them?", "Proceed?"]);
    expect(allowed.installs[0]?.args).toEqual(["-m", "pip", "install", "mutmut==3.8.1"]);
  });
});

it("stops with instructions from the built CLI when no terminal is attached", () => {
  vitestProject();
  const result = spawnSync(process.execPath, [bin, "init"], {
    cwd: repo.dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  expect(result.status).toBe(2);
  expect(result.stdout).toContain("sniff init --yes");
  expect(existsSync(join(repo.dir, ".github"))).toBe(false);
  expect(execFileSync("git", ["-C", repo.dir, "status", "--porcelain"], { encoding: "utf8" })).toBe(
    "",
  );
  expect(dirname(bin)).toBeTruthy();
});

describe("sniff init for Rust", () => {
  const cargo = (available: boolean) => {
    const calls: string[][] = [];
    const io = fake({
      exec(command, args) {
        calls.push([command, ...args]);
        return available
          ? { status: 0, stdout: `cargo-${args[0]} 1.0.0\n`, stderr: "" }
          : { status: 101, stdout: "", stderr: "no such command" };
      },
    });
    return { ...io, calls };
  };
  const crate = (lock = true) => {
    repo.write("Cargo.toml", '[package]\nname = "demo"\nversion = "0.1.0"\nedition = "2021"\n');
    if (lock) repo.write("Cargo.lock", "version = 4\n");
    repo.write("src/lib.rs", "pub fn one() -> i32 {\n    1\n}\n");
    repo.commit("base");
  };

  it("writes the pinned toolchain and install steps and runs the first check with the tools present", async () => {
    crate();
    const run = cargo(true);
    expect(await init({ base: "HEAD", yes: true, runsOn: "self-hosted-linux" }, run.io)).toBe(0);
    expect(run.calls).toEqual([
      ["cargo", "nextest", "--version"],
      ["cargo", "mutants", "--version"],
    ]);
    const workflow = read(CHECK);
    expect(workflow).toContain(
      "      - uses: dtolnay/rust-toolchain@d915a31d3cb64096b97269d1c7dd6373c82e7d31 # master 2026-12-10\n        with:\n          toolchain: stable\n",
    );
    expect(workflow).toContain(
      "      - uses: taiki-e/install-action@062d82859d20a0f57c83c675991076a8024f2d02 # v2.91.1\n        with:\n          tool: cargo-nextest@0.9.152,cargo-mutants@27.1.0\n",
    );
    expect(workflow).toContain("runs-on: self-hosted-linux");
    expect(workflow.indexOf("taiki-e/install-action")).toBeLessThan(workflow.indexOf("id: sniff"));
    expect(parse(workflow).jobs.analysis.steps).toHaveLength(6);
    expect(run.installs).toEqual([]);
    expect(run.checks).toHaveLength(1);
  });

  it("warns with install lines and skips the local check when the Rust tools are missing", async () => {
    crate();
    const run = cargo(false);
    expect(await init({ base: "HEAD", yes: true }, run.io)).toBe(0);
    expect(run.output()).toContain("cargo install --locked cargo-nextest@0.9.152");
    expect(run.output()).toContain("cargo install --locked cargo-mutants@27.1.0");
    expect(run.checks).toEqual([]);
    expect(read(CHECK)).toContain("tool: cargo-nextest@0.9.152,cargo-mutants@27.1.0");
  });

  it("blocks a crate without Cargo.lock and leaves non-Rust workflows unchanged", async () => {
    crate(false);
    const run = cargo(true);
    expect(await init({ base: "HEAD", yes: true }, run.io)).toBe(2);
    expect(run.output()).toContain("No Cargo.lock was found");
    expect(existsSync(join(repo.dir, CHECK))).toBe(false);
    const plain = checkWorkflow({ runsOn: "ubuntu-latest", workspace: "." });
    expect(checkWorkflow({ runsOn: "ubuntu-latest", workspace: ".", rust: false })).toBe(plain);
    expect(plain).not.toContain("rust-toolchain");
  });

  it("accepts --runner nextest and asks before probing without a terminal", async () => {
    crate();
    const run = cargo(true);
    expect(await init({ base: "HEAD", runner: "nextest" }, run.io)).toBe(2);
    expect(run.calls).toEqual([]);
    expect(run.output()).toContain("cargo nextest --version");
  });
});
