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
  "range",
  "extra",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "comments",
  "tokens",
]);
const EXPECT_MATCHERS = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toBeTruthy",
  "toBeFalsy",
  "toBeNull",
  "toBeUndefined",
  "toBeDefined",
  "toBeNaN",
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toBeInstanceOf",
  "toBeTypeOf",
  "toBeOneOf",
  "toContain",
  "toContainEqual",
  "toHaveLength",
  "toHaveProperty",
  "toMatch",
  "toMatchObject",
  "toMatchSnapshot",
  "toMatchInlineSnapshot",
  "toMatchFileSnapshot",
  "toSatisfy",
  "toThrow",
  "toThrowError",
  "toThrowErrorMatchingSnapshot",
  "toThrowErrorMatchingInlineSnapshot",
  "toHaveBeenCalled",
  "toHaveBeenCalledOnce",
  "toHaveBeenCalledTimes",
  "toHaveBeenCalledWith",
  "toHaveBeenCalledExactlyOnceWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
  "toHaveBeenCalledBefore",
  "toHaveBeenCalledAfter",
  "toHaveReturned",
  "toHaveReturnedTimes",
  "toHaveReturnedWith",
  "toHaveLastReturnedWith",
  "toHaveNthReturnedWith",
  "toHaveResolved",
  "toHaveResolvedTimes",
  "toHaveResolvedWith",
  "toHaveLastResolvedWith",
  "toHaveNthResolvedWith",
  "toBeCalled",
  "toBeCalledTimes",
  "toBeCalledWith",
  "lastCalledWith",
  "nthCalledWith",
  "toReturn",
  "toReturnTimes",
  "toReturnWith",
  "lastReturnedWith",
  "nthReturnedWith",
]);
const NODE_ASSERTIONS = new Set([
  "ok",
  "equal",
  "notEqual",
  "deepEqual",
  "notDeepEqual",
  "strictEqual",
  "notStrictEqual",
  "deepStrictEqual",
  "notDeepStrictEqual",
  "partialDeepStrictEqual",
  "throws",
  "doesNotThrow",
  "rejects",
  "doesNotReject",
  "match",
  "doesNotMatch",
  "ifError",
  "fail",
]);
const CHAI_ASSERTIONS = new Set(
  `fail isOk ok isNotOk notOk equal notEqual strictEqual notStrictEqual deepEqual deepStrictEqual
  notDeepEqual isAbove isAtLeast isBelow isAtMost isTrue isNotTrue isFalse isNotFalse isNull isNotNull
  isNaN isNotNaN exists notExists isUndefined isDefined isFunction isNotFunction isObject isNotObject
  isArray isNotArray isString isNotString isNumber isNotNumber isFinite isBoolean isNotBoolean typeOf
  notTypeOf instanceOf notInstanceOf include notInclude deepInclude notDeepInclude nestedInclude
  notNestedInclude deepNestedInclude notDeepNestedInclude ownInclude notOwnInclude deepOwnInclude
  notDeepOwnInclude match notMatch property notProperty propertyVal notPropertyVal deepPropertyVal
  notDeepPropertyVal nestedProperty notNestedProperty nestedPropertyVal notNestedPropertyVal
  deepNestedPropertyVal notDeepNestedPropertyVal lengthOf hasAnyKeys hasAllKeys containsAllKeys
  doesNotHaveAnyKeys doesNotHaveAllKeys hasAnyDeepKeys hasAllDeepKeys containsAllDeepKeys
  doesNotHaveAnyDeepKeys doesNotHaveAllDeepKeys throws throw Throw doesNotThrow operator closeTo
  approximately sameMembers notSameMembers sameDeepMembers notSameDeepMembers sameOrderedMembers
  notSameOrderedMembers sameDeepOrderedMembers notSameDeepOrderedMembers includeMembers
  notIncludeMembers includeDeepMembers notIncludeDeepMembers includeOrderedMembers
  notIncludeOrderedMembers includeDeepOrderedMembers notIncludeDeepOrderedMembers oneOf ifError
  isExtensible isNotExtensible isSealed isNotSealed isFrozen isNotFrozen isEmpty isNotEmpty`.split(
    /\s+/,
  ),
);
const ASYNC_ASSERTIONS = new Set(["rejects", "doesNotReject"]);
const EXPECT_CHAIN = new Set(["not", "resolves", "rejects"]);
const NODE_ASSERT = new Set(["assert", "node:assert", "assert/strict", "node:assert/strict"]);
const ALL_RUNNERS: RemovalRunner[] = ["vitest", "jest", "mocha"];
const FUNCTIONS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);

function* nodes(node: Node, skipFunctions = false): Generator<Node> {
  yield node;
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED.has(key) || value === null || typeof value !== "object") continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as { type?: unknown }).type === "string" &&
        !(skipFunctions && FUNCTIONS.has((item as Node).type))
      )
        yield* nodes(item as Node, skipFunctions);
    }
  }
}

function shape(value: unknown, holes?: ReadonlySet<Node>): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "u";
  if (holes?.has(value as Node)) return "#";
  if (Array.isArray(value)) return `[${value.map((item) => shape(item, holes)).join(",")}]`;
  return `{${Object.keys(value)
    .filter((key) => !SKIPPED.has(key))
    .sort()
    .map((key) => `${key}:${shape((value as Record<string, unknown>)[key], holes)}`)
    .join(",")}}`;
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

function outside(side: RemovalSide): { shape: string; bodies: Node[] } | null {
  const bodies = [...side.bodies].sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  for (const [index, body] of bodies.entries()) {
    if (body.start == null || body.end == null) return null;
    const next = bodies[index + 1];
    if (next && (next.start ?? 0) < body.end) return null;
  }
  return { shape: shape(side.program, side.bodies), bodies };
}

function assertionCall(
  statement: Node,
): { root: string; call: CallExpression; kind: "expect" | "assert"; member: string | null } | null {
  if (statement.type !== "ExpressionStatement") return null;
  const awaited = statement.expression.type === "AwaitExpression";
  const expression = awaited
    ? (statement.expression as { argument: Node }).argument
    : statement.expression;
  if (expression.type !== "CallExpression") return null;
  const { callee } = expression;
  if (callee.type === "Identifier")
    return { root: callee.name, call: expression, kind: "assert", member: null };
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  )
    return null;
  const name = callee.property.name;
  if (EXPECT_MATCHERS.has(name)) {
    let object = callee.object;
    let asynchronous = false;
    while (
      object.type === "MemberExpression" &&
      !object.computed &&
      object.property.type === "Identifier" &&
      EXPECT_CHAIN.has(object.property.name)
    ) {
      if (object.property.name !== "not") asynchronous = true;
      object = object.object;
    }
    if (
      object.type === "CallExpression" &&
      object.callee.type === "Identifier" &&
      object.callee.name === "expect"
    )
      return asynchronous && !awaited
        ? null
        : { root: "expect", call: expression, kind: "expect", member: null };
  }
  if (callee.object.type !== "Identifier") return null;
  if (ASYNC_ASSERTIONS.has(name) && !awaited) return null;
  return { root: callee.object.name, call: expression, kind: "assert", member: name };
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

function assertBinding(
  module: string,
  imported: string | null,
  member: string | null,
  callable: boolean,
): RemovalRunner[] | null {
  if (module === "chai") {
    if (imported !== "assert") return null;
    return member === null || CHAI_ASSERTIONS.has(member) ? ALL_RUNNERS : null;
  }
  if (!NODE_ASSERT.has(module)) return null;
  if (imported === null || imported === "strict" || imported === "default")
    return member === null
      ? callable
        ? ALL_RUNNERS
        : null
      : NODE_ASSERTIONS.has(member)
        ? ALL_RUNNERS
        : null;
  return member === null && NODE_ASSERTIONS.has(imported) ? ALL_RUNNERS : null;
}

function runnersFor(
  path: NodePath,
  found: NonNullable<ReturnType<typeof assertionCall>>,
  base: RemovalSide,
  head: RemovalSide,
): RemovalRunner[] | null {
  const binding = path.scope.getBinding(found.root);
  if (!binding) return found.kind === "expect" ? ["jest", "vitest"] : null;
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
  if (binding.kind === "module") {
    if (parent?.type !== "ImportDeclaration" || parent.importKind === "type") return null;
    const source = parent.source.value;
    if (declaration.type === "ImportSpecifier") {
      if (declaration.importKind === "type") return null;
      const imported =
        declaration.imported.type === "Identifier"
          ? declaration.imported.name
          : declaration.imported.value;
      return assertBinding(source, imported, found.member, true);
    }
    if (declaration.type === "ImportDefaultSpecifier")
      return assertBinding(source, null, found.member, true);
    if (declaration.type === "ImportNamespaceSpecifier")
      return assertBinding(source, null, found.member, false);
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
    if (module !== null) return assertBinding(module, null, found.member, true);
    if (
      init?.type === "MemberExpression" &&
      !init.computed &&
      init.property.type === "Identifier"
    ) {
      const parentModule = requested(init.object);
      return parentModule === null
        ? null
        : assertBinding(parentModule, init.property.name, found.member, true);
    }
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
  return assertBinding(module, property.key.name, found.member, true);
}

function exits(body: Node): boolean {
  for (const node of nodes(body, true))
    if (node.type === "ReturnStatement" || node.type === "ThrowStatement") return true;
  return false;
}

function pureRemoval(baseBody: Node, headBody: Node): { removed: Node[]; calls: number } | null {
  if (baseBody.type !== "BlockStatement" || headBody.type !== "BlockStatement") return null;
  if (shape(baseBody.directives) !== shape(headBody.directives) || exits(baseBody)) return null;
  const before = baseBody.body.map((node) => ({ node, shape: shape(node) }));
  const after = headBody.body.map((node) => shape(node));
  if (before.length <= after.length) return null;
  const removed: { node: Node; shape: string }[] = [];
  let index = 0;
  for (const statement of before) {
    if (index < after.length && statement.shape === after[index]) index++;
    else removed.push(statement);
  }
  if (index !== after.length || removed.length === 0) return null;
  if (removed.some((item) => after.includes(item.shape))) return null;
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
  }
  return { removed: removed.map((item) => item.node), calls: removed.length };
}

export function removedAssertions(base: RemovalSide, head: RemovalSide): Map<Node, Removal> | null {
  const before = outside(base);
  const after = outside(head);
  if (
    !before ||
    !after ||
    before.bodies.length !== after.bodies.length ||
    before.shape !== after.shape
  )
    return null;
  const candidates: { baseBody: Node; headBody: Node; removed: Node[]; calls: number }[] = [];
  for (const [index, baseBody] of before.bodies.entries()) {
    const headBody = after.bodies[index] as Node;
    if (shape(baseBody) === shape(headBody)) continue;
    const removal = pureRemoval(baseBody, headBody);
    if (!removal) return null;
    candidates.push({ baseBody, headBody, ...removal });
  }
  if (candidates.length === 0) return null;
  const wanted = new Set(candidates.flatMap((candidate) => candidate.removed));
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

const LOADERS =
  /^(?:require|import|mock|doMock|unmock|requireActual|importActual|requireMock|importMock)$/;

function literal(node: Node | undefined): string | null {
  if (node?.type === "StringLiteral") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0)
    return node.quasis[0]?.value.cooked ?? null;
  return null;
}

export function importSpecifiers(program: Node): string[] | null {
  const found = new Set<string>();
  for (const node of nodes(program)) {
    if (
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      node.source
    )
      found.add(node.source.value);
    else if (node.type === "ImportExpression") {
      const value = literal(node.source);
      if (value === null) return null;
      found.add(value);
    } else if (node.type === "CallExpression") {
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
      if (!name || !LOADERS.test(name)) continue;
      const value = literal(node.arguments[0]);
      if (value === null) return null;
      found.add(value);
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
    if (
      hit ||
      (callee.type === "Identifier" && (HOOKS.has(callee.name) || NODE_ASSERTIONS.has(callee.name)))
    )
      sites.push(tokenText(tokens, node.start ?? 0, node.end ?? 0).join(" "));
  }
  return sites;
}
