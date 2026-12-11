import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  external_exports
} from "./chunk-EBUMQO4B.js";
import {
  BudgetExceeded,
  spawnWithBudget
} from "./chunk-VYCLKLQG.js";

// ../cli/src/census/js-attribution.ts
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
var runnerIdentityWorker = `
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const input = JSON.parse(readFileSync(0, 'utf8'));
const within = (root, file) => {
  const local = path.relative(root, file);
  return local === '' || (local !== '..' && !local.startsWith('..' + path.sep) && !path.isAbsolute(local));
};
let root, project, expected, packageRoot;
try {
  root = realpathSync(input.root);
  project = realpathSync(input.cwd);
  if (!within(root, project)) throw new Error('Project escapes snapshot');
  const require = createRequire(path.join(project, 'package.json'));
  packageRoot = path.dirname(realpathSync(require.resolve('vitest/package.json')));
  const runner = realpathSync(require.resolve('vitest/node'));
  expected = realpathSync(fileURLToPath(import.meta.resolve('vitest', pathToFileURL(path.join(project, '__sniff_runner_identity__.mjs')))));
  if (!within(packageRoot, runner) || !within(packageRoot, expected)) expected = null;
} catch {}
const identities = input.files.map(file => {
  if (!expected) return false;
  try {
    const absolute = path.resolve(root, file);
    if (!within(root, absolute) || realpathSync(absolute) !== absolute) return false;
    const actual = realpathSync(fileURLToPath(import.meta.resolve('vitest', pathToFileURL(absolute))));
    return actual === expected;
  } catch { return false; }
});
process.stdout.write(JSON.stringify(identities));
`;
function resolveVitestRunnerIdentities(root, cwd, files, budget) {
  const fallback = Object.fromEntries(files.map((file) => [file, false]));
  if (!files.length) return fallback;
  try {
    const result = spawnWithBudget(
      process.execPath,
      [
        "--preserve-symlinks",
        "--experimental-import-meta-resolve",
        "--input-type=module",
        "--eval",
        runnerIdentityWorker
      ],
      {
        cwd,
        input: JSON.stringify({ root, cwd, files }),
        encoding: "utf8",
        timeout: 5e3,
        maxBuffer: 1024 * 1024,
        killSignal: "SIGKILL"
      },
      budget
    );
    if (result.error || result.status !== 0) return fallback;
    const identities = external_exports.array(external_exports.boolean()).length(files.length).safeParse(JSON.parse(result.stdout));
    return identities.success ? Object.fromEntries(files.map((file, index) => [file, identities.data[index] === true])) : fallback;
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return fallback;
  }
}
function readCensusModule(file, cwd, specifier) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../") || /[\0\\?#%]/.test(specifier))
    return null;
  try {
    const root = realpathSync(cwd);
    const from = realpathSync(file);
    if (from !== path.resolve(root, path.relative(cwd, file))) return null;
    const source = path.relative(root, from);
    if (source === ".." || source.startsWith(`..${path.sep}`) || path.isAbsolute(source))
      return null;
    const target = path.resolve(path.dirname(from), specifier);
    const local = path.relative(root, target);
    if (local === ".." || local.startsWith(`..${path.sep}`) || path.isAbsolute(local)) return null;
    const suffixes = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
    const extension = path.extname(target);
    if (extension && !suffixes.includes(extension)) return null;
    const substitutes = {
      ".js": [".ts", ".tsx"],
      ".jsx": [".tsx"],
      ".mjs": [".mts"],
      ".cjs": [".cts"]
    };
    const candidates = extension ? [
      target,
      ...(substitutes[extension] ?? []).map(
        (suffix) => `${target.slice(0, -extension.length)}${suffix}`
      )
    ] : [
      target,
      ...suffixes.map((suffix) => `${target}${suffix}`),
      ...suffixes.map((suffix) => path.join(target, `index${suffix}`))
    ];
    const found = [];
    for (const candidate of candidates) {
      const relative = path.relative(root, candidate);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
        return null;
      let current = root;
      let entry;
      const parts = relative.split(path.sep);
      for (const [index, part] of parts.entries()) {
        current = path.join(current, part);
        entry = lstatSync(current, { throwIfNoEntry: false });
        if (!entry) break;
        if (entry.isSymbolicLink()) return null;
        if (index < parts.length - 1 && !entry.isDirectory()) {
          entry = void 0;
          break;
        }
      }
      if (extension && candidate === target && entry) {
        if (!entry.isFile() || candidate === from) return null;
        return { path: candidate, source: readFileSync(candidate, "utf8") };
      }
      if (entry?.isFile()) found.push(candidate);
    }
    if (found.length !== 1 || found[0] === from) return null;
    if (!extension && lstatSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      const manifest = path.join(target, "package.json");
      const entry = lstatSync(manifest, { throwIfNoEntry: false });
      if (entry) {
        if (!entry.isFile() || entry.isSymbolicLink()) return null;
        const value = JSON.parse(readFileSync(manifest, "utf8"));
        if (!value || typeof value !== "object" || Array.isArray(value) || ["main", "module", "browser", "exports", "imports"].some((key) => key in value)) {
          return null;
        }
      }
    }
    const selected = found[0];
    return { path: selected, source: readFileSync(selected, "utf8") };
  } catch {
    return null;
  }
}
function matchCensusFacts(facts, tests) {
  if (!facts) return new Set(tests.map((_, index) => index));
  const occurrences = /* @__PURE__ */ new Map();
  for (const test of tests)
    occurrences.set(test.identity, (occurrences.get(test.identity) ?? 0) + 1);
  const unknown = [];
  for (const [index, test] of tests.entries()) {
    const line = test.line;
    const exact = facts.tests.filter((fact) => fact.identity === test.identity);
    const ranged = line === null ? [] : facts.tests.filter(
      (fact) => fact.identity === null && fact.registration !== null && line >= fact.registration.startLine && line <= fact.registration.endLine
    );
    const match = exact.length === 1 ? exact[0] : exact.length === 0 ? ranged[0] : void 0;
    if (test.unsupported || occurrences.get(test.identity) !== 1 || exact.length > 1 || !match || match.unsupported || exact.length === 1 && ranged.length > 0 || exact.length === 0 && (ranged.length !== 1 || facts.unknownRegistrations) || line !== null && match.registration !== null && (line < match.registration.startLine || line > match.registration.endLine)) {
      unknown.push(index);
    }
  }
  return new Set(unknown);
}

export {
  resolveVitestRunnerIdentities,
  readCensusModule,
  matchCensusFacts
};
