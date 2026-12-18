import { createHash } from "node:crypto";
import type { Node, Parser } from "web-tree-sitter";
import type { Literal, LooseningFact } from "../../weakening/loosening.js";
import type { TestFacts } from "../types.js";

type Language = "java" | "kotlin";
type Bound = "==" | "!=" | ">" | ">=" | "<" | "<=";

interface Annotation {
  name: string;
  path: string;
  args: string | null;
  node: Node;
}

interface Scope {
  classes: string[];
  skips: string[];
  conditions: string[];
}

interface Call {
  name: string;
  chain: string[];
  args: Node[];
  receiver: Node | null;
  node: Node;
}

interface BodyFacts {
  assertions: number;
  patterns: LooseningFact[];
  skips: string[];
  conditions: string[];
  expectsPanic: boolean;
}

const TEST_ANNOTATIONS = new Set([
  "Test",
  "ParameterizedTest",
  "RepeatedTest",
  "TestFactory",
  "TestTemplate",
]);
const COMMENT = new Set(["line_comment", "block_comment"]);
const CONDITION = /^(?:Enabled|Disabled)(?:If|On|For)/;
const TYPE_DECLARATIONS = new Set([
  "class_declaration",
  "interface_declaration",
  "enum_declaration",
  "record_declaration",
  "annotation_type_declaration",
]);
const KOTEST_TEST = /^(?:x?test|x?it|x?should|x?expect)$/;
const KOTEST_CONTAINER = /^(?:x?context|x?describe|x?group|x?feature|x?given|x?when)$/;
const KOTEST_SPEC = /Spec$/;
const FLIP: Record<Bound, Bound> = {
  "==": "==",
  "!=": "!=",
  ">": "<",
  ">=": "<=",
  "<": ">",
  "<=": ">=",
};

export function scanJava(parser: Parser, source: string): TestFacts[] | string {
  const tree = parser.parse(source);
  if (!tree) return "the Java parser returned no tree";
  try {
    const root = tree.rootNode;
    if (root.hasError) return `Java syntax error at line ${errorLine(root)}`;
    const tests: TestFacts[] = [];
    collectJava(root, packageName(root), { classes: [], skips: [], conditions: [] }, tests);
    return tests;
  } finally {
    tree.delete();
  }
}

class KotlinScanError extends Error {}

export function scanKotlin(parser: Parser, source: string): TestFacts[] | string {
  const tree = parser.parse(source);
  if (!tree) return "the Kotlin parser returned no tree";
  try {
    const root = tree.rootNode;
    if (root.hasError) return `Kotlin syntax error at line ${errorLine(root)}`;
    const tests: TestFacts[] = [];
    collectKotlin(root, packageName(root), { classes: [], skips: [], conditions: [] }, tests);
    return tests;
  } catch (error) {
    if (error instanceof KotlinScanError) return error.message;
    throw error;
  } finally {
    tree.delete();
  }
}

function errorLine(root: Node): number {
  return (firstError(root)?.startPosition.row ?? 0) + 1;
}

function firstError(node: Node): Node | null {
  if (node.type === "ERROR" || node.isMissing) return node;
  for (const child of node.children) {
    if (child && (child.hasError || child.isMissing)) return firstError(child) ?? child;
  }
  return null;
}

function packageName(root: Node): string {
  for (const child of root.namedChildren) {
    if (child?.type === "package_declaration" || child?.type === "package_header") {
      return child.namedChildren.find((part) => part && part.type !== "package")?.text ?? "";
    }
  }
  return "";
}

function binaryName(pkg: string, classes: string[]): string {
  const path = classes.join("$");
  if (pkg && path) return `${pkg}.${path}`;
  return pkg || path;
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

function extend(scope: Scope, annotations: Annotation[], name: string): Scope {
  return {
    classes: [...scope.classes, name],
    skips: dedupe([...scope.skips, ...hardSkips(annotations)]),
    conditions: dedupe([...scope.conditions, ...conditionAnnotations(annotations)]),
  };
}

function hardSkips(annotations: Annotation[]): string[] {
  const skips: string[] = [];
  for (const annotation of annotations) {
    if (annotation.name === "Disabled") skips.push("@Disabled");
    else if (annotation.name === "Ignore") skips.push("@Ignore");
  }
  return skips;
}

function conditionAnnotations(annotations: Annotation[]): string[] {
  return annotations
    .filter((annotation) => CONDITION.test(annotation.name))
    .map((annotation) => `@${annotation.name}`);
}

function javaAnnotations(item: Node): Annotation[] {
  const modifiers = item.children.find((child) => child?.type === "modifiers");
  if (!modifiers) return [];
  const annotations: Annotation[] = [];
  for (const child of modifiers.namedChildren) {
    if (!child || (child.type !== "annotation" && child.type !== "marker_annotation")) continue;
    const path = child.childForFieldName("name")?.text ?? "";
    annotations.push({
      name: path.split(".").at(-1) ?? "",
      path,
      args: child.childForFieldName("arguments")?.text ?? null,
      node: child,
    });
  }
  return annotations;
}

function kotlinAnnotations(item: Node): Annotation[] {
  const modifiers = item.children.find((child) => child?.type === "modifiers");
  if (!modifiers) return [];
  const annotations: Annotation[] = [];
  for (const child of modifiers.namedChildren) {
    if (!child || child.type !== "annotation") continue;
    const invocation = child.namedChildren.find(
      (part) => part?.type === "user_type" || part?.type === "constructor_invocation",
    );
    const type =
      invocation?.type === "constructor_invocation"
        ? invocation.namedChildren.find((part) => part?.type === "user_type")
        : invocation;
    const path = type?.text ?? "";
    annotations.push({
      name: path.split(".").at(-1) ?? "",
      path,
      args:
        invocation?.namedChildren.find((part) => part?.type === "value_arguments")?.text ?? null,
      node: child,
    });
  }
  return annotations;
}

function collectJava(node: Node, pkg: string, scope: Scope, tests: TestFacts[]): void {
  for (const item of node.namedChildren) {
    if (!item) continue;
    if (TYPE_DECLARATIONS.has(item.type)) {
      const name = item.childForFieldName("name")?.text;
      if (!name) continue;
      const next = extend(scope, javaAnnotations(item), name);
      const body = item.childForFieldName("body");
      if (body) collectJava(body, pkg, next, tests);
    } else if (item.type === "method_declaration") {
      const fact = javaTest(item, pkg, scope);
      if (fact) tests.push(fact);
    } else {
      collectJava(item, pkg, scope, tests);
    }
  }
}

function javaTest(item: Node, pkg: string, scope: Scope): TestFacts | null {
  const annotations = javaAnnotations(item);
  if (!annotations.some((annotation) => TEST_ANNOTATIONS.has(annotation.name))) return null;
  const nameNode = item.childForFieldName("name");
  const name = nameNode?.text;
  if (!name) return null;
  return testFacts(
    "java",
    `${binaryName(pkg, scope.classes)}#${name}`,
    (nameNode?.startPosition.row ?? item.startPosition.row) + 1,
    item.childForFieldName("body"),
    annotations,
    scope,
  );
}

function collectKotlin(node: Node, pkg: string, scope: Scope, tests: TestFacts[]): void {
  for (const item of node.namedChildren) {
    if (!item) continue;
    if (
      item.type === "class_declaration" ||
      item.type === "object_declaration" ||
      item.type === "companion_object"
    ) {
      const name =
        item.childForFieldName("name")?.text ??
        (item.type === "companion_object" ? "Companion" : undefined);
      if (!name) continue;
      const next = extend(scope, kotlinAnnotations(item), name);
      const style = kotestStyle(item);
      const className = binaryName(pkg, next.classes);
      if (style?.lambda) collectKotest(style.lambda, className, next, [], [], tests);
      const body = item.children.find((child) => child?.type === "class_body");
      if (body) {
        if (style) {
          for (const init of body.namedChildren) {
            if (init?.type !== "anonymous_initializer") continue;
            const block = init.children.find((child) => child?.type === "block");
            if (block) collectKotest(block, className, next, [], [], tests);
          }
        }
        collectKotlin(body, pkg, next, tests);
      }
    } else if (item.type === "function_declaration") {
      const fact = kotlinTest(item, pkg, scope);
      if (fact) tests.push(fact);
    } else {
      collectKotlin(item, pkg, scope, tests);
    }
  }
}

function kotlinTest(item: Node, pkg: string, scope: Scope): TestFacts | null {
  const annotations = kotlinAnnotations(item);
  if (!annotations.some((annotation) => TEST_ANNOTATIONS.has(annotation.name))) return null;
  const nameNode = item.childForFieldName("name");
  const name = nameNode?.text;
  if (!name) return null;
  const body = item.children.find((child) => child?.type === "function_body");
  return testFacts(
    "kotlin",
    `${binaryName(pkg, scope.classes)}#${name}`,
    (nameNode?.startPosition.row ?? item.startPosition.row) + 1,
    body,
    annotations,
    scope,
  );
}

function testFacts(
  language: Language,
  name: string,
  line: number,
  body: Node | null | undefined,
  annotations: Annotation[],
  scope: Scope,
): TestFacts {
  const facts = bodyFacts(language, body);
  const params = paramsOf(annotations);
  const conditions = dedupe([
    ...scope.conditions,
    ...conditionAnnotations(annotations),
    ...facts.conditions,
  ]);
  const expectsPanic =
    facts.expectsPanic ||
    annotations.some(
      (annotation) =>
        TEST_ANNOTATIONS.has(annotation.name) && /\bexpected\s*=/.test(annotation.args ?? ""),
    );
  return {
    name,
    line,
    hash: hash(body),
    assertions: facts.assertions,
    skips: dedupe([...scope.skips, ...hardSkips(annotations), ...facts.skips]),
    conditions,
    ...(expectsPanic ? { expectsPanic } : {}),
    params,
    patterns: facts.patterns,
  };
}

function kotestStyle(item: Node): { type: string; lambda: Node | null } | null {
  const delegation = item.namedChildren.find((child) => child?.type === "delegation_specifiers");
  if (!delegation) return null;
  for (const specifier of delegation.namedChildren) {
    const invocation = specifier?.namedChildren.find(
      (child) => child?.type === "constructor_invocation",
    );
    if (!invocation) continue;
    const type = invocation.namedChildren.find((child) => child?.type === "user_type")?.text ?? "";
    const simple = type.split(".").at(-1) ?? "";
    if (!KOTEST_SPEC.test(simple)) continue;
    return { type: simple, lambda: findDescendant(invocation, "lambda_literal") };
  }
  return null;
}

function findDescendant(node: Node, type: string): Node | null {
  for (const child of node.namedChildren) {
    if (!child) continue;
    if (child.type === type) return child;
    const found = findDescendant(child, type);
    if (found) return found;
  }
  return null;
}

function collectKotest(
  container: Node,
  className: string,
  scope: Scope,
  prefix: string[],
  inheritedParams: TestFacts["params"],
  tests: TestFacts[],
): void {
  for (const item of container.namedChildren) {
    if (!item || item.type !== "call_expression") continue;
    const calls = callChain(item);
    const declaration = calls.at(-1) ?? null;
    const root = rootCallee(item);
    const stringTest = root?.type === "string_literal" ? root : null;
    const callTest =
      root?.type === "identifier" && KOTEST_TEST.test(root.text) ? declaration : null;
    const containerCall =
      root?.type === "identifier" && KOTEST_CONTAINER.test(root.text) ? declaration : null;
    const body =
      calls.flatMap(callArguments).find((argument) => argument.type === "annotated_lambda") ?? null;
    const lambda = body ? findDescendant(body, "lambda_literal") : null;
    const config = configState(
      calls
        .filter((call) => callName(call) === "config")
        .flatMap(callArguments)
        .filter(
          (argument) => argument.type !== "annotated_lambda" && argument.type !== "lambda_literal",
        )
        .map((argument) => argument.text),
    );
    if (stringTest || callTest || containerCall) {
      if (!lambda) continue;
    }
    if (stringTest || callTest) {
      const display = stringTest ? unquote(stringTest.text) : kotestArgumentName(callTest);
      if (!display)
        throw new KotlinScanError(
          `Kotlin test name not found at line ${item.startPosition.row + 1}`,
        );
      const facts = bodyFacts("kotlin", lambda as Node);
      const testName = callTest ? callName(callTest) : "";
      const x = testName.startsWith("x") ? [`Kotest ${testName}`] : [];
      tests.push({
        name: `${className}#${[...prefix, display].filter(Boolean).join(" / ")}`,
        line: item.startPosition.row + 1,
        hash: hash(lambda as Node),
        assertions: facts.assertions,
        skips: dedupe([...scope.skips, ...x, ...config.skips, ...facts.skips]),
        conditions: dedupe([...scope.conditions, ...config.conditions, ...facts.conditions]),
        ...(facts.expectsPanic ? { expectsPanic: true } : {}),
        params: inheritedParams,
        patterns: facts.patterns,
      });
    } else if (containerCall) {
      const containerName = callName(containerCall);
      const x = containerName.startsWith("x") ? [`Kotest ${containerName}`] : [];
      collectKotest(
        lambda as Node,
        className,
        { ...scope, skips: dedupe([...scope.skips, ...x]) },
        [...prefix, kotestArgumentName(containerCall)],
        inheritedParams,
        tests,
      );
    } else if (calls.some((call) => callName(call) === "withData")) {
      const inner = calls
        .flatMap(callArguments)
        .find((argument) => argument.type === "annotated_lambda");
      const innerLambda = inner ? findDescendant(inner, "lambda_literal") : null;
      if (innerLambda)
        collectKotest(
          innerLambda,
          className,
          scope,
          prefix,
          [...inheritedParams, { group: "withData", rows: null }],
          tests,
        );
    }
  }
}

function callChain(node: Node): Node[] {
  const calls: Node[] = [];
  let current: Node | null = node;
  while (current?.type === "call_expression") {
    calls.push(current);
    const callee: Node | null = current.namedChildren[0] ?? null;
    current = callee?.type === "navigation_expression" ? (callee.namedChildren[0] ?? null) : callee;
  }
  return calls;
}

function rootCallee(node: Node): Node | null {
  const innermost = callChain(node).at(-1);
  const callee = innermost?.namedChildren[0] ?? null;
  return callee?.type === "navigation_expression" ? (callee.namedChildren[0] ?? null) : callee;
}

function callName(node: Node): string {
  return calleeName(node.namedChildren[0] ?? null);
}

function callArguments(node: Node): Node[] {
  const args: Node[] = [];
  for (const child of node.namedChildren.slice(1)) {
    if (!child) continue;
    if (child.type === "value_arguments")
      args.push(...child.namedChildren.filter((arg): arg is Node => !!arg));
    else args.push(child);
  }
  return args;
}

function kotestArgumentName(call: Node | null): string {
  if (!call) return "";
  const args = callArguments(call).filter(
    (argument) => argument.type !== "line_comment" && argument.type !== "block_comment",
  );
  const named = args.find(
    (argument) => argument.type === "value_argument" && /^\s*name\s*=/.test(argument.text),
  );
  if (named) return literalString(named) ?? "";
  for (const argument of args) {
    if (argument.type !== "value_argument" || /^\s*\w+\s*=/.test(argument.text)) continue;
    const value = literalString(argument);
    if (value !== null) return value;
  }
  return "";
}

function literalString(argument: Node): string | null {
  const value = argument.namedChildren.at(-1) ?? null;
  return value?.type === "string_literal" ? unquote(value.text) : null;
}

function configState(args: string[]): { skips: string[]; conditions: string[] } {
  const named = args.map((arg) => norm(arg));
  const enabled = named
    .map((arg) => /^enabled\s*=\s*([\s\S]+)$/.exec(arg)?.[1]?.trim())
    .find((value) => value !== undefined);
  if (enabled === "false") return { skips: ["Kotest config(enabled = false)"], conditions: [] };
  if (
    (enabled !== undefined && enabled !== "true") ||
    named.some((arg) => /^enabledIf\s*=/.test(arg))
  )
    return { skips: [], conditions: ["Kotest config(enabled = …)"] };
  return { skips: [], conditions: [] };
}

function callOf(node: Node, language: Language): Call | null {
  if (language === "java") {
    if (node.type !== "method_invocation") return null;
    const name = node.childForFieldName("name")?.text ?? "";
    const receiver = node.childForFieldName("object");
    const args = node.childForFieldName("arguments")?.namedChildren ?? [];
    const chain = [name];
    let current = receiver;
    while (current?.type === "method_invocation") {
      chain.push(current.childForFieldName("name")?.text ?? "");
      current = current.childForFieldName("object");
    }
    return { name, chain, args: args.filter((arg): arg is Node => !!arg), receiver, node };
  }
  if (node.type !== "call_expression") return null;
  const callee = node.namedChildren[0] ?? null;
  if (!callee) return null;
  return {
    name: calleeName(callee),
    chain: calleeChain(callee),
    args: kotlinArguments(node),
    receiver: calleeObject(callee),
    node,
  };
}

function kotlinArguments(node: Node): Node[] {
  const args: Node[] = [];
  let current: Node | null = node;
  while (current?.type === "call_expression") {
    for (const child of current.namedChildren.slice(1)) {
      if (!child) continue;
      if (child.type === "value_arguments")
        args.unshift(...child.namedChildren.filter((arg): arg is Node => !!arg));
      else args.unshift(child);
    }
    current = current.namedChildren[0] ?? null;
  }
  return args;
}

function calleeName(node: Node | null): string {
  if (!node) return "";
  if (node.type === "identifier") return node.text;
  if (node.type === "navigation_expression") return node.namedChildren[1]?.text ?? "";
  if (node.type === "call_expression") return calleeName(node.namedChildren[0] ?? null);
  return "";
}

function calleeChain(node: Node | null): string[] {
  if (!node) return [];
  if (node.type === "identifier") return [node.text];
  if (node.type === "navigation_expression")
    return [node.namedChildren[1]?.text ?? "", ...calleeChain(node.namedChildren[0] ?? null)];
  if (node.type === "call_expression") return calleeChain(node.namedChildren[0] ?? null);
  return [];
}

function calleeObject(node: Node | null): Node | null {
  if (!node) return null;
  if (node.type === "navigation_expression") return node.namedChildren[0] ?? null;
  if (node.type === "call_expression") return calleeObject(node.namedChildren[0] ?? null);
  return null;
}

function bodyFacts(language: Language, body: Node | null | undefined): BodyFacts {
  const facts: BodyFacts = {
    assertions: 0,
    patterns: [],
    skips: [],
    conditions: [],
    expectsPanic: false,
  };
  if (!body) return facts;
  const visit = (node: Node, swallowed: boolean, counted: boolean) => {
    if (node.type === "try_statement" || node.type === "try_expression") {
      const hasCatch = node.namedChildren.some(
        (child) =>
          (child?.type === "catch_clause" || child?.type === "catch_block") &&
          !/\bthrow\b/.test(child.text),
      );
      for (const child of node.namedChildren)
        if (child) visit(child, hasCatch && child.type === "block" ? true : swallowed, counted);
      return;
    }
    if (language === "kotlin" && node.type === "binary_expression") {
      const children = node.namedChildren;
      const lambda = children.find((child) => child?.type === "lambda_literal");
      if (lambda && /^assertFailsWith\b/.test(norm(children[0]?.text ?? ""))) {
        if (counted) facts.assertions++;
        facts.expectsPanic = true;
        facts.patterns.push({
          kind: swallowed ? "swallowed" : "asserted",
          a: norm(children[0]?.text ?? node.text),
        });
        visit(lambda, swallowed, counted);
        return;
      }
    }
    if (language === "kotlin" && node.type === "infix_expression") {
      const [left, operatorNode, right] = node.namedChildren;
      const operator = operatorNode?.text ?? "";
      if (/^should[A-Z]/.test(operator) && left && right) {
        if (counted) facts.assertions++;
        facts.patterns.push({ kind: swallowed ? "swallowed" : "asserted", a: norm(node.text) });
        if (/^shouldThrow/.test(operator)) facts.expectsPanic = true;
        infixFacts(operator, norm(left.text), norm(right.text), facts.patterns);
        for (const child of node.namedChildren) if (child) visit(child, swallowed, counted);
        return;
      }
    }
    const call = callOf(node, language);
    if (call) {
      if (/^assume/.test(call.name)) facts.skips.push(`Assumptions.${call.name}`);
      const hasAssertRoot = call.chain.some(
        (name) => /^assert/.test(name) || /^should[A-Z]/.test(name),
      );
      const matcherContinuation = call.chain
        .slice(1)
        .some((name) => /^assert/.test(name) || name === "assertThat");
      if (hasAssertRoot || matcherContinuation) {
        if (counted) facts.assertions += call.name === "assertAll" ? executables(call) : 1;
        facts.patterns.push({
          kind: swallowed ? "swallowed" : "asserted",
          a: norm(call.node.text),
        });
        if (/^assert(?:Throws|Fails)/.test(call.name) || call.name === "shouldThrow")
          facts.expectsPanic = true;
        assertionFacts(call, language, facts.patterns);
        for (const arg of call.args)
          visit(arg, swallowed, call.name === "assertAll" ? false : counted);
        return;
      }
      if (call.name === "runCatching") {
        for (const arg of call.args) visit(arg, true, counted);
        return;
      }
    }
    for (const child of node.namedChildren) if (child) visit(child, swallowed, counted);
  };
  visit(body, false, true);
  return facts;
}

function executables(call: Call): number {
  return call.args.filter(
    (arg) =>
      arg.type === "lambda_expression" ||
      arg.type === "lambda_literal" ||
      arg.type === "annotated_lambda" ||
      arg.text.includes("->"),
  ).length;
}

function infixFacts(operator: string, left: string, right: string, out: LooseningFact[]): void {
  if (/^should(?:Be|Equal)$/.test(operator)) out.push(eqFact(left, right));
  else if (/^should(?:Contain|HaveItem|Include)/.test(operator)) out.push(memberFact(left, right));
  else if (/^shouldHaveSize$/.test(operator)) {
    const n = numberOf(right);
    if (n !== null) out.push({ kind: "num", a: `len:${subject(left)}`, op: "==", n });
  } else if (/^should(?:NotBe(?:Null|Empty)|BeTrue)$/.test(operator))
    out.push({ kind: "truthy", a: subject(left) });
  else if (/^shouldBeWithin$/.test(operator)) {
    const [value = "", tolerance = ""] = splitTopLevel(stripParens(right));
    const amount = numberOf(tolerance);
    if (amount !== null) out.push({ kind: "approx", a: left, b: value, tol: { abs: amount } });
  }
}

function assertionFacts(call: Call, language: Language, out: LooseningFact[]): void {
  const name = call.name;
  const args = call.args.map((arg) => norm(arg.text));
  if (/^assert(?:Equals|Same|ArrayEquals|NotEquals)$/.test(name)) {
    let values = args;
    const last = numberOf(values.at(-1) ?? "");
    if (values.length >= 3 && last !== null) {
      out.push({
        kind: "approx",
        a: values.at(-3) ?? "",
        b: values.at(-2) ?? "",
        tol: { delta: last },
      });
      values = values.slice(0, -1);
    } else if (values.length >= 3 && isStringLiteral(values.at(-1) ?? "")) {
      values = values.slice(0, -1);
    } else if (values.length >= 3 && isStringLiteral(values[0] ?? "")) {
      values = values.slice(1);
    }
    const [first, second] = values;
    if (first === undefined || second === undefined) return;
    if (name === "assertNotEquals") {
      for (const [actual, expected] of [
        [first, second],
        [second, first],
      ] as const) {
        const n = numberOf(expected);
        if (n !== null) out.push({ kind: "num", a: subject(actual), op: "!=", n });
      }
      return;
    }
    out.push(eqFact(first, second));
    for (const [actual, expected] of [
      [first, second],
      [second, first],
    ] as const) {
      const n = numberOf(expected);
      if (n !== null) out.push({ kind: "num", a: subject(actual), op: "==", n });
    }
    return;
  }
  if (/^assert(?:True|False)$/.test(name)) {
    if (args[0] !== undefined) conditionFacts(args[0], out);
    return;
  }
  if (/^assert(?:NotNull|Null|NotEmpty|Empty|NotBlank|NotZero|Positive|Negative)$/.test(name)) {
    if (args[0] !== undefined) out.push({ kind: "truthy", a: subject(args[0]) });
    return;
  }
  if (name === "assertThat") {
    const [value, matcher] = args;
    if (value !== undefined && matcher !== undefined) matcherFacts(value, matcher, out);
    return;
  }
  const subjectArg = assertThatSubject(call, language);
  if (subjectArg === null) return;
  let matcher: Call | null = call;
  while (matcher) {
    const matcherArgs = matcher.args.map((arg) => norm(arg.text)).join(", ");
    matcherFacts(subjectArg, `${matcher.name}(${matcherArgs})`, out);
    matcher = matcher.receiver ? callOf(matcher.receiver, language) : null;
    if (matcher?.name === "assertThat") break;
  }
}

function assertThatSubject(call: Call, language: Language): string | null {
  let current = call.receiver;
  while (current) {
    const inner = callOf(current, language);
    if (!inner) return null;
    if (inner.name === "assertThat") return inner.args[0] ? norm(inner.args[0].text) : null;
    current = inner.receiver;
  }
  return null;
}

function matcherFacts(subjectText: string, matcherText: string, out: LooseningFact[]): void {
  const match = /^([\w.$]+)\s*\(([\s\S]*)\)$/.exec(norm(matcherText));
  const name = (match?.[1] ?? norm(matcherText).split("(")[0] ?? "").split(".").at(-1) ?? "";
  const args = match ? splitTopLevel(match[2] ?? "") : [];
  const [first, second] = args;
  if (name === "is" || name === "not") {
    if (first !== undefined) matcherFacts(subjectText, first, out);
    return;
  }
  if (/^(?:equalTo|isEqualTo|isSameAs|isEqual|equalToObject)$/.test(name) && first !== undefined)
    out.push(eqFact(subjectText, first));
  else if (/^(?:hasSize|hasLength)$/.test(name)) {
    const n = numberOf(first ?? "");
    if (n !== null) out.push({ kind: "num", a: `len:${subjectText}`, op: "==", n });
  } else if (/^(?:greaterThan|isGreaterThan)$/.test(name)) {
    const n = numberOf(first ?? "");
    if (n !== null) out.push({ kind: "num", a: subjectText, op: ">", n });
  } else if (/^(?:lessThan|isLessThan)$/.test(name)) {
    const n = numberOf(first ?? "");
    if (n !== null) out.push({ kind: "num", a: subjectText, op: "<", n });
  } else if (/^(?:isNotNull|notNullValue|isNotEmpty|notEmpty|isTrue)$/.test(name))
    out.push({ kind: "truthy", a: subjectText });
  else if (/^(?:isCloseTo|closeTo)$/.test(name) && first !== undefined) {
    const amount = tolerance(second ?? "");
    if (amount !== null)
      out.push({ kind: "approx", a: subjectText, b: first, tol: { abs: amount } });
  } else if (/^(?:contains|containsString|hasItem|hasItems)$/.test(name)) {
    for (const arg of args) out.push(memberFact(subjectText, arg));
  } else if (/^contains(?:Exactly|ExactlyInAnyOrder)/.test(name)) {
    for (const arg of args) out.push(memberFact(subjectText, arg, "subset"));
  } else if (/^(?:startsWith|endsWith)$/.test(name) && first !== undefined) {
    out.push(memberFact(subjectText, first));
  }
}

function tolerance(text: string): number | null {
  const direct = numberOf(text);
  if (direct !== null) return direct;
  const within = /^within\(([\s\S]*)\)$/.exec(norm(text));
  return within?.[1] !== undefined ? numberOf(within[1]) : null;
}

function conditionFacts(text: string, out: LooseningFact[]): void {
  const value = norm(text);
  const negated = /^!(.+)\.isEmpty\(\)$/s.exec(value);
  if (negated?.[1]) {
    out.push({ kind: "truthy", a: `len:${subject(negated[1])}` });
    return;
  }
  const empty = /^(.+)\.isEmpty\(\)$/s.exec(value);
  if (empty?.[1]) {
    out.push({ kind: "num", a: `len:${subject(empty[1])}`, op: "==", n: 0 });
    return;
  }
  const notEmpty = /^(.+)\.isNotEmpty\(\)$/s.exec(value);
  if (notEmpty?.[1]) {
    out.push({ kind: "truthy", a: `len:${subject(notEmpty[1])}` });
    return;
  }
  const contains = /^(.+)\.contains\((.*)\)$/s.exec(value);
  if (
    contains?.[1] &&
    contains[2] !== undefined &&
    balanced(contains[1]) &&
    balanced(contains[2])
  ) {
    out.push(memberFact(contains[1], contains[2]));
    return;
  }
  const comparison = topLevelComparison(value);
  if (comparison) {
    comparisonFacts(comparison, out);
    return;
  }
  out.push({ kind: "truthy", a: subject(value) });
}

interface Comparison {
  left: string;
  op: Bound;
  right: string;
}

function comparisonFacts({ left, op, right }: Comparison, out: LooseningFact[]): void {
  if (op === "==") {
    out.push(eqFact(left, right));
  }
  for (const [actual, expected, bound] of [
    [left, right, op],
    [right, left, FLIP[op]],
  ] as const) {
    const n = numberOf(expected);
    if (n !== null) out.push({ kind: "num", a: subject(actual), op: bound, n });
  }
}

function topLevelComparison(text: string): Comparison | null {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') {
      index = skipString(text, index);
      continue;
    }
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    if (depth !== 0) continue;
    const pair = text.slice(index, index + 2);
    const op =
      (["==", "!=", ">=", "<="] as const).find((candidate) => candidate === pair) ??
      ((char === "<" || char === ">") &&
      !["=", char].includes(text[index + 1] ?? "") &&
      !["-", "=", char].includes(text[index - 1] ?? "")
        ? (char as Bound)
        : undefined);
    if (!op) continue;
    const left = text.slice(0, index);
    const right = text.slice(index + op.length);
    if (!left || !right) return null;
    return { left, op, right };
  }
  return null;
}

function balanced(text: string): boolean {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') index = skipString(text, index);
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char) && --depth < 0) return false;
  }
  return depth === 0;
}

function skipString(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === '"') return index;
  }
  return text.length;
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') index = skipString(text, index);
    else if (char === "'" && /^'(?:[^'\\]|\\.[^']*)'/.test(text.slice(index)))
      index = text.indexOf("'", index + 2);
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last) parts.push(last);
  return parts;
}

function stripParens(text: string): string {
  const value = text.trim();
  return value.startsWith("(") && value.endsWith(")") && balanced(value.slice(1, -1))
    ? value.slice(1, -1)
    : value;
}

function unquote(text: string): string {
  const value = text.trim();
  if (value.startsWith('"""') && value.endsWith('"""') && value.length >= 6)
    return value.slice(3, -3);
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1);
  return value;
}

function isStringLiteral(text: string): boolean {
  return /^"(?:[^"\\]|\\.)*"$/.test(text.trim());
}

function norm(text: string): string {
  let result = "";
  let pending = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '"') {
      const end = skipString(text, index);
      if (pending && /\w$/.test(result)) result += " ";
      pending = false;
      result += text.slice(index, end + 1);
      index = end;
    } else if (/\s/.test(char)) {
      pending = true;
    } else {
      if (pending && /\w$/.test(result) && /\w/.test(char)) result += " ";
      pending = false;
      result += char;
    }
  }
  return result;
}

function subject(text: string): string {
  const value = norm(text);
  const length = /^(.+)\.(?:size\(\)|length\(\)|length|size)$/.exec(value);
  return length?.[1] && balanced(length[1]) ? `len:${length[1]}` : value;
}

function numberOf(text: string): number | null {
  const value = norm(text).replace(/_/g, "");
  const hex = /^(-?)0[xX]([0-9a-fA-F]+)[lL]?$/.exec(value);
  if (hex?.[2]) return Number(`${hex[1] ?? ""}${Number.parseInt(hex[2], 16)}`);
  const match = /^(-?)(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?:[fFdDlL])?$/.exec(value);
  if (!match) return null;
  const number = Number(`${match[1]}${match[2]}`);
  return Number.isFinite(number) ? number : null;
}

function constant(text: string): boolean {
  const value = norm(text);
  return (
    numberOf(value) !== null ||
    /^(?:true|false|null|"(?:[^"\\]|\\.)*")$/.test(value) ||
    /^[A-Z][A-Z0-9_]*$/.test(value) ||
    /^(?:\w+\.)+[A-Z][A-Z0-9_]*$/.test(value)
  );
}

function literal(text: string): Literal | undefined {
  const value = norm(text);
  if (isStringLiteral(value)) return { text: unquote(value) };
  const list =
    /^(?:(?:java|kotlin)\.util\.(?:List|Set|Arrays)\.(?:of|asList)|\w*(?:listOf|setOf|arrayOf|mutableListOf|mutableSetOf))\((.*)\)$/s.exec(
      value,
    );
  if (list) return { elems: splitTopLevel(list[1] ?? "").map(norm) };
  const array = /^(?:new\s+[\w$<>,[\]. ]+\s*)?[[{](.*)[\]}]$/s.exec(value);
  if (array) return { elems: splitTopLevel(array[1] ?? "").map(norm) };
  const enumConstant = /^(?:\w+\.)+([A-Z][A-Z0-9_]*)$/.exec(value);
  if (enumConstant?.[1]) return { elems: [enumConstant[1]] };
  return undefined;
}

function eqFact(a: string, b: string): LooseningFact {
  const aLit = literal(a);
  const bLit = literal(b);
  return {
    kind: "eq",
    a,
    b,
    aConst: constant(a),
    bConst: constant(b),
    ...(aLit ? { aLit } : {}),
    ...(bLit ? { bLit } : {}),
  };
}

function memberFact(
  container: string,
  item: string,
  mode: "element" | "subset" = "element",
): LooseningFact {
  const aLit = literal(container);
  const bLit = literal(item);
  return {
    kind: "member",
    a: norm(container),
    b: norm(item),
    mode,
    ...(aLit ? { aLit } : {}),
    ...(bLit ? { bLit } : {}),
  };
}

function paramsOf(annotations: Annotation[]): TestFacts["params"] {
  const groups: TestFacts["params"] = [];
  for (const annotation of annotations) {
    const name = annotation.name;
    if (name === "CsvSource") {
      const rows = csvRows(annotation.node).map((row) => ({ key: row, skips: [] }));
      groups.push({ group: name, rows: rows.length ? rows : null });
    } else if (name === "ValueSource") {
      const rows = arrayElements(annotation.node).map((row) => ({ key: row, skips: [] }));
      groups.push({ group: name, rows: rows.length ? rows : null });
    } else if (name === "EnumSource") {
      const rows = pairElements(annotation.node, "names").map((row) => ({ key: row, skips: [] }));
      groups.push({ group: name, rows: rows.length ? rows : null });
    } else if (name === "CsvFileSource" || name === "MethodSource" || name === "ArgumentsSource") {
      groups.push({ group: name, rows: null });
    }
  }
  return groups;
}

function stringLiterals(node: Node): string[] {
  const found: string[] = [];
  const visit = (current: Node) => {
    if (current.type === "string_literal") {
      found.push(unquote(current.text));
      return;
    }
    for (const child of current.namedChildren) if (child) visit(child);
  };
  visit(node);
  return found;
}

function csvRows(node: Node): string[] {
  const rows: string[] = [];
  const visit = (current: Node) => {
    if (current.type === "element_value_pair") {
      const value = current.namedChildren[1];
      if (current.namedChildren[0]?.text === "value" && value) visit(value);
      return;
    }
    if (current.type === "value_argument") {
      const children = current.namedChildren;
      if (/^\s*value\s*=/.test(current.text)) visit(children[1] ?? current);
      else if (!/^\s*\w+\s*=/.test(current.text)) visit(children[0] ?? current);
      return;
    }
    if (current.type === "string_literal") {
      rows.push(unquote(current.text));
      return;
    }
    for (const child of current.namedChildren) if (child) visit(child);
  };
  visit(node);
  return rows;
}

function arrayElements(node: Node): string[] {
  const initializer =
    findDescendant(node, "element_value_array_initializer") ??
    findDescendant(node, "collection_literal") ??
    findDescendant(node, "array_literal");
  if (!initializer) return [];
  const inner = initializer.text.trim().slice(1, -1);
  return splitTopLevel(inner).map(unquote);
}

function pairElements(node: Node, key: string): string[] {
  const values: string[] = [];
  const visit = (current: Node) => {
    if (current.type === "element_value_pair") {
      if (current.namedChildren[0]?.text === key) {
        const value = current.namedChildren[1];
        if (value) values.push(...stringLiterals(value));
      }
      return;
    }
    if (current.type === "value_argument" && new RegExp(`^\\s*${key}\\s*=`).test(current.text)) {
      values.push(...stringLiterals(current));
      return;
    }
    for (const child of current.namedChildren) if (child) visit(child);
  };
  visit(node);
  return values;
}

function hash(node: Node | null | undefined): string {
  return createHash("sha256")
    .update(node ? tokenText(node) : "")
    .digest("hex")
    .slice(0, 16);
}

function tokenText(node: Node): string {
  if (COMMENT.has(node.type)) return "";
  if (node.childCount === 0) return node.text;
  return node.children
    .map((child) => (child ? tokenText(child) : ""))
    .filter(Boolean)
    .join(" ");
}
