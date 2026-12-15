import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { parse } from "@babel/parser";
import type { AnyCensusCase, AnyCensusRun, BuiltinRunner } from "./types.js";

export interface PlantedControl {
  file: string;
  pass: string;
  fail: string;
}

const hex = (bytes: number) => randomBytes(bytes).toString("hex");

function controlName(file: string, nonce: string): string {
  const name = posix.basename(file);
  if (name.endsWith(".py")) {
    if (!/^(?:test_.*|.*_test)\.py$/.test(name)) return `test_${nonce}.py`;
    const stem = name.slice(0, -3);
    const suffix = /_tests?$/.exec(stem)?.[0] ?? "";
    return `${stem.slice(0, stem.length - suffix.length)}_${nonce}${suffix}.py`;
  }
  const dot = name.indexOf(".", 1);
  return dot < 0 ? `${nonce}-${name}` : `${name.slice(0, dot)}-${nonce}${name.slice(dot)}`;
}

function controlSource(runner: BuiltinRunner, module: boolean, pass: string, fail: string): string {
  const value = Number.parseInt(hex(4), 16);
  const other = value + 1 + Number.parseInt(hex(2), 16);
  if (runner === "pytest") {
    return `def ${pass}():\n    assert ${value} == ${value}\n\n\ndef ${fail}():\n    assert ${value} == ${other}\n`;
  }
  if (runner === "mocha") {
    const run = '(typeof it === "function" ? it : test)';
    return `${run}("${pass}", async () => {\n  if (Number("${value}") !== Number("${value}")) throw new Error("${pass}");\n});\n${run}("${fail}", async () => {\n  if (Number("${value}") !== Number("${other}")) throw new Error("${fail}");\n});\n`;
  }
  const local = `c${hex(6)}`;
  const [testName, expectName] =
    runner === "vitest" ? [`${local}t`, `${local}e`] : ["test", "expect"];
  const header =
    runner === "vitest"
      ? `import { test as ${testName}, expect as ${expectName} } from "vitest";\n`
      : module
        ? "export {};\n"
        : "";
  return `${header}${testName}("${pass}", async () => {\n  ${expectName}(${value}).toBe(${value});\n});\n${testName}("${fail}", async () => {\n  ${expectName}(${value}).toBe(${other});\n});\n`;
}

function esModuleSibling(root: string, sibling: string): boolean {
  if (!/\.[cm]?tsx?$/.test(sibling)) return false;
  try {
    const parsed = parse(readFileSync(join(root, sibling), "utf8"), {
      sourceType: "module",
      errorRecovery: true,
      plugins: sibling.endsWith("x")
        ? ["typescript", "jsx", "decorators"]
        : ["typescript", "decorators"],
    });
    if (parsed.errors?.length) return false;
    return parsed.program.body.some((node) => {
      if (node.type === "ImportDeclaration")
        return (
          node.importKind !== "type" &&
          (node.specifiers.length === 0 ||
            node.specifiers.some(
              (specifier) =>
                specifier.type !== "ImportSpecifier" || specifier.importKind !== "type",
            ))
        );
      if (node.type === "ExportAllDeclaration") return node.exportKind !== "type";
      if (node.type === "ExportDefaultDeclaration")
        return node.declaration.type !== "TSInterfaceDeclaration";
      if (node.type !== "ExportNamedDeclaration" || node.exportKind === "type") return false;
      if (node.declaration)
        return (
          !["TSInterfaceDeclaration", "TSTypeAliasDeclaration"].includes(node.declaration.type) &&
          !("declare" in node.declaration && node.declaration.declare)
        );
      return (
        node.specifiers.length === 0 ||
        node.specifiers.some(
          (specifier) => specifier.type !== "ExportSpecifier" || specifier.exportKind !== "type",
        )
      );
    });
  } catch {
    return false;
  }
}

export function plantControls(
  root: string,
  runner: BuiltinRunner,
  files: readonly string[],
): PlantedControl[] {
  const siblings = new Map<string, string>();
  for (const file of [...files].sort()) {
    const directory = runner === "mocha" ? "" : posix.dirname(file);
    if (!siblings.has(directory)) siblings.set(directory, file);
  }
  const planted: PlantedControl[] = [];
  try {
    for (const sibling of siblings.values()) {
      const control = {
        file: posix.join(posix.dirname(sibling), controlName(sibling, hex(6))),
        pass: `test_${hex(6)}`,
        fail: `test_${hex(6)}`,
      };
      writeFileSync(
        join(root, control.file),
        controlSource(runner, esModuleSibling(root, sibling), control.pass, control.fail),
        {
          flag: "wx",
        },
      );
      planted.push(control);
    }
  } catch (error) {
    removeControls(root, planted);
    throw error;
  }
  return planted;
}

export function removeControls(root: string, planted: readonly PlantedControl[]): void {
  for (const control of planted) rmSync(join(root, control.file), { force: true });
}

export interface CalibrationTarget {
  runner: BuiltinRunner;
  project: string;
  files: string[];
}

export function evaluateControls(
  run: AnyCensusRun,
  planted: readonly PlantedControl[],
): { held: boolean; detail: string | null } {
  if (run.state === "unverified")
    return { held: false, detail: `the control run was unverified: ${run.reason ?? "no reason"}` };
  const cases: AnyCensusCase[] = [...run.tests, ...(run.controls ?? [])];
  const problems: string[] = [];
  if (cases.length !== planted.length * 2)
    problems.push(`the runner reported ${cases.length} cases for ${planted.length * 2} controls`);
  for (const control of planted) {
    const outcome = (name: string) => {
      const matches = cases.filter((test) => test.file === control.file && test.name === name);
      return matches.length === 1 ? matches[0]?.status : "missing";
    };
    const pass = outcome(control.pass);
    const fail = outcome(control.fail);
    if (pass !== "passed") problems.push(`${control.file}: the must-pass control was ${pass}`);
    if (fail !== "failed") problems.push(`${control.file}: the must-fail control was ${fail}`);
  }
  return problems.length
    ? { held: false, detail: problems.join("; ") }
    : { held: true, detail: null };
}
