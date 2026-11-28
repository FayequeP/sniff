import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { type ParserPlugin, parse } from "@babel/parser";
import type { Node, Statement } from "@babel/types";

type FunctionNode = Extract<
  Node,
  { type: "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression" }
>;

function parseFile(file: string) {
  const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(file) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(file)) plugins.push("jsx");
  return parse(readFileSync(file, "utf8"), { sourceType: "unambiguous", plugins }).program;
}

function property(node: Node, computed: boolean): string | null {
  if (!computed && node.type === "Identifier") return node.name;
  return node.type === "StringLiteral" ? node.value : null;
}

function requestOf(node: Node): string | null {
  if (node.type === "AwaitExpression") return requestOf(node.argument);
  const request =
    node.type === "ImportExpression"
      ? node.source
      : node.type === "CallExpression" &&
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments.length === 1
        ? node.arguments[0]
        : undefined;
  return request?.type === "StringLiteral" ? request.value : null;
}

type EvidenceEvent =
  | { kind: "test"; names: string[]; callback: FunctionNode | null; inactive: boolean }
  | {
      kind: "beforeAll" | "afterAll";
      callback: FunctionNode;
      inactive: boolean;
      scopeSize: number;
    }
  | { kind: "table"; rows: number; events: EvidenceEvent[]; inactive: boolean };

function flattenEvidence(events: EvidenceEvent[]): Exclude<EvidenceEvent, { kind: "table" }>[] {
  return events.flatMap((event) =>
    event.kind === "table" ? flattenEvidence(event.events) : [event],
  );
}

function evidenceCount(events: EvidenceEvent[]): number {
  return events.reduce(
    (count, event) =>
      count +
      (event.kind === "test"
        ? 1
        : event.kind === "table"
          ? event.rows * evidenceCount(event.events)
          : 0),
    0,
  );
}

export interface AssertionEvidence {
  events: EvidenceEvent[];
  owners: number[];
  delayed: number[];
  leakingHooks: number[];
  delayedHooks: number[];
  dynamic: boolean;
  collectionUnsupported: boolean;
  shouldActivated: boolean;
  shouldExports: string[];
  shouldInstallExports: string[];
  crossFileSafe: boolean;
  sourceWrites: string[] | null;
}

function visit(
  node: Node,
  callback: (node: Node, parent?: Node) => void,
  parent?: Node,
  descend?: (node: Node, parent?: Node) => boolean,
  leave?: (node: Node, parent?: Node) => void,
): void {
  if (descend && !descend(node, parent)) return;
  callback(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (
      [
        "loc",
        "start",
        "end",
        "extra",
        "leadingComments",
        "innerComments",
        "trailingComments",
      ].includes(key)
    )
      continue;
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (child && typeof child === "object" && typeof child.type === "string")
        visit(child as Node, callback, node, descend, leave);
    }
  }
  leave?.(node, parent);
}

function bindingNames(pattern: Node): string[] {
  if (pattern.type === "Identifier") return [pattern.name];
  if (pattern.type === "RestElement") return bindingNames(pattern.argument);
  if (pattern.type === "AssignmentPattern") return bindingNames(pattern.left);
  if (pattern.type === "ObjectPattern")
    return pattern.properties.flatMap((item) =>
      item.type === "RestElement" ? bindingNames(item.argument) : bindingNames(item.value),
    );
  if (pattern.type === "ArrayPattern")
    return pattern.elements.flatMap((item) => (item ? bindingNames(item) : []));
  return [];
}

function isFunction(node: Node | null | undefined): node is FunctionNode {
  return Boolean(
    node &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression"),
  );
}

function literalTable(node: Node | null | undefined): number | null {
  if (node?.type !== "ArrayExpression") return null;
  const literal = (value: Node | null): boolean => {
    if (!value) return false;
    if (
      [
        "StringLiteral",
        "NumericLiteral",
        "BooleanLiteral",
        "NullLiteral",
        "BigIntLiteral",
      ].includes(value.type)
    )
      return true;
    if (value.type === "UnaryExpression" && ["+", "-"].includes(value.operator))
      return literal(value.argument);
    if (value.type === "ArrayExpression") return value.elements.every(literal);
    if (value.type === "ObjectExpression")
      return value.properties.every(
        (item) => item.type === "ObjectProperty" && !item.computed && literal(item.value as Node),
      );
    return false;
  };
  return node.elements.every(literal) ? node.elements.length : null;
}

function registration(call: Node): {
  name: string;
  modifier: string | null;
  table: boolean;
  rows: number | null;
} | null {
  if (call.type !== "CallExpression") return null;
  let target: Node = call.callee;
  let table = false;
  let rows: number | null = null;
  if (
    target.type === "CallExpression" &&
    target.callee.type === "MemberExpression" &&
    property(target.callee.property, target.callee.computed) === "each"
  ) {
    table = true;
    rows = target.arguments.length === 1 ? literalTable(target.arguments[0]) : null;
    target = target.callee.object as Node;
  } else if (
    target.type === "TaggedTemplateExpression" &&
    target.tag.type === "MemberExpression" &&
    property(target.tag.property, target.tag.computed) === "each"
  ) {
    table = true;
    const lines = target.quasi.quasis[0]?.value.cooked
      ?.split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    rows =
      target.quasi.expressions.length === 0 && lines && lines.length > 1 ? lines.length - 1 : null;
    target = target.tag.object as Node;
  }
  let modifier: string | null = null;
  if (target.type === "MemberExpression") {
    modifier = property(target.property, target.computed);
    target = target.object as Node;
  }
  if (target.type !== "Identifier" || !["test", "it", "describe"].includes(target.name))
    return null;
  return { name: target.name, modifier, table, rows };
}

export function assertionEvidence(file: string, root: string): AssertionEvidence | null {
  return scanAssertionEvidence(file, root, true, false);
}

function scanAssertionEvidence(
  file: string,
  root: string,
  followHelpers: boolean,
  initializationOnly: boolean,
): AssertionEvidence | null {
  try {
    const program = parseFile(file);
    const realRoot = realpathSync(root);
    type Binding = { source?: string; member?: string; value?: Node };
    type Scope = { parent: Scope | null; functionScope: boolean; bindings: Map<string, Binding> };
    const scopes = new WeakMap<Node, Scope>();
    let scope: Scope = { parent: null, functionScope: true, bindings: new Map() };
    const hasFunctionScope = (node: Node) =>
      isFunction(node) ||
      node.type === "ObjectMethod" ||
      node.type === "ClassMethod" ||
      node.type === "ClassPrivateMethod";
    const isScope = (node: Node) =>
      hasFunctionScope(node) ||
      [
        "BlockStatement",
        "CatchClause",
        "ForStatement",
        "ForInStatement",
        "ForOfStatement",
        "SwitchStatement",
      ].includes(node.type);
    const bind = (target: Scope, pattern: Node, binding: Binding = {}) => {
      for (const name of bindingNames(pattern)) target.bindings.set(name, binding);
    };
    visit(
      program,
      (node, parent) => {
        if (node.type === "FunctionDeclaration" && node.id) bind(scope, node.id, { value: node });
        if (node.type === "ClassDeclaration" && node.id) bind(scope, node.id);
        if (isScope(node))
          scope = { parent: scope, functionScope: hasFunctionScope(node), bindings: new Map() };
        scopes.set(node, scope);
        if (
          isFunction(node) ||
          node.type === "ObjectMethod" ||
          node.type === "ClassMethod" ||
          node.type === "ClassPrivateMethod"
        ) {
          if (node.type === "FunctionExpression" && node.id) bind(scope, node.id);
          for (const param of node.params) bind(scope, param);
        }
        if (node.type === "CatchClause" && node.param) bind(scope, node.param);
        if (node.type === "ImportDeclaration") {
          for (const specifier of node.specifiers) {
            scope.bindings.set(specifier.local.name, {
              source: node.source.value,
              member:
                specifier.type === "ImportSpecifier"
                  ? (property(specifier.imported, false) ?? undefined)
                  : undefined,
            });
          }
        }
        if (node.type === "VariableDeclarator" && parent?.type === "VariableDeclaration") {
          let target = scope;
          if (parent.kind === "var")
            while (!target.functionScope && target.parent) target = target.parent;
          const value = parent.kind === "const" ? (node.init ?? undefined) : undefined;
          if (node.id.type === "ObjectPattern" && value) {
            for (const item of node.id.properties) {
              if (item.type === "ObjectProperty") {
                const member = property(item.key, item.computed);
                const direct =
                  item.value.type === "Identifier" ||
                  (item.value.type === "AssignmentPattern" &&
                    item.value.left.type === "Identifier");
                bind(target, item.value, member && direct ? { value, member } : {});
              } else bind(target, item.argument);
            }
          } else bind(target, node.id, value ? { value } : {});
        }
      },
      undefined,
      undefined,
      (node) => {
        if (isScope(node) && scope.parent) scope = scope.parent;
      },
    );
    let genuineVitest = false;
    try {
      genuineVitest =
        realpathSync(createRequire(file).resolve("vitest/package.json")) ===
        realpathSync(createRequire(path.join(root, "package.json")).resolve("vitest/package.json"));
    } catch {}
    visit(program, (node) => {
      if (
        node.type === "CallExpression" &&
        node.callee.type === "MemberExpression" &&
        ["mock", "doMock"].includes(property(node.callee.property, node.callee.computed) ?? "") &&
        node.arguments[0]?.type === "StringLiteral" &&
        node.arguments[0].value === "vitest"
      )
        genuineVitest = false;
    });
    let trustedCompletion = true;
    type Origin = "vitest" | "completion" | "chai" | "should";
    const memberOrigin = (origin: Origin | null, member?: string): Origin | null => {
      if (origin === "vitest" && member === "onTestFinished")
        return trustedCompletion ? "completion" : null;
      if (origin === "vitest" && member === "chai") return "chai";
      if (
        ((origin === "vitest" || origin === "chai") && member === "should") ||
        (origin === "chai" && member === "Should")
      )
        return "should";
      return member ? null : origin;
    };
    const bindingOf = (node: Node, name: string) => {
      let current = scopes.get(node);
      while (current && !current.bindings.has(name)) current = current.parent ?? undefined;
      return current?.bindings.get(name);
    };
    const originOf = (node: Node, seen = new Set<Binding>()): Origin | null => {
      if (node.type === "Identifier") {
        const binding = bindingOf(node, node.name);
        if (!binding || seen.has(binding)) return null;
        const next = new Set(seen).add(binding);
        const source =
          binding.source === "vitest" && genuineVitest
            ? "vitest"
            : binding.source === "chai"
              ? "chai"
              : null;
        return memberOrigin(binding.value ? originOf(binding.value, next) : source, binding.member);
      }
      if (node.type === "MemberExpression") {
        const member = property(node.property, node.computed);
        if (!member) return null;
        return memberOrigin(originOf(node.object as Node, seen), member);
      }
      const request = requestOf(node);
      const imported = node.type === "AwaitExpression" ? node.argument : node;
      if (request === "vitest" && genuineVitest && imported.type === "ImportExpression")
        return "vitest";
      if (
        request === "chai" &&
        (imported.type === "ImportExpression" ||
          (imported.type === "CallExpression" &&
            imported.callee.type === "Identifier" &&
            imported.callee.name === "require" &&
            !bindingOf(imported.callee, "require")))
      )
        return "chai";
      return null;
    };
    visit(program, (node) => {
      if (
        node.type === "CallExpression" &&
        node.arguments[0] &&
        originOf(node.arguments[0] as Node) === "vitest" &&
        ((node.arguments[1]?.type === "StringLiteral" &&
          node.arguments[1].value === "onTestFinished") ||
          (node.callee.type === "MemberExpression" &&
            ["spyOn", "defineProperty", "set"].includes(
              property(node.callee.property, node.callee.computed) ?? "",
            ) &&
            node.arguments[1]?.type !== "StringLiteral"))
      )
        trustedCompletion = false;
      if (
        node.type === "AssignmentExpression" &&
        node.left.type === "MemberExpression" &&
        originOf(node.left.object as Node) === "vitest" &&
        [null, "onTestFinished"].includes(property(node.left.property, node.left.computed))
      )
        trustedCompletion = false;
    });
    const known = (request: string) =>
      /^(?:(?:node:)?assert(?:\/strict)?|chai(?:\/.*)?|should(?:\/.*)?|power-assert(?:\/.*)?|@power-assert\/.*)$/.test(
        request,
      );
    const modules = new Map<string, boolean>();
    const localModule = (request: string, from = file, visited = new Set<string>()): boolean => {
      if (!request.startsWith("./") && !request.startsWith("../")) return false;
      const key = `${from}\0${request}`;
      if (modules.has(key)) return modules.get(key) as boolean;
      try {
        const target = realpathSync(createRequire(from).resolve(request));
        const relative = path.relative(realRoot, target);
        if (
          relative === ".." ||
          relative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(relative) ||
          visited.has(target) ||
          visited.size >= 12
        )
          return false;
        const next = new Set(visited).add(target);
        let found = false;
        visit(parseFile(target), (node) => {
          const request = node.type === "ImportDeclaration" ? node.source.value : requestOf(node);
          const reexport =
            node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration"
              ? node.source?.value
              : undefined;
          if (
            (request !== null && (known(request) || localModule(request, target, next))) ||
            (reexport && (known(reexport) || localModule(reexport, target, next)))
          )
            found = true;
        });
        modules.set(key, found);
        return found;
      } catch {
        modules.set(key, false);
        return false;
      }
    };
    const unsupportedRequest = (request: string) => known(request) || localModule(request);
    const unsupportedNodes = new WeakMap<Node, boolean>();
    const hasUnsupported = (node: Node) => {
      if (unsupportedNodes.has(node)) return unsupportedNodes.get(node) as boolean;
      let result = false;
      visit(node, (part) => {
        const request = part.type === "ImportDeclaration" ? part.source.value : requestOf(part);
        if (request !== null && unsupportedRequest(request)) result = true;
      });
      unsupportedNodes.set(node, result);
      return result;
    };
    const expectIdentifiers = new Set(["expect"]);
    const hasExpect = (node: Node) => {
      let result = false;
      visit(node, (part) => {
        if (
          part.type === "CallExpression" &&
          ((part.callee.type === "Identifier" && expectIdentifiers.has(part.callee.name)) ||
            (part.callee.type === "MemberExpression" &&
              property(part.callee.property, part.callee.computed) === "expect"))
        )
          result = true;
      });
      return result;
    };
    const immediate = (node: Node, parent?: Node) =>
      !isFunction(node) || (parent?.type === "CallExpression" && parent.callee === node);
    const references = (node: Node, onlyImmediate = false) => {
      const result = new Set<string>();
      visit(
        node,
        (part, parent) => {
          if (part.type !== "Identifier") return;
          if (parent?.type === "MemberExpression" && parent.property === part && !parent.computed)
            return;
          if (
            parent?.type === "ObjectProperty" &&
            parent.key === part &&
            !parent.computed &&
            !parent.shorthand
          )
            return;
          result.add(part.name);
        },
        undefined,
        onlyImmediate ? immediate : undefined,
      );
      return result;
    };
    const globals = new Set<string>();
    const tainted = new Set<string>();
    const definitions: { names: string[]; value: Node }[] = [];
    const functions = new Map<string, FunctionNode>();
    const fsObjects = new Set<string>();
    const fsWriters = new Map<string, string>();
    const writeMethods = new Set([
      "writeFile",
      "writeFileSync",
      "appendFile",
      "appendFileSync",
      "truncate",
      "truncateSync",
      "rename",
      "renameSync",
      "unlink",
      "unlinkSync",
      "rm",
      "rmSync",
      "copyFile",
      "copyFileSync",
      "createWriteStream",
    ]);
    const isFs = (request: string | null) =>
      request !== null && ["fs", "node:fs", "fs/promises", "node:fs/promises"].includes(request);
    let collectionUnsupported = false;
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        const names = statement.specifiers.map((specifier) => specifier.local.name);
        for (const name of names) globals.add(name);
        if (["vitest", "@jest/globals"].includes(statement.source.value)) {
          for (const specifier of statement.specifiers) {
            if (
              specifier.type === "ImportSpecifier" &&
              property(specifier.imported, false) === "expect"
            )
              expectIdentifiers.add(specifier.local.name);
          }
        }
        if (isFs(statement.source.value)) {
          for (const specifier of statement.specifiers) {
            if (specifier.type === "ImportSpecifier") {
              const name = property(specifier.imported, false);
              if (name && writeMethods.has(name)) fsWriters.set(specifier.local.name, name);
              else if (name === "promises") fsObjects.add(specifier.local.name);
            } else fsObjects.add(specifier.local.name);
          }
        }
        if (unsupportedRequest(statement.source.value)) {
          collectionUnsupported = true;
          for (const name of names) tainted.add(name);
        }
      } else if (statement.type === "VariableDeclaration") {
        for (const declaration of statement.declarations) {
          const names = bindingNames(declaration.id);
          for (const name of names) globals.add(name);
          if (declaration.init) {
            definitions.push({ names, value: declaration.init });
            if (isFs(requestOf(declaration.init))) {
              if (declaration.id.type === "Identifier") fsObjects.add(declaration.id.name);
              else if (declaration.id.type === "ObjectPattern") {
                for (const item of declaration.id.properties) {
                  if (item.type !== "ObjectProperty") continue;
                  const name = property(item.key, item.computed);
                  if (name && writeMethods.has(name))
                    for (const binding of bindingNames(item.value)) fsWriters.set(binding, name);
                  else if (name === "promises")
                    for (const binding of bindingNames(item.value)) fsObjects.add(binding);
                }
              }
            }
            if (declaration.id.type === "Identifier" && isFunction(declaration.init))
              functions.set(declaration.id.name, declaration.init);
            if (!isFunction(declaration.init) && hasUnsupported(declaration.init))
              collectionUnsupported = true;
          }
        }
      } else if (statement.type === "FunctionDeclaration" && statement.id) {
        globals.add(statement.id.name);
        definitions.push({ names: [statement.id.name], value: statement });
        functions.set(statement.id.name, statement);
      } else if (
        statement.type === "ExpressionStatement" &&
        !registration(statement.expression) &&
        hasUnsupported(statement.expression)
      ) {
        collectionUnsupported = true;
      }
    }

    let aliasesChanged = true;
    while (aliasesChanged) {
      aliasesChanged = false;
      visit(program, (node) => {
        if (node.type !== "VariableDeclarator" || !node.init) return;
        const request = requestOf(node.init);
        const imported = request === "@jest/globals" || request === "vitest";
        if (imported && node.id.type === "ObjectPattern") {
          for (const item of node.id.properties) {
            if (item.type !== "ObjectProperty" || property(item.key, item.computed) !== "expect")
              continue;
            for (const name of bindingNames(item.value)) {
              if (!expectIdentifiers.has(name)) {
                expectIdentifiers.add(name);
                aliasesChanged = true;
              }
            }
          }
        } else if (
          node.id.type === "Identifier" &&
          node.init.type === "Identifier" &&
          expectIdentifiers.has(node.init.name) &&
          !expectIdentifiers.has(node.id.name)
        ) {
          expectIdentifiers.add(node.id.name);
          aliasesChanged = true;
        }
      });
    }

    let dynamic = false;
    const collect = (
      statements: Statement[],
      parents: string[],
      inactive: boolean,
    ): EvidenceEvent[] => {
      const events: EvidenceEvent[] = [];
      const before: EvidenceEvent[] = [];
      const after: EvidenceEvent[] = [];
      const eachHooks: FunctionNode[] = [];
      for (const statement of statements) {
        if (
          statement.type !== "ExpressionStatement" ||
          statement.expression.type !== "CallExpression"
        ) {
          if (statement.type !== "FunctionDeclaration")
            visit(statement, (node) => {
              if (registration(node)) dynamic = true;
            });
          continue;
        }
        const call = statement.expression;
        if (
          call.callee.type === "Identifier" &&
          ["beforeAll", "afterAll", "beforeEach", "afterEach"].includes(call.callee.name)
        ) {
          const argument = call.arguments[0];
          const callback =
            argument?.type === "Identifier" ? functions.get(argument.name) : argument;
          if (!isFunction(callback)) {
            continue;
          }
          if (call.callee.name === "beforeEach" || call.callee.name === "afterEach")
            eachHooks.push(callback);
          else
            (call.callee.name === "beforeAll" ? before : after).push({
              kind: call.callee.name === "beforeAll" ? "beforeAll" : "afterAll",
              callback,
              inactive,
              scopeSize: 0,
            });
          continue;
        }
        const found = registration(call);
        if (!found) {
          visit(call, (node) => {
            if (registration(node)) dynamic = true;
          });
          continue;
        }
        if (
          (found.modifier && !["skip", "todo", "only", "concurrent"].includes(found.modifier)) ||
          (found.table && found.rows === null) ||
          call.arguments[0]?.type !== "StringLiteral"
        ) {
          dynamic = true;
          continue;
        }
        const names = [...parents, call.arguments[0].value];
        const skipped = inactive || found.modifier === "skip" || found.modifier === "todo";
        const callback = call.arguments[1];
        if (found.modifier !== "todo" && !isFunction(callback)) {
          dynamic = true;
          continue;
        }
        const count = found.table ? (found.rows as number) : 1;
        if (found.name === "describe") {
          if (!isFunction(callback) || callback.async) {
            dynamic = true;
            continue;
          }
          const body: Statement[] =
            callback.body.type === "BlockStatement"
              ? callback.body.body
              : [{ type: "ExpressionStatement", expression: callback.body }];
          const nested = collect(body, names, skipped);
          const setup = body.filter(
            (part) =>
              part.type !== "ExpressionStatement" ||
              (!registration(part.expression) &&
                !(
                  part.expression.type === "CallExpression" &&
                  part.expression.callee.type === "Identifier" &&
                  ["beforeAll", "afterAll", "beforeEach", "afterEach"].includes(
                    part.expression.callee.name,
                  )
                )),
          );
          if (!skipped && setup.some(hasUnsupported)) {
            collectionUnsupported = true;
            for (const event of flattenEvidence(nested)) {
              if (event.kind === "test" && event.callback) suiteOwners.add(event.callback);
            }
          }
          if (!skipped) {
            for (const event of flattenEvidence(nested)) {
              if (event.kind === "test" && event.callback) {
                const dependencies = suiteDependencies.get(event.callback) ?? [];
                suiteDependencies.set(event.callback, [...dependencies, ...setup]);
              }
            }
          }
          if (found.table)
            events.push({ kind: "table", rows: count, events: nested, inactive: skipped });
          else events.push(...nested);
        } else {
          const event: EvidenceEvent = {
            kind: "test",
            names,
            callback: isFunction(callback) ? callback : null,
            inactive: skipped,
          };
          if (found.table)
            events.push({ kind: "table", rows: count, events: [event], inactive: skipped });
          else events.push(event);
        }
      }
      for (const event of flattenEvidence(events)) {
        if (event.kind === "test" && !event.inactive && event.callback) {
          const hooks = hookDependencies.get(event.callback) ?? [];
          hookDependencies.set(event.callback, [...hooks, ...eachHooks]);
        }
      }
      const scopeSize = evidenceCount(events);
      for (const event of [...before, ...after]) {
        if (event.kind === "beforeAll" || event.kind === "afterAll") event.scopeSize = scopeSize;
      }
      return [...before, ...events, ...after];
    };
    const hookDependencies = new Map<FunctionNode, FunctionNode[]>();
    const suiteOwners = new Set<FunctionNode>();
    const suiteDependencies = new Map<FunctionNode, Node[]>();
    const events = collect(program.body, [], false);
    const flatEvents = flattenEvidence(events);
    const callbacks = flatEvents.flatMap((event) =>
      !event.inactive && event.callback ? [event.callback] : [],
    );
    const setupStatements = program.body.flatMap((statement): Node[] => {
      if (statement.type === "ImportDeclaration" || statement.type === "FunctionDeclaration")
        return [];
      if (statement.type === "VariableDeclaration")
        return statement.declarations.flatMap((declaration) =>
          declaration.init && !isFunction(declaration.init) ? [declaration.init] : [],
        );
      if (statement.type !== "ExpressionStatement") return [statement];
      const expression = statement.expression;
      return registration(expression) ||
        (expression.type === "CallExpression" &&
          expression.callee.type === "Identifier" &&
          ["beforeAll", "afterAll", "beforeEach", "afterEach"].includes(expression.callee.name))
        ? []
        : [expression];
    });
    const roots: Node[] = [
      ...setupStatements,
      ...callbacks,
      ...[...hookDependencies.values()].flat(),
      ...[...suiteDependencies.values()].flat(),
    ];
    const visitedFunctions = new Set<string>();
    for (let index = 0; index < roots.length; index++) {
      const node = roots[index] as Node;
      for (const name of references(node, initializationOnly)) {
        const fn = functions.get(name);
        if (fn && !visitedFunctions.has(name)) {
          visitedFunctions.add(name);
          roots.push(initializationOnly ? fn.body : fn);
        }
      }
    }
    let shouldActivated = program.body.some(
      (statement) =>
        statement.type === "ImportDeclaration" &&
        /^chai\/register-should(?:\.js)?$/.test(statement.source.value),
    );
    for (const root of roots) {
      visit(
        root,
        (node) => {
          if (
            (node.type === "CallExpression" && originOf(node.callee as Node) === "should") ||
            /^chai\/register-should(?:\.js)?$/.test(requestOf(node) ?? "")
          )
            shouldActivated = true;
        },
        undefined,
        (node, parent) =>
          node === root || !hasFunctionScope(node) || parent?.type === "CallExpression",
      );
    }
    const usesShould = (node: Node) => {
      let result = false;
      visit(node, (part) => {
        if (part.type === "MemberExpression" && property(part.property, part.computed) === "should")
          result = true;
      });
      return result;
    };
    const flows: {
      locals: { names: string[]; value: Node }[];
      writes: { names: string[]; value: Node }[];
    }[] = [];
    for (const callback of callbacks) {
      const localNames = new Set(callback.params.flatMap(bindingNames));
      visit(callback.body, (node) => {
        if (node.type === "VariableDeclarator")
          for (const name of bindingNames(node.id)) localNames.add(name);
        if (node.type === "FunctionDeclaration" && node.id) localNames.add(node.id.name);
      });
      const flow: (typeof flows)[number] = { locals: [], writes: [] };
      visit(callback, (node) => {
        if (node.type === "VariableDeclarator" && node.init)
          flow.locals.push({ names: bindingNames(node.id), value: node.init });
        if (node.type !== "AssignmentExpression") return;
        const left = node.left.type === "MemberExpression" ? node.left.object : node.left;
        const names = bindingNames(left as Node);
        const local = names.filter((name) => localNames.has(name));
        if (local.length) flow.locals.push({ names: local, value: node.right });
        const shared = names.filter((name) => globals.has(name) && !localNames.has(name));
        if (shared.length) {
          definitions.push({ names: shared, value: node.right });
          flow.writes.push({ names: shared, value: node.right });
        }
        if (shared.length === 1 && isFunction(node.right))
          functions.set(shared[0] as string, node.right);
      });
      flows.push(flow);
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const definition of definitions) {
        const used = references(definition.value);
        if (!hasUnsupported(definition.value) && ![...used].some((name) => tainted.has(name)))
          continue;
        for (const name of definition.names) {
          if (!tainted.has(name)) {
            tainted.add(name);
            changed = true;
          }
        }
      }
      for (const flow of flows) {
        const local = new Set<string>();
        let localChanged = true;
        while (localChanged) {
          localChanged = false;
          for (const definition of flow.locals) {
            const used = references(definition.value);
            if (
              !hasUnsupported(definition.value) &&
              ![...used].some((name) => local.has(name) || tainted.has(name))
            )
              continue;
            for (const name of definition.names) {
              if (!local.has(name)) {
                local.add(name);
                localChanged = true;
              }
            }
          }
        }
        for (const write of flow.writes) {
          if (
            !hasUnsupported(write.value) &&
            ![...references(write.value)].some((name) => local.has(name) || tainted.has(name))
          )
            continue;
          for (const name of write.names) {
            if (!tainted.has(name)) {
              tainted.add(name);
              changed = true;
            }
          }
        }
      }
    }
    const mayExpect = (node: Node): boolean => {
      const pending = [node];
      const visited = new Set<Node>();
      while (pending.length) {
        const current = pending.pop() as Node;
        if (visited.has(current)) continue;
        visited.add(current);
        if (hasExpect(current)) return true;
        for (const name of references(current)) {
          const fn = functions.get(name);
          if (fn) pending.push(fn);
        }
      }
      return false;
    };
    const shouldBindings = new Set<Binding>();
    const shouldNamespaces = new Map<Binding, Set<string>>();
    const shouldInstallBindings = new Set<Binding>();
    const shouldInstallNamespaces = new Map<Binding, Set<string>>();
    const mayUseShould = (node: Node): boolean => {
      const pending = [node];
      const visited = new Set<Node>();
      while (pending.length) {
        const current = pending.pop() as Node;
        if (visited.has(current)) continue;
        visited.add(current);
        if (usesShould(current)) return true;
        let imported = false;
        visit(current, (part, parent) => {
          if (part.type === "Identifier") {
            if (parent?.type === "MemberExpression" && parent.property === part && !parent.computed)
              return;
            if (
              parent?.type === "ObjectProperty" &&
              parent.key === part &&
              !parent.computed &&
              !parent.shorthand
            )
              return;
            const binding = bindingOf(part, part.name);
            if (binding && shouldBindings.has(binding)) imported = true;
            if (binding?.value) pending.push(binding.value);
            if (binding && binding === scopes.get(program)?.bindings.get(part.name)) {
              for (const definition of definitions) {
                if (definition.names.includes(part.name)) pending.push(definition.value);
              }
            }
          }
          if (part.type === "MemberExpression" && part.object.type === "Identifier") {
            let binding = bindingOf(part.object, part.object.name);
            const seen = new Set<Binding>();
            while (binding?.value?.type === "Identifier" && !seen.has(binding)) {
              seen.add(binding);
              binding = bindingOf(binding.value, binding.value.name);
            }
            const exports = binding && shouldNamespaces.get(binding);
            const member = property(part.property, part.computed);
            if (exports && (!member || exports.has(member))) imported = true;
          }
        });
        if (imported) return true;
      }
      return false;
    };
    const isShouldInstaller = (node: Node, seen = new Set<Binding>()): boolean => {
      if (originOf(node) === "should") return true;
      if (node.type === "Identifier") {
        const binding = bindingOf(node, node.name);
        if (!binding || seen.has(binding)) return false;
        if (shouldInstallBindings.has(binding)) return true;
        return binding.value ? isShouldInstaller(binding.value, new Set(seen).add(binding)) : false;
      }
      if (node.type === "MemberExpression" && node.object.type === "Identifier") {
        let binding = bindingOf(node.object, node.object.name);
        while (binding?.value?.type === "Identifier" && !seen.has(binding)) {
          seen.add(binding);
          binding = bindingOf(binding.value, binding.value.name);
        }
        const exports = binding && shouldInstallNamespaces.get(binding);
        const name = property(node.property, node.computed);
        return Boolean(exports && (!name || exports.has(name)));
      }
      return false;
    };
    const mayActivateShould = (node: Node): boolean => {
      const pending = [node];
      const visited = new Set<Node>();
      while (pending.length) {
        const current = pending.pop() as Node;
        if (visited.has(current)) continue;
        visited.add(current);
        let activates = false;
        visit(
          current,
          (part) => {
            if (part.type !== "CallExpression") return;
            if (isShouldInstaller(part.callee as Node)) activates = true;
            if (part.callee.type === "Identifier") {
              const binding = bindingOf(part.callee, part.callee.name);
              if (isFunction(binding?.value)) pending.push(binding.value);
            }
          },
          undefined,
          (part, parent) =>
            part === current || !hasFunctionScope(part) || parent?.type === "CallExpression",
        );
        if (activates) return true;
      }
      return false;
    };
    const isDeferred = (callback: FunctionNode, visited = new Set<Node>()): boolean => {
      if (visited.has(callback)) return false;
      const active = new Set(visited).add(callback);
      const localFunctions = new Map<string, Node>();
      visit(callback.body, (node) => {
        if (node.type === "FunctionDeclaration" && node.id) localFunctions.set(node.id.name, node);
        if (
          node.type === "VariableDeclarator" &&
          node.id.type === "Identifier" &&
          isFunction(node.init)
        )
          localFunctions.set(node.id.name, node.init);
      });
      let escaped = false;
      visit(callback.body, (node, parent) => {
        if (node.type !== "CallExpression") return;
        if (originOf(node.callee as Node) === "completion") {
          for (const argument of node.arguments) {
            if (argument.type !== "Identifier") continue;
            const fn = localFunctions.get(argument.name) ?? functions.get(argument.name);
            if (fn && isFunction(fn) && isDeferred(fn, active)) escaped = true;
          }
        }
        if (
          originOf(node.callee as Node) !== "completion" &&
          !(node.callee.type === "Identifier" && expectIdentifiers.has(node.callee.name)) &&
          node.arguments.some((argument) => {
            if (isFunction(argument)) return mayExpect(argument);
            if (argument.type !== "Identifier") return false;
            const fn = localFunctions.get(argument.name) ?? functions.get(argument.name);
            return (fn && mayExpect(fn)) || mayExpect(argument);
          })
        )
          escaped = true;
        if (node.callee.type === "MemberExpression") {
          let target: Node = node.callee;
          let asyncMatcher = false;
          while (target.type === "MemberExpression") {
            const key = property(target.property, target.computed);
            if (key === "resolves" || key === "rejects") asyncMatcher = true;
            target = target.object as Node;
          }
          if (
            asyncMatcher &&
            target.type === "CallExpression" &&
            target.callee.type === "Identifier" &&
            expectIdentifiers.has(target.callee.name) &&
            parent?.type !== "AwaitExpression" &&
            parent?.type !== "ReturnStatement" &&
            node !== callback.body
          )
            escaped = true;
          return;
        }
        if (node.callee.type !== "Identifier") return;
        if (
          ["setTimeout", "setImmediate", "queueMicrotask"].includes(node.callee.name) &&
          node.arguments[0] &&
          (mayExpect(node.arguments[0]) ||
            hasUnsupported(node.arguments[0]) ||
            [...references(node.arguments[0])].some((name) => tainted.has(name)))
        )
          escaped = true;
        const fn = localFunctions.get(node.callee.name) ?? functions.get(node.callee.name);
        if (
          fn &&
          isFunction(fn) &&
          ((fn.async &&
            parent?.type === "ExpressionStatement" &&
            (mayExpect(fn) || hasUnsupported(fn))) ||
            isDeferred(fn, active))
        )
          escaped = true;
      });
      return escaped;
    };
    const owners: number[] = [];
    const delayed: number[] = [];
    const leakingHooks: number[] = [];
    const delayedHooks: number[] = [];
    let testIndex = 0;
    for (const [eventIndex, event] of flatEvents.entries()) {
      if (event.kind !== "test") {
        if (!event.inactive && mayExpect(event.callback)) leakingHooks.push(eventIndex);
        if (!event.inactive && isDeferred(event.callback)) delayedHooks.push(eventIndex);
        continue;
      }
      const callback = event.callback;
      if (!event.inactive && callback) {
        const local = new Set(callback.params.flatMap(bindingNames));
        visit(callback.body, (node) => {
          if (node.type === "VariableDeclarator")
            for (const name of bindingNames(node.id)) local.add(name);
          if (node.type === "FunctionDeclaration" && node.id) local.add(node.id.name);
        });
        if (
          (hookDependencies.get(callback) ?? []).some(
            (hook) =>
              hasUnsupported(hook) || [...references(hook)].some((name) => tainted.has(name)),
          ) ||
          suiteOwners.has(callback) ||
          (suiteDependencies.get(callback) ?? []).some((node) =>
            [...references(node)].some((name) => tainted.has(name)),
          ) ||
          hasUnsupported(callback) ||
          [...references(callback)].some((name) => tainted.has(name) && !local.has(name))
        )
          owners.push(testIndex);
        if (isDeferred(callback)) delayed.push(testIndex);
      }
      testIndex++;
    }
    visit(program, (node) => {
      if (node.type !== "VariableDeclarator" || !node.init || !isFs(requestOf(node.init))) return;
      if (node.id.type === "Identifier") fsObjects.add(node.id.name);
      else if (node.id.type === "ObjectPattern") {
        for (const item of node.id.properties) {
          if (item.type !== "ObjectProperty") continue;
          const name = property(item.key, item.computed);
          if (name && writeMethods.has(name))
            for (const binding of bindingNames(item.value)) fsWriters.set(binding, name);
          else if (name === "promises")
            for (const binding of bindingNames(item.value)) fsObjects.add(binding);
        }
      }
    });
    const sourceWrites = new Set<string>();
    let unknownWrite = false;
    const writer = (node: Node): string | null => {
      if (node.type === "Identifier") return fsWriters.get(node.name) ?? null;
      if (node.type === "MemberExpression") {
        const method = property(node.property, node.computed);
        let object: Node = node.object as Node;
        while (object.type === "MemberExpression") object = object.object as Node;
        if (
          method &&
          writeMethods.has(method) &&
          ((object.type === "Identifier" && fsObjects.has(object.name)) || isFs(requestOf(object)))
        )
          return method;
      }
      return null;
    };
    const scanWrite = (node: Node, parent?: Node) => {
      if (
        !followHelpers &&
        !initializationOnly &&
        ((parent?.type === "AssignmentExpression" && parent.right === node) ||
          (parent?.type === "VariableDeclarator" && parent.init === node) ||
          (parent?.type === "ObjectProperty" && parent.value === node)) &&
        writer(node)
      )
        unknownWrite = true;
      if (node.type !== "CallExpression") return;
      const name = writer(node.callee as Node);
      if (!name) return;
      const count = /^(?:rename|copyFile)/.test(name) ? 2 : 1;
      for (const argument of node.arguments.slice(0, count)) {
        if (argument.type === "StringLiteral") sourceWrites.add(path.resolve(root, argument.value));
        else if (argument.type === "Identifier" && argument.name === "__filename")
          sourceWrites.add(file);
        else unknownWrite = true;
      }
    };
    for (let index = 0; index < roots.length; index++) {
      const node = roots[index] as Node;
      visit(node, scanWrite, undefined, initializationOnly ? immediate : undefined);
    }
    if (followHelpers) {
      const requests = new Map<string, boolean>();
      const addRequest = (request: string, used: boolean) =>
        requests.set(request, used || requests.get(request) === true);
      const usedNames = new Set(roots.flatMap((node) => [...references(node)]));
      const initializers = new Set<Node>();
      for (const statement of program.body) {
        if (statement.type === "ImportDeclaration")
          addRequest(
            statement.source.value,
            statement.specifiers.some((specifier) => usedNames.has(specifier.local.name)),
          );
        if (
          (statement.type === "ExportNamedDeclaration" ||
            statement.type === "ExportAllDeclaration") &&
          statement.source
        )
          addRequest(statement.source.value, false);
        if (statement.type === "VariableDeclaration") {
          for (const declaration of statement.declarations) {
            if (!declaration.init) continue;
            const object =
              declaration.init.type === "MemberExpression"
                ? (declaration.init.object as Node)
                : declaration.init;
            const request = requestOf(object);
            if (request === null) continue;
            initializers.add(declaration.init);
            addRequest(
              request,
              bindingNames(declaration.id).some((name) => usedNames.has(name)),
            );
          }
        }
      }
      for (const node of roots) {
        if (initializers.has(node)) continue;
        visit(node, (part) => {
          const request = requestOf(part);
          if (request !== null) addRequest(request, true);
        });
      }
      for (const [request, used] of requests) {
        if (!request.startsWith("./") && !request.startsWith("../")) continue;
        try {
          const target = realpathSync(createRequire(file).resolve(request));
          const relative = path.relative(realRoot, target);
          if (
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative) ||
            target === file
          )
            continue;
          const helper = scanAssertionEvidence(target, root, false, !used);
          if (helper?.shouldActivated) {
            const initialization = used ? scanAssertionEvidence(target, root, false, true) : helper;
            shouldActivated ||= initialization?.shouldActivated === true;
          }
          for (const [names, bindings, namespaces] of [
            [helper?.shouldExports ?? [], shouldBindings, shouldNamespaces],
            [helper?.shouldInstallExports ?? [], shouldInstallBindings, shouldInstallNamespaces],
          ] as const) {
            if (!names.length) continue;
            const exports = new Set(names);
            for (const statement of program.body) {
              if (statement.type === "ImportDeclaration" && statement.source.value === request) {
                for (const specifier of statement.specifiers) {
                  const binding = bindingOf(specifier.local, specifier.local.name);
                  if (!binding) continue;
                  if (specifier.type === "ImportNamespaceSpecifier")
                    namespaces.set(binding, exports);
                  else if (
                    exports.has(
                      specifier.type === "ImportDefaultSpecifier"
                        ? "default"
                        : (property(specifier.imported, false) ?? ""),
                    )
                  )
                    bindings.add(binding);
                }
              }
              if (statement.type === "VariableDeclaration") {
                for (const declaration of statement.declarations) {
                  if (!declaration.init) continue;
                  const initializer = declaration.init;
                  const object =
                    initializer.type === "MemberExpression" ? initializer.object : initializer;
                  if (requestOf(object as Node) !== request) continue;
                  if (declaration.id.type === "Identifier") {
                    const binding = bindingOf(declaration.id, declaration.id.name);
                    if (!binding) continue;
                    if (initializer.type === "MemberExpression") {
                      const name = property(initializer.property, initializer.computed);
                      if (!name || exports.has(name)) bindings.add(binding);
                    } else {
                      namespaces.set(binding, exports);
                      if (exports.has("default")) bindings.add(binding);
                    }
                  } else if (declaration.id.type === "ObjectPattern") {
                    for (const item of declaration.id.properties) {
                      if (item.type !== "ObjectProperty") continue;
                      const name = property(item.key, item.computed);
                      if (name && !exports.has(name)) continue;
                      for (const local of bindingNames(item.value)) {
                        const binding = bindingOf(item.value, local);
                        if (binding) bindings.add(binding);
                      }
                    }
                  }
                }
              }
            }
          }
          if (helper?.sourceWrites === null) unknownWrite = true;
          else for (const target of helper?.sourceWrites ?? []) sourceWrites.add(target);
        } catch {}
      }
    }
    shouldActivated ||= roots.some(mayActivateShould);
    const shouldExports = new Set<string>();
    const shouldInstallExports = new Set<string>();
    const recordExport = (name: string, node: Node) => {
      if (mayUseShould(node)) shouldExports.add(name);
      if (mayActivateShould(node)) shouldInstallExports.add(name);
    };
    for (const statement of program.body) {
      if (
        statement.type === "ExpressionStatement" &&
        statement.expression.type === "AssignmentExpression" &&
        statement.expression.left.type === "MemberExpression"
      ) {
        const { left, right } = statement.expression;
        const object = left.object;
        const isExports =
          (object.type === "Identifier" &&
            object.name === "exports" &&
            !bindingOf(object, "exports")) ||
          (object.type === "MemberExpression" &&
            object.object.type === "Identifier" &&
            object.object.name === "module" &&
            !bindingOf(object.object, "module") &&
            property(object.property, object.computed) === "exports");
        const name = property(left.property, left.computed);
        if (isExports && name) recordExport(name, right);
        if (
          object.type === "Identifier" &&
          object.name === "module" &&
          !bindingOf(object, "module") &&
          name === "exports"
        ) {
          if (right.type === "ObjectExpression") {
            for (const item of right.properties) {
              if (item.type !== "ObjectProperty") continue;
              const member = property(item.key, item.computed);
              if (member) recordExport(member, item.value);
            }
          } else recordExport("default", right);
        }
      }
      if (statement.type === "ExportDefaultDeclaration")
        recordExport("default", statement.declaration);
      if (statement.type !== "ExportNamedDeclaration" || statement.source) continue;
      const declaration = statement.declaration;
      if (declaration?.type === "FunctionDeclaration" && declaration.id)
        recordExport(declaration.id.name, declaration);
      if (declaration?.type === "VariableDeclaration") {
        for (const item of declaration.declarations) {
          if (item.id.type === "Identifier" && item.init) recordExport(item.id.name, item.init);
        }
      }
      for (const specifier of statement.specifiers) {
        if (specifier.type !== "ExportSpecifier" || specifier.local.type !== "Identifier") continue;
        const local = specifier.local.name;
        const definition = definitions.find((item) => item.names.includes(local));
        const name = property(specifier.exported, false);
        if (definition && name) recordExport(name, definition.value);
      }
    }
    if (shouldActivated) {
      let index = 0;
      for (const event of flatEvents) {
        if (event.kind !== "test") continue;
        const callback = event.callback;
        if (
          !event.inactive &&
          callback &&
          (mayUseShould(callback) ||
            (hookDependencies.get(callback) ?? []).some(mayUseShould) ||
            (suiteDependencies.get(callback) ?? []).some(mayUseShould)) &&
          !owners.includes(index)
        )
          owners.push(index);
        index++;
      }
    }
    return {
      events,
      owners,
      delayed,
      leakingHooks,
      delayedHooks,
      dynamic,
      collectionUnsupported,
      shouldActivated,
      shouldExports: [...shouldExports],
      shouldInstallExports: [...shouldInstallExports],
      crossFileSafe: delayed.length === 0 && leakingHooks.length === 0 && delayedHooks.length === 0,
      sourceWrites: unknownWrite ? null : [...sourceWrites],
    };
  } catch {
    return null;
  }
}

export function matchAssertionEvidence(
  evidence: AssertionEvidence | null,
  tests: { identity: string; status: string; unsupported?: boolean }[],
  runner: "jest" | "vitest",
): { owners: Set<number>; unreliable: Set<number> } {
  const all = () => new Set(tests.map((_, index) => index));
  if (!evidence || evidence.dynamic) return { owners: all(), unreliable: all() };
  const flat = flattenEvidence(evidence.events);
  const templates = flat.filter((event) => event.kind === "test");
  const ownerTemplates = new Set(evidence.owners.map((index) => templates[index]));
  const delayedTemplates = new Set(evidence.delayed.map((index) => templates[index]));
  const leakingHooks = new Set(evidence.leakingHooks.map((index) => flat[index]));
  const delayedHooks = new Set(evidence.delayedHooks.map((index) => flat[index]));
  const matches = (event: (typeof templates)[number], identity: string) =>
    identity === JSON.stringify(event.names);
  const owners = new Set<number>();
  const unreliable = new Set<number>();
  let position = 0;
  let aligned = true;
  const nextRunnable = (start: number) =>
    tests.findIndex(
      (test, index) => index >= start && (test.status === "passed" || test.status === "failed"),
    );
  for (const event of evidence.events) {
    if (event.kind === "test") {
      const test = tests[position];
      if (
        !test ||
        !matches(event, test.identity) ||
        (event.inactive && !["skipped", "todo"].includes(test.status))
      )
        aligned = false;
      if (ownerTemplates.has(event) || test?.unsupported) owners.add(position);
      if (delayedTemplates.has(event))
        for (let index = position; index < tests.length; index++) unreliable.add(index);
      position++;
    } else if (event.kind === "table") {
      const start = position;
      const end = start + event.rows * evidenceCount(event.events);
      const group = flattenEvidence(event.events);
      if (end > tests.length) aligned = false;
      if (
        event.inactive &&
        tests.slice(start, end).some((test) => !["skipped", "todo"].includes(test.status))
      )
        aligned = false;
      if (
        group.some((item) => item.kind === "test" && ownerTemplates.has(item)) ||
        tests.slice(start, end).some((test) => test.unsupported)
      )
        for (let index = start; index < Math.min(end, tests.length); index++) owners.add(index);
      if (group.some((item) => item.kind === "test" && delayedTemplates.has(item)))
        for (let index = start; index < tests.length; index++) unreliable.add(index);
      if (
        runner === "jest" &&
        tests.slice(start, end).some((test) => ["passed", "failed"].includes(test.status)) &&
        group.some((item) => leakingHooks.has(item) || delayedHooks.has(item))
      ) {
        if (group.some((item) => delayedHooks.has(item))) {
          for (let index = start; index < tests.length; index++) unreliable.add(index);
        } else {
          for (let index = start; index < Math.min(end, tests.length); index++)
            unreliable.add(index);
          const next = nextRunnable(end);
          if (next >= 0) unreliable.add(next);
        }
      }
      position = end;
    } else if (runner === "jest" && (leakingHooks.has(event) || delayedHooks.has(event))) {
      const start = event.kind === "beforeAll" ? position : position - event.scopeSize;
      if (
        tests
          .slice(start, start + event.scopeSize)
          .some((test) => ["passed", "failed"].includes(test.status))
      ) {
        if (delayedHooks.has(event)) {
          for (let index = position; index < tests.length; index++) unreliable.add(index);
        } else {
          const next = nextRunnable(position);
          if (next >= 0) unreliable.add(next);
        }
      }
    }
  }
  aligned &&= position === tests.length;
  if (!aligned) {
    const independent = evidence.events.filter((event) => event.kind === "test");
    const unknown = new Set<number>();
    for (const [index, test] of tests.entries()) {
      const candidates = independent.filter((event) => matches(event, test.identity));
      if (
        candidates.length !== 1 ||
        tests.filter((item) => item.identity === test.identity).length !== 1 ||
        ownerTemplates.has(candidates[0]) ||
        test.unsupported ||
        evidence.delayed.length > 0 ||
        evidence.leakingHooks.length > 0 ||
        evidence.delayedHooks.length > 0
      )
        unknown.add(index);
    }
    return { owners: unknown, unreliable: new Set(unknown) };
  }
  const ambiguousOwners = new Set([...owners].map((index) => tests[index]?.identity));
  const ambiguousCounts = new Set([...unreliable].map((index) => tests[index]?.identity));
  for (const [index, test] of tests.entries()) {
    if (ambiguousOwners.has(test.identity)) owners.add(index);
    if (ambiguousCounts.has(test.identity)) unreliable.add(index);
  }
  return { owners, unreliable };
}
