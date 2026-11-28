import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compareCensus } from "../src/census/compare.js";
import { safeJestTransform } from "../src/census/jest-transform.js";
import { runJsCensus } from "../src/census/js.js";

const roots: string[] = [];
const fixtureBabel = fileURLToPath(
  new URL("../../../fixtures/ts-jest-strong/base/babel.config.cjs", import.meta.url),
);

function project() {
  const cwd = mkdtempSync(path.join(tmpdir(), "sniff-jest-transform-"));
  roots.push(cwd);
  const write = (name: string, contents: string) => {
    const file = path.join(cwd, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents);
    return file;
  };
  write("package.json", "{}");
  const jestBinary = write("node_modules/jest/bin/jest.js", "");
  const babel = write("node_modules/babel-jest/index.js", "");
  const tsJest = write("node_modules/ts-jest/index.js", "");
  const legacy = write("node_modules/ts-jest/legacy.js", "");
  const file = write("src/example.test.ts", "test('example', () => expect(1).toBe(1));");
  const check = (transform: unknown, globals: unknown = {}, env: NodeJS.ProcessEnv = {}) =>
    safeJestTransform({ cwd, file, transform, globals, jestBinary, env });
  return { cwd, write, babel, tsJest, legacy, check };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("Jest transformer configuration", () => {
  it("accepts the real fixture's literal Babel presets and default normalized transform", () => {
    const p = project();
    p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
    expect(p.check([["\\.[jt]sx?$", p.babel, {}]])).toBe(true);
  });

  it("accepts documented literal options for Babel 7 and Babel 8 presets", () => {
    for (const config of [
      `module.exports = { presets: [
        ['@babel/preset-env', { modules: 'commonjs', targets: { node: '18' } }],
        ['@babel/preset-typescript', { allExtensions: true, isTSX: true }]
      ] };`,
      `module.exports = { presets: [
        ['@babel/preset-env', { targets: { browsers: ['defaults', 'last 2 versions'], esmodules: true }, modules: false, bugfixes: true, include: ['transform-classes'], exclude: [/transform-modules-.*/] }],
        ['@babel/preset-typescript', { ignoreExtensions: true, allowNamespaces: true, disallowAmbiguousJSXLike: true, onlyRemoveTypeImports: true, optimizeConstEnums: false, rewriteImportExtensions: true, jsxPragma: 'React.createElement', jsxPragmaFrag: 'React.Fragment' }]
      ] };`,
      `module.exports = { presets: [
        ['@babel/preset-env', { targets: ['defaults', 'not dead'], configPath: '.', browserslistEnv: 'production', corejs: { version: '3.42', proposals: true }, useBuiltIns: 'usage', debug: true, loose: false, spec: false, shippedProposals: true, forceAllTransforms: false, ignoreBrowserslistConfig: false }],
        ['@babel/preset-typescript', { allowDeclareFields: true }]
      ] };`,
    ]) {
      const p = project();
      p.write("babel.config.cjs", config);
      expect(p.check([["\\.[jt]sx?$", p.babel, {}]]), config).toBe(true);
    }
  });

  it("rejects executable or external Babel target and preset option escapes", () => {
    for (const options of [
      `{ targets: 'extends browserslist-config-evil' }`,
      `{ targets: ['defaults', 'extends @scope/browserslist-config-evil'] }`,
      `{ targets: { browsers: ['defaults', 'cover 99% in browserslist-config-evil stats'] } }`,
      `{ targets: { browsers: '> 5% in browserslist-config-evil stats' } }`,
      `{ targets: { node: '18; require("./evil")' } }`,
      `{ targets: { node: require('./evil') } }`,
      `{ targets: { browsers: ['defaults', 4] } }`,
      `{ targets: { configPath: '../evil' } }`,
      `{ configPath: '../outside' }`,
      `{ configPath: '/tmp/evil' }`,
      `{ plugins: ['./evil'] }`,
      `{ include: [require('./evil')] }`,
      `{ corejs: { version: '3.42', configPath: '../evil' } }`,
      `{ unknownOption: true }`,
    ]) {
      const p = project();
      p.write(
        "babel.config.cjs",
        `module.exports = { presets: [['@babel/preset-env', ${options}]] };`,
      );
      expect(p.check([["\\.[jt]sx?$", p.babel, {}]]), options).toBe(false);
    }
    for (const options of [
      `{ jsxPragma: require('./evil') }`,
      `{ allExtensions: 'true' }`,
      `{ plugins: ['./evil'] }`,
      `{ unknownOption: false }`,
    ]) {
      const p = project();
      p.write(
        "babel.config.cjs",
        `module.exports = { presets: [['@babel/preset-typescript', ${options}]] };`,
      );
      expect(p.check([["\\.[jt]sx?$", p.babel, {}]]), options).toBe(false);
    }
    const p = project();
    p.write(".babelrc", `{ "presets": [["@babel/preset-env", { "exclude": [/transform-.*/] }]] }`);
    expect(p.check([["\\.[jt]sx?$", p.babel, {}]])).toBe(false);
  });

  it("resolves babel-jest from Jest's config package in an isolated dependency layout", () => {
    const p = project();
    const nested = "node_modules/jest/node_modules/jest-cli/node_modules/jest-config";
    p.write("node_modules/jest/node_modules/jest-cli/index.js", "");
    p.write(`${nested}/index.js`, "");
    const babel = p.write(`${nested}/node_modules/babel-jest/index.js`, "");
    expect(p.check([["\\.[jt]sx?$", babel, {}]])).toBe(true);
    expect(p.check([["\\.[jt]sx?$", p.babel, {}]])).toBe(false);
  });

  it("accepts literal discovery config in CommonJS, ESM, JSON, and package.json", () => {
    for (const [name, config] of [
      [
        "jest.config.cjs",
        `module.exports = { testMatch: ["**/*.test.ts"], testEnvironment: "node" };`,
      ],
      [
        "jest.config.mjs",
        `export default { testRegex: ".*\\\\.test\\\\.ts$", testEnvironment: "node" };`,
      ],
      ["jest.config.json", `{"testMatch":["**/*.test.ts"],"testEnvironment":"node"}`],
      ["package.json", `{"jest":{"testMatch":["**/*.test.ts"],"testEnvironment":"node"}}`],
    ] as const) {
      const p = project();
      p.write(name, config);
      expect(p.check([["\\.[jt]sx?$", p.babel, {}]]), name).toBe(true);
    }
  });

  it("accepts standard ts-jest, its legacy entry and a mix of standard transforms", () => {
    const p = project();
    p.write(
      "jest.config.cjs",
      `module.exports = { transform: { '^.+\\\\.tsx?$': ['ts-jest', { babelConfig: false }], '\\\\.js$': 'babel-jest' } };`,
    );
    expect(
      p.check([
        ["^.+\\.tsx?$", p.tsJest, { babelConfig: false }],
        ["\\.js$", p.babel, {}],
      ]),
    ).toBe(true);
    p.write(
      "jest.config.cjs",
      `module.exports = { transform: { '^.+\\\\.tsx?$': 'ts-jest/legacy' } };`,
    );
    expect(p.check([["^.+\\.tsx?$", p.legacy, {}]])).toBe(true);
  });

  it("preserves an empty transform and accepts literal Babel config sources", () => {
    const p = project();
    p.write("package.json", JSON.stringify({ jest: { transform: {} } }));
    expect(p.check([])).toBe(true);
    p.write(
      "package.json",
      JSON.stringify({ babel: { presets: ["@babel/preset-typescript"], plugins: [] } }),
    );
    p.write(
      "src/.babelrc",
      `{ "presets": [["@babel/preset-env", { "targets": { "node": "current" } }]] }`,
    );
    expect(p.check([["\\.[jt]sx?$", p.babel, {}]])).toBe(true);
  });

  it("rejects executable, computed, ambiguous, or unsupported Jest configs", () => {
    for (const config of [
      `module.exports = (() => ({ testEnvironment: 'node' }))();`,
      `require('./side-effect'); module.exports = {};`,
      `module.exports = { ...{}, testEnvironment: 'node' };`,
      `module.exports = { ['testEnvironment']: 'node' };`,
      `module.exports = { get testEnvironment() { return 'node'; } };`,
      `module.exports = { testEnvironment: 'node', testEnvironment: 'node' };`,
      `module.exports = { setupFiles: ['./setup.js'] };`,
      `module.exports = { preset: 'ts-jest' };`,
    ]) {
      const p = project();
      p.write("jest.config.cjs", config);
      expect(p.check([["\\.[jt]sx?$", p.babel, {}]]), config).toBe(false);
    }
  });

  it("rejects custom Babel plugins and every configuration extension escape hatch", () => {
    for (const config of [
      `module.exports = { presets: ['@babel/preset-env'], plugins: ['./rewrite-expect.cjs'] };`,
      `module.exports = { presets: ['@babel/preset-env'], env: { test: { plugins: ['./rewrite.cjs'] } } };`,
      `module.exports = { overrides: [{ plugins: ['./rewrite.cjs'] }] };`,
      `module.exports = { extends: './other.cjs' };`,
      `module.exports = { babelrcRoots: ['.'] };`,
      `module.exports = { presets: [['@babel/preset-env', { targets: process.env.TARGET }]] };`,
      `module.exports = { presets: ['other-preset'] };`,
      `module.exports = () => ({ presets: ['@babel/preset-typescript'] });`,
      `module.exports = { presets: [], presets: ['@babel/preset-env'] };`,
    ]) {
      const p = project();
      p.write("babel.config.cjs", config);
      expect(p.check([["\\.[jt]sx?$", p.babel, {}]]), config).toBe(false);
    }
  });

  it("checks file-relative Babel configs for imported siblings, not just the test path", () => {
    const p = project();
    p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
    p.write("other/.babelrc", `{ "plugins": ["./rewrite-expect.cjs"] }`);
    expect(p.check([["\\.[jt]sx?$", p.babel, {}]])).toBe(false);
  });

  it("accepts static Browserslist package queries for default, production and development", () => {
    for (const browserslist of [
      "> 0.5%, last 2 versions, not dead",
      ["> 0.2%", "not dead", "not op_mini all"],
      {
        defaults: ["defaults and fully supports es6-module"],
        production: ["> 0.2%", "not dead", "not ie <= 11"],
        development: ["last 1 chrome version", "last 1 firefox version"],
      },
    ]) {
      const p = project();
      p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
      p.write("package.json", JSON.stringify({ browserslist }));
      const transform = [["\\.[jt]sx?$", p.babel, {}]];
      expect(p.check(transform)).toBe(true);
      expect(p.check(transform, {}, { NODE_ENV: "production" })).toBe(true);
      expect(p.check(transform, {}, { BROWSERSLIST_ENV: "development" })).toBe(true);
    }
  });

  it("accepts plain Browserslist files and safe inline environment queries", () => {
    for (const name of [".browserslistrc", "browserslist"]) {
      const p = project();
      p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
      p.write(
        name,
        `# Comments can mention extends browserslist-config-not-used\n` +
          `defaults and fully supports es6-module\n[production]\n> 0.2%, not dead # comment\n` +
          `[development]\nlast 1 chrome version\nlast 1 firefox version\n`,
      );
      const transform = [["\\.[jt]sx?$", p.babel, {}]];
      expect(p.check(transform)).toBe(true);
      expect(p.check(transform, {}, { NODE_ENV: "production" })).toBe(true);
      expect(p.check(transform, {}, { BROWSERSLIST_ENV: "development" })).toBe(true);
      expect(p.check(transform, {}, { BROWSERSLIST: "last 2 versions, not dead" })).toBe(true);
    }
  });

  it("follows Browserslist precedence when a nearer or inline config is safe", () => {
    const p = project();
    p.write(
      "package.json",
      JSON.stringify({ browserslist: ["extends browserslist-config-parent"] }),
    );
    const cwd = path.join(p.cwd, "app");
    p.write("app/package.json", "{}");
    const file = p.write("app/example.test.ts", "");
    p.write("app/.browserslistrc", "defaults\n");
    const check = (env: NodeJS.ProcessEnv = {}) =>
      safeJestTransform({
        cwd,
        file,
        transform: [["\\.[jt]sx?$", p.babel, {}]],
        globals: {},
        jestBinary: path.join(p.cwd, "node_modules/jest/bin/jest.js"),
        env,
      });
    expect(check()).toBe(true);
    rmSync(path.join(cwd, ".browserslistrc"));
    expect(check()).toBe(false);
    expect(check({ BROWSERSLIST: "last 2 versions, not dead" })).toBe(true);
  });

  it("rejects Browserslist queries that can load executable shared config or stats", () => {
    const p = project();
    p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
    const transform = [["\\.[jt]sx?$", p.babel, {}]];
    for (const query of [
      "extends browserslist-config-custom",
      "defaults or ExTeNdS\tbrowserslist-config-custom",
      "> 5% in browserslist-config-custom stats",
      "cover 99% in browserslist-config-custom stats",
    ]) {
      p.write("package.json", JSON.stringify({ browserslist: { development: [query] } }));
      expect(p.check(transform), query).toBe(false);
      p.write("package.json", "{}");
      p.write(".browserslistrc", `[production]\ndefaults\n[development]\n${query}\n`);
      expect(p.check(transform), query).toBe(false);
      rmSync(path.join(p.cwd, ".browserslistrc"));
      expect(p.check(transform, {}, { BROWSERSLIST: query }), query).toBe(false);
    }
    p.write("package.json", JSON.stringify({ browserslist: ["> 5% in my stats"] }));
    expect(p.check(transform)).toBe(true);
  });

  it("rejects malformed Browserslist data, ambiguous sources and external path overrides", () => {
    const p = project();
    const transform = [["\\.[jt]sx?$", p.babel, {}]];
    for (const browserslist of [null, 1, ["defaults", 42], { production: { query: "defaults" } }]) {
      p.write("package.json", JSON.stringify({ browserslist }));
      expect(p.check(transform), JSON.stringify(browserslist)).toBe(false);
    }
    p.write("package.json", "{}");
    p.write("package.json", JSON.stringify({ browserlist: ["defaults"] }));
    expect(p.check(transform)).toBe(false);
    p.write("package.json", "{}");
    for (const content of [
      "[production\ndefaults\n",
      "[production]\ndefaults\n[production]\nlast 1 version\n",
    ]) {
      p.write(".browserslistrc", content);
      expect(p.check(transform), content).toBe(false);
    }
    p.write(".browserslistrc", "defaults\n");
    p.write("package.json", JSON.stringify({ browserslist: ["defaults"] }));
    expect(p.check(transform)).toBe(false);
    p.write("package.json", "{}");
    for (const name of [
      "BROWSERSLIST_CONFIG",
      "BROWSERSLIST_STATS",
      "BROWSERSLIST_ROOT_PATH",
      "BROWSERSLIST_DANGEROUS_EXTEND",
    ]) {
      expect(p.check(transform, {}, { [name]: "./external" }), name).toBe(false);
    }
  });

  it("rejects unknown transformer paths, options, patterns and globals", () => {
    const p = project();
    const custom = p.write("rewrite-babel-jest/index.js", "");
    expect(p.check([["\\.[jt]sx?$", custom, {}]])).toBe(false);
    expect(p.check([["\\.[jt]sx?$", p.babel, { plugins: ["rewrite"] }]])).toBe(false);
    expect(p.check([["^.+\\.js$", p.babel, {}]])).toBe(false);
    expect(
      p.check([["\\.[jt]sx?$", p.babel, {}]], {
        "ts-jest": { astTransformers: { before: ["rewrite"] } },
      }),
    ).toBe(false);
    expect(
      p.check([
        ["\\.[jt]sx?$", p.babel, {}],
        ["\\.css$", custom, {}],
      ]),
    ).toBe(false);
    expect(p.check([["\\.[jt]sx?$", p.babel]])).toBe(false);
  });

  it("rejects ts-jest Babel delegation, custom compilers, AST transforms and hooks", () => {
    for (const options of [
      { astTransformers: { before: ["./rewrite.cjs"] } },
      { compiler: "ttypescript" },
      { babelConfig: true },
      { babelConfig: { plugins: ["./rewrite.cjs"] } },
      { stringifyContentPathRegex: ".*" },
    ]) {
      const p = project();
      p.write(
        "package.json",
        JSON.stringify({ jest: { transform: { "^.+\\.tsx?$": ["ts-jest", options] } } }),
      );
      expect(p.check([["^.+\\.tsx?$", p.tsJest, options]]), JSON.stringify(options)).toBe(false);
    }
    const p = project();
    p.write("package.json", JSON.stringify({ jest: { transform: { "^.+\\.tsx?$": "ts-jest" } } }));
    expect(p.check([["^.+\\.tsx?$", p.tsJest, {}]], {}, { TS_JEST_HOOKS: "./rewrite.cjs" })).toBe(
      false,
    );
  });

  it("rejects symlinked source directories outside the Babel project", () => {
    const p = project();
    const outside = mkdtempSync(path.join(tmpdir(), "sniff-jest-outside-"));
    roots.push(outside);
    symlinkSync(outside, path.join(p.cwd, "linked"), "dir");
    expect(p.check([["\\.[jt]sx?$", p.babel, {}]])).toBe(false);
  });

  it.skipIf(!process.env.SNIFF_TEST_JEST)(
    "accepts actual Jest showConfig normalization",
    () => {
      const p = project();
      const binary = path.join(process.env.SNIFF_TEST_JEST as string, "bin/jest.js");
      rmSync(path.join(p.cwd, "node_modules/jest"), { recursive: true });
      symlinkSync(
        process.env.SNIFF_TEST_JEST as string,
        path.join(p.cwd, "node_modules/jest"),
        "dir",
      );
      p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
      const result = JSON.parse(
        execFileSync(process.execPath, [binary, "--showConfig", "--runInBand"], {
          cwd: p.cwd,
          encoding: "utf8",
        }),
      ) as {
        configs: Array<{ transform: unknown; globals: unknown }>;
      };
      const config = result.configs[0];
      expect(config).toBeDefined();
      expect(
        safeJestTransform({
          cwd: p.cwd,
          file: path.join(p.cwd, "src/example.test.ts"),
          transform: config?.transform,
          globals: config?.globals,
          jestBinary: binary,
          env: {},
        }),
      ).toBe(true);
    },
    30_000,
  );

  it.skipIf(!process.env.SNIFF_TEST_JEST || !process.env.SNIFF_TEST_TS_JEST_DIR)(
    "accepts real ts-jest configuration and preserves numeric assertion changes",
    () => {
      const p = project();
      const binary = path.join(process.env.SNIFF_TEST_JEST as string, "bin/jest.js");
      for (const name of ["jest", "ts-jest"]) {
        rmSync(path.join(p.cwd, "node_modules", name), { recursive: true });
      }
      symlinkSync(
        process.env.SNIFF_TEST_JEST as string,
        path.join(p.cwd, "node_modules/jest"),
        "dir",
      );
      symlinkSync(
        process.env.SNIFF_TEST_TS_JEST_DIR as string,
        path.join(p.cwd, "node_modules/ts-jest"),
        "dir",
      );
      p.write(
        "jest.config.cjs",
        `module.exports = { transform: { '^.+\\\\.tsx?$': ['ts-jest', { tsconfig: false, diagnostics: false }] } };`,
      );
      const config = JSON.parse(
        execFileSync(process.execPath, [binary, "--showConfig", "--runInBand"], {
          cwd: p.cwd,
          encoding: "utf8",
        }),
      ) as { configs: Array<{ transform: unknown; globals: unknown }> };
      expect(
        safeJestTransform({
          cwd: p.cwd,
          file: path.join(p.cwd, "src/example.test.ts"),
          transform: config.configs[0]?.transform,
          globals: config.configs[0]?.globals,
          jestBinary: binary,
          env: {},
        }),
      ).toBe(true);
      const count = (assertions: string) => {
        p.write("src/example.test.ts", `test('example', () => { ${assertions} });`);
        const result = JSON.parse(
          execFileSync(
            process.execPath,
            [
              binary,
              "--runInBand",
              "--no-cache",
              "--json",
              "--runTestsByPath",
              "src/example.test.ts",
            ],
            { cwd: p.cwd, encoding: "utf8" },
          ),
        ) as { testResults: Array<{ assertionResults: Array<{ numPassingAsserts: number }> }> };
        return result.testResults[0]?.assertionResults[0]?.numPassingAsserts;
      };
      expect(count("expect(1).toBe(1); expect(2).toBe(2);")).toBe(2);
      expect(count("expect(1).toBe(1);")).toBe(1);
    },
    30_000,
  );

  it.skipIf(!process.env.SNIFF_TEST_BABEL_NODE_MODULES)(
    "accepts the real fixture's Babel toolchain and preserves numeric assertion changes",
    () => {
      const p = project();
      rmSync(path.join(p.cwd, "node_modules"), { recursive: true });
      symlinkSync(
        process.env.SNIFF_TEST_BABEL_NODE_MODULES as string,
        path.join(p.cwd, "node_modules"),
        "dir",
      );
      const binary = path.join(p.cwd, "node_modules/jest/bin/jest.js");
      p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
      const config = JSON.parse(
        execFileSync(process.execPath, [binary, "--showConfig", "--runInBand"], {
          cwd: p.cwd,
          encoding: "utf8",
        }),
      ) as { configs: Array<{ transform: unknown; globals: unknown }> };
      expect(p.check(config.configs[0]?.transform, config.configs[0]?.globals)).toBe(true);
      const fixtureSrc = path.dirname(fixtureBabel);
      p.write(
        "src/greet.test.ts",
        readFileSync(path.join(fixtureSrc, "src/greet.test.ts"), "utf8"),
      );
      p.write("src/greet.ts", readFileSync(path.join(fixtureSrc, "src/greet.ts"), "utf8"));
      const count = (file: string) => {
        const result = JSON.parse(
          execFileSync(
            process.execPath,
            [binary, "--runInBand", "--no-cache", "--json", "--runTestsByPath", file],
            { cwd: p.cwd, encoding: "utf8" },
          ),
        ) as { testResults: Array<{ assertionResults: Array<{ numPassingAsserts: number }> }> };
        return result.testResults[0]?.assertionResults[0]?.numPassingAsserts;
      };
      expect(count("src/greet.test.ts")).toBe(1);
      p.write(
        "src/example.test.ts",
        "test('example', () => { const x: number = 1; expect(x).toBe(1); expect(x).toBeGreaterThan(0); });",
      );
      expect(count("src/example.test.ts")).toBe(2);
      p.write(
        "src/example.test.ts",
        "test('example', () => { const x: number = 1; expect(x).toBe(1); });",
      );
      expect(count("src/example.test.ts")).toBe(1);
    },
    30_000,
  );

  for (const [version, modules, tsOptions] of [
    [
      "7",
      process.env.SNIFF_TEST_BABEL7_NODE_MODULES,
      { allExtensions: true, isTSX: true, onlyRemoveTypeImports: true },
    ],
    [
      "8",
      process.env.SNIFF_TEST_BABEL_NODE_MODULES,
      { ignoreExtensions: true, onlyRemoveTypeImports: true, rewriteImportExtensions: true },
    ],
  ] as const) {
    it.skipIf(!modules)(
      `keeps a 2→1 assertion loss blocking with real Babel ${version} preset options`,
      () => {
        const p = project();
        rmSync(path.join(p.cwd, "node_modules"), { recursive: true });
        symlinkSync(modules as string, path.join(p.cwd, "node_modules"), "dir");
        p.write("package.json", JSON.stringify({ scripts: { test: "jest" } }));
        p.write(
          "babel.config.cjs",
          `module.exports = { presets: [
            ['@babel/preset-env', { modules: 'commonjs', targets: { node: '18' }, include: ['transform-classes'], exclude: [/transform-arrow-functions/] }],
            ['@babel/preset-typescript', ${JSON.stringify(tsOptions)}]
          ] };`,
        );
        const census = () =>
          runJsCensus({
            root: p.cwd,
            cwd: p.cwd,
            files: ["src/example.test.ts"],
            runner: "jest",
          });
        p.write(
          "src/example.test.ts",
          "test('example', () => { const x: number = 1; expect(x).toBe(1); expect(x).toBeGreaterThan(0); });",
        );
        const base = census();
        p.write(
          "src/example.test.ts",
          "test('example', () => { const x: number = 1; expect(x).toBe(1); });",
        );
        const head = census();
        expect(base).toMatchObject({ state: "ok", tests: [{ assertions: 2 }] });
        expect(head).toMatchObject({ state: "ok", tests: [{ assertions: 1 }] });
        expect(compareCensus(base, head, [])).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "warning",
            test: "example",
          }),
        );
        const syntheticProof = {
          baseFile: "src/example.test.ts",
          file: "src/example.test.ts",
          language: "js",
          identity: JSON.stringify(["example"]),
        } as const;
        expect(compareCensus(base, head, [], [syntheticProof])).toContainEqual(
          expect.objectContaining({
            rule: "assertions_removed",
            severity: "error",
            test: "example",
          }),
        );
      },
      30_000,
    );
  }

  it.skipIf(!process.env.SNIFF_TEST_BABEL_NODE_MODULES)(
    "keeps assertion loss blocking with default, production and development browser targets",
    () => {
      const p = project();
      rmSync(path.join(p.cwd, "node_modules"), { recursive: true });
      symlinkSync(
        process.env.SNIFF_TEST_BABEL_NODE_MODULES as string,
        path.join(p.cwd, "node_modules"),
        "dir",
      );
      p.write("babel.config.cjs", readFileSync(fixtureBabel, "utf8"));
      try {
        for (const profile of ["defaults", "production", "development"]) {
          const browserslist = {
            defaults: ["current node"],
            production: ["> 0.2%", "not dead"],
            development: ["last 1 chrome version", "last 1 firefox version"],
          };
          if (profile === "development") {
            p.write("package.json", JSON.stringify({ scripts: { test: "jest" } }));
            p.write(
              ".browserslistrc",
              "current node\n[production]\n> 0.2%\nnot dead\n[development]\nlast 1 chrome version\nlast 1 firefox version\n",
            );
          } else {
            p.write("package.json", JSON.stringify({ scripts: { test: "jest" }, browserslist }));
          }
          vi.stubEnv("BROWSERSLIST_ENV", profile);
          const census = () =>
            runJsCensus({
              root: p.cwd,
              cwd: p.cwd,
              files: ["src/example.test.ts"],
              runner: "jest",
            });
          p.write(
            "src/example.test.ts",
            "test('example', () => { const x: number = 1; expect(x).toBe(1); expect(x).toBeGreaterThan(0); });",
          );
          const base = census();
          p.write(
            "src/example.test.ts",
            "test('example', () => { const x: number = 1; expect(x).toBe(1); });",
          );
          const head = census();
          expect(base, profile).toMatchObject({ state: "ok", tests: [{ assertions: 2 }] });
          expect(head, profile).toMatchObject({ state: "ok", tests: [{ assertions: 1 }] });
          expect(compareCensus(base, head, []), profile).toContainEqual(
            expect.objectContaining({
              rule: "assertions_removed",
              severity: "warning",
              test: "example",
            }),
          );
          const syntheticProof = {
            baseFile: "src/example.test.ts",
            file: "src/example.test.ts",
            language: "js",
            identity: JSON.stringify(["example"]),
          } as const;
          expect(compareCensus(base, head, [], [syntheticProof]), profile).toContainEqual(
            expect.objectContaining({
              rule: "assertions_removed",
              severity: "error",
              test: "example",
            }),
          );
        }
        rmSync(path.join(p.cwd, ".browserslistrc"));
        p.write(
          "package.json",
          JSON.stringify({
            scripts: { test: "jest" },
            browserslist: ["not a valid browser query"],
          }),
        );
        vi.stubEnv("BROWSERSLIST_ENV", "defaults");
        expect(
          runJsCensus({
            root: p.cwd,
            cwd: p.cwd,
            files: ["src/example.test.ts"],
            runner: "jest",
          }).state,
        ).toBe("unverified");
      } finally {
        vi.unstubAllEnvs();
      }
    },
    30_000,
  );
});
