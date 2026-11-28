import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { type ParserPlugin, parse } from "@babel/parser";
import type { Expression, Node, Statement } from "@babel/types";

export interface LocalAssertionProof {
  cases: string[];
  owners: string[];
}

type PureFunction = { parameters: string[]; result: Expression };

function pureFunction(node: Node | null | undefined): PureFunction | null {
  if (
    !node ||
    (node.type !== "FunctionDeclaration" &&
      node.type !== "FunctionExpression" &&
      node.type !== "ArrowFunctionExpression") ||
    node.async ||
    node.generator ||
    node.params.some((parameter) => parameter.type !== "Identifier")
  )
    return null;
  const result =
    node.body.type === "BlockStatement"
      ? node.body.body.length === 1 && node.body.body[0]?.type === "ReturnStatement"
        ? node.body.body[0].argument
        : null
      : node.body;
  if (!result) return null;
  return {
    parameters: node.params.map((parameter) => (parameter as { name: string }).name),
    result,
  };
}

function safeValue(
  node: Node | null | undefined,
  functions: Map<string, PureFunction>,
  variables: ReadonlySet<string>,
  visiting = new Set<string>(),
): boolean {
  if (!node) return false;
  switch (node.type) {
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
    case "NullLiteral":
    case "BigIntLiteral":
      return true;
    case "Identifier":
      return variables.has(node.name);
    case "UnaryExpression":
      return (
        ["+", "-", "!", "~", "void"].includes(node.operator) &&
        safeValue(node.argument, functions, variables, visiting)
      );
    case "BinaryExpression":
      return (
        !["in", "instanceof"].includes(node.operator) &&
        safeValue(node.left, functions, variables, visiting) &&
        safeValue(node.right, functions, variables, visiting)
      );
    case "LogicalExpression":
      return (
        safeValue(node.left, functions, variables, visiting) &&
        safeValue(node.right, functions, variables, visiting)
      );
    case "ConditionalExpression":
      return (
        safeValue(node.test, functions, variables, visiting) &&
        safeValue(node.consequent, functions, variables, visiting) &&
        safeValue(node.alternate, functions, variables, visiting)
      );
    case "CallExpression": {
      if (node.callee.type !== "Identifier" || visiting.has(node.callee.name)) return false;
      const definition = functions.get(node.callee.name);
      if (
        !definition ||
        definition.parameters.length !== node.arguments.length ||
        node.arguments.some((argument) => !safeValue(argument, functions, variables, visiting))
      )
        return false;
      const nested = new Set(visiting).add(node.callee.name);
      return safeValue(definition.result, functions, new Set(definition.parameters), nested);
    }
    default:
      return false;
  }
}

function rootMember(node: Expression): Expression {
  let current = node;
  while (
    current.type === "MemberExpression" &&
    !current.computed &&
    current.object.type !== "Super"
  ) {
    current = current.object;
  }
  return current;
}

function safeExpect(
  node: Expression,
  functions: Map<string, PureFunction>,
  variables: ReadonlySet<string>,
): boolean {
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return false;
  if (node.arguments.some((arg) => !safeValue(arg, functions, variables))) return false;
  const root = rootMember(node.callee);
  return (
    root.type === "CallExpression" &&
    root.callee.type === "Identifier" &&
    root.callee.name === "expect" &&
    root.arguments.length === 1 &&
    safeValue(root.arguments[0], functions, variables)
  );
}

function parseFile(file: string) {
  const plugins: ParserPlugin[] = /\.[cm]?tsx?$/.test(file) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(file)) plugins.push("jsx");
  return parse(readFileSync(file, "utf8"), { sourceType: "unambiguous", plugins }).program;
}

function pureModule(file: string, request: string, root: string): Map<string, PureFunction> | null {
  if (!request.startsWith("./") && !request.startsWith("../")) return null;
  const target = realpathSync(path.resolve(path.dirname(file), request));
  const relative = path.relative(root, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    return null;
  const exports = new Map<string, PureFunction>();
  for (const statement of parseFile(target).body) {
    if (
      statement.type === "ExportNamedDeclaration" &&
      statement.declaration?.type === "FunctionDeclaration"
    ) {
      const declaration = statement.declaration;
      const definition = pureFunction(declaration);
      if (!declaration.id || !definition) return null;
      exports.set(declaration.id.name, definition);
    } else if (
      statement.type === "ExpressionStatement" &&
      statement.expression.type === "AssignmentExpression" &&
      statement.expression.operator === "=" &&
      statement.expression.left.type === "MemberExpression" &&
      !statement.expression.left.computed &&
      statement.expression.left.object.type === "Identifier" &&
      statement.expression.left.object.name === "exports" &&
      statement.expression.left.property.type === "Identifier"
    ) {
      const definition = pureFunction(statement.expression.right);
      if (!definition) return null;
      exports.set(statement.expression.left.property.name, definition);
    } else return null;
  }
  for (const definition of exports.values()) {
    if (!safeValue(definition.result, exports, new Set(definition.parameters))) return null;
  }
  return exports;
}

function assertionImport(node: Expression | null | undefined): string | null {
  if (node?.type === "AwaitExpression") node = node.argument;
  const request =
    node?.type === "ImportExpression" && !node.options
      ? node.source
      : node?.type === "CallExpression" &&
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments.length === 1
        ? node.arguments[0]
        : undefined;
  return request?.type === "StringLiteral" &&
    /^(?:(?:node:)?assert(?:\/strict)?|chai|power-assert)$/.test(request.value)
    ? request.value
    : null;
}

export function localAssertionProof(file: string, root: string): LocalAssertionProof | null {
  try {
    const program = parseFile(file);
    const cases: string[] = [];
    const owners: string[] = [];
    const functions = new Map<string, PureFunction>();
    const visit = (statements: Statement[], parents: string[]): boolean => {
      for (const statement of statements) {
        if (statement.type === "ImportDeclaration" && parents.length === 0) {
          if (statement.source.value !== "vitest") {
            const imported = pureModule(file, statement.source.value, root);
            if (!imported || statement.specifiers.length === 0) return false;
            for (const specifier of statement.specifiers) {
              if (specifier.type !== "ImportSpecifier" || specifier.imported.type !== "Identifier")
                return false;
              const definition = imported.get(specifier.imported.name);
              if (!definition || functions.has(specifier.local.name)) return false;
              functions.set(specifier.local.name, definition);
            }
            continue;
          }
          if (
            statement.specifiers.some(
              (specifier) =>
                specifier.type !== "ImportSpecifier" ||
                specifier.imported.type !== "Identifier" ||
                specifier.local.name !== specifier.imported.name ||
                !["test", "it", "expect", "describe"].includes(specifier.local.name),
            )
          )
            return false;
          continue;
        }
        if (parents.length === 0 && statement.type === "FunctionDeclaration") {
          const definition = pureFunction(statement);
          if (!statement.id || !definition || functions.has(statement.id.name)) return false;
          functions.set(statement.id.name, definition);
          continue;
        }
        if (
          parents.length === 0 &&
          statement.type === "VariableDeclaration" &&
          statement.kind === "const" &&
          statement.declarations.length === 1
        ) {
          const declaration = statement.declarations[0];
          if (
            declaration?.id.type !== "ObjectPattern" ||
            declaration.id.properties.length !== 1 ||
            declaration.id.properties[0]?.type !== "ObjectProperty" ||
            declaration.id.properties[0].computed ||
            declaration.id.properties[0].key.type !== "Identifier" ||
            declaration.id.properties[0].value.type !== "Identifier" ||
            declaration.init?.type !== "CallExpression" ||
            declaration.init.callee.type !== "Identifier" ||
            declaration.init.callee.name !== "require" ||
            declaration.init.arguments.length !== 1 ||
            declaration.init.arguments[0]?.type !== "StringLiteral"
          )
            return false;
          const imported = pureModule(file, declaration.init.arguments[0].value, root);
          const definition = imported?.get(declaration.id.properties[0].key.name);
          const name = declaration.id.properties[0].value.name;
          if (!definition || functions.has(name)) return false;
          functions.set(name, definition);
          continue;
        }
        if (
          statement.type !== "ExpressionStatement" ||
          statement.expression.type !== "CallExpression"
        )
          return false;
        const call = statement.expression;
        if (
          call.callee.type !== "Identifier" ||
          !["test", "it", "describe"].includes(call.callee.name) ||
          call.arguments.length !== 2 ||
          call.arguments[0]?.type !== "StringLiteral"
        )
          return false;
        const callback = call.arguments[1];
        if (
          (callback?.type !== "ArrowFunctionExpression" &&
            callback?.type !== "FunctionExpression") ||
          callback.params.length !== 0 ||
          callback.generator
        )
          return false;
        const names = [...parents, call.arguments[0].value];
        if (call.callee.name === "describe") {
          if (
            callback.async ||
            callback.body.type !== "BlockStatement" ||
            !visit(callback.body.body, names)
          )
            return false;
          continue;
        }
        const identity = JSON.stringify(names);
        if (cases.includes(identity)) return false;
        cases.push(identity);
        const statements = callback.body.type === "BlockStatement" ? callback.body.body : null;
        if (!statements) {
          if (!safeExpect(callback.body as Expression, functions, new Set())) return false;
          continue;
        }
        const bindings = new Set<string>();
        const chaiNamespaces = new Set<string>();
        const variables = new Set<string>();
        for (const item of statements) {
          if (
            item.type === "VariableDeclaration" &&
            item.kind === "const" &&
            item.declarations.length === 1
          ) {
            const declaration = item.declarations[0];
            if (!declaration) return false;
            const request = assertionImport(declaration.init);
            if (!request) {
              if (
                declaration.id.type !== "Identifier" ||
                functions.has(declaration.id.name) ||
                bindings.has(declaration.id.name) ||
                variables.has(declaration.id.name) ||
                !safeValue(declaration.init, functions, variables)
              )
                return false;
              variables.add(declaration.id.name);
              continue;
            }
            const binding = declaration.id;
            const property =
              binding.type === "ObjectPattern" &&
              binding.properties.length === 1 &&
              binding.properties[0]?.type === "ObjectProperty" &&
              !binding.properties[0].computed &&
              binding.properties[0].key.type === "Identifier"
                ? binding.properties[0].key.name
                : null;
            if (request === "chai" && binding.type !== "Identifier" && property !== "assert")
              return false;
            if (
              request === "power-assert" &&
              binding.type !== "Identifier" &&
              property !== "default"
            )
              return false;
            if (
              request !== "chai" &&
              request !== "power-assert" &&
              binding.type === "ObjectPattern" &&
              (!property ||
                ![
                  "default",
                  "strict",
                  "ok",
                  "equal",
                  "notEqual",
                  "strictEqual",
                  "notStrictEqual",
                  "deepEqual",
                  "notDeepEqual",
                  "deepStrictEqual",
                  "notDeepStrictEqual",
                  "partialDeepStrictEqual",
                  "fail",
                  "ifError",
                  "match",
                  "doesNotMatch",
                  "throws",
                  "doesNotThrow",
                  "rejects",
                  "doesNotReject",
                ].includes(property))
            )
              return false;
            const names =
              binding.type === "Identifier"
                ? [binding.name]
                : binding.type === "ObjectPattern" &&
                    binding.properties.length === 1 &&
                    binding.properties[0]?.type === "ObjectProperty" &&
                    !binding.properties[0].computed &&
                    binding.properties[0].value.type === "Identifier"
                  ? [binding.properties[0].value.name]
                  : [];
            if (
              names.length !== 1 ||
              ["expect", "test", "it", "describe", "require"].includes(names[0] as string)
            )
              return false;
            if (
              bindings.has(names[0] as string) ||
              variables.has(names[0] as string) ||
              functions.has(names[0] as string)
            )
              return false;
            bindings.add(names[0] as string);
            if (request === "chai" && binding.type === "Identifier")
              chaiNamespaces.add(binding.name);
            if (!owners.includes(identity)) owners.push(identity);
            continue;
          }
          if (item.type !== "ExpressionStatement") return false;
          const expression = item.expression;
          if (safeExpect(expression, functions, variables)) continue;
          if (
            expression.type !== "CallExpression" ||
            expression.arguments.some((arg) => !safeValue(arg, functions, variables))
          )
            return false;
          if (
            expression.callee.type !== "Identifier" &&
            expression.callee.type !== "MemberExpression"
          )
            return false;
          const root = rootMember(expression.callee);
          if (root.type !== "Identifier" || !bindings.has(root.name)) return false;
          if (chaiNamespaces.has(root.name)) {
            const member =
              expression.callee.type === "MemberExpression" &&
              expression.callee.object.type === "MemberExpression"
                ? expression.callee.object
                : expression.callee;
            if (
              member.type !== "MemberExpression" ||
              member.computed ||
              member.object !== root ||
              member.property.type !== "Identifier" ||
              member.property.name !== "assert"
            )
              return false;
          }
        }
      }
      return true;
    };
    return visit(program.body, []) ? { cases, owners } : null;
  } catch {
    return null;
  }
}
