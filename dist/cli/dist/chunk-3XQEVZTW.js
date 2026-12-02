import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  REDACTED,
  TRUNCATED
} from "./chunk-YXJWSRQE.js";
import {
  git
} from "./chunk-XQ6A5YRK.js";
import {
  BudgetExceeded
} from "./chunk-GDPUUGRM.js";

// ../cli/src/source-titles.ts
import { isAbsolute, posix, relative } from "node:path";
var titles = /* @__PURE__ */ new WeakMap();
function rememberSourceTitles(verdict, root, cwd, head, budget) {
  const trusted = /* @__PURE__ */ new Map();
  const sources = /* @__PURE__ */ new Map();
  const matchedTitles = /* @__PURE__ */ new Map();
  const local = relative(root, cwd).replaceAll("\\", "/");
  const names = verdict.mutants.flatMap(
    (mutant) => [...new Set(mutant.tests)].map((name) => ({ name, local, fallbackFile: "", item: mutant }))
  );
  names.push(
    ...verdict.weakening.flatMap(
      (finding) => finding.test ? [{ name: finding.test, local: "", fallbackFile: finding.file, item: finding }] : []
    )
  );
  for (const { name, local: base, fallbackFile, item } of names) {
    budget?.check();
    if (name.includes(REDACTED) || name.includes(TRUNCATED) || fallbackFile.includes(REDACTED) || fallbackFile.includes(TRUNCATED))
      continue;
    const separator = name.includes(" \u203A ") ? " \u203A " : name.includes("::") ? "::" : "";
    const [file, ...parts] = separator ? name.split(separator) : [fallbackFile, name];
    if (!file || isAbsolute(file) || /[\0\r\n\\]/.test(file)) continue;
    const path = posix.normalize(posix.join(base, file));
    if (path === ".." || path.startsWith("../") || path.startsWith("/")) continue;
    const pythonFile = path.endsWith(".py");
    if (!pythonFile && !/\.(?:[cm]?[jt]s)$/i.test(path)) continue;
    if (!sources.has(path)) {
      try {
        const source2 = git(root, ["show", "--no-textconv", `${head}:${path}`], budget);
        let dynamicCalls = false;
        if (!pythonFile) {
          const literalCall = /(?:it|test)(?:\s*\.\s*(?:only|skip|todo|concurrent|sequential|fails))*\s*\(\s*(["'])([^"'\\\r\n]*)\1\s*[,)]/y;
          for (const match of source2.matchAll(/\b(?:it|test)(?:\s*\.\s*\w+)*\s*\(/g)) {
            literalCall.lastIndex = match.index;
            if (!literalCall.test(source2)) {
              dynamicCalls = true;
              break;
            }
          }
        }
        const unsupported = /\\\r?\n|\r(?!\n)|[\u2028\u2029\0]/.test(source2) || (pythonFile ? source2.includes('"""') || source2.includes("'''") || /[^\p{ASCII}]/u.test(source2) : source2.includes("\\") || /\/\*|`|<!--|-->|<\s*(?:>|[A-Za-z])|\b(?:it|test)\s*\?\.|\b(?:it|test)\s+as\s+\w+|\b(?:const|let|var)\s+\w+\s*=\s*(?:it|test)\b/.test(
          source2
        ) || dynamicCalls);
        sources.set(path, { text: source2, supported: !unsupported });
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        sources.set(path, null);
      }
    }
    const source = sources.get(path);
    if (!source) continue;
    if (!source.supported) {
      const itemTitles2 = trusted.get(item) ?? /* @__PURE__ */ new Map();
      itemTitles2.set(name, `${path} (dynamic test name)`);
      trusted.set(item, itemTitles2);
      continue;
    }
    const runtimeTitle = parts.at(-1);
    if (!runtimeTitle || runtimeTitle.includes(" > ")) {
      const itemTitles2 = trusted.get(item) ?? /* @__PURE__ */ new Map();
      itemTitles2.set(name, `${path} (dynamic test name)`);
      trusted.set(item, itemTitles2);
      continue;
    }
    const key = JSON.stringify([path, runtimeTitle]);
    if (!matchedTitles.has(key)) {
      const candidates = [];
      for (const [index, line] of source.text.split("\n").entries()) {
        const jsTitle = pythonFile ? void 0 : /^\s*(?:it|test)(?:\.(?:only|skip|todo|concurrent|sequential|fails))*\s*\(\s*(["'])([^"'\\\r\n]*)\1\s*[,)]/.exec(
          line
        )?.[2];
        if (jsTitle === runtimeTitle) {
          candidates.push({ title: jsTitle, label: `${path}:${index + 1} \u2014 ${jsTitle}` });
        }
        const pythonTitle = pythonFile ? /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/.exec(line)?.[1] : void 0;
        if (pythonTitle === runtimeTitle) {
          candidates.push({ title: pythonTitle, label: `${path}:${index + 1} \u2014 ${pythonTitle}` });
        }
        if (candidates.length > 1) break;
      }
      matchedTitles.set(
        key,
        candidates.length === 1 && candidates[0]?.title === runtimeTitle && source.text.indexOf(runtimeTitle) === source.text.lastIndexOf(runtimeTitle) ? candidates[0].label : `${path} (dynamic test name)`
      );
    }
    const label = matchedTitles.get(key);
    if (!label) continue;
    const itemTitles = trusted.get(item) ?? /* @__PURE__ */ new Map();
    itemTitles.set(name, label);
    trusted.set(item, itemTitles);
  }
  budget?.check();
  titles.set(verdict, trusted);
}
function displayTestNames(verdict, mutant) {
  const trusted = titles.get(verdict)?.get(mutant);
  return mutant.tests.map((name) => trusted?.get(name) ?? `${mutant.file} (dynamic test name)`);
}
function displayFindingTest(verdict, finding) {
  return finding.test && titles.get(verdict)?.get(finding)?.get(finding.test) || `${finding.file} (dynamic test name)`;
}

export {
  rememberSourceTitles,
  displayTestNames,
  displayFindingTest
};
