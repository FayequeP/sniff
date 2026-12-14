import type { Node } from "@babel/types";
import type { WeakeningFinding } from "../verdict.js";
import { jsLooseningFacts, type LooseningPattern, type LooseningSite } from "./loosening.js";

export interface CompoundSite {
  pattern: LooseningPattern;
  subject: string;
  line: number;
}

export interface CompoundCandidate {
  file: string;
  test: string;
  line: number;
  paired: CompoundSite[];
  isolated: CompoundSite[];
}

const HOOKS = new Set(["beforeEach", "afterEach", "beforeAll", "afterAll"]);
const SKIPPED = new Set([
  "start",
  "end",
  "loc",
  "extra",
  "range",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

function children(node: Node): Node[] {
  const result: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED.has(key)) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === "object" && typeof (item as Node).type === "string")
        result.push(item as Node);
    }
  }
  return result;
}

function walk(
  node: Node,
  visit: (node: Node, parent: Node | null) => void,
  parent: Node | null = null,
) {
  visit(node, parent);
  for (const child of children(node)) walk(child, visit, node);
}

function isFunction(node: Node): boolean {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "ObjectMethod" ||
    node.type === "ClassMethod"
  );
}

function references(node: Node): Set<string> {
  const names = new Set<string>();
  walk(node, (current, parent) => {
    if (current.type !== "Identifier") return;
    if (
      parent &&
      (parent.type === "FunctionDeclaration" ||
        parent.type === "FunctionExpression" ||
        parent.type === "ClassDeclaration") &&
      parent.id === current
    )
      return;
    if (
      parent &&
      (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
      parent.property === current &&
      !parent.computed
    )
      return;
    if (
      parent &&
      (parent.type === "ObjectProperty" || parent.type === "ObjectMethod") &&
      parent.key === current &&
      !parent.computed &&
      !(parent.type === "ObjectProperty" && parent.shorthand)
    )
      return;
    names.add(current.name);
  });
  return names;
}

function assertionCalls(node: Node): number {
  let count = 0;
  walk(node, (current) => {
    if (current.type !== "CallExpression" && current.type !== "OptionalCallExpression") return;
    let root: Node = current.callee;
    while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
      root = root.object;
    if (root.type === "Identifier" && (root.name === "expect" || root.name === "assert")) count++;
  });
  return count;
}

function rooted(node: Node): boolean {
  let current: Node = node;
  for (;;) {
    if (current.type === "CallExpression" || current.type === "OptionalCallExpression")
      current = current.callee;
    else if (current.type === "MemberExpression" || current.type === "OptionalMemberExpression")
      current = current.object;
    else
      return (
        current.type === "Identifier" && (current.name === "expect" || current.name === "assert")
      );
  }
}

function subjectRoot(subject: string): { root: string; text: string } | null {
  const prefix = subject.startsWith("len:") ? "len:" : subject.startsWith("calls:") ? "calls:" : "";
  let node: Node;
  try {
    node = JSON.parse(subject.slice(prefix.length)) as Node;
  } catch {
    return null;
  }
  const parts: string[] = [];
  let current = node;
  while (
    current.type === "MemberExpression" &&
    !current.computed &&
    current.property.type === "Identifier"
  ) {
    parts.unshift(current.property.name);
    current = current.object;
  }
  if (current.type !== "Identifier") return null;
  parts.unshift(current.name);
  const text = parts.join(".");
  return {
    root: current.name,
    text: prefix === "len:" ? `${text}.length` : prefix === "calls:" ? `${text} (calls)` : text,
  };
}

function simpleDeclaration(statement: Node): { name: string; init: Node } | null {
  if (statement.type !== "VariableDeclaration" || statement.declarations.length !== 1) return null;
  const [declarator] = statement.declarations;
  if (declarator?.id.type !== "Identifier" || !declarator.init) return null;
  return { name: declarator.id.name, init: declarator.init };
}

function scopeNames(fn: Node): Set<string> {
  const names = new Set<string>();
  const pattern = (target: Node | null | undefined) =>
    patternNames(target, (name) => names.add(name));
  for (const param of (fn as { params: Node[] }).params) pattern(param);
  const visit = (node: Node) => {
    if (node.type === "VariableDeclarator") pattern(node.id);
    if ((node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") && node.id)
      names.add(node.id.name);
    if (node.type === "CatchClause") pattern(node.param);
    for (const child of children(node)) if (!isFunction(child)) visit(child);
  };
  const body = (fn as { body: Node }).body;
  if (!isFunction(body)) visit(body);
  return names;
}

interface ProgramSummary {
  parents: Map<Node, Node | null>;
  topFunctions: Map<string, Node>;
  hooks: Node[];
  scopes: Map<Node, Set<string>>;
}

const summaries = new WeakMap<Node, ProgramSummary>();

function summarize(program: Node): ProgramSummary {
  const cached = summaries.get(program);
  if (cached) return cached;
  const parents = new Map<Node, Node | null>();
  const hooks: Node[] = [];
  walk(program, (node, parent) => {
    parents.set(node, parent);
    if (node.type !== "CallExpression") return;
    const callee = node.callee;
    const name =
      callee.type === "Identifier"
        ? callee.name
        : callee.type === "MemberExpression" &&
            !callee.computed &&
            callee.property.type === "Identifier"
          ? callee.property.name
          : null;
    if (name && HOOKS.has(name) && node.arguments[0]) hooks.push(node.arguments[0] as Node);
  });
  const topFunctions = new Map<string, Node>();
  if (program.type === "File" || program.type === "Program") {
    const top = program.type === "File" ? program.program.body : program.body;
    for (const statement of top) {
      const inner =
        statement.type === "ExportNamedDeclaration" && statement.declaration
          ? statement.declaration
          : statement;
      if (inner.type === "FunctionDeclaration" && inner.id) topFunctions.set(inner.id.name, inner);
      const declaration = simpleDeclaration(inner);
      if (
        declaration &&
        (declaration.init.type === "ArrowFunctionExpression" ||
          declaration.init.type === "FunctionExpression")
      )
        topFunctions.set(declaration.name, declaration.init);
    }
  }
  const summary = { parents, topFunctions, hooks, scopes: new Map<Node, Set<string>>() };
  summaries.set(program, summary);
  return summary;
}

export const MAX_COMPOUND_SITES = 8;

function patternNames(target: Node | null | undefined, add: (name: string) => void): void {
  if (!target) return;
  if (target.type === "Identifier") add(target.name);
  else if (target.type === "ObjectPattern")
    for (const property of target.properties)
      patternNames(
        property.type === "RestElement" ? property.argument : (property.value as Node),
        add,
      );
  else if (target.type === "ArrayPattern")
    for (const element of target.elements) patternNames(element, add);
  else if (target.type === "AssignmentPattern") patternNames(target.left, add);
  else if (target.type === "RestElement") patternNames(target.argument, add);
}

function boundNames(node: Node): Map<string, number> {
  const bound = new Map<string, number>();
  const add = (name: string) => bound.set(name, (bound.get(name) ?? 0) + 1);
  const pattern = (target: Node | null | undefined) => patternNames(target, add);
  walk(node, (current) => {
    if (current.type === "VariableDeclarator") pattern(current.id);
    else if (current.type === "FunctionDeclaration" || current.type === "ClassDeclaration") {
      if (current.id) add(current.id.name);
    }
    if (isFunction(current))
      for (const param of (current as { params: Node[] }).params) pattern(param);
    if (current.type === "CatchClause") pattern(current.param);
  });
  return bound;
}

function assigned(node: Node, names: Set<string>): boolean {
  let found = false;
  const target = (left: Node) => {
    walk(left, (current) => {
      if (current.type === "Identifier" && names.has(current.name)) found = true;
    });
  };
  walk(node, (current) => {
    if (current.type === "AssignmentExpression") target(current.left);
    else if (current.type === "UpdateExpression") target(current.argument);
    else if (current.type === "ForInStatement" || current.type === "ForOfStatement")
      target(current.left);
  });
  return found;
}

export function compoundCandidate(
  program: Node,
  callback: Node,
  sites: LooseningSite[],
): Pick<CompoundCandidate, "paired" | "isolated"> {
  const empty = { paired: [], isolated: [] };
  const body = (callback as { body?: Node }).body;
  if (
    sites.length < 1 ||
    sites.length > MAX_COMPOUND_SITES ||
    body?.type !== "BlockStatement" ||
    (callback as { params: Node[] }).params.length > 0
  )
    return empty;
  const statements = body.body;
  const declarations = new Map<string, { statement: Node; init: Node }>();
  for (const statement of statements) {
    const declaration = simpleDeclaration(statement);
    if (declaration) declarations.set(declaration.name, { statement, init: declaration.init });
  }
  const bound = boundNames(body);

  const { parents, topFunctions, hooks, scopes } = summarize(program);
  const outer = new Set<string>();
  for (let node = parents.get(callback) ?? null; node; node = parents.get(node) ?? null) {
    if (!isFunction(node)) continue;
    let names = scopes.get(node);
    if (!names) {
      names = scopeNames(node);
      scopes.set(node, names);
    }
    for (const name of names) outer.add(name);
  }
  const facts = new Map(
    statements.map((statement) => [
      statement,
      new Set(jsLooseningFacts(statement).map((fact) => JSON.stringify(fact))),
    ]),
  );

  const located = sites.flatMap((site) => {
    const subject = subjectRoot(site.subject);
    if (!subject) return [];
    const key = JSON.stringify(site.added);
    const holders = statements.filter((statement) => facts.get(statement)?.has(key));
    if (holders.length !== 1) return [];
    const statement = holders[0] as Node;
    if (statement.type !== "ExpressionStatement" || assertionCalls(statement) !== 1) return [];
    const declaration = declarations.get(subject.root);
    if (!declaration || bound.get(subject.root) !== 1) return [];
    const closure = new Set<string>([subject.root]);
    const exempt = new Set<Node>([statement, declaration.statement]);
    const pending = [declaration.init];
    let uncertain = false;
    while (pending.length) {
      for (const name of references(pending.pop() as Node)) {
        if (closure.has(name)) continue;
        closure.add(name);
        const local = declarations.get(name);
        if (local && bound.get(name) === 1) {
          exempt.add(local.statement);
          pending.push(local.init);
        } else if (bound.has(name)) uncertain = true;
      }
    }
    if (uncertain || [...closure].some((name) => outer.has(name))) return [];
    for (const node of exempt) if (node !== statement && assertionCalls(node) > 0) return [];
    return [
      {
        site: {
          pattern: site.pattern,
          subject: subject.text,
          line: statement.loc?.start.line ?? 0,
        },
        key: site.subject.replace(/^(?:len|calls):/, ""),
        closure,
        exempt,
      },
    ];
  });
  const unique = located.filter(
    (entry, index) => located.findIndex((other) => other.key === entry.key) === index,
  );

  const isolatedFrom = (entry: (typeof unique)[number], extra: Set<Node>): boolean => {
    const exempt = new Set([...entry.exempt, ...extra]);
    const scopes: Node[] = [...statements.filter((statement) => !exempt.has(statement)), ...hooks];
    if (assigned(callback, entry.closure) || hooks.some((hook) => !isFunction(hook))) return false;
    const reached = new Set<Node>();
    const queue = [...scopes, ...exempt];
    while (queue.length) {
      const node = queue.pop() as Node;
      walk(node, (current) => {
        if (current.type !== "CallExpression" || current.callee.type !== "Identifier") return;
        const target = topFunctions.get(current.callee.name);
        if (target && !reached.has(target)) {
          reached.add(target);
          queue.push(target);
        }
      });
    }
    const checked = [...scopes, ...reached];
    for (const node of checked) {
      if ([...references(node)].some((name) => entry.closure.has(name))) return false;
      let unseen = false;
      walk(node, (current) => {
        if (
          current.type !== "CallExpression" &&
          current.type !== "OptionalCallExpression" &&
          current.type !== "NewExpression" &&
          current.type !== "TaggedTemplateExpression"
        )
          return;
        if (current.type === "TaggedTemplateExpression" || current.type === "NewExpression") {
          unseen = true;
          return;
        }
        if (rooted(current)) return;
        if (current.callee.type === "Identifier" && topFunctions.has(current.callee.name)) return;
        unseen = true;
      });
      if (unseen) return false;
    }
    return true;
  };

  const isolated = unique.filter((entry) => isolatedFrom(entry, new Set()));
  const paired = new Set<(typeof unique)[number]>();
  for (const [index, first] of unique.entries())
    for (const second of unique.slice(index + 1))
      if (isolatedFrom(first, second.exempt) && isolatedFrom(second, first.exempt)) {
        paired.add(first);
        paired.add(second);
      }
  return {
    paired: unique.filter((entry) => paired.has(entry)).map((entry) => entry.site),
    isolated: isolated.map((entry) => entry.site),
  };
}

const X_RULES = new Set(["test_deleted", "test_skipped", "test_todo"]);

export function compoundFindings(
  candidates: readonly CompoundCandidate[],
  findings: readonly WeakeningFinding[],
): WeakeningFinding[] {
  return candidates.flatMap((candidate) => {
    const removed = findings.filter(
      (finding) =>
        X_RULES.has(finding.rule) &&
        finding.severity === "error" &&
        finding.file === candidate.file &&
        finding.test !== candidate.test,
    );
    const rules = [
      ...(candidate.paired.length >= 2 ? ["C1"] : []),
      ...(candidate.isolated.length > 0 && removed.length > 0 ? ["C3"] : []),
    ];
    if (!rules.length) return [];
    const sites = [...candidate.paired, ...(rules.includes("C3") ? candidate.isolated : [])].filter(
      (site, index, all) =>
        all.findIndex((other) => other.line === site.line && other.subject === site.subject) ===
        index,
    );
    const signals = [
      ...sites.map(
        (site) => `possible ${site.pattern} loosening on \`${site.subject}\` at line ${site.line}`,
      ),
      ...(rules.includes("C3")
        ? removed.map(
            (finding) =>
              `${finding.rule} ${finding.test === null ? "(file-level)" : `\`${finding.test}\``} at line ${finding.line}`,
          )
        : []),
    ];
    return [
      {
        rule: "assertion_loosened" as const,
        severity: "warning" as const,
        file: candidate.file,
        line: candidate.line,
        test: candidate.test,
        detail: `Correlated weak signals (rule ${rules.join(", ")}): ${signals.join("; ")}. Several weak signals in this test point the same way, which can mean the test was changed to fit the code. This is a correlation, not proof of intent, and doesn't fail the check.`,
      },
    ];
  });
}
