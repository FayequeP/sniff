import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parse, parseExpression } from "@babel/parser";
import type { Node } from "@babel/types";

const regexLiteral = Symbol("babel-regex-literal");
type Literal =
  | null
  | boolean
  | number
  | string
  | typeof regexLiteral
  | Literal[]
  | { [key: string]: Literal };
type ObjectLiteral = { [key: string]: Literal };

const jestConfigNames = ["js", "cjs", "mjs", "ts", "cts", "mts", "json"].map(
  (extension) => `jest.config.${extension}`,
);
const babelConfigNames = new Set([
  ".babelrc",
  ...["js", "cjs", "mjs", "json", "ts", "cts", "mts"].flatMap((extension) => [
    `.babelrc.${extension}`,
    `babel.config.${extension}`,
  ]),
]);

function object(value: unknown): value is ObjectLiteral {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function literal(node: Node, allowRegex = true): Literal | undefined {
  if (node.type === "StringLiteral" || node.type === "BooleanLiteral") return node.value;
  if (node.type === "NumericLiteral") return Number.isFinite(node.value) ? node.value : undefined;
  if (node.type === "NullLiteral") return null;
  if (node.type === "RegExpLiteral") return allowRegex ? regexLiteral : undefined;
  if (node.type === "ArrayExpression") {
    const values: Literal[] = [];
    for (const item of node.elements) {
      if (!item || item.type === "SpreadElement") return undefined;
      const value = literal(item, allowRegex);
      if (value === undefined) return undefined;
      values.push(value);
    }
    return values;
  }
  if (node.type !== "ObjectExpression") return undefined;
  const result: ObjectLiteral = Object.create(null);
  for (const property of node.properties) {
    if (property.type !== "ObjectProperty" || property.computed || property.shorthand)
      return undefined;
    const key =
      property.key.type === "Identifier"
        ? property.key.name
        : property.key.type === "StringLiteral"
          ? property.key.value
          : undefined;
    if (!key || key === "__proto__" || Object.hasOwn(result, key)) return undefined;
    const value = literal(property.value, allowRegex);
    if (value === undefined) return undefined;
    result[key] = value;
  }
  return result;
}

function readConfig(file: string): Literal | undefined {
  const source = readFileSync(file, "utf8");
  if (file.endsWith(".json") || path.basename(file) === ".babelrc") {
    return literal(parseExpression(source), false);
  }
  const program = parse(source, {
    sourceType: "unambiguous",
    plugins: /\.[cm]?ts$/.test(file) ? ["typescript"] : [],
  }).program;
  if (
    program.interpreter ||
    program.directives.some((directive) => directive.value.value !== "use strict")
  )
    return undefined;
  if (program.body.length !== 1) return undefined;
  const statement = program.body[0];
  if (statement?.type === "ExportDefaultDeclaration") return literal(statement.declaration);
  if (statement?.type !== "ExpressionStatement") return undefined;
  const assignment = statement.expression;
  if (
    assignment.type !== "AssignmentExpression" ||
    assignment.operator !== "=" ||
    assignment.left.type !== "MemberExpression" ||
    assignment.left.computed ||
    assignment.left.object.type !== "Identifier" ||
    assignment.left.object.name !== "module" ||
    assignment.left.property.type !== "Identifier" ||
    assignment.left.property.name !== "exports"
  )
    return undefined;
  return literal(assignment.right);
}

function safeVersion(value: unknown): boolean {
  return (
    (typeof value === "number" && Number.isFinite(value) && value >= 0) ||
    (typeof value === "string" &&
      /^\d+(?:\.\d+){0,2}(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i.test(value))
  );
}

function safeTargets(value: unknown): boolean {
  if (typeof value === "string" || Array.isArray(value)) return safeBrowserQueries(value);
  if (!object(value)) return false;
  const environments = [
    "node",
    "deno",
    "chrome",
    "opera",
    "edge",
    "firefox",
    "safari",
    "ie",
    "ios",
    "android",
    "electron",
    "samsung",
    "rhino",
    "opera_mobile",
  ];
  return Object.entries(value).every(([name, target]) => {
    if (name === "browsers") return safeBrowserQueries(target);
    if (name === "esmodules") return typeof target === "boolean" || target === "intersect";
    if (!environments.includes(name)) return false;
    if (name === "node" && (target === "current" || target === true)) return true;
    if (name === "safari" && target === "tp") return true;
    return safeVersion(target);
  });
}

function safePresetOptions(name: string, options: ObjectLiteral): boolean {
  if (name === "@babel/preset-typescript") {
    return Object.entries(options).every(([key, value]) => {
      if (key === "jsxPragma" || key === "jsxPragmaFrag") return typeof value === "string";
      return (
        [
          "allExtensions",
          "allowDeclareFields",
          "allowNamespaces",
          "disallowAmbiguousJSXLike",
          "ignoreExtensions",
          "isTSX",
          "onlyRemoveTypeImports",
          "optimizeConstEnums",
          "rewriteImportExtensions",
        ].includes(key) && typeof value === "boolean"
      );
    });
  }
  return Object.entries(options).every(([key, value]) => {
    if (key === "targets") return safeTargets(value);
    if (key === "configPath") return value === ".";
    if (key === "browserslistEnv") return typeof value === "string" && /^[a-z\d_.-]+$/i.test(value);
    if (key === "modules")
      return (
        value === false ||
        (typeof value === "string" &&
          ["auto", "amd", "umd", "systemjs", "commonjs", "cjs"].includes(value))
      );
    if (key === "include" || key === "exclude")
      return (
        Array.isArray(value) &&
        value.every((item) => typeof item === "string" || item === regexLiteral)
      );
    if (key === "useBuiltIns") return value === false || value === "entry" || value === "usage";
    if (key === "corejs") {
      if (!object(value)) return safeVersion(value);
      return (
        Object.keys(value).every((name) => name === "version" || name === "proposals") &&
        safeVersion(value.version) &&
        (value.proposals === undefined || typeof value.proposals === "boolean")
      );
    }
    return (
      [
        "bugfixes",
        "debug",
        "forceAllTransforms",
        "ignoreBrowserslistConfig",
        "loose",
        "shippedProposals",
        "spec",
      ].includes(key) && typeof value === "boolean"
    );
  });
}

function safeBabelConfig(value: unknown): boolean {
  if (!object(value) || Object.keys(value).some((key) => key !== "presets" && key !== "plugins"))
    return false;
  if (value.plugins !== undefined && (!Array.isArray(value.plugins) || value.plugins.length))
    return false;
  if (value.presets === undefined) return true;
  if (!Array.isArray(value.presets)) return false;
  return value.presets.every((preset) => {
    const parts = Array.isArray(preset) ? preset : [preset];
    if (parts.length < 1 || parts.length > 2) return false;
    const [name, options] = parts;
    if (name !== "@babel/preset-env" && name !== "@babel/preset-typescript") return false;
    if (options === undefined) return true;
    if (!object(options)) return false;
    return safePresetOptions(name, options);
  });
}

function safeBabelFiles(cwd: string): boolean {
  const visited = new Set<string>();
  const visit = (directory: string): boolean => {
    const resolved = realpathSync(directory);
    const relative = path.relative(cwd, resolved);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      return false;
    if (visited.has(resolved)) return true;
    visited.add(resolved);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(file).isDirectory())) {
        if (!visit(file)) return false;
      } else if (babelConfigNames.has(entry.name)) {
        if (!safeBabelConfig(readConfig(file))) return false;
      } else if (entry.name === "package.json") {
        const manifest: unknown = JSON.parse(readFileSync(file, "utf8"));
        if (!object(manifest)) return false;
        if (manifest.babel !== undefined && !safeBabelConfig(manifest.babel)) return false;
      }
    }
    return true;
  };
  return visit(cwd);
}

function safeBrowserQueries(value: unknown): boolean {
  const queries = typeof value === "string" ? [value] : value;
  if (!Array.isArray(queries)) return false;
  return queries.every(
    (query) =>
      typeof query === "string" &&
      query.trim().length > 0 &&
      /^[a-z\d\s%.,_><=/+-]+$/i.test(query) &&
      !/\bextends(?:\s|$)/i.test(query) &&
      !/\bin\s+(?!my\s+stats\b)\S+\s+stats\b/i.test(query),
  );
}

function safeBrowserConfig(value: unknown): boolean {
  if (typeof value === "string" || Array.isArray(value)) return safeBrowserQueries(value);
  if (!object(value)) return false;
  return Object.entries(value).every(
    ([name, queries]) =>
      /^[a-z\d_.-]+$/i.test(name) &&
      !["__proto__", "constructor", "prototype"].includes(name) &&
      safeBrowserQueries(queries),
  );
}

function safeBrowserRc(source: string): boolean {
  const sections = new Map<string, string[]>([["defaults", []]]);
  let current = ["defaults"];
  for (const line of source.replace(/#[^\n]*/g, "").split(/\n|,/)) {
    const text = line.trim();
    if (!text) continue;
    const section = /^\[(.+)\]$/.exec(text);
    if (section) {
      current = section[1]?.trim().split(" ") ?? [];
      if (
        !current.length ||
        current.some(
          (name) =>
            !/^[a-z\d_.-]+$/i.test(name) ||
            ["__proto__", "constructor", "prototype"].includes(name) ||
            sections.has(name),
        ) ||
        new Set(current).size !== current.length
      )
        return false;
      for (const name of current) sections.set(name, []);
    } else {
      if (text.includes("[") || text.includes("]")) return false;
      for (const name of current) sections.get(name)?.push(text);
    }
  }
  return [...sections.values()].every(safeBrowserQueries);
}

function safeBrowserslist(cwd: string, env: NodeJS.ProcessEnv): boolean {
  if (
    env.BROWSERSLIST_CONFIG ||
    env.BROWSERSLIST_STATS ||
    env.BROWSERSLIST_ROOT_PATH ||
    env.BROWSERSLIST_DANGEROUS_EXTEND
  )
    return false;
  if (env.BROWSERSLIST) return safeBrowserQueries(env.BROWSERSLIST);
  let directory = cwd;
  while (true) {
    const configs = ["browserslist", ".browserslistrc"]
      .map((name) => path.join(directory, name))
      .filter((file) => existsSync(file) && statSync(file).isFile());
    if (configs.length > 1 || configs.some((file) => !safeBrowserRc(readFileSync(file, "utf8"))))
      return false;
    const manifest = path.join(directory, "package.json");
    let hasManifestConfig = false;
    if (existsSync(manifest)) {
      const data: unknown = JSON.parse(readFileSync(manifest, "utf8"));
      if (
        !object(data) ||
        (data.browserlist !== undefined && data.browserslist === undefined) ||
        (data.browserslist !== undefined &&
          (configs.length > 0 || !safeBrowserConfig(data.browserslist)))
      )
        return false;
      hasManifestConfig = data.browserslist !== undefined;
    }
    if (configs.length || hasManifestConfig) return true;
    const parent = path.dirname(directory);
    if (parent === directory) return true;
    directory = parent;
  }
}

function safeJestOptions(options: unknown): options is ObjectLiteral {
  if (!object(options)) return false;
  return Object.entries(options).every(([key, value]) => {
    if (key === "testEnvironment") return typeof value === "string";
    if (key === "testMatch")
      return Array.isArray(value) && value.every((item) => typeof item === "string");
    if (key === "testRegex")
      return (
        typeof value === "string" ||
        (Array.isArray(value) && value.every((item) => typeof item === "string"))
      );
    return key === "transform" && object(value);
  });
}

function safeTsJestOptions(options: ObjectLiteral): boolean {
  return Object.entries(options).every(([key, value]) => {
    if (key === "babelConfig") return value === false;
    if (key === "compiler") return value === "typescript";
    if (["diagnostics", "isolatedModules", "useESM"].includes(key))
      return typeof value === "boolean";
    if (key === "tsconfig")
      return typeof value === "boolean" || typeof value === "string" || object(value);
    return false;
  });
}

export function safeJestTransform({
  cwd,
  file,
  transform,
  globals,
  jestBinary,
  env = process.env,
}: {
  cwd: string;
  file: string;
  transform: unknown;
  globals: unknown;
  jestBinary: string;
  env?: NodeJS.ProcessEnv;
}): boolean {
  try {
    cwd = realpathSync(cwd);
    const relative = path.relative(cwd, realpathSync(file));
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      return false;
    const manifest: unknown = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
    if (!object(manifest)) return false;
    const configs = jestConfigNames.map((name) => path.join(cwd, name)).filter(existsSync);
    if (configs.length > 1 || (configs.length && manifest.jest !== undefined)) return false;
    const raw = configs[0] ? readConfig(configs[0]) : (manifest.jest ?? {});
    if (!safeJestOptions(raw) || !object(globals) || Object.keys(globals).length) return false;
    if (!Array.isArray(transform)) return false;
    const jestRequire = createRequire(jestBinary);
    const projectRequire = createRequire(path.join(cwd, "package.json"));
    const resolve = (name: string, project = false): string | undefined => {
      try {
        return realpathSync((project ? projectRequire : jestRequire).resolve(name));
      } catch {
        return undefined;
      }
    };
    let babelJest = resolve("babel-jest");
    try {
      const cliRequire = createRequire(jestRequire.resolve("jest-cli"));
      const configRequire = createRequire(cliRequire.resolve("jest-config"));
      babelJest = realpathSync(configRequire.resolve("babel-jest"));
    } catch {}
    const tsJest = resolve("ts-jest", true);
    const tsJestLegacy = resolve("ts-jest/legacy", true);
    const configured =
      raw.transform === undefined ? undefined : Object.entries(raw.transform as ObjectLiteral);
    if (configured && configured.length !== transform.length) return false;
    if (!configured && transform.length > 1) return false;
    let babel = false;
    for (const [index, entry] of transform.entries()) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 3 ||
        typeof entry[0] !== "string" ||
        typeof entry[1] !== "string" ||
        !object(entry[2])
      )
        return false;
      const [pattern, transformer, options] = entry;
      const actual = realpathSync(transformer);
      const name =
        babelJest && actual === babelJest
          ? "babel-jest"
          : tsJest && actual === tsJest
            ? "ts-jest"
            : tsJestLegacy && actual === tsJestLegacy
              ? "ts-jest/legacy"
              : undefined;
      if (!name) return false;
      if (configured) {
        const rawEntry = configured[index];
        if (!rawEntry || rawEntry[0] !== pattern) return false;
        const value = rawEntry[1];
        const parts = Array.isArray(value) ? value : [value];
        if (
          parts.length < 1 ||
          parts.length > 2 ||
          parts[0] !== name ||
          JSON.stringify(parts[1] ?? {}) !== JSON.stringify(options)
        )
          return false;
      } else if (name !== "babel-jest" || pattern !== "\\.[jt]sx?$") return false;
      if (name === "babel-jest") {
        if (Object.keys(options).length) return false;
        babel = true;
      } else if (env.TS_JEST_HOOKS || !safeTsJestOptions(options)) return false;
    }
    return !babel || (safeBrowserslist(cwd, env) && safeBabelFiles(cwd));
  } catch {
    return false;
  }
}
