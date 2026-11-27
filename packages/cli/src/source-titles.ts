import { isAbsolute, posix, relative } from "node:path";
import { BudgetExceeded, type RunBudget } from "./budget.js";
import { git } from "./diff.js";
import { REDACTED, TRUNCATED } from "./redact.js";
import type { Mutant, Verdict, WeakeningFinding } from "./verdict.js";

const titles = new WeakMap<Verdict, Map<Mutant | WeakeningFinding, Map<string, string>>>();

export function rememberSourceTitles(
  verdict: Verdict,
  root: string,
  cwd: string,
  head: string,
  budget?: RunBudget,
): void {
  const trusted = new Map<Mutant | WeakeningFinding, Map<string, string>>();
  const sources = new Map<string, { text: string; supported: boolean } | null>();
  const matchedTitles = new Map<string, string>();
  const local = relative(root, cwd).replaceAll("\\", "/");
  const names: {
    name: string;
    local: string;
    fallbackFile: string;
    item: Mutant | WeakeningFinding;
  }[] = verdict.mutants.flatMap((mutant) =>
    [...new Set(mutant.tests)].map((name) => ({ name, local, fallbackFile: "", item: mutant })),
  );
  names.push(
    ...verdict.weakening.flatMap((finding) =>
      finding.test
        ? [{ name: finding.test, local: "", fallbackFile: finding.file, item: finding }]
        : [],
    ),
  );
  for (const { name, local: base, fallbackFile, item } of names) {
    budget?.check();
    if (
      name.includes(REDACTED) ||
      name.includes(TRUNCATED) ||
      fallbackFile.includes(REDACTED) ||
      fallbackFile.includes(TRUNCATED)
    )
      continue;
    const separator = name.includes(" › ") ? " › " : name.includes("::") ? "::" : "";
    const [file, ...parts] = separator ? name.split(separator) : [fallbackFile, name];
    if (!file || isAbsolute(file) || /[\0\r\n\\]/.test(file)) continue;
    const path = posix.normalize(posix.join(base, file));
    if (path === ".." || path.startsWith("../") || path.startsWith("/")) continue;
    const pythonFile = path.endsWith(".py");
    if (!pythonFile && !/\.(?:[cm]?[jt]s)$/i.test(path)) continue;
    if (!sources.has(path)) {
      try {
        const source = git(root, ["show", "--no-textconv", `${head}:${path}`], budget);
        let dynamicCalls = false;
        if (!pythonFile) {
          const literalCall =
            /(?:it|test)(?:\s*\.\s*(?:only|skip|todo|concurrent|sequential|fails))*\s*\(\s*(["'])([^"'\\\r\n]*)\1\s*[,)]/y;
          for (const match of source.matchAll(/\b(?:it|test)(?:\s*\.\s*\w+)*\s*\(/g)) {
            literalCall.lastIndex = match.index;
            if (!literalCall.test(source)) {
              dynamicCalls = true;
              break;
            }
          }
        }
        const unsupported =
          /\\\r?\n|\r(?!\n)|[\u2028\u2029\0]/.test(source) ||
          (pythonFile
            ? source.includes('"""') || source.includes("'''") || /[^\p{ASCII}]/u.test(source)
            : source.includes("\\") ||
              /\/\*|`|<!--|-->|<\s*(?:>|[A-Za-z])|\b(?:it|test)\s*\?\.|\b(?:it|test)\s+as\s+\w+|\b(?:const|let|var)\s+\w+\s*=\s*(?:it|test)\b/.test(
                source,
              ) ||
              dynamicCalls);
        sources.set(path, { text: source, supported: !unsupported });
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        sources.set(path, null);
      }
    }
    const source = sources.get(path);
    if (!source) continue;
    if (!source.supported) {
      const itemTitles = trusted.get(item) ?? new Map<string, string>();
      itemTitles.set(name, `${path} (dynamic test name)`);
      trusted.set(item, itemTitles);
      continue;
    }
    const runtimeTitle = parts.at(-1);
    if (!runtimeTitle || runtimeTitle.includes(" > ")) {
      const itemTitles = trusted.get(item) ?? new Map<string, string>();
      itemTitles.set(name, `${path} (dynamic test name)`);
      trusted.set(item, itemTitles);
      continue;
    }
    const key = JSON.stringify([path, runtimeTitle]);
    if (!matchedTitles.has(key)) {
      const candidates: { title: string; label: string }[] = [];
      for (const [index, line] of source.text.split("\n").entries()) {
        const jsTitle = pythonFile
          ? undefined
          : /^\s*(?:it|test)(?:\.(?:only|skip|todo|concurrent|sequential|fails))*\s*\(\s*(["'])([^"'\\\r\n]*)\1\s*[,)]/.exec(
              line,
            )?.[2];
        if (jsTitle === runtimeTitle) {
          candidates.push({ title: jsTitle, label: `${path}:${index + 1} — ${jsTitle}` });
        }
        const pythonTitle = pythonFile
          ? /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/.exec(line)?.[1]
          : undefined;
        if (pythonTitle === runtimeTitle) {
          candidates.push({ title: pythonTitle, label: `${path}:${index + 1} — ${pythonTitle}` });
        }
        if (candidates.length > 1) break;
      }
      matchedTitles.set(
        key,
        candidates.length === 1 &&
          candidates[0]?.title === runtimeTitle &&
          source.text.indexOf(runtimeTitle) === source.text.lastIndexOf(runtimeTitle)
          ? candidates[0].label
          : `${path} (dynamic test name)`,
      );
    }
    const label = matchedTitles.get(key);
    if (!label) continue;
    const itemTitles = trusted.get(item) ?? new Map<string, string>();
    itemTitles.set(name, label);
    trusted.set(item, itemTitles);
  }
  budget?.check();
  titles.set(verdict, trusted);
}

export function displayTestNames(verdict: Verdict, mutant: Mutant): string[] {
  const trusted = titles.get(verdict)?.get(mutant);
  return mutant.tests.map((name) => trusted?.get(name) ?? `${mutant.file} (dynamic test name)`);
}

export function displayFindingTest(verdict: Verdict, finding: WeakeningFinding): string {
  return (
    (finding.test && titles.get(verdict)?.get(finding)?.get(finding.test)) ||
    `${finding.file} (dynamic test name)`
  );
}
