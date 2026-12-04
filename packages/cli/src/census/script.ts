import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";

export type ScriptRunner = "vitest" | "jest" | "mocha";

export interface TestScript {
  runner: ScriptRunner;
  config?: string;
  ci?: boolean;
  projects: string[];
  root?: string;
  dir?: string;
}

type Scripts = Record<string, unknown>;
type ReadFile = (file: string) => string | undefined;
type Leaf =
  | { runner: ScriptRunner; args: string[] }
  | { tool: string; readOnly: boolean; tsconfig?: string };

const MAX_DEPTH = 5;
interface ToolSpec {
  subcommands?: string[];
  requires?: string[];
  booleans: string[];
  values: string[];
  positional: boolean;
  tsconfig?: boolean;
}

const TYPECHECK: ToolSpec = {
  requires: ["--noEmit"],
  booleans: ["--noEmit", "--pretty", "--skipLibCheck"],
  values: ["-p", "--project"],
  positional: false,
  tsconfig: true,
};
const READ_ONLY: Record<string, ToolSpec> = {
  eslint: {
    booleans: [
      "--quiet",
      "--report-unused-disable-directives",
      "--no-error-on-unmatched-pattern",
      "--color",
      "--no-color",
    ],
    values: ["--max-warnings", "--ext", "-f", "--format"],
    positional: true,
  },
  tsc: TYPECHECK,
  "vue-tsc": TYPECHECK,
  prettier: {
    requires: ["--check", "-c", "--list-different", "-l"],
    booleans: [
      "--check",
      "-c",
      "--list-different",
      "-l",
      "--ignore-unknown",
      "-u",
      "--no-error-on-unmatched-pattern",
    ],
    values: ["--log-level"],
    positional: true,
  },
  biome: {
    subcommands: ["check", "lint", "ci"],
    booleans: ["--error-on-warnings", "--no-errors-on-unmatched"],
    values: ["--diagnostic-level", "--max-diagnostics", "--reporter"],
    positional: true,
  },
  oxlint: {
    booleans: ["--deny-warnings", "--quiet"],
    values: ["-f", "--format"],
    positional: true,
  },
  oxfmt: {
    requires: ["--check", "--list-different"],
    booleans: ["--check", "--list-different"],
    values: [],
    positional: true,
  },
};
const TOOLS = new Set([
  ...Object.keys(READ_ONLY),
  "tsd",
  "tstyche",
  "dprint",
  "stylelint",
  "publint",
  "attw",
  "knip",
  "flow",
  "rollup",
  "tsup",
  "tsdown",
  "obuild",
  "unbuild",
  "esbuild",
  "tshy",
  "rimraf",
  "shx",
]);
const UNSUPPORTED: Record<string, string | null> = {
  node: "--test",
  tsx: "--test",
  bun: "test",
  deno: "test",
  vp: "test",
  playwright: "test",
  ava: null,
  tap: null,
  tape: null,
  uvu: null,
  jasmine: null,
  karma: null,
  wtr: null,
  "web-test-runner": null,
  cypress: null,
  mochify: null,
};

interface FlagTable {
  pass: Record<string, keyof Omit<TestScript, "runner">>;
  values: Set<string>;
  booleans: Set<string>;
  subcommands: Set<string>;
}

const FLAGS: Record<ScriptRunner, FlagTable> = {
  vitest: {
    pass: {
      config: "config",
      c: "config",
      project: "projects",
      p: "projects",
      root: "root",
      r: "root",
      dir: "dir",
    },
    values: new Set(["reporter", "outputFile", "maxWorkers", "minWorkers"]),
    booleans: new Set([
      "run",
      "coverage",
      "silent",
      "passWithNoTests",
      "color",
      "hideSkippedTests",
      "fileParallelism",
    ]),
    subcommands: new Set(["run"]),
  },
  jest: {
    pass: { config: "config", c: "config", rootDir: "root" },
    values: new Set([
      "maxWorkers",
      "w",
      "reporters",
      "coverageReporters",
      "coverageDirectory",
      "outputFile",
    ]),
    booleans: new Set([
      "coverage",
      "collectCoverage",
      "verbose",
      "silent",
      "runInBand",
      "i",
      "passWithNoTests",
      "colors",
      "logHeapUsage",
      "detectOpenHandles",
      "forceExit",
      "cache",
      "watchman",
      "json",
    ]),
    subcommands: new Set(),
  },
  mocha: {
    pass: {},
    values: new Set(["reporter", "R"]),
    booleans: new Set(["color", "colors", "exit"]),
    subcommands: new Set(),
  },
};

class Refusal extends Error {}

const refuse = (message: string): never => {
  throw new Refusal(message);
};

export function tokenizeScript(script: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let started = false;
  for (let index = 0; index < script.length; index++) {
    const char = script[index] as string;
    if (char === "'" || char === '"') {
      const end = script.indexOf(char, index + 1);
      if (end < 0) refuse("has an unterminated quote");
      const quoted = script.slice(index + 1, end);
      if (char === '"' && /[\\$`]/.test(quoted)) refuse("uses shell expansion inside quotes");
      current += quoted;
      started = true;
      index = end;
    } else if (/\s/.test(char)) {
      if (started) tokens.push(current);
      current = "";
      started = false;
    } else if (char === "&" && script[index + 1] === "&") {
      if (started) tokens.push(current);
      tokens.push("&&");
      current = "";
      started = false;
      index++;
    } else if (/[|;&<>()$`\\]/.test(char)) {
      refuse(`uses shell syntax \`${char}\` that Sniff cannot classify`);
    } else {
      current += char;
      started = true;
    }
  }
  if (started) tokens.push(current);
  return tokens;
}

function steps(tokens: string[]): string[][] {
  const result: string[][] = [[]];
  for (const token of tokens) {
    if (token === "&&") result.push([]);
    else result.at(-1)?.push(token);
  }
  if (result.some((step) => step.length === 0)) refuse("has an empty command");
  return result;
}

function matchScripts(scripts: Scripts, pattern: string, style: "regex" | "glob"): string[] {
  let test: (name: string) => boolean;
  if (style === "regex") {
    const regex = new RegExp(pattern.slice(1, -1));
    test = (name) => regex.test(name);
  } else {
    const source = pattern
      .split(":")
      .map((part) =>
        part === "**" ? ".+" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^:]*"),
      )
      .join(":");
    const regex = new RegExp(`^${source}$`);
    test = (name) => regex.test(name);
  }
  const names = Object.keys(scripts).filter(test).sort();
  if (!names.length) refuse(`refers to \`${pattern}\`, which matches no script`);
  return names;
}

function expand(
  scripts: Scripts,
  names: string[],
  extra: string[],
  depth: number,
  seen: string[],
): Leaf[] {
  if (extra.length && names.length !== 1) refuse("passes arguments to several scripts at once");
  return names.flatMap((name) => {
    const body = scripts[name];
    if (typeof body !== "string") refuse(`refers to script \`${name}\`, which is missing`);
    if (seen.includes(name)) refuse(`refers to script \`${name}\` recursively`);
    for (const hook of [`pre${name}`, `post${name}`]) {
      if (typeof scripts[hook] === "string")
        refuse(`has a \`${hook}\` lifecycle script, which Sniff cannot verify`);
    }
    if (depth >= MAX_DEPTH) refuse("nests scripts too deeply");
    const parsed = steps(tokenizeScript(body as string));
    parsed.at(-1)?.push(...extra);
    return parsed.flatMap((step) => classify(scripts, step, depth + 1, [...seen, name]));
  });
}

function npmArgs(args: string[]): string[] {
  if (args.length && args[0] !== "--")
    refuse(`passes \`${args.join(" ")}\` to npm without \`--\`, so npm may consume it`);
  return args.slice(1);
}

function forwardedArgs(command: string, args: string[]): string[] {
  if (args[0] === "--")
    refuse(`passes \`--\` to ${command}, whose forwarding of it depends on the ${command} version`);
  return args;
}

function classify(scripts: Scripts, step: string[], depth: number, seen: string[]): Leaf[] {
  const [command = "", ...args] = step;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(command))
    refuse(`sets the environment variable ${command.split("=")[0]}`);
  const reference = (name: string | undefined, rest: string[]) => {
    if (!name || name.startsWith("-"))
      refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
    const pattern =
      command === "pnpm" && name?.startsWith("/") && name.endsWith("/") && (name?.length ?? 0) > 2;
    if (pattern && typeof scripts[name as string] === "string")
      refuse(`refers to \`${name}\`, which pnpm could read as a script name or a pattern`);
    const names = pattern ? matchScripts(scripts, name as string, "regex") : [name as string];
    return expand(scripts, names, rest, depth, seen);
  };
  const silent = (rest: string[]) => {
    const index = rest.findIndex((arg) => !["-s", "--silent", "--if-present"].includes(arg));
    return index < 0 ? [] : rest.slice(index);
  };
  if (command === "npm") {
    const [sub, ...rest] = silent(args);
    if (["run", "run-script", "rum", "urn"].includes(sub ?? "")) {
      const [name, ...more] = silent(rest);
      return reference(name, npmArgs(more));
    }
    if (["test", "t", "tst"].includes(sub ?? "")) return reference("test", npmArgs(rest));
    if (["exec", "x"].includes(sub ?? "")) {
      if (rest[0] === "--") return binary(rest.slice(1));
      if (rest.some((arg) => arg.startsWith("-")))
        refuse(`passes options to npm ${sub} without \`--\`, so npm may consume them`);
      return binary(rest);
    }
    return refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
  }
  if (command === "pnpm" || command === "yarn") {
    const [sub, ...rest] = silent(args);
    if (!sub || sub.startsWith("-"))
      refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
    if (sub === "run" || sub === "run-script") {
      const [name, ...more] = silent(rest);
      return reference(name, forwardedArgs(command, more));
    }
    if (sub === "test" || sub === "t") return reference("test", forwardedArgs(command, rest));
    if (sub === "exec") return binary(forwardedArgs(command, rest));
    if (typeof scripts[sub as string] === "string")
      return reference(sub, forwardedArgs(command, rest));
    return binary([sub as string, ...rest]);
  }
  if (command === "nr") return reference(args[0], forwardedArgs(command, args.slice(1)));
  if (command === "run-s" || command === "run-p" || command === "npm-run-all") {
    const names = args.filter(
      (arg) => !["-s", "-p", "--serial", "--sequential", "--parallel"].includes(arg),
    );
    if (names.some((arg) => arg.startsWith("-")))
      refuse(`passes options to ${command} that Sniff cannot classify`);
    const leaves = expand(
      scripts,
      [...new Set(names.flatMap((name) => matchScripts(scripts, name, "glob")))],
      [],
      depth,
      seen,
    );
    const parallel = command === "run-p" || args.includes("-p") || args.includes("--parallel");
    const other = leaves.find((leaf) => "tool" in leaf);
    if (parallel && other && "tool" in other && leaves.some((leaf) => "runner" in leaf))
      refuse(`runs \`${other.tool}\` in parallel with the tests`);
    return leaves;
  }
  if (command === "npx") {
    const index = args.findIndex((arg) => !["-y", "--yes", "--no-install", "--no"].includes(arg));
    return binary(index < 0 ? [] : args.slice(index));
  }
  return binary(step);

  function binary(argv: string[]): Leaf[] {
    const [bin = "", ...rest] = argv;
    const name = bin.split("/").at(-1) ?? bin;
    if (!bin || bin.startsWith("-"))
      refuse(`runs \`${step.join(" ")}\`, which Sniff cannot classify`);
    const runner = name === "vitest" || name === "jest" || name === "mocha";
    const known = runner || name in UNSUPPORTED || TOOLS.has(name) || name === "vite";
    if (known && bin.includes("/") && !/^(?:\.\/)?node_modules\/\.bin\/[^/]+$/.test(bin))
      refuse(`runs \`${bin}\` by path, which Sniff cannot verify is the installed ${name}`);
    if (runner) return [{ runner: name, args: rest }];
    if (name in UNSUPPORTED) {
      const marker = UNSUPPORTED[name];
      if (marker === null || rest.includes(marker as string))
        refuse(
          `runs \`${name}${marker ? ` ${marker}` : ""}\`, which Sniff's census does not support`,
        );
    }
    if (TOOLS.has(name) || (name === "vite" && rest[0] === "build"))
      return [{ tool: argv.join(" "), ...readOnly(READ_ONLY[name], rest) }];
    return refuse(
      `runs \`${argv.join(" ")}\`, which Sniff cannot classify as a test run or a non-test step`,
    );
  }
}

function readOnly(
  spec: ToolSpec | undefined,
  args: string[],
): { readOnly: boolean; tsconfig?: string } {
  if (!spec) return { readOnly: false };
  let index = 0;
  if (spec.subcommands) {
    if (!spec.subcommands.includes(args[0] ?? "")) return { readOnly: false };
    index = 1;
  }
  let project: string | undefined;
  const seen = new Set<string>();
  for (; index < args.length; index++) {
    const arg = args[index] as string;
    if (!arg.startsWith("-")) {
      if (!spec.positional) return { readOnly: false };
      continue;
    }
    const [flag = "", inline] = arg.split(/=(.*)/s);
    seen.add(flag);
    if (spec.booleans.includes(flag) && inline === undefined) continue;
    if (!spec.values.includes(flag)) return { readOnly: false };
    const value = inline ?? args[++index];
    if (value === undefined || value.startsWith("-")) return { readOnly: false };
    if (flag === "-p" || flag === "--project") project = value;
  }
  if (spec.requires && !spec.requires.some((flag) => seen.has(flag))) return { readOnly: false };
  if (!spec.tsconfig) return { readOnly: true };
  return {
    readOnly: true,
    tsconfig: !project
      ? "tsconfig.json"
      : project.endsWith(".json")
        ? project
        : posix.join(project, "tsconfig.json"),
  };
}

function stripJsonc(text: string): string {
  let out = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (quoted) {
      out += char;
      if (char === "\\") out += text[++index] ?? "";
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
      out += char;
    } else if (char === "/" && text[index + 1] === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      out += "\n";
    } else if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      if (end < 0) throw new SyntaxError("Unterminated comment");
      index = end + 1;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

function tsconfigReadOnly(read: ReadFile | undefined, file: string, seen: string[] = []): boolean {
  if (!read || seen.includes(file) || seen.length > MAX_DEPTH) return false;
  const text = read(file);
  if (text === undefined) return false;
  try {
    const config = JSON.parse(stripJsonc(text)) as {
      compilerOptions?: Record<string, unknown> | null;
      extends?: unknown;
    };
    const options = config?.compilerOptions ?? {};
    if (
      ["incremental", "composite", "tsBuildInfoFile"].some(
        (key) => options[key] !== undefined && options[key] !== false,
      )
    )
      return false;
    const parents = config?.extends === undefined ? [] : [config.extends].flat();
    return parents.every((parent) => {
      if (typeof parent !== "string" || !parent.startsWith(".")) return false;
      const target = posix.join(posix.dirname(file), parent);
      const candidate = read(target) === undefined ? `${target}.json` : target;
      return tsconfigReadOnly(read, candidate, [...seen, file]);
    });
  } catch {
    return false;
  }
}

function options(runner: ScriptRunner, args: string[]): TestScript {
  const table = FLAGS[runner];
  const script: TestScript = { runner, projects: [] };
  let positional = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string;
    if (!arg.startsWith("-")) {
      if (positional++ === 0 && index === 0 && table.subcommands.has(arg)) continue;
      refuse(`passes \`${arg}\` to ${runner}, which filters the tests it runs`);
    }
    const match = /^--?([^=]+)(?:=(.*))?$/.exec(arg);
    const raw = match?.[1] ?? "";
    const inline = match?.[2];
    const name = raw.startsWith("no-")
      ? raw.slice(3).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      : raw;
    if (runner === "vitest" && name.startsWith("coverage.")) continue;
    if (runner === "jest" && name === "ci") {
      if (inline !== undefined) refuse(`passes \`${arg}\` to jest, which Sniff cannot preserve`);
      script.ci = !raw.startsWith("no-");
      continue;
    }
    if (table.booleans.has(name)) continue;
    const value = () => {
      if (inline !== undefined) return inline;
      const next = args[index + 1];
      if (next === undefined || next.startsWith("-"))
        refuse(`passes \`${arg}\` to ${runner} without a value`);
      index++;
      return next as string;
    };
    if (table.values.has(name)) {
      value();
      continue;
    }
    const key = table.pass[raw];
    if (!key) refuse(`passes \`${arg}\` to ${runner}, which Sniff cannot preserve`);
    const selected = value();
    if (key === "projects") script.projects.push(selected);
    else if (script[key as "config" | "root" | "dir"] !== undefined)
      refuse(`passes \`--${raw}\` to ${runner} more than once`);
    else script[key as "config" | "root" | "dir"] = selected;
  }
  return script;
}

export function resolveTestScript(
  scripts: Scripts | undefined,
  read?: ReadFile,
): TestScript | { reason: string } | undefined {
  const script = scripts?.test;
  if (script === undefined) return undefined;
  try {
    if (typeof script !== "string") refuse("is not a string");
    const leaves = expand({ ...scripts }, ["test"], [], 0, []);
    const runners = leaves.filter(
      (leaf): leaf is Extract<Leaf, { runner: ScriptRunner }> => "runner" in leaf,
    );
    if (runners.length === 0) refuse("does not run Vitest, Jest or Mocha");
    if (runners.length > 1) refuse("runs the test runner more than once");
    const [leaf] = runners;
    for (const step of leaves.slice(0, leaves.indexOf(leaf as Leaf))) {
      if (!("tool" in step)) continue;
      if (!step.readOnly)
        refuse(
          `runs \`${step.tool}\` before the tests, and Sniff cannot show it leaves their inputs unchanged`,
        );
      if (step.tsconfig !== undefined && !tsconfigReadOnly(read, step.tsconfig))
        refuse(
          `runs \`${step.tool}\` before the tests, and Sniff cannot show from ${step.tsconfig} that it writes no build information`,
        );
    }
    return options(leaf?.runner as ScriptRunner, leaf?.args ?? []);
  } catch (error) {
    if (error instanceof Refusal) return { reason: `The test script ${error.message}.` };
    if (error instanceof SyntaxError)
      return { reason: "The test script uses an invalid script pattern." };
    throw error;
  }
}

export function readProjectFile(cwd: string): ReadFile {
  return (file) => {
    const path = join(cwd, file);
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  };
}

export function isPlainScript(script: TestScript): boolean {
  return (
    script.config === undefined &&
    script.root === undefined &&
    script.dir === undefined &&
    script.projects.length === 0
  );
}

export function projectTestScript(cwd: string, runner: ScriptRunner): TestScript {
  const packagePath = join(cwd, "package.json");
  if (!existsSync(packagePath)) return { runner, projects: [] };
  const parsed = z
    .object({ scripts: z.record(z.string(), z.unknown()).optional() })
    .safeParse(JSON.parse(readFileSync(packagePath, "utf8")));
  if (!parsed.success) throw new Error("Cannot read the runner's package configuration");
  const script = resolveTestScript(parsed.data.scripts, readProjectFile(cwd));
  if (!script) return { runner, projects: [] };
  if ("reason" in script) throw new Error(script.reason);
  if (script.runner !== runner)
    throw new Error(`The test script runs ${script.runner}, not ${runner}.`);
  return script;
}

export function vitestOptions(script: TestScript): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries({
      config: script.config,
      project: script.projects.length ? script.projects : undefined,
      root: script.root,
      dir: script.dir,
    }).filter((entry): entry is [string, string | string[]] => entry[1] !== undefined),
  );
}

export function jestOptions(script: TestScript): string[] {
  return [
    ...(script.config === undefined ? [] : [`--config=${script.config}`]),
    ...(script.ci === undefined ? [] : [script.ci ? "--ci" : "--no-ci"]),
    ...(script.root === undefined ? [] : [`--rootDir=${script.root}`]),
  ];
}
