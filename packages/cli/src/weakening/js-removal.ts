import { type ParserPlugin, parse } from "@babel/parser";
import traverse, { type NodePath } from "@babel/traverse";
import type { CallExpression, Node } from "@babel/types";

export type RemovalRunner = "vitest" | "jest" | "mocha";

export interface RemovalSide {
  program: Node;
  bodies: ReadonlySet<Node>;
  vitest: boolean;
}

export interface Removal {
  baseBody: Node;
  removed: number;
  runners: RemovalRunner[];
  statements: { line: number; start: number; end: number }[];
  blocking: boolean;
  screened: boolean;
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
const JEST_MATCHERS = new Set(
  `toBe toBeCloseTo toBeDefined toBeFalsy toBeGreaterThan toBeGreaterThanOrEqual toBeInstanceOf
  toBeLessThan toBeLessThanOrEqual toBeNaN toBeNull toBeTruthy toBeUndefined toContain
  toContainEqual toEqual toHaveBeenCalled toHaveBeenCalledTimes toHaveBeenCalledWith
  toHaveBeenLastCalledWith toHaveBeenNthCalledWith toHaveLastReturnedWith toHaveLength
  toHaveNthReturnedWith toHaveProperty toHaveReturned toHaveReturnedTimes toHaveReturnedWith
  toMatch toMatchInlineSnapshot toMatchObject toMatchSnapshot toStrictEqual toThrow
  toThrowErrorMatchingInlineSnapshot toThrowErrorMatchingSnapshot`.split(/\s+/),
);
const MATCHERS: Record<"jest" | "vitest", ReadonlySet<string>> = {
  jest: JEST_MATCHERS,
  vitest: new Set([
    ...JEST_MATCHERS,
    ...`lastCalledWith lastReturnedWith nthCalledWith nthReturnedWith toBeCalled toBeCalledTimes
  toBeCalledWith toBeNullable toBeOneOf toBeTypeOf toHaveBeenCalledAfter toHaveBeenCalledBefore
  toHaveBeenCalledExactlyOnceWith toHaveBeenCalledOnce toHaveLastResolvedWith
  toHaveNthResolvedWith toHaveResolved toHaveResolvedTimes toHaveResolvedWith toMatchFileSnapshot
  toReturn toReturnTimes toReturnWith toSatisfy toThrowError`.split(/\s+/),
  ]),
};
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
  if (typeof value === "bigint") return `${value}n`;
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "u";
  if (holes?.has(value as Node)) return "#";
  if (Array.isArray(value)) return `[${value.map((item) => shape(item, holes)).join(",")}]`;
  return `{${Object.keys(value)
    .filter((key) => !SKIPPED.has(key))
    .sort()
    .map((key) => `${key}:${shape((value as Record<string, unknown>)[key], holes)}`)
    .join(",")}}`;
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
  if (MATCHERS.vitest.has(name)) {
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
        : { root: "expect", call: expression, kind: "expect", member: name };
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
  imported: "module" | "assert",
  member: string | null,
  callable: boolean,
): RemovalRunner[] | null {
  if (module === "chai")
    return imported === "assert" && (member === null || CHAI_ASSERTIONS.has(member))
      ? ALL_RUNNERS
      : null;
  if (!NODE_ASSERT.has(module) || imported !== "module") return null;
  return (member === null ? callable : NODE_ASSERTIONS.has(member)) ? ALL_RUNNERS : null;
}

function runnersFor(
  path: NodePath,
  found: NonNullable<ReturnType<typeof assertionCall>>,
  base: RemovalSide,
  head: RemovalSide,
): RemovalRunner[] | null {
  const binding = path.scope.getBinding(found.root);
  const matcher = (runners: ("jest" | "vitest")[]) => {
    const known = runners.filter((runner) => found.member && MATCHERS[runner].has(found.member));
    return known.length > 0 ? known : null;
  };
  if (!binding) return found.kind === "expect" ? matcher(["jest", "vitest"]) : null;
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
    if (parent.source.value === "@jest/globals") return matcher(["jest"]);
    if (parent.source.value === "vitest" && base.vitest && head.vitest) return matcher(["vitest"]);
    return null;
  }
  if (found.root !== "assert") return null;
  if (binding.kind === "module") {
    if (parent?.type !== "ImportDeclaration" || parent.importKind === "type") return null;
    const source = parent.source.value;
    if (declaration.type === "ImportSpecifier")
      return declaration.importKind !== "type" &&
        declaration.imported.type === "Identifier" &&
        declaration.imported.name === "assert"
        ? assertBinding(source, "assert", found.member, true)
        : null;
    if (declaration.type === "ImportDefaultSpecifier")
      return assertBinding(source, "module", found.member, true);
    if (declaration.type === "ImportNamespaceSpecifier")
      return assertBinding(source, "module", found.member, false);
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
    if (module !== null) return assertBinding(module, "module", found.member, true);
    if (
      init?.type === "MemberExpression" &&
      !init.computed &&
      init.property.type === "Identifier" &&
      init.property.name === "assert" &&
      requested(init.object) === "chai"
    )
      return assertBinding("chai", "assert", found.member, true);
    return null;
  }
  const property = id.type === "ObjectPattern" ? id.properties[0] : undefined;
  return id.type === "ObjectPattern" &&
    id.properties.length === 1 &&
    property?.type === "ObjectProperty" &&
    property.shorthand &&
    !property.computed &&
    property.key.type === "Identifier" &&
    property.key.name === "assert" &&
    requested(init) === "chai"
    ? assertBinding("chai", "assert", found.member, true)
    : null;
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

const REPLACED = new Set([
  ...NODE_ASSERT,
  "chai",
  "expect",
  "assert",
  "@jest/expect",
  "@jest/globals",
  "vitest",
  "@vitest/expect",
]);
const REPLACERS = new Set([
  "spyOn",
  "mock",
  "doMock",
  "unstable_mockModule",
  "replaceProperty",
  "stub",
  "replace",
  "replaceGetter",
  "replaceSetter",
  "stubGlobal",
  "defineProperty",
  "defineProperties",
  "assign",
  "setPrototypeOf",
]);

function legacyReplaces(program: Node): boolean {
  const aliases = new Set(["assert", "expect"]);
  for (const node of nodes(program)) {
    if (node.type === "ImportDeclaration" && REPLACED.has(node.source.value))
      for (const specifier of node.specifiers) aliases.add(specifier.local.name);
    if (node.type === "VariableDeclarator") {
      let init: Node | null | undefined = node.init;
      while (init?.type === "MemberExpression") init = init.object;
      const module = requested(init);
      if (module !== null && REPLACED.has(module))
        for (const item of nodes(node.id)) if (item.type === "Identifier") aliases.add(item.name);
    }
  }
  const touches = (node: Node | undefined): boolean => {
    let root = node;
    while (root?.type === "MemberExpression" || root?.type === "OptionalMemberExpression")
      root = root.object;
    if (root?.type === "Identifier") return aliases.has(root.name);
    if (root?.type === "StringLiteral") return REPLACED.has(root.value);
    const module = requested(root);
    return module !== null && REPLACED.has(module);
  };
  for (const node of nodes(program)) {
    if (
      node.type === "AssignmentExpression" &&
      node.left.type !== "Identifier" &&
      touches(node.left)
    )
      return true;
    if (node.type === "UnaryExpression" && node.operator === "delete" && touches(node.argument))
      return true;
    if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") continue;
    const { callee } = node;
    const name =
      callee.type === "Identifier"
        ? callee.name
        : (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
            !callee.computed &&
            callee.property.type === "Identifier"
          ? callee.property.name
          : null;
    if (
      name === "extend" &&
      (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
      callee.object.type === "Identifier" &&
      callee.object.name === "expect"
    )
      return true;
    if (name !== null && REPLACERS.has(name) && touches(node.arguments[0] as Node | undefined))
      return true;
  }
  return false;
}

const EXPECT_MODULES = new Set([
  "@jest/globals",
  "vitest",
  "expect",
  "@jest/expect",
  "@vitest/expect",
  "chai",
]);
const STRICT_REPLACERS = new Set([
  "spyOn",
  "mock",
  "doMock",
  "unstable_mockModule",
  "replaceProperty",
  "stubGlobal",
]);
const GLOBALS = new Set(["globalThis", "global", "window", "self"]);
const RUNNER_MODULES = new Set(["@jest/globals", "vitest"]);
const MATCHER_REGISTRIES = new Set(["expect", "@jest/expect", "@vitest/expect"]);
const ASYMMETRIC = new Set([
  "any",
  "anything",
  "objectContaining",
  "arrayContaining",
  "stringContaining",
  "stringMatching",
  "closeTo",
  "assertions",
  "hasAssertions",
]);

type Parented = { node: Node; parent: Node | null };

function* parented(node: Node, parent: Node | null = null): Generator<Parented> {
  yield { node, parent };
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED.has(key) || value === null || typeof value !== "object") continue;
    for (const item of Array.isArray(value) ? value : [value])
      if (item && typeof item === "object" && typeof (item as { type?: unknown }).type === "string")
        yield* parented(item as Node, node);
  }
}

function plain(program: Node): boolean {
  const declared = new Set<Node>();
  const all = [...parented(program)];
  const parents = new Map(all.map(({ node, parent }) => [node, parent]));
  for (const { node } of all) {
    if (
      (node.type === "StringLiteral" && MATCHER_REGISTRIES.has(node.value)) ||
      (node.type === "TemplateLiteral" &&
        node.expressions.length === 0 &&
        MATCHER_REGISTRIES.has(node.quasis.map((quasi) => quasi.value.cooked ?? "").join("")))
    )
      return false;
    const module = imported(node);
    if (module !== null && RUNNER_MODULES.has(module) && node.type !== "ImportDeclaration")
      return false;
    if (
      node.type === "ImportExpression" &&
      (node.source.type !== "StringLiteral" || RUNNER_MODULES.has(node.source.value))
    )
      return false;
    if (node.type !== "ImportDeclaration") continue;
    for (const specifier of node.specifiers) {
      for (const item of nodes(specifier)) declared.add(item);
      if (!RUNNER_MODULES.has(node.source.value)) continue;
      if (specifier.type !== "ImportSpecifier") return false;
      const name =
        specifier.imported.type === "Identifier"
          ? specifier.imported.name
          : specifier.imported.value;
      if ((name === "expect") !== (specifier.local.name === "expect")) return false;
    }
  }
  const member = (node: Node | null | undefined, object: Node): node is Node & { property: Node } =>
    node?.type === "MemberExpression" && !node.computed && node.object === object;
  const called = (callee: Node) => {
    const call = parents.get(callee);
    return call?.type === "CallExpression" && call.callee === callee;
  };
  const named = (node: Node, names: ReadonlySet<string>) =>
    node.type === "Identifier" && names.has(node.name);
  const expectUse = (identifier: Node): boolean => {
    const parent = parents.get(identifier);
    if (parent?.type === "CallExpression" && parent.callee === identifier) {
      let current: Node = parent;
      let above = parents.get(current);
      while (member(above, current) && named(above.property, EXPECT_CHAIN)) {
        current = above;
        above = parents.get(current);
      }
      return member(above, current) && named(above.property, MATCHERS.vitest) && called(above);
    }
    let current: Node = identifier;
    let above = parent;
    if (member(above, current) && named(above.property, new Set(["not"]))) {
      current = above;
      above = parents.get(current);
    }
    return member(above, current) && named(above.property, ASYMMETRIC) && called(above);
  };
  for (const { node, parent } of all) {
    if (node.type !== "Identifier" || declared.has(node) || !parent) continue;
    if (
      (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") &&
      parent.property === node &&
      !parent.computed
    )
      continue;
    if (
      (parent.type === "ObjectProperty" ||
        parent.type === "ObjectMethod" ||
        parent.type === "ClassMethod" ||
        parent.type === "ClassProperty") &&
      parent.key === node &&
      !parent.computed &&
      !(parent.type === "ObjectProperty" && parent.shorthand)
    )
      continue;
    if (GLOBALS.has(node.name)) return false;
    if (node.name === "expect" && !expectUse(node)) return false;
  }
  return true;
}

function strictReplaces(program: Node): boolean {
  if (!plain(program)) return true;
  for (const node of nodes(program)) {
    if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") continue;
    const { callee } = node;
    const name =
      callee.type === "Identifier"
        ? callee.name
        : (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
            !callee.computed &&
            callee.property.type === "Identifier"
          ? callee.property.name
          : null;
    const [target] = node.arguments;
    if (
      name !== null &&
      STRICT_REPLACERS.has(name) &&
      target?.type === "StringLiteral" &&
      EXPECT_MODULES.has(target.value)
    )
      return true;
  }
  return false;
}

function imported(node: Node): string | null {
  if (
    node.type === "ImportDeclaration" ||
    ((node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration") &&
      node.source)
  )
    return node.source?.value ?? null;
  return requested(node);
}

function parseModule(source: string, path: string): Node | null {
  const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(path) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(path)) plugins.push("jsx");
  try {
    const parsed = parse(source, { sourceType: "unambiguous", errorRecovery: true, plugins });
    return parsed.errors?.length ? null : parsed.program;
  } catch {
    return null;
  }
}

const SETUP_KEYS = new Set(["setupFiles", "setupFilesAfterEnv"]);
const OPAQUE_KEYS = new Set(["preset", "rootDir", "root", "dir"]);
const TS_JEST_PRESET =
  /^ts-jest(?:\/presets\/(?:default|js-with-ts|js-with-babel)(?:-esm)?(?:-legacy)?)?$/;
const OPAQUE_SCRIPT = /--require|--file|--setup|--config|--preset|(?:^|\s)-r\s/;

function setupEntries(value: unknown): string[] | null {
  if (typeof value === "string") return [value];
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

function setupFromData(value: unknown, tsJest: boolean): string[] | null {
  if (value === null || typeof value !== "object") return [];
  const found: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (key === "preset" && tsJest && typeof item === "string" && TS_JEST_PRESET.test(item))
      continue;
    if (OPAQUE_KEYS.has(key)) return null;
    const next = SETUP_KEYS.has(key) ? setupEntries(item) : setupFromData(item, tsJest);
    if (next === null) return null;
    found.push(...next);
  }
  return found;
}

const CONFIG_HELPERS = new Set(["defineConfig", "defineProject", "defineWorkspace"]);

function literalConfig(program: Node): boolean {
  if (program.type !== "Program") return false;
  const literal = (value: Node | null | undefined) =>
    value?.type === "ObjectExpression" ||
    value?.type === "ArrayExpression" ||
    (value?.type === "CallExpression" &&
      value.callee.type === "Identifier" &&
      CONFIG_HELPERS.has(value.callee.name) &&
      value.arguments.length === 1 &&
      (value.arguments[0]?.type === "ObjectExpression" ||
        value.arguments[0]?.type === "ArrayExpression"));
  let exported: Node | null = null;
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") continue;
    if (
      statement.type === "VariableDeclaration" &&
      statement.declarations.every((item) => requested(item.init) !== null)
    )
      continue;
    const target =
      statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement.type === "ExpressionStatement" &&
            statement.expression.type === "AssignmentExpression" &&
            statement.expression.operator === "=" &&
            statement.expression.left.type === "MemberExpression" &&
            !statement.expression.left.computed &&
            statement.expression.left.object.type === "Identifier" &&
            statement.expression.left.object.name === "module" &&
            statement.expression.left.property.type === "Identifier" &&
            statement.expression.left.property.name === "exports"
          ? statement.expression.right
          : null;
    if (exported || !literal(target as Node | null)) return false;
    exported = statement;
  }
  if (!exported) return false;
  const left =
    exported.type === "ExpressionStatement" && exported.expression.type === "AssignmentExpression"
      ? exported.expression.left
      : null;
  for (const { node, parent } of parented(program)) {
    if (node.type !== "Identifier" || (node.name !== "exports" && node.name !== "module")) continue;
    if (left?.type === "MemberExpression" && (left.object === node || left.property === node))
      continue;
    if (
      (parent?.type === "MemberExpression" || parent?.type === "OptionalMemberExpression") &&
      parent.property === node &&
      !parent.computed
    )
      continue;
    if (
      parent?.type === "ObjectProperty" &&
      parent.key === node &&
      !parent.computed &&
      !parent.shorthand
    )
      continue;
    return false;
  }
  return true;
}

export function runnerSetupFiles(name: string, source: string, tsJest: boolean): string[] | null {
  try {
    if (name.startsWith(".mocharc")) return /\b(?:require|file)\b/.test(source) ? null : [];
    if (name === "package.json") {
      const data = record(JSON.parse(source));
      if (data === null) return null;
      const mocha = data.mocha as Record<string, unknown> | undefined;
      if (mocha && typeof mocha === "object" && ("require" in mocha || "file" in mocha))
        return null;
      const scripts = data.scripts as Record<string, unknown> | undefined;
      if (
        scripts &&
        typeof scripts === "object" &&
        Object.values(scripts).some(
          (script) =>
            typeof script === "string" &&
            /\b(?:jest|vitest|mocha)\b/.test(script) &&
            OPAQUE_SCRIPT.test(script),
        )
      )
        return null;
      return setupFromData(data.jest, tsJest);
    }
    if (name.endsWith(".json")) {
      const data = record(JSON.parse(source));
      return data === null ? null : setupFromData(data, tsJest);
    }
  } catch {
    return null;
  }
  const program = parseModule(source, name);
  if (!program || !literalConfig(program)) return null;
  const found: string[] = [];
  for (const node of nodes(program)) {
    if (node.type === "SpreadElement" || (node.type === "ObjectProperty" && node.computed))
      return null;
    const module = imported(node);
    if (module?.startsWith(".")) return null;
    if (node.type === "ImportExpression") return null;
    if (node.type !== "ObjectProperty" || node.computed) continue;
    const key =
      node.key.type === "Identifier"
        ? node.key.name
        : node.key.type === "StringLiteral"
          ? node.key.value
          : null;
    if (
      key === "preset" &&
      tsJest &&
      node.value.type === "StringLiteral" &&
      TS_JEST_PRESET.test(node.value.value)
    )
      continue;
    if (key !== null && OPAQUE_KEYS.has(key)) return null;
    if (key === null || !SETUP_KEYS.has(key)) continue;
    const items = node.value.type === "ArrayExpression" ? node.value.elements : [node.value];
    for (const item of items) {
      if (item?.type === "StringLiteral") found.push(item.value);
      else if (item?.type === "TemplateLiteral" && item.expressions.length === 0)
        found.push(item.quasis.map((quasi) => quasi.value.cooked ?? "").join(""));
      else return null;
    }
  }
  return found;
}

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;
const XR = "(?:[xX*]|0|[1-9]\\d*)";
const IDENTIFIERS = "[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*";
const PARTIAL = `v?${XR}(?:\\.${XR}(?:\\.${XR}(?:-${IDENTIFIERS})?(?:\\+${IDENTIFIERS})?)?)?`;
const SIMPLE = `(?:[~^]|[<>]=?|=)?\\s*${PARTIAL}`;
const RANGE = `(?:${PARTIAL}\\s+-\\s+${PARTIAL}|${SIMPLE}(?:\\s+${SIMPLE})*)`;
const REGISTRY_RANGE = new RegExp(`^\\s*${RANGE}(?:\\s*\\|\\|\\s*${RANGE})*\\s*$`);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function trustsTsJest(manifests: readonly string[]): boolean {
  let declared = false;
  for (const source of manifests) {
    let data: Record<string, unknown> | null;
    try {
      data = record(JSON.parse(source));
    } catch {
      return false;
    }
    if (data === null || data.name === "ts-jest") return false;
    for (const field of DEPENDENCY_FIELDS) {
      if (data[field] === undefined) continue;
      const dependencies = record(data[field]);
      if (dependencies === null) return false;
      if (!Object.hasOwn(dependencies, "ts-jest")) continue;
      const range = dependencies["ts-jest"];
      if (typeof range !== "string" || !REGISTRY_RANGE.test(range)) return false;
      declared = true;
    }
  }
  return declared;
}

export function plainSetup(source: string, path: string): boolean {
  const program = parseModule(source, path);
  if (!program || strictReplaces(program)) return false;
  for (const node of nodes(program)) {
    if (node.type === "ImportExpression") return false;
    const module = imported(node);
    if (module !== null && !RUNNER_MODULES.has(module)) return false;
  }
  return true;
}

export function removedAssertions(base: RemovalSide, head: RemovalSide): Map<Node, Removal> | null {
  const legacy = !legacyReplaces(base.program) && !legacyReplaces(head.program);
  const strict = !strictReplaces(base.program) && !strictReplaces(head.program);
  if (!legacy && !strict) return null;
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
  const blocking =
    strict &&
    candidates.every((candidate) =>
      candidate.removed.every((node) => assertionCall(node)?.kind === "expect"),
    );
  if (!legacy && !blocking) return null;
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
      blocking,
      screened: legacy,
      statements: candidate.removed.map((node) => ({
        line: node.loc?.start.line ?? 0,
        start: node.start ?? 0,
        end: node.end ?? 0,
      })),
    });
  }
  return result;
}
