import traverse, { type NodePath } from "@babel/traverse";
import type { CallExpression, Node } from "@babel/types";

export type RemovalRunner = "vitest" | "jest" | "mocha";

export interface RemovalSide {
  program: Node;
  tokens: readonly { start: number; end: number; text: string }[];
  bodies: ReadonlySet<Node>;
  vitest: boolean;
}

export interface Removal {
  baseBody: Node;
  removed: number;
  runners: RemovalRunner[];
}

const SKIPPED = new Set([
  "loc",
  "start",
  "end",
  "extra",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);
const MATCHER = /^to[A-Z]\w*$/;
const EXPECT_CHAIN = new Set(["not", "resolves", "rejects"]);
const NODE_ASSERT = new Set(["assert", "node:assert", "assert/strict", "node:assert/strict"]);
const NOT_ASSERTIONS = new Set(["AssertionError", "CallTracker"]);
const ALL_RUNNERS: RemovalRunner[] = ["vitest", "jest", "mocha"];

function* nodes(node: Node): Generator<Node> {
  yield node;
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED.has(key) || value === null || typeof value !== "object") continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === "object" && typeof (item as { type?: unknown }).type === "string")
        yield* nodes(item as Node);
    }
  }
}

export function tokenText(tokens: RemovalSide["tokens"], start: number, end: number): string[] {
  let low = 0;
  let high = tokens.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((tokens[middle] as { start: number }).start < start) low = middle + 1;
    else high = middle;
  }
  const result: string[] = [];
  for (let index = low; index < tokens.length; index++) {
    const token = tokens[index] as { start: number; end: number; text: string };
    if (token.start >= end) break;
    if (token.end <= end) result.push(token.text);
  }
  return result;
}

const text = (side: RemovalSide, start: number, end: number) => tokenText(side.tokens, start, end);

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

function outside(side: RemovalSide): { tokens: string[]; bodies: Node[] } | null {
  const bodies = [...side.bodies].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  for (const [index, body] of bodies.entries()) {
    if (body.start == null || body.end == null) return null;
    const next = bodies[index + 1];
    if (next && (next.start ?? 0) < body.end) return null;
  }
  const tokens: string[] = [];
  let current = 0;
  for (const token of side.tokens) {
    while (current < bodies.length && token.start >= ((bodies[current] as Node).end ?? 0))
      current++;
    const body = bodies[current];
    if (body && token.start >= (body.start ?? 0) && token.end <= (body.end ?? 0)) continue;
    tokens.push(token.text);
  }
  return { tokens, bodies };
}

function statements(side: RemovalSide, body: Node): { node: Node; tokens: string[] }[] | null {
  if (body.type !== "BlockStatement") return null;
  return body.body.map((node) => ({ node, tokens: text(side, node.start ?? 0, node.end ?? 0) }));
}

function assertionCall(
  statement: Node,
): { root: string; call: CallExpression; kind: "expect" | "assert" } | null {
  if (statement.type !== "ExpressionStatement") return null;
  const expression =
    statement.expression.type === "AwaitExpression"
      ? statement.expression.argument
      : statement.expression;
  if (expression.type !== "CallExpression") return null;
  const { callee } = expression;
  if (callee.type === "Identifier") return { root: callee.name, call: expression, kind: "assert" };
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  )
    return null;
  let object = callee.object;
  if (MATCHER.test(callee.property.name)) {
    while (
      object.type === "MemberExpression" &&
      !object.computed &&
      object.property.type === "Identifier" &&
      EXPECT_CHAIN.has(object.property.name)
    )
      object = object.object;
    if (
      object.type === "CallExpression" &&
      object.callee.type === "Identifier" &&
      object.callee.name === "expect"
    )
      return { root: "expect", call: expression, kind: "expect" };
  }
  if (callee.object.type === "Identifier" && !NOT_ASSERTIONS.has(callee.property.name))
    return { root: callee.object.name, call: expression, kind: "assert" };
  return null;
}

function requested(node: Node | null | undefined): string | null {
  if (
    node?.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "require" &&
    node.arguments.length === 1 &&
    node.arguments[0]?.type === "StringLiteral"
  )
    return node.arguments[0].value;
  return null;
}

function runnersFor(
  path: NodePath,
  found: NonNullable<ReturnType<typeof assertionCall>>,
  base: RemovalSide,
  head: RemovalSide,
): RemovalRunner[] | null {
  const binding = path.scope.getBinding(found.root);
  if (!binding) {
    return found.kind === "expect" ? ["jest", "vitest"] : null;
  }
  if (binding.constantViolations.length > 0 || binding.scope.path.type !== "Program") return null;
  const declaration = binding.path.node;
  const parent = binding.path.parent;
  if (found.kind === "expect") {
    if (
      binding.kind !== "module" ||
      declaration.type !== "ImportSpecifier" ||
      parent?.type !== "ImportDeclaration" ||
      parent.importKind === "type" ||
      declaration.importKind === "type" ||
      (declaration.imported.type === "Identifier"
        ? declaration.imported.name
        : declaration.imported.value) !== "expect"
    )
      return null;
    if (parent.source.value === "@jest/globals") return ["jest"];
    if (parent.source.value === "vitest" && base.vitest && head.vitest) return ["vitest"];
    return null;
  }
  const member = found.call.callee.type === "MemberExpression";
  if (
    binding.kind === "module" &&
    parent?.type === "ImportDeclaration" &&
    parent.importKind !== "type"
  ) {
    const source = parent.source.value;
    if (declaration.type === "ImportSpecifier") {
      if (declaration.importKind === "type") return null;
      const imported =
        declaration.imported.type === "Identifier"
          ? declaration.imported.name
          : declaration.imported.value;
      if (source === "chai") return imported === "assert" ? ALL_RUNNERS : null;
      if (!NODE_ASSERT.has(source) || NOT_ASSERTIONS.has(imported)) return null;
      return member && imported !== "strict" ? null : ALL_RUNNERS;
    }
    if (
      (declaration.type === "ImportDefaultSpecifier" ||
        declaration.type === "ImportNamespaceSpecifier") &&
      NODE_ASSERT.has(source)
    )
      return declaration.type === "ImportNamespaceSpecifier" && !member ? null : ALL_RUNNERS;
    return null;
  }
  if (
    !["const", "let", "var"].includes(binding.kind) ||
    declaration.type !== "VariableDeclarator" ||
    binding.scope.getBinding("require")
  )
    return null;
  const { id, init } = declaration;
  if (id.type === "Identifier") {
    const module = requested(init);
    if (module !== null && NODE_ASSERT.has(module)) return ALL_RUNNERS;
    if (
      init?.type === "MemberExpression" &&
      !init.computed &&
      init.property.type === "Identifier" &&
      init.property.name === "assert" &&
      requested(init.object) === "chai"
    )
      return ALL_RUNNERS;
    return null;
  }
  if (id.type !== "ObjectPattern") return null;
  const module = requested(init);
  const property = id.properties.find(
    (item) =>
      item.type === "ObjectProperty" &&
      item.value.type === "Identifier" &&
      item.value.name === found.root,
  );
  if (
    module === null ||
    property?.type !== "ObjectProperty" ||
    property.computed ||
    property.key.type !== "Identifier"
  )
    return null;
  const key = property.key.name;
  if (module === "chai") return key === "assert" ? ALL_RUNNERS : null;
  if (!NODE_ASSERT.has(module) || NOT_ASSERTIONS.has(key)) return null;
  return member && key !== "strict" ? null : ALL_RUNNERS;
}

function pureRemoval(
  base: RemovalSide,
  head: RemovalSide,
  baseBody: Node,
  headBody: Node,
): { removed: Node[]; calls: number } | null {
  const before = statements(base, baseBody);
  const after = statements(head, headBody);
  if (!before || !after || before.length <= after.length) return null;
  if (before.some((statement) => statement.node.type === "ReturnStatement")) return null;
  const removed: { node: Node; tokens: string[] }[] = [];
  let index = 0;
  for (const statement of before) {
    const next = after[index];
    if (next && same(statement.tokens, next.tokens)) index++;
    else removed.push(statement);
  }
  if (index !== after.length || removed.length === 0) return null;
  if (removed.some((item) => after.some((kept) => same(item.tokens, kept.tokens)))) return null;
  let calls = 0;
  for (const item of removed) {
    const found = assertionCall(item.node);
    if (!found) return null;
    const count = [...nodes(item.node)].filter((node) => {
      if (node.type !== "CallExpression") return false;
      let callee: Node = node.callee;
      if (found.kind === "assert")
        while (callee.type === "MemberExpression") callee = callee.object;
      return callee.type === "Identifier" && callee.name === found.root;
    }).length;
    if (count !== 1) return null;
    calls += count;
  }
  return { removed: removed.map((item) => item.node), calls };
}

export function removedAssertions(base: RemovalSide, head: RemovalSide): Map<Node, Removal> | null {
  const before = outside(base);
  const after = outside(head);
  if (
    !before ||
    !after ||
    before.bodies.length !== after.bodies.length ||
    !same(before.tokens, after.tokens)
  )
    return null;
  const candidates: { baseBody: Node; headBody: Node; removed: Node[]; calls: number }[] = [];
  for (const [index, baseBody] of before.bodies.entries()) {
    const headBody = after.bodies[index] as Node;
    if (
      same(
        text(base, baseBody.start ?? 0, baseBody.end ?? 0),
        text(head, headBody.start ?? 0, headBody.end ?? 0),
      )
    )
      continue;
    const removal = pureRemoval(base, head, baseBody, headBody);
    if (!removal) return null;
    candidates.push({ baseBody, headBody, ...removal });
  }
  if (candidates.length === 0) return null;
  const wanted = new Map(
    candidates.flatMap((candidate) => candidate.removed.map((node) => [node, candidate] as const)),
  );
  const runners = new Map<Node, RemovalRunner[] | null>();
  traverse({ type: "File", program: base.program } as Node, {
    enter(path) {
      if (!wanted.has(path.node)) return;
      const found = assertionCall(path.node);
      runners.set(path.node, found ? runnersFor(path, found, base, head) : null);
    },
  });
  const result = new Map<Node, Removal>();
  for (const candidate of candidates) {
    let allowed: RemovalRunner[] = ALL_RUNNERS;
    for (const node of candidate.removed) {
      const found = runners.get(node);
      if (!found) return null;
      allowed = allowed.filter((runner) => found.includes(runner));
    }
    if (allowed.length === 0) return null;
    result.set(candidate.headBody, {
      baseBody: candidate.baseBody,
      removed: candidate.calls,
      runners: allowed,
    });
  }
  return result;
}

export function importSpecifiers(program: Node): string[] {
  const found = new Set<string>();
  for (const node of nodes(program)) {
    if (
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      node.source
    )
      found.add(node.source.value);
    else if (node.type === "ImportExpression" && node.source.type === "StringLiteral")
      found.add(node.source.value);
    else if (node.type === "CallExpression" && node.arguments[0]?.type === "StringLiteral") {
      const { callee } = node;
      const name =
        callee.type === "Identifier"
          ? callee.name
          : callee.type === "Import"
            ? "import"
            : callee.type === "MemberExpression" &&
                !callee.computed &&
                callee.property.type === "Identifier"
              ? callee.property.name
              : null;
      if (
        name &&
        /^(?:require|import|mock|doMock|unmock|requireActual|importActual|requireMock|importMock)$/.test(
          name,
        )
      )
        found.add(node.arguments[0].value);
    }
  }
  return [...found];
}

const HOOKS = new Set([
  "expect",
  "assert",
  "should",
  "chai",
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
  "before",
  "after",
]);

export function assertionSites(program: Node, tokens: RemovalSide["tokens"]): string[] {
  const sites: string[] = [];
  for (const node of nodes(program)) {
    if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") continue;
    let callee: Node = node.callee;
    let hit = false;
    for (;;) {
      if (
        (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
        !callee.computed &&
        callee.property.type === "Identifier" &&
        HOOKS.has(callee.property.name)
      )
        hit = true;
      if (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression")
        callee = callee.object;
      else if (callee.type === "CallExpression" || callee.type === "OptionalCallExpression")
        callee = callee.callee;
      else break;
    }
    if (hit || (callee.type === "Identifier" && HOOKS.has(callee.name)))
      sites.push(tokenText(tokens, node.start ?? 0, node.end ?? 0).join(" "));
  }
  return sites;
}
