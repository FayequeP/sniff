import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { hasPytestConfig, PYTEST_CONFIGS } from "./weakening/py.js";

export const SNIFF_ACTION_SHA = "a6331f35ba5c09b04d7f05f6770bd2f99d4dfd1e";
export const STRYKER_VERSION = "10.1.1";
export const MUTMUT_VERSION = "3.8.1";
const SNIFF_NODE = "^22.18.0 || >=24.11.0";
const ACTION_NODE_RELEASES = Array.from({ length: 50 }, (_, i) => [
  `24.${i + 11}.0`,
  `24.${i + 11}.99`,
]).flat();
const CHECK_WORKFLOW = ".github/workflows/sniff.yml";
const COMMENT_WORKFLOW = ".github/workflows/sniff-comment.yml";
const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const SETUP_NODE = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0";
const SETUP_PYTHON = "actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0";
const SETUP_PNPM = "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1";
const SETUP_BUN = "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0";
const UPLOAD = "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2";
const LOCKFILES = {
  npm: ["package-lock.json", "npm-shrinkwrap.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
  bun: ["bun.lock", "bun.lockb"],
} as const;
const SUPPORTED_MAJORS: Record<JsRunner, number[]> = { vitest: [5], jest: [29, 30], mocha: [11] };
const STRYKER_CONFIGS = [
  "stryker.conf",
  ".stryker.conf",
  "stryker.config",
  ".stryker.config",
].flatMap((name) => ["json", "js", "mjs", "cjs"].map((ext) => `${name}.${ext}`));
const PYTHON_PROBE =
  "import json, os, sys; print(json.dumps({'executable': sys.executable, 'prefix': sys.prefix, 'base': sys.base_prefix, 'version': list(sys.version_info[:2])}))";
const MUTMUT_PROBE = "import importlib.metadata as m; print(m.version('mutmut'))";

type PackageManager = keyof typeof LOCKFILES;
type JsRunner = "vitest" | "jest" | "mocha";
type Runner = JsRunner | "pytest";

export interface InitOptions {
  cwd: string;
  yes?: boolean;
  check?: boolean;
  packageManager?: string;
  workspace?: string;
  base?: string;
  python?: string;
  pythonInstall?: string;
  runsOn?: string;
}

export interface ExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export interface InitIO {
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  nodeVersion: string;
  out(text: string): void;
  choose(question: string, options: string[]): Promise<string>;
  confirm(question: string): Promise<boolean>;
  exec(command: string, args: string[], cwd: string): ExecResult;
  check(args: string[], cwd: string, env: NodeJS.ProcessEnv): number;
}

interface Question {
  flag: string;
  text: string;
  options: string[];
}

interface Install {
  label: string;
  command: string;
  args: string[];
  cwd: string;
  touches: string[];
}

interface FileWrite {
  path: string;
  content: string;
  state: "new" | "identical" | "different";
}

interface Plan {
  blockers: string[];
  questions: Question[];
  probes: string[];
  warnings: string[];
  installs: Install[];
  files: FileWrite[];
  root: string;
  base?: string;
  checkCwd: string;
  checkPath?: string;
  localNodeOk: boolean;
}

class Stop extends Error {}

type Version = [number, number, number];

export function satisfies(version: string, range: string): boolean | undefined {
  const cmp = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const parts = version.replace(/^v/, "").split(".").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) return undefined;
  const current = parts as Version;
  const PART = /^(\^|~|>=|<=|>|<|=)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/;
  const bounds = (token: string): [Version | null, Version | null, boolean] | undefined => {
    if (/^[xX*]$/.test(token)) return [null, null, false];
    const m = PART.exec(token);
    if (!m) return undefined;
    const op = m[1] ?? "=";
    const given = [m[2], m[3], m[4]];
    let known = given.findIndex((n) => n === undefined || /^[xX*]$/.test(n));
    if (known === -1) known = 3;
    if (known === 0) return op === "<" || op === ">" ? undefined : [null, null, false];
    const low = given.map((n, i) => (i < known ? Number(n) : 0)) as Version;
    const bump = (at: number) => low.map((n, i) => (i < at ? n : i === at ? n + 1 : 0)) as Version;
    const next = known === 3 ? null : bump(known - 1);
    switch (op) {
      case "=":
        return next ? [low, next, true] : [low, low, false];
      case ">=":
        return [low, null, false];
      case ">":
        return [next ?? bump(2), null, false];
      case "<":
        return [null, low, true];
      case "<=":
        return next ? [null, next, true] : [null, low, false];
      case "~":
        return [low, bump(known >= 2 ? 1 : 0), true];
      default:
        return [low, bump(low[0] > 0 || known === 1 ? 0 : low[1] > 0 || known === 2 ? 1 : 2), true];
    }
  };
  let parsed = true;
  const result = range.split("||").some((alternative) => {
    const text = alternative.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1");
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
    const tokens = hyphen
      ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`]
      : text === ""
        ? ["*"]
        : text.split(/\s+/);
    return tokens.every((token) => {
      const limits = bounds(token);
      if (!limits) {
        parsed = false;
        return false;
      }
      const [low, high, exclusive] = limits;
      if (low && cmp(current, low) < 0) return false;
      return !high || (exclusive ? cmp(current, high) < 0 : cmp(current, high) <= 0);
    });
  });
  return parsed ? result : undefined;
}

function readJson(path: string): Record<string, unknown> | undefined {
  if (!existsSync(path)) return undefined;
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Stop(`${path} is not a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function inside(root: string, path: string): boolean {
  const local = relative(root, path);
  return local === "" || (local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local));
}

function ancestors(from: string, root: string): string[] {
  const dirs: string[] = [];
  for (let dir = from; inside(root, dir); dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === root) break;
  }
  return dirs;
}

function symlinkOnPath(root: string, target: string): string | undefined {
  for (let at = target; at !== root; at = dirname(at)) {
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return posixPath(root, at);
  }
  return undefined;
}

function posixPath(root: string, path: string): string {
  return relative(root, path).split(sep).join("/") || ".";
}

function detectJsRunner(dir: string, pkg: Record<string, unknown>): JsRunner | string | undefined {
  const configs = (name: string) =>
    ["js", "ts", "mjs", "cjs", "mts", "cts", "json"].some((ext) =>
      existsSync(join(dir, `${name}.config.${ext}`)),
    );
  const scripts = (pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {}) as Record<
    string,
    unknown
  >;
  const script = typeof scripts.test === "string" ? scripts.test : "";
  const deps = {
    ...(pkg.dependencies as object | undefined),
    ...(pkg.devDependencies as object | undefined),
  };
  const vitestConfig = configs("vitest");
  const jestConfig = configs("jest") || Boolean(pkg.jest);
  const vitest = vitestConfig || /\bvitest\b/.test(script) || "vitest" in deps;
  const jest = jestConfig || /\bjest\b/.test(script) || "jest" in deps;
  const mocha =
    pkg.mocha !== undefined ||
    ["js", "cjs", "mjs", "json", "jsonc", "yaml", "yml"].some((ext) =>
      existsSync(join(dir, `.mocharc.${ext}`)),
    ) ||
    /\bmocha\b/.test(script) ||
    "mocha" in deps;
  if (mocha && (vitest || jest)) {
    return "The project declares Mocha and Vitest or Jest. Sniff cannot be told which runner to use, so keep one runner per package.";
  }
  if (mocha) return "mocha";
  if (vitest && !jest) return "vitest";
  if (jest && !vitest) return "jest";
  if (vitest && jest) {
    if (vitestConfig !== jestConfig) return vitestConfig ? "vitest" : "jest";
    const sv = /\bvitest\b/.test(script);
    const sj = /\bjest\b/.test(script);
    if (sv !== sj) return sv ? "vitest" : "jest";
    return "The project declares both Vitest and Jest. Sniff selects the runner from a vitest or jest config file or the test script, so add one of those to make the choice explicit.";
  }
  if (/\bbun\s+test\b/.test(script)) {
    return "Native bun:test is unsupported. Sniff supports Vitest, Jest, Mocha, or pytest; Bun is supported only as a package manager.";
  }
  return undefined;
}

function installedPackage(dir: string, name: string): Record<string, unknown> | undefined {
  try {
    const path = createRequire(join(dir, "package.json")).resolve(`${name}/package.json`);
    return readJson(path);
  } catch {
    return undefined;
  }
}

function venvPython(env: string): string {
  if (process.platform !== "win32") return join(env, "bin", "python");
  return existsSync(join(env, "Scripts", "python.exe"))
    ? join(env, "Scripts", "python.exe")
    : join(env, "python.exe");
}

export function checkWorkflow(input: {
  runsOn: string;
  workspace: string;
  node?: {
    manager: PackageManager;
    installDir: string;
    berry: boolean;
    pnpm?: string;
    bunVersion?: string;
  };
  python?: { version: string; install: string };
}): string {
  const { node, python } = input;
  const workdir = (dir: string) => (dir === "." ? "" : `\n        working-directory: ${dir}`);
  const steps: string[] = [
    `      - uses: ${CHECKOUT}
        with:
          ref: \${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false`,
    `      - uses: ${SETUP_NODE}
        with:
          node-version: "24"
          package-manager-cache: false`,
  ];
  if (node) {
    if (node.manager === "pnpm") {
      steps.push(
        `      - uses: ${SETUP_PNPM}${node.pnpm ? `\n        with:\n          ${node.pnpm}` : ""}`,
      );
    }
    if (node.manager === "bun") {
      steps.push(
        `      - uses: ${SETUP_BUN}\n        with:\n          no-cache: true${node.bunVersion ? `\n          bun-version: "${node.bunVersion}"` : ""}`,
      );
    }
    if (node.manager === "yarn" && node.berry)
      steps.push(`      - run: corepack enable${workdir(node.installDir)}`);
    const install = {
      npm: "npm ci",
      pnpm: "pnpm install --frozen-lockfile",
      yarn: node.berry ? "yarn install --immutable" : "yarn install --frozen-lockfile",
      bun: "(test -f bun.lock || test -f bun.lockb) && bun install --frozen-lockfile",
    }[node.manager];
    steps.push(`      - run: ${install}${workdir(node.installDir)}`);
  }
  if (python) {
    const install = python.install
      .split("\n")
      .map((line) => `          ${line}`)
      .join("\n");
    steps.push(
      `      - id: python
        uses: ${SETUP_PYTHON}
        with:
          python-version: "${python.version}"`,
      `      - name: Install Python dependencies into the environment Sniff uses${workdir(input.workspace)}
        env:
          PYTHON_EXECUTABLE: \${{ steps.python.outputs.python-path }}
        run: |
          "$PYTHON_EXECUTABLE" -m venv "$RUNNER_TEMP/sniff-venv"
          . "$RUNNER_TEMP/sniff-venv/bin/activate"
${install}
          python -m pip install mutmut==${MUTMUT_VERSION}
          echo "$RUNNER_TEMP/sniff-venv/bin" >> "$GITHUB_PATH"`,
      `      - name: Verify the Python environment Sniff uses${workdir(input.workspace)}
        run: |
          dir="$PWD"
          while :; do
            if [ -e "$dir/.venv" ]; then
              echo "::error::$dir/.venv would replace the prepared environment in Sniff's pytest census. Install into the prepared environment instead."
              exit 1
            fi
            [ "$dir" = "$GITHUB_WORKSPACE" ] && break
            dir=$(dirname "$dir")
          done
          test "$(python3 -c 'import sys; print(sys.prefix)')" = "$RUNNER_TEMP/sniff-venv"
          python3 -c "import importlib.metadata as m, sys; sys.exit(m.version('mutmut') != '${MUTMUT_VERSION}')"`,
    );
  }
  steps.push(
    `      - id: sniff
        uses: FayequeP/sniff@${SNIFF_ACTION_SHA}
        with:
          reporting: summary${input.workspace === "." ? "" : `\n          working-directory: ${input.workspace}`}`,
    `      - name: Upload report for the optional publisher
        if: \${{ always() && github.event.pull_request.head.repo.full_name == github.repository && steps.sniff.outputs.comment-path != '' }}
        continue-on-error: true
        uses: ${UPLOAD}
        with:
          name: sniff-report-\${{ github.run_attempt }}-default
          path: \${{ steps.sniff.outputs.comment-path }}
          if-no-files-found: warn
          retention-days: 1`,
  );
  return `# Generated by sniff init. Review before committing; rerunning init never overwrites edits.
name: Sniff analysis

on:
  pull_request:

permissions: {}

jobs:
  guard:
    name: Sniff static guard
    runs-on: ${input.runsOn}
    permissions:
      contents: read
      pull-requests: read
    steps:
      - id: guard
        uses: FayequeP/sniff@${SNIFF_ACTION_SHA}
        with:
          operation: gate-guard

  analysis:
    name: Sniff analysis
    needs: guard
    if: \${{ !cancelled() }}
    runs-on: ${input.runsOn}
    permissions:
      contents: read
    steps:
${steps.join("\n")}
`;
}

export function commentWorkflow(runsOn: string): string {
  const sniff = `FayequeP/sniff@${SNIFF_ACTION_SHA}`;
  return `# Generated by sniff init. Publishes the analysis report as one sticky PR comment.
name: Sniff comment

on:
  workflow_run:
    workflows: [Sniff analysis]
    types: [completed]

permissions: {}

jobs:
  guard:
    runs-on: ${runsOn}
    permissions:
      actions: read
      contents: read
      pull-requests: read
    outputs:
      allowed: \${{ steps.binding.outputs.allowed }}
      pr: \${{ steps.binding.outputs.pr }}
      head: \${{ steps.binding.outputs.head }}
      base: \${{ steps.binding.outputs.base-sha }}
      run: \${{ steps.binding.outputs.run-id }}
      attempt: \${{ steps.binding.outputs.run-attempt }}
      evidence: \${{ steps.gate.outputs.gate-evidence }}
    steps:
      - id: binding
        uses: ${sniff}
        with:
          operation: comment-guard
          producer-workflow: sniff.yml
      - id: gate
        if: \${{ steps.binding.outputs.allowed == 'true' }}
        uses: ${sniff}
        with:
          operation: gate-guard
          guard-pr: \${{ steps.binding.outputs.pr }}
          guard-head: \${{ steps.binding.outputs.head }}
          guard-base: \${{ steps.binding.outputs.base-sha }}

  publish:
    needs: guard
    if: \${{ needs.guard.result == 'success' && needs.guard.outputs.allowed == 'true' }}
    runs-on: ${runsOn}
    concurrency:
      group: sniff-comment-\${{ github.repository }}-\${{ needs.guard.outputs.pr }}
      cancel-in-progress: false
    permissions:
      actions: read
      pull-requests: write
    steps:
      - uses: ${sniff}
        with:
          operation: comment-publish
          producer-workflow: sniff.yml
          scopes: default
          guard-pr: \${{ needs.guard.outputs.pr }}
          guard-head: \${{ needs.guard.outputs.head }}
          guard-base: \${{ needs.guard.outputs.base }}
          guard-run: \${{ needs.guard.outputs.run }}
          guard-attempt: \${{ needs.guard.outputs.attempt }}
          guard-evidence: \${{ needs.guard.outputs.evidence }}
`;
}

function gitOutput(cwd: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

function planInit(options: InitOptions, io: InitIO, allowProbe: boolean): Plan {
  const blockers: string[] = [];
  const questions: Question[] = [];
  const probes: string[] = [];
  const probe = (command: string, args: string[], cwd: string) => {
    if (allowProbe) return io.exec(command, args, cwd);
    probes.push(
      `${command} ${args[0] === "-I" ? "-I -c <read-only environment check>" : args.join(" ")}`,
    );
    return undefined;
  };
  const warnings: string[] = [];
  const installs: Install[] = [];
  const top = gitOutput(options.cwd, ["rev-parse", "--show-toplevel"]);
  if (!top) throw new Stop("Run sniff init inside a Git repository.");
  const root = realpathSync.native(top);
  const requested = resolve(
    options.workspace === undefined ? options.cwd : resolve(root, options.workspace),
  );
  if (
    !existsSync(requested) ||
    !inside(root, realpathSync.native(requested)) ||
    lstatSync(requested).isSymbolicLink()
  ) {
    throw new Stop(
      `The workspace ${options.workspace ?? options.cwd} must be a real directory inside ${root}.`,
    );
  }
  const workspace = realpathSync.native(requested);
  const workspaceRel = posixPath(root, workspace);
  if (!/^[A-Za-z0-9._/@-]+$/.test(workspaceRel)) {
    throw new Stop(
      `The workspace path ${workspaceRel} contains characters the generated workflow cannot use safely.`,
    );
  }
  const runsOn = options.runsOn ?? "ubuntu-latest";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runsOn))
    throw new Stop(`--runs-on must be a single runner label, got "${runsOn}".`);
  if (runsOn.toLowerCase().startsWith("windows")) {
    throw new Stop(
      `The Sniff Action needs a Linux or macOS runner, so a workflow on ${runsOn} would fail on every pull request.`,
    );
  }

  const pkg = readJson(join(workspace, "package.json"));
  const js = pkg ? detectJsRunner(workspace, pkg) : undefined;
  const pyConfigs = Object.fromEntries(
    PYTEST_CONFIGS.flatMap((name) => {
      const path = join(workspace, name);
      return existsSync(path) ? [[name, readFileSync(path, "utf8")]] : [];
    }),
  );
  const runners: Runner[] = [];
  if (js?.includes(" ")) blockers.push(js);
  else if (js) runners.push(js as JsRunner);
  if (hasPytestConfig(pyConfigs)) runners.push("pytest");
  if (runners.length === 0 && blockers.length === 0) {
    const workspaces =
      pkg?.workspaces !== undefined || existsSync(join(workspace, "pnpm-workspace.yaml"));
    blockers.push(
      workspaces
        ? "This is a workspace root without its own test runner. Run sniff init from the package to check, or pass --workspace <dir>."
        : `No supported test runner was found in ${workspaceRel}. Sniff supports Vitest, Jest, Mocha, and pytest.`,
    );
  }
  const jsRunner = runners.find((name): name is JsRunner => name !== "pytest");

  let checkPath: string | undefined;
  let localNodeOk = true;
  let node: Parameters<typeof checkWorkflow>[0]["node"];
  let python: Parameters<typeof checkWorkflow>[0]["python"];

  if (jsRunner && pkg) {
    const runner = jsRunner;
    const dirs = ancestors(workspace, root);
    const installDir = dirs.find((dir) =>
      Object.values(LOCKFILES)
        .flat()
        .some((name) => existsSync(join(dir, name))),
    );
    const locked = installDir
      ? (Object.keys(LOCKFILES) as PackageManager[]).filter((pm) =>
          LOCKFILES[pm].some((name) => existsSync(join(installDir, name))),
        )
      : [];
    const declaredDir = dirs.find(
      (dir) => typeof readJson(join(dir, "package.json"))?.packageManager === "string",
    );
    const declaredField = declaredDir
      ? (readJson(join(declaredDir, "package.json"))?.packageManager as string)
      : undefined;
    const declared = declaredField?.split("@")[0];
    let manager: PackageManager | undefined;
    const candidates = [
      ...new Set([
        ...locked,
        ...(declared && declared in LOCKFILES ? [declared as PackageManager] : []),
      ]),
    ];
    if (options.packageManager !== undefined) {
      if (!locked.includes(options.packageManager as PackageManager)) {
        blockers.push(
          `--package-manager ${options.packageManager} has no lockfile here. Commit its lockfile first.`,
        );
      } else manager = options.packageManager as PackageManager;
    } else if (locked.length === 0) {
      blockers.push(
        `No lockfile was found from ${workspaceRel} up to the repository root. Commit the project's lockfile so CI can install exactly what you tested.`,
      );
    } else if (candidates.length > 1) {
      questions.push({
        flag: "--package-manager",
        text: `Which package manager installs this project? Found ${declared ? `packageManager ${declaredField} and ` : ""}lockfiles for ${locked.join(", ")}.`,
        options: locked,
      });
    } else manager = locked[0];

    if (manager && installDir) {
      const yarnrc = existsSync(join(installDir, ".yarnrc.yml"))
        ? readFileSync(join(installDir, ".yarnrc.yml"), "utf8")
        : undefined;
      const berry =
        manager === "yarn" &&
        (yarnrc !== undefined || /^yarn@(?:[2-9]|\d{2,})/.test(declaredField ?? ""));
      if (
        manager === "yarn" &&
        (existsSync(join(installDir, ".pnp.cjs")) ||
          (berry && !/^\s*nodeLinker:\s*["']?node-modules["']?\s*$/m.test(yarnrc ?? "")))
      ) {
        blockers.push(
          "Yarn Plug'n'Play is unsupported: Sniff's test census needs a physical node_modules install. Sniff will not change your linker; set nodeLinker: node-modules yourself if you want to use Sniff.",
        );
      }
      const version = (cmd: string) => {
        const result = probe(cmd, ["--version"], installDir);
        if (!result) return null;
        return result.status === 0 ? result.stdout.trim() : undefined;
      };
      let pnpm: string | undefined;
      if (manager === "pnpm" && declaredDir && declaredField?.startsWith("pnpm@")) {
        if (declaredDir !== root)
          pnpm = `package_json_file: ${posixPath(root, declaredDir)}/package.json`;
      } else if (manager === "pnpm") {
        const local = version("pnpm");
        if (local) pnpm = `version: "${local}"`;
        else if (local === undefined) {
          blockers.push(
            "pnpm is not on PATH and package.json declares no packageManager, so CI cannot pin pnpm. Add a packageManager field or install pnpm locally.",
          );
        }
      }
      node = {
        manager,
        installDir: posixPath(root, installDir),
        berry,
        pnpm,
        bunVersion: manager === "bun" ? (version("bun") ?? undefined) : undefined,
      };

      const runnerPkg = installedPackage(workspace, runner);
      if (!runnerPkg) {
        blockers.push(
          `${runner} is not installed in ${workspaceRel}. Install the project's dependencies with ${manager} first.`,
        );
      } else {
        const major = Number(String(runnerPkg.version).split(".")[0]);
        if (!SUPPORTED_MAJORS[runner].includes(major)) {
          warnings.push(
            `${runner} ${String(runnerPkg.version)} is outside the census Sniff verifies (${runner} ${SUPPORTED_MAJORS[runner].join(" or ")}); results may be unverified.`,
          );
        }
        const ranges = [
          ["Sniff", SNIFF_NODE],
          [`${workspaceRel} engines.node`, (pkg.engines as { node?: unknown } | undefined)?.node],
          [
            `${runner} ${String(runnerPkg.version)}`,
            (runnerPkg.engines as { node?: unknown } | undefined)?.node,
          ],
        ].filter((entry): entry is [string, string] => typeof entry[1] === "string");
        for (const [who, range] of ranges) {
          const action = ACTION_NODE_RELEASES.map((version) => satisfies(version, range));
          const local = satisfies(io.nodeVersion, range);
          if (action.includes(undefined) || local === undefined) {
            warnings.push(
              `Cannot evaluate the Node range "${range}" from ${who}; check it yourself.`,
            );
            continue;
          }
          if (!action.includes(true)) {
            blockers.push(
              `${who} requires Node ${range}, but the Sniff Action runs tests on its bundled Node 24. Sniff cannot run this project in CI.`,
            );
          } else if (action.includes(false)) {
            warnings.push(
              `${who} accepts only some Node 24 releases (${range}). The Action runs tests on the runner's bundled Node 24, whose exact version init cannot see; check that your runner's Node satisfies it.`,
            );
          }
          if (!local) {
            localNodeOk = false;
            warnings.push(
              `${who} requires Node ${range}; this Node is ${io.nodeVersion}, so init will not run a local check.`,
            );
          }
        }
      }

      const core = installedPackage(workspace, "@stryker-mutator/core");
      const plugin = `@stryker-mutator/${runner}-runner`;
      const runnerPlugin = installedPackage(workspace, plugin);
      const packages: string[] = [];
      const declaredDeps = {
        ...(pkg.dependencies as object | undefined),
        ...(pkg.devDependencies as object | undefined),
      };
      const strykerConfig = STRYKER_CONFIGS.find((name) => existsSync(join(workspace, name)));
      const configured = strykerConfig?.endsWith(".json")
        ? readJson(join(workspace, strykerConfig))?.testRunner
        : undefined;
      const engineRunner = strykerConfig
        ? typeof configured === "string"
          ? configured.toLowerCase()
          : undefined
        : (["vitest", "jest", "mocha"] as const).find((name) => name in declaredDeps);
      if (strykerConfig && engineRunner === undefined && (!core || !runnerPlugin)) {
        blockers.push(
          `init cannot tell which test runner ${strykerConfig} gives StrykerJS. Install @stryker-mutator/core@${STRYKER_VERSION} and the runner plugin that config uses yourself, then rerun.`,
        );
      } else if (engineRunner !== undefined && engineRunner !== runner) {
        blockers.push(
          `Sniff's test census uses ${runner}, but StrykerJS would run ${engineRunner} ${strykerConfig ? `(from ${strykerConfig})` : "(the first of vitest, jest, mocha in package.json)"}. Sniff cannot make both use one runner here; add a Stryker config with testRunner "${runner}" or keep one runner per package.`,
        );
      } else if (
        (!core && "@stryker-mutator/core" in declaredDeps) ||
        (!runnerPlugin && plugin in declaredDeps)
      ) {
        blockers.push(
          `package.json already declares StrykerJS, but it is not installed. Install the project's dependencies with ${manager} first; Sniff will not replace the declared version.`,
        );
      } else if (!core) {
        packages.push(`@stryker-mutator/core@${STRYKER_VERSION}`);
        if (runnerPlugin)
          blockers.push(
            `${plugin} is installed without @stryker-mutator/core. Install the matching core version yourself.`,
          );
        else packages.push(`${plugin}@${STRYKER_VERSION}`);
      } else if (!runnerPlugin) {
        if (core.version === STRYKER_VERSION) packages.push(`${plugin}@${STRYKER_VERSION}`);
        else {
          blockers.push(
            `@stryker-mutator/core ${String(core.version)} is installed. Sniff will not upgrade it; install ${plugin} at the same version, or move both to ${STRYKER_VERSION}.`,
          );
        }
      } else if (core.version !== runnerPlugin.version) {
        blockers.push(
          `@stryker-mutator/core ${String(core.version)} and ${plugin} ${String(runnerPlugin.version)} do not match. Align them yourself; Sniff will not change them.`,
        );
      } else if (core.version !== STRYKER_VERSION) {
        warnings.push(
          `Keeping the existing StrykerJS ${String(core.version)}; Sniff is verified with ${STRYKER_VERSION}.`,
        );
      }
      if (packages.length > 0) {
        const workspacePkgs =
          installDir === workspace &&
          (pkg.workspaces !== undefined || existsSync(join(installDir, "pnpm-workspace.yaml")));
        const args = {
          npm: [
            "install",
            "--save-dev",
            "--save-exact",
            ...(installDir === workspace ? [] : ["--workspace", posixPath(installDir, workspace)]),
          ],
          pnpm: [
            "add",
            "--save-dev",
            "--save-exact",
            ...(workspacePkgs ? ["--workspace-root"] : []),
          ],
          yarn: ["add", "--dev", "--exact", ...(workspacePkgs && !berry ? ["-W"] : [])],
          bun: ["add", "--dev", "--exact"],
        }[manager];
        installs.push({
          label: `Install ${packages.join(" and ")} as exact dev dependencies with ${manager}`,
          command: manager,
          args: [...args, ...packages],
          cwd: manager === "npm" ? installDir : workspace,
          touches: [
            posixPath(root, join(workspace, "package.json")),
            ...LOCKFILES[manager].map((name) => posixPath(root, join(installDir, name))),
            "node_modules",
          ],
        });
      }
    }
  }

  if (runners.includes("pytest")) {
    const projectVenv = ancestors(workspace, root)
      .map((dir) => join(dir, ".venv"))
      .find((path) => existsSync(path));
    const active = io.env.VIRTUAL_ENV || io.env.CONDA_PREFIX;
    let interpreter: string | undefined;
    if (projectVenv) {
      interpreter = venvPython(projectVenv);
      const other = options.python ?? (active ? venvPython(active) : undefined);
      if (
        other &&
        resolve(other) !== resolve(interpreter) &&
        (!existsSync(other) ||
          !existsSync(interpreter) ||
          realpathSync.native(other) !== realpathSync.native(interpreter))
      ) {
        blockers.push(
          `${posixPath(root, projectVenv)} exists, and Sniff's pytest census always uses it, but ${other} was selected. Use that .venv (activate it) or remove it.`,
        );
      }
    } else if (options.python) interpreter = options.python;
    else if (active) interpreter = venvPython(active);
    else {
      blockers.push(
        "No Python environment is active. Activate the project's virtualenv or conda environment, or pass --python <path to its python>. Sniff never creates one.",
      );
    }
    if (interpreter && blockers.length === 0) {
      const result = probe(interpreter, ["-I", "-c", PYTHON_PROBE], workspace);
      let info:
        | { executable: string; prefix: string; base: string; version: [number, number] }
        | undefined;
      try {
        info = result?.status === 0 ? JSON.parse(result.stdout) : undefined;
      } catch {}
      if (!result) {
      } else if (!info) blockers.push(`Cannot run ${interpreter}.`);
      else {
        const conda = existsSync(join(info.prefix, "conda-meta"));
        if (info.version[0] < 3 || (info.version[0] === 3 && info.version[1] < 10)) {
          blockers.push(
            `${interpreter} is Python ${info.version.join(".")}; Sniff needs Python 3.10 or newer.`,
          );
        } else if (
          !(info.prefix !== info.base || (conda && !existsSync(join(info.prefix, "condabin"))))
        ) {
          blockers.push(
            `${interpreter} is not a virtualenv or a named conda environment. Sniff never installs into a base or system Python.`,
          );
        } else if (!inside(resolve(info.prefix), resolve(info.executable))) {
          blockers.push(`${interpreter} does not run from its own environment (${info.prefix}).`);
        } else {
          checkPath = dirname(info.executable);
          const managed = ancestors(workspace, root).find(
            (dir) => existsSync(join(dir, "uv.lock")) || existsSync(join(dir, "poetry.lock")),
          );
          const mutmut = io.exec(interpreter, ["-I", "-c", MUTMUT_PROBE], workspace);
          const installed = mutmut.status === 0 ? mutmut.stdout.trim() : undefined;
          if (installed && !installed.startsWith("3.8.")) {
            blockers.push(
              `mutmut ${installed} is installed. Sniff needs mutmut 3.8.x and will not change it; install mutmut==${MUTMUT_VERSION} yourself.`,
            );
          } else if (!installed && managed) {
            const tool = existsSync(join(managed, "uv.lock"))
              ? `uv add --dev mutmut==${MUTMUT_VERSION}`
              : `poetry add --group dev mutmut==${MUTMUT_VERSION}`;
            blockers.push(
              `This project's Python dependencies are managed by a lockfile, so a plain pip install would be removed by the next sync. Run: ${tool}, then rerun sniff init.`,
            );
          } else if (!installed) {
            installs.push({
              label: `Install mutmut==${MUTMUT_VERSION} into ${info.prefix}`,
              command: interpreter,
              args: ["-m", "pip", "install", `mutmut==${MUTMUT_VERSION}`],
              cwd: workspace,
              touches: [`the Python environment at ${info.prefix}`],
            });
          }
          let install = options.pythonInstall?.trim();
          if (install !== undefined && (install === "" || /[\r\n]/.test(install))) {
            blockers.push("--python-install must be one non-empty line.");
            install = undefined;
          }
          if (install === undefined && !managed) {
            const found = [
              "requirements-dev.txt",
              "requirements-test.txt",
              "requirements.txt",
            ].filter((name) => existsSync(join(workspace, name)));
            if (found.length === 1) install = `python -m pip install -r ${found[0]}`;
          }
          if (install === undefined) {
            if (blockers.length === 0) {
              blockers.push(
                `Cannot tell how CI should install this project's Python test dependencies. Pass --python-install "<command>" (it runs inside the prepared virtualenv in ${workspaceRel}).`,
              );
            }
          } else python = { version: info.version.join("."), install };
        }
      }
    }
  }

  const files = [
    {
      path: CHECK_WORKFLOW,
      content: checkWorkflow({ runsOn, workspace: workspaceRel, node, python }),
    },
    { path: COMMENT_WORKFLOW, content: commentWorkflow(runsOn) },
  ];
  const planned: FileWrite[] = [];
  for (const file of files) {
    const target = join(root, file.path);
    const link = symlinkOnPath(root, target);
    if (link) blockers.push(`${link} is a symbolic link; Sniff will not write through it.`);
    const current = existsSync(target) ? readFileSync(target, "utf8") : undefined;
    planned.push({
      ...file,
      state: current === undefined ? "new" : current === file.content ? "identical" : "different",
    });
  }

  const kept = planned.find((file) => file.path === CHECK_WORKFLOW && file.state === "different");
  if (kept && !/^name: Sniff analysis\s*$/m.test(readFileSync(join(root, kept.path), "utf8"))) {
    warnings.push(
      `The kept ${CHECK_WORKFLOW} is not named "Sniff analysis", so ${COMMENT_WORKFLOW} will not see its runs. Wire the publisher's workflow_run list and producer-workflow to it yourself.`,
    );
  }
  const commit = (ref: string) =>
    gitOutput(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (options.base !== undefined && !commit(options.base)) {
    blockers.push(
      `--base ${options.base} is not a commit in this repository. Fetch it or pass another ref.`,
    );
  }
  const base = options.base ?? (commit("origin/HEAD") ? "origin/HEAD" : undefined);
  return {
    blockers: [...new Set(blockers)],
    questions,
    probes: [...new Set(probes)],
    root,
    warnings,
    installs,
    files: planned,
    base,
    checkCwd: workspace,
    checkPath,
    localNodeOk,
  };
}

function flagsFor(options: InitOptions): string {
  const flags: [string, string | undefined][] = [
    ["--workspace", options.workspace],
    ["--package-manager", options.packageManager],
    ["--python", options.python],
    ["--python-install", options.pythonInstall],
    ["--base", options.base],
    ["--runs-on", options.runsOn],
  ];
  return flags
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([flag, value]) => `${flag} ${JSON.stringify(value)}`)
    .join(" ");
}

export async function runInit(options: InitOptions, io: InitIO): Promise<number> {
  try {
    let allowProbe = Boolean(options.yes);
    let plan = planInit(options, io, allowProbe);
    for (;;) {
      if (plan.blockers.length === 0 && plan.questions.length > 0) {
        if (options.yes || !io.isTTY) {
          io.out("Sniff init needs an explicit choice before it changes anything:\n");
          for (const question of plan.questions) {
            io.out(
              `  ${question.text}\n    Rerun with ${question.flag} <${question.options.join("|")}>\n`,
            );
          }
          return 2;
        }
        const question = plan.questions[0] as Question;
        options = { ...options, packageManager: await io.choose(question.text, question.options) };
        plan = planInit(options, io, allowProbe);
        continue;
      }
      if (plan.blockers.length > 0) {
        io.out("Sniff init stopped before changing anything:\n");
        for (const blocker of plan.blockers) io.out(`  - ${blocker}\n`);
        return 2;
      }
      if (plan.probes.length === 0) break;
      io.out("To inspect this project's environment, sniff init needs to run:\n");
      for (const command of plan.probes) io.out(`  - ${command}\n`);
      if (!io.isTTY) {
        io.out(
          `No terminal is available to confirm. Review the list above, then rerun: sniff init --yes ${flagsFor(options)}\n`,
        );
        return 2;
      }
      if (!(await io.confirm("Run them?"))) {
        io.out("No changes made.\n");
        return 2;
      }
      allowProbe = true;
      plan = planInit(options, io, allowProbe);
    }
    for (const warning of plan.warnings) io.out(`Warning: ${warning}\n`);
    const writes = plan.files.filter((file) => file.state === "new");
    for (const file of plan.files.filter((entry) => entry.state === "different")) {
      io.out(
        `Keeping ${file.path}: it differs from what sniff init generates and will not be overwritten.\n`,
      );
    }
    if (plan.installs.length === 0 && writes.length === 0) {
      io.out("Sniff is already set up here; nothing to change.\n");
      return options.check ? firstCheck(plan, io) : 0;
    }
    io.out("Sniff init will:\n");
    for (const install of plan.installs)
      io.out(`  - ${install.label}: ${install.command} ${install.args.join(" ")}\n`);
    for (const file of writes)
      io.out(`  - Write ${file.path} (Action pinned to ${SNIFF_ACTION_SHA})\n`);
    io.out("It never edits tests, source, branch protection, or other manifests.\n");
    if (!options.yes) {
      if (!io.isTTY) {
        io.out(
          `No terminal is available to confirm. Review the list above, then rerun: sniff init --yes ${flagsFor(options)}\n`,
        );
        return 2;
      }
      if (!(await io.confirm("Proceed?"))) {
        io.out("No changes made.\n");
        return 2;
      }
    }
    const done: string[] = [];
    const inspect: string[] = [];
    const fail = (message: string) => {
      io.out(message);
      if (done.length > 0) io.out(`Already completed: ${done.join("; ")}.\n`);
      if (inspect.length > 0) {
        io.out(
          `Check these with git status and git diff, and revert them if needed: ${[...new Set(inspect)].join(", ")}.\n`,
        );
      } else io.out("Nothing was changed.\n");
      return 2;
    };
    for (const install of plan.installs) {
      inspect.push(...install.touches);
      const result = io.exec(install.command, install.args, install.cwd);
      if (result.error || result.status !== 0) {
        return fail(`Failed: ${install.label}.\n${result.stderr.trim().slice(-2_000)}\n`);
      }
      done.push(install.label);
    }
    for (const file of writes) {
      const target = join(plan.root, file.path);
      const link = symlinkOnPath(plan.root, target);
      if (link)
        return fail(
          `Not writing ${file.path}: ${link} became a symbolic link after the preview.\n`,
        );
      mkdirSync(dirname(target), { recursive: true });
      const temp = `${target}.sniff-${process.pid}.tmp`;
      writeFileSync(temp, file.content, { flag: "wx" });
      try {
        linkSync(temp, target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        return fail(
          `Not writing ${file.path}: it was created after the preview, so Sniff kept it.\n`,
        );
      } finally {
        unlinkSync(temp);
      }
      done.push(`wrote ${file.path}`);
      inspect.push(file.path);
    }
    io.out(`Setup complete. Commit the changes, then open a pull request to run Sniff in CI.\n`);
    return firstCheck(plan, io);
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    io.out(`Sniff init stopped before changing anything: ${error.message}\n`);
    return 2;
  }
}

function firstCheck(plan: Plan, io: InitIO): number {
  if (!plan.base) {
    io.out(
      "No base ref was found (origin/HEAD is unset), so no check ran. Run: sniff check --base <branch> once you have a change to compare.\n",
    );
    return 0;
  }
  if (!plan.localNodeOk) return 0;
  io.out(
    `Running a first check against ${plan.base}. A clean tree or config-only change is reported as skipped, not as a mutation result.\n`,
  );
  const env = { ...io.env };
  if (plan.checkPath) {
    const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    env[key] = `${plan.checkPath}${delimiter}${env[key] ?? ""}`;
  }
  const status = io.check(["check", "--base", plan.base, "--format", "text"], plan.checkCwd, env);
  io.out(
    status === 0
      ? "First check passed or was skipped.\n"
      : status === 1
        ? "Setup succeeded, but the first check failed. See the findings above.\n"
        : "Setup succeeded, but the first check could not complete. See the error above.\n",
  );
  return status;
}

export function defaultInitIO(): InitIO {
  const main = fileURLToPath(new URL("./main.js", import.meta.url));
  const ask = async (prompt: string) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return (await rl.question(prompt)).trim();
    } finally {
      rl.close();
    }
  };
  return {
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    env: process.env,
    nodeVersion: process.version,
    out: (text) => process.stdout.write(text),
    async choose(question, options) {
      for (;;) {
        const answer = await ask(
          `${question}\n${options.map((o, i) => `  ${i + 1}) ${o}`).join("\n")}\nChoose 1-${options.length}: `,
        );
        const picked = options[Number(answer) - 1];
        if (picked) return picked;
      }
    },
    async confirm(question) {
      return /^y(es)?$/i.test(await ask(`${question} [y/N] `));
    },
    exec(command, args, cwd) {
      const windowsShim = process.platform === "win32" && !isAbsolute(command);
      if (windowsShim && args.some((arg) => /["%^&|<>]/.test(arg))) {
        return {
          status: null,
          stdout: "",
          stderr: "",
          error: new Error("Unsafe argument for a Windows command shim"),
        };
      }
      const result = spawnSync(
        windowsShim ? `${command} ${args.map((a) => `"${a}"`).join(" ")}` : command,
        windowsShim ? [] : args,
        {
          cwd,
          encoding: "utf8",
          shell: windowsShim,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      return {
        status: result.status,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        error: result.error,
      };
    },
    check(args, cwd, env) {
      return (
        spawnSync(process.execPath, [main, ...args], { cwd, env, stdio: "inherit" }).status ?? 2
      );
    },
  };
}
