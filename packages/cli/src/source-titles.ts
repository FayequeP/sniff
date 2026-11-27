import { isAbsolute, posix, relative } from "node:path";
import { BudgetExceeded, type RunBudget } from "./budget.js";
import { git } from "./diff.js";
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
  const sources = new Map<string, string | null>();
  const matchedTitles = new Map<string, string | null>();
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
    const separator = name.includes(" › ") ? " › " : name.includes("::") ? "::" : "";
    const [file, ...parts] = separator ? name.split(separator) : [fallbackFile, name];
    if (!file || isAbsolute(file) || /[\0\r\n\\]/.test(file)) continue;
    const path = posix.normalize(posix.join(base, file));
    if (path === ".." || path.startsWith("../") || path.startsWith("/")) continue;
    if (!sources.has(path)) {
      try {
        sources.set(path, git(root, ["show", "--no-textconv", `${head}:${path}`], budget));
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        sources.set(path, null);
      }
    }
    const source = sources.get(path);
    if (!source) continue;
    const runtimeTitle = parts.at(-1)?.split(" > ").at(-1);
    if (!runtimeTitle) continue;
    const key = JSON.stringify([path, runtimeTitle]);
    if (!matchedTitles.has(key)) {
      let label: string | null = null;
      for (const [index, line] of source.split("\n").entries()) {
        const test =
          /\b(?:it|test)(?:\.(?:only|skip|todo|concurrent|sequential|fails))*\s*\(\s*(["'`])([^"'`\\\r\n]*)\1\s*[,)]/g;
        const python = /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/.exec(line);
        const literal = [...line.matchAll(test)].find(
          (match) => match[2] === runtimeTitle && !(match[1] === "`" && match[2].includes("${")),
        )?.[2];
        const matched = literal ?? (python?.[1] === runtimeTitle ? python[1] : undefined);
        if (!matched) continue;
        label = `${path}:${index + 1} — ${matched}`;
        break;
      }
      matchedTitles.set(key, label);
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
  return mutant.tests.map(
    (name) => trusted?.get(name) ?? `${mutant.file}:${mutant.line} (dynamic test name)`,
  );
}

export function displayFindingTest(verdict: Verdict, finding: WeakeningFinding): string {
  return (
    (finding.test && titles.get(verdict)?.get(finding)?.get(finding.test)) ||
    `${finding.file}:${finding.line} (dynamic test name)`
  );
}
