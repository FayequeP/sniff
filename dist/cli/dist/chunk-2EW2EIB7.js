import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  git
} from "./chunk-S4L7WZU3.js";
import {
  BudgetExceeded,
  RunBudget,
  spawnWithBudget
} from "./chunk-OT4JGNBZ.js";

// ../cli/src/weakening/js.ts
import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse as parsePath,
  posix,
  relative,
  resolve,
  sep
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { format } from "node:util";

// ../../node_modules/.pnpm/@babel+parser@8.1.3/node_modules/@babel/parser/lib/index.js
var Position = class {
  constructor(line, col, index) {
    this.line = void 0;
    this.column = void 0;
    if (index !== void 0) this.index = void 0;
    this.line = line;
    this.column = col;
    if (index !== void 0) this.index = index;
  }
};
var SourceLocation = class {
  start;
  end;
  filename;
  identifierName;
  constructor(start, end) {
    this.start = start;
    this.end = end;
  }
};
function createPositionWithColumnOffset(position, columnOffset) {
  const {
    line,
    column,
    index
  } = position;
  return new Position(line, column + columnOffset, index + columnOffset);
}
var code = "BABEL_PARSER_SOURCETYPE_MODULE_REQUIRED";
var ModuleErrors = {
  ImportMetaOutsideModule: {
    message: `import.meta may appear only with 'sourceType: "module"'`,
    code
  },
  ImportOutsideModule: {
    message: `'import' and 'export' may appear only with 'sourceType: "module"'`,
    code
  }
};
var NodeDescriptions = {
  ArrayPattern: "array destructuring pattern",
  AssignmentExpression: "assignment expression",
  AssignmentPattern: "assignment expression",
  ArrowFunctionExpression: "arrow function expression",
  ConditionalExpression: "conditional expression",
  CatchClause: "catch clause",
  ForOfStatement: "for-of statement",
  ForInStatement: "for-in statement",
  ForStatement: "for-loop",
  FormalParameters: "function parameter list",
  Identifier: "identifier",
  ImportSpecifier: "import specifier",
  ImportDefaultSpecifier: "import default specifier",
  ImportNamespaceSpecifier: "import namespace specifier",
  ObjectPattern: "object destructuring pattern",
  ParenthesizedExpression: "parenthesized expression",
  RestElement: "rest element",
  UpdateExpression: {
    true: "prefix operation",
    false: "postfix operation"
  },
  VariableDeclarator: "variable declaration",
  YieldExpression: "yield expression"
};
var toNodeDescription = (node) => node.type === "UpdateExpression" ? NodeDescriptions.UpdateExpression[`${node.prefix}`] : NodeDescriptions[node.type];
var StandardErrors = {
  AccessorIsGenerator: ({
    kind
  }) => `A ${kind}ter cannot be a generator.`,
  ArgumentsInClass: "'arguments' is only allowed in functions and class methods.",
  AsyncFunctionInSingleStatementContext: "Async functions can only be declared at the top level or inside a block.",
  AwaitBindingIdentifier: "Can not use 'await' as identifier inside an async function.",
  AwaitBindingIdentifierInStaticBlock: "Can not use 'await' as identifier inside a static block.",
  AwaitExpressionFormalParameter: "'await' is not allowed in async function parameters.",
  AwaitUsingNotInAsyncContext: "'await using' is only allowed within async functions and at the top levels of modules.",
  AwaitNotInAsyncContext: "'await' is only allowed within async functions and at the top levels of modules.",
  BadGetterArity: "A 'get' accessor must not have any formal parameters.",
  BadSetterArity: "A 'set' accessor must have exactly one formal parameter.",
  BadSetterRestParameter: "A 'set' accessor function argument must not be a rest parameter.",
  ConstructorClassField: "Classes may not have a field named 'constructor'.",
  ConstructorClassPrivateField: "Classes may not have a private field named '#constructor'.",
  ConstructorIsAccessor: "Class constructor may not be an accessor.",
  ConstructorIsAsync: "Constructor can't be an async function.",
  ConstructorIsGenerator: "Constructor can't be a generator.",
  DeclarationMissingInitializer: ({
    kind
  }) => `Missing initializer in ${kind} declaration.`,
  DecoratorArgumentsOutsideParentheses: "Decorator arguments must be moved inside parentheses: use '@(decorator(args))' instead of '@(decorator)(args)'.",
  DecoratorsBeforeAfterExport: "Decorators can be placed *either* before or after the 'export' keyword, but not in both locations at the same time.",
  DecoratorConstructor: "Decorators can't be used with a constructor. Did you mean '@dec class { ... }'?",
  DecoratorSemicolon: "Decorators must not be followed by a semicolon.",
  DecoratorStaticBlock: "Decorators can't be used with a static block.",
  DeferImportRequiresNamespace: 'Only `import defer * as x from "./module"` is valid.',
  DeferExportInvalidAll: '`export defer * from "./module"` is invalid. Explicitly list the re-exported names.',
  DeletePrivateField: "Deleting a private field is not allowed.",
  DestructureNamedImport: "ES2015 named imports do not destructure. Use another statement for destructuring after the import.",
  DuplicateConstructor: "Duplicate constructor in the same class.",
  DuplicateDefaultExport: "Only one default export allowed per module.",
  DuplicateExport: ({
    exportName
  }) => `\`${exportName}\` has already been exported. Exported identifiers must be unique.`,
  DuplicateProto: "Redefinition of __proto__ property.",
  DuplicateRegExpFlags: "Duplicate regular expression flag.",
  ElementAfterRest: "Rest element must be last element.",
  EscapedCharNotAnIdentifier: "Invalid Unicode escape.",
  ExportBindingIsString: ({
    localName,
    exportName,
    typeModifierIn
  }) => `A string literal cannot be used as an exported binding without \`from\`.
- Did you mean \`export ${typeModifierIn === "declaration" ? "type " : ""}{ ${typeModifierIn === "specifier" ? "type " : ""}'${localName}' as '${exportName}' } from 'some-module'\`?`,
  ExportDefaultFromAsIdentifier: "'from' is not allowed as an identifier after 'export default'.",
  FilteredNamespaceDuplicateName: ({
    name
  }) => `Duplicate name '${name}' in filtered namespace.`,
  FilteredNamespaceRename: "Names in a filtered namespace cannot be renamed using `as`.",
  FilteredNamespaceTypeModifier: "Names in a filtered namespace cannot have a type modifier.",
  ForInOfLoopInitializer: ({
    type
  }) => `'${type === "ForInStatement" ? "for-in" : "for-of"}' loop variable declaration may not have an initializer.`,
  ForInUsing: "For-in loop may not start with 'using' declaration.",
  ForOfAsync: "The left-hand side of a for-of loop may not be 'async'.",
  ForOfLet: "The left-hand side of a for-of loop may not start with 'let'.",
  GeneratorInSingleStatementContext: "Generators can only be declared at the top level or inside a block.",
  IllegalBreakContinue: ({
    type
  }) => `Unsyntactic ${type === "BreakStatement" ? "break" : "continue"}.`,
  IllegalLanguageModeDirective: "Illegal 'use strict' directive in function with non-simple parameter list.",
  IllegalReturn: "'return' outside of function.",
  ImportBindingIsString: ({
    importName
  }) => `A string literal cannot be used as an imported binding.
- Did you mean \`import { "${importName}" as foo }\`?`,
  ImportCallArity: ({
    phase,
    sync
  }) => `\`import${phase ? `.${phase}` : sync ? ".sync" : ""}()\` requires exactly one or two arguments.`,
  ImportCallNotNewExpression: ({
    phase,
    sync
  }) => `Cannot use new with import${phase ? `.${phase}` : sync ? ".sync" : ""}().`,
  ImportCallSpreadArgument: ({
    phase,
    sync
  }) => `\`...\` is not allowed in \`import${phase ? `.${phase}` : sync ? ".sync" : ""}()\`.`,
  IncompatibleRegExpUVFlags: "The 'u' and 'v' regular expression flags cannot be enabled at the same time.",
  InvalidBigIntLiteral: "Invalid BigIntLiteral.",
  InvalidCodePoint: "Code point out of bounds.",
  InvalidCoverDiscardElement: "'void' must be followed by an expression when not used in a binding position.",
  InvalidCoverInitializedName: "Invalid shorthand property initializer.",
  InvalidDigit: ({
    radix
  }) => `Expected number in radix ${radix}.`,
  InvalidEscapeSequence: "Bad character escape sequence.",
  InvalidEscapeSequenceTemplate: "Invalid escape sequence in template.",
  InvalidEscapedReservedWord: ({
    reservedWord
  }) => `Escape sequence in keyword ${reservedWord}.`,
  InvalidIdentifier: ({
    identifierName
  }) => `Invalid identifier ${identifierName}.`,
  InvalidLhs: ({
    ancestor
  }) => `Invalid left-hand side in ${toNodeDescription(ancestor)}.`,
  InvalidLhsBinding: ({
    ancestor
  }) => `Binding invalid left-hand side in ${toNodeDescription(ancestor)}.`,
  InvalidLhsOptionalChaining: ({
    ancestor
  }) => `Invalid optional chaining in the left-hand side of ${toNodeDescription(ancestor)}.`,
  InvalidOrMissingExponent: "Floating-point numbers require a valid exponent after the 'e'.",
  InvalidOrUnexpectedToken: ({
    unexpected
  }) => `Unexpected character '${unexpected}'.`,
  InvalidParenthesizedAssignment: "Invalid parenthesized assignment pattern.",
  InvalidPrivateFieldResolution: ({
    identifierName
  }) => `Private name #${identifierName} is not defined.`,
  InvalidPropertyBindingPattern: "Binding member expression.",
  InvalidRestAssignmentPattern: "Invalid rest operator's argument.",
  LabelRedeclaration: ({
    labelName
  }) => `Label '${labelName}' is already declared.`,
  LetInLexicalBinding: "'let' is disallowed as a lexically bound name.",
  LineTerminatorBeforeArrow: "No line break is allowed before '=>'.",
  MalformedRegExpFlags: "Invalid regular expression flag.",
  MissingClassName: "A class name is required.",
  MissingEqInAssignment: "Only '=' operator can be used for specifying default value.",
  MissingSemicolon: "Missing semicolon.",
  MissingPlugin: ({
    missingPlugin
  }) => `This experimental syntax requires enabling the parser plugin: ${missingPlugin.map((name) => JSON.stringify(name)).join(", ")}.`,
  MissingOneOfPlugins: ({
    missingPlugin
  }) => `This experimental syntax requires enabling one of the following parser plugin(s): ${missingPlugin.map((name) => JSON.stringify(name)).join(", ")}.`,
  MissingUnicodeEscape: "Expecting Unicode escape sequence \\uXXXX.",
  MixingCoalesceWithLogical: "Nullish coalescing operator(??) requires parens when mixing with logical operators.",
  ModuleAttributeInvalidValue: "Only string literals are allowed as module attribute values.",
  ModuleAttributesWithDuplicateKeys: ({
    key
  }) => `Duplicate key "${key}" is not allowed in module attributes.`,
  ModuleExportNameHasLoneSurrogate: ({
    surrogateCharCode
  }) => `An export name cannot include a lone surrogate, found '\\u${surrogateCharCode.toString(16)}'.`,
  ModuleExportUndefined: ({
    localName
  }) => `Export '${localName}' is not defined.`,
  MultipleDefaultsInSwitch: "Multiple default clauses.",
  NewlineAfterThrow: "Illegal newline after throw.",
  NoCatchOrFinally: "Missing catch or finally clause.",
  NumberIdentifier: "Identifier directly after number.",
  NumericSeparatorInEscapeSequence: "Numeric separators are not allowed inside unicode escape sequences or hex escape sequences.",
  ObsoleteAwaitStar: "'await*' has been removed from the async functions proposal. Use Promise.all() instead.",
  OptionalChainingNoNew: "Constructors in/after an Optional Chain are not allowed.",
  OptionalChainingNoTemplate: "Tagged Template Literals are not allowed in optionalChain.",
  OverrideOnConstructor: "'override' modifier cannot appear on a constructor declaration.",
  ParamDupe: "Argument name clash.",
  PatternHasAccessor: "Object pattern can't contain getter or setter.",
  PatternHasMethod: "Object pattern can't contain methods.",
  PrivateInExpectedIn: ({
    identifierName
  }) => `Private names are only allowed in property accesses (\`obj.#${identifierName}\`) or in \`in\` expressions (\`#${identifierName} in obj\`).`,
  PrivateNameRedeclaration: ({
    identifierName
  }) => `Duplicate private name #${identifierName}.`,
  RestTrailingComma: "Unexpected trailing comma after rest element.",
  SloppyFunction: "In non-strict mode code, functions can only be declared at top level or inside a block.",
  SloppyFunctionAnnexB: "In non-strict mode code, functions can only be declared at top level, inside a block, or as the body of an if statement.",
  SourcePhaseImportRequiresDefault: 'Only `import source x from "./module"` is valid.',
  StaticPrototype: "Classes may not have static property named prototype.",
  SuperCallNotNewExpression: "Cannot use new with super(...).",
  SuperNotAllowed: "`super()` is only valid inside a class constructor of a subclass. Maybe a typo in the method name ('constructor') or not extending another class?",
  SuperPrivateField: "Private fields can't be accessed on super.",
  TrailingDecorator: "Decorators must be attached to a class element.",
  UnexpectedArgumentPlaceholder: "Unexpected argument placeholder.",
  UnexpectedDigitAfterHash: "Unexpected digit after hash token.",
  UnexpectedImportExport: "'import' and 'export' may only appear at the top level.",
  UnexpectedKeyword: ({
    keyword
  }) => `Unexpected keyword '${keyword}'.`,
  UnexpectedLeadingDecorator: "Leading decorators must be attached to a class declaration.",
  UnexpectedLexicalDeclaration: "Lexical declaration cannot appear in a single-statement context.",
  UnexpectedNewTarget: "`new.target` can only be used in functions or class properties.",
  UnexpectedNumericSeparator: "A numeric separator is only allowed between two digits.",
  UnexpectedPrivateField: "Unexpected private name.",
  UnexpectedReservedWord: ({
    reservedWord
  }) => `Unexpected reserved word '${reservedWord}'.`,
  UnexpectedSuper: "'super' is only allowed in object methods and classes.",
  UnexpectedToken: ({
    expected,
    unexpected
  }) => `Unexpected token${unexpected ? ` '${unexpected}'.` : ""}${expected ? `, expected "${expected}"` : ""}`,
  UnexpectedTokenUnaryExponentiation: "Illegal expression. Wrap left hand side or entire exponentiation in parentheses.",
  UnexpectedUsingDeclaration: "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement.",
  UnexpectedVoidPattern: "Unexpected void binding.",
  UnsupportedDecoratorExport: "A decorated export must export a class declaration.",
  UnsupportedDefaultExport: "Only expressions, functions or classes are allowed as the `default` export.",
  UnsupportedImport: "`import` can only be used in `import()` or `import.meta`.",
  UnsupportedMetaProperty: ({
    target,
    onlyValidPropertyName
  }) => `The only valid meta property for ${target} is ${target}.${onlyValidPropertyName}.`,
  UnsupportedParameterDecorator: "Decorators cannot be used to decorate parameters.",
  UnsupportedPropertyDecorator: "Decorators cannot be used to decorate object literal properties.",
  UnsupportedSuper: "'super' can only be used with function calls (i.e. super()) or in property accesses (i.e. super.prop or super[prop]).",
  UnterminatedComment: "Unterminated comment.",
  UnterminatedRegExp: "Unterminated regular expression.",
  UnterminatedString: "Unterminated string constant.",
  UnterminatedTemplate: "Unterminated template.",
  UsingDeclarationExport: "Using declaration cannot be exported.",
  UsingDeclarationHasBindingPattern: "Using declaration cannot have destructuring patterns.",
  VarRedeclaration: ({
    identifierName
  }) => `Identifier '${identifierName}' has already been declared.`,
  VoidPatternCatchClauseParam: "A void binding can not be the catch clause parameter. Use `try { ... } catch { ... }` if you want to discard the caught error.",
  VoidPatternInitializer: "A void binding may not have an initializer.",
  YieldBindingIdentifier: "Can not use 'yield' as identifier inside a generator.",
  YieldInParameter: "Yield expression is not allowed in formal parameters.",
  YieldNotInGeneratorFunction: "'yield' is only allowed within generator functions.",
  ZeroDigitNumericSeparator: "Numeric separator can not be used after leading 0."
};
var StrictModeErrors = {
  StrictDelete: "Deleting local variable in strict mode.",
  StrictEvalArguments: ({
    referenceName
  }) => `Assigning to '${referenceName}' in strict mode.`,
  StrictEvalArgumentsBinding: ({
    bindingName
  }) => `Binding '${bindingName}' in strict mode.`,
  StrictFunction: "In strict mode code, functions can only be declared at top level or inside a block.",
  StrictNumericEscape: "The only valid numeric escape in strict mode is '\\0'.",
  StrictOctalLiteral: "Legacy octal literals are not allowed in strict mode.",
  StrictWith: "'with' in strict mode."
};
var ParseExpressionErrors = {
  ParseExpressionEmptyInput: "Unexpected parseExpression() input: The input is empty or contains only comments.",
  ParseExpressionExpectsEOF: ({
    unexpected
  }) => `Unexpected parseExpression() input: The input should contain exactly one expression, but the first expression is followed by the unexpected character \`${String.fromCodePoint(unexpected)}\`.`
};
var UnparenthesizedPipeBodyDescriptions = /* @__PURE__ */ new Set(["ArrowFunctionExpression", "AssignmentExpression", "ConditionalExpression", "YieldExpression"]);
var PipelineOperatorErrors = {
  PipeTopicRequiresHackPipes: 'Topic references are only supported when using the `"proposal": "hack"` version of the pipeline proposal.',
  PipeTopicUnbound: "Topic reference is unbound; it must be inside a pipe body.",
  PipeTopicUnconfiguredToken: ({
    token
  }) => `Invalid topic token ${token}. In order to use ${token} as a topic reference, the pipelineOperator plugin must be configured with { "proposal": "hack", "topicToken": "${token}" }.`,
  PipeTopicUnused: "Hack-style pipe body does not contain a topic reference; Hack-style pipes must use topic at least once.",
  PipeUnparenthesizedBody: ({
    type
  }) => `Hack-style pipe body cannot be an unparenthesized ${toNodeDescription({
    type
  })}; please wrap it in parentheses.`,
  PipelineUnparenthesized: "Cannot mix binary operator with solo-await F#-style pipeline. Please wrap the pipeline in parentheses."
};
var FunctionBindErrors = {
  UnsupportedBind: "Binding should be performed on object property.",
  UnsupportedBindRHS: "The right-hand side of binding can not be super or import."
};
function defineHidden(obj, key, value) {
  Object.defineProperty(obj, key, {
    enumerable: false,
    configurable: true,
    value
  });
}
function toParseErrorConstructor({
  toMessage,
  code: code2,
  reasonCode,
  syntaxPlugin
}) {
  const hasMissingPlugin = reasonCode === "MissingPlugin" || reasonCode === "MissingOneOfPlugins";
  return function constructor(loc, pos, details) {
    const error = new SyntaxError();
    error.code = code2;
    error.reasonCode = reasonCode;
    error.loc = loc;
    error.pos = pos;
    error.syntaxPlugin = syntaxPlugin;
    if (hasMissingPlugin) {
      error.missingPlugin = details.missingPlugin;
    }
    defineHidden(error, "clone", function clone(overrides = {}) {
      const {
        line,
        column,
        index = pos
      } = overrides.loc ?? loc;
      return constructor(new Position(line, column), index, {
        ...details,
        ...overrides.details
      });
    });
    defineHidden(error, "details", details);
    Object.defineProperty(error, "message", {
      configurable: true,
      get() {
        const message = `${toMessage(details)} (${loc.line}:${loc.column})`;
        this.message = message;
        return message;
      },
      set(value) {
        Object.defineProperty(this, "message", {
          value,
          writable: true
        });
      }
    });
    return error;
  };
}
function ParseErrorEnum(argument, syntaxPlugin) {
  if (Array.isArray(argument)) {
    return (parseErrorTemplates) => ParseErrorEnum(parseErrorTemplates, argument[0]);
  }
  const ParseErrorConstructors = {};
  for (const reasonCode of Object.keys(argument)) {
    const template = argument[reasonCode];
    const {
      message,
      ...rest
    } = typeof template === "string" ? {
      message: () => template
    } : typeof template === "function" ? {
      message: template
    } : template;
    const toMessage = typeof message === "string" ? () => message : message;
    ParseErrorConstructors[reasonCode] = toParseErrorConstructor({
      code: "BABEL_PARSER_SYNTAX_ERROR",
      reasonCode,
      toMessage,
      ...syntaxPlugin ? {
        syntaxPlugin
      } : {},
      ...rest
    });
  }
  return ParseErrorConstructors;
}
var Errors = {
  ...ParseErrorEnum(ModuleErrors),
  ...ParseErrorEnum(StandardErrors),
  ...ParseErrorEnum(StrictModeErrors),
  ...ParseErrorEnum(ParseExpressionErrors),
  ...ParseErrorEnum`pipelineOperator`(PipelineOperatorErrors),
  ...ParseErrorEnum`functionBind`(FunctionBindErrors)
};
function createDefaultOptions() {
  return {
    sourceType: "script",
    sourceFilename: void 0,
    startIndex: 0,
    startColumn: 0,
    startLine: 1,
    allowAwaitOutsideFunction: false,
    allowReturnOutsideFunction: false,
    allowNewTargetOutsideFunction: false,
    allowImportExportEverywhere: false,
    allowSuperOutsideMethod: false,
    allowUndeclaredExports: false,
    allowYieldOutsideFunction: false,
    plugins: [],
    strictMode: void 0,
    ranges: false,
    locations: true,
    tokens: false,
    createImportExpressions: true,
    createParenthesizedExpressions: false,
    errorRecovery: false,
    attachComment: true,
    annexB: true
  };
}
function getOptions(opts) {
  const options = createDefaultOptions();
  if (opts == null) {
    return options;
  }
  if (opts.annexB != null && opts.annexB !== false) {
    throw new Error("The `annexB` option can only be set to `false`.");
  }
  for (const key of Object.keys(options)) {
    if (opts[key] != null) options[key] = opts[key];
  }
  if (options.startLine === 1) {
    if (opts.startIndex == null && options.startColumn > 0) {
      options.startIndex = options.startColumn;
    } else if (opts.startColumn == null && options.startIndex > 0) {
      options.startColumn = options.startIndex;
    }
  } else if (opts.startColumn == null || opts.startIndex == null) {
    throw new Error("With a `startLine > 1` you must also specify `startIndex` and `startColumn`.");
  }
  if (options.sourceType === "commonjs") {
    if (opts.allowAwaitOutsideFunction != null) {
      throw new Error("The `allowAwaitOutsideFunction` option cannot be used with `sourceType: 'commonjs'`.");
    }
    if (opts.allowReturnOutsideFunction != null) {
      throw new Error("`sourceType: 'commonjs'` implies `allowReturnOutsideFunction: true`, please remove the `allowReturnOutsideFunction` option or use `sourceType: 'script'`.");
    }
    if (opts.allowNewTargetOutsideFunction != null) {
      throw new Error("`sourceType: 'commonjs'` implies `allowNewTargetOutsideFunction: true`, please remove the `allowNewTargetOutsideFunction` option or use `sourceType: 'script'`.");
    }
  }
  return options;
}
function toESTreeLocation(node) {
  if (node.loc) {
    const {
      start,
      end
    } = node.loc;
    node.loc.start = new Position(start.line, start.column);
    node.loc.end = new Position(end.line, end.column);
  }
  return node;
}
var estree = (superClass) => class ESTreeParserMixin extends superClass {
  createPosition(loc) {
    return new Position(loc.line, loc.column);
  }
  parse() {
    const file = super.parse();
    if (this.optionFlags & 512) {
      file.tokens = file.tokens.map(toESTreeLocation);
    }
    return toESTreeLocation(file);
  }
  parseRegExpLiteral({
    pattern,
    flags
  }) {
    let regex = null;
    try {
      regex = new RegExp(pattern, flags);
    } catch (_) {
    }
    const node = this.estreeParseLiteral(regex);
    node.regex = {
      pattern,
      flags
    };
    return node;
  }
  parseBigIntLiteral(value) {
    let bigInt;
    try {
      bigInt = BigInt(value);
    } catch {
      bigInt = null;
    }
    const node = this.estreeParseLiteral(bigInt);
    node.bigint = node.value !== null ? String(node.value) : value;
    return node;
  }
  estreeParseLiteral(value) {
    return this.parseLiteral(value, "Literal");
  }
  parseStringLiteral(value) {
    return this.estreeParseLiteral(value);
  }
  parseNumericLiteral(value) {
    return this.estreeParseLiteral(value);
  }
  parseNullLiteral() {
    return this.estreeParseLiteral(null);
  }
  parseBooleanLiteral(value) {
    return this.estreeParseLiteral(value);
  }
  estreeParseChainExpression(node, endNode) {
    const chain = this.startNodeAtNode(node);
    chain.expression = node;
    return this.finishNodeAtNode(chain, "ChainExpression", endNode);
  }
  directiveToStmt(directive) {
    const expression = directive.value;
    delete directive.value;
    this.castNodeTo(expression, "Literal");
    expression.raw = expression.extra.raw;
    expression.value = expression.extra.expressionValue;
    const stmt = this.castNodeTo(directive, "ExpressionStatement");
    stmt.expression = expression;
    stmt.directive = expression.extra.rawValue;
    delete expression.extra;
    return stmt;
  }
  fillOptionalPropertiesForTSESLint(node) {
  }
  cloneEstreeStringLiteral(node) {
    const {
      start,
      end,
      loc,
      range,
      raw,
      value
    } = node;
    const cloned = Object.create(node.constructor.prototype);
    cloned.type = "Literal";
    cloned.start = start;
    cloned.end = end;
    cloned.loc = loc;
    cloned.range = range;
    cloned.raw = raw;
    cloned.value = value;
    return cloned;
  }
  initFunction(node, isAsync) {
    super.initFunction(node, isAsync);
    node.expression = false;
  }
  checkDeclaration(node) {
    if (node != null && this.isObjectProperty(node)) {
      this.checkDeclaration(node.value);
    } else {
      super.checkDeclaration(node);
    }
  }
  getObjectOrClassMethodParams(method) {
    return method.value.params;
  }
  isValidDirective(stmt) {
    return stmt.type === "ExpressionStatement" && stmt.expression.type === "Literal" && typeof stmt.expression.value === "string" && !stmt.expression.extra?.parenthesized;
  }
  parseBlockBody(node, allowDirectives, topLevel, end, afterBlockParse) {
    super.parseBlockBody(node, allowDirectives, topLevel, end, afterBlockParse);
    const directiveStatements = node.directives.map((d) => this.directiveToStmt(d));
    node.body = directiveStatements.concat(node.body);
    delete node.directives;
  }
  parsePrivateName() {
    const node = super.parsePrivateName();
    return this.convertPrivateNameToPrivateIdentifier(node);
  }
  convertPrivateNameToPrivateIdentifier(node) {
    const name = super.getPrivateNameSV(node);
    delete node.id;
    node.name = name;
    return this.castNodeTo(node, "PrivateIdentifier");
  }
  isPrivateName(node) {
    return node.type === "PrivateIdentifier";
  }
  getPrivateNameSV(node) {
    return node.name;
  }
  parseLiteral(value, type) {
    const node = super.parseLiteral(value, type);
    node.raw = node.extra.raw;
    delete node.extra;
    return node;
  }
  parseFunctionBody(node, allowExpression, isMethod = false) {
    super.parseFunctionBody(node, allowExpression, isMethod);
    node.expression = node.body.type !== "BlockStatement";
  }
  parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope = false) {
    let funcNode = this.startNode();
    funcNode.kind = node.kind;
    funcNode = super.parseMethod(funcNode, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope);
    delete funcNode.kind;
    const {
      typeParameters
    } = node;
    if (typeParameters) {
      delete node.typeParameters;
      funcNode.typeParameters = typeParameters;
      this.resetStartLocationFromNode(funcNode, typeParameters);
    }
    const valueNode = this.castNodeTo(funcNode, this.hasPlugin("typescript") && !funcNode.body ? "TSEmptyBodyFunctionExpression" : "FunctionExpression");
    node.value = valueNode;
    if (type === "ClassPrivateMethod") {
      node.computed = false;
    }
    if (this.hasPlugin("typescript")) {
      if (node.abstract) {
        delete node.abstract;
        return this.finishNode(node, "TSAbstractMethodDefinition");
      }
    }
    if (type === "ObjectMethod") {
      if (node.kind === "method") {
        node.kind = "init";
      }
      node.shorthand = false;
      return this.finishNode(node, "Property");
    } else {
      return this.finishNode(node, "MethodDefinition");
    }
  }
  nameIsConstructor(key) {
    if (key.type === "Literal") return key.value === "constructor";
    return super.nameIsConstructor(key);
  }
  parseClassProperty(...args) {
    const propertyNode = super.parseClassProperty(...args);
    if (propertyNode.abstract && this.hasPlugin("typescript")) {
      delete propertyNode.abstract;
      this.castNodeTo(propertyNode, "TSAbstractPropertyDefinition");
    } else {
      this.castNodeTo(propertyNode, "PropertyDefinition");
    }
    return propertyNode;
  }
  parseClassPrivateProperty(...args) {
    const propertyNode = super.parseClassPrivateProperty(...args);
    if (propertyNode.abstract && this.hasPlugin("typescript")) {
      this.castNodeTo(propertyNode, "TSAbstractPropertyDefinition");
    } else {
      this.castNodeTo(propertyNode, "PropertyDefinition");
    }
    propertyNode.computed = false;
    return propertyNode;
  }
  parseClassAccessorProperty(node) {
    const accessorPropertyNode = super.parseClassAccessorProperty(node);
    if (accessorPropertyNode.abstract && this.hasPlugin("typescript")) {
      delete accessorPropertyNode.abstract;
      this.castNodeTo(accessorPropertyNode, "TSAbstractAccessorProperty");
    } else {
      this.castNodeTo(accessorPropertyNode, "AccessorProperty");
    }
    return accessorPropertyNode;
  }
  parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors) {
    const node = super.parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors);
    if (node) {
      node.kind = "init";
      this.castNodeTo(node, "Property");
    }
    return node;
  }
  finishObjectProperty(node) {
    node.kind = "init";
    return this.finishNode(node, "Property");
  }
  isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding) {
    return type === "Property" ? "value" : super.isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding);
  }
  isAssignable(node, isBinding) {
    if (node != null && this.isObjectProperty(node)) {
      return this.isAssignable(node.value, isBinding);
    }
    return super.isAssignable(node, isBinding);
  }
  toAssignable(node, isLHS = false) {
    if (node != null && this.isObjectProperty(node)) {
      const {
        key,
        value
      } = node;
      if (this.isPrivateName(key)) {
        this.classScope.usePrivateName(this.getPrivateNameSV(key), key.start);
      }
      this.toAssignable(value, isLHS);
    } else {
      super.toAssignable(node, isLHS);
    }
  }
  toAssignableObjectExpressionProp(prop, isLast, isLHS) {
    if (prop.type === "Property" && (prop.kind === "get" || prop.kind === "set")) {
      this.raise(Errors.PatternHasAccessor, prop.key);
    } else if (prop.type === "Property" && prop.method) {
      this.raise(Errors.PatternHasMethod, prop.key);
    } else {
      super.toAssignableObjectExpressionProp(prop, isLast, isLHS);
    }
  }
  finishCallExpression(unfinished, optional) {
    const node = super.finishCallExpression(unfinished, optional);
    if (node.callee.type === "Import") {
      this.castNodeTo(node, "ImportExpression");
      node.source = node.arguments[0];
      node.options = node.arguments[1] ?? null;
      delete node.arguments;
      delete node.callee;
    } else if (node.type === "OptionalCallExpression") {
      this.castNodeTo(node, "CallExpression");
    } else {
      node.optional = false;
    }
    return node;
  }
  parseExport(unfinished, decorators) {
    const exportStartLoc = this.state.lastTokStartLoc;
    const node = super.parseExport(unfinished, decorators);
    switch (node.type) {
      case "ExportAllDeclaration":
        node.exported = null;
        break;
      case "ExportNamedDeclaration":
        if (node.specifiers.length === 1 && node.specifiers[0].type === "ExportNamespaceSpecifier" && !node.specifiers[0].exportsFilter) {
          this.castNodeTo(node, "ExportAllDeclaration");
          node.exported = node.specifiers[0].exported;
          delete node.specifiers;
        }
      case "ExportDefaultDeclaration":
        {
          const {
            declaration
          } = node;
          if (declaration?.type === "ClassDeclaration" && declaration.decorators?.length > 0 && declaration.start === node.start) {
            this.resetStartLocation(node, exportStartLoc);
          }
        }
        break;
    }
    return node;
  }
  stopParseSubscript(base, state) {
    const node = super.stopParseSubscript(base, state);
    if (state.optionalChainMember) {
      return this.estreeParseChainExpression(node, base);
    }
    return node;
  }
  parseMember(base, startLoc, state, computed, optional) {
    const node = super.parseMember(base, startLoc, state, computed, optional);
    if (node.type === "OptionalMemberExpression") {
      this.castNodeTo(node, "MemberExpression");
    } else {
      node.optional = false;
    }
    return node;
  }
  isOptionalMemberExpression(node) {
    if (node.type === "ChainExpression") {
      return node.expression.type === "MemberExpression";
    }
    return super.isOptionalMemberExpression(node);
  }
  hasPropertyAsPrivateName(node) {
    if (node.type === "ChainExpression") {
      node = node.expression;
    }
    return super.hasPropertyAsPrivateName(node);
  }
  isObjectProperty(node) {
    return node.type === "Property" && node.kind === "init" && !node.method;
  }
  isObjectMethod(node) {
    return node.type === "Property" && (node.method || node.kind === "get" || node.kind === "set");
  }
  castNodeTo(node, type) {
    const result = super.castNodeTo(node, type);
    this.fillOptionalPropertiesForTSESLint(result);
    return result;
  }
  cloneIdentifier(node) {
    const cloned = super.cloneIdentifier(node);
    this.fillOptionalPropertiesForTSESLint(cloned);
    return cloned;
  }
  cloneStringLiteral(node) {
    if (node.type === "Literal") {
      return this.cloneEstreeStringLiteral(node);
    }
    return super.cloneStringLiteral(node);
  }
  finishNodeAt(node, type, endLoc) {
    return toESTreeLocation(super.finishNodeAt(node, type, endLoc));
  }
  finishNodeAtNode(node, type, endNode) {
    return toESTreeLocation(super.finishNodeAtNode(node, type, endNode));
  }
  finishNode(node, type) {
    const result = super.finishNode(node, type);
    this.fillOptionalPropertiesForTSESLint(result);
    return result;
  }
  resetStartLocation(node, startLoc) {
    super.resetStartLocation(node, startLoc);
    toESTreeLocation(node);
  }
  resetEndLocation(node, endLoc = this.state.lastTokEndLoc) {
    super.resetEndLocation(node, endLoc);
    toESTreeLocation(node);
  }
};
var beforeExpr = true;
var startsExpr = true;
var isLoop = true;
var isAssign = true;
var prefix = true;
var postfix = true;
var ExportedTokenType = class {
  label;
  keyword;
  beforeExpr;
  startsExpr;
  rightAssociative;
  isLoop;
  isAssign;
  prefix;
  postfix;
  binop;
  constructor(label, conf = {}) {
    this.label = label;
    this.keyword = conf.keyword;
    this.beforeExpr = !!conf.beforeExpr;
    this.startsExpr = !!conf.startsExpr;
    this.rightAssociative = !!conf.rightAssociative;
    this.isLoop = !!conf.isLoop;
    this.isAssign = !!conf.isAssign;
    this.prefix = !!conf.prefix;
    this.postfix = !!conf.postfix;
    this.binop = conf.binop != null ? conf.binop : null;
  }
};
var keywords$1 = /* @__PURE__ */ new Map();
function createKeyword(name, options = {}) {
  options.keyword = name;
  const token = createToken(name, options);
  keywords$1.set(name, token);
  return token;
}
function createBinop(name, binop) {
  return createToken(name, {
    beforeExpr,
    binop
  });
}
var tokenTypeCounter = -1;
var tokenTypes = [];
var tokenLabels = [];
var tokenBinops = [];
var tokenBeforeExprs = [];
var tokenStartsExprs = [];
var tokenPrefixes = [];
function createToken(name, options = {}) {
  ++tokenTypeCounter;
  tokenLabels.push(name);
  tokenBinops.push(options.binop ?? -1);
  tokenBeforeExprs.push(options.beforeExpr ?? false);
  tokenStartsExprs.push(options.startsExpr ?? false);
  tokenPrefixes.push(options.prefix ?? false);
  tokenTypes.push(new ExportedTokenType(name, options));
  return tokenTypeCounter;
}
function createKeywordLike(name, options = {}) {
  ++tokenTypeCounter;
  keywords$1.set(name, tokenTypeCounter);
  tokenLabels.push(name);
  tokenBinops.push(options.binop ?? -1);
  tokenBeforeExprs.push(options.beforeExpr ?? false);
  tokenStartsExprs.push(options.startsExpr ?? false);
  tokenPrefixes.push(options.prefix ?? false);
  tokenTypes.push(new ExportedTokenType("name", options));
  return tokenTypeCounter;
}
var tt = {
  bracketL: createToken("[", {
    beforeExpr,
    startsExpr
  }),
  bracketR: createToken("]"),
  braceL: createToken("{", {
    beforeExpr,
    startsExpr
  }),
  braceBarL: createToken("{|", {
    beforeExpr,
    startsExpr
  }),
  braceR: createToken("}"),
  braceBarR: createToken("|}"),
  parenL: createToken("(", {
    beforeExpr,
    startsExpr
  }),
  parenR: createToken(")"),
  comma: createToken(",", {
    beforeExpr
  }),
  semi: createToken(";", {
    beforeExpr
  }),
  colon: createToken(":", {
    beforeExpr
  }),
  doubleColon: createToken("::", {
    beforeExpr
  }),
  dot: createToken("."),
  question: createToken("?", {
    beforeExpr
  }),
  questionDot: createToken("?."),
  arrow: createToken("=>", {
    beforeExpr
  }),
  template: createToken("template"),
  ellipsis: createToken("...", {
    beforeExpr
  }),
  backQuote: createToken("`", {
    startsExpr
  }),
  dollarBraceL: createToken("${", {
    beforeExpr,
    startsExpr
  }),
  templateTail: createToken("...`", {
    startsExpr
  }),
  templateNonTail: createToken("...${", {
    beforeExpr,
    startsExpr
  }),
  at: createToken("@"),
  hash: createToken("#", {
    startsExpr
  }),
  interpreterDirective: createToken("#!..."),
  eq: createToken("=", {
    beforeExpr,
    isAssign
  }),
  assign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  slashAssign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  xorAssign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  moduloAssign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  incDec: createToken("++/--", {
    prefix,
    postfix,
    startsExpr
  }),
  bang: createToken("!", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  tilde: createToken("~", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  doubleCaret: createToken("^^", {
    startsExpr
  }),
  doubleAt: createToken("@@", {
    startsExpr
  }),
  pipeline: createBinop("|>", 0),
  nullishCoalescing: createBinop("??", 1),
  logicalOR: createBinop("||", 1),
  logicalAND: createBinop("&&", 2),
  bitwiseOR: createBinop("|", 3),
  bitwiseXOR: createBinop("^", 4),
  bitwiseAND: createBinop("&", 5),
  equality: createBinop("==/!=/===/!==", 6),
  lt: createBinop("</>/<=/>=", 7),
  gt: createBinop("</>/<=/>=", 7),
  relational: createBinop("</>/<=/>=", 7),
  bitShift: createBinop("<</>>/>>>", 8),
  bitShiftL: createBinop("<</>>/>>>", 8),
  bitShiftR: createBinop("<</>>/>>>", 8),
  plusMin: createToken("+/-", {
    beforeExpr,
    binop: 9,
    prefix,
    startsExpr
  }),
  modulo: createToken("%", {
    binop: 10,
    startsExpr
  }),
  star: createToken("*", {
    binop: 10
  }),
  slash: createBinop("/", 10),
  exponent: createToken("**", {
    beforeExpr,
    binop: 11,
    rightAssociative: true
  }),
  _in: createKeyword("in", {
    beforeExpr,
    binop: 7
  }),
  _instanceof: createKeyword("instanceof", {
    beforeExpr,
    binop: 7
  }),
  _break: createKeyword("break"),
  _case: createKeyword("case", {
    beforeExpr
  }),
  _catch: createKeyword("catch"),
  _continue: createKeyword("continue"),
  _debugger: createKeyword("debugger"),
  _default: createKeyword("default", {
    beforeExpr
  }),
  _else: createKeyword("else", {
    beforeExpr
  }),
  _finally: createKeyword("finally"),
  _function: createKeyword("function", {
    startsExpr
  }),
  _if: createKeyword("if"),
  _return: createKeyword("return", {
    beforeExpr
  }),
  _switch: createKeyword("switch"),
  _throw: createKeyword("throw", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _try: createKeyword("try"),
  _var: createKeyword("var"),
  _const: createKeyword("const"),
  _with: createKeyword("with"),
  _new: createKeyword("new", {
    beforeExpr,
    startsExpr
  }),
  _this: createKeyword("this", {
    startsExpr
  }),
  _super: createKeyword("super", {
    startsExpr
  }),
  _class: createKeyword("class", {
    startsExpr
  }),
  _extends: createKeyword("extends", {
    beforeExpr
  }),
  _export: createKeyword("export"),
  _import: createKeyword("import", {
    startsExpr
  }),
  _null: createKeyword("null", {
    startsExpr
  }),
  _true: createKeyword("true", {
    startsExpr
  }),
  _false: createKeyword("false", {
    startsExpr
  }),
  _typeof: createKeyword("typeof", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _void: createKeyword("void", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _delete: createKeyword("delete", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _do: createKeyword("do", {
    isLoop,
    beforeExpr
  }),
  _for: createKeyword("for", {
    isLoop
  }),
  _while: createKeyword("while", {
    isLoop
  }),
  _arguments: createKeywordLike("arguments", {
    startsExpr
  }),
  _as: createKeywordLike("as", {
    startsExpr
  }),
  _assert: createKeywordLike("assert", {
    startsExpr
  }),
  _async: createKeywordLike("async", {
    startsExpr
  }),
  _await: createKeywordLike("await", {
    startsExpr
  }),
  _defer: createKeywordLike("defer", {
    startsExpr
  }),
  _from: createKeywordLike("from", {
    startsExpr
  }),
  _get: createKeywordLike("get", {
    startsExpr
  }),
  _let: createKeywordLike("let", {
    startsExpr
  }),
  _meta: createKeywordLike("meta", {
    startsExpr
  }),
  _of: createKeywordLike("of", {
    startsExpr
  }),
  _sent: createKeywordLike("sent", {
    startsExpr
  }),
  _set: createKeywordLike("set", {
    startsExpr
  }),
  _source: createKeywordLike("source", {
    startsExpr
  }),
  _static: createKeywordLike("static", {
    startsExpr
  }),
  _struct: createKeywordLike("struct", {
    startsExpr
  }),
  _sync: createKeywordLike("sync", {
    startsExpr
  }),
  _using: createKeywordLike("using", {
    startsExpr
  }),
  _yield: createKeywordLike("yield", {
    startsExpr
  }),
  _asserts: createKeywordLike("asserts", {
    startsExpr
  }),
  _checks: createKeywordLike("checks", {
    startsExpr
  }),
  _exports: createKeywordLike("exports", {
    startsExpr
  }),
  _global: createKeywordLike("global", {
    startsExpr
  }),
  _implements: createKeywordLike("implements", {
    startsExpr
  }),
  _intrinsic: createKeywordLike("intrinsic", {
    startsExpr
  }),
  _infer: createKeywordLike("infer", {
    startsExpr
  }),
  _is: createKeywordLike("is", {
    startsExpr
  }),
  _mixins: createKeywordLike("mixins", {
    startsExpr
  }),
  _proto: createKeywordLike("proto", {
    startsExpr
  }),
  _require: createKeywordLike("require", {
    startsExpr
  }),
  _satisfies: createKeywordLike("satisfies", {
    startsExpr
  }),
  _keyof: createKeywordLike("keyof", {
    startsExpr
  }),
  _readonly: createKeywordLike("readonly", {
    startsExpr
  }),
  _unique: createKeywordLike("unique", {
    startsExpr
  }),
  _abstract: createKeywordLike("abstract", {
    startsExpr
  }),
  _declare: createKeywordLike("declare", {
    startsExpr
  }),
  _enum: createKeywordLike("enum", {
    startsExpr
  }),
  _module: createKeywordLike("module", {
    startsExpr
  }),
  _namespace: createKeywordLike("namespace", {
    startsExpr
  }),
  _interface: createKeywordLike("interface", {
    startsExpr
  }),
  _type: createKeywordLike("type", {
    startsExpr
  }),
  _opaque: createKeywordLike("opaque", {
    startsExpr
  }),
  name: createToken("name", {
    startsExpr
  }),
  placeholder: createToken("%%", {
    startsExpr
  }),
  string: createToken("string", {
    startsExpr
  }),
  num: createToken("num", {
    startsExpr
  }),
  bigint: createToken("bigint", {
    startsExpr
  }),
  regexp: createToken("regexp", {
    startsExpr
  }),
  privateName: createToken("#name", {
    startsExpr
  }),
  eof: createToken("eof"),
  jsxName: createToken("jsxName"),
  jsxText: createToken("jsxText", {
    beforeExpr
  }),
  jsxTagStart: createToken("jsxTagStart", {
    startsExpr
  }),
  jsxTagEnd: createToken("jsxTagEnd")
};
function tokenIsIdentifier(token) {
  return token >= 89 && token <= 132;
}
function tokenKeywordOrIdentifierIsKeyword(token) {
  return token <= 88;
}
function tokenIsKeywordOrIdentifier(token) {
  return token >= 54 && token <= 132;
}
function tokenIsLiteralPropertyName(token) {
  return token >= 54 && token <= 135;
}
function tokenComesBeforeExpression(token) {
  return tokenBeforeExprs[token];
}
function tokenCanStartExpression(token) {
  return tokenStartsExprs[token];
}
function tokenIsAssignment(token) {
  return token >= 25 && token <= 29;
}
function tokenIsFlowInterfaceOrTypeOrOpaque(token) {
  return token >= 128 && token <= 130;
}
function tokenIsLoop(token) {
  return token >= 86 && token <= 88;
}
function tokenIsKeyword(token) {
  return token >= 54 && token <= 88;
}
function tokenIsOperator(token) {
  return token >= 35 && token <= 55;
}
function tokenIsPostfix(token) {
  return token === 30;
}
function tokenIsPrefix(token) {
  return tokenPrefixes[token];
}
function tokenIsTSTypeOperator(token) {
  return token >= 120 && token <= 122;
}
function tokenIsTSDeclarationStart(token) {
  return token >= 123 && token <= 129;
}
function tokenLabelName(token) {
  return tokenLabels[token];
}
function tokenOperatorPrecedence(token) {
  return tokenBinops[token];
}
function tokenIsRightAssociative(token) {
  return token === 53;
}
function tokenIsTemplate(token) {
  return token >= 20 && token <= 21;
}
function getExportedToken(token) {
  return tokenTypes[token];
}
var TokContext = class {
  constructor(token, preserveSpace) {
    this.token = token;
    this.preserveSpace = !!preserveSpace;
  }
  token;
  preserveSpace;
};
var types = {
  brace: new TokContext("{"),
  j_oTag: new TokContext("<tag"),
  j_cTag: new TokContext("</tag"),
  j_expr: new TokContext("<tag>...</tag>", true)
};
var bmpIdentifierStart = /[\p{ID_Start}\u0558\u058b\u058c\u088f\u0c5c\u0cdc\u208f\u209d-\u209f\ua7ce\ua7cf\ua7d2\ua7d4\ua7dd\ua7e2\ua7f1\uab6c\uab6d]/u;
var bmpIdentifier = /[\p{ID_Continue}\u0558\u058b\u058c\u088f\u0c5c\u0cdc\u208f\u209d-\u209f\ua7ce\ua7cf\ua7d2\ua7d4\ua7dd\ua7e2\ua7f1\uab6c\uab6d\u05c8\u05c9\u0b53\u0b54\u1acf-\u1af0]/u;
var supplementaryIdentifierStartCodes = [1979, 4, 385, 25, 1388, 2, 18, 21, 3100, 0, 678, 43, 22, 0, 1662, 0, 6, 10, 209, 310, 18458, 24, 3, 24, 287, 4, 6146, 7, 1239, 4, 47, 23, 96, 114, 14, 913, 15, 50, 8017, 5, 64, 0, 9534, 0, 2169, 5, 7, 86, 15, 6, 55, 50, 1729, 30, 2, 2, 2, 1, 2, 6, 3, 4, 10, 1, 53307, 5, 223, 0, 5764, 11, 21763, 4297, 39815, 11327];
var supplementaryIdentifierCodes = [3787, 4, 33, 11, 3173, 7, 633, 9, 7, 0, 45879, 1, 296, 2, 9, 1, 3, 0, 33, 1, 5218, 0, 3, 0, 8, 1, 6, 0];
function isInSupplementarySet(code2, set) {
  let pos = 65536;
  for (let i = 0, length = set.length; i < length; i += 2) {
    pos += set[i];
    if (pos > code2) return false;
    pos += set[i + 1];
    if (pos >= code2) return true;
  }
  return false;
}
function isIdentifierStart(code2) {
  if (code2 < 65) return code2 === 36;
  if (code2 <= 90) return true;
  if (code2 < 97) return code2 === 95;
  if (code2 <= 122) return true;
  if (code2 <= 65535) {
    return code2 >= 170 && bmpIdentifierStart.test(String.fromCharCode(code2));
  }
  return !isNaN(code2) && code2 <= 1114111 && (bmpIdentifierStart.test(String.fromCodePoint(code2)) || isInSupplementarySet(code2, supplementaryIdentifierStartCodes));
}
function isIdentifierChar(code2) {
  if (code2 < 48) return code2 === 36;
  if (code2 < 58) return true;
  if (code2 < 65) return false;
  if (code2 <= 90) return true;
  if (code2 < 97) return code2 === 95;
  if (code2 <= 122) return true;
  if (code2 <= 65535) {
    return code2 >= 170 && bmpIdentifier.test(String.fromCharCode(code2));
  }
  return !isNaN(code2) && code2 <= 1114111 && (bmpIdentifier.test(String.fromCodePoint(code2)) || isInSupplementarySet(code2, supplementaryIdentifierStartCodes) || isInSupplementarySet(code2, supplementaryIdentifierCodes));
}
var reservedWords = {
  keyword: ["break", "case", "catch", "continue", "debugger", "default", "do", "else", "finally", "for", "function", "if", "return", "switch", "throw", "try", "var", "const", "while", "with", "new", "this", "super", "class", "extends", "export", "import", "null", "true", "false", "in", "instanceof", "typeof", "void", "delete"],
  strict: ["implements", "interface", "let", "package", "private", "protected", "public", "static", "yield"],
  strictBind: ["eval", "arguments"]
};
var keywords = new Set(reservedWords.keyword);
var reservedWordsStrictSet = new Set(reservedWords.strict);
var reservedWordsStrictBindSet = new Set(reservedWords.strictBind);
function isReservedWord(word, inModule) {
  return inModule && word === "await" || word === "enum";
}
function isStrictReservedWord(word, inModule) {
  return isReservedWord(word, inModule) || reservedWordsStrictSet.has(word);
}
function isStrictBindOnlyReservedWord(word) {
  return reservedWordsStrictBindSet.has(word);
}
function isStrictBindReservedWord(word, inModule) {
  return isStrictReservedWord(word, inModule) || isStrictBindOnlyReservedWord(word);
}
function isKeyword(word) {
  return keywords.has(word);
}
function isIteratorStart(current, next, next2) {
  return current === 64 && next === 64 && isIdentifierStart(next2);
}
var reservedWordLikeSet = /* @__PURE__ */ new Set(["break", "case", "catch", "continue", "debugger", "default", "do", "else", "finally", "for", "function", "if", "return", "switch", "throw", "try", "var", "const", "while", "with", "new", "this", "super", "class", "extends", "export", "import", "null", "true", "false", "in", "instanceof", "typeof", "void", "delete", "implements", "interface", "let", "package", "private", "protected", "public", "static", "yield", "eval", "arguments", "enum", "await"]);
function canBeReservedWord(word) {
  return reservedWordLikeSet.has(word);
}
var Scope = class {
  flags = 0;
  names = /* @__PURE__ */ new Map();
  firstLexicalName = "";
  constructor(flags) {
    this.flags = flags;
  }
};
var ScopeHandler = class {
  parser;
  scopeStack = [];
  inModule;
  undefinedExports = /* @__PURE__ */ new Map();
  constructor(parser, inModule) {
    this.parser = parser;
    this.inModule = inModule;
  }
  get inTopLevel() {
    return (this.currentScope().flags & 1) > 0;
  }
  get inFunction() {
    return (this.currentVarScopeFlags() & 2) > 0;
  }
  get allowSuper() {
    return (this.currentThisScopeFlags() & 16) > 0;
  }
  get allowDirectSuper() {
    return (this.currentThisScopeFlags() & 32) > 0;
  }
  get allowNewTarget() {
    return (this.currentThisScopeFlags() & 512) > 0;
  }
  get inClass() {
    return (this.currentThisScopeFlags() & 64) > 0;
  }
  get inClassAndNotInNonArrowFunction() {
    const flags = this.currentThisScopeFlags();
    return (flags & 64) > 0 && (flags & 2) === 0;
  }
  get inStaticBlock() {
    for (let i = this.scopeStack.length - 1; ; i--) {
      const {
        flags
      } = this.scopeStack[i];
      if (flags & 128) {
        return true;
      }
      if (flags & (3715 | 64)) {
        return false;
      }
    }
  }
  get inNonArrowFunction() {
    return (this.currentThisScopeFlags() & 2) > 0;
  }
  get inBareCaseStatement() {
    return (this.currentScope().flags & 256) > 0;
  }
  get treatFunctionsAsVar() {
    return this.treatFunctionsAsVarInScope(this.currentScope());
  }
  createScope(flags) {
    return new Scope(flags);
  }
  enter(flags) {
    this.scopeStack.push(this.createScope(flags));
  }
  exit() {
    const scope = this.scopeStack.pop();
    return scope.flags;
  }
  treatFunctionsAsVarInScope(scope) {
    return !!(scope.flags & (2 | 128) || !this.parser.inModule && scope.flags & 1);
  }
  declareName(name, bindingType, loc) {
    let scope = this.currentScope();
    if (bindingType & 8 || bindingType & 16) {
      this.checkRedeclarationInScope(scope, name, bindingType, loc);
      let type = scope.names.get(name) || 0;
      if (bindingType & 16) {
        type = type | 4;
      } else {
        if (!scope.firstLexicalName) {
          scope.firstLexicalName = name;
        }
        type = type | 2;
      }
      scope.names.set(name, type);
      if (bindingType & 8) {
        this.maybeExportDefined(scope, name);
      }
    } else if (bindingType & 4) {
      for (let i = this.scopeStack.length - 1; i >= 0; --i) {
        scope = this.scopeStack[i];
        this.checkRedeclarationInScope(scope, name, bindingType, loc);
        scope.names.set(name, (scope.names.get(name) || 0) | 1);
        this.maybeExportDefined(scope, name);
        if (scope.flags & 3715) break;
      }
    }
    if (this.parser.inModule && scope.flags & 1) {
      this.undefinedExports.delete(name);
    }
  }
  maybeExportDefined(scope, name) {
    if (this.parser.inModule && scope.flags & 1) {
      this.undefinedExports.delete(name);
    }
  }
  checkRedeclarationInScope(scope, name, bindingType, loc) {
    if (this.isRedeclaredInScope(scope, name, bindingType)) {
      this.parser.raise(Errors.VarRedeclaration, loc, {
        identifierName: name
      });
    }
  }
  isRedeclaredInScope(scope, name, bindingType) {
    if (!(bindingType & 1)) return false;
    if (bindingType & 8) {
      return scope.names.has(name);
    }
    const type = scope.names.get(name) || 0;
    if (bindingType & 16) {
      return (type & 2) > 0 || !this.treatFunctionsAsVarInScope(scope) && (type & 1) > 0;
    }
    return (type & 2) > 0 && !(scope.flags & 8 && scope.firstLexicalName === name) || !this.treatFunctionsAsVarInScope(scope) && (type & 4) > 0;
  }
  checkLocalExport(id) {
    const {
      name
    } = id;
    const topLevelScope = this.scopeStack[0];
    if (!topLevelScope.names.has(name)) {
      this.undefinedExports.set(name, id.start);
    }
  }
  currentScope() {
    return this.scopeStack[this.scopeStack.length - 1];
  }
  currentVarScopeFlags() {
    for (let i = this.scopeStack.length - 1; ; i--) {
      const {
        flags
      } = this.scopeStack[i];
      if (flags & 3715) {
        return flags;
      }
    }
  }
  currentThisScopeFlags() {
    for (let i = this.scopeStack.length - 1; ; i--) {
      const {
        flags
      } = this.scopeStack[i];
      if (flags & (3715 | 64) && !(flags & 4)) {
        return flags;
      }
    }
  }
};
var FlowScope = class extends Scope {
  declareFunctions = /* @__PURE__ */ new Set();
};
var FlowScopeHandler = class extends ScopeHandler {
  createScope(flags) {
    return new FlowScope(flags);
  }
  declareName(name, bindingType, loc) {
    const scope = this.currentScope();
    if (bindingType & 2048) {
      this.checkRedeclarationInScope(scope, name, bindingType, loc);
      this.maybeExportDefined(scope, name);
      scope.declareFunctions.add(name);
      return;
    }
    super.declareName(name, bindingType, loc);
  }
  isRedeclaredInScope(scope, name, bindingType) {
    if (super.isRedeclaredInScope(scope, name, bindingType)) return true;
    if (bindingType & 2048 && !scope.declareFunctions.has(name)) {
      const type = scope.names.get(name);
      return (type & 4) > 0 || (type & 2) > 0;
    }
    return false;
  }
  checkLocalExport(id) {
    if (!this.scopeStack[0].declareFunctions.has(id.name)) {
      super.checkLocalExport(id);
    }
  }
};
var reservedTypes = /* @__PURE__ */ new Set(["_", "any", "bool", "boolean", "empty", "extends", "false", "interface", "mixed", "null", "number", "static", "string", "true", "typeof", "void"]);
var FlowErrorTemplates = {
  AmbiguousConditionalArrow: "Ambiguous expression: wrap the arrow functions in parentheses to disambiguate.",
  AmbiguousDeclareModuleKind: "Found both `declare module.exports` and `declare export` in the same module. Modules can only have 1 since they are either an ES module or they are a CommonJS module.",
  AssignReservedType: ({
    reservedType
  }) => `Cannot overwrite reserved type ${reservedType}.`,
  DeclareClassElement: "The `declare` modifier can only appear on class fields.",
  DeclareClassFieldInitializer: "Initializers are not allowed in fields with the `declare` modifier.",
  DuplicateDeclareModuleExports: "Duplicate `declare module.exports` statement.",
  EnumBooleanMemberNotInitialized: ({
    memberName,
    enumName
  }) => `Boolean enum members need to be initialized. Use either \`${memberName} = true,\` or \`${memberName} = false,\` in enum \`${enumName}\`.`,
  EnumDuplicateMemberName: ({
    memberName,
    enumName
  }) => `Enum member names need to be unique, but the name \`${memberName}\` has already been used before in enum \`${enumName}\`.`,
  EnumInconsistentMemberValues: ({
    enumName
  }) => `Enum \`${enumName}\` has inconsistent member initializers. Either use no initializers, or consistently use literals (either booleans, numbers, or strings) for all member initializers.`,
  EnumInvalidExplicitType: ({
    invalidEnumType,
    enumName
  }) => `Enum type \`${invalidEnumType}\` is not valid. Use one of \`boolean\`, \`number\`, \`string\`, or \`symbol\` in enum \`${enumName}\`.`,
  EnumInvalidExplicitTypeUnknownSupplied: ({
    enumName
  }) => `Supplied enum type is not valid. Use one of \`boolean\`, \`number\`, \`string\`, or \`symbol\` in enum \`${enumName}\`.`,
  EnumInvalidMemberInitializerPrimaryType: ({
    enumName,
    memberName,
    explicitType
  }) => `Enum \`${enumName}\` has type \`${explicitType}\`, so the initializer of \`${memberName}\` needs to be a ${explicitType} literal.`,
  EnumInvalidMemberInitializerSymbolType: ({
    enumName,
    memberName
  }) => `Symbol enum members cannot be initialized. Use \`${memberName},\` in enum \`${enumName}\`.`,
  EnumInvalidMemberInitializerUnknownType: ({
    enumName,
    memberName
  }) => `The enum member initializer for \`${memberName}\` needs to be a literal (either a boolean, number, or string) in enum \`${enumName}\`.`,
  EnumInvalidMemberName: ({
    enumName,
    memberName,
    suggestion
  }) => `Enum member names cannot start with lowercase 'a' through 'z'. Instead of using \`${memberName}\`, consider using \`${suggestion}\`, in enum \`${enumName}\`.`,
  EnumNumberMemberNotInitialized: ({
    enumName,
    memberName
  }) => `Number enum members need to be initialized, e.g. \`${memberName} = 1\` in enum \`${enumName}\`.`,
  EnumStringMemberInconsistentlyInitialized: ({
    enumName
  }) => `String enum members need to consistently either all use initializers, or use no initializers, in enum \`${enumName}\`.`,
  GetterMayNotHaveThisParam: "A getter cannot have a `this` parameter.",
  ImportTypeShorthandOnlyInPureImport: "The `type` and `typeof` keywords on named imports can only be used on regular `import` statements. It cannot be used with `import type` or `import typeof` statements.",
  InexactInsideExact: "Explicit inexact syntax cannot appear inside an explicit exact object type.",
  InexactInsideNonObject: "Explicit inexact syntax cannot appear in class or interface definitions.",
  InexactVariance: "Explicit inexact syntax cannot have variance.",
  InvalidNonTypeImportInDeclareModule: "Imports within a `declare module` body must always be `import type` or `import typeof`.",
  MissingTypeParamDefault: "Type parameter declaration needs a default, since a preceding type parameter declaration has a default.",
  NestedDeclareModule: "`declare module` cannot be used inside another `declare module`.",
  NestedFlowComment: "Cannot have a flow comment inside another flow comment.",
  PatternIsOptional: {
    message: "A binding pattern parameter cannot be optional in an implementation signature."
  },
  SetterMayNotHaveThisParam: "A setter cannot have a `this` parameter.",
  SpreadVariance: "Spread properties cannot have variance.",
  ThisParamAnnotationRequired: "A type annotation is required for the `this` parameter.",
  ThisParamBannedInConstructor: "Constructors cannot have a `this` parameter; constructors don't bind `this` like other functions.",
  ThisParamMayNotBeOptional: "The `this` parameter cannot be optional.",
  ThisParamMustBeFirst: "The `this` parameter must be the first function parameter.",
  ThisParamNoDefault: "The `this` parameter may not have a default value.",
  TypeBeforeInitializer: "Type annotations must come before default assignments, e.g. instead of `age = 25: number` use `age: number = 25`.",
  TypeCastInPattern: "The type cast expression is expected to be wrapped with parenthesis.",
  UnexpectedExplicitInexactInObject: "Explicit inexact syntax must appear at the end of an inexact object.",
  UnexpectedReservedType: ({
    reservedType
  }) => `Unexpected reserved type ${reservedType}.`,
  UnexpectedReservedUnderscore: "`_` is only allowed as a type argument to call or new.",
  UnexpectedSpaceBetweenModuloChecks: "Spaces between `%` and `checks` are not allowed here.",
  UnexpectedSpreadType: "Spread operator cannot appear in class or interface definitions.",
  UnexpectedSubtractionOperand: 'Unexpected token, expected "number" or "bigint".',
  UnexpectedTokenAfterTypeParameter: "Expected an arrow function after this type parameter declaration.",
  UnexpectedTypeParameterBeforeAsyncArrowFunction: "Type parameters must come after the async keyword, e.g. instead of `<T> async () => {}`, use `async <T>() => {}`.",
  UnsupportedDeclareExportKind: ({
    unsupportedExportKind,
    suggestion
  }) => `\`declare export ${unsupportedExportKind}\` is not supported. Use \`${suggestion}\` instead.`,
  UnsupportedStatementInDeclareModule: "Only declares and type imports are allowed inside declare module.",
  UnterminatedFlowComment: "Unterminated flow-comment."
};
var FlowErrors = ParseErrorEnum`flow`(FlowErrorTemplates);
function isEsModuleType(bodyElement) {
  return bodyElement.type === "DeclareExportAllDeclaration" || bodyElement.type === "DeclareExportDeclaration" && (!bodyElement.declaration || bodyElement.declaration.type !== "TypeAlias" && bodyElement.declaration.type !== "InterfaceDeclaration");
}
function hasTypeImportKind(node) {
  return node.importKind === "type" || node.importKind === "typeof";
}
var exportSuggestions = {
  const: "declare export var",
  let: "declare export var",
  type: "export type",
  interface: "export interface"
};
function partition(list, test) {
  const list1 = [];
  const list2 = [];
  for (let i = 0; i < list.length; i++) {
    (test(list[i], i, list) ? list1 : list2).push(list[i]);
  }
  return [list1, list2];
}
var FLOW_PRAGMA_REGEX = /\*?\s*@((?:no)?flow)\b/;
var flow = (superClass) => class FlowParserMixin extends superClass {
  flowPragma = void 0;
  getScopeHandler() {
    return FlowScopeHandler;
  }
  shouldParseTypes() {
    return this.getPluginOption("flow", "all") || this.flowPragma === "flow";
  }
  finishToken(type, val) {
    if (type !== 133 && type !== 9 && type !== 24) {
      if (this.flowPragma === void 0) {
        this.flowPragma = null;
      }
    }
    super.finishToken(type, val);
  }
  addComment(comment) {
    if (this.flowPragma === void 0) {
      const matches = FLOW_PRAGMA_REGEX.exec(comment.value);
      if (!matches) ;
      else if (matches[1] === "flow") {
        this.flowPragma = "flow";
      } else if (matches[1] === "noflow") {
        this.flowPragma = "noflow";
      } else {
        throw new Error("Unexpected flow pragma");
      }
    }
    super.addComment(comment);
  }
  flowParseTypeInitialiser(tok) {
    const oldInType = this.state.inType;
    this.state.inType = true;
    this.expect(tok || 10);
    const type = this.flowParseType();
    this.state.inType = oldInType;
    return type;
  }
  flowParsePredicate() {
    const node = this.startNode();
    const moduloLoc = this.state.startLoc;
    this.next();
    this.expectContextual(109);
    if (this.state.lastTokStartLoc.index > moduloLoc.index + 1) {
      this.raise(FlowErrors.UnexpectedSpaceBetweenModuloChecks, moduloLoc);
    }
    if (this.eat(6)) {
      node.value = super.parseExpression();
      this.expect(7);
      return this.finishNode(node, "DeclaredPredicate");
    } else {
      return this.finishNode(node, "InferredPredicate");
    }
  }
  flowParseTypeAndPredicateInitialiser(allowLonePredicate) {
    const oldInType = this.state.inType;
    this.state.inType = true;
    this.expect(10);
    let type = null;
    let predicate = null;
    if (allowLonePredicate && this.match(50)) {
      this.state.inType = oldInType;
      predicate = this.flowParsePredicate();
    } else {
      type = this.flowParseType();
      this.state.inType = oldInType;
      if (this.match(50)) {
        predicate = this.flowParsePredicate();
      }
    }
    return [type, predicate];
  }
  flowParseDeclareClass(node) {
    this.next();
    this.flowParseInterfaceish(node, true);
    return this.finishNode(node, "DeclareClass");
  }
  flowParseDeclareFunction(node) {
    this.next();
    const id = node.id = this.parseIdentifier();
    const typeNode = this.startNode();
    const typeContainer = this.startNode();
    if (this.match(43)) {
      typeNode.typeParameters = this.flowParseTypeParameterDeclaration();
    } else {
      typeNode.typeParameters = null;
    }
    this.expect(6);
    const tmp = this.flowParseFunctionTypeParams();
    typeNode.params = tmp.params;
    typeNode.rest = tmp.rest;
    typeNode.this = tmp._this;
    this.expect(7);
    [typeNode.returnType, node.predicate] = this.flowParseTypeAndPredicateInitialiser(false);
    typeContainer.typeAnnotation = this.finishNode(typeNode, "FunctionTypeAnnotation");
    id.typeAnnotation = this.finishNode(typeContainer, "TypeAnnotation");
    this.resetEndLocation(id);
    this.semicolon();
    this.scope.declareName(node.id.name, 2048, node.id.start);
    return this.finishNode(node, "DeclareFunction");
  }
  flowParseDeclare(node, insideModule) {
    if (this.match(76)) {
      return this.flowParseDeclareClass(node);
    } else if (this.match(64)) {
      return this.flowParseDeclareFunction(node);
    } else if (this.match(70)) {
      return this.flowParseDeclareVariable(node);
    } else if (this.eatContextual(126)) {
      if (this.match(12)) {
        return this.flowParseDeclareModuleExports(node);
      } else {
        if (insideModule) {
          this.raise(FlowErrors.NestedDeclareModule, this.state.lastTokStartLoc);
        }
        return this.flowParseDeclareModule(node);
      }
    } else if (this.isContextual(129)) {
      return this.flowParseDeclareTypeAlias(node);
    } else if (this.isContextual(130)) {
      return this.flowParseDeclareOpaqueType(node);
    } else if (this.isContextual(128)) {
      return this.flowParseDeclareInterface(node);
    } else if (this.match(78)) {
      return this.flowParseDeclareExportDeclaration(node, insideModule);
    }
    throw this.unexpected();
  }
  flowParseDeclareVariable(node) {
    this.next();
    node.id = this.flowParseTypeAnnotatableIdentifier();
    this.scope.declareName(node.id.name, 5, node.id.start);
    this.semicolon();
    return this.finishNode(node, "DeclareVariable");
  }
  flowParseDeclareModule(node) {
    this.scope.enter(0);
    if (this.match(133)) {
      node.id = super.parseExprAtom();
    } else {
      node.id = this.parseIdentifier();
    }
    const bodyNode = this.startNode();
    const body = bodyNode.body = [];
    this.expect(2);
    while (!this.match(4)) {
      const bodyNode2 = this.startNode();
      if (this.match(79)) {
        this.next();
        if (!this.isContextual(129) && !this.match(83)) {
          this.raise(FlowErrors.InvalidNonTypeImportInDeclareModule, this.state.lastTokStartLoc);
        }
        body.push(super.parseImport(bodyNode2));
      } else {
        this.expectContextual(124, FlowErrors.UnsupportedStatementInDeclareModule);
        body.push(this.flowParseDeclare(bodyNode2, true));
      }
    }
    this.scope.exit();
    this.expect(4);
    node.body = this.finishNode(bodyNode, "BlockStatement");
    let kind = null;
    let hasModuleExport = false;
    body.forEach((bodyElement) => {
      if (isEsModuleType(bodyElement)) {
        if (kind === "CommonJS") {
          this.raise(FlowErrors.AmbiguousDeclareModuleKind, bodyElement);
        }
        kind = "ES";
      } else if (bodyElement.type === "DeclareModuleExports") {
        if (hasModuleExport) {
          this.raise(FlowErrors.DuplicateDeclareModuleExports, bodyElement);
        }
        if (kind === "ES") {
          this.raise(FlowErrors.AmbiguousDeclareModuleKind, bodyElement);
        }
        kind = "CommonJS";
        hasModuleExport = true;
      }
    });
    node.kind = kind || "CommonJS";
    return this.finishNode(node, "DeclareModule");
  }
  flowParseDeclareExportDeclaration(node, insideModule) {
    this.expect(78);
    if (this.eat(61)) {
      if (this.match(64) || this.match(76)) {
        node.declaration = this.flowParseDeclare(this.startNode());
      } else {
        node.declaration = this.flowParseType();
        this.semicolon();
      }
      node.default = true;
      return this.finishNode(node, "DeclareExportDeclaration");
    } else {
      if (this.match(71) || this.isLet() || (this.isContextual(129) || this.isContextual(128)) && !insideModule) {
        const label = this.state.value;
        throw this.raise(FlowErrors.UnsupportedDeclareExportKind, this.state.startLoc, {
          unsupportedExportKind: label,
          suggestion: exportSuggestions[label]
        });
      }
      if (this.match(70) || this.match(64) || this.match(76) || this.isContextual(130)) {
        node.declaration = this.flowParseDeclare(this.startNode());
        node.default = false;
        return this.finishNode(node, "DeclareExportDeclaration");
      } else if (this.match(51) || this.match(2) || this.isContextual(128) || this.isContextual(129) || this.isContextual(130)) {
        const result = this.parseExport(node, null);
        if (result.type === "ExportNamedDeclaration") {
          result.default = false;
          delete result.exportKind;
          return this.castNodeTo(result, "DeclareExportDeclaration");
        } else {
          return this.castNodeTo(result, "DeclareExportAllDeclaration");
        }
      }
    }
    throw this.unexpected();
  }
  flowParseDeclareModuleExports(node) {
    this.next();
    this.expectContextual(110);
    node.typeAnnotation = this.flowParseTypeAnnotation();
    this.semicolon();
    return this.finishNode(node, "DeclareModuleExports");
  }
  flowParseDeclareTypeAlias(node) {
    this.next();
    const finished = this.flowParseTypeAlias(node);
    this.castNodeTo(finished, "DeclareTypeAlias");
    return finished;
  }
  flowParseDeclareOpaqueType(node) {
    this.next();
    return this.flowParseOpaqueType(node, true);
  }
  flowParseDeclareInterface(node) {
    this.next();
    this.flowParseInterfaceish(node, false);
    return this.finishNode(node, "DeclareInterface");
  }
  flowParseInterfaceish(node, isClass) {
    node.id = this.flowParseRestrictedIdentifier(!isClass, true);
    this.scope.declareName(node.id.name, isClass ? 17 : 8201, node.id.start);
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterDeclaration();
    } else {
      node.typeParameters = null;
    }
    node.extends = [];
    if (this.eat(77)) {
      do {
        node.extends.push(this.flowParseInterfaceExtends());
      } while (!isClass && this.eat(8));
    }
    if (isClass) {
      const implemented = [];
      const mixins = [];
      if (this.eatContextual(116)) {
        do {
          mixins.push(this.flowParseInterfaceExtends());
        } while (this.eat(8));
      }
      if (this.eatContextual(112)) {
        do {
          implemented.push(this.flowParseClassImplements());
        } while (this.eat(8));
      }
      node.implements = implemented;
      node.mixins = mixins;
    }
    node.body = this.flowParseObjectType({
      allowStatic: isClass,
      allowExact: false,
      allowSpread: false,
      allowProto: isClass,
      allowInexact: false
    });
  }
  flowParseInterfaceExtends() {
    const node = this.startNode();
    node.id = this.flowParseQualifiedTypeIdentifier();
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterInstantiation();
    } else {
      node.typeParameters = null;
    }
    return this.finishNode(node, "InterfaceExtends");
  }
  flowParseInterface(node) {
    this.flowParseInterfaceish(node, false);
    return this.finishNode(node, "InterfaceDeclaration");
  }
  checkNotUnderscore(word) {
    if (word === "_") {
      this.raise(FlowErrors.UnexpectedReservedUnderscore, this.state.startLoc);
    }
  }
  checkReservedType(word, startLoc, declaration) {
    if (!reservedTypes.has(word)) return;
    this.raise(declaration ? FlowErrors.AssignReservedType : FlowErrors.UnexpectedReservedType, startLoc, {
      reservedType: word
    });
  }
  flowParseRestrictedIdentifierName(liberal, declaration) {
    this.checkReservedType(this.state.value, this.state.startLoc, declaration);
    return this.parseIdentifierName(liberal);
  }
  flowParseRestrictedIdentifier(liberal, declaration) {
    const node = this.startNode();
    const name = this.flowParseRestrictedIdentifierName(liberal, declaration);
    return this.createIdentifier(node, name);
  }
  flowParseTypeAlias(node) {
    node.id = this.flowParseRestrictedIdentifier(false, true);
    this.scope.declareName(node.id.name, 8201, node.id.start);
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterDeclaration();
    } else {
      node.typeParameters = null;
    }
    node.right = this.flowParseTypeInitialiser(25);
    this.semicolon();
    return this.finishNode(node, "TypeAlias");
  }
  flowParseOpaqueType(node, declare) {
    this.expectContextual(129);
    node.id = this.flowParseRestrictedIdentifier(true, true);
    this.scope.declareName(node.id.name, 8201, node.id.start);
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterDeclaration();
    } else {
      node.typeParameters = null;
    }
    node.supertype = null;
    if (this.match(10)) {
      node.supertype = this.flowParseTypeInitialiser(10);
    }
    node.impltype = null;
    if (!declare) {
      node.impltype = this.flowParseTypeInitialiser(25);
    }
    this.semicolon();
    return this.finishNode(node, declare ? "DeclareOpaqueType" : "OpaqueType");
  }
  flowParseTypeParameterBound() {
    if (this.match(10) || this.isContextual(77)) {
      const node = this.startNode();
      this.next();
      node.typeAnnotation = this.flowParseType();
      return this.finishNode(node, "TypeAnnotation");
    }
  }
  flowParseTypeParameter(requireDefault = false) {
    const nodeStartLoc = this.state.startLoc;
    const node = this.startNode();
    const variance = this.flowParseVariance();
    node.name = this.flowParseRestrictedIdentifierName();
    node.variance = variance;
    node.bound = this.flowParseTypeParameterBound();
    if (this.match(25)) {
      this.eat(25);
      node.default = this.flowParseType();
    } else {
      if (requireDefault) {
        this.raise(FlowErrors.MissingTypeParamDefault, nodeStartLoc);
      }
    }
    return this.finishNode(node, "TypeParameter");
  }
  flowParseTypeParameterDeclaration() {
    const oldInType = this.state.inType;
    const node = this.startNode();
    node.params = [];
    this.state.inType = true;
    if (this.match(43) || this.match(141)) {
      this.next();
    } else {
      this.unexpected();
    }
    let defaultRequired = false;
    do {
      const typeParameter = this.flowParseTypeParameter(defaultRequired);
      node.params.push(typeParameter);
      if (typeParameter.default) {
        defaultRequired = true;
      }
      if (!this.match(44)) {
        this.expect(8);
      }
    } while (!this.match(44));
    this.expect(44);
    this.state.inType = oldInType;
    return this.finishNode(node, "TypeParameterDeclaration");
  }
  flowInTopLevelContext(cb) {
    if (this.curContext() !== types.brace) {
      const oldContext = this.state.context;
      this.state.context = [oldContext[0]];
      try {
        return cb();
      } finally {
        this.state.context = oldContext;
      }
    } else {
      return cb();
    }
  }
  flowParseTypeParameterInstantiationInExpression() {
    if (this.reScan_lt() !== 43) return;
    return this.flowParseTypeParameterInstantiation();
  }
  flowParseTypeParameterInstantiation() {
    const node = this.startNode();
    const oldInType = this.state.inType;
    this.state.inType = true;
    node.params = [];
    this.flowInTopLevelContext(() => {
      this.expect(43);
      const oldNoAnonFunctionType = this.state.noAnonFunctionType;
      this.state.noAnonFunctionType = false;
      while (!this.match(44)) {
        node.params.push(this.flowParseType());
        if (!this.match(44)) {
          this.expect(8);
        }
      }
      this.state.noAnonFunctionType = oldNoAnonFunctionType;
    });
    this.state.inType = oldInType;
    if (!this.state.inType && this.curContext() === types.brace) {
      this.reScan_lt_gt();
    }
    this.expect(44);
    return this.finishNode(node, "TypeParameterInstantiation");
  }
  flowParseTypeParameterInstantiationCallOrNew() {
    if (this.reScan_lt() !== 43) return null;
    const node = this.startNode();
    const oldInType = this.state.inType;
    node.params = [];
    this.state.inType = true;
    this.expect(43);
    while (!this.match(44)) {
      node.params.push(this.flowParseTypeOrImplicitInstantiation());
      if (!this.match(44)) {
        this.expect(8);
      }
    }
    this.expect(44);
    this.state.inType = oldInType;
    return this.finishNode(node, "TypeParameterInstantiation");
  }
  flowParseInterfaceType() {
    const node = this.startNode();
    this.expectContextual(128);
    node.extends = [];
    if (this.eat(77)) {
      do {
        node.extends.push(this.flowParseInterfaceExtends());
      } while (this.eat(8));
    }
    node.body = this.flowParseObjectType({
      allowStatic: false,
      allowExact: false,
      allowSpread: false,
      allowProto: false,
      allowInexact: false
    });
    return this.finishNode(node, "InterfaceTypeAnnotation");
  }
  flowParseObjectPropertyKey() {
    return this.match(134) || this.match(133) ? super.parseExprAtom() : this.parseIdentifier(true);
  }
  flowParseObjectTypeIndexer(node, isStatic, variance) {
    node.static = isStatic;
    if (this.lookahead().type === 10) {
      node.id = this.parseIdentifier(true);
      node.key = this.flowParseTypeInitialiser();
    } else {
      node.id = null;
      node.key = this.flowParseType();
    }
    this.expect(1);
    node.value = this.flowParseTypeInitialiser();
    node.variance = variance;
    return this.finishNode(node, "ObjectTypeIndexer");
  }
  flowParseObjectTypeInternalSlot(node, isStatic) {
    node.static = isStatic;
    node.id = this.parseIdentifier(true);
    this.expect(1);
    this.expect(1);
    if (this.match(43) || this.match(6)) {
      node.method = true;
      node.optional = false;
      node.value = this.flowParseObjectTypeMethodish(this.startNodeAtNode(node));
    } else {
      node.method = false;
      if (this.eat(13)) {
        node.optional = true;
      }
      node.value = this.flowParseTypeInitialiser();
    }
    return this.finishNode(node, "ObjectTypeInternalSlot");
  }
  flowParseObjectTypeMethodish(node) {
    node.params = [];
    node.rest = null;
    node.typeParameters = null;
    node.this = null;
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterDeclaration();
    }
    this.expect(6);
    if (this.match(74)) {
      node.this = this.flowParseFunctionTypeParam(true);
      node.this.name = null;
      if (!this.match(7)) {
        this.expect(8);
      }
    }
    while (!this.match(7) && !this.match(17)) {
      node.params.push(this.flowParseFunctionTypeParam(false));
      if (!this.match(7)) {
        this.expect(8);
      }
    }
    if (this.eat(17)) {
      node.rest = this.flowParseFunctionTypeParam(false);
    }
    this.expect(7);
    node.returnType = this.flowParseTypeInitialiser();
    return this.finishNode(node, "FunctionTypeAnnotation");
  }
  flowParseObjectTypeCallProperty(node, isStatic) {
    const valueNode = this.startNode();
    node.static = isStatic;
    node.value = this.flowParseObjectTypeMethodish(valueNode);
    return this.finishNode(node, "ObjectTypeCallProperty");
  }
  flowParseObjectType({
    allowStatic,
    allowExact,
    allowSpread,
    allowProto,
    allowInexact
  }) {
    const oldInType = this.state.inType;
    this.state.inType = true;
    const nodeStart = this.startNode();
    nodeStart.callProperties = [];
    nodeStart.properties = [];
    nodeStart.indexers = [];
    nodeStart.internalSlots = [];
    let endDelim;
    let exact;
    let inexact = false;
    if (allowExact && this.match(3)) {
      this.expect(3);
      endDelim = 5;
      exact = true;
    } else {
      this.expect(2);
      endDelim = 4;
      exact = false;
    }
    nodeStart.exact = exact;
    while (!this.match(endDelim)) {
      let isStatic = false;
      let protoStartLoc = null;
      let inexactStartLoc = null;
      const node = this.startNode();
      if (allowProto && this.isContextual(117)) {
        const lookahead = this.lookahead();
        if (lookahead.type !== 10 && lookahead.type !== 13) {
          this.next();
          protoStartLoc = this.state.startLoc;
          allowStatic = false;
        }
      }
      if (allowStatic && this.isContextual(103)) {
        const lookahead = this.lookahead();
        if (lookahead.type !== 10 && lookahead.type !== 13) {
          this.next();
          isStatic = true;
        }
      }
      const variance = this.flowParseVariance();
      if (this.eat(0)) {
        if (protoStartLoc != null) {
          this.unexpected(protoStartLoc);
        }
        if (this.eat(0)) {
          if (variance) {
            this.unexpected(variance.start);
          }
          nodeStart.internalSlots.push(this.flowParseObjectTypeInternalSlot(node, isStatic));
        } else {
          nodeStart.indexers.push(this.flowParseObjectTypeIndexer(node, isStatic, variance));
        }
      } else if (this.match(6) || this.match(43)) {
        if (protoStartLoc != null) {
          this.unexpected(protoStartLoc);
        }
        if (variance) {
          this.unexpected(variance.start);
        }
        nodeStart.callProperties.push(this.flowParseObjectTypeCallProperty(node, isStatic));
      } else {
        let kind = "init";
        if (this.isContextual(96) || this.isContextual(101)) {
          const lookahead = this.lookahead();
          if (tokenIsLiteralPropertyName(lookahead.type)) {
            kind = this.state.value;
            this.next();
          }
        }
        const propOrInexact = this.flowParseObjectTypeProperty(node, isStatic, protoStartLoc, variance, kind, allowSpread, allowInexact ?? !exact);
        if (propOrInexact === null) {
          inexact = true;
          inexactStartLoc = this.state.lastTokStartLoc;
        } else {
          nodeStart.properties.push(propOrInexact);
        }
      }
      this.flowObjectTypeSemicolon();
      if (inexactStartLoc && !this.match(4) && !this.match(5)) {
        this.raise(FlowErrors.UnexpectedExplicitInexactInObject, inexactStartLoc);
      }
    }
    this.expect(endDelim);
    if (allowSpread) {
      nodeStart.inexact = inexact;
    }
    const out = this.finishNode(nodeStart, "ObjectTypeAnnotation");
    this.state.inType = oldInType;
    return out;
  }
  flowParseObjectTypeProperty(node, isStatic, protoStartLoc, variance, kind, allowSpread, allowInexact) {
    if (this.eat(17)) {
      const isInexactToken = this.match(8) || this.match(9) || this.match(4) || this.match(5);
      if (isInexactToken) {
        if (!allowSpread) {
          this.raise(FlowErrors.InexactInsideNonObject, this.state.lastTokStartLoc);
        } else if (!allowInexact) {
          this.raise(FlowErrors.InexactInsideExact, this.state.lastTokStartLoc);
        }
        if (variance) {
          this.raise(FlowErrors.InexactVariance, variance);
        }
        return null;
      }
      if (!allowSpread) {
        this.raise(FlowErrors.UnexpectedSpreadType, this.state.lastTokStartLoc);
      }
      if (protoStartLoc != null) {
        this.unexpected(protoStartLoc);
      }
      if (variance) {
        this.raise(FlowErrors.SpreadVariance, variance);
      }
      node.argument = this.flowParseType();
      return this.finishNode(node, "ObjectTypeSpreadProperty");
    } else {
      node.key = this.flowParseObjectPropertyKey();
      node.static = isStatic;
      node.proto = protoStartLoc != null;
      node.kind = kind;
      let optional = false;
      if (this.match(43) || this.match(6)) {
        node.method = true;
        if (protoStartLoc != null) {
          this.unexpected(protoStartLoc);
        }
        if (variance) {
          this.unexpected(variance.start);
        }
        node.value = this.flowParseObjectTypeMethodish(this.startNodeAtNode(node));
        if (kind === "get" || kind === "set") {
          this.flowCheckGetterSetterParams(node);
        } else if (!isStatic && !allowSpread && node.key.name === "constructor" && node.value.this) {
          this.raise(FlowErrors.ThisParamBannedInConstructor, node.value.this);
        }
      } else {
        if (kind !== "init") this.unexpected();
        node.method = false;
        if (this.eat(13)) {
          optional = true;
        }
        node.value = this.flowParseTypeInitialiser();
        node.variance = variance;
      }
      node.optional = optional;
      return this.finishNode(node, "ObjectTypeProperty");
    }
  }
  flowCheckGetterSetterParams(property) {
    const paramCount = property.kind === "get" ? 0 : 1;
    const value = property.value;
    const length = value.params.length + (value.rest ? 1 : 0);
    if (value.this) {
      this.raise(property.kind === "get" ? FlowErrors.GetterMayNotHaveThisParam : FlowErrors.SetterMayNotHaveThisParam, value.this);
    }
    if (length !== paramCount) {
      this.raise(property.kind === "get" ? Errors.BadGetterArity : Errors.BadSetterArity, property);
    }
    if (property.kind === "set" && value.rest) {
      this.raise(Errors.BadSetterRestParameter, property);
    }
  }
  flowObjectTypeSemicolon() {
    if (!this.eat(9) && !this.eat(8) && !this.match(4) && !this.match(5)) {
      this.unexpected();
    }
  }
  flowParseQualifiedTypeIdentifier(startLoc, id) {
    startLoc ??= this.state.startLoc;
    let node = id || this.flowParseRestrictedIdentifier(true);
    while (this.eat(12)) {
      const node2 = this.startNodeAt(startLoc);
      node2.qualification = node;
      node2.id = this.flowParseRestrictedIdentifier(true);
      node = this.finishNode(node2, "QualifiedTypeIdentifier");
    }
    return node;
  }
  flowParseGenericType(startLoc, id) {
    const node = this.startNodeAt(startLoc);
    node.typeParameters = null;
    node.id = this.flowParseQualifiedTypeIdentifier(startLoc, id);
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterInstantiation();
    }
    return this.finishNode(node, "GenericTypeAnnotation");
  }
  flowParseTypeofType() {
    const node = this.startNode();
    this.expect(83);
    node.argument = this.flowParsePrimaryType();
    return this.finishNode(node, "TypeofTypeAnnotation");
  }
  flowParseTupleType() {
    const node = this.startNode();
    node.types = [];
    this.expect(0);
    while (this.state.pos < this.length && !this.match(1)) {
      node.types.push(this.flowParseType());
      if (this.match(1)) break;
      this.expect(8);
    }
    this.expect(1);
    return this.finishNode(node, "TupleTypeAnnotation");
  }
  flowParseFunctionTypeParam(first) {
    let name = null;
    let optional = false;
    let typeAnnotation;
    const node = this.startNode();
    const lh = this.lookahead();
    const isThis = this.state.type === 74;
    if (lh.type === 10 || lh.type === 13) {
      if (isThis && !first) {
        this.raise(FlowErrors.ThisParamMustBeFirst, node);
      }
      name = this.parseIdentifier(isThis);
      if (this.eat(13)) {
        optional = true;
        if (isThis) {
          this.raise(FlowErrors.ThisParamMayNotBeOptional, node);
        }
      }
      typeAnnotation = this.flowParseTypeInitialiser();
    } else {
      typeAnnotation = this.flowParseType();
    }
    node.name = name;
    node.optional = optional;
    node.typeAnnotation = typeAnnotation;
    return this.finishNode(node, "FunctionTypeParam");
  }
  reinterpretTypeAsFunctionTypeParam(type) {
    const node = this.startNodeAtNode(type);
    node.name = null;
    node.optional = false;
    node.typeAnnotation = type;
    return this.finishNode(node, "FunctionTypeParam");
  }
  flowParseFunctionTypeParams(params = []) {
    let rest = null;
    let _this = null;
    if (this.match(74)) {
      _this = this.flowParseFunctionTypeParam(true);
      _this.name = null;
      if (!this.match(7)) {
        this.expect(8);
      }
    }
    while (!this.match(7) && !this.match(17)) {
      params.push(this.flowParseFunctionTypeParam(false));
      if (!this.match(7)) {
        this.expect(8);
      }
    }
    if (this.eat(17)) {
      rest = this.flowParseFunctionTypeParam(false);
    }
    return {
      params,
      rest,
      _this
    };
  }
  flowIdentToTypeAnnotation(startLoc, node, id) {
    switch (id.name) {
      case "any":
        return this.finishNode(node, "AnyTypeAnnotation");
      case "bool":
      case "boolean":
        return this.finishNode(node, "BooleanTypeAnnotation");
      case "mixed":
        return this.finishNode(node, "MixedTypeAnnotation");
      case "empty":
        return this.finishNode(node, "EmptyTypeAnnotation");
      case "number":
        return this.finishNode(node, "NumberTypeAnnotation");
      case "string":
        return this.finishNode(node, "StringTypeAnnotation");
      case "symbol":
        return this.finishNode(node, "SymbolTypeAnnotation");
      default:
        this.checkNotUnderscore(id.name);
        return this.flowParseGenericType(startLoc, id);
    }
  }
  flowParsePrimaryType() {
    const startLoc = this.state.startLoc;
    const node = this.startNode();
    let tmp;
    let type;
    let isGroupedType = false;
    const oldNoAnonFunctionType = this.state.noAnonFunctionType;
    switch (this.state.type) {
      case 2:
        return this.flowParseObjectType({
          allowStatic: false,
          allowExact: false,
          allowSpread: true,
          allowProto: false,
          allowInexact: true
        });
      case 3:
        return this.flowParseObjectType({
          allowStatic: false,
          allowExact: true,
          allowSpread: true,
          allowProto: false,
          allowInexact: false
        });
      case 0:
        this.state.noAnonFunctionType = false;
        type = this.flowParseTupleType();
        this.state.noAnonFunctionType = oldNoAnonFunctionType;
        return type;
      case 43: {
        const node2 = this.startNode();
        node2.typeParameters = this.flowParseTypeParameterDeclaration();
        this.expect(6);
        tmp = this.flowParseFunctionTypeParams();
        node2.params = tmp.params;
        node2.rest = tmp.rest;
        node2.this = tmp._this;
        this.expect(7);
        this.expect(15);
        node2.returnType = this.flowParseType();
        return this.finishNode(node2, "FunctionTypeAnnotation");
      }
      case 6: {
        const node2 = this.startNode();
        this.next();
        if (!this.match(7) && !this.match(17)) {
          if (tokenIsIdentifier(this.state.type) || this.match(74)) {
            const token = this.lookahead().type;
            isGroupedType = token !== 13 && token !== 10;
          } else {
            isGroupedType = true;
          }
        }
        if (isGroupedType) {
          this.state.noAnonFunctionType = false;
          type = this.flowParseType();
          this.state.noAnonFunctionType = oldNoAnonFunctionType;
          if (this.state.noAnonFunctionType || !(this.match(8) || this.match(7) && this.lookahead().type === 15)) {
            this.expect(7);
            return type;
          } else {
            this.eat(8);
          }
        }
        if (type) {
          tmp = this.flowParseFunctionTypeParams([this.reinterpretTypeAsFunctionTypeParam(type)]);
        } else {
          tmp = this.flowParseFunctionTypeParams();
        }
        node2.params = tmp.params;
        node2.rest = tmp.rest;
        node2.this = tmp._this;
        this.expect(7);
        this.expect(15);
        node2.returnType = this.flowParseType();
        node2.typeParameters = null;
        return this.finishNode(node2, "FunctionTypeAnnotation");
      }
      case 133:
        return this.parseLiteral(this.state.value, "StringLiteralTypeAnnotation");
      case 81:
      case 82:
        node.value = this.match(81);
        this.next();
        return this.finishNode(node, "BooleanLiteralTypeAnnotation");
      case 49:
        if (this.state.value === "-") {
          this.next();
          if (this.match(134)) {
            return this.parseLiteralAtNode(-this.state.value, "NumberLiteralTypeAnnotation", node);
          }
          if (this.match(135)) {
            return this.parseLiteralAtNode(-this.state.value, "BigIntLiteralTypeAnnotation", node);
          }
          throw this.raise(FlowErrors.UnexpectedSubtractionOperand, this.state.startLoc);
        }
        throw this.unexpected();
      case 134:
        return this.parseLiteral(this.state.value, "NumberLiteralTypeAnnotation");
      case 135:
        return this.parseLiteral(this.state.value, "BigIntLiteralTypeAnnotation");
      case 84:
        this.next();
        return this.finishNode(node, "VoidTypeAnnotation");
      case 80:
        this.next();
        return this.finishNode(node, "NullLiteralTypeAnnotation");
      case 74:
        this.next();
        return this.finishNode(node, "ThisTypeAnnotation");
      case 51:
        this.next();
        return this.finishNode(node, "ExistsTypeAnnotation");
      case 83:
        return this.flowParseTypeofType();
      default:
        if (tokenIsKeyword(this.state.type)) {
          const label = tokenLabelName(this.state.type);
          this.next();
          return super.createIdentifier(node, label);
        } else if (tokenIsIdentifier(this.state.type)) {
          if (this.isContextual(128)) {
            return this.flowParseInterfaceType();
          }
          return this.flowIdentToTypeAnnotation(startLoc, node, this.parseIdentifier());
        }
    }
    throw this.unexpected();
  }
  flowParsePostfixType() {
    const startLoc = this.state.startLoc;
    let type = this.flowParsePrimaryType();
    let seenOptionalIndexedAccess = false;
    while ((this.match(0) || this.match(14)) && !this.canInsertSemicolon()) {
      const node = this.startNodeAt(startLoc);
      const optional = this.eat(14);
      seenOptionalIndexedAccess = seenOptionalIndexedAccess || optional;
      this.expect(0);
      if (!optional && this.match(1)) {
        node.elementType = type;
        this.next();
        type = this.finishNode(node, "ArrayTypeAnnotation");
      } else {
        node.objectType = type;
        node.indexType = this.flowParseType();
        this.expect(1);
        if (seenOptionalIndexedAccess) {
          node.optional = optional;
          type = this.finishNode(node, "OptionalIndexedAccessType");
        } else {
          type = this.finishNode(node, "IndexedAccessType");
        }
      }
    }
    return type;
  }
  flowParsePrefixType() {
    const node = this.startNode();
    if (this.eat(13)) {
      node.typeAnnotation = this.flowParsePrefixType();
      return this.finishNode(node, "NullableTypeAnnotation");
    } else {
      return this.flowParsePostfixType();
    }
  }
  flowParseAnonFunctionWithoutParens() {
    const param = this.flowParsePrefixType();
    if (!this.state.noAnonFunctionType && this.eat(15)) {
      const node = this.startNodeAtNode(param);
      node.params = [this.reinterpretTypeAsFunctionTypeParam(param)];
      node.rest = null;
      node.this = null;
      node.returnType = this.flowParseType();
      node.typeParameters = null;
      return this.finishNode(node, "FunctionTypeAnnotation");
    }
    return param;
  }
  flowParseIntersectionType() {
    const node = this.startNode();
    this.eat(41);
    const type = this.flowParseAnonFunctionWithoutParens();
    node.types = [type];
    while (this.eat(41)) {
      node.types.push(this.flowParseAnonFunctionWithoutParens());
    }
    return node.types.length === 1 ? type : this.finishNode(node, "IntersectionTypeAnnotation");
  }
  flowParseUnionType() {
    const node = this.startNode();
    this.eat(39);
    const type = this.flowParseIntersectionType();
    node.types = [type];
    while (this.eat(39)) {
      node.types.push(this.flowParseIntersectionType());
    }
    return node.types.length === 1 ? type : this.finishNode(node, "UnionTypeAnnotation");
  }
  flowParseType() {
    const oldInType = this.state.inType;
    this.state.inType = true;
    const type = this.flowParseUnionType();
    this.state.inType = oldInType;
    return type;
  }
  flowParseTypeOrImplicitInstantiation() {
    if (this.state.type === 131 && this.state.value === "_") {
      const startLoc = this.state.startLoc;
      const node = this.parseIdentifier();
      return this.flowParseGenericType(startLoc, node);
    } else {
      return this.flowParseType();
    }
  }
  flowParseTypeAnnotation() {
    const node = this.startNode();
    node.typeAnnotation = this.flowParseTypeInitialiser();
    return this.finishNode(node, "TypeAnnotation");
  }
  flowParseTypeAnnotatableIdentifier() {
    const node = this.startNode();
    const name = this.parseIdentifierName();
    if (this.match(10)) {
      node.typeAnnotation = this.flowParseTypeAnnotation();
    }
    return this.createIdentifier(node, name);
  }
  typeCastToParameter(node) {
    node.expression.typeAnnotation = node.typeAnnotation;
    this.resetEndLocationFromNode(node.expression, node.typeAnnotation);
    return node.expression;
  }
  flowParseVariance() {
    let variance = null;
    if (this.match(49)) {
      variance = this.startNode();
      if (this.state.value === "+") {
        variance.kind = "plus";
      } else {
        variance.kind = "minus";
      }
      this.next();
      return this.finishNode(variance, "Variance");
    }
    return variance;
  }
  parseFunctionBody(node, allowExpressionBody, isMethod = false) {
    if (allowExpressionBody) {
      this.forwardNoArrowParamsConversionAt(node, () => super.parseFunctionBody(node, true, isMethod));
      return;
    }
    super.parseFunctionBody(node, false, isMethod);
  }
  parseFunctionBodyAndFinish(node, type, isMethod = false) {
    if (this.match(10)) {
      const typeNode = this.startNode();
      if (type === "FunctionDeclaration" || type === "FunctionExpression" || type === "ArrowFunctionExpression") {
        [typeNode.typeAnnotation, node.predicate] = this.flowParseTypeAndPredicateInitialiser(true);
      } else {
        typeNode.typeAnnotation = this.flowParseTypeInitialiser();
      }
      node.returnType = typeNode.typeAnnotation ? this.finishNode(typeNode, "TypeAnnotation") : null;
    }
    return super.parseFunctionBodyAndFinish(node, type, isMethod);
  }
  parseStatementLike(flags) {
    if (this.state.strict && this.isContextual(128)) {
      const lookahead = this.lookahead();
      if (tokenIsKeywordOrIdentifier(lookahead.type)) {
        const node = this.startNode();
        this.next();
        return this.flowParseInterface(node);
      }
    } else if (this.isContextual(125)) {
      const node = this.startNode();
      this.next();
      return this.flowParseEnumDeclaration(node);
    }
    const stmt = super.parseStatementLike(flags);
    if (this.flowPragma === void 0 && !this.isValidDirective(stmt)) {
      this.flowPragma = null;
    }
    return stmt;
  }
  parseExpressionStatement(node, expr, flags) {
    if (expr.type === "Identifier") {
      if (expr.name === "declare") {
        if (this.match(76) || tokenIsIdentifier(this.state.type) || this.match(64) || this.match(70) || this.match(78)) {
          return this.flowParseDeclare(node);
        }
      } else if (tokenIsIdentifier(this.state.type)) {
        if (expr.name === "interface") {
          return this.flowParseInterface(node);
        } else if (expr.name === "type") {
          return this.flowParseTypeAlias(node);
        } else if (expr.name === "opaque") {
          return this.flowParseOpaqueType(node, false);
        }
      }
    }
    return super.parseExpressionStatement(node, expr, flags);
  }
  shouldParseExportDeclaration() {
    const {
      type
    } = this.state;
    if (type === 125 || tokenIsFlowInterfaceOrTypeOrOpaque(type)) {
      return !this.state.containsEsc;
    }
    return super.shouldParseExportDeclaration();
  }
  isExportDefaultSpecifier() {
    const {
      type
    } = this.state;
    if (type === 125 || tokenIsFlowInterfaceOrTypeOrOpaque(type)) {
      return this.state.containsEsc;
    }
    return super.isExportDefaultSpecifier();
  }
  parseExportDefaultExpression() {
    if (this.isContextual(125)) {
      const node = this.startNode();
      this.next();
      return this.flowParseEnumDeclaration(node);
    }
    return super.parseExportDefaultExpression();
  }
  parseConditional(expr, startLoc, refExpressionErrors) {
    if (!this.match(13)) return expr;
    if (refExpressionErrors != null) {
      const nextCh = this.lookaheadCharCode();
      if (nextCh === 44 || nextCh === 61 || nextCh === 58 || nextCh === 41) {
        this.setOptionalParametersError(refExpressionErrors);
        return expr;
      }
    }
    this.expect(13);
    const state = this.state.clone();
    const node = this.startNodeAt(startLoc);
    let {
      consequent,
      failed
    } = this.tryParseConditionalConsequent();
    const result = this.getArrowLikeExpressions(consequent);
    let valid = result[0];
    const invalid = result[1];
    if (failed || invalid.length > 0) {
      if (invalid.length > 0) {
        this.state = state;
        for (let i = 0; i < invalid.length; i++) {
          this.noArrowAt.add(this.offsetToSourcePos(invalid[i].start));
        }
        ({
          consequent,
          failed
        } = this.tryParseConditionalConsequent());
        [valid] = this.getArrowLikeExpressions(consequent);
      }
      if (failed && valid.length > 1) {
        this.raise(FlowErrors.AmbiguousConditionalArrow, state.startLoc);
      }
      if (failed && valid.length === 1) {
        this.state = state;
        this.noArrowAt.add(this.offsetToSourcePos(valid[0].start));
        ({
          consequent
        } = this.tryParseConditionalConsequent());
      }
    }
    this.getArrowLikeExpressions(consequent, true);
    this.expect(10);
    node.test = expr;
    node.consequent = consequent;
    node.alternate = this.forwardNoArrowParamsConversionAt(node, () => this.parseMaybeAssign());
    return this.finishNode(node, "ConditionalExpression");
  }
  tryParseConditionalConsequent() {
    this.state.noArrowParamsConversionAt.push(this.state.start);
    const consequent = this.parseMaybeAssignAllowIn();
    const failed = !this.match(10);
    this.state.noArrowParamsConversionAt.pop();
    return {
      consequent,
      failed
    };
  }
  getArrowLikeExpressions(node, disallowInvalid) {
    const stack = [node];
    const arrows = [];
    while (stack.length !== 0) {
      const node2 = stack.pop();
      if (node2.type === "ArrowFunctionExpression") {
        if (node2.typeParameters || !node2.returnType) {
          this.finishArrowValidation(node2);
        } else {
          arrows.push(node2);
        }
        if (node2.body.type !== "BlockStatement") {
          stack.push(node2.body);
        }
      } else if (node2.type === "ConditionalExpression") {
        stack.push(node2.consequent);
        stack.push(node2.alternate);
      }
    }
    if (disallowInvalid) {
      arrows.forEach((node2) => this.finishArrowValidation(node2));
      return [arrows, []];
    }
    return partition(arrows, (node2) => node2.params.every((param) => this.isAssignable(param, true)));
  }
  finishArrowValidation(node) {
    this.toAssignableList(node.params, node.extra?.trailingCommaLoc, false);
    this.scope.enter(514 | 4);
    super.checkParams(node, false, true);
    this.scope.exit();
  }
  forwardNoArrowParamsConversionAt(node, parse2) {
    let result;
    if (this.state.noArrowParamsConversionAt.includes(this.offsetToSourcePos(node.start))) {
      this.state.noArrowParamsConversionAt.push(this.state.start);
      result = parse2();
      this.state.noArrowParamsConversionAt.pop();
    } else {
      result = parse2();
    }
    return result;
  }
  parseParenItem(node, startLoc) {
    const newNode = super.parseParenItem(node, startLoc);
    if (this.eat(13)) {
      newNode.optional = true;
      this.resetEndLocation(node);
    }
    if (this.match(10)) {
      const typeCastNode = this.startNodeAt(startLoc);
      typeCastNode.expression = newNode;
      typeCastNode.typeAnnotation = this.flowParseTypeAnnotation();
      return this.finishNode(typeCastNode, "TypeCastExpression");
    }
    return newNode;
  }
  assertModuleNodeAllowed(node) {
    if (node.type === "ImportDeclaration" && (node.importKind === "type" || node.importKind === "typeof") || node.type === "ExportNamedDeclaration" && node.exportKind === "type" || node.type === "ExportAllDeclaration" && node.exportKind === "type") {
      return;
    }
    super.assertModuleNodeAllowed(node);
  }
  parseExportDeclaration(node) {
    if (this.isContextual(129)) {
      node.exportKind = "type";
      const declarationNode = this.startNode();
      this.next();
      if (this.match(2)) {
        node.specifiers = this.parseExportSpecifiers(true);
        super.parseExportFrom(node);
        return null;
      } else {
        return this.flowParseTypeAlias(declarationNode);
      }
    } else if (this.isContextual(130)) {
      node.exportKind = "type";
      const declarationNode = this.startNode();
      this.next();
      return this.flowParseOpaqueType(declarationNode, false);
    } else if (this.isContextual(128)) {
      node.exportKind = "type";
      const declarationNode = this.startNode();
      this.next();
      return this.flowParseInterface(declarationNode);
    } else if (this.isContextual(125)) {
      node.exportKind = "value";
      const declarationNode = this.startNode();
      this.next();
      return this.flowParseEnumDeclaration(declarationNode);
    } else {
      return super.parseExportDeclaration(node);
    }
  }
  eatExportStar(node) {
    if (super.eatExportStar(node)) return true;
    if (this.isContextual(129) && this.lookahead().type === 51) {
      node.exportKind = "type";
      this.next();
      this.next();
      return true;
    }
    return false;
  }
  maybeParseExportNamespaceSpecifier(node) {
    const {
      startLoc
    } = this.state;
    const hasNamespace = super.maybeParseExportNamespaceSpecifier(node);
    if (hasNamespace && node.exportKind === "type") {
      this.unexpected(startLoc);
    }
    return hasNamespace;
  }
  maybeParseExportNamedSpecifiers(node) {
    if (!super.maybeParseExportNamedSpecifiers(node)) return false;
    const specifier = node.specifiers[node.specifiers.length - 1];
    if (node.exportKind === "type" && specifier?.type === "ExportNamespaceSpecifier") {
      this.unexpected(specifier.start);
    }
    return true;
  }
  parseClassId(node, isStatement, optionalId) {
    if ((!isStatement || optionalId) && this.isContextual(112)) {
      node.id = null;
      return;
    }
    super.parseClassId(node, isStatement, optionalId);
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterDeclaration();
    }
  }
  parseClassMember(classBody, member, state) {
    const {
      startLoc
    } = this.state;
    if (this.isContextual(124)) {
      if (super.parseClassMemberFromModifier(classBody, member)) {
        return;
      }
      member.declare = true;
    }
    super.parseClassMember(classBody, member, state);
    if (member.declare) {
      if (member.type !== "ClassProperty" && member.type !== "ClassPrivateProperty" && member.type !== "PropertyDefinition") {
        this.raise(FlowErrors.DeclareClassElement, startLoc);
      } else if (member.value) {
        this.raise(FlowErrors.DeclareClassFieldInitializer, member.value);
      }
    }
  }
  isIterator(word) {
    return word === "iterator" || word === "asyncIterator";
  }
  readIterator() {
    const word = super.readWord1();
    const fullWord = "@@" + word;
    if (!this.isIterator(word) || !this.state.inType) {
      this.raise(Errors.InvalidIdentifier, this.state.curPosition(), {
        identifierName: fullWord
      });
    }
    this.finishToken(131, fullWord);
  }
  getTokenFromCode(code2) {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (code2 === 123 && next === 124) {
      this.finishOp(3, 2);
    } else if (this.state.inType && (code2 === 62 || code2 === 60)) {
      this.finishOp(code2 === 62 ? 44 : 43, 1);
    } else if (this.state.inType && code2 === 63) {
      if (next === 46) {
        this.finishOp(14, 2);
      } else {
        this.finishOp(13, 1);
      }
    } else if (isIteratorStart(code2, next, this.input.charCodeAt(this.state.pos + 2))) {
      this.state.pos += 2;
      this.readIterator();
    } else {
      super.getTokenFromCode(code2);
    }
  }
  isAssignable(node, isBinding) {
    if (node.type === "TypeCastExpression") {
      return this.isAssignable(node.expression, isBinding);
    } else {
      return super.isAssignable(node, isBinding);
    }
  }
  toAssignable(node, isLHS = false) {
    if (!isLHS && node.type === "AssignmentExpression" && node.left.type === "TypeCastExpression") {
      node.left = this.typeCastToParameter(node.left);
    }
    super.toAssignable(node, isLHS);
  }
  toAssignableListItem(exprList, index, isLHS) {
    const node = exprList[index];
    if (node.type === "TypeCastExpression") {
      exprList[index] = this.typeCastToParameter(node);
    }
    super.toAssignableListItem(exprList, index, isLHS);
  }
  toReferencedList(exprList, isParenthesizedExpr) {
    for (let i = 0; i < exprList.length; i++) {
      const expr = exprList[i];
      if (expr?.type === "TypeCastExpression" && !expr.extra?.parenthesized && (exprList.length > 1 || !isParenthesizedExpr)) {
        this.raise(FlowErrors.TypeCastInPattern, expr.typeAnnotation);
      }
    }
    return exprList;
  }
  parseArrayLike(close, refExpressionErrors) {
    const node = super.parseArrayLike(close, refExpressionErrors);
    if (node.type === "ArrayExpression") {
      this.toReferencedList(node.elements);
    }
    return node;
  }
  isValidLVal(type, disallowCallExpression, isParenthesized, binding) {
    return type === "TypeCastExpression" || super.isValidLVal(type, disallowCallExpression, isParenthesized, binding);
  }
  parseClassProperty(node) {
    if (this.match(10)) {
      node.typeAnnotation = this.flowParseTypeAnnotation();
    }
    return super.parseClassProperty(node);
  }
  parseClassPrivateProperty(node) {
    if (this.match(10)) {
      node.typeAnnotation = this.flowParseTypeAnnotation();
    }
    return super.parseClassPrivateProperty(node);
  }
  isClassMethod() {
    return this.match(43) || super.isClassMethod();
  }
  isClassProperty() {
    return this.match(10) || super.isClassProperty();
  }
  isNonstaticConstructor(method) {
    return !this.match(10) && super.isNonstaticConstructor(method);
  }
  pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper) {
    if (method.variance) {
      this.unexpected(method.variance.start);
    }
    delete method.variance;
    if (this.match(43)) {
      method.typeParameters = this.flowParseTypeParameterDeclaration();
    }
    super.pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper);
    if (method.params && isConstructor) {
      const params = method.params;
      if (params.length > 0 && this.isThisParam(params[0])) {
        this.raise(FlowErrors.ThisParamBannedInConstructor, method);
      }
    } else if (method.type === "MethodDefinition" && isConstructor && method.value.params) {
      const params = method.value.params;
      if (params.length > 0 && this.isThisParam(params[0])) {
        this.raise(FlowErrors.ThisParamBannedInConstructor, method);
      }
    }
  }
  pushClassPrivateMethod(classBody, method, isGenerator, isAsync) {
    if (method.variance) {
      this.unexpected(method.variance.start);
    }
    delete method.variance;
    if (this.match(43)) {
      method.typeParameters = this.flowParseTypeParameterDeclaration();
    }
    super.pushClassPrivateMethod(classBody, method, isGenerator, isAsync);
  }
  flowParseClassImplements() {
    const node = this.startNode();
    node.id = this.flowParseRestrictedIdentifier(true);
    if (this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterInstantiation();
    } else {
      node.typeParameters = null;
    }
    return this.finishNode(node, "ClassImplements");
  }
  parseClassSuper(node) {
    super.parseClassSuper(node);
    if (node.superClass && (this.match(43) || this.match(47))) {
      node.superTypeArguments = this.flowParseTypeParameterInstantiationInExpression();
    }
    if (this.eatContextual(112)) {
      const implemented = node.implements = [];
      do {
        implemented.push(this.flowParseClassImplements());
      } while (this.eat(8));
    }
  }
  checkGetterSetterParams(method) {
    super.checkGetterSetterParams(method);
    const params = this.getObjectOrClassMethodParams(method);
    if (params.length > 0) {
      const param = params[0];
      if (this.isThisParam(param) && method.kind === "get") {
        this.raise(FlowErrors.GetterMayNotHaveThisParam, param);
      } else if (this.isThisParam(param)) {
        this.raise(FlowErrors.SetterMayNotHaveThisParam, param);
      }
    }
  }
  parsePropertyNamePrefixOperator(node) {
    node.variance = this.flowParseVariance();
  }
  parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors) {
    if (prop.variance) {
      this.unexpected(prop.variance.start);
    }
    delete prop.variance;
    let typeParameters;
    if (this.match(43) && !isAccessor) {
      typeParameters = this.flowParseTypeParameterDeclaration();
      if (!this.match(6)) this.unexpected();
    }
    const result = super.parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors);
    if (typeParameters) {
      (result.value || result).typeParameters = typeParameters;
    }
    return result;
  }
  parseFunctionParamType(param) {
    if (this.eat(13)) {
      if (param.type !== "Identifier") {
        this.raise(FlowErrors.PatternIsOptional, param);
      }
      if (this.isThisParam(param)) {
        this.raise(FlowErrors.ThisParamMayNotBeOptional, param);
      }
      param.optional = true;
    }
    if (this.match(10)) {
      param.typeAnnotation = this.flowParseTypeAnnotation();
    } else if (this.isThisParam(param)) {
      this.raise(FlowErrors.ThisParamAnnotationRequired, param);
    }
    if (this.match(25) && this.isThisParam(param)) {
      this.raise(FlowErrors.ThisParamNoDefault, param);
    }
    this.resetEndLocation(param);
    return param;
  }
  parseMaybeDefault(startLoc, left) {
    const node = super.parseMaybeDefault(startLoc, left);
    if (node.type === "AssignmentPattern" && node.typeAnnotation && node.right.start < node.typeAnnotation.start) {
      this.raise(FlowErrors.TypeBeforeInitializer, node.typeAnnotation);
    }
    return node;
  }
  parseImportSpecifierLocal(node, specifier, type) {
    specifier.local = hasTypeImportKind(node) ? this.flowParseRestrictedIdentifier(true, true) : this.parseIdentifier();
    node.specifiers.push(this.finishImportSpecifier(specifier, type));
  }
  isPotentialImportPhase(isExport) {
    if (super.isPotentialImportPhase(isExport)) return true;
    if (this.isContextual(129)) {
      if (!isExport) return true;
      const ch = this.lookaheadCharCode();
      return ch === 123 || ch === 42;
    }
    return !isExport && this.isContextual(83);
  }
  applyImportPhase(node, isExport, phase, loc) {
    super.applyImportPhase(node, isExport, phase, loc);
    if (isExport) {
      if (!phase && this.match(61)) {
        return;
      }
      node.exportKind = phase === "type" ? phase : "value";
    } else {
      if (phase === "type" && this.match(51)) this.unexpected();
      node.importKind = phase === "type" || phase === "typeof" ? phase : "value";
    }
  }
  parseNamedOrFilteredImportSpecifiers(node) {
    super.parseNamedOrFilteredImportSpecifiers(node);
    const specifier = node.specifiers[node.specifiers.length - 1];
    if (hasTypeImportKind(node) && specifier?.type === "ImportNamespaceSpecifier") {
      this.unexpected(specifier.start);
    }
  }
  parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly) {
    const firstIdent = specifier.imported;
    let specifierTypeKind = null;
    if (firstIdent.type === "Identifier") {
      if (firstIdent.name === "type") {
        specifierTypeKind = "type";
      } else if (firstIdent.name === "typeof") {
        specifierTypeKind = "typeof";
      }
    }
    if (this.isContextual(90) && !this.isLookaheadContextual("as")) {
      const as_ident = this.parseIdentifier(true);
      if (specifierTypeKind !== null && !tokenIsKeywordOrIdentifier(this.state.type)) {
        specifier.imported = as_ident;
        specifier.importKind = specifierTypeKind;
        specifier.local = this.cloneIdentifier(as_ident);
      } else {
        specifier.imported = firstIdent;
        specifier.importKind = null;
        specifier.local = this.parseIdentifier();
      }
    } else {
      if (specifierTypeKind !== null && tokenIsKeywordOrIdentifier(this.state.type)) {
        specifier.imported = this.parseIdentifier(true);
        specifier.importKind = specifierTypeKind;
      } else {
        specifier.imported = firstIdent;
        specifier.importKind = null;
      }
      if (this.eatContextual(90)) {
        specifier.local = this.parseIdentifier();
      } else {
        specifier.local = this.cloneIdentifier(specifier.imported);
      }
    }
    return this.finishNode(specifier, "ImportSpecifier");
  }
  checkImportSpecifier(specifier, isInTypeOnlyImport) {
    const specifierIsTypeImport = hasTypeImportKind(specifier);
    const isTypeImport = isInTypeOnlyImport || specifierIsTypeImport;
    if (isTypeImport) {
      if (isInTypeOnlyImport && specifierIsTypeImport) {
        this.raise(FlowErrors.ImportTypeShorthandOnlyInPureImport, specifier);
      }
      const {
        local
      } = specifier;
      this.checkReservedType(local.name, local.start, true);
    }
    super.checkImportSpecifier(specifier, isInTypeOnlyImport, 8201, !isTypeImport);
  }
  parseBindingAtom() {
    switch (this.state.type) {
      case 74:
        return this.parseIdentifier(true);
      default:
        return super.parseBindingAtom();
    }
  }
  parseFunctionParams(node, isConstructor) {
    const kind = node.kind;
    if (kind !== "get" && kind !== "set" && this.match(43)) {
      node.typeParameters = this.flowParseTypeParameterDeclaration();
    }
    super.parseFunctionParams(node, isConstructor);
  }
  parseVarId(decl, kind) {
    super.parseVarId(decl, kind);
    if (this.match(10)) {
      decl.id.typeAnnotation = this.flowParseTypeAnnotation();
      this.resetEndLocation(decl.id);
    }
  }
  parseAsyncArrowFromCallExpression(node, call) {
    if (this.match(10)) {
      const oldNoAnonFunctionType = this.state.noAnonFunctionType;
      this.state.noAnonFunctionType = true;
      node.returnType = this.flowParseTypeAnnotation();
      this.state.noAnonFunctionType = oldNoAnonFunctionType;
    }
    return super.parseAsyncArrowFromCallExpression(node, call);
  }
  parseAsyncArrowHead(startLoc) {
    return this.match(10) ? this.startNodeAt(startLoc) : super.parseAsyncArrowHead(startLoc);
  }
  parseMaybeAssign(refExpressionErrors, isParenItem) {
    let state = null;
    let jsx2;
    if (this.hasPlugin("jsx") && (this.match(141) || this.match(43))) {
      state = this.state.clone();
      jsx2 = this.tryParse(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), state);
      if (!jsx2.error) return jsx2.node;
      const {
        context
      } = this.state;
      const currentContext = context[context.length - 1];
      if (currentContext === types.j_oTag || currentContext === types.j_expr) {
        context.pop();
      }
    }
    if (jsx2?.error || this.match(43)) {
      state = state || this.state.clone();
      let typeParameters;
      const arrow = this.tryParse((abort) => {
        typeParameters = this.flowParseTypeParameterDeclaration();
        const arrowExpression2 = this.forwardNoArrowParamsConversionAt(typeParameters, () => {
          const result = super.parseMaybeAssign(refExpressionErrors, isParenItem);
          this.resetStartLocationFromNode(result, typeParameters);
          return result;
        });
        if (arrowExpression2.extra?.parenthesized) abort();
        const expr = this.maybeUnwrapTypeCastExpression(arrowExpression2);
        if (expr.type !== "ArrowFunctionExpression") abort();
        expr.typeParameters = typeParameters;
        this.resetStartLocationFromNode(expr, typeParameters);
        return arrowExpression2;
      }, state);
      let arrowExpression = null;
      if (arrow.node && this.maybeUnwrapTypeCastExpression(arrow.node).type === "ArrowFunctionExpression") {
        if (!arrow.error && !arrow.aborted) {
          if (arrow.node.async) {
            this.raise(FlowErrors.UnexpectedTypeParameterBeforeAsyncArrowFunction, typeParameters);
          }
          return arrow.node;
        }
        arrowExpression = arrow.node;
      }
      if (jsx2?.node) {
        this.state = jsx2.failState;
        return jsx2.node;
      }
      if (arrowExpression) {
        this.state = arrow.failState;
        return arrowExpression;
      }
      if (jsx2?.thrown) throw jsx2.error;
      if (arrow.thrown) throw arrow.error;
      throw this.raise(FlowErrors.UnexpectedTokenAfterTypeParameter, typeParameters);
    }
    return super.parseMaybeAssign(refExpressionErrors, isParenItem);
  }
  parseArrow(node) {
    if (this.match(10)) {
      const result = this.tryParse(() => {
        const oldNoAnonFunctionType = this.state.noAnonFunctionType;
        this.state.noAnonFunctionType = true;
        const typeNode = this.startNode();
        [typeNode.typeAnnotation, node.predicate] = this.flowParseTypeAndPredicateInitialiser(true);
        this.state.noAnonFunctionType = oldNoAnonFunctionType;
        if (this.canInsertSemicolon()) this.unexpected();
        if (!this.match(15)) this.unexpected();
        return typeNode;
      });
      if (result.thrown) return null;
      if (result.error) this.state = result.failState;
      node.returnType = result.node.typeAnnotation ? this.finishNode(result.node, "TypeAnnotation") : null;
    }
    return super.parseArrow(node);
  }
  shouldParseArrow(params) {
    return this.match(10) || super.shouldParseArrow(params);
  }
  setArrowFunctionParameters(node, params) {
    if (this.state.noArrowParamsConversionAt.includes(this.offsetToSourcePos(node.start))) {
      node.params = params;
    } else {
      super.setArrowFunctionParameters(node, params);
    }
  }
  checkParams(node, allowDuplicates, isArrowFunction, strictModeChanged = true) {
    if (isArrowFunction && this.state.noArrowParamsConversionAt.includes(this.offsetToSourcePos(node.start))) {
      return;
    }
    for (let i = 0; i < node.params.length; i++) {
      if (this.isThisParam(node.params[i]) && i > 0) {
        this.raise(FlowErrors.ThisParamMustBeFirst, node.params[i]);
      }
    }
    super.checkParams(node, allowDuplicates, isArrowFunction, strictModeChanged);
  }
  parseParenAndDistinguishExpression(canStartArrow) {
    return super.parseParenAndDistinguishExpression(canStartArrow && !this.noArrowAt.has(this.state.start));
  }
  parseSubscripts(base, startLoc, noCalls) {
    if (base.type === "Identifier" && base.name === "async" && this.noArrowAt.has(this.offsetToSourcePos(startLoc.index))) {
      this.next();
      const node = this.startNodeAt(startLoc);
      node.callee = base;
      node.arguments = super.parseCallExpressionArguments();
      base = this.finishNode(node, "CallExpression");
    } else if (this.match(43) && this.atPossibleAsyncArrow(base)) {
      const state = this.state.clone();
      const arrow = this.tryParse((abort) => this.parseAsyncArrowWithTypeParameters(startLoc) || abort(), state);
      if (!arrow.error && !arrow.aborted) return arrow.node;
      const result = this.tryParse(() => super.parseSubscripts(base, startLoc, noCalls), state);
      if (result.node && !result.error) return result.node;
      if (arrow.node) {
        this.state = arrow.failState;
        return arrow.node;
      }
      if (result.node) {
        this.state = result.failState;
        return result.node;
      }
      throw arrow.error || result.error;
    }
    return super.parseSubscripts(base, startLoc, noCalls);
  }
  parseSubscript(base, startLoc, noCalls, subscriptState) {
    if (this.match(14) && this.isLookaheadToken_lt()) {
      subscriptState.optionalChainMember = true;
      if (noCalls) {
        subscriptState.stop = true;
        return base;
      }
      this.next();
      const node = this.startNodeAt(startLoc);
      node.callee = base;
      node.typeArguments = this.flowParseTypeParameterInstantiationInExpression();
      this.expect(6);
      node.arguments = this.parseCallExpressionArguments();
      node.optional = true;
      return this.finishCallExpression(node, true);
    } else if (!noCalls && this.shouldParseTypes() && (this.match(43) || this.match(47))) {
      const node = this.startNodeAt(startLoc);
      node.callee = base;
      const result = this.tryParse(() => {
        node.typeArguments = this.flowParseTypeParameterInstantiationCallOrNew();
        this.expect(6);
        node.arguments = super.parseCallExpressionArguments();
        if (subscriptState.optionalChainMember) {
          node.optional = false;
        }
        return this.finishCallExpression(node, subscriptState.optionalChainMember);
      });
      if (result.node) {
        if (result.error) this.state = result.failState;
        return result.node;
      }
    }
    return super.parseSubscript(base, startLoc, noCalls, subscriptState);
  }
  parseNewCallee(node) {
    super.parseNewCallee(node);
    let targs = null;
    if (this.shouldParseTypes() && this.match(43)) {
      targs = this.tryParse(() => this.flowParseTypeParameterInstantiationCallOrNew()).node;
    }
    node.typeArguments = targs;
  }
  parseAsyncArrowWithTypeParameters(startLoc) {
    const node = this.startNodeAt(startLoc);
    this.parseFunctionParams(node, false);
    if (!this.parseArrow(node)) return;
    return super.parseArrowExpression(node, void 0, true);
  }
  readToken_mult_modulo(code2) {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (code2 === 42 && next === 47 && this.state.hasFlowComment) {
      this.state.hasFlowComment = false;
      this.state.pos += 2;
      this.nextToken();
      return;
    }
    super.readToken_mult_modulo(code2);
  }
  readToken_pipe_amp(code2) {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (code2 === 124 && next === 125) {
      this.finishOp(5, 2);
      return;
    }
    super.readToken_pipe_amp(code2);
  }
  parseTopLevel(file, program) {
    const fileNode = super.parseTopLevel(file, program);
    if (this.state.hasFlowComment) {
      this.raise(FlowErrors.UnterminatedFlowComment, this.state.curPosition());
    }
    return fileNode;
  }
  skipBlockComment() {
    if (this.hasPlugin("flowComments") && this.skipFlowComment()) {
      if (this.state.hasFlowComment) {
        throw this.raise(FlowErrors.NestedFlowComment, this.state.startLoc);
      }
      this.hasFlowCommentCompletion();
      const commentSkip = this.skipFlowComment();
      if (commentSkip) {
        this.state.pos += commentSkip;
        this.state.hasFlowComment = true;
      }
      return;
    }
    return super.skipBlockComment(this.state.hasFlowComment ? "*-/" : "*/");
  }
  skipFlowComment() {
    const {
      pos
    } = this.state;
    let shiftToFirstNonWhiteSpace = 2;
    while ([32, 9].includes(this.input.charCodeAt(pos + shiftToFirstNonWhiteSpace))) {
      shiftToFirstNonWhiteSpace++;
    }
    const ch2 = this.input.charCodeAt(shiftToFirstNonWhiteSpace + pos);
    const ch3 = this.input.charCodeAt(shiftToFirstNonWhiteSpace + pos + 1);
    if (ch2 === 58 && ch3 === 58) {
      return shiftToFirstNonWhiteSpace + 2;
    }
    if (this.input.slice(shiftToFirstNonWhiteSpace + pos, shiftToFirstNonWhiteSpace + pos + 12) === "flow-include") {
      return shiftToFirstNonWhiteSpace + 12;
    }
    if (ch2 === 58 && ch3 !== 58) {
      return shiftToFirstNonWhiteSpace;
    }
    return false;
  }
  hasFlowCommentCompletion() {
    const end = this.input.indexOf("*/", this.state.pos);
    if (end === -1) {
      throw this.raise(Errors.UnterminatedComment, this.state.curPosition());
    }
  }
  flowEnumErrorBooleanMemberNotInitialized(loc, names) {
    this.raise(FlowErrors.EnumBooleanMemberNotInitialized, loc, names);
  }
  flowEnumErrorInvalidMemberInitializer(loc, enumContext) {
    return this.raise(!enumContext.explicitType ? FlowErrors.EnumInvalidMemberInitializerUnknownType : enumContext.explicitType === "symbol" ? FlowErrors.EnumInvalidMemberInitializerSymbolType : FlowErrors.EnumInvalidMemberInitializerPrimaryType, loc, enumContext);
  }
  flowEnumErrorNumberMemberNotInitialized(loc, details) {
    this.raise(FlowErrors.EnumNumberMemberNotInitialized, loc, details);
  }
  flowEnumErrorStringMemberInconsistentlyInitialized(node, details) {
    this.raise(FlowErrors.EnumStringMemberInconsistentlyInitialized, node, details);
  }
  flowEnumMemberInit() {
    const startLoc = this.state.startLoc;
    const endOfInit = () => this.match(8) || this.match(4);
    switch (this.state.type) {
      case 134: {
        const literal = this.parseNumericLiteral(this.state.value);
        if (endOfInit()) {
          return {
            type: "number",
            loc: literal.start,
            value: literal
          };
        }
        break;
      }
      case 133: {
        const literal = this.parseStringLiteral(this.state.value);
        if (endOfInit()) {
          return {
            type: "string",
            loc: literal.start,
            value: literal
          };
        }
        break;
      }
      case 81:
      case 82: {
        const literal = this.parseBooleanLiteral(this.match(81));
        if (endOfInit()) {
          return {
            type: "boolean",
            loc: literal.start,
            value: literal
          };
        }
      }
    }
    return {
      type: "invalid",
      loc: startLoc
    };
  }
  flowEnumMemberRaw() {
    const loc = this.state.startLoc;
    const id = this.parseIdentifier(true);
    const init = this.eat(25) ? this.flowEnumMemberInit() : {
      type: "none",
      loc
    };
    return {
      id,
      init
    };
  }
  flowEnumCheckExplicitTypeMismatch(loc, context, expectedType) {
    const {
      explicitType
    } = context;
    if (explicitType === null) {
      return;
    }
    if (explicitType !== expectedType) {
      this.flowEnumErrorInvalidMemberInitializer(loc, context);
    }
  }
  flowEnumMembers({
    enumName,
    explicitType
  }) {
    const seenNames = /* @__PURE__ */ new Set();
    const members = {
      booleanMembers: [],
      numberMembers: [],
      stringMembers: [],
      defaultedMembers: []
    };
    let hasUnknownMembers = false;
    while (!this.match(4)) {
      if (this.eat(17)) {
        hasUnknownMembers = true;
        break;
      }
      const memberNode = this.startNode();
      const {
        id,
        init
      } = this.flowEnumMemberRaw();
      const memberName = id.name;
      if (memberName === "") {
        continue;
      }
      if (/^[a-z]/.test(memberName)) {
        this.raise(FlowErrors.EnumInvalidMemberName, id, {
          memberName,
          suggestion: memberName[0].toUpperCase() + memberName.slice(1),
          enumName
        });
      }
      if (seenNames.has(memberName)) {
        this.raise(FlowErrors.EnumDuplicateMemberName, id, {
          memberName,
          enumName
        });
      }
      seenNames.add(memberName);
      const context = {
        enumName,
        explicitType,
        memberName
      };
      memberNode.id = id;
      switch (init.type) {
        case "boolean": {
          this.flowEnumCheckExplicitTypeMismatch(init.loc, context, "boolean");
          memberNode.init = init.value;
          members.booleanMembers.push(this.finishNode(memberNode, "EnumBooleanMember"));
          break;
        }
        case "number": {
          this.flowEnumCheckExplicitTypeMismatch(init.loc, context, "number");
          memberNode.init = init.value;
          members.numberMembers.push(this.finishNode(memberNode, "EnumNumberMember"));
          break;
        }
        case "string": {
          this.flowEnumCheckExplicitTypeMismatch(init.loc, context, "string");
          memberNode.init = init.value;
          members.stringMembers.push(this.finishNode(memberNode, "EnumStringMember"));
          break;
        }
        case "invalid": {
          throw this.flowEnumErrorInvalidMemberInitializer(init.loc, context);
        }
        case "none": {
          switch (explicitType) {
            case "boolean":
              this.flowEnumErrorBooleanMemberNotInitialized(init.loc, context);
              break;
            case "number":
              this.flowEnumErrorNumberMemberNotInitialized(init.loc, context);
              break;
            default:
              members.defaultedMembers.push(this.finishNode(memberNode, "EnumDefaultedMember"));
          }
        }
      }
      if (!this.match(4)) {
        this.expect(8);
      }
    }
    return {
      members,
      hasUnknownMembers
    };
  }
  flowEnumStringMembers(initializedMembers, defaultedMembers, {
    enumName
  }) {
    if (initializedMembers.length === 0) {
      return defaultedMembers;
    } else if (defaultedMembers.length === 0) {
      return initializedMembers;
    } else if (defaultedMembers.length > initializedMembers.length) {
      for (const member of initializedMembers) {
        this.flowEnumErrorStringMemberInconsistentlyInitialized(member, {
          enumName
        });
      }
      return defaultedMembers;
    } else {
      for (const member of defaultedMembers) {
        this.flowEnumErrorStringMemberInconsistentlyInitialized(member, {
          enumName
        });
      }
      return initializedMembers;
    }
  }
  flowEnumParseExplicitType({
    enumName
  }) {
    if (!this.eatContextual(99)) return null;
    if (!tokenIsIdentifier(this.state.type)) {
      throw this.raise(FlowErrors.EnumInvalidExplicitTypeUnknownSupplied, this.state.startLoc, {
        enumName
      });
    }
    const {
      value
    } = this.state;
    this.next();
    if (value !== "boolean" && value !== "number" && value !== "string" && value !== "symbol") {
      this.raise(FlowErrors.EnumInvalidExplicitType, this.state.startLoc, {
        enumName,
        invalidEnumType: value
      });
    }
    return value;
  }
  flowEnumBody(node, id) {
    const enumName = id.name;
    const nameLoc = id.start;
    const explicitType = this.flowEnumParseExplicitType({
      enumName
    });
    this.expect(2);
    const {
      members,
      hasUnknownMembers
    } = this.flowEnumMembers({
      enumName,
      explicitType
    });
    node.hasUnknownMembers = hasUnknownMembers;
    switch (explicitType) {
      case "boolean":
        node.explicitType = true;
        node.members = members.booleanMembers;
        this.expect(4);
        return this.finishNode(node, "EnumBooleanBody");
      case "number":
        node.explicitType = true;
        node.members = members.numberMembers;
        this.expect(4);
        return this.finishNode(node, "EnumNumberBody");
      case "string":
        node.explicitType = true;
        node.members = this.flowEnumStringMembers(members.stringMembers, members.defaultedMembers, {
          enumName
        });
        this.expect(4);
        return this.finishNode(node, "EnumStringBody");
      case "symbol":
        node.members = members.defaultedMembers;
        this.expect(4);
        return this.finishNode(node, "EnumSymbolBody");
      default: {
        const empty = () => {
          node.members = [];
          this.expect(4);
          return this.finishNode(node, "EnumStringBody");
        };
        node.explicitType = false;
        const boolsLen = members.booleanMembers.length;
        const numsLen = members.numberMembers.length;
        const strsLen = members.stringMembers.length;
        const defaultedLen = members.defaultedMembers.length;
        if (!boolsLen && !numsLen && !strsLen && !defaultedLen) {
          return empty();
        } else if (!boolsLen && !numsLen) {
          node.members = this.flowEnumStringMembers(members.stringMembers, members.defaultedMembers, {
            enumName
          });
          this.expect(4);
          return this.finishNode(node, "EnumStringBody");
        } else if (!numsLen && !strsLen && boolsLen >= defaultedLen) {
          for (const member of members.defaultedMembers) {
            this.flowEnumErrorBooleanMemberNotInitialized(member.start, {
              enumName,
              memberName: member.id.name
            });
          }
          node.members = members.booleanMembers;
          this.expect(4);
          return this.finishNode(node, "EnumBooleanBody");
        } else if (!boolsLen && !strsLen && numsLen >= defaultedLen) {
          for (const member of members.defaultedMembers) {
            this.flowEnumErrorNumberMemberNotInitialized(member.start, {
              enumName,
              memberName: member.id.name
            });
          }
          node.members = members.numberMembers;
          this.expect(4);
          return this.finishNode(node, "EnumNumberBody");
        } else {
          this.raise(FlowErrors.EnumInconsistentMemberValues, nameLoc, {
            enumName
          });
          return empty();
        }
      }
    }
  }
  flowParseEnumDeclaration(node) {
    const id = this.parseIdentifier();
    node.id = id;
    node.body = this.flowEnumBody(this.startNode(), id);
    return this.finishNode(node, "EnumDeclaration");
  }
  jsxParseOpeningElementAfterName(node) {
    if (this.shouldParseTypes()) {
      if (this.match(43) || this.match(47)) {
        node.typeArguments = this.flowParseTypeParameterInstantiationInExpression();
      }
    }
    return super.jsxParseOpeningElementAfterName(node);
  }
  isLookaheadToken_lt() {
    const next = this.nextTokenStart();
    if (this.input.charCodeAt(next) === 60) {
      const afterNext = this.input.charCodeAt(next + 1);
      return afterNext !== 60 && afterNext !== 61;
    }
    return false;
  }
  reScan_lt_gt() {
    const {
      type
    } = this.state;
    if (type === 43) {
      this.state.pos -= 1;
      this.readToken_lt();
    } else if (type === 44) {
      this.state.pos -= 1;
      this.readToken_gt();
    }
  }
  reScan_lt() {
    const {
      type
    } = this.state;
    if (type === 47) {
      this.state.pos -= 2;
      this.finishOp(43, 1);
      return 43;
    }
    return type;
  }
  maybeUnwrapTypeCastExpression(node) {
    return node.type === "TypeCastExpression" ? node.expression : node;
  }
};
var entities = {
  __proto__: null,
  quot: '"',
  amp: "&",
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: "\xA0",
  iexcl: "\xA1",
  cent: "\xA2",
  pound: "\xA3",
  curren: "\xA4",
  yen: "\xA5",
  brvbar: "\xA6",
  sect: "\xA7",
  uml: "\xA8",
  copy: "\xA9",
  ordf: "\xAA",
  laquo: "\xAB",
  not: "\xAC",
  shy: "\xAD",
  reg: "\xAE",
  macr: "\xAF",
  deg: "\xB0",
  plusmn: "\xB1",
  sup2: "\xB2",
  sup3: "\xB3",
  acute: "\xB4",
  micro: "\xB5",
  para: "\xB6",
  middot: "\xB7",
  cedil: "\xB8",
  sup1: "\xB9",
  ordm: "\xBA",
  raquo: "\xBB",
  frac14: "\xBC",
  frac12: "\xBD",
  frac34: "\xBE",
  iquest: "\xBF",
  Agrave: "\xC0",
  Aacute: "\xC1",
  Acirc: "\xC2",
  Atilde: "\xC3",
  Auml: "\xC4",
  Aring: "\xC5",
  AElig: "\xC6",
  Ccedil: "\xC7",
  Egrave: "\xC8",
  Eacute: "\xC9",
  Ecirc: "\xCA",
  Euml: "\xCB",
  Igrave: "\xCC",
  Iacute: "\xCD",
  Icirc: "\xCE",
  Iuml: "\xCF",
  ETH: "\xD0",
  Ntilde: "\xD1",
  Ograve: "\xD2",
  Oacute: "\xD3",
  Ocirc: "\xD4",
  Otilde: "\xD5",
  Ouml: "\xD6",
  times: "\xD7",
  Oslash: "\xD8",
  Ugrave: "\xD9",
  Uacute: "\xDA",
  Ucirc: "\xDB",
  Uuml: "\xDC",
  Yacute: "\xDD",
  THORN: "\xDE",
  szlig: "\xDF",
  agrave: "\xE0",
  aacute: "\xE1",
  acirc: "\xE2",
  atilde: "\xE3",
  auml: "\xE4",
  aring: "\xE5",
  aelig: "\xE6",
  ccedil: "\xE7",
  egrave: "\xE8",
  eacute: "\xE9",
  ecirc: "\xEA",
  euml: "\xEB",
  igrave: "\xEC",
  iacute: "\xED",
  icirc: "\xEE",
  iuml: "\xEF",
  eth: "\xF0",
  ntilde: "\xF1",
  ograve: "\xF2",
  oacute: "\xF3",
  ocirc: "\xF4",
  otilde: "\xF5",
  ouml: "\xF6",
  divide: "\xF7",
  oslash: "\xF8",
  ugrave: "\xF9",
  uacute: "\xFA",
  ucirc: "\xFB",
  uuml: "\xFC",
  yacute: "\xFD",
  thorn: "\xFE",
  yuml: "\xFF",
  OElig: "\u0152",
  oelig: "\u0153",
  Scaron: "\u0160",
  scaron: "\u0161",
  Yuml: "\u0178",
  fnof: "\u0192",
  circ: "\u02C6",
  tilde: "\u02DC",
  Alpha: "\u0391",
  Beta: "\u0392",
  Gamma: "\u0393",
  Delta: "\u0394",
  Epsilon: "\u0395",
  Zeta: "\u0396",
  Eta: "\u0397",
  Theta: "\u0398",
  Iota: "\u0399",
  Kappa: "\u039A",
  Lambda: "\u039B",
  Mu: "\u039C",
  Nu: "\u039D",
  Xi: "\u039E",
  Omicron: "\u039F",
  Pi: "\u03A0",
  Rho: "\u03A1",
  Sigma: "\u03A3",
  Tau: "\u03A4",
  Upsilon: "\u03A5",
  Phi: "\u03A6",
  Chi: "\u03A7",
  Psi: "\u03A8",
  Omega: "\u03A9",
  alpha: "\u03B1",
  beta: "\u03B2",
  gamma: "\u03B3",
  delta: "\u03B4",
  epsilon: "\u03B5",
  zeta: "\u03B6",
  eta: "\u03B7",
  theta: "\u03B8",
  iota: "\u03B9",
  kappa: "\u03BA",
  lambda: "\u03BB",
  mu: "\u03BC",
  nu: "\u03BD",
  xi: "\u03BE",
  omicron: "\u03BF",
  pi: "\u03C0",
  rho: "\u03C1",
  sigmaf: "\u03C2",
  sigma: "\u03C3",
  tau: "\u03C4",
  upsilon: "\u03C5",
  phi: "\u03C6",
  chi: "\u03C7",
  psi: "\u03C8",
  omega: "\u03C9",
  thetasym: "\u03D1",
  upsih: "\u03D2",
  piv: "\u03D6",
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
  zwnj: "\u200C",
  zwj: "\u200D",
  lrm: "\u200E",
  rlm: "\u200F",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201A",
  ldquo: "\u201C",
  rdquo: "\u201D",
  bdquo: "\u201E",
  dagger: "\u2020",
  Dagger: "\u2021",
  bull: "\u2022",
  hellip: "\u2026",
  permil: "\u2030",
  prime: "\u2032",
  Prime: "\u2033",
  lsaquo: "\u2039",
  rsaquo: "\u203A",
  oline: "\u203E",
  frasl: "\u2044",
  euro: "\u20AC",
  image: "\u2111",
  weierp: "\u2118",
  real: "\u211C",
  trade: "\u2122",
  alefsym: "\u2135",
  larr: "\u2190",
  uarr: "\u2191",
  rarr: "\u2192",
  darr: "\u2193",
  harr: "\u2194",
  crarr: "\u21B5",
  lArr: "\u21D0",
  uArr: "\u21D1",
  rArr: "\u21D2",
  dArr: "\u21D3",
  hArr: "\u21D4",
  forall: "\u2200",
  part: "\u2202",
  exist: "\u2203",
  empty: "\u2205",
  nabla: "\u2207",
  isin: "\u2208",
  notin: "\u2209",
  ni: "\u220B",
  prod: "\u220F",
  sum: "\u2211",
  minus: "\u2212",
  lowast: "\u2217",
  radic: "\u221A",
  prop: "\u221D",
  infin: "\u221E",
  ang: "\u2220",
  and: "\u2227",
  or: "\u2228",
  cap: "\u2229",
  cup: "\u222A",
  int: "\u222B",
  there4: "\u2234",
  sim: "\u223C",
  cong: "\u2245",
  asymp: "\u2248",
  ne: "\u2260",
  equiv: "\u2261",
  le: "\u2264",
  ge: "\u2265",
  sub: "\u2282",
  sup: "\u2283",
  nsub: "\u2284",
  sube: "\u2286",
  supe: "\u2287",
  oplus: "\u2295",
  otimes: "\u2297",
  perp: "\u22A5",
  sdot: "\u22C5",
  lceil: "\u2308",
  rceil: "\u2309",
  lfloor: "\u230A",
  rfloor: "\u230B",
  lang: "\u2329",
  rang: "\u232A",
  loz: "\u25CA",
  spades: "\u2660",
  clubs: "\u2663",
  hearts: "\u2665",
  diams: "\u2666"
};
var lineBreakG = /\r\n|[\r\n\u2028\u2029]/g;
function isNewLine(code2) {
  switch (code2) {
    case 10:
    case 13:
    case 8232:
    case 8233:
      return true;
    default:
      return false;
  }
}
function hasNewLine(input, start, end) {
  for (let i = start; i < end; i++) {
    if (isNewLine(input.charCodeAt(i))) {
      return true;
    }
  }
  return false;
}
var skipWhiteSpace = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/g;
var skipWhiteSpaceAnnexB = /(?:[^\S\n\r\u2028\u2029]|\/\*.*?\*\/)*(?:(?!-->)(?:\s|\/\/.*|\/\*[^]*?\*\/|<!--.*|-->.*)*)?/g;
var skipWhiteSpaceInLine = /(?:[^\S\n\r\u2028\u2029]|\/\/.*|\/\*.*?\*\/)*/g;
function isWhitespace(code2) {
  switch (code2) {
    case 9:
    case 11:
    case 12:
    case 32:
    case 160:
    case 5760:
    case 8192:
    case 8193:
    case 8194:
    case 8195:
    case 8196:
    case 8197:
    case 8198:
    case 8199:
    case 8200:
    case 8201:
    case 8202:
    case 8239:
    case 8287:
    case 12288:
    case 65279:
      return true;
    default:
      return false;
  }
}
var JsxErrorTemplates = {
  AttributeIsEmpty: "JSX attributes must only be assigned a non-empty expression.",
  MissingClosingTagElement: ({
    openingTagName
  }) => `Expected corresponding JSX closing tag for <${openingTagName}>.`,
  MissingClosingTagFragment: "Expected corresponding JSX closing tag for <>.",
  UnexpectedSequenceExpression: "Sequence expressions cannot be directly nested inside JSX. Did you mean to wrap it in parentheses (...)?",
  UnexpectedToken: ({
    unexpected,
    HTMLEntity
  }) => `Unexpected token \`${unexpected}\`. Did you mean \`${HTMLEntity}\` or \`{'${unexpected}'}\`?`,
  UnsupportedJsxValue: "JSX value should be either an expression or a quoted JSX text.",
  UnterminatedJsxContent: "Unterminated JSX contents.",
  UnwrappedAdjacentJSXElements: "Adjacent JSX elements must be wrapped in an enclosing tag. Did you want a JSX fragment <>...</>?"
};
var JsxErrors = ParseErrorEnum`jsx`(JsxErrorTemplates);
function isFragment(object) {
  return object ? object.type === "JSXOpeningFragment" || object.type === "JSXClosingFragment" : false;
}
function getQualifiedJSXName(object) {
  if (object.type === "JSXIdentifier") {
    return object.name;
  }
  if (object.type === "JSXNamespacedName") {
    return object.namespace.name + ":" + object.name.name;
  }
  if (object.type === "JSXMemberExpression") {
    return getQualifiedJSXName(object.object) + "." + getQualifiedJSXName(object.property);
  }
  throw new Error("Node had unexpected type: " + object.type);
}
var jsx = (superClass) => class JSXParserMixin extends superClass {
  jsxReadToken() {
    let out = "";
    let chunkStart = this.state.pos;
    for (; ; ) {
      if (this.state.pos >= this.length) {
        throw this.raise(JsxErrors.UnterminatedJsxContent, this.state.startLoc);
      }
      const ch = this.input.charCodeAt(this.state.pos);
      switch (ch) {
        case 60:
        case 123:
          if (this.state.pos === this.state.start) {
            if (ch === 60 && this.state.canStartJSXElement) {
              ++this.state.pos;
              this.finishToken(141);
            } else {
              super.getTokenFromCode(ch);
            }
            return;
          }
          out += this.input.slice(chunkStart, this.state.pos);
          this.finishToken(140, out);
          return;
        case 38:
          out += this.input.slice(chunkStart, this.state.pos);
          out += this.jsxReadEntity();
          chunkStart = this.state.pos;
          break;
        case 62:
        case 125:
          this.raise(JsxErrors.UnexpectedToken, this.state.curPosition(), {
            unexpected: this.input[this.state.pos],
            HTMLEntity: ch === 125 ? "&rbrace;" : "&gt;"
          });
        default:
          if (isNewLine(ch)) {
            out += this.input.slice(chunkStart, this.state.pos);
            out += this.jsxReadNewLine(true);
            chunkStart = this.state.pos;
          } else {
            ++this.state.pos;
          }
      }
    }
  }
  jsxReadNewLine(normalizeCRLF) {
    const ch = this.input.charCodeAt(this.state.pos);
    let out;
    ++this.state.pos;
    if (ch === 13 && this.input.charCodeAt(this.state.pos) === 10) {
      ++this.state.pos;
      out = normalizeCRLF ? "\n" : "\r\n";
    } else {
      out = String.fromCharCode(ch);
    }
    ++this.state.curLine;
    this.state.lineStart = this.state.pos;
    return out;
  }
  jsxReadString(quote) {
    let out = "";
    let chunkStart = ++this.state.pos;
    for (; ; ) {
      if (this.state.pos >= this.length) {
        throw this.raise(Errors.UnterminatedString, this.state.startLoc);
      }
      const ch = this.input.charCodeAt(this.state.pos);
      if (ch === quote) break;
      if (ch === 38) {
        out += this.input.slice(chunkStart, this.state.pos);
        out += this.jsxReadEntity();
        chunkStart = this.state.pos;
      } else if (isNewLine(ch)) {
        out += this.input.slice(chunkStart, this.state.pos);
        out += this.jsxReadNewLine(false);
        chunkStart = this.state.pos;
      } else {
        ++this.state.pos;
      }
    }
    out += this.input.slice(chunkStart, this.state.pos++);
    this.finishToken(133, out);
  }
  jsxReadEntity() {
    const startPos = ++this.state.pos;
    if (this.codePointAtPos(this.state.pos) === 35) {
      ++this.state.pos;
      let radix = 10;
      if (this.codePointAtPos(this.state.pos) === 120) {
        radix = 16;
        ++this.state.pos;
      }
      const codePoint = this.readInt(radix, void 0, false, "bail");
      if (codePoint !== null && codePoint <= 1114111 && this.codePointAtPos(this.state.pos) === 59) {
        ++this.state.pos;
        return String.fromCodePoint(codePoint);
      }
    } else {
      let count = 0;
      let semi = false;
      while (count++ < 10 && this.state.pos < this.length && !(semi = this.codePointAtPos(this.state.pos) === 59)) {
        ++this.state.pos;
      }
      if (semi) {
        const desc = this.input.slice(startPos, this.state.pos);
        const entity = entities[desc];
        ++this.state.pos;
        if (entity) {
          return entity;
        }
      }
    }
    this.state.pos = startPos;
    return "&";
  }
  jsxReadWord() {
    let ch;
    const start = this.state.pos;
    do {
      ch = this.input.charCodeAt(++this.state.pos);
    } while (isIdentifierChar(ch) || ch === 45);
    this.finishToken(139, this.input.slice(start, this.state.pos));
  }
  jsxParseIdentifier() {
    const node = this.startNode();
    if (this.match(139)) {
      node.name = this.state.value;
    } else if (tokenIsKeyword(this.state.type)) {
      node.name = tokenLabelName(this.state.type);
    } else {
      this.unexpected();
    }
    this.next();
    return this.finishNode(node, "JSXIdentifier");
  }
  jsxParseNamespacedName() {
    const startLoc = this.state.startLoc;
    const name = this.jsxParseIdentifier();
    if (!this.eat(10)) return name;
    const node = this.startNodeAt(startLoc);
    node.namespace = name;
    node.name = this.jsxParseIdentifier();
    return this.finishNode(node, "JSXNamespacedName");
  }
  jsxParseElementName() {
    const startLoc = this.state.startLoc;
    let node = this.jsxParseNamespacedName();
    if (node.type === "JSXNamespacedName") {
      return node;
    }
    while (this.eat(12)) {
      const newNode = this.startNodeAt(startLoc);
      newNode.object = node;
      newNode.property = this.jsxParseIdentifier();
      node = this.finishNode(newNode, "JSXMemberExpression");
    }
    return node;
  }
  jsxParseAttributeValue() {
    let node;
    switch (this.state.type) {
      case 2:
        node = this.startNode();
        this.setContext(types.brace);
        this.next();
        node = this.jsxParseExpressionContainer(node, types.j_oTag);
        if (node.expression.type === "JSXEmptyExpression") {
          this.raise(JsxErrors.AttributeIsEmpty, node);
        }
        return node;
      case 141:
      case 133:
        return this.parseExprAtom();
      default:
        throw this.raise(JsxErrors.UnsupportedJsxValue, this.state.startLoc);
    }
  }
  jsxParseEmptyExpression() {
    const node = this.startNodeAt(this.state.lastTokEndLoc);
    return this.finishNodeAt(node, "JSXEmptyExpression", this.state.startLoc);
  }
  jsxParseSpreadChild(node) {
    this.next();
    node.expression = this.parseExpression();
    this.setContext(types.j_expr);
    this.state.canStartJSXElement = true;
    this.expect(4);
    return this.finishNode(node, "JSXSpreadChild");
  }
  jsxParseExpressionContainer(node, previousContext) {
    if (this.match(4)) {
      node.expression = this.jsxParseEmptyExpression();
    } else {
      const expression = this.parseExpression();
      if (expression.type === "SequenceExpression" && !expression.extra?.parenthesized) {
        this.raise(JsxErrors.UnexpectedSequenceExpression, expression.expressions[1]);
      }
      node.expression = expression;
    }
    this.setContext(previousContext);
    this.state.canStartJSXElement = true;
    this.expect(4);
    return this.finishNode(node, "JSXExpressionContainer");
  }
  jsxParseAttribute() {
    if (this.match(2)) {
      const node2 = this.startNode();
      this.setContext(types.brace);
      this.next();
      this.expect(17);
      node2.argument = this.parseMaybeAssignAllowIn();
      this.setContext(types.j_oTag);
      this.state.canStartJSXElement = true;
      this.expect(4);
      return this.finishNode(node2, "JSXSpreadAttribute");
    }
    const node = this.startNode();
    node.name = this.jsxParseNamespacedName();
    node.value = this.eat(25) ? this.jsxParseAttributeValue() : null;
    return this.finishNode(node, "JSXAttribute");
  }
  jsxParseOpeningElementAt(startLoc) {
    if (this.eat(142)) {
      const node2 = this.startNodeAt(startLoc);
      return this.finishNode(node2, "JSXOpeningFragment");
    }
    const node = this.startNodeAt(startLoc);
    node.name = this.jsxParseElementName();
    return this.jsxParseOpeningElementAfterName(node);
  }
  jsxParseOpeningElementAfterName(node) {
    const attributes = [];
    while (!this.match(52) && !this.match(142)) {
      attributes.push(this.jsxParseAttribute());
    }
    node.attributes = attributes;
    node.selfClosing = this.eat(52);
    this.expect(142);
    return this.finishNode(node, "JSXOpeningElement");
  }
  jsxParseClosingElementAt(startLoc) {
    if (this.eat(142)) {
      const node2 = this.startNodeAt(startLoc);
      return this.finishNode(node2, "JSXClosingFragment");
    }
    const node = this.startNodeAt(startLoc);
    node.name = this.jsxParseElementName();
    this.expect(142);
    return this.finishNode(node, "JSXClosingElement");
  }
  jsxParseElementAt(startLoc) {
    const node = this.startNodeAt(startLoc);
    const children2 = [];
    const openingElement = this.jsxParseOpeningElementAt(startLoc);
    let closingElement = null;
    if (!openingElement.selfClosing) {
      contents: for (; ; ) {
        switch (this.state.type) {
          case 141:
            startLoc = this.state.startLoc;
            this.next();
            if (this.eat(52)) {
              closingElement = this.jsxParseClosingElementAt(startLoc);
              break contents;
            }
            children2.push(this.jsxParseElementAt(startLoc));
            break;
          case 140:
            children2.push(this.parseLiteral(this.state.value, "JSXText"));
            break;
          case 2: {
            const node2 = this.startNode();
            this.setContext(types.brace);
            this.next();
            if (this.match(17)) {
              children2.push(this.jsxParseSpreadChild(node2));
            } else {
              children2.push(this.jsxParseExpressionContainer(node2, types.j_expr));
            }
            break;
          }
          default:
            this.unexpected();
        }
      }
      if (isFragment(openingElement) && !isFragment(closingElement) && closingElement !== null) {
        this.raise(JsxErrors.MissingClosingTagFragment, closingElement);
      } else if (!isFragment(openingElement) && isFragment(closingElement)) {
        this.raise(JsxErrors.MissingClosingTagElement, closingElement, {
          openingTagName: getQualifiedJSXName(openingElement.name)
        });
      } else if (!isFragment(openingElement) && !isFragment(closingElement)) {
        if (getQualifiedJSXName(closingElement.name) !== getQualifiedJSXName(openingElement.name)) {
          this.raise(JsxErrors.MissingClosingTagElement, closingElement, {
            openingTagName: getQualifiedJSXName(openingElement.name)
          });
        }
      }
    }
    if (isFragment(openingElement)) {
      node.openingFragment = openingElement;
      node.closingFragment = closingElement;
    } else {
      node.openingElement = openingElement;
      node.closingElement = closingElement;
    }
    node.children = children2;
    if (this.match(43)) {
      throw this.raise(JsxErrors.UnwrappedAdjacentJSXElements, this.state.startLoc);
    }
    return isFragment(openingElement) ? this.finishNode(node, "JSXFragment") : this.finishNode(node, "JSXElement");
  }
  jsxParseElement() {
    const startLoc = this.state.startLoc;
    this.next();
    return this.jsxParseElementAt(startLoc);
  }
  setContext(newContext) {
    const {
      context
    } = this.state;
    context[context.length - 1] = newContext;
  }
  parseExprAtom(refExpressionErrors) {
    if (this.match(141)) {
      return this.jsxParseElement();
    } else if (this.match(43) && this.input.charCodeAt(this.state.pos) !== 33) {
      this.replaceToken(141);
      return this.jsxParseElement();
    } else {
      return super.parseExprAtom(refExpressionErrors);
    }
  }
  skipSpace() {
    const curContext = this.curContext();
    if (!curContext.preserveSpace) super.skipSpace();
  }
  getTokenFromCode(code2) {
    const context = this.curContext();
    if (context === types.j_expr) {
      this.jsxReadToken();
      return;
    }
    if (context === types.j_oTag || context === types.j_cTag) {
      if (isIdentifierStart(code2)) {
        this.jsxReadWord();
        return;
      }
      if (code2 === 62) {
        ++this.state.pos;
        this.finishToken(142);
        return;
      }
      if ((code2 === 34 || code2 === 39) && context === types.j_oTag) {
        this.jsxReadString(code2);
        return;
      }
    }
    if (code2 === 60 && this.state.canStartJSXElement && this.input.charCodeAt(this.state.pos + 1) !== 33) {
      ++this.state.pos;
      this.finishToken(141);
      return;
    }
    super.getTokenFromCode(code2);
  }
  updateContext(prevType) {
    const {
      context,
      type
    } = this.state;
    if (type === 52 && prevType === 141) {
      context.splice(-2, 2, types.j_cTag);
      this.state.canStartJSXElement = false;
    } else if (type === 141) {
      context.push(types.j_oTag);
    } else if (type === 142) {
      const out = context[context.length - 1];
      if (out === types.j_oTag && prevType === 52 || out === types.j_cTag) {
        context.pop();
        this.state.canStartJSXElement = context[context.length - 1] === types.j_expr;
      } else {
        this.setContext(types.j_expr);
        this.state.canStartJSXElement = true;
      }
    } else {
      this.state.canStartJSXElement = tokenComesBeforeExpression(type);
    }
  }
};
var TypeScriptScope = class extends Scope {
  tsNames = /* @__PURE__ */ new Map();
};
var TypeScriptScopeHandler = class extends ScopeHandler {
  get inTSNamespace() {
    const scopeStack = this.scopeStack;
    return scopeStack.length >= 2 && scopeStack[scopeStack.length - 1].flags === 0 && (scopeStack[scopeStack.length - 2].flags & 2048) > 0;
  }
  importsStack = [];
  createScope(flags) {
    this.importsStack.push(/* @__PURE__ */ new Set());
    return new TypeScriptScope(flags);
  }
  enter(flags) {
    if (flags & (1024 | 2048)) {
      this.importsStack.push(/* @__PURE__ */ new Set());
    }
    super.enter(flags);
  }
  exit() {
    const flags = super.exit();
    if (flags & (1024 | 2048)) {
      this.importsStack.pop();
    }
    return flags;
  }
  hasImport(name, allowShadow) {
    const len = this.importsStack.length;
    if (this.importsStack[len - 1].has(name)) {
      return true;
    }
    if (!allowShadow && len > 1) {
      for (let i = 0; i < len - 1; i++) {
        if (this.importsStack[i].has(name)) return true;
      }
    }
    return false;
  }
  declareName(name, bindingType, loc) {
    const scope = this.currentScope();
    if (bindingType & 4096) {
      if (this.hasImport(name, true)) {
        this.parser.raise(Errors.VarRedeclaration, loc, {
          identifierName: name
        });
      }
      this.importsStack[this.importsStack.length - 1].add(name);
      this.maybeExportDefined(scope, name);
      return;
    }
    let type = scope.tsNames.get(name) || 0;
    if (bindingType & 1024) {
      this.maybeExportDefined(scope, name);
      scope.tsNames.set(name, type | 16);
      return;
    }
    super.declareName(name, bindingType, loc);
    if (bindingType & 2) {
      if (!(bindingType & 1)) {
        this.checkRedeclarationInScope(scope, name, bindingType, loc);
        this.maybeExportDefined(scope, name);
      }
      type = type | 1;
    }
    if (bindingType & 256) {
      type = type | 2;
    }
    if (bindingType & 512) {
      type = type | 4;
    }
    if (bindingType & 128) {
      type = type | 8;
    }
    if (type) scope.tsNames.set(name, type);
  }
  isRedeclaredInScope(scope, name, bindingType) {
    const type = scope.tsNames.get(name);
    if ((type & 2) > 0) {
      if (bindingType & 256) {
        const isConst = (bindingType & 512) > 0;
        const wasConst = (type & 4) > 0;
        return isConst !== wasConst;
      }
      return true;
    }
    if (bindingType & 128 && (type & 8) > 0) {
      if (scope.names.get(name) & 2) {
        return !!(bindingType & 1);
      } else {
        return false;
      }
    }
    if (bindingType & 2 && (type & 1) > 0) {
      return true;
    }
    return super.isRedeclaredInScope(scope, name, bindingType);
  }
  checkLocalExport(id) {
    const {
      name
    } = id;
    if (this.hasImport(name)) return;
    const len = this.scopeStack.length;
    for (let i = len - 1; i >= 0; i--) {
      const scope = this.scopeStack[i];
      const type = scope.tsNames.get(name);
      if ((type & 1) > 0 || (type & 16) > 0) {
        return;
      }
    }
    super.checkLocalExport(id);
  }
};
var BaseParser = class {
  sawUnambiguousESM = false;
  ambiguousScriptDifferentAst = false;
  classHeritageStart = -1;
  noArrowAt = /* @__PURE__ */ new Set();
  sourceToOffsetPos(sourcePos) {
    return sourcePos + this.startIndex;
  }
  offsetToSourcePos(offsetPos) {
    return offsetPos - this.startIndex;
  }
  hasPlugin(pluginConfig) {
    if (typeof pluginConfig === "string") {
      return this.plugins.has(pluginConfig);
    } else {
      const [pluginName, pluginOptions] = pluginConfig;
      if (!this.hasPlugin(pluginName)) {
        return false;
      }
      const actualOptions = this.plugins.get(pluginName);
      for (const key of Object.keys(pluginOptions)) {
        if (actualOptions?.[key] !== pluginOptions[key]) {
          return false;
        }
      }
      return true;
    }
  }
  getPluginOption(plugin, name) {
    return this.plugins.get(plugin)?.[name];
  }
};
function setTrailingComments(node, comments) {
  if (node.trailingComments === void 0) {
    node.trailingComments = comments;
  } else {
    node.trailingComments.unshift(...comments);
  }
}
function setLeadingComments(node, comments) {
  if (node.leadingComments === void 0) {
    node.leadingComments = comments;
  } else {
    node.leadingComments.unshift(...comments);
  }
}
function setInnerComments(node, comments) {
  if (node.innerComments === void 0) {
    node.innerComments = comments;
  } else {
    node.innerComments.unshift(...comments);
  }
}
function adjustInnerComments(node, elements, commentWS) {
  let lastElement = null;
  let i = elements.length;
  while (lastElement === null && i > 0) {
    lastElement = elements[--i];
  }
  if (lastElement === null || lastElement.start > commentWS.start) {
    setInnerComments(node, commentWS.comments);
  } else {
    setTrailingComments(lastElement, commentWS.comments);
  }
}
var CommentsParser = class extends BaseParser {
  addComment(comment) {
    if (this.filename) comment.loc.filename = this.filename;
    const {
      commentsLen
    } = this.state;
    if (this.comments.length !== commentsLen) {
      this.comments.length = commentsLen;
    }
    this.comments.push(comment);
    this.state.commentsLen++;
  }
  processComment(node) {
    const {
      commentStack
    } = this.state;
    const commentStackLength = commentStack.length;
    if (commentStackLength === 0) return;
    let i = commentStackLength - 1;
    const lastCommentWS = commentStack[i];
    if (lastCommentWS.start === node.end) {
      lastCommentWS.leadingNode = node;
      i--;
    }
    const nodeStart = node.start;
    for (; i >= 0; i--) {
      const commentWS = commentStack[i];
      const commentEnd = commentWS.end;
      if (commentEnd > nodeStart) {
        commentWS.containingNode = node;
        this.finalizeComment(commentWS);
        commentStack.splice(i, 1);
      } else {
        if (commentEnd === nodeStart) {
          commentWS.trailingNode = node;
        }
        break;
      }
    }
  }
  finalizeComment(commentWS) {
    const {
      comments
    } = commentWS;
    if (commentWS.leadingNode !== null || commentWS.trailingNode !== null) {
      if (commentWS.leadingNode !== null) {
        setTrailingComments(commentWS.leadingNode, comments);
      }
      if (commentWS.trailingNode !== null) {
        setLeadingComments(commentWS.trailingNode, comments);
      }
    } else {
      const node = commentWS.containingNode;
      const commentStart = commentWS.start;
      if (this.input.charCodeAt(this.offsetToSourcePos(commentStart) - 1) === 44) {
        switch (node.type) {
          case "ObjectExpression":
          case "ObjectPattern":
            adjustInnerComments(node, node.properties, commentWS);
            break;
          case "CallExpression":
          case "NewExpression":
          case "OptionalCallExpression":
            adjustInnerComments(node, node.arguments, commentWS);
            break;
          case "ImportExpression":
            adjustInnerComments(node, [node.source, node.options ?? null], commentWS);
            break;
          case "FunctionDeclaration":
          case "FunctionExpression":
          case "ArrowFunctionExpression":
          case "ObjectMethod":
          case "ClassMethod":
          case "ClassPrivateMethod":
          case "TSTypeParameterDeclaration":
            adjustInnerComments(node, node.params, commentWS);
            break;
          case "ArrayExpression":
          case "ArrayPattern":
            adjustInnerComments(node, node.elements, commentWS);
            break;
          case "ExportNamedDeclaration":
          case "ImportDeclaration":
            adjustInnerComments(node, node.specifiers, commentWS);
            break;
          case "ImportNamespaceSpecifier":
          case "ExportNamespaceSpecifier":
            adjustInnerComments(node, node.exportsFilter ?? [], commentWS);
            break;
          case "TSEnumBody":
            adjustInnerComments(node, node.members, commentWS);
            break;
          case "TSInterfaceBody":
            adjustInnerComments(node, node.body, commentWS);
            break;
          default: {
            setInnerComments(node, comments);
          }
        }
      } else {
        setInnerComments(node, comments);
      }
    }
  }
  finalizeRemainingComments() {
    const {
      commentStack
    } = this.state;
    for (let i = commentStack.length - 1; i >= 0; i--) {
      this.finalizeComment(commentStack[i]);
    }
    this.state.commentStack = [];
  }
  resetPreviousNodeTrailingComments(node) {
    const {
      commentStack
    } = this.state;
    const {
      length
    } = commentStack;
    if (length === 0) return;
    const commentWS = commentStack[length - 1];
    if (commentWS.leadingNode === node) {
      commentWS.leadingNode = null;
    }
  }
  replaceNodeInPendingComments(oldNode, newNode) {
    for (const commentWS of this.state.commentStack) {
      if (commentWS.leadingNode === oldNode) commentWS.leadingNode = newNode;
      if (commentWS.trailingNode === oldNode) commentWS.trailingNode = newNode;
    }
  }
  takeSurroundingComments(node, start, end) {
    const {
      commentStack
    } = this.state;
    const commentStackLength = commentStack.length;
    if (commentStackLength === 0) return;
    let i = commentStackLength - 1;
    for (; i >= 0; i--) {
      const commentWS = commentStack[i];
      const commentEnd = commentWS.end;
      const commentStart = commentWS.start;
      if (commentStart === end) {
        commentWS.leadingNode = node;
      } else if (commentEnd === start) {
        commentWS.trailingNode = node;
      } else if (commentEnd < start) {
        break;
      }
    }
  }
};
var State = class _State {
  flags = 1024;
  get strict() {
    return (this.flags & 1) > 0;
  }
  set strict(v) {
    if (v) this.flags |= 1;
    else this.flags &= -2;
  }
  startIndex;
  curLine;
  lineStart;
  startLoc;
  endLoc;
  init({
    strictMode,
    sourceType,
    startIndex,
    startLine,
    startColumn
  }) {
    this.strict = strictMode === false ? false : strictMode === true ? true : sourceType === "module";
    this.startIndex = startIndex;
    this.curLine = startLine;
    this.lineStart = -startColumn;
    this.startLoc = this.endLoc = new Position(startLine, startColumn, startIndex);
  }
  errors = [];
  noArrowParamsConversionAt = [];
  tsArrowReturnTypeRestrictionAt = -1;
  regExpAllowedAt = -1;
  get canStartArrow() {
    return (this.flags & 2) > 0;
  }
  set canStartArrow(v) {
    if (v) this.flags |= 2;
    else this.flags &= -3;
  }
  get inType() {
    return (this.flags & 4) > 0;
  }
  set inType(v) {
    if (v) this.flags |= 4;
    else this.flags &= -5;
  }
  get noAnonFunctionType() {
    return (this.flags & 8) > 0;
  }
  set noAnonFunctionType(v) {
    if (v) this.flags |= 8;
    else this.flags &= -9;
  }
  get hasFlowComment() {
    return (this.flags & 16) > 0;
  }
  set hasFlowComment(v) {
    if (v) this.flags |= 16;
    else this.flags &= -17;
  }
  get isAmbientContext() {
    return (this.flags & 32) > 0;
  }
  set isAmbientContext(v) {
    if (v) this.flags |= 32;
    else this.flags &= -33;
  }
  get inAbstractClass() {
    return (this.flags & 64) > 0;
  }
  set inAbstractClass(v) {
    if (v) this.flags |= 64;
    else this.flags &= -65;
  }
  get inDisallowConditionalTypesContext() {
    return (this.flags & 128) > 0;
  }
  set inDisallowConditionalTypesContext(v) {
    if (v) this.flags |= 128;
    else this.flags &= -129;
  }
  get inHackPipelineBody() {
    return (this.flags & 256) > 0;
  }
  set inHackPipelineBody(v) {
    if (v) this.flags |= 256;
    else this.flags &= -257;
  }
  get seenTopicReference() {
    return (this.flags & 512) > 0;
  }
  set seenTopicReference(v) {
    if (v) this.flags |= 512;
    else this.flags &= -513;
  }
  labels = [];
  commentsLen = 0;
  commentStack = [];
  pos = 0;
  type = 138;
  value = null;
  start = 0;
  end = 0;
  lastTokEndLoc = null;
  lastTokStartLoc = null;
  context = [types.brace];
  get canStartJSXElement() {
    return (this.flags & 1024) > 0;
  }
  set canStartJSXElement(v) {
    if (v) this.flags |= 1024;
    else this.flags &= -1025;
  }
  get containsEsc() {
    return (this.flags & 2048) > 0;
  }
  set containsEsc(v) {
    if (v) this.flags |= 2048;
    else this.flags &= -2049;
  }
  firstInvalidTemplateEscapePos = null;
  get hasTopLevelAwait() {
    return (this.flags & 4096) > 0;
  }
  set hasTopLevelAwait(v) {
    if (v) this.flags |= 4096;
    else this.flags &= -4097;
  }
  get tsArrowReturnTypeAllowed() {
    return (this.flags & 8192) > 0;
  }
  set tsArrowReturnTypeAllowed(v) {
    if (v) this.flags |= 8192;
    else this.flags &= -8193;
  }
  get tsGenericArrowParams() {
    return (this.flags & 16384) > 0;
  }
  set tsGenericArrowParams(v) {
    if (v) this.flags |= 16384;
    else this.flags &= -16385;
  }
  strictErrors = /* @__PURE__ */ new Map();
  tokensLength = 0;
  curPosition() {
    return new Position(this.curLine, this.pos - this.lineStart, this.pos + this.startIndex);
  }
  clone() {
    const state = new _State();
    state.flags = this.flags;
    state.startIndex = this.startIndex;
    state.curLine = this.curLine;
    state.lineStart = this.lineStart;
    state.startLoc = this.startLoc;
    state.endLoc = this.endLoc;
    state.errors = this.errors.slice();
    state.noArrowParamsConversionAt = this.noArrowParamsConversionAt.slice();
    state.tsArrowReturnTypeRestrictionAt = this.tsArrowReturnTypeRestrictionAt;
    state.regExpAllowedAt = this.regExpAllowedAt;
    state.labels = this.labels.slice();
    state.commentsLen = this.commentsLen;
    state.commentStack = this.commentStack.slice();
    state.pos = this.pos;
    state.type = this.type;
    state.value = this.value;
    state.start = this.start;
    state.end = this.end;
    state.lastTokEndLoc = this.lastTokEndLoc;
    state.lastTokStartLoc = this.lastTokStartLoc;
    state.context = this.context.slice();
    state.firstInvalidTemplateEscapePos = this.firstInvalidTemplateEscapePos;
    state.strictErrors = this.strictErrors;
    state.tokensLength = this.tokensLength;
    return state;
  }
};
var _isDigit = function isDigit(code2) {
  return code2 >= 48 && code2 <= 57;
};
var forbiddenNumericSeparatorSiblings = {
  decBinOct: /* @__PURE__ */ new Set([46, 66, 69, 79, 95, 98, 101, 111, 43, 45]),
  hex: /* @__PURE__ */ new Set([46, 88, 95, 120])
};
var isAllowedNumericSeparatorSibling = {
  bin: (ch) => ch === 48 || ch === 49,
  oct: (ch) => ch >= 48 && ch <= 55,
  dec: (ch) => ch >= 48 && ch <= 57,
  hex: (ch) => ch >= 48 && ch <= 57 || ch >= 65 && ch <= 70 || ch >= 97 && ch <= 102
};
function readStringContents(type, input, pos, lineStart, curLine, errors) {
  const initialPos = pos;
  const initialLineStart = lineStart;
  const initialCurLine = curLine;
  let out = "";
  let firstInvalidLoc = null;
  let chunkStart = pos;
  const {
    length
  } = input;
  for (; ; ) {
    if (pos >= length) {
      errors.unterminated(initialPos, initialLineStart, initialCurLine);
      out += input.slice(chunkStart, pos);
      break;
    }
    const ch = input.charCodeAt(pos);
    if (isStringEnd(type, ch, input, pos)) {
      out += input.slice(chunkStart, pos);
      break;
    }
    if (ch === 92) {
      out += input.slice(chunkStart, pos);
      const res = readEscapedChar(input, pos, lineStart, curLine, type === "template", errors);
      if (res.ch === null && !firstInvalidLoc) {
        firstInvalidLoc = {
          pos,
          lineStart,
          curLine
        };
      } else {
        out += res.ch;
      }
      ({
        pos,
        lineStart,
        curLine
      } = res);
      chunkStart = pos;
    } else if (ch === 8232 || ch === 8233) {
      ++pos;
      ++curLine;
      lineStart = pos;
    } else if (ch === 10 || ch === 13) {
      if (type === "template") {
        out += input.slice(chunkStart, pos) + "\n";
        ++pos;
        if (ch === 13 && input.charCodeAt(pos) === 10) {
          ++pos;
        }
        ++curLine;
        chunkStart = lineStart = pos;
      } else {
        errors.unterminated(initialPos, initialLineStart, initialCurLine);
      }
    } else {
      ++pos;
    }
  }
  return {
    pos,
    str: out,
    firstInvalidLoc,
    lineStart,
    curLine
  };
}
function isStringEnd(type, ch, input, pos) {
  if (type === "template") {
    return ch === 96 || ch === 36 && input.charCodeAt(pos + 1) === 123;
  }
  return ch === (type === "double" ? 34 : 39);
}
function readEscapedChar(input, pos, lineStart, curLine, inTemplate, errors) {
  const throwOnInvalid = !inTemplate;
  pos++;
  const res = (ch2) => ({
    pos,
    ch: ch2,
    lineStart,
    curLine
  });
  const ch = input.charCodeAt(pos++);
  switch (ch) {
    case 110:
      return res("\n");
    case 114:
      return res("\r");
    case 120: {
      let code2;
      ({
        code: code2,
        pos
      } = readHexChar(input, pos, lineStart, curLine, 2, false, throwOnInvalid, errors));
      return res(code2 === null ? null : String.fromCharCode(code2));
    }
    case 117: {
      let code2;
      ({
        code: code2,
        pos
      } = readCodePoint(input, pos, lineStart, curLine, throwOnInvalid, errors));
      return res(code2 === null ? null : String.fromCodePoint(code2));
    }
    case 116:
      return res("	");
    case 98:
      return res("\b");
    case 118:
      return res("\v");
    case 102:
      return res("\f");
    case 13:
      if (input.charCodeAt(pos) === 10) {
        ++pos;
      }
    case 10:
      lineStart = pos;
      ++curLine;
    case 8232:
    case 8233:
      return res("");
    case 56:
    case 57:
      if (inTemplate) {
        return res(null);
      } else {
        errors.strictNumericEscape(pos - 1, lineStart, curLine);
      }
    default:
      if (ch >= 48 && ch <= 55) {
        const startPos = pos - 1;
        const match = /^[0-7]+/.exec(input.slice(startPos, pos + 2));
        let octalStr = match[0];
        let octal = parseInt(octalStr, 8);
        if (octal > 255) {
          octalStr = octalStr.slice(0, -1);
          octal = parseInt(octalStr, 8);
        }
        pos += octalStr.length - 1;
        const next = input.charCodeAt(pos);
        if (octalStr !== "0" || next === 56 || next === 57) {
          if (inTemplate) {
            return res(null);
          } else {
            errors.strictNumericEscape(startPos, lineStart, curLine);
          }
        }
        return res(String.fromCharCode(octal));
      }
      return res(String.fromCharCode(ch));
  }
}
function readHexChar(input, pos, lineStart, curLine, len, forceLen, throwOnInvalid, errors) {
  const initialPos = pos;
  let n;
  ({
    n,
    pos
  } = readInt(input, pos, lineStart, curLine, 16, len, forceLen, false, errors, !throwOnInvalid));
  if (n === null) {
    if (throwOnInvalid) {
      errors.invalidEscapeSequence(initialPos, lineStart, curLine);
    } else {
      pos = initialPos - 1;
    }
  }
  return {
    code: n,
    pos
  };
}
function readInt(input, pos, lineStart, curLine, radix, len, forceLen, allowNumSeparator, errors, bailOnError) {
  const start = pos;
  const forbiddenSiblings = radix === 16 ? forbiddenNumericSeparatorSiblings.hex : forbiddenNumericSeparatorSiblings.decBinOct;
  const isAllowedSibling = radix === 16 ? isAllowedNumericSeparatorSibling.hex : radix === 10 ? isAllowedNumericSeparatorSibling.dec : radix === 8 ? isAllowedNumericSeparatorSibling.oct : isAllowedNumericSeparatorSibling.bin;
  let invalid = false;
  let total = 0;
  for (let i = 0, e = len == null ? Infinity : len; i < e; ++i) {
    const code2 = input.charCodeAt(pos);
    let val;
    if (code2 === 95 && allowNumSeparator !== "bail") {
      const prev = input.charCodeAt(pos - 1);
      const next = input.charCodeAt(pos + 1);
      if (!allowNumSeparator) {
        if (bailOnError) return {
          n: null,
          pos
        };
        errors.numericSeparatorInEscapeSequence(pos, lineStart, curLine);
      } else if (Number.isNaN(next) || !isAllowedSibling(next) || forbiddenSiblings.has(prev)) {
        if (bailOnError) return {
          n: null,
          pos
        };
        errors.unexpectedNumericSeparator(pos, lineStart, curLine);
      }
      ++pos;
      continue;
    }
    if (code2 >= 97) {
      val = code2 - 97 + 10;
    } else if (code2 >= 65) {
      val = code2 - 65 + 10;
    } else if (_isDigit(code2)) {
      val = code2 - 48;
    } else {
      val = Infinity;
    }
    if (val >= radix) {
      if (val <= 9) {
        if (bailOnError) return {
          n: null,
          pos
        };
        errors.invalidDigit(pos, lineStart, curLine, radix);
        val = 0;
      } else if (forceLen) {
        val = 0;
        invalid = true;
      } else {
        break;
      }
    }
    ++pos;
    total = total * radix + val;
  }
  if (pos === start || len != null && pos - start !== len || invalid) {
    return {
      n: null,
      pos
    };
  }
  return {
    n: total,
    pos
  };
}
function readCodePoint(input, pos, lineStart, curLine, throwOnInvalid, errors) {
  const ch = input.charCodeAt(pos);
  let code2;
  if (ch === 123) {
    ++pos;
    const rightCurlyBracePos = input.indexOf("}", pos);
    if (rightCurlyBracePos === -1) {
      if (throwOnInvalid) {
        errors.invalidEscapeSequence(pos, lineStart, curLine);
      }
      return {
        code: null,
        pos
      };
    }
    ({
      code: code2,
      pos
    } = readHexChar(input, pos, lineStart, curLine, rightCurlyBracePos - pos, true, throwOnInvalid, errors));
    ++pos;
    if (code2 !== null && code2 > 1114111) {
      if (throwOnInvalid) {
        errors.invalidCodePoint(pos, lineStart, curLine);
      }
      return {
        code: null,
        pos
      };
    }
  } else {
    ({
      code: code2,
      pos
    } = readHexChar(input, pos, lineStart, curLine, 4, false, throwOnInvalid, errors));
  }
  return {
    code: code2,
    pos
  };
}
function buildPosition(pos, lineStart, curLine) {
  return new Position(curLine, pos - lineStart, pos);
}
var VALID_REGEX_FLAGS = /* @__PURE__ */ new Set([103, 109, 115, 105, 121, 117, 100, 118]);
var Token = class {
  constructor(state) {
    const startIndex = state.startIndex || 0;
    this.type = state.type;
    this.value = state.value;
    this.start = startIndex + state.start;
    this.end = startIndex + state.end;
    this.loc = new SourceLocation(state.startLoc, state.endLoc);
  }
};
var locDataCache;
var asciiIdentifierChar = new Uint8Array(128);
for (let i = 0; i < 128; i++) {
  asciiIdentifierChar[i] = isIdentifierChar(i) ? 1 : 0;
}
var keywordBuckets = [];
var maxKeywordLength = 0;
keywords$1.forEach((type, word) => {
  const index = word.length << 7 | word.charCodeAt(0);
  (keywordBuckets[index] ??= []).push(word, type);
  if (word.length > maxKeywordLength) maxKeywordLength = word.length;
});
function lookupKeyword(word, firstCode) {
  const {
    length
  } = word;
  if (length > maxKeywordLength || firstCode >= 128) return void 0;
  const bucket = keywordBuckets[length << 7 | firstCode];
  if (bucket !== void 0) {
    for (let i = 0; i < bucket.length; i += 2) {
      if (bucket[i] === word) return bucket[i + 1];
    }
  }
  return void 0;
}
var Tokenizer = class extends CommentsParser {
  isLookahead;
  tokens = [];
  constructor(options, input) {
    super();
    this.state = new State();
    this.state.init(options);
    this.input = input;
    this.length = input.length;
    this.comments = [];
    this.isLookahead = false;
    if (!locDataCache || locDataCache.length < (this.length + 1) * 2) {
      locDataCache = new Uint32Array((this.length + 1) * 2);
    }
    this.locData = locDataCache;
  }
  setLoc(loc) {
    const dataIndex = this.offsetToSourcePos(loc.index);
    this.locData[dataIndex * 2] = loc.line;
    this.locData[dataIndex * 2 + 1] = loc.column;
  }
  getLoc(locIndex) {
    const dataIndex = this.offsetToSourcePos(locIndex);
    const loc = new Position(this.locData[dataIndex * 2], this.locData[dataIndex * 2 + 1], locIndex);
    return loc;
  }
  pushToken(token) {
    this.tokens.length = this.state.tokensLength;
    this.tokens.push(token);
    ++this.state.tokensLength;
  }
  next() {
    this.checkKeywordEscapes();
    if (this.optionFlags & 512) {
      this.pushToken(new Token(this.state));
    }
    this.state.lastTokEndLoc = this.state.endLoc;
    this.state.lastTokStartLoc = this.state.startLoc;
    this.nextToken();
  }
  eat(type) {
    if (this.match(type)) {
      this.next();
      return true;
    } else {
      return false;
    }
  }
  match(type) {
    return this.state.type === type;
  }
  createLookaheadState(state) {
    return {
      pos: state.pos,
      value: null,
      type: state.type,
      start: state.start,
      end: state.end,
      context: [this.curContext()],
      inType: state.inType,
      strict: state.strict,
      startLoc: state.startLoc,
      lastTokEndLoc: state.lastTokEndLoc,
      curLine: state.curLine,
      lineStart: state.lineStart,
      curPosition: state.curPosition
    };
  }
  lookahead() {
    const old = this.state;
    this.state = this.createLookaheadState(old);
    this.isLookahead = true;
    this.nextToken();
    this.isLookahead = false;
    const curr = this.state;
    this.state = old;
    return curr;
  }
  nextTokenStart() {
    return this.nextTokenStartSince(this.state.pos);
  }
  nextTokenStartSince(pos) {
    const skipWhiteSpaceRe = this.inModule || !(this.optionFlags & 16384) ? skipWhiteSpace : skipWhiteSpaceAnnexB;
    skipWhiteSpaceRe.lastIndex = pos;
    return skipWhiteSpaceRe.test(this.input) ? skipWhiteSpaceRe.lastIndex : pos;
  }
  lookaheadCharCode() {
    return this.lookaheadCharCodeSince(this.state.pos);
  }
  lookaheadCharCodeSince(pos) {
    return this.input.charCodeAt(this.nextTokenStartSince(pos));
  }
  nextTokenInLineStart() {
    return this.nextTokenInLineStartSince(this.state.pos);
  }
  nextTokenInLineStartSince(pos) {
    skipWhiteSpaceInLine.lastIndex = pos;
    return skipWhiteSpaceInLine.test(this.input) ? skipWhiteSpaceInLine.lastIndex : pos;
  }
  lookaheadInLineCharCode() {
    return this.input.charCodeAt(this.nextTokenInLineStart());
  }
  codePointAtPos(pos) {
    let cp = this.input.charCodeAt(pos);
    if ((cp & 64512) === 55296 && ++pos < this.input.length) {
      const trail = this.input.charCodeAt(pos);
      if ((trail & 64512) === 56320) {
        cp = 65536 + ((cp & 1023) << 10) + (trail & 1023);
      }
    }
    return cp;
  }
  setStrict(strict) {
    this.state.strict = strict;
    if (strict) {
      this.state.strictErrors.forEach(([toParseError, at]) => this.raise(toParseError, at));
      this.state.strictErrors.clear();
    }
  }
  curContext() {
    return this.state.context[this.state.context.length - 1];
  }
  nextToken() {
    this.skipSpace();
    this.state.start = this.state.pos;
    if (!this.isLookahead) this.state.startLoc = this.state.curPosition();
    if (this.state.pos >= this.length) {
      this.finishToken(138);
      return;
    }
    this.getTokenFromCode(this.codePointAtPos(this.state.pos));
  }
  skipBlockComment(commentEnd) {
    let startLoc;
    if (!this.isLookahead) startLoc = this.state.curPosition();
    const start = this.state.pos;
    const end = this.input.indexOf(commentEnd, start + 2);
    if (end === -1) {
      throw this.raise(Errors.UnterminatedComment, this.state.curPosition());
    }
    this.state.pos = end + commentEnd.length;
    lineBreakG.lastIndex = start + 2;
    while (lineBreakG.test(this.input) && lineBreakG.lastIndex <= end) {
      ++this.state.curLine;
      this.state.lineStart = lineBreakG.lastIndex;
    }
    if (this.isLookahead) return;
    const comment = {
      type: "CommentBlock",
      value: this.input.slice(start + 2, end),
      start: this.sourceToOffsetPos(start),
      end: this.sourceToOffsetPos(end + commentEnd.length),
      loc: new SourceLocation(startLoc, this.state.curPosition())
    };
    if (this.optionFlags & 512) this.pushToken(comment);
    return comment;
  }
  skipLineComment(startSkip) {
    const start = this.state.pos;
    let startLoc;
    if (!this.isLookahead) startLoc = this.state.curPosition();
    let ch = this.input.charCodeAt(this.state.pos += startSkip);
    if (this.state.pos < this.length) {
      while (!isNewLine(ch) && ++this.state.pos < this.length) {
        ch = this.input.charCodeAt(this.state.pos);
      }
    }
    if (this.isLookahead) return;
    const end = this.state.pos;
    const value = this.input.slice(start + startSkip, end);
    const comment = {
      type: "CommentLine",
      value,
      start: this.sourceToOffsetPos(start),
      end: this.sourceToOffsetPos(end),
      loc: new SourceLocation(startLoc, this.state.curPosition())
    };
    if (this.optionFlags & 512) this.pushToken(comment);
    return comment;
  }
  skipSpace() {
    const spaceStart = this.state.pos;
    const attachComment = (this.optionFlags & 8192) > 0;
    let comments;
    const {
      input,
      length
    } = this;
    let pos = spaceStart;
    loop: while (pos < length) {
      const ch = input.charCodeAt(pos);
      switch (ch) {
        case 32:
        case 160:
        case 9:
          ++pos;
          break;
        case 13:
          if (input.charCodeAt(pos + 1) === 10) {
            ++pos;
          }
        case 10:
        case 8232:
        case 8233:
          ++pos;
          ++this.state.curLine;
          this.state.lineStart = pos;
          break;
        case 47:
          switch (input.charCodeAt(pos + 1)) {
            case 42: {
              this.state.pos = pos;
              const comment = this.skipBlockComment("*/");
              pos = this.state.pos;
              if (comment !== void 0) {
                this.addComment(comment);
                if (attachComment) {
                  (comments ??= []).push(comment);
                }
              }
              break;
            }
            case 47: {
              this.state.pos = pos;
              const comment = this.skipLineComment(2);
              pos = this.state.pos;
              if (comment !== void 0) {
                this.addComment(comment);
                if (attachComment) {
                  (comments ??= []).push(comment);
                }
              }
              break;
            }
            default:
              break loop;
          }
          break;
        default:
          if (isWhitespace(ch)) {
            ++pos;
          } else if (ch === 45 && !this.inModule && this.optionFlags & 16384) {
            if (input.charCodeAt(pos + 1) === 45 && input.charCodeAt(pos + 2) === 62 && (spaceStart === 0 || this.state.lineStart > spaceStart)) {
              this.state.pos = pos;
              const comment = this.skipLineComment(3);
              pos = this.state.pos;
              if (comment !== void 0) {
                this.addComment(comment);
                if (attachComment) {
                  (comments ??= []).push(comment);
                }
              }
            } else {
              break loop;
            }
          } else if (ch === 60 && !this.inModule && this.optionFlags & 16384) {
            if (input.charCodeAt(pos + 1) === 33 && input.charCodeAt(pos + 2) === 45 && input.charCodeAt(pos + 3) === 45) {
              this.state.pos = pos;
              const comment = this.skipLineComment(4);
              pos = this.state.pos;
              if (comment !== void 0) {
                this.addComment(comment);
                if (attachComment) {
                  (comments ??= []).push(comment);
                }
              }
            } else {
              break loop;
            }
          } else {
            break loop;
          }
      }
    }
    this.state.pos = pos;
    if (comments?.length) {
      const end = this.state.pos;
      const commentWhitespace = {
        start: this.sourceToOffsetPos(spaceStart),
        end: this.sourceToOffsetPos(end),
        comments,
        leadingNode: null,
        trailingNode: null,
        containingNode: null
      };
      this.state.commentStack.push(commentWhitespace);
    }
  }
  finishToken(type, val) {
    this.state.end = this.state.pos;
    this.state.endLoc = this.state.curPosition();
    const prevType = this.state.type;
    this.state.type = type;
    this.state.value = val;
    if (!this.isLookahead) {
      this.updateContext(prevType);
    }
  }
  replaceToken(type) {
    this.state.type = type;
    this.updateContext();
  }
  readToken_numberSign() {
    if (this.state.pos === 0 && this.readToken_interpreter()) {
      return;
    }
    const nextPos = this.state.pos + 1;
    const next = this.codePointAtPos(nextPos);
    if (next >= 48 && next <= 57) {
      throw this.raise(Errors.UnexpectedDigitAfterHash, this.state.curPosition());
    }
    if (isIdentifierStart(next)) {
      ++this.state.pos;
      this.finishToken(137, this.readWord1(next));
    } else if (next === 92) {
      ++this.state.pos;
      this.finishToken(137, this.readWord1());
    } else {
      this.finishOp(23, 1);
    }
  }
  readToken_dot() {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next >= 48 && next <= 57) {
      this.readNumber(true);
      return;
    }
    if (next === 46 && this.input.charCodeAt(this.state.pos + 2) === 46) {
      this.state.pos += 3;
      this.finishToken(17);
    } else {
      ++this.state.pos;
      this.finishToken(12);
    }
  }
  readToken_slash() {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next === 61) {
      this.finishOp(27, 2);
    } else {
      this.finishOp(52, 1);
    }
  }
  readToken_interpreter() {
    if (this.state.pos !== 0 || this.length < 2) return false;
    let ch = this.input.charCodeAt(this.state.pos + 1);
    if (ch !== 33) return false;
    const start = this.state.pos;
    this.state.pos += 1;
    while (!isNewLine(ch) && ++this.state.pos < this.length) {
      ch = this.input.charCodeAt(this.state.pos);
    }
    const value = this.input.slice(start + 2, this.state.pos);
    this.finishToken(24, value);
    return true;
  }
  readToken_mult_modulo(code2) {
    let type = code2 === 42 ? 51 : 50;
    let width = 1;
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (code2 === 42 && next === 42) {
      width++;
      next = this.input.charCodeAt(this.state.pos + 2);
      type = 53;
    }
    if (next === 61 && !this.state.inType) {
      width++;
      type = code2 === 37 ? 29 : 26;
    }
    this.finishOp(type, width);
  }
  readToken_pipe_amp(code2) {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next === code2) {
      if (this.input.charCodeAt(this.state.pos + 2) === 61) {
        this.finishOp(26, 3);
      } else {
        this.finishOp(code2 === 124 ? 37 : 38, 2);
      }
      return;
    }
    if (code2 === 124) {
      if (next === 62) {
        this.finishOp(35, 2);
        return;
      }
    }
    if (next === 61) {
      this.finishOp(26, 2);
      return;
    }
    this.finishOp(code2 === 124 ? 39 : 41, 1);
  }
  readToken_caret() {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next === 61 && !this.state.inType) {
      this.finishOp(28, 2);
    } else if (next === 94 && this.hasPlugin(["pipelineOperator", {
      proposal: "hack",
      topicToken: "^^"
    }])) {
      this.finishOp(33, 2);
      const lookaheadCh = this.input.codePointAt(this.state.pos);
      if (lookaheadCh === 94) {
        this.unexpected();
      }
    } else {
      this.finishOp(40, 1);
    }
  }
  readToken_atSign() {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next === 64 && this.hasPlugin(["pipelineOperator", {
      proposal: "hack",
      topicToken: "@@"
    }])) {
      this.finishOp(34, 2);
    } else {
      this.finishOp(22, 1);
    }
  }
  readToken_plus_min(code2) {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next === code2) {
      this.finishOp(30, 2);
      return;
    }
    if (next === 61) {
      this.finishOp(26, 2);
    } else {
      this.finishOp(49, 1);
    }
  }
  readToken_lt() {
    const {
      pos
    } = this.state;
    const next = this.input.charCodeAt(pos + 1);
    if (next === 60) {
      if (this.input.charCodeAt(pos + 2) === 61) {
        this.finishOp(26, 3);
        return;
      }
      this.finishOp(47, 2);
      return;
    }
    if (next === 61) {
      this.finishOp(45, 2);
      return;
    }
    this.finishOp(43, 1);
  }
  readToken_gt() {
    const {
      pos
    } = this.state;
    const next = this.input.charCodeAt(pos + 1);
    if (next === 62) {
      const size = this.input.charCodeAt(pos + 2) === 62 ? 3 : 2;
      if (this.input.charCodeAt(pos + size) === 61) {
        this.finishOp(26, size + 1);
        return;
      }
      this.finishOp(48, size);
      return;
    }
    if (next === 61) {
      this.finishOp(45, 2);
      return;
    }
    this.finishOp(44, 1);
  }
  readToken_eq_excl(code2) {
    const next = this.input.charCodeAt(this.state.pos + 1);
    if (next === 61) {
      this.finishOp(42, this.input.charCodeAt(this.state.pos + 2) === 61 ? 3 : 2);
      return;
    }
    if (code2 === 61 && next === 62) {
      this.state.pos += 2;
      this.finishToken(15);
      return;
    }
    this.finishOp(code2 === 61 ? 25 : 31, 1);
  }
  readToken_question() {
    const next = this.input.charCodeAt(this.state.pos + 1);
    const next2 = this.input.charCodeAt(this.state.pos + 2);
    if (next === 63) {
      if (next2 === 61) {
        this.finishOp(26, 3);
      } else {
        this.finishOp(36, 2);
      }
    } else if (next === 46 && !(next2 >= 48 && next2 <= 57)) {
      this.state.pos += 2;
      this.finishToken(14);
    } else {
      ++this.state.pos;
      this.finishToken(13);
    }
  }
  getTokenFromCode(code2) {
    switch (code2) {
      case 46:
        this.readToken_dot();
        return;
      case 40:
        ++this.state.pos;
        this.finishToken(6);
        return;
      case 41:
        ++this.state.pos;
        this.finishToken(7);
        return;
      case 59:
        ++this.state.pos;
        this.finishToken(9);
        return;
      case 44:
        ++this.state.pos;
        this.finishToken(8);
        return;
      case 91:
        ++this.state.pos;
        this.finishToken(0);
        return;
      case 93:
        ++this.state.pos;
        this.finishToken(1);
        return;
      case 123:
        ++this.state.pos;
        this.finishToken(2);
        return;
      case 125:
        ++this.state.pos;
        this.finishToken(4);
        return;
      case 58:
        if (this.hasPlugin("functionBind") && this.input.charCodeAt(this.state.pos + 1) === 58) {
          this.finishOp(11, 2);
        } else {
          ++this.state.pos;
          this.finishToken(10);
        }
        return;
      case 63:
        this.readToken_question();
        return;
      case 96:
        this.readTemplateToken();
        return;
      case 48: {
        const next = this.input.charCodeAt(this.state.pos + 1);
        if (next === 120 || next === 88) {
          this.readRadixNumber(16);
          return;
        }
        if (next === 111 || next === 79) {
          this.readRadixNumber(8);
          return;
        }
        if (next === 98 || next === 66) {
          this.readRadixNumber(2);
          return;
        }
      }
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        this.readNumber(false);
        return;
      case 34:
      case 39:
        this.readString(code2);
        return;
      case 47:
        this.readToken_slash();
        return;
      case 37:
      case 42:
        this.readToken_mult_modulo(code2);
        return;
      case 124:
      case 38:
        this.readToken_pipe_amp(code2);
        return;
      case 94:
        this.readToken_caret();
        return;
      case 43:
      case 45:
        this.readToken_plus_min(code2);
        return;
      case 60:
        this.readToken_lt();
        return;
      case 62:
        this.readToken_gt();
        return;
      case 61:
      case 33:
        this.readToken_eq_excl(code2);
        return;
      case 126:
        this.finishOp(32, 1);
        return;
      case 64:
        this.readToken_atSign();
        return;
      case 35:
        this.readToken_numberSign();
        return;
      case 92:
        this.readWord();
        return;
      default:
        if (isIdentifierStart(code2)) {
          this.readWord(code2);
          return;
        }
    }
    throw this.raise(Errors.InvalidOrUnexpectedToken, this.state.curPosition(), {
      unexpected: String.fromCodePoint(code2)
    });
  }
  finishOp(type, size) {
    const str = this.input.slice(this.state.pos, this.state.pos + size);
    this.state.pos += size;
    this.finishToken(type, str);
  }
  readRegexp() {
    const startLoc = this.state.startLoc;
    const start = this.state.start + 1;
    let escaped, inClass;
    let {
      pos
    } = this.state;
    for (; ; ++pos) {
      if (pos >= this.length) {
        throw this.raise(Errors.UnterminatedRegExp, createPositionWithColumnOffset(startLoc, 1));
      }
      const ch = this.input.charCodeAt(pos);
      if (isNewLine(ch)) {
        throw this.raise(Errors.UnterminatedRegExp, createPositionWithColumnOffset(startLoc, 1));
      }
      if (escaped) {
        escaped = false;
      } else {
        if (ch === 91) {
          inClass = true;
        } else if (ch === 93 && inClass) {
          inClass = false;
        } else if (ch === 47 && !inClass) {
          break;
        }
        escaped = ch === 92;
      }
    }
    const content = this.input.slice(start, pos);
    ++pos;
    let mods = "";
    const nextPos = () => createPositionWithColumnOffset(startLoc, pos + 2 - start);
    while (pos < this.length) {
      const cp = this.codePointAtPos(pos);
      const char = String.fromCharCode(cp);
      if (VALID_REGEX_FLAGS.has(cp)) {
        if (cp === 118) {
          if (mods.includes("u")) {
            this.raise(Errors.IncompatibleRegExpUVFlags, nextPos());
          }
        } else if (cp === 117) {
          if (mods.includes("v")) {
            this.raise(Errors.IncompatibleRegExpUVFlags, nextPos());
          }
        }
        if (mods.includes(char)) {
          this.raise(Errors.DuplicateRegExpFlags, nextPos());
        }
      } else if (isIdentifierChar(cp) || cp === 92) {
        this.raise(Errors.MalformedRegExpFlags, nextPos());
      } else {
        break;
      }
      ++pos;
      mods += char;
    }
    this.state.pos = pos;
    this.finishToken(136, {
      pattern: content,
      flags: mods
    });
  }
  readInt(radix, len, forceLen = false, allowNumSeparator = true) {
    const {
      n,
      pos
    } = readInt(this.input, this.state.pos, this.state.lineStart, this.state.curLine, radix, len, forceLen, allowNumSeparator, this.errorHandlers_readInt, false);
    this.state.pos = pos;
    return n;
  }
  readLiteralInt(radix) {
    let pos = this.state.pos;
    let val = 0;
    let code2;
    for (; ; ) {
      code2 = this.input.charCodeAt(pos);
      let digit;
      if (code2 >= 48 && code2 <= 57) {
        digit = code2 - 48;
      } else {
        digit = (code2 | 32) - 97;
        if (digit < 0 || digit > 5) break;
        digit += 10;
      }
      if (digit >= radix) break;
      val = val * radix + digit;
      ++pos;
    }
    if (code2 === 95 || code2 >= 48 && code2 <= 57) {
      return this.readInt(radix);
    }
    if (pos === this.state.pos) return null;
    this.state.pos = pos;
    return val;
  }
  readRadixNumber(radix) {
    const start = this.state.pos;
    const startLoc = this.state.curPosition();
    this.state.pos += 2;
    let val = this.readLiteralInt(radix);
    const end = this.state.pos;
    if (val == null) {
      this.raise(Errors.InvalidDigit, createPositionWithColumnOffset(startLoc, 2), {
        radix
      });
    }
    const isBigInt = this.input.charCodeAt(this.state.pos) === 110;
    if (isBigInt) ++this.state.pos;
    if (isIdentifierStart(this.codePointAtPos(this.state.pos))) {
      throw this.raise(Errors.NumberIdentifier, this.state.curPosition());
    }
    if (isBigInt || val !== null && val > Number.MAX_SAFE_INTEGER) {
      const str = this.input.slice(start, end).replaceAll("_", "");
      if (isBigInt) {
        this.finishToken(135, str);
        return;
      }
      val = Number(radix !== 16 && this.optionFlags & 4096 ? str.replace(radix === 2 ? /[2-9]/g : /[89]/g, "0") : str);
    }
    this.finishToken(134, val);
  }
  readNumber(startsWithDot) {
    const start = this.state.pos;
    const startLoc = this.state.curPosition();
    let isFloat = false;
    let isOctal = false;
    const integerValue = startsWithDot ? 0 : this.readLiteralInt(10);
    const hasLeadingZero = this.state.pos - start >= 2 && this.input.charCodeAt(start) === 48;
    if (hasLeadingZero) {
      const integer = this.input.slice(start, this.state.pos);
      this.recordStrictModeErrors(Errors.StrictOctalLiteral, startLoc);
      if (!this.state.strict) {
        const underscorePos = integer.indexOf("_");
        if (underscorePos > 0) {
          this.raise(Errors.ZeroDigitNumericSeparator, createPositionWithColumnOffset(startLoc, underscorePos));
        }
      }
      isOctal = !/[89]/.test(integer);
    }
    let next = this.input.charCodeAt(this.state.pos);
    if (next === 46 && !isOctal) {
      ++this.state.pos;
      this.readLiteralInt(10);
      isFloat = true;
      next = this.input.charCodeAt(this.state.pos);
    }
    if ((next === 69 || next === 101) && !isOctal) {
      next = this.input.charCodeAt(++this.state.pos);
      if (next === 43 || next === 45) {
        ++this.state.pos;
      }
      if (this.readLiteralInt(10) === null) {
        this.raise(Errors.InvalidOrMissingExponent, startLoc);
      }
      isFloat = true;
      next = this.input.charCodeAt(this.state.pos);
    }
    const end = this.state.pos;
    const isBigInt = next === 110;
    if (isBigInt) {
      if (isFloat || hasLeadingZero) {
        this.raise(Errors.InvalidBigIntLiteral, startLoc);
      }
      ++this.state.pos;
    }
    if (isIdentifierStart(this.codePointAtPos(this.state.pos))) {
      throw this.raise(Errors.NumberIdentifier, this.state.curPosition());
    }
    if (!isFloat && !isBigInt && !hasLeadingZero && integerValue <= Number.MAX_SAFE_INTEGER) {
      this.finishToken(134, integerValue);
      return;
    }
    const str = this.input.slice(start, end).replaceAll("_", "");
    if (isBigInt) {
      this.finishToken(135, str);
      return;
    }
    const val = isOctal ? parseInt(str, 8) : parseFloat(str);
    this.finishToken(134, val);
  }
  readCodePoint(throwOnInvalid) {
    const {
      code: code2,
      pos
    } = readCodePoint(this.input, this.state.pos, this.state.lineStart, this.state.curLine, throwOnInvalid, this.errorHandlers_readCodePoint);
    this.state.pos = pos;
    return code2;
  }
  readString(quote) {
    const {
      str,
      pos,
      curLine,
      lineStart
    } = readStringContents(quote === 34 ? "double" : "single", this.input, this.state.pos + 1, this.state.lineStart, this.state.curLine, this.errorHandlers_readStringContents_string);
    this.state.pos = pos + 1;
    this.state.lineStart = lineStart;
    this.state.curLine = curLine;
    this.finishToken(133, str);
  }
  readTemplateContinuation() {
    if (!this.match(4)) {
      this.unexpected(null, 4);
    }
    this.state.pos--;
    this.readTemplateToken();
  }
  readTemplateToken() {
    const opening = this.input[this.state.pos];
    const {
      str,
      firstInvalidLoc,
      pos,
      curLine,
      lineStart
    } = readStringContents("template", this.input, this.state.pos + 1, this.state.lineStart, this.state.curLine, this.errorHandlers_readStringContents_template);
    this.state.pos = pos + 1;
    this.state.lineStart = lineStart;
    this.state.curLine = curLine;
    if (firstInvalidLoc) {
      this.state.firstInvalidTemplateEscapePos = new Position(firstInvalidLoc.curLine, firstInvalidLoc.pos - firstInvalidLoc.lineStart, this.sourceToOffsetPos(firstInvalidLoc.pos));
    }
    if (this.input.codePointAt(pos) === 96) {
      this.finishToken(20, firstInvalidLoc ? null : opening + str + "`");
    } else {
      this.state.pos++;
      this.finishToken(21, firstInvalidLoc ? null : opening + str + "${");
    }
  }
  recordStrictModeErrors(toParseError, at) {
    if (this.isLookahead) return;
    const index = at.index;
    if (this.state.strict && !this.state.strictErrors.has(index)) {
      this.raise(toParseError, at);
    } else {
      this.state.strictErrors.set(index, [toParseError, at]);
    }
  }
  readWord1(firstCode) {
    this.state.containsEsc = false;
    let word = "";
    const start = this.state.pos;
    let chunkStart = start;
    const {
      input,
      length
    } = this;
    let pos = start;
    if (firstCode !== void 0) {
      pos += firstCode <= 65535 ? 1 : 2;
    }
    while (pos < length) {
      let ch = input.charCodeAt(pos);
      if (ch < 128) {
        if (asciiIdentifierChar[ch] === 1) {
          ++pos;
          continue;
        }
        if (ch !== 92) break;
        this.state.containsEsc = true;
        word += input.slice(chunkStart, pos);
        this.state.pos = pos;
        const escStart = this.state.curPosition();
        const identifierCheck = pos === start ? isIdentifierStart : isIdentifierChar;
        if (input.charCodeAt(++this.state.pos) !== 117) {
          this.raise(Errors.MissingUnicodeEscape, this.state.curPosition());
          chunkStart = this.state.pos - 1;
          pos = this.state.pos;
          continue;
        }
        ++this.state.pos;
        const esc = this.readCodePoint(true);
        if (esc !== null) {
          if (!identifierCheck(esc)) {
            this.raise(Errors.EscapedCharNotAnIdentifier, escStart);
          }
          word += String.fromCodePoint(esc);
        }
        chunkStart = pos = this.state.pos;
      } else {
        if ((ch & 64512) === 55296 && pos + 1 < length) {
          const trail = input.charCodeAt(pos + 1);
          if ((trail & 64512) === 56320) {
            ch = 65536 + ((ch & 1023) << 10) + (trail & 1023);
          }
        }
        if (isIdentifierChar(ch)) {
          pos += ch <= 65535 ? 1 : 2;
        } else {
          break;
        }
      }
    }
    this.state.pos = pos;
    return word + input.slice(chunkStart, pos);
  }
  readWord(firstCode) {
    const word = this.readWord1(firstCode);
    const type = lookupKeyword(word, firstCode === void 0 ? word.charCodeAt(0) : firstCode);
    if (type !== void 0) {
      this.finishToken(type, tokenLabelName(type));
    } else {
      this.finishToken(131, word);
    }
  }
  checkKeywordEscapes() {
    const {
      type
    } = this.state;
    if (tokenIsKeyword(type) && this.state.containsEsc) {
      this.raise(Errors.InvalidEscapedReservedWord, this.state.startLoc, {
        reservedWord: tokenLabelName(type)
      });
    }
  }
  raise(toParseError, at, details = {}) {
    const loc = at instanceof Position ? at : typeof at === "number" ? this.getLoc(at) : this.optionFlags & 256 ? at.loc.start : this.getLoc(at.start);
    const pos = at instanceof Position ? loc.index : typeof at === "number" ? at : at.start;
    const error = toParseError(loc, pos, details);
    if (!(this.optionFlags & 4096)) throw error;
    if (!this.isLookahead) this.state.errors.push(error);
    return error;
  }
  raiseOverwrite(toParseError, at, details = {}) {
    const loc = at instanceof Position ? at : this.optionFlags & 256 ? at.loc.start : this.getLoc(at.start);
    const pos = at instanceof Position ? loc.index : at.start;
    const errors = this.state.errors;
    for (let i = errors.length - 1; i >= 0; i--) {
      const error = errors[i];
      if (error.pos === pos) {
        return errors[i] = toParseError(loc, pos, details);
      }
      if (error.pos < pos) break;
    }
    return this.raise(toParseError, loc, details);
  }
  updateContext(prevType) {
  }
  unexpected(loc, type) {
    throw this.raise(Errors.UnexpectedToken, loc != null ? loc : this.state.startLoc, {
      expected: type ? tokenLabelName(type) : null
    });
  }
  expectPlugin(pluginName, loc) {
    if (this.hasPlugin(pluginName)) {
      return true;
    }
    throw this.raise(Errors.MissingPlugin, loc != null ? loc : this.state.startLoc, {
      missingPlugin: [pluginName]
    });
  }
  expectOnePlugin(pluginNames) {
    if (!pluginNames.some((name) => this.hasPlugin(name))) {
      throw this.raise(Errors.MissingOneOfPlugins, this.state.startLoc, {
        missingPlugin: pluginNames
      });
    }
  }
  errorBuilder(error) {
    return (pos, lineStart, curLine) => {
      this.raise(error, buildPosition(pos, lineStart, curLine));
    };
  }
  errorHandlers_readInt = {
    invalidDigit: (pos, lineStart, curLine, radix) => {
      this.raise(Errors.InvalidDigit, buildPosition(pos, lineStart, curLine), {
        radix
      });
    },
    numericSeparatorInEscapeSequence: this.errorBuilder(Errors.NumericSeparatorInEscapeSequence),
    unexpectedNumericSeparator: this.errorBuilder(Errors.UnexpectedNumericSeparator)
  };
  errorHandlers_readCodePoint = {
    ...this.errorHandlers_readInt,
    invalidEscapeSequence: this.errorBuilder(Errors.InvalidEscapeSequence),
    invalidCodePoint: this.errorBuilder(Errors.InvalidCodePoint)
  };
  errorHandlers_readStringContents_string = {
    ...this.errorHandlers_readCodePoint,
    strictNumericEscape: (pos, lineStart, curLine) => {
      this.recordStrictModeErrors(Errors.StrictNumericEscape, buildPosition(pos, lineStart, curLine));
    },
    unterminated: (pos, lineStart, curLine) => {
      throw this.raise(Errors.UnterminatedString, buildPosition(pos - 1, lineStart, curLine));
    }
  };
  errorHandlers_readStringContents_template = {
    ...this.errorHandlers_readCodePoint,
    strictNumericEscape: this.errorBuilder(Errors.StrictNumericEscape),
    unterminated: (pos, lineStart, curLine) => {
      throw this.raise(Errors.UnterminatedTemplate, buildPosition(pos, lineStart, curLine));
    }
  };
};
var ClassScope = class {
  privateNames = /* @__PURE__ */ new Set();
  loneAccessors = /* @__PURE__ */ new Map();
  undefinedPrivateNames = /* @__PURE__ */ new Map();
};
var ClassScopeHandler = class {
  parser;
  stack = [];
  constructor(parser) {
    this.parser = parser;
  }
  current() {
    return this.stack[this.stack.length - 1];
  }
  enter() {
    this.stack.push(new ClassScope());
  }
  exit() {
    const oldClassScope = this.stack.pop();
    const current = this.current();
    for (const [name, loc] of Array.from(oldClassScope.undefinedPrivateNames)) {
      if (current) {
        if (!current.undefinedPrivateNames.has(name)) {
          current.undefinedPrivateNames.set(name, loc);
        }
      } else {
        this.parser.raise(Errors.InvalidPrivateFieldResolution, loc, {
          identifierName: name
        });
      }
    }
  }
  declarePrivateName(name, elementType, loc) {
    const {
      privateNames,
      loneAccessors,
      undefinedPrivateNames
    } = this.current();
    let redefined = privateNames.has(name);
    if (elementType & 3) {
      const accessor = redefined && loneAccessors.get(name);
      if (accessor) {
        const oldStatic = accessor & 4;
        const newStatic = elementType & 4;
        const oldKind = accessor & 3;
        const newKind = elementType & 3;
        redefined = oldKind === newKind || oldStatic !== newStatic;
        if (!redefined) loneAccessors.delete(name);
      } else if (!redefined) {
        loneAccessors.set(name, elementType);
      }
    }
    if (redefined) {
      this.parser.raise(Errors.PrivateNameRedeclaration, loc, {
        identifierName: name
      });
    }
    privateNames.add(name);
    undefinedPrivateNames.delete(name);
  }
  usePrivateName(name, loc) {
    let classScope;
    for (classScope of this.stack) {
      if (classScope.privateNames.has(name)) return;
    }
    if (classScope) {
      classScope.undefinedPrivateNames.set(name, loc);
    } else {
      this.parser.raise(Errors.InvalidPrivateFieldResolution, loc, {
        identifierName: name
      });
    }
  }
};
var ExpressionScope = class {
  constructor(type = 0) {
    this.type = type;
  }
  canBeArrowParameterDeclaration() {
    return this.type === 2 || this.type === 1;
  }
  isCertainlyParameterDeclaration() {
    return this.type === 3;
  }
  isInitializer() {
    return this.type === 4;
  }
};
var ArrowHeadParsingScope = class extends ExpressionScope {
  declarationErrors = /* @__PURE__ */ new Map();
  constructor(type) {
    super(type);
  }
  recordDeclarationError(ParsingErrorClass, index) {
    this.declarationErrors.set(index, ParsingErrorClass);
  }
  clearDeclarationError(index) {
    this.declarationErrors.delete(index);
  }
  iterateErrors(iterator) {
    this.declarationErrors.forEach(iterator);
  }
};
var ExpressionScopeHandler = class {
  parser;
  stack = [new ExpressionScope()];
  constructor(parser) {
    this.parser = parser;
  }
  enter(scope) {
    this.stack.push(scope);
  }
  exit() {
    this.stack.pop();
  }
  canBeInParameters() {
    const scope = this.stack[this.stack.length - 1];
    return scope.canBeArrowParameterDeclaration() || scope.isCertainlyParameterDeclaration();
  }
  recordParameterInitializerError(toParseError, loc) {
    const {
      stack
    } = this;
    let i = stack.length - 1;
    let scope = stack[i];
    while (!scope.isCertainlyParameterDeclaration()) {
      if (scope.canBeArrowParameterDeclaration()) {
        scope.recordDeclarationError(toParseError, loc);
      } else if (!scope.isInitializer()) {
        return;
      }
      scope = stack[--i];
    }
    this.parser.raise(toParseError, loc);
  }
  recordArrowParameterBindingError(error, node) {
    const {
      stack
    } = this;
    const scope = stack[stack.length - 1];
    const origin = node.start;
    if (scope.isCertainlyParameterDeclaration()) {
      this.parser.raise(error, origin);
    } else if (scope.canBeArrowParameterDeclaration()) {
      scope.recordDeclarationError(error, origin);
    } else {
      return;
    }
  }
  recordAsyncArrowParametersError(at) {
    const {
      stack
    } = this;
    for (let i = stack.length - 1; ; i--) {
      const scope = stack[i];
      if (scope.canBeArrowParameterDeclaration()) {
        if (scope.type === 2) {
          scope.recordDeclarationError(Errors.AwaitBindingIdentifier, at);
        }
      } else if (!scope.isInitializer()) {
        return;
      }
    }
  }
  validateAsPattern() {
    const {
      stack
    } = this;
    const currentScope = stack[stack.length - 1];
    if (!currentScope.canBeArrowParameterDeclaration()) return;
    currentScope.iterateErrors((toParseError, key) => {
      this.parser.raise(toParseError, key);
      for (let i = stack.length - 2; ; i--) {
        const scope = stack[i];
        if (scope.canBeArrowParameterDeclaration()) {
          scope.clearDeclarationError(key);
        } else if (!scope.isInitializer()) {
          break;
        }
      }
    });
  }
};
function newArrowHeadScope() {
  return new ArrowHeadParsingScope(1);
}
function newAsyncArrowScope() {
  return new ArrowHeadParsingScope(2);
}
var sharedExpressionScope = new ExpressionScope();
var parameterDeclarationScope = new ExpressionScope(3);
var initializerScope = new ExpressionScope(4);
var ProductionParameterHandler = class {
  stacks = [];
  enter(flags) {
    this.stacks.push(flags);
  }
  exit() {
    this.stacks.pop();
  }
  currentFlags() {
    return this.stacks[this.stacks.length - 1];
  }
  get hasAwait() {
    return (this.currentFlags() & 2) > 0;
  }
  get hasYield() {
    return (this.currentFlags() & 1) > 0;
  }
  get hasReturn() {
    return (this.currentFlags() & 4) > 0;
  }
  get hasIn() {
    return (this.currentFlags() & 8) > 0;
  }
  get inFSharpPipelineDirectBody() {
    return (this.currentFlags() & 16) === 0;
  }
};
function functionFlags(isAsync, isGenerator) {
  return (isAsync ? 2 : 0) | (isGenerator ? 1 : 0);
}
var UtilParser = class extends Tokenizer {
  addExtra(node, key, value, enumerable = true) {
    if (!node) return;
    let {
      extra
    } = node;
    if (extra == null) {
      extra = {};
      node.extra = extra;
    }
    if (enumerable) {
      extra[key] = value;
    } else {
      Object.defineProperty(extra, key, {
        enumerable,
        value
      });
    }
  }
  isContextual(token) {
    return this.state.type === token && !this.state.containsEsc;
  }
  isUnparsedContextual(nameStart, name) {
    if (this.input.startsWith(name, nameStart)) {
      const nextCh = this.input.charCodeAt(nameStart + name.length);
      return !(isIdentifierChar(nextCh) || nextCh === 92 || (nextCh & 64512) === 55296);
    }
    return false;
  }
  isLookaheadContextual(name) {
    const next = this.nextTokenStart();
    return this.isUnparsedContextual(next, name);
  }
  eatContextual(token) {
    if (this.isContextual(token)) {
      this.next();
      return true;
    }
    return false;
  }
  expectContextual(token, toParseError) {
    if (!this.eatContextual(token)) {
      if (toParseError != null) {
        throw this.raise(toParseError, this.state.startLoc);
      }
      this.unexpected(null, token);
    }
  }
  canInsertSemicolon() {
    return this.match(138) || this.match(4) || this.hasPrecedingLineBreak();
  }
  hasPrecedingLineBreak() {
    return hasNewLine(this.input, this.offsetToSourcePos(this.state.lastTokEndLoc.index), this.state.start);
  }
  hasFollowingLineBreak() {
    return hasNewLine(this.input, this.state.end, this.nextTokenStart());
  }
  isLineTerminator() {
    return this.eat(9) || this.canInsertSemicolon();
  }
  semicolon(allowAsi = true) {
    if (allowAsi ? this.isLineTerminator() : this.eat(9)) return;
    this.raise(Errors.MissingSemicolon, this.state.lastTokEndLoc);
  }
  expect(type, loc) {
    if (!this.eat(type)) {
      this.unexpected(loc, type);
    }
  }
  snapshotScopeStacks() {
    return {
      scopeDepth: this.scope.scopeStack.length,
      prodParamDepth: this.prodParam.stacks.length,
      classScopeDepth: this.classScope.stack.length,
      expressionScopeDepth: this.expressionScope.stack.length
    };
  }
  restoreScopeStacks(snapshot) {
    const {
      scope
    } = this;
    while (scope.scopeStack.length > snapshot.scopeDepth) scope.exit();
    this.prodParam.stacks.length = snapshot.prodParamDepth;
    this.classScope.stack.length = snapshot.classScopeDepth;
    this.expressionScope.stack.length = snapshot.expressionScopeDepth;
  }
  tryParse(fn, oldState = this.state.clone()) {
    const abortSignal = {
      node: null
    };
    const scopeStacksSnapshot = this.snapshotScopeStacks();
    try {
      const node = fn((node2 = null) => {
        abortSignal.node = node2;
        throw abortSignal;
      });
      if (this.state.errors.length > oldState.errors.length) {
        const failState = this.state;
        this.state = oldState;
        this.state.tokensLength = failState.tokensLength;
        return {
          node,
          error: failState.errors[oldState.errors.length],
          thrown: false,
          aborted: false,
          failState
        };
      }
      return {
        node,
        error: null,
        thrown: false,
        aborted: false,
        failState: null
      };
    } catch (error) {
      const failState = this.state;
      this.state = oldState;
      this.restoreScopeStacks(scopeStacksSnapshot);
      if (error instanceof SyntaxError) {
        return {
          node: null,
          error,
          thrown: true,
          aborted: false,
          failState
        };
      }
      if (error === abortSignal) {
        return {
          node: abortSignal.node,
          error: null,
          thrown: false,
          aborted: true,
          failState
        };
      }
      throw error;
    }
  }
  checkExpressionErrors(refExpressionErrors, andThrow) {
    if (!refExpressionErrors) return false;
    const {
      shorthandAssignLoc,
      doubleProtoLoc,
      privateKeyLoc,
      optionalParametersLoc,
      voidPatternLoc
    } = refExpressionErrors;
    const hasErrors = !!shorthandAssignLoc || !!doubleProtoLoc || !!optionalParametersLoc || !!privateKeyLoc || !!voidPatternLoc;
    if (!andThrow) {
      return hasErrors;
    }
    if (shorthandAssignLoc != null) {
      this.raise(Errors.InvalidCoverInitializedName, shorthandAssignLoc);
    }
    if (doubleProtoLoc != null) {
      this.raise(Errors.DuplicateProto, doubleProtoLoc);
    }
    if (privateKeyLoc != null) {
      this.raise(Errors.UnexpectedPrivateField, privateKeyLoc);
    }
    if (optionalParametersLoc != null) {
      this.unexpected(optionalParametersLoc);
    }
    if (voidPatternLoc != null) {
      this.raise(Errors.InvalidCoverDiscardElement, voidPatternLoc);
    }
  }
  isLiteralPropertyName() {
    return tokenIsLiteralPropertyName(this.state.type);
  }
  isPrivateName(node) {
    return node.type === "PrivateName";
  }
  getPrivateNameSV(node) {
    return node.id.name;
  }
  hasPropertyAsPrivateName(node) {
    return (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && this.isPrivateName(node.property);
  }
  isObjectProperty(node) {
    return node.type === "ObjectProperty";
  }
  isObjectMethod(node) {
    return node.type === "ObjectMethod";
  }
  initializeScopes(inModule = this.options.sourceType === "module") {
    const oldLabels = this.state.labels;
    this.state.labels = [];
    const oldExportedIdentifiers = this.exportedIdentifiers;
    this.exportedIdentifiers = /* @__PURE__ */ new Set();
    const oldInModule = this.inModule;
    this.inModule = inModule;
    const oldScope = this.scope;
    const ScopeHandler2 = this.getScopeHandler();
    this.scope = new ScopeHandler2(this, inModule);
    const oldProdParam = this.prodParam;
    this.prodParam = new ProductionParameterHandler();
    const oldClassScope = this.classScope;
    this.classScope = new ClassScopeHandler(this);
    const oldExpressionScope = this.expressionScope;
    this.expressionScope = new ExpressionScopeHandler(this);
    return () => {
      this.state.labels = oldLabels;
      this.exportedIdentifiers = oldExportedIdentifiers;
      this.inModule = oldInModule;
      this.scope = oldScope;
      this.prodParam = oldProdParam;
      this.classScope = oldClassScope;
      this.expressionScope = oldExpressionScope;
    };
  }
  enterInitialScopes() {
    let paramFlags = 0;
    if (this.inModule || this.optionFlags & 1) {
      paramFlags |= 2;
    }
    if (this.optionFlags & 32) {
      paramFlags |= 1;
    }
    const isCommonJS = !this.inModule && this.options.sourceType === "commonjs";
    if (isCommonJS || this.optionFlags & 2) {
      paramFlags |= 4;
    }
    this.prodParam.enter(paramFlags);
    let scopeFlags = isCommonJS ? 514 : 1;
    if (this.optionFlags & 4) {
      scopeFlags |= 512;
    }
    if (this.optionFlags & 16) {
      scopeFlags |= 16 | 32;
    }
    this.scope.enter(scopeFlags);
  }
  checkDestructuringPrivate(refExpressionErrors) {
    const {
      privateKeyLoc
    } = refExpressionErrors;
    if (privateKeyLoc !== null) {
      this.expectPlugin("destructuringPrivate", privateKeyLoc);
    }
  }
};
var ExpressionErrors = class {
  shorthandAssignLoc = null;
  doubleProtoLoc = null;
  privateKeyLoc = null;
  optionalParametersLoc = null;
  voidPatternLoc = null;
};
var Node = class {
  constructor(optionFlags, filename, pos, loc) {
    this.start = pos;
    this.end = 0;
    if (loc !== void 0) this.loc = new SourceLocation(loc);
    if (optionFlags & 128) this.range = [pos, 0];
    if (loc !== void 0 && filename) {
      this.loc.filename = filename;
    }
  }
  type = "";
};
var NodePrototype = Node.prototype;
var NodeUtils = class extends UtilParser {
  createPosition(loc) {
    return loc;
  }
  startNode() {
    return this.startNodeAt(this.state.startLoc);
  }
  startNodeAt(loc) {
    this.setLoc(loc);
    const {
      optionFlags,
      filename
    } = this;
    if (!(optionFlags & 256)) {
      return new Node(optionFlags, filename, loc.index);
    }
    return new Node(optionFlags, filename, loc.index, this.createPosition(loc));
  }
  startNodeAtNode(type) {
    const {
      optionFlags,
      filename
    } = this;
    if (!(optionFlags & 256)) {
      return new Node(optionFlags, filename, type.start);
    }
    return new Node(optionFlags, filename, type.start, type.loc.start);
  }
  finishNode(node, type) {
    return this.finishNodeAt(node, type, this.state.lastTokEndLoc);
  }
  finishNodeAt(node, type, endLoc) {
    node.type = type;
    node.end = endLoc.index;
    const {
      optionFlags
    } = this;
    if (optionFlags & 256) {
      node.loc.end = this.createPosition(endLoc);
    }
    if (optionFlags & 128) node.range[1] = endLoc.index;
    if (optionFlags & 8192) this.processComment(node);
    return node;
  }
  finishNodeAtNode(node, type, endNode) {
    node.type = type;
    node.end = endNode.end;
    const {
      optionFlags
    } = this;
    if (optionFlags & 256) {
      node.loc.end = endNode.loc.end;
    }
    if (optionFlags & 128) node.range[1] = node.end;
    if (optionFlags & 8192) this.processComment(node);
    return node;
  }
  resetStartLocation(node, startLoc) {
    node.start = startLoc.index;
    const {
      optionFlags
    } = this;
    if (optionFlags & 256) {
      node.loc.start = this.createPosition(startLoc);
    }
    if (optionFlags & 128) node.range[0] = startLoc.index;
  }
  resetEndLocation(node, endLoc = this.state.lastTokEndLoc) {
    node.end = endLoc.index;
    const {
      optionFlags
    } = this;
    if (optionFlags & 256) {
      node.loc.end = this.createPosition(endLoc);
    }
    if (optionFlags & 128) node.range[1] = endLoc.index;
  }
  resetStartLocationFromNode(node, locationNode) {
    node.start = locationNode.start;
    const {
      optionFlags
    } = this;
    if (optionFlags & 256) {
      node.loc.start = locationNode.loc.start;
    }
    if (optionFlags & 128) node.range[0] = locationNode.start;
  }
  resetEndLocationFromNode(node, locationNode) {
    node.end = locationNode.end;
    const {
      optionFlags
    } = this;
    if (optionFlags & 256) {
      node.loc.end = locationNode.loc.end;
    }
    if (optionFlags & 128) node.range[1] = locationNode.end;
  }
  castNodeTo(node, type) {
    node.type = type;
    return node;
  }
  cloneIdentifier(node) {
    const {
      type,
      start,
      end,
      loc,
      range,
      name
    } = node;
    const cloned = Object.create(NodePrototype);
    cloned.type = type;
    cloned.start = start;
    cloned.end = end;
    cloned.loc = loc;
    cloned.range = range;
    cloned.name = name;
    if (node.extra) cloned.extra = node.extra;
    return cloned;
  }
  cloneStringLiteral(node) {
    const {
      type,
      start,
      end,
      loc,
      range,
      extra
    } = node;
    const cloned = Object.create(NodePrototype);
    cloned.type = type;
    cloned.start = start;
    cloned.end = end;
    cloned.loc = loc;
    cloned.range = range;
    cloned.extra = extra;
    cloned.value = node.value;
    return cloned;
  }
};
var unwrapParenthesizedExpression = (node) => {
  return node.type === "ParenthesizedExpression" ? unwrapParenthesizedExpression(node.expression) : node;
};
var LValParser = class extends NodeUtils {
  raiseOnce(toParseError, node) {
    const {
      errors
    } = this.state;
    const length = errors.length;
    const error = this.raise(toParseError, node);
    if (errors.length === length) return;
    for (let i = length - 1; i >= 0; i--) {
      if (errors[i].pos === error.pos && errors[i].reasonCode === error.reasonCode) {
        errors.pop();
        return;
      }
    }
  }
  toAssignable(node, isLHS = false) {
    let parenthesized = void 0;
    if (node.type === "ParenthesizedExpression" || node.extra?.parenthesized) {
      parenthesized = unwrapParenthesizedExpression(node);
      if (isLHS) {
        if (parenthesized.type === "Identifier") {
          this.expressionScope.recordArrowParameterBindingError(Errors.InvalidParenthesizedAssignment, node);
        } else if (parenthesized.type !== "CallExpression" && parenthesized.type !== "MemberExpression" && !this.isOptionalMemberExpression(parenthesized)) {
          this.raiseOnce(Errors.InvalidParenthesizedAssignment, node);
        }
      } else {
        this.raiseOnce(Errors.InvalidParenthesizedAssignment, node);
      }
    }
    switch (node.type) {
      case "Identifier":
      case "ObjectPattern":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "RestElement":
      case "VoidPattern":
        break;
      case "ObjectExpression":
        this.castNodeTo(node, "ObjectPattern");
        for (let i = 0, length = node.properties.length, last = length - 1; i < length; i++) {
          const prop = node.properties[i];
          const isLast = i === last;
          this.toAssignableObjectExpressionProp(prop, isLast, isLHS);
          if (isLast && prop.type === "RestElement" && node.extra?.trailingCommaLoc) {
            this.raise(Errors.RestTrailingComma, node.extra.trailingCommaLoc);
          }
        }
        break;
      case "ObjectProperty": {
        const {
          key,
          value
        } = node;
        if (this.isPrivateName(key)) {
          this.classScope.usePrivateName(this.getPrivateNameSV(key), key.start);
        }
        this.toAssignable(value, isLHS);
        break;
      }
      case "SpreadElement": {
        throw new Error("Internal @babel/parser error (this is a bug, please report it). SpreadElement should be converted by .toAssignable's caller.");
      }
      case "ArrayExpression":
        this.castNodeTo(node, "ArrayPattern");
        this.toAssignableList(node.elements, node.extra?.trailingCommaLoc, isLHS);
        break;
      case "AssignmentExpression":
        if (node.operator !== "=") {
          this.raise(Errors.MissingEqInAssignment, this.optionFlags & 256 ? node.left.loc.end : node.left);
        }
        this.castNodeTo(node, "AssignmentPattern");
        delete node.operator;
        if (node.left.type === "VoidPattern") {
          this.raise(Errors.VoidPatternInitializer, node.left);
        }
        this.toAssignable(node.left, isLHS);
        break;
      case "ParenthesizedExpression":
        this.toAssignable(parenthesized, isLHS);
        break;
    }
  }
  toAssignableObjectExpressionProp(prop, isLast, isLHS) {
    if (prop.type === "ObjectMethod") {
      this.raise(prop.kind === "get" || prop.kind === "set" ? Errors.PatternHasAccessor : Errors.PatternHasMethod, prop.key);
    } else if (prop.type === "SpreadElement") {
      this.castNodeTo(prop, "RestElement");
      const arg = prop.argument;
      this.checkToRestConversion(arg, false);
      this.toAssignable(arg, isLHS);
      if (!isLast) {
        this.raise(Errors.RestTrailingComma, prop);
      }
    } else {
      this.toAssignable(prop, isLHS);
    }
  }
  toAssignableList(exprList, trailingCommaLoc, isLHS) {
    const end = exprList.length - 1;
    for (let i = 0; i <= end; i++) {
      const elt = exprList[i];
      if (!elt) continue;
      this.toAssignableListItem(exprList, i, isLHS);
      if (elt.type === "RestElement") {
        if (i < end) {
          this.raise(Errors.RestTrailingComma, elt);
        } else if (trailingCommaLoc) {
          this.raise(Errors.RestTrailingComma, trailingCommaLoc);
        }
      }
    }
  }
  toAssignableListItem(exprList, index, isLHS) {
    const node = exprList[index];
    if (node.type === "SpreadElement") {
      this.castNodeTo(node, "RestElement");
      const arg = node.argument;
      this.checkToRestConversion(arg, true);
      this.toAssignable(arg, isLHS);
    } else {
      this.toAssignable(node, isLHS);
    }
  }
  isAssignable(node, isBinding) {
    switch (node.type) {
      case "Identifier":
      case "ObjectPattern":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "RestElement":
      case "VoidPattern":
        return true;
      case "ObjectExpression": {
        const last = node.properties.length - 1;
        return node.properties.every((prop, i) => {
          return prop.type !== "ObjectMethod" && (i === last || prop.type !== "SpreadElement") && this.isAssignable(prop);
        });
      }
      case "ObjectProperty":
        return this.isAssignable(node.value);
      case "SpreadElement":
        return this.isAssignable(node.argument);
      case "ArrayExpression":
        return node.elements.every((element) => element === null || this.isAssignable(element));
      case "AssignmentExpression":
        return node.operator === "=";
      case "ParenthesizedExpression":
        return this.isAssignable(node.expression);
      case "MemberExpression":
      case "OptionalMemberExpression":
        return !isBinding;
      default:
        return false;
    }
  }
  toReferencedList(exprList, isParenthesizedExpr) {
    return exprList;
  }
  parseSpread(refExpressionErrors) {
    const node = this.startNode();
    this.next();
    node.argument = this.parseMaybeAssignAllowIn(refExpressionErrors);
    return this.finishNode(node, "SpreadElement");
  }
  parseRestBinding() {
    const node = this.startNode();
    this.next();
    const argument = this.parseBindingAtom();
    if (argument.type === "VoidPattern") {
      this.raise(Errors.UnexpectedVoidPattern, argument);
    }
    node.argument = argument;
    return this.finishNode(node, "RestElement");
  }
  parseBindingAtom() {
    switch (this.state.type) {
      case 0: {
        const node = this.startNode();
        this.next();
        node.elements = this.parseBindingList(1, 93, 1);
        return this.finishNode(node, "ArrayPattern");
      }
      case 2:
        return this.parseObjectLike(4, true);
      case 84:
        return this.parseVoidPattern(null);
    }
    return this.parseIdentifier();
  }
  parseBindingList(close, closeCharCode, flags) {
    const allowEmpty = flags & 1;
    const elts = [];
    let first = true;
    while (!this.eat(close)) {
      if (first) {
        first = false;
      } else {
        this.expect(8);
      }
      if (allowEmpty && this.match(8)) {
        elts.push(null);
      } else if (this.eat(close)) {
        break;
      } else if (this.match(17)) {
        let rest = this.parseRestBinding();
        if (flags & 2) {
          rest = this.parseFunctionParamType(rest);
        }
        elts.push(rest);
        if (!this.checkCommaAfterRest(closeCharCode)) {
          this.expect(close);
          break;
        }
      } else {
        const decorators = [];
        if (flags & 2) {
          if (this.match(22) && this.hasPlugin("decorators")) {
            this.raise(Errors.UnsupportedParameterDecorator, this.state.startLoc);
          }
          while (this.match(22)) {
            decorators.push(this.parseDecorator());
          }
        }
        elts.push(this.parseBindingElement(flags, decorators));
      }
    }
    return elts;
  }
  parseBindingRestProperty(prop) {
    this.next();
    if (this.hasPlugin("discardBinding") && this.match(84)) {
      prop.argument = this.parseVoidPattern(null);
      this.raise(Errors.UnexpectedVoidPattern, prop.argument);
    } else {
      prop.argument = this.parseIdentifier();
    }
    this.checkCommaAfterRest(125);
    return this.finishNode(prop, "RestElement");
  }
  parseBindingProperty() {
    const {
      type,
      startLoc
    } = this.state;
    if (type === 17) {
      return this.parseBindingRestProperty(this.startNode());
    }
    const prop = this.startNode();
    if (type === 137) {
      this.expectPlugin("destructuringPrivate", startLoc);
      this.classScope.usePrivateName(this.state.value, startLoc);
      prop.key = this.parsePrivateName();
    } else {
      this.parsePropertyName(prop);
    }
    prop.method = false;
    return this.parseObjPropValue(prop, startLoc, false, false, true, false);
  }
  parseBindingElement(flags, decorators) {
    const {
      startLoc
    } = this.state;
    const left = this.parseMaybeDefault();
    if (flags & 2) {
      this.parseFunctionParamType(left);
    }
    if (decorators.length) {
      left.decorators = decorators;
      this.resetStartLocationFromNode(left, decorators[0]);
    }
    const elt = this.parseMaybeDefault(startLoc, left);
    return elt;
  }
  parseFunctionParamType(param) {
    return param;
  }
  parseMaybeDefault(startLoc, left) {
    startLoc ??= this.state.startLoc;
    left = left ?? this.parseBindingAtom();
    if (!this.eat(25)) return left;
    const node = this.startNodeAt(startLoc);
    if (left.type === "VoidPattern") {
      this.raise(Errors.VoidPatternInitializer, left);
    }
    node.left = left;
    node.right = this.parseMaybeAssignAllowIn();
    return this.finishNode(node, "AssignmentPattern");
  }
  isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding) {
    switch (type) {
      case "AssignmentPattern":
        return "left";
      case "RestElement":
        return "argument";
      case "ObjectProperty":
        return "value";
      case "ParenthesizedExpression":
        return "expression";
      case "ArrayPattern":
        return "elements";
      case "ObjectPattern":
        return "properties";
      case "VoidPattern":
        return true;
      case "CallExpression":
        if (!disallowCallExpression && !this.state.strict && this.optionFlags & 16384) {
          return true;
        }
    }
    return false;
  }
  isOptionalMemberExpression(expression) {
    return expression.type === "OptionalMemberExpression";
  }
  checkLVal(expression, ancestor, binding = 64, checkClashes = false, strictModeChanged = false, hasParenthesizedAncestor = false, disallowCallExpression = false) {
    const type = expression.type;
    if (this.isObjectMethod(expression)) return;
    const isOptionalMemberExpression = this.isOptionalMemberExpression(expression);
    if (isOptionalMemberExpression || type === "MemberExpression") {
      if (isOptionalMemberExpression) {
        this.expectPlugin("optionalChainingAssign", expression.start);
        if (ancestor.type !== "AssignmentExpression") {
          this.raise(Errors.InvalidLhsOptionalChaining, expression, {
            ancestor
          });
        }
      }
      if (binding !== 64) {
        this.raise(Errors.InvalidPropertyBindingPattern, expression);
      }
      return;
    }
    if (type === "Identifier") {
      this.checkIdentifier(expression, binding, strictModeChanged);
      const {
        name
      } = expression;
      if (checkClashes) {
        if (checkClashes.has(name)) {
          this.raise(Errors.ParamDupe, expression);
        } else {
          checkClashes.add(name);
        }
      }
      return;
    } else if (type === "VoidPattern" && ancestor.type === "CatchClause") {
      this.raise(Errors.VoidPatternCatchClauseParam, expression);
    }
    const unwrappedExpression = unwrapParenthesizedExpression(expression);
    disallowCallExpression ||= binding !== 64 || unwrappedExpression.type === "CallExpression" && (unwrappedExpression.callee.type === "Import" || unwrappedExpression.callee.type === "Super");
    const validity = this.isValidLVal(type, disallowCallExpression, !(hasParenthesizedAncestor || expression.extra?.parenthesized) && ancestor.type === "AssignmentExpression", binding);
    if (validity === true) return;
    if (validity === false) {
      const ParseErrorClass = binding === 64 ? Errors.InvalidLhs : Errors.InvalidLhsBinding;
      this.raise(ParseErrorClass, expression, {
        ancestor
      });
      return;
    }
    let key, isParenthesizedExpression;
    if (typeof validity === "string") {
      key = validity;
      isParenthesizedExpression = type === "ParenthesizedExpression";
    } else {
      [key, isParenthesizedExpression] = validity;
    }
    const nextAncestor = type === "ArrayPattern" || type === "ObjectPattern" ? {
      type
    } : ancestor;
    const val = expression[key];
    if (Array.isArray(val)) {
      for (const child of val) {
        if (child) {
          this.checkLVal(child, nextAncestor, binding, checkClashes, strictModeChanged, isParenthesizedExpression, true);
        }
      }
    } else if (val) {
      this.checkLVal(val, nextAncestor, binding, checkClashes, strictModeChanged, isParenthesizedExpression, disallowCallExpression);
    }
  }
  checkIdentifier(at, bindingType, strictModeChanged = false) {
    this.checkStrictBindReservedWord(at, bindingType, strictModeChanged);
    if (bindingType & 8192 && at.name === "let") {
      this.raise(Errors.LetInLexicalBinding, at);
    }
    if (!(bindingType & 64)) {
      this.declareNameFromIdentifier(at, bindingType);
    }
  }
  checkStrictBindReservedWord(at, bindingType, strictModeChanged = false) {
    if (this.state.strict && (strictModeChanged ? isStrictBindReservedWord(at.name, this.inModule) : isStrictBindOnlyReservedWord(at.name))) {
      if (bindingType === 64) {
        this.raise(Errors.StrictEvalArguments, at, {
          referenceName: at.name
        });
      } else {
        this.raise(Errors.StrictEvalArgumentsBinding, at, {
          bindingName: at.name
        });
      }
    }
  }
  declareNameFromIdentifier(identifier, binding) {
    this.scope.declareName(identifier.name, binding, identifier.start);
  }
  checkToRestConversion(node, allowPattern) {
    switch (node.type) {
      case "ParenthesizedExpression":
        this.checkToRestConversion(node.expression, allowPattern);
        break;
      case "Identifier":
      case "MemberExpression":
        break;
      case "ArrayExpression":
      case "ObjectExpression":
        if (allowPattern) break;
      default:
        this.raise(Errors.InvalidRestAssignmentPattern, node);
    }
  }
  checkCommaAfterRest(close) {
    if (!this.match(8)) {
      return false;
    }
    this.raise(this.lookaheadCharCode() === close ? Errors.RestTrailingComma : Errors.ElementAfterRest, this.state.startLoc);
    return true;
  }
};
var ExpressionParser = class extends LValParser {
  checkProto(prop, sawProto, refExpressionErrors) {
    if (prop.type === "SpreadElement" || this.isObjectMethod(prop) || prop.computed || prop.shorthand) {
      return sawProto;
    }
    const key = prop.key;
    const name = key.type === "Identifier" ? key.name : key.value;
    if (name === "__proto__") {
      if (sawProto) {
        if (refExpressionErrors) {
          if (refExpressionErrors.doubleProtoLoc === null) {
            refExpressionErrors.doubleProtoLoc = this.getLoc(key.start);
          }
        } else {
          this.raise(Errors.DuplicateProto, key);
        }
      }
      return true;
    }
    return sawProto;
  }
  shouldExitDescending(expr) {
    return expr.type === "ArrowFunctionExpression" && !expr.extra?.parenthesized;
  }
  getExpression() {
    this.enterInitialScopes();
    this.nextToken();
    if (this.match(138)) {
      throw this.raise(Errors.ParseExpressionEmptyInput, this.state.startLoc);
    }
    const expr = this.parseExpression();
    if (!this.match(138)) {
      throw this.raise(Errors.ParseExpressionExpectsEOF, this.state.startLoc, {
        unexpected: this.input.codePointAt(this.state.start)
      });
    }
    this.finalizeRemainingComments();
    expr.comments = this.comments;
    expr.errors = this.state.errors;
    if (this.optionFlags & 512) {
      expr.tokens = createExportedTokens(this.tokens);
    }
    return expr;
  }
  parseExpression(disallowIn, refExpressionErrors) {
    if (disallowIn ? this.enterDisallowIn() : this.enterAllowIn()) {
      try {
        return this.parseExpressionBase(refExpressionErrors);
      } finally {
        this.prodParam.exit();
      }
    }
    return this.parseExpressionBase(refExpressionErrors);
  }
  parseExpressionBase(refExpressionErrors) {
    const startLoc = this.state.startLoc;
    const expr = this.parseMaybeAssign(refExpressionErrors);
    if (this.match(8)) {
      const node = this.startNodeAt(startLoc);
      node.expressions = [expr];
      while (this.eat(8)) {
        node.expressions.push(this.parseMaybeAssign(refExpressionErrors));
      }
      this.toReferencedList(node.expressions);
      return this.finishNode(node, "SequenceExpression");
    }
    return expr;
  }
  parseMaybeAssignDisallowIn(refExpressionErrors) {
    if (this.enterDisallowIn()) {
      try {
        return this.parseMaybeAssign(refExpressionErrors);
      } finally {
        this.prodParam.exit();
      }
    }
    return this.parseMaybeAssign(refExpressionErrors);
  }
  parseMaybeAssignAllowIn(refExpressionErrors, isParenItem) {
    if (this.enterAllowIn()) {
      try {
        return this.parseMaybeAssign(refExpressionErrors, isParenItem);
      } finally {
        this.prodParam.exit();
      }
    }
    return this.parseMaybeAssign(refExpressionErrors, isParenItem);
  }
  setOptionalParametersError(refExpressionErrors) {
    refExpressionErrors.optionalParametersLoc = this.state.startLoc;
  }
  parseMaybeAssign(refExpressionErrors, isParenItem) {
    const startLoc = this.state.startLoc;
    const isYield = this.isContextual(107);
    if (isYield) {
      if (this.prodParam.hasYield) {
        this.next();
        let left2 = this.parseYield(startLoc);
        if (isParenItem) {
          left2 = this.parseParenItem(left2, startLoc);
        }
        return left2;
      }
    }
    let ownExpressionErrors;
    let inInitializerScope = false;
    if (refExpressionErrors) {
      ownExpressionErrors = false;
    } else {
      refExpressionErrors = new ExpressionErrors();
      ownExpressionErrors = true;
      if (this.expressionScope.canBeInParameters()) {
        this.expressionScope.enter(initializerScope);
        inInitializerScope = true;
      }
    }
    this.state.canStartArrow = true;
    let left = this.parseMaybeConditional(refExpressionErrors);
    if (isParenItem) {
      left = this.parseParenItem(left, startLoc);
    }
    if (tokenIsAssignment(this.state.type) && !(this.match(27) && this.state.lastTokEndLoc.index === this.state.regExpAllowedAt)) {
      const node = this.startNodeAt(startLoc);
      const operator = this.state.value;
      node.operator = operator;
      if (this.match(25)) {
        this.toAssignable(left, true);
        node.left = left;
        const startIndex = startLoc.index;
        if (refExpressionErrors.doubleProtoLoc != null && refExpressionErrors.doubleProtoLoc.index >= startIndex) {
          refExpressionErrors.doubleProtoLoc = null;
        }
        if (refExpressionErrors.shorthandAssignLoc != null && refExpressionErrors.shorthandAssignLoc.index >= startIndex) {
          refExpressionErrors.shorthandAssignLoc = null;
        }
        if (refExpressionErrors.privateKeyLoc != null && refExpressionErrors.privateKeyLoc.index >= startIndex) {
          this.checkDestructuringPrivate(refExpressionErrors);
          refExpressionErrors.privateKeyLoc = null;
        }
        if (refExpressionErrors.voidPatternLoc != null && refExpressionErrors.voidPatternLoc.index >= startIndex) {
          refExpressionErrors.voidPatternLoc = null;
        }
      } else {
        node.left = left;
      }
      this.next();
      node.right = this.parseMaybeAssign();
      if (inInitializerScope) this.expressionScope.exit();
      this.checkLVal(left, this.finishNode(node, "AssignmentExpression"), void 0, void 0, void 0, void 0, operator === "||=" || operator === "&&=" || operator === "??=");
      return node;
    } else if (ownExpressionErrors) {
      this.checkExpressionErrors(refExpressionErrors, true);
      if (inInitializerScope) this.expressionScope.exit();
    }
    if (isYield) {
      const {
        type
      } = this.state;
      const startsExpr2 = this.hasPlugin("v8intrinsic") ? tokenCanStartExpression(type) : tokenCanStartExpression(type) && !this.match(50);
      if (startsExpr2 && !this.isAmbiguousPrefixOrIdentifier()) {
        this.raiseOverwrite(Errors.YieldNotInGeneratorFunction, startLoc);
        return this.parseYield(startLoc);
      }
    }
    return left;
  }
  parseMaybeConditional(refExpressionErrors) {
    const startLoc = this.state.startLoc;
    const expr = this.parseExprOps(refExpressionErrors);
    if (this.shouldExitDescending(expr)) {
      return expr;
    }
    return this.parseConditional(expr, startLoc, refExpressionErrors);
  }
  parseConditional(expr, startLoc, refExpressionErrors) {
    if (this.eat(13)) {
      const node = this.startNodeAt(startLoc);
      node.test = expr;
      node.consequent = this.parseMaybeAssignAllowIn();
      this.expect(10);
      node.alternate = this.parseMaybeAssign();
      return this.finishNode(node, "ConditionalExpression");
    }
    return expr;
  }
  parseMaybeUnaryOrPrivate(refExpressionErrors) {
    return this.match(137) ? this.parsePrivateName() : this.parseMaybeUnary(refExpressionErrors);
  }
  parseExprOps(refExpressionErrors) {
    const startLoc = this.state.startLoc;
    const expr = this.parseMaybeUnaryOrPrivate(refExpressionErrors);
    if (this.shouldExitDescending(expr)) {
      return expr;
    }
    return this.parseExprOp(expr, startLoc, -1);
  }
  isEscapedKeywordOperatorAfterLineBreak() {
    return tokenIsKeyword(this.state.type) && this.state.containsEsc && this.hasPrecedingLineBreak();
  }
  isBinaryOperator(op) {
    return tokenIsOperator(op) && (this.prodParam.hasIn || op !== 54) && !this.isEscapedKeywordOperatorAfterLineBreak();
  }
  parseExprOp(left, leftStartLoc, minPrec) {
    const op = this.state.type;
    const isOperator = this.isBinaryOperator(op);
    if (this.isPrivateName(left)) {
      const value = this.getPrivateNameSV(left);
      if (minPrec >= tokenOperatorPrecedence(54) || op !== 54 || !isOperator) {
        this.raise(Errors.PrivateInExpectedIn, leftStartLoc, {
          identifierName: value
        });
      }
      this.classScope.usePrivateName(value, leftStartLoc);
    }
    if (isOperator) {
      let prec = tokenOperatorPrecedence(op);
      if (prec > minPrec) {
        if (op === 35) {
          this.expectPlugin("pipelineOperator");
          if (this.prodParam.inFSharpPipelineDirectBody) {
            return left;
          }
        }
        const node = this.startNodeAt(leftStartLoc);
        node.left = left;
        node.operator = this.state.value;
        const logical = op === 37 || op === 38;
        const coalesce = op === 36;
        if (coalesce) {
          prec = tokenOperatorPrecedence(38);
        }
        this.next();
        node.right = this.parseExprOpRightExpr(op, prec);
        const finishedNode = this.finishNode(node, logical || coalesce ? "LogicalExpression" : "BinaryExpression");
        const nextOp = this.state.type;
        if (coalesce && (nextOp === 37 || nextOp === 38) || logical && nextOp === 36) {
          throw this.raise(Errors.MixingCoalesceWithLogical, this.state.startLoc);
        }
        return this.parseExprOp(finishedNode, leftStartLoc, minPrec);
      }
    }
    return left;
  }
  parseExprOpRightExpr(op, prec) {
    switch (op) {
      case 35:
        switch (this.getPluginOption("pipelineOperator", "proposal")) {
          case "hack":
            return this.withTopicBindingContext(() => {
              return this.parseHackPipeBody();
            });
          case "fsharp":
            return this.parseFSharpPipelineBody(prec);
        }
      default:
        return this.parseExprOpBaseRightExpr(op, prec);
    }
  }
  parseExprOpBaseRightExpr(op, prec) {
    const startLoc = this.state.startLoc;
    this.state.canStartArrow = false;
    return this.parseExprOp(this.parseMaybeUnaryOrPrivate(), startLoc, tokenIsRightAssociative(op) ? prec - 1 : prec);
  }
  parseHackPipeBody() {
    const {
      startLoc
    } = this.state;
    const body = this.parseMaybeAssign();
    const requiredParentheses = UnparenthesizedPipeBodyDescriptions.has(body.type);
    if (requiredParentheses && !body.extra?.parenthesized) {
      this.raise(Errors.PipeUnparenthesizedBody, startLoc, {
        type: body.type
      });
    }
    if (!this.topicReferenceWasUsedInCurrentContext()) {
      this.raise(Errors.PipeTopicUnused, startLoc);
    }
    return body;
  }
  checkExponentialAfterUnary(node) {
    if (this.match(53)) {
      this.raise(Errors.UnexpectedTokenUnaryExponentiation, node.argument);
    }
  }
  parseMaybeUnary(refExpressionErrors, sawUnary) {
    const startLoc = this.state.startLoc;
    const isAwait = this.isContextual(93);
    if (isAwait && this.recordAwaitIfAllowed()) {
      this.next();
      const expr2 = this.parseAwait(startLoc);
      if (!sawUnary) this.checkExponentialAfterUnary(expr2);
      return expr2;
    }
    if (tokenIsPrefix(this.state.type)) {
      const update = this.match(30);
      const node = this.startNode();
      node.operator = this.state.value;
      node.prefix = true;
      this.state.canStartArrow = false;
      if (this.match(68)) {
        this.expectPlugin("throwExpressions");
      }
      const isDelete = this.match(85);
      this.next();
      node.argument = this.parseMaybeUnary(null, true);
      this.checkExpressionErrors(refExpressionErrors, true);
      if (this.state.strict && isDelete) {
        const arg = unwrapParenthesizedExpression(node.argument);
        if (arg.type === "Identifier") {
          this.raise(Errors.StrictDelete, node);
        } else if (this.hasPropertyAsPrivateName(arg)) {
          this.raise(Errors.DeletePrivateField, node);
        }
      }
      if (!update) {
        if (!sawUnary) {
          this.checkExponentialAfterUnary(node);
        }
        return this.finishNode(node, "UnaryExpression");
      }
      const result = this.finishNode(node, "UpdateExpression");
      this.checkLVal(result.argument, result);
      return result;
    }
    const expr = this.parseUpdate(refExpressionErrors);
    if (isAwait) {
      const {
        type
      } = this.state;
      const startsExpr2 = this.hasPlugin("v8intrinsic") ? tokenCanStartExpression(type) : tokenCanStartExpression(type) && !this.match(50);
      if (startsExpr2 && !this.isAmbiguousPrefixOrIdentifier()) {
        this.raiseOverwrite(Errors.AwaitNotInAsyncContext, startLoc);
        return this.parseAwait(startLoc);
      }
    }
    return expr;
  }
  parseUpdate(refExpressionErrors) {
    const startLoc = this.state.startLoc;
    let expr = this.parseExprSubscripts(refExpressionErrors);
    if (this.checkExpressionErrors(refExpressionErrors, false)) return expr;
    while (tokenIsPostfix(this.state.type) && !this.canInsertSemicolon()) {
      const node = this.startNodeAt(startLoc);
      node.operator = this.state.value;
      node.prefix = false;
      node.argument = expr;
      this.next();
      this.checkLVal(expr, expr = this.finishNode(node, "UpdateExpression"));
    }
    return expr;
  }
  parseExprSubscripts(refExpressionErrors) {
    const startLoc = this.state.startLoc;
    if (refExpressionErrors != null && (this.match(2) || this.match(0))) {
      const atomExpressionErrors = new ExpressionErrors();
      const expr2 = this.parseExprAtom(atomExpressionErrors);
      const result = this.parseSubscripts(expr2, startLoc);
      if (result !== expr2) {
        this.checkExpressionErrors(atomExpressionErrors, true);
      } else {
        refExpressionErrors.shorthandAssignLoc ??= atomExpressionErrors.shorthandAssignLoc;
        refExpressionErrors.doubleProtoLoc ??= atomExpressionErrors.doubleProtoLoc;
        refExpressionErrors.privateKeyLoc ??= atomExpressionErrors.privateKeyLoc;
        refExpressionErrors.optionalParametersLoc ??= atomExpressionErrors.optionalParametersLoc;
        refExpressionErrors.voidPatternLoc ??= atomExpressionErrors.voidPatternLoc;
      }
      return result;
    }
    const expr = this.parseExprAtom(refExpressionErrors);
    if (this.shouldExitDescending(expr)) {
      return expr;
    }
    return this.parseSubscripts(expr, startLoc);
  }
  parseSubscripts(base, startLoc, noCalls) {
    const state = {
      optionalChainMember: false,
      maybeAsyncArrow: this.atPossibleAsyncArrow(base),
      stop: false
    };
    do {
      base = this.parseSubscript(base, startLoc, noCalls, state);
      state.maybeAsyncArrow = false;
    } while (!state.stop);
    return base;
  }
  parseSubscript(base, startLoc, noCalls, state) {
    const {
      type
    } = this.state;
    if (!noCalls && type === 11) {
      return this.parseBind(base, startLoc, state);
    } else if (tokenIsTemplate(type)) {
      return this.parseTaggedTemplateExpression(base, startLoc, state);
    }
    let optional = false;
    if (type === 14) {
      if (noCalls) {
        this.raise(Errors.OptionalChainingNoNew, this.state.startLoc);
        if (this.lookaheadCharCode() === 40) {
          return this.stopParseSubscript(base, state);
        }
      }
      state.optionalChainMember = optional = true;
      this.next();
    }
    if (!noCalls && this.match(6)) {
      return this.parseCoverCallAndAsyncArrowHead(base, startLoc, state, optional);
    } else {
      const computed = this.eat(0);
      if (computed || optional || this.eat(12)) {
        return this.parseMember(base, startLoc, state, computed, optional);
      } else {
        return this.stopParseSubscript(base, state);
      }
    }
  }
  stopParseSubscript(base, state) {
    state.stop = true;
    return base;
  }
  parseMember(base, startLoc, state, computed, optional) {
    const node = this.startNodeAt(startLoc);
    node.object = base;
    node.computed = computed;
    if (computed) {
      node.property = this.parseExpression();
      this.expect(1);
    } else if (this.match(137)) {
      if (base.type === "Super") {
        this.raise(Errors.SuperPrivateField, startLoc);
      }
      this.classScope.usePrivateName(this.state.value, this.state.startLoc);
      node.property = this.parsePrivateName();
    } else {
      node.property = this.parseIdentifier(true);
    }
    if (state.optionalChainMember) {
      node.optional = optional;
      return this.finishNode(node, "OptionalMemberExpression");
    } else {
      return this.finishNode(node, "MemberExpression");
    }
  }
  parseBind(base, startLoc, state) {
    const node = this.startNodeAt(startLoc);
    node.object = base;
    this.next();
    const callee = this.parseNoCallExpr((base2) => {
      throw this.raise(Errors.UnsupportedBindRHS, base2);
    });
    if (callee.type === "Super" || callee.type === "Import") {
      throw this.raise(Errors.UnsupportedBindRHS, callee);
    }
    node.callee = callee;
    state.stop = true;
    return this.parseSubscripts(this.finishNode(node, "BindExpression"), startLoc, false);
  }
  parseCoverCallAndAsyncArrowHead(base, startLoc, state, optional) {
    let refExpressionErrors = null;
    this.next();
    const node = this.startNodeAt(startLoc);
    node.callee = base;
    const {
      maybeAsyncArrow,
      optionalChainMember
    } = state;
    if (maybeAsyncArrow) {
      this.expressionScope.enter(newAsyncArrowScope());
      refExpressionErrors = new ExpressionErrors();
    }
    if (optionalChainMember) {
      node.optional = optional;
    }
    if (optional) {
      node.arguments = this.parseCallExpressionArguments();
    } else {
      node.arguments = this.parseCallExpressionArguments(base.type !== "Super", node, refExpressionErrors);
    }
    const finishedNode = this.finishCallExpression(node, optionalChainMember);
    if (maybeAsyncArrow && !optional) {
      const errorsLength = this.state.errors.length;
      const asyncArrowHead = this.parseAsyncArrowHead(startLoc);
      if (asyncArrowHead) {
        const returnTypeErrors = this.state.errors.length > errorsLength ? this.state.errors.splice(errorsLength) : void 0;
        state.stop = true;
        this.checkDestructuringPrivate(refExpressionErrors);
        this.expressionScope.validateAsPattern();
        this.expressionScope.exit();
        if (returnTypeErrors) this.state.errors.push(...returnTypeErrors);
        return this.parseAsyncArrowFromCallExpression(asyncArrowHead, finishedNode);
      }
    }
    if (maybeAsyncArrow) {
      this.checkExpressionErrors(refExpressionErrors, true);
      this.expressionScope.exit();
    }
    this.toReferencedList(node.arguments);
    return finishedNode;
  }
  parseTaggedTemplateExpression(base, startLoc, state) {
    const node = this.startNodeAt(startLoc);
    node.tag = base;
    node.quasi = this.parseTemplate(true);
    if (state.optionalChainMember) {
      this.raise(Errors.OptionalChainingNoTemplate, startLoc);
    }
    return this.finishNode(node, "TaggedTemplateExpression");
  }
  atPossibleAsyncArrow(base) {
    return base.type === "Identifier" && base.name === "async" && this.state.lastTokEndLoc.index === base.end && !this.canInsertSemicolon() && base.end - base.start === 5 && this.state.canStartArrow;
  }
  finishCallExpression(node, optional) {
    if (node.callee.type === "Import") {
      if (node.arguments.length === 0 || node.arguments.length > 2) {
        this.raise(Errors.ImportCallArity, node);
      } else {
        for (const arg of node.arguments) {
          if (arg.type === "SpreadElement") {
            this.raise(Errors.ImportCallSpreadArgument, arg);
          }
        }
      }
    }
    return this.finishNode(node, optional ? "OptionalCallExpression" : "CallExpression");
  }
  parseCallExpressionArguments(allowPlaceholder, nodeForExtra, refExpressionErrors) {
    const elts = [];
    let first = true;
    while (!this.eat(7)) {
      if (first) {
        first = false;
      } else {
        this.expect(8);
        if (this.match(7)) {
          if (nodeForExtra) {
            this.addTrailingCommaExtraToNode(nodeForExtra);
          }
          this.next();
          break;
        }
      }
      const elt = this.parseExprListItem(7, false, refExpressionErrors, allowPlaceholder);
      if (elt !== null) elts.push(elt);
    }
    return elts;
  }
  parseAsyncArrowHead(startLoc) {
    return this.match(15) && !this.canInsertSemicolon() ? this.startNodeAt(startLoc) : void 0;
  }
  parseAsyncArrowFromCallExpression(node, call) {
    this.resetPreviousNodeTrailingComments(call);
    this.expect(15);
    this.parseArrowExpression(node, call.arguments, true, call.extra?.trailingCommaLoc);
    if (call.innerComments) {
      setInnerComments(node, call.innerComments);
    }
    if (call.callee.trailingComments) {
      setInnerComments(node, call.callee.trailingComments);
    }
    return node;
  }
  parseNoCallExpr(onUnparenthesizedImportExpression) {
    const startLoc = this.state.startLoc;
    const isImport = this.match(79);
    this.state.canStartArrow = false;
    const base = this.parseExprAtom();
    if (isImport && base.type === "ImportExpression") {
      onUnparenthesizedImportExpression(base);
    }
    return this.parseSubscripts(base, startLoc, true);
  }
  parseExprAtom(refExpressionErrors) {
    let node;
    let decorators = null;
    const {
      type
    } = this.state;
    switch (type) {
      case 75:
        return this.parseSuper();
      case 79:
        node = this.startNode();
        this.next();
        if (this.match(12)) {
          return this.parseImportMetaPropertyOrPhaseCallOrSyncCall(node);
        }
        if (this.match(6)) {
          if (this.optionFlags & 1024) {
            return this.parseImportCall(node);
          } else {
            return this.finishNode(node, "Import");
          }
        } else {
          this.raise(Errors.UnsupportedImport, this.state.lastTokStartLoc);
          return this.finishNode(node, "Import");
        }
      case 74:
        node = this.startNode();
        this.next();
        return this.finishNode(node, "ThisExpression");
      case 86: {
        return this.parseDo(this.startNode(), false);
      }
      case 52:
      case 27: {
        this.readRegexp();
        return this.parseRegExpLiteral(this.state.value);
      }
      case 134:
        return this.parseNumericLiteral(this.state.value);
      case 135:
        return this.parseBigIntLiteral(this.state.value);
      case 133:
        return this.parseStringLiteral(this.state.value);
      case 80:
        return this.parseNullLiteral();
      case 81:
        return this.parseBooleanLiteral(true);
      case 82:
        return this.parseBooleanLiteral(false);
      case 6: {
        return this.parseParenAndDistinguishExpression(this.state.canStartArrow);
      }
      case 0: {
        return this.parseArrayLike(1, refExpressionErrors);
      }
      case 2: {
        return this.parseObjectLike(4, false, refExpressionErrors);
      }
      case 64:
        return this.parseFunctionOrFunctionSent();
      case 22:
        decorators = this.parseDecorators();
      case 76:
        return this.parseClass(this.maybeTakeDecorators(decorators, this.startNode()), false);
      case 73:
        return this.parseNewOrNewTarget();
      case 21:
      case 20:
        return this.parseTemplate(false);
      case 11: {
        node = this.startNode();
        this.next();
        node.object = null;
        const callee = node.callee = this.parseNoCallExpr((base) => {
          throw this.raise(Errors.UnsupportedBind, base);
        });
        if (callee.type === "MemberExpression") {
          return this.finishNode(node, "BindExpression");
        } else {
          throw this.raise(Errors.UnsupportedBind, callee);
        }
      }
      case 137: {
        this.raise(Errors.PrivateInExpectedIn, this.state.startLoc, {
          identifierName: this.state.value
        });
        return this.parsePrivateName();
      }
      case 29: {
        return this.parseTopicReferenceThenEqualsSign(50, "%");
      }
      case 28: {
        return this.parseTopicReferenceThenEqualsSign(40, "^");
      }
      case 33:
      case 34: {
        return this.parseTopicReference("hack");
      }
      case 40:
      case 50:
      case 23: {
        const pipeProposal = this.getPluginOption("pipelineOperator", "proposal");
        if (pipeProposal) {
          return this.parseTopicReference(pipeProposal);
        }
        throw this.unexpected();
      }
      case 43: {
        const lookaheadCh = this.input.codePointAt(this.nextTokenStart());
        if (isIdentifierStart(lookaheadCh) || lookaheadCh === 62) {
          this.expectOnePlugin(["jsx", "flow", "typescript"]);
        }
        throw this.unexpected();
      }
      default:
        if (tokenIsIdentifier(type)) {
          if (this.isContextual(126) && this.state.start !== this.classHeritageStart && this.lookaheadInLineCharCode() === 123) {
            return this.parseModuleExpression();
          }
          const {
            canStartArrow,
            containsEsc
          } = this.state;
          const id = this.parseIdentifier();
          if (!containsEsc && id.name === "async" && !this.canInsertSemicolon()) {
            const {
              type: type2
            } = this.state;
            if (type2 === 64) {
              this.resetPreviousNodeTrailingComments(id);
              this.next();
              return this.parseAsyncFunctionExpression(this.startNodeAtNode(id));
            } else if (tokenIsIdentifier(type2)) {
              if (canStartArrow && this.lookaheadCharCode() === 61) {
                return this.parseAsyncArrowUnaryFunction(this.startNodeAtNode(id));
              } else {
                return id;
              }
            } else if (type2 === 86) {
              this.resetPreviousNodeTrailingComments(id);
              return this.parseDo(this.startNodeAtNode(id), true);
            }
          }
          if (canStartArrow && this.match(15) && !this.canInsertSemicolon()) {
            this.next();
            return this.parseArrowExpression(this.startNodeAtNode(id), [id], false);
          }
          return id;
        } else {
          throw this.unexpected();
        }
    }
  }
  parseTopicReferenceThenEqualsSign(topicTokenType, topicTokenValue) {
    const pipeProposal = this.getPluginOption("pipelineOperator", "proposal");
    if (pipeProposal) {
      this.state.type = topicTokenType;
      this.state.value = topicTokenValue;
      this.state.pos--;
      this.state.end--;
      this.state.endLoc = createPositionWithColumnOffset(this.state.endLoc, -1);
      return this.parseTopicReference(pipeProposal);
    }
    throw this.unexpected();
  }
  parseTopicReference(pipeProposal) {
    const node = this.startNode();
    const startLoc = this.state.startLoc;
    const tokenType = this.state.type;
    this.next();
    return this.finishTopicReference(node, startLoc, pipeProposal, tokenType);
  }
  finishTopicReference(node, startLoc, pipeProposal, tokenType) {
    if (this.testTopicReferenceConfiguration(pipeProposal, startLoc, tokenType)) {
      if (!this.topicReferenceIsAllowedInCurrentContext()) {
        this.raise(Errors.PipeTopicUnbound, startLoc);
      }
      this.registerTopicReference();
      return this.finishNode(node, "TopicReference");
    } else {
      throw this.raise(Errors.PipeTopicUnconfiguredToken, startLoc, {
        token: tokenLabelName(tokenType)
      });
    }
  }
  testTopicReferenceConfiguration(pipeProposal, startLoc, tokenType) {
    switch (pipeProposal) {
      case "hack": {
        return this.hasPlugin(["pipelineOperator", {
          topicToken: tokenLabelName(tokenType)
        }]);
      }
      default:
        throw this.raise(Errors.PipeTopicRequiresHackPipes, startLoc);
    }
  }
  parseAsyncArrowUnaryFunction(node) {
    this.prodParam.enter(functionFlags(true, this.prodParam.hasYield));
    const params = [this.parseIdentifier()];
    this.prodParam.exit();
    if (this.hasPrecedingLineBreak()) {
      this.raise(Errors.LineTerminatorBeforeArrow, this.state.curPosition());
    }
    this.expect(15);
    return this.parseArrowExpression(node, params, true);
  }
  parseDo(node, isAsync) {
    this.expectPlugin("doExpressions");
    if (isAsync) {
      this.expectPlugin("asyncDoExpressions");
    }
    node.async = isAsync;
    this.next();
    const oldLabels = this.state.labels;
    this.state.labels = [];
    if (isAsync) {
      this.expressionScope.enter(sharedExpressionScope);
      this.prodParam.enter(2);
      node.body = this.parseBlock();
      this.prodParam.exit();
      this.expressionScope.exit();
    } else {
      node.body = this.parseBlock();
    }
    this.state.labels = oldLabels;
    return this.finishNode(node, "DoExpression");
  }
  parseSuper() {
    const node = this.startNode();
    this.next();
    if (this.match(6) && !this.scope.allowDirectSuper) {
      this.raise(Errors.SuperNotAllowed, node);
    } else if (!this.scope.allowSuper) {
      this.raise(Errors.UnexpectedSuper, node);
    }
    if (!this.match(6) && !this.match(0) && !this.match(12)) {
      this.raise(Errors.UnsupportedSuper, node);
    }
    return this.finishNode(node, "Super");
  }
  parsePrivateName() {
    const node = this.startNode();
    const id = this.startNodeAt(createPositionWithColumnOffset(this.state.startLoc, 1));
    const name = this.state.value;
    this.next();
    node.id = this.createIdentifier(id, name);
    return this.finishNode(node, "PrivateName");
  }
  parseFunctionOrFunctionSent() {
    const node = this.startNode();
    this.next();
    if (this.prodParam.hasYield && this.match(12)) {
      const meta = this.createIdentifier(this.startNodeAtNode(node), "function");
      this.next();
      if (this.match(100)) {
        this.expectPlugin("functionSent");
      } else if (!this.hasPlugin("functionSent")) {
        this.unexpected();
      }
      return this.parseMetaProperty(node, meta, "sent");
    }
    return this.parseFunction(node);
  }
  parseMetaProperty(node, meta, propertyName) {
    node.meta = meta;
    const containsEsc = this.state.containsEsc;
    node.property = this.parseIdentifier(true);
    if (node.property.name !== propertyName || containsEsc) {
      this.raise(Errors.UnsupportedMetaProperty, node.property, {
        target: meta.name,
        onlyValidPropertyName: propertyName
      });
    }
    return this.finishNode(node, "MetaProperty");
  }
  parseImportMetaPropertyOrPhaseCallOrSyncCall(node) {
    this.next();
    if (this.isContextual(102) || this.isContextual(94)) {
      const isSource = this.match(102);
      this.expectPlugin(isSource ? "sourcePhaseImports" : "deferredImportEvaluation");
      this.next();
      node.phase = isSource ? "source" : "defer";
      return this.parseImportCall(node);
    } else if (this.isContextual(105)) {
      this.expectPlugin("importSync");
      this.next();
      node.sync = true;
      return this.parseImportCall(node);
    } else {
      const id = this.createIdentifierAt(this.startNodeAtNode(node), "import", this.state.lastTokStartLoc);
      if (this.isContextual(98)) {
        if (!this.inModule) {
          this.raise(Errors.ImportMetaOutsideModule, id);
        }
        this.sawUnambiguousESM = true;
      }
      return this.parseMetaProperty(node, id, "meta");
    }
  }
  parseLiteralAtNode(value, type, node) {
    this.addExtra(node, "rawValue", value);
    this.addExtra(node, "raw", this.input.slice(this.offsetToSourcePos(node.start), this.state.end));
    node.value = value;
    this.next();
    return this.finishNode(node, type);
  }
  parseLiteral(value, type) {
    const node = this.startNode();
    return this.parseLiteralAtNode(value, type, node);
  }
  parseStringLiteral(value) {
    return this.parseLiteral(value, "StringLiteral");
  }
  parseNumericLiteral(value) {
    return this.parseLiteral(value, "NumericLiteral");
  }
  parseBigIntLiteral(value) {
    let bigInt;
    try {
      bigInt = BigInt(value);
    } catch {
      bigInt = null;
    }
    const node = this.parseLiteral(bigInt, "BigIntLiteral");
    return node;
  }
  parseRegExpLiteral(value) {
    const node = this.startNode();
    this.addExtra(node, "raw", this.input.slice(this.offsetToSourcePos(node.start), this.state.end));
    node.pattern = value.pattern;
    node.flags = value.flags;
    this.next();
    return this.finishNode(node, "RegExpLiteral");
  }
  parseBooleanLiteral(value) {
    const node = this.startNode();
    node.value = value;
    this.next();
    return this.finishNode(node, "BooleanLiteral");
  }
  parseNullLiteral() {
    const node = this.startNode();
    this.next();
    return this.finishNode(node, "NullLiteral");
  }
  parseParenAndDistinguishExpression(canStartArrow) {
    const startLoc = this.state.startLoc;
    let val;
    this.next();
    this.expressionScope.enter(newArrowHeadScope());
    const innerStartLoc = this.state.startLoc;
    const exprList = [];
    const refExpressionErrors = new ExpressionErrors();
    let first = true;
    let spreadStartLoc;
    let optionalCommaStartLoc;
    while (!this.match(7)) {
      if (first) {
        first = false;
      } else {
        this.expect(8, refExpressionErrors.optionalParametersLoc === null ? null : refExpressionErrors.optionalParametersLoc);
        if (this.match(7)) {
          optionalCommaStartLoc = this.state.startLoc;
          break;
        }
      }
      if (this.match(17)) {
        const spreadNodeStartLoc = this.state.startLoc;
        spreadStartLoc = this.state.startLoc;
        exprList.push(this.parseParenItem(this.parseRestBinding(), spreadNodeStartLoc));
        if (!this.checkCommaAfterRest(41)) {
          break;
        }
      } else {
        exprList.push(this.parseMaybeAssignAllowInOrVoidPattern(7, refExpressionErrors, true));
      }
    }
    const innerEndLoc = this.state.lastTokEndLoc;
    this.expect(7);
    let arrowNode;
    if (canStartArrow && this.shouldParseArrow(exprList) && (arrowNode = this.parseArrow(this.startNodeAt(startLoc)))) {
      this.checkDestructuringPrivate(refExpressionErrors);
      this.expressionScope.validateAsPattern();
      this.expressionScope.exit();
      this.parseArrowExpression(arrowNode, exprList, false);
      return arrowNode;
    }
    this.expressionScope.exit();
    if (!exprList.length) {
      this.unexpected(this.state.lastTokStartLoc);
    }
    if (optionalCommaStartLoc) this.unexpected(optionalCommaStartLoc);
    if (spreadStartLoc) this.unexpected(spreadStartLoc);
    this.checkExpressionErrors(refExpressionErrors, true);
    this.toReferencedList(exprList, true);
    if (exprList.length > 1) {
      val = this.startNodeAt(innerStartLoc);
      val.expressions = exprList;
      this.finishNode(val, "SequenceExpression");
      this.resetEndLocation(val, innerEndLoc);
    } else {
      val = exprList[0];
    }
    return this.wrapParenthesis(startLoc, val);
  }
  wrapParenthesis(startLoc, expression) {
    if (!(this.optionFlags & 2048)) {
      this.addExtra(expression, "parenthesized", true);
      this.addExtra(expression, "parenStart", startLoc.index);
      this.takeSurroundingComments(expression, startLoc.index, this.state.lastTokEndLoc.index);
      return expression;
    }
    const parenExpression = this.startNodeAt(startLoc);
    parenExpression.expression = expression;
    return this.finishNode(parenExpression, "ParenthesizedExpression");
  }
  shouldParseArrow(params) {
    return !this.canInsertSemicolon();
  }
  parseArrow(node) {
    if (this.eat(15)) {
      return node;
    }
  }
  parseParenItem(node, startLoc) {
    return node;
  }
  parseNewOrNewTarget() {
    const node = this.startNode();
    const isClassHeritageStart = this.state.start === this.classHeritageStart;
    this.next();
    if (isClassHeritageStart) this.classHeritageStart = this.state.start;
    if (this.match(12)) {
      const meta = this.createIdentifier(this.startNodeAtNode(node), "new");
      this.next();
      const metaProp = this.parseMetaProperty(node, meta, "target");
      if (!this.scope.allowNewTarget) {
        this.raise(Errors.UnexpectedNewTarget, metaProp);
      }
      return metaProp;
    }
    return this.parseNew(node);
  }
  parseNew(node) {
    this.parseNewCallee(node);
    if (this.eat(6)) {
      const args = this.parseExprList(7);
      this.toReferencedList(args);
      node.arguments = args;
    } else {
      node.arguments = [];
    }
    return this.finishNode(node, "NewExpression");
  }
  parseNewCallee(node) {
    const callee = this.parseNoCallExpr((base) => {
      this.raise(Errors.ImportCallNotNewExpression, base, base);
    });
    node.callee = callee;
    if (callee.type === "Import") {
      this.raise(Errors.ImportCallNotNewExpression, callee);
    }
    if (callee.type === "Super") {
      this.raise(Errors.SuperCallNotNewExpression, callee);
    }
  }
  parseTemplateElement(isTagged) {
    const {
      start,
      startLoc,
      end,
      value
    } = this.state;
    const elemStart = start + 1;
    const elem = this.startNodeAt(createPositionWithColumnOffset(startLoc, 1));
    if (value === null) {
      if (!isTagged) {
        this.raise(Errors.InvalidEscapeSequenceTemplate, createPositionWithColumnOffset(this.state.firstInvalidTemplateEscapePos, 1));
      }
    }
    const isTail = this.match(20);
    const endOffset = isTail ? -1 : -2;
    const elemEnd = end + endOffset;
    elem.value = {
      raw: this.input.slice(elemStart, elemEnd).replace(/\r\n?/g, "\n"),
      cooked: value === null ? null : value.slice(1, endOffset)
    };
    elem.tail = isTail;
    this.next();
    const finishedNode = this.finishNode(elem, "TemplateElement");
    this.resetEndLocation(finishedNode, createPositionWithColumnOffset(this.state.lastTokEndLoc, endOffset));
    return finishedNode;
  }
  parseTemplate(isTagged) {
    const node = this.startNode();
    let curElt = this.parseTemplateElement(isTagged);
    const quasis = [curElt];
    const substitutions = [];
    while (!curElt.tail) {
      substitutions.push(this.parseTemplateSubstitution());
      this.readTemplateContinuation();
      quasis.push(curElt = this.parseTemplateElement(isTagged));
    }
    node.expressions = substitutions;
    node.quasis = quasis;
    return this.finishNode(node, "TemplateLiteral");
  }
  parseTemplateSubstitution() {
    return this.parseExpression();
  }
  parseObjectLike(close, isPattern, refExpressionErrors) {
    let sawProto = false;
    let first = true;
    const node = this.startNode();
    node.properties = [];
    this.next();
    while (!this.match(close)) {
      if (first) {
        first = false;
      } else {
        this.expect(8);
        if (this.match(close)) {
          this.addTrailingCommaExtraToNode(node);
          break;
        }
      }
      let prop;
      if (isPattern) {
        prop = this.parseBindingProperty();
      } else {
        prop = this.parsePropertyDefinition(refExpressionErrors);
        sawProto = this.checkProto(prop, sawProto, refExpressionErrors);
      }
      node.properties.push(prop);
    }
    this.next();
    const type = isPattern ? "ObjectPattern" : "ObjectExpression";
    return this.finishNode(node, type);
  }
  addTrailingCommaExtraToNode(node) {
    this.addExtra(node, "trailingComma", this.state.lastTokStartLoc.index);
    this.addExtra(node, "trailingCommaLoc", this.state.lastTokStartLoc, false);
  }
  maybeAsyncOrAccessorProp(prop) {
    return !prop.computed && prop.key.type === "Identifier" && (this.isLiteralPropertyName() || this.match(0) || this.match(51));
  }
  parsePropertyDefinition(refExpressionErrors) {
    const decorators = [];
    const decoratorsStartLoc = this.state.startLoc;
    if (this.match(22)) {
      if (this.hasPlugin("decorators")) {
        this.raise(Errors.UnsupportedPropertyDecorator, decoratorsStartLoc);
      }
      while (this.match(22)) {
        decorators.push(this.parseDecorator());
      }
    }
    if (this.match(17)) {
      if (decorators.length) this.unexpected();
      return this.parseSpread();
    }
    const prop = this.startNodeAt(decoratorsStartLoc);
    let isAsync = false;
    let isAccessor = false;
    if (decorators.length) {
      prop.decorators = decorators;
    }
    prop.method = false;
    const startLoc = this.state.startLoc;
    let isGenerator = this.eat(51);
    this.parsePropertyNamePrefixOperator(prop);
    const containsEsc = this.state.containsEsc;
    this.parsePropertyName(prop, refExpressionErrors);
    if (!isGenerator && !containsEsc && this.maybeAsyncOrAccessorProp(prop)) {
      const {
        key
      } = prop;
      const keyName = key.name;
      if (keyName === "async" && !this.hasPrecedingLineBreak()) {
        isAsync = true;
        this.resetPreviousNodeTrailingComments(key);
        isGenerator = this.eat(51);
        this.parsePropertyName(prop);
      }
      if (keyName === "get" || keyName === "set") {
        isAccessor = true;
        this.resetPreviousNodeTrailingComments(key);
        prop.kind = keyName;
        if (this.match(51)) {
          isGenerator = true;
          this.raise(Errors.AccessorIsGenerator, this.state.curPosition(), {
            kind: keyName
          });
          this.next();
        }
        this.parsePropertyName(prop);
      }
    }
    return this.parseObjPropValue(prop, startLoc, isGenerator, isAsync, false, isAccessor, refExpressionErrors);
  }
  getGetterSetterExpectedParamCount(method) {
    return method.kind === "get" ? 0 : 1;
  }
  getObjectOrClassMethodParams(method) {
    return method.params;
  }
  checkGetterSetterParams(method) {
    const paramCount = this.getGetterSetterExpectedParamCount(method);
    const params = this.getObjectOrClassMethodParams(method);
    if (params.length !== paramCount) {
      this.raise(method.kind === "get" ? Errors.BadGetterArity : Errors.BadSetterArity, method);
    }
    if (method.kind === "set" && params[params.length - 1]?.type === "RestElement") {
      this.raise(Errors.BadSetterRestParameter, method);
    }
  }
  parseObjectMethod(prop, isGenerator, isAsync, isPattern, isAccessor) {
    if (isAccessor) {
      const finishedProp = this.parseMethod(prop, isGenerator, false, false, false, "ObjectMethod");
      this.checkGetterSetterParams(finishedProp);
      return finishedProp;
    }
    if (isAsync || isGenerator || this.match(6)) {
      if (isPattern) this.unexpected();
      prop.kind = "method";
      prop.method = true;
      return this.parseMethod(prop, isGenerator, isAsync, false, false, "ObjectMethod");
    }
  }
  parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors) {
    prop.shorthand = false;
    if (this.eat(10)) {
      prop.value = isPattern ? this.parseMaybeDefault(this.state.startLoc) : this.parseMaybeAssignAllowInOrVoidPattern(4, refExpressionErrors);
      return this.finishObjectProperty(prop);
    }
    if (!prop.computed && prop.key.type === "Identifier") {
      this.checkReservedWord(prop.key.name, prop.key.start, true, false);
      if (isPattern) {
        prop.value = this.parseMaybeDefault(startLoc, this.cloneIdentifier(prop.key));
      } else if (this.match(25)) {
        const shorthandAssignLoc = this.state.startLoc;
        if (refExpressionErrors != null) {
          if (refExpressionErrors.shorthandAssignLoc === null) {
            refExpressionErrors.shorthandAssignLoc = shorthandAssignLoc;
          }
        } else {
          this.raise(Errors.InvalidCoverInitializedName, shorthandAssignLoc);
        }
        prop.value = this.parseMaybeDefault(startLoc, this.cloneIdentifier(prop.key));
      } else {
        prop.value = this.cloneIdentifier(prop.key);
      }
      prop.shorthand = true;
      return this.finishObjectProperty(prop);
    }
  }
  finishObjectProperty(node) {
    return this.finishNode(node, "ObjectProperty");
  }
  parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors) {
    const node = this.parseObjectMethod(prop, isGenerator, isAsync, isPattern, isAccessor) || this.parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors);
    if (!node) this.unexpected();
    return node;
  }
  parsePropertyName(prop, refExpressionErrors) {
    if (this.eat(0)) {
      prop.computed = true;
      prop.key = this.parseMaybeAssignAllowIn();
      this.expect(1);
    } else {
      const {
        type,
        value
      } = this.state;
      let key;
      if (tokenIsKeywordOrIdentifier(type)) {
        key = this.parseIdentifier(true);
      } else {
        switch (type) {
          case 134:
            key = this.parseNumericLiteral(value);
            break;
          case 133:
            key = this.parseStringLiteral(value);
            break;
          case 135:
            key = this.parseBigIntLiteral(value);
            break;
          case 137: {
            const privateKeyLoc = this.state.startLoc;
            if (refExpressionErrors != null) {
              if (refExpressionErrors.privateKeyLoc === null) {
                refExpressionErrors.privateKeyLoc = privateKeyLoc;
              }
            } else {
              this.raise(Errors.UnexpectedPrivateField, privateKeyLoc);
            }
            key = this.parsePrivateName();
            break;
          }
          default:
            throw this.unexpected();
        }
      }
      prop.key = key;
      if (type !== 137) {
        prop.computed = false;
      }
    }
  }
  initFunction(node, isAsync) {
    node.id = null;
    node.generator = false;
    node.async = isAsync;
  }
  parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope = false) {
    this.initFunction(node, isAsync);
    node.generator = isGenerator;
    this.scope.enter(514 | 16 | (inClassScope ? 576 : 0) | (allowDirectSuper ? 32 : 0));
    this.prodParam.enter(functionFlags(isAsync, node.generator));
    this.parseFunctionParams(node, isConstructor);
    const finishedNode = this.parseFunctionBodyAndFinish(node, type, true);
    this.prodParam.exit();
    this.scope.exit();
    return finishedNode;
  }
  parseArrayLike(close, refExpressionErrors) {
    const node = this.startNode();
    this.next();
    node.elements = this.parseExprList(close, true, refExpressionErrors, node);
    return this.finishNode(node, "ArrayExpression");
  }
  parseArrowExpression(node, params, isAsync, trailingCommaLoc) {
    this.scope.enter(514 | 4);
    let flags = functionFlags(isAsync, false);
    const hasBlockBody = this.match(2);
    if (!hasBlockBody) {
      flags |= this.prodParam.currentFlags() & (8 | 16);
    }
    this.prodParam.enter(flags);
    this.initFunction(node, isAsync);
    if (params) {
      this.setArrowFunctionParameters(node, params, trailingCommaLoc);
    }
    this.parseFunctionBody(node, true);
    if (hasBlockBody) {
      this.state.regExpAllowedAt = this.state.lastTokEndLoc.index;
    }
    this.prodParam.exit();
    this.scope.exit();
    return this.finishNode(node, "ArrowFunctionExpression");
  }
  setArrowFunctionParameters(node, params, trailingCommaLoc) {
    this.toAssignableList(params, trailingCommaLoc, false);
    node.params = params;
  }
  parseFunctionBodyAndFinish(node, type, isMethod = false) {
    this.parseFunctionBody(node, false, isMethod);
    return this.finishNode(node, type);
  }
  parseFunctionBody(node, allowExpression, isMethod = false) {
    const isExpression = allowExpression && !this.match(2);
    this.expressionScope.enter(sharedExpressionScope);
    if (isExpression) {
      node.body = this.parseMaybeAssign();
      this.checkParams(node, false, allowExpression, false);
    } else {
      const oldStrict = this.state.strict;
      const oldLabels = this.state.labels;
      this.state.labels = [];
      this.prodParam.enter(this.prodParam.currentFlags() | 4);
      node.body = this.parseBlock(true, false, (hasStrictModeDirective) => {
        const nonSimple = !this.isSimpleParamList(node.params);
        if (hasStrictModeDirective && nonSimple) {
          this.raise(Errors.IllegalLanguageModeDirective, (node.kind === "method" || node.kind === "constructor") && !!node.key ? this.optionFlags & 256 ? node.key.loc.end : node.key : node);
        }
        const strictModeChanged = !oldStrict && this.state.strict;
        this.checkParams(node, !this.state.strict && !allowExpression && !isMethod && !nonSimple, allowExpression, strictModeChanged);
        if (node.id) {
          this.checkStrictBindReservedWord(node.id, 65, strictModeChanged);
        }
      });
      this.prodParam.exit();
      this.state.labels = oldLabels;
    }
    this.expressionScope.exit();
  }
  isSimpleParameter(node) {
    return node.type === "Identifier";
  }
  isSimpleParamList(params) {
    for (let i = 0, len = params.length; i < len; i++) {
      if (!this.isSimpleParameter(params[i])) return false;
    }
    return true;
  }
  checkParams(node, allowDuplicates, isArrowFunction, strictModeChanged = true) {
    const checkClashes = !allowDuplicates && /* @__PURE__ */ new Set();
    const formalParameters = {
      type: "FormalParameters"
    };
    for (const param of node.params) {
      this.checkLVal(param, formalParameters, 5, checkClashes, strictModeChanged);
    }
  }
  parseExprList(close, allowEmpty, refExpressionErrors, nodeForExtra) {
    const elts = [];
    let first = true;
    while (!this.eat(close)) {
      if (first) {
        first = false;
      } else {
        this.expect(8);
        if (this.match(close)) {
          if (nodeForExtra) {
            this.addTrailingCommaExtraToNode(nodeForExtra);
          }
          this.next();
          break;
        }
      }
      const elt = this.parseExprListItem(close, allowEmpty, refExpressionErrors);
      if (elt !== null || allowEmpty) elts.push(elt);
    }
    return elts;
  }
  parseExprListItem(close, allowEmpty, refExpressionErrors, allowPlaceholder) {
    let elt;
    if (this.match(8)) {
      if (!allowEmpty) {
        this.raise(Errors.UnexpectedToken, this.state.curPosition(), {
          unexpected: ","
        });
      }
      elt = null;
    } else if (this.match(17)) {
      const spreadNodeStartLoc = this.state.startLoc;
      elt = this.parseParenItem(this.parseSpread(refExpressionErrors), spreadNodeStartLoc);
    } else if (this.match(13)) {
      this.expectPlugin("partialApplication");
      if (!allowPlaceholder) {
        this.raise(Errors.UnexpectedArgumentPlaceholder, this.state.startLoc);
      }
      const node = this.startNode();
      this.next();
      elt = this.finishNode(node, "ArgumentPlaceholder");
    } else {
      elt = this.parseMaybeAssignAllowInOrVoidPattern(close, refExpressionErrors, true);
    }
    return elt;
  }
  parseIdentifier(liberal) {
    const node = this.startNode();
    const name = this.parseIdentifierName(liberal);
    return this.createIdentifier(node, name);
  }
  createIdentifier(node, name) {
    node.name = name;
    if (this.optionFlags & 256) {
      node.loc.identifierName = name;
    }
    return this.finishNode(node, "Identifier");
  }
  createIdentifierAt(node, name, endLoc) {
    node.name = name;
    if (this.optionFlags & 256) {
      node.loc.identifierName = name;
    }
    return this.finishNodeAt(node, "Identifier", endLoc);
  }
  parseIdentifierName(liberal) {
    let name;
    const {
      start,
      type
    } = this.state;
    if (tokenIsKeywordOrIdentifier(type)) {
      name = this.state.value;
    } else {
      this.unexpected();
    }
    const tokenIsKeyword2 = tokenKeywordOrIdentifierIsKeyword(type);
    if (liberal) {
      if (tokenIsKeyword2) {
        this.replaceToken(131);
      }
    } else {
      this.setLoc(this.state.startLoc);
      this.checkReservedWord(name, this.sourceToOffsetPos(start), tokenIsKeyword2, false);
    }
    this.next();
    return name;
  }
  checkReservedWord(word, startLoc, checkKeywords, isBinding) {
    if (word.length > 10) {
      return;
    }
    if (!canBeReservedWord(word)) {
      return;
    }
    if (checkKeywords && isKeyword(word)) {
      this.raise(Errors.UnexpectedKeyword, startLoc, {
        keyword: word
      });
      return;
    }
    const reservedTest = !this.state.strict ? isReservedWord : isBinding ? isStrictBindReservedWord : isStrictReservedWord;
    if (reservedTest(word, this.inModule)) {
      this.raise(Errors.UnexpectedReservedWord, startLoc, {
        reservedWord: word
      });
      return;
    } else if (word === "yield") {
      if (this.prodParam.hasYield) {
        this.raise(Errors.YieldBindingIdentifier, startLoc);
        return;
      }
    } else if (word === "await") {
      if (this.prodParam.hasAwait) {
        this.raise(Errors.AwaitBindingIdentifier, startLoc);
        return;
      }
      if (this.scope.inStaticBlock) {
        this.raise(Errors.AwaitBindingIdentifierInStaticBlock, startLoc);
        return;
      }
      this.expressionScope.recordAsyncArrowParametersError(startLoc);
    } else if (word === "arguments") {
      if (this.scope.inClassAndNotInNonArrowFunction) {
        this.raise(Errors.ArgumentsInClass, startLoc);
        return;
      }
    }
  }
  recordAwaitIfAllowed() {
    const isAwaitAllowed = this.prodParam.hasAwait;
    if (isAwaitAllowed && !this.scope.inFunction) {
      this.state.hasTopLevelAwait = true;
    }
    return isAwaitAllowed;
  }
  parseAwait(startLoc, soloAwait) {
    const startIndex = startLoc.index;
    const node = this.startNodeAt(startLoc);
    this.expressionScope.recordParameterInitializerError(Errors.AwaitExpressionFormalParameter, startIndex);
    if (this.eat(51)) {
      this.raise(Errors.ObsoleteAwaitStar, startLoc);
    }
    if (!this.scope.inFunction && !(this.optionFlags & 1)) {
      if (this.isAmbiguousPrefixOrIdentifier()) {
        this.ambiguousScriptDifferentAst = true;
      } else {
        this.sawUnambiguousESM = true;
      }
    }
    if (!soloAwait) {
      this.state.canStartArrow = false;
      node.argument = this.parseMaybeUnary(null, true);
    }
    return this.finishNode(node, "AwaitExpression");
  }
  isAmbiguousPrefixOrIdentifier() {
    if (this.hasPrecedingLineBreak()) return true;
    const {
      type
    } = this.state;
    return type === 49 || type === 6 || type === 0 || tokenIsTemplate(type) || type === 99 && !this.state.containsEsc || type === 136 || type === 52 || this.hasPlugin("v8intrinsic") && type === 50;
  }
  parseYield(startLoc) {
    const node = this.startNodeAt(startLoc);
    this.expressionScope.recordParameterInitializerError(Errors.YieldInParameter, startLoc.index);
    let delegating = false;
    let argument = null;
    if (!this.hasPrecedingLineBreak()) {
      delegating = this.eat(51);
      switch (this.state.type) {
        case 9:
        case 138:
        case 4:
        case 7:
        case 1:
        case 5:
        case 10:
        case 8:
          if (!delegating) break;
        case 54:
          if (this.options.annexB && !delegating) break;
        default:
          argument = this.parseMaybeAssign();
      }
    }
    if (!argument) {
      this.state.regExpAllowedAt = this.state.lastTokEndLoc.index;
    }
    node.delegate = delegating;
    node.argument = argument;
    return this.finishNode(node, "YieldExpression");
  }
  parseImportCall(node) {
    this.expect(6);
    const args = this.parseCallExpressionArguments();
    if (args.length === 0 || args.length > 2) {
      this.raise(Errors.ImportCallArity, node, node);
    } else {
      for (const arg of args) {
        if (arg.type === "SpreadElement") {
          this.raise(Errors.ImportCallSpreadArgument, arg, node);
        }
      }
    }
    node.source = args[0];
    node.options = args[1] ?? null;
    return this.finishNode(node, "ImportExpression");
  }
  withTopicBindingContext(callback) {
    const oldInHackPipelineBody = this.state.inHackPipelineBody;
    this.state.inHackPipelineBody = true;
    const oldSeenTopicReference = this.state.seenTopicReference;
    this.state.seenTopicReference = false;
    try {
      return callback();
    } finally {
      this.state.inHackPipelineBody = oldInHackPipelineBody;
      this.state.seenTopicReference = oldSeenTopicReference;
    }
  }
  enterAllowIn() {
    const flags = this.prodParam.currentFlags();
    const prodParamToSet = (8 | 16) & ~flags;
    if (prodParamToSet) {
      this.prodParam.enter(flags | 8 | 16);
      return true;
    }
    return false;
  }
  enterDisallowIn() {
    const flags = this.prodParam.currentFlags();
    const prodParamToClear = 8 & flags;
    const prodParamToSet = 16 & ~flags;
    if (prodParamToClear || prodParamToSet) {
      this.prodParam.enter(flags & -9 | 16);
      return true;
    }
    return false;
  }
  registerTopicReference() {
    this.state.seenTopicReference = true;
  }
  topicReferenceIsAllowedInCurrentContext() {
    return this.state.inHackPipelineBody;
  }
  topicReferenceWasUsedInCurrentContext() {
    return this.state.seenTopicReference;
  }
  parseFSharpPipelineBody(prec) {
    const startLoc = this.state.startLoc;
    this.prodParam.enter(this.prodParam.currentFlags() & -17);
    let ret;
    if (this.isContextual(93) && this.recordAwaitIfAllowed()) {
      this.next();
      ret = this.parseAwait(startLoc, true);
      const nextOp = this.state.type;
      if (nextOp !== 35 && this.isBinaryOperator(nextOp)) {
        this.raise(Errors.PipelineUnparenthesized, startLoc);
      }
    } else {
      this.state.canStartArrow = true;
      ret = this.parseExprOp(this.parseMaybeUnaryOrPrivate(), startLoc, prec);
    }
    this.prodParam.exit();
    return ret;
  }
  parseModuleExpression() {
    this.expectPlugin("moduleBlocks");
    const node = this.startNode();
    this.next();
    if (!this.match(2)) {
      this.unexpected(null, 2);
    }
    const program = this.startNodeAt(this.state.endLoc);
    this.next();
    const revertScopes = this.initializeScopes(true);
    this.enterInitialScopes();
    try {
      node.body = this.parseProgram(program, 4, "module");
    } finally {
      revertScopes();
    }
    return this.finishNode(node, "ModuleExpression");
  }
  parseVoidPattern(refExpressionErrors) {
    this.expectPlugin("discardBinding");
    const node = this.startNode();
    if (refExpressionErrors != null) {
      refExpressionErrors.voidPatternLoc = this.state.startLoc;
    }
    this.next();
    return this.finishNode(node, "VoidPattern");
  }
  parseMaybeAssignAllowInOrVoidPattern(close, refExpressionErrors, isParenItem) {
    if (refExpressionErrors != null && this.match(84)) {
      const nextCode = this.lookaheadCharCode();
      if (nextCode === 44 || nextCode === (close === 1 ? 93 : close === 4 ? 125 : 41) || nextCode === 61) {
        return this.parseMaybeDefault(this.state.startLoc, this.parseVoidPattern(refExpressionErrors));
      }
    }
    return this.parseMaybeAssignAllowIn(refExpressionErrors, isParenItem);
  }
  parsePropertyNamePrefixOperator(prop) {
  }
};
var loopLabel = {
  kind: 1
};
var switchLabel = {
  kind: 2
};
var loneSurrogate = /[\uD800-\uDFFF]/u;
var keywordRelationalOperator = /in(?:stanceof)?/y;
var keywordLikeWord = /[a-z]{2,10}/y;
function createExportedTokens(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const {
      type
    } = token;
    if (typeof type === "number") {
      token.type = getExportedToken(type);
    }
  }
  return tokens;
}
var StatementParser = class extends ExpressionParser {
  parseTopLevel(file, program) {
    file.program = this.parseProgram(program, 138, this.options.sourceType === "module" ? "module" : "script");
    file.comments = this.comments;
    if (this.optionFlags & 512) {
      file.tokens = createExportedTokens(this.tokens);
    }
    return this.finishNode(file, "File");
  }
  parseProgram(program, end, sourceType) {
    program.sourceType = sourceType;
    program.interpreter = this.parseInterpreterDirective();
    this.parseBlockBody(program, true, true, end);
    if (this.inModule) {
      if (!(this.optionFlags & 64) && this.scope.undefinedExports.size > 0) {
        for (const [localName, at] of Array.from(this.scope.undefinedExports)) {
          this.raise(Errors.ModuleExportUndefined, at, {
            localName
          });
        }
      }
      this.addExtra(program, "topLevelAwait", this.state.hasTopLevelAwait);
    }
    let finishedProgram;
    if (end === 138) {
      finishedProgram = this.finishNode(program, "Program");
    } else {
      finishedProgram = this.finishNodeAt(program, "Program", createPositionWithColumnOffset(this.state.startLoc, -1));
    }
    return finishedProgram;
  }
  stmtToDirective(stmt) {
    const directive = this.castNodeTo(stmt, "Directive");
    const directiveLiteral = this.castNodeTo(stmt.expression, "DirectiveLiteral");
    const expressionValue = directiveLiteral.value;
    const raw = this.input.slice(this.offsetToSourcePos(directiveLiteral.start), this.offsetToSourcePos(directiveLiteral.end));
    const val = directiveLiteral.value = raw.slice(1, -1);
    this.addExtra(directiveLiteral, "raw", raw);
    this.addExtra(directiveLiteral, "rawValue", val);
    this.addExtra(directiveLiteral, "expressionValue", expressionValue);
    directive.value = directiveLiteral;
    delete stmt.expression;
    return directive;
  }
  parseInterpreterDirective() {
    if (!this.match(24)) {
      return null;
    }
    const node = this.startNode();
    node.value = this.state.value;
    this.next();
    return this.finishNode(node, "InterpreterDirective");
  }
  isLet() {
    if (!this.isContextual(97)) {
      return false;
    }
    return this.hasFollowingBindingAtom();
  }
  isUsing() {
    if (!this.isContextual(106)) {
      return false;
    }
    return this.nextTokenIsIdentifierOnSameLine();
  }
  isForUsing() {
    if (!this.isContextual(106)) {
      return false;
    }
    const next = this.nextTokenInLineStart();
    const nextCh = this.codePointAtPos(next);
    if (this.isUnparsedContextual(next, "of")) {
      const nextCharAfterOf = this.lookaheadCharCodeSince(next + 2);
      if (nextCharAfterOf !== 61 && nextCharAfterOf !== 58 && nextCharAfterOf !== 59) {
        return false;
      }
    }
    if (this.chStartsBindingIdentifier(nextCh, next) || this.isUnparsedContextual(next, "void")) {
      return true;
    }
    return false;
  }
  nextTokenIsIdentifierOnSameLine() {
    const next = this.nextTokenInLineStart();
    const nextCh = this.codePointAtPos(next);
    return this.chStartsBindingIdentifier(nextCh, next);
  }
  isAwaitUsing() {
    if (!this.isContextual(93)) {
      return false;
    }
    let next = this.nextTokenInLineStart();
    if (this.isUnparsedContextual(next, "using")) {
      next = this.nextTokenInLineStartSince(next + 5);
      const nextCh = this.codePointAtPos(next);
      if (this.chStartsBindingIdentifier(nextCh, next)) {
        return true;
      }
    }
    return false;
  }
  chStartsBindingIdentifier(ch, pos) {
    if (isIdentifierStart(ch)) {
      keywordRelationalOperator.lastIndex = pos;
      if (keywordRelationalOperator.test(this.input)) {
        const endCh = this.codePointAtPos(keywordRelationalOperator.lastIndex);
        if (!isIdentifierChar(endCh) && endCh !== 92) {
          return false;
        }
      }
      return true;
    } else if (ch === 92) {
      return true;
    } else {
      return false;
    }
  }
  isReservedWordOnNewLineAfterLet(pos) {
    if (!hasNewLine(this.input, this.state.end, pos)) {
      return false;
    }
    keywordLikeWord.lastIndex = pos;
    if (!keywordLikeWord.test(this.input)) {
      return false;
    }
    const end = keywordLikeWord.lastIndex;
    const endCh = this.codePointAtPos(end);
    if (isIdentifierChar(endCh) || endCh === 92) {
      return false;
    }
    const word = this.input.slice(pos, end);
    return isKeyword(word) || isReservedWord(word, false);
  }
  chStartsBindingPattern(ch) {
    return ch === 91 || ch === 123;
  }
  hasFollowingBindingAtom() {
    const next = this.nextTokenStart();
    const nextCh = this.codePointAtPos(next);
    return this.chStartsBindingPattern(nextCh) || this.chStartsBindingIdentifier(nextCh, next);
  }
  hasInLineFollowingBindingIdentifierOrBrace() {
    const next = this.nextTokenInLineStart();
    const nextCh = this.codePointAtPos(next);
    return nextCh === 123 || this.chStartsBindingIdentifier(nextCh, next);
  }
  allowsUsing() {
    return (this.scope.inModule || !this.scope.inTopLevel) && !this.scope.inBareCaseStatement;
  }
  parseModuleItem() {
    return this.parseStatementLike(1 | 2 | 4 | 8);
  }
  parseStatementListItem() {
    return this.parseStatementLike(2 | 4 | (!this.options.annexB || this.state.strict ? 0 : 8));
  }
  parseStatementOrSloppyAnnexBFunctionDeclaration(allowLabeledFunction = false) {
    let flags = 0;
    if (this.options.annexB && !this.state.strict) {
      flags |= 4;
      if (allowLabeledFunction) {
        flags |= 8;
      }
    }
    return this.parseStatementLike(flags);
  }
  parseStatement() {
    return this.parseStatementLike(0);
  }
  parseStatementLike(flags) {
    let decorators = null;
    if (this.match(22)) {
      decorators = this.parseDecorators(true);
    }
    return this.parseStatementContent(flags, decorators);
  }
  parseStatementContent(flags, decorators) {
    const startType = this.state.type;
    const node = this.startNode();
    const allowDeclaration = !!(flags & 2);
    const allowFunctionDeclaration = !!(flags & 4);
    const topLevel = flags & 1;
    switch (startType) {
      case 56:
        return this.parseBreakContinueStatement(node, true);
      case 59:
        return this.parseBreakContinueStatement(node, false);
      case 60:
        return this.parseDebuggerStatement(node);
      case 86:
        return this.parseDoWhileStatement(node);
      case 87:
        return this.parseForStatement(node);
      case 64:
        if (this.lookaheadCharCode() === 46) break;
        if (!allowFunctionDeclaration) {
          this.raise(this.state.strict ? Errors.StrictFunction : this.options.annexB ? Errors.SloppyFunctionAnnexB : Errors.SloppyFunction, this.state.startLoc);
        }
        return this.parseFunctionStatement(node, false, flags);
      case 76:
        if (!allowDeclaration) this.unexpected();
        return this.parseClass(this.maybeTakeDecorators(decorators, node), true);
      case 104:
        if (!this.state.containsEsc && this.nextTokenIsIdentifierOnSameLine()) {
          this.expectPlugin("structs");
          if (!allowDeclaration) this.unexpected();
          return this.parseStructDeclaration(node, false);
        }
        break;
      case 65:
        return this.parseIfStatement(node);
      case 66:
        return this.parseReturnStatement(node);
      case 67:
        return this.parseSwitchStatement(node);
      case 68:
        return this.parseThrowStatement(node);
      case 69:
        return this.parseTryStatement(node);
      case 93:
        if (this.isAwaitUsing()) {
          if (!this.allowsUsing()) {
            this.raise(Errors.UnexpectedUsingDeclaration, node);
          } else if (!allowDeclaration) {
            this.raise(Errors.UnexpectedLexicalDeclaration, node);
          } else if (!this.recordAwaitIfAllowed()) {
            this.raise(Errors.AwaitUsingNotInAsyncContext, node);
          }
          this.next();
          return this.parseVarStatement(node, "await using");
        }
        break;
      case 106:
        if (this.state.containsEsc || !this.hasInLineFollowingBindingIdentifierOrBrace()) {
          break;
        }
        if (!this.allowsUsing()) {
          this.raise(Errors.UnexpectedUsingDeclaration, this.state.startLoc);
        } else if (!allowDeclaration) {
          this.raise(Errors.UnexpectedLexicalDeclaration, this.state.startLoc);
        }
        return this.parseVarStatement(node, "using");
      case 97: {
        if (this.state.containsEsc) {
          break;
        }
        const next = this.nextTokenStart();
        const nextCh = this.codePointAtPos(next);
        if (nextCh !== 91) {
          if (!allowDeclaration && this.hasFollowingLineBreak()) break;
          if (!this.chStartsBindingIdentifier(nextCh, next) && nextCh !== 123) {
            break;
          }
          if (this.isReservedWordOnNewLineAfterLet(next)) break;
        }
      }
      case 71: {
        if (!allowDeclaration) {
          this.raise(Errors.UnexpectedLexicalDeclaration, this.state.startLoc);
        }
      }
      case 70: {
        const kind = this.state.value;
        return this.parseVarStatement(node, kind);
      }
      case 88:
        return this.parseWhileStatement(node);
      case 72:
        return this.parseWithStatement(node);
      case 2:
        return this.parseBlock();
      case 9:
        return this.parseEmptyStatement(node);
      case 79: {
        const nextTokenCharCode = this.lookaheadCharCode();
        if (nextTokenCharCode === 40 || nextTokenCharCode === 46) {
          break;
        }
      }
      case 78: {
        if (!(this.optionFlags & 8) && !topLevel) {
          this.raise(Errors.UnexpectedImportExport, this.state.startLoc);
        }
        this.next();
        let result;
        if (startType === 79) {
          result = this.parseImport(node);
        } else {
          result = this.parseExport(node, decorators);
        }
        this.assertModuleNodeAllowed(result);
        return result;
      }
      default: {
        if (this.isAsyncFunction()) {
          if (!allowDeclaration) {
            this.raise(Errors.AsyncFunctionInSingleStatementContext, this.state.startLoc);
          }
          this.next();
          return this.parseFunctionStatement(node, true, flags);
        }
      }
    }
    const maybeName = this.state.value;
    if (startType === 89 && this.lookahead().type === 10) {
      const label = this.parseIdentifier(true);
      this.next();
      return this.parseLabeledStatement(node, maybeName, label, flags);
    }
    const expr = this.parseExpression();
    if (tokenIsIdentifier(startType) && expr.type === "Identifier" && this.eat(10)) {
      return this.parseLabeledStatement(node, maybeName, expr, flags);
    } else {
      return this.parseExpressionStatement(node, expr, flags);
    }
  }
  assertModuleNodeAllowed(node) {
    if (!(this.optionFlags & 8) && !this.inModule) {
      this.raise(Errors.ImportOutsideModule, node);
    }
  }
  maybeTakeDecorators(maybeDecorators, classNode, exportNode) {
    if (maybeDecorators) {
      if (classNode.decorators?.length) {
        this.raise(Errors.DecoratorsBeforeAfterExport, classNode.decorators[0]);
        classNode.decorators.unshift(...maybeDecorators);
      } else {
        classNode.decorators = maybeDecorators;
      }
      this.resetStartLocationFromNode(classNode, maybeDecorators[0]);
      if (exportNode) this.resetStartLocationFromNode(exportNode, classNode);
    }
    return classNode;
  }
  canHaveLeadingDecorator() {
    return this.match(76);
  }
  parseDecorators(allowExport) {
    const decorators = [];
    do {
      decorators.push(this.parseDecorator());
    } while (this.match(22));
    if (this.match(78)) {
      if (!allowExport) {
        this.unexpected();
      }
    } else if (!this.canHaveLeadingDecorator()) {
      throw this.raise(Errors.UnexpectedLeadingDecorator, this.state.startLoc);
    }
    return decorators;
  }
  parseDecorator() {
    this.expectOnePlugin(["decorators", "decorators-legacy"]);
    const node = this.startNode();
    this.next();
    if (this.hasPlugin("decorators")) {
      const startLoc = this.state.startLoc;
      let expr;
      if (this.match(6)) {
        const startLoc2 = this.state.startLoc;
        this.next();
        expr = this.parseExpression();
        this.expect(7);
        expr = this.wrapParenthesis(startLoc2, expr);
        const paramsStartLoc = this.state.startLoc;
        node.expression = this.parseMaybeDecoratorArguments(expr, startLoc2);
        if (node.expression !== expr) {
          this.raise(Errors.DecoratorArgumentsOutsideParentheses, paramsStartLoc);
        }
      } else {
        expr = this.parseIdentifier(false);
        while (this.eat(12)) {
          const node2 = this.startNodeAt(startLoc);
          node2.object = expr;
          if (this.match(137)) {
            this.classScope.usePrivateName(this.state.value, this.state.startLoc);
            node2.property = this.parsePrivateName();
          } else {
            node2.property = this.parseIdentifier(true);
          }
          node2.computed = false;
          expr = this.finishNode(node2, "MemberExpression");
        }
        node.expression = this.parseMaybeDecoratorArguments(expr, startLoc);
      }
    } else {
      this.state.canStartArrow = false;
      node.expression = this.parseExprSubscripts();
    }
    return this.finishNode(node, "Decorator");
  }
  parseMaybeDecoratorArguments(expr, startLoc) {
    if (this.eat(6)) {
      const node = this.startNodeAt(startLoc);
      node.callee = expr;
      node.arguments = this.parseCallExpressionArguments();
      this.toReferencedList(node.arguments);
      return this.finishNode(node, "CallExpression");
    }
    return expr;
  }
  parseBreakContinueStatement(node, isBreak) {
    this.next();
    if (this.isLineTerminator()) {
      node.label = null;
    } else {
      node.label = this.parseIdentifier(this.match(89));
      this.semicolon();
    }
    this.verifyBreakContinue(node, isBreak);
    return this.finishNode(node, isBreak ? "BreakStatement" : "ContinueStatement");
  }
  verifyBreakContinue(node, isBreak) {
    let i;
    for (i = 0; i < this.state.labels.length; ++i) {
      const lab = this.state.labels[i];
      if (node.label == null || lab.name === node.label.name) {
        if (lab.kind != null && (isBreak || lab.kind === 1)) {
          break;
        }
        if (node.label && isBreak) break;
      }
    }
    if (i === this.state.labels.length) {
      const type = isBreak ? "BreakStatement" : "ContinueStatement";
      this.raise(Errors.IllegalBreakContinue, node, {
        type
      });
    }
  }
  parseDebuggerStatement(node) {
    this.next();
    this.semicolon();
    return this.finishNode(node, "DebuggerStatement");
  }
  parseHeaderExpression() {
    this.expect(6);
    const val = this.parseExpression();
    this.expect(7);
    return val;
  }
  parseDoWhileStatement(node) {
    this.next();
    this.state.labels.push(loopLabel);
    node.body = this.parseStatement();
    this.state.labels.pop();
    this.expect(88);
    node.test = this.parseHeaderExpression();
    this.eat(9);
    return this.finishNode(node, "DoWhileStatement");
  }
  parseForStatement(node) {
    this.next();
    this.state.labels.push(loopLabel);
    let awaitAt = null;
    if (this.isContextual(93) && this.recordAwaitIfAllowed()) {
      awaitAt = this.state.startLoc;
      this.next();
    }
    this.scope.enter(0);
    this.expect(6);
    if (this.match(9)) {
      if (awaitAt !== null) {
        this.unexpected(awaitAt);
      }
      return this.parseFor(node, null);
    }
    const startsWithLet = this.isContextual(97);
    {
      const startsWithAwaitUsing = this.isAwaitUsing();
      const starsWithUsingDeclaration = startsWithAwaitUsing || this.isForUsing();
      const isLetOrUsing = startsWithLet && this.hasFollowingBindingAtom() || starsWithUsingDeclaration;
      if (this.match(70) || this.match(71) || isLetOrUsing) {
        const initNode = this.startNode();
        let kind;
        if (startsWithAwaitUsing) {
          kind = "await using";
          if (!this.recordAwaitIfAllowed()) {
            this.raise(Errors.AwaitUsingNotInAsyncContext, this.state.startLoc);
          }
          this.next();
        } else {
          kind = this.state.value;
        }
        this.next();
        this.parseVar(initNode, true, kind);
        const init2 = this.finishNode(initNode, "VariableDeclaration");
        const isForIn = this.match(54);
        if (isForIn && starsWithUsingDeclaration) {
          this.raise(Errors.ForInUsing, init2);
        }
        if ((isForIn || this.isContextual(99)) && init2.declarations.length === 1) {
          return this.parseForX(node, init2, awaitAt);
        }
        if (awaitAt !== null) {
          this.unexpected(awaitAt);
        }
        return this.parseFor(node, init2);
      }
    }
    const startsWithAsync = this.isContextual(92);
    const refExpressionErrors = new ExpressionErrors();
    const init = this.parseExpression(true, refExpressionErrors);
    const isForOf = this.isContextual(99);
    if (isForOf) {
      if (startsWithLet) {
        this.raise(Errors.ForOfLet, init);
      }
      if (awaitAt === null && startsWithAsync && init.type === "Identifier") {
        this.raise(Errors.ForOfAsync, init);
      }
    }
    if (isForOf || this.match(54)) {
      this.checkDestructuringPrivate(refExpressionErrors);
      this.toAssignable(init, true);
      const type = isForOf ? "ForOfStatement" : "ForInStatement";
      this.checkLVal(init, {
        type
      });
      return this.parseForX(node, init, awaitAt);
    } else {
      this.checkExpressionErrors(refExpressionErrors, true);
    }
    if (awaitAt !== null) {
      this.unexpected(awaitAt);
    }
    return this.parseFor(node, init);
  }
  parseFunctionStatement(node, isAsync, statementFlags) {
    this.next();
    let flags = 1 | (isAsync ? 8 : 0);
    if (!(statementFlags & 2) && statementFlags & 4) {
      flags |= 16;
      if (!(statementFlags & 8)) {
        flags |= 2;
      }
    }
    return this.parseFunction(node, flags);
  }
  parseIfStatement(node) {
    this.next();
    node.test = this.parseHeaderExpression();
    node.consequent = this.parseStatementOrSloppyAnnexBFunctionDeclaration();
    node.alternate = this.eat(62) ? this.parseStatementOrSloppyAnnexBFunctionDeclaration() : null;
    return this.finishNode(node, "IfStatement");
  }
  parseReturnStatement(node) {
    if (!this.prodParam.hasReturn) {
      this.raise(Errors.IllegalReturn, this.state.startLoc);
    }
    this.next();
    if (this.isLineTerminator()) {
      node.argument = null;
    } else {
      node.argument = this.parseExpression();
      this.semicolon();
    }
    return this.finishNode(node, "ReturnStatement");
  }
  parseSwitchStatement(node) {
    this.next();
    node.discriminant = this.parseHeaderExpression();
    const cases = node.cases = [];
    this.expect(2);
    this.state.labels.push(switchLabel);
    this.scope.enter(256);
    let cur;
    for (let sawDefault; !this.match(4); ) {
      if (this.match(57) || this.match(61)) {
        const isCase = this.match(57);
        if (cur) this.finishNode(cur, "SwitchCase");
        cases.push(cur = this.startNode());
        cur.consequent = [];
        this.next();
        if (isCase) {
          cur.test = this.parseExpression();
        } else {
          if (sawDefault) {
            this.raise(Errors.MultipleDefaultsInSwitch, this.state.lastTokStartLoc);
          }
          sawDefault = true;
          cur.test = null;
        }
        this.expect(10);
      } else {
        if (cur) {
          cur.consequent.push(this.parseStatementListItem());
        } else {
          this.unexpected();
        }
      }
    }
    this.scope.exit();
    if (cur) this.finishNode(cur, "SwitchCase");
    this.next();
    this.state.labels.pop();
    return this.finishNode(node, "SwitchStatement");
  }
  parseThrowStatement(node) {
    this.next();
    if (this.hasPrecedingLineBreak()) {
      this.raise(Errors.NewlineAfterThrow, this.state.lastTokEndLoc);
    }
    node.argument = this.parseExpression();
    this.semicolon();
    return this.finishNode(node, "ThrowStatement");
  }
  parseCatchClauseParam() {
    const param = this.parseBindingAtom();
    this.scope.enter(this.options.annexB && param.type === "Identifier" ? 8 : 0);
    this.checkLVal(param, {
      type: "CatchClause"
    }, 9);
    return param;
  }
  parseTryStatement(node) {
    this.next();
    node.block = this.parseBlock();
    node.handler = null;
    if (this.match(58)) {
      const clause = this.startNode();
      this.next();
      if (this.match(6)) {
        this.expect(6);
        clause.param = this.parseCatchClauseParam();
        this.expect(7);
      } else {
        clause.param = null;
        this.scope.enter(0);
      }
      clause.body = this.parseBlock(false, false);
      this.scope.exit();
      node.handler = this.finishNode(clause, "CatchClause");
    }
    node.finalizer = this.eat(63) ? this.parseBlock() : null;
    if (!node.handler && !node.finalizer) {
      this.raise(Errors.NoCatchOrFinally, node);
    }
    return this.finishNode(node, "TryStatement");
  }
  parseVarStatement(node, kind, allowMissingInitializer = false) {
    this.next();
    this.parseVar(node, false, kind, allowMissingInitializer);
    this.semicolon();
    return this.finishNode(node, "VariableDeclaration");
  }
  parseWhileStatement(node) {
    this.next();
    node.test = this.parseHeaderExpression();
    this.state.labels.push(loopLabel);
    node.body = this.parseStatement();
    this.state.labels.pop();
    return this.finishNode(node, "WhileStatement");
  }
  parseWithStatement(node) {
    if (this.state.strict) {
      this.raise(Errors.StrictWith, this.state.startLoc);
    }
    this.next();
    node.object = this.parseHeaderExpression();
    node.body = this.parseStatement();
    return this.finishNode(node, "WithStatement");
  }
  parseEmptyStatement(node) {
    this.next();
    return this.finishNode(node, "EmptyStatement");
  }
  parseLabeledStatement(node, maybeName, expr, flags) {
    for (const label of this.state.labels) {
      if (label.name === maybeName) {
        this.raise(Errors.LabelRedeclaration, expr, {
          labelName: maybeName
        });
        break;
      }
    }
    const kind = tokenIsLoop(this.state.type) ? 1 : this.match(67) ? 2 : null;
    for (let i = this.state.labels.length - 1; i >= 0; i--) {
      const label = this.state.labels[i];
      if (label.statementStart === node.start) {
        label.statementStart = this.sourceToOffsetPos(this.state.start);
        label.kind = kind;
      } else {
        break;
      }
    }
    this.state.labels.push({
      name: maybeName,
      kind,
      statementStart: this.sourceToOffsetPos(this.state.start)
    });
    node.body = flags & 8 ? this.parseStatementOrSloppyAnnexBFunctionDeclaration(true) : this.parseStatement();
    this.state.labels.pop();
    node.label = expr;
    return this.finishNode(node, "LabeledStatement");
  }
  parseExpressionStatement(node, expr, _flags) {
    node.expression = expr;
    this.semicolon();
    return this.finishNode(node, "ExpressionStatement");
  }
  parseBlock(allowDirectives = false, createNewLexicalScope = true, afterBlockParse) {
    const node = this.startNode();
    if (allowDirectives) {
      this.state.strictErrors.clear();
    }
    this.expect(2);
    if (createNewLexicalScope) {
      this.scope.enter(0);
    }
    this.parseBlockBody(node, allowDirectives, false, 4, afterBlockParse);
    if (createNewLexicalScope) {
      this.scope.exit();
    }
    return this.finishNode(node, "BlockStatement");
  }
  isValidDirective(stmt) {
    return stmt.type === "ExpressionStatement" && stmt.expression.type === "StringLiteral" && !stmt.expression.extra.parenthesized;
  }
  parseBlockBody(node, allowDirectives, topLevel, end, afterBlockParse) {
    const body = node.body = [];
    const directives = node.directives = [];
    this.parseBlockOrModuleBlockBody(body, allowDirectives ? directives : void 0, topLevel, end, afterBlockParse);
  }
  parseBlockOrModuleBlockBody(body, directives, topLevel, end, afterBlockParse) {
    const oldStrict = this.state.strict;
    let hasStrictModeDirective = false;
    let parsedNonDirective = false;
    while (!this.match(end)) {
      const stmt = topLevel ? this.parseModuleItem() : this.parseStatementListItem();
      if (directives && !parsedNonDirective) {
        if (this.isValidDirective(stmt)) {
          const directive = this.stmtToDirective(stmt);
          directives.push(directive);
          if (!hasStrictModeDirective && directive.value.value === "use strict") {
            hasStrictModeDirective = true;
            this.setStrict(true);
          }
          continue;
        }
        parsedNonDirective = true;
        this.state.strictErrors.clear();
      }
      body.push(stmt);
    }
    afterBlockParse?.call(this, hasStrictModeDirective);
    if (!oldStrict) {
      this.setStrict(false);
    }
    this.next();
  }
  parseFor(node, init) {
    node.init = init;
    this.semicolon(false);
    node.test = this.match(9) ? null : this.parseExpression();
    this.semicolon(false);
    node.update = this.match(7) ? null : this.parseExpression();
    this.expect(7);
    node.body = this.parseStatement();
    this.scope.exit();
    this.state.labels.pop();
    return this.finishNode(node, "ForStatement");
  }
  parseForX(node, init, awaitAt) {
    const isForIn = this.match(54);
    this.next();
    if (isForIn) {
      if (awaitAt !== null) this.unexpected(awaitAt);
    } else {
      node.await = awaitAt !== null;
    }
    if (init.type === "VariableDeclaration" && init.declarations[0].init != null && (!isForIn || !this.options.annexB || this.state.strict || init.kind !== "var" || init.declarations[0].id.type !== "Identifier")) {
      this.raise(Errors.ForInOfLoopInitializer, init, {
        type: isForIn ? "ForInStatement" : "ForOfStatement"
      });
    }
    if (init.type === "AssignmentPattern") {
      this.raise(Errors.InvalidLhs, init, {
        ancestor: {
          type: "ForStatement"
        }
      });
    }
    node.left = init;
    node.right = isForIn ? this.parseExpression() : this.parseMaybeAssignAllowIn();
    this.expect(7);
    node.body = this.parseStatement();
    this.scope.exit();
    this.state.labels.pop();
    return this.finishNode(node, isForIn ? "ForInStatement" : "ForOfStatement");
  }
  parseVar(node, isFor, kind, allowMissingInitializer = false) {
    const declarations = node.declarations = [];
    node.kind = kind;
    for (; ; ) {
      const decl = this.startNode();
      this.parseVarId(decl, kind);
      decl.init = !this.eat(25) ? null : isFor ? this.parseMaybeAssignDisallowIn() : this.parseMaybeAssignAllowIn();
      if (decl.init === null && !allowMissingInitializer && !(isFor && declarations.length === 0 && (this.match(54) || this.isContextual(99)))) {
        if (decl.id.type !== "Identifier") {
          this.raise(Errors.DeclarationMissingInitializer, this.state.lastTokEndLoc, {
            kind: "destructuring"
          });
        } else if (kind === "const" || kind === "using" || kind === "await using") {
          this.raise(Errors.DeclarationMissingInitializer, this.state.lastTokEndLoc, {
            kind
          });
        }
      }
      declarations.push(this.finishNode(decl, "VariableDeclarator"));
      if (!this.eat(8)) break;
    }
    return node;
  }
  parseVarId(decl, kind) {
    const id = this.parseBindingAtom();
    if (kind === "using" || kind === "await using") {
      if (id.type === "ArrayPattern" || id.type === "ObjectPattern") {
        this.raise(Errors.UsingDeclarationHasBindingPattern, id);
      }
    } else {
      if (id.type === "VoidPattern") {
        this.raise(Errors.UnexpectedVoidPattern, id);
      }
    }
    this.checkLVal(id, {
      type: "VariableDeclarator"
    }, kind === "var" ? 5 : 8201);
    decl.id = id;
  }
  parseAsyncFunctionExpression(node) {
    return this.parseFunction(node, 8);
  }
  parseFunction(node, flags = 0) {
    const isDeclaration = !!(flags & 1);
    const requireId = isDeclaration && !(flags & 4);
    const isAsync = !!(flags & 8);
    this.initFunction(node, isAsync);
    if (this.match(51)) {
      if (flags & 16) {
        this.raise(Errors.GeneratorInSingleStatementContext, this.state.startLoc);
      }
      this.next();
      node.generator = true;
    }
    if (isDeclaration) {
      node.id = this.parseFunctionId(requireId);
    }
    this.scope.enter(514);
    this.prodParam.enter(functionFlags(isAsync, node.generator));
    if (!isDeclaration && tokenIsIdentifier(this.state.type)) {
      this.expressionScope.enter(sharedExpressionScope);
      node.id = this.parseFunctionId();
      this.expressionScope.exit();
    }
    this.parseFunctionParams(node, false);
    this.parseFunctionBodyAndFinish(node, isDeclaration ? "FunctionDeclaration" : "FunctionExpression");
    this.prodParam.exit();
    this.scope.exit();
    if (isDeclaration && !(flags & 2)) {
      this.registerFunctionStatementId(node);
    }
    return node;
  }
  parseFunctionId(requireId) {
    return requireId || tokenIsIdentifier(this.state.type) ? this.parseIdentifier() : null;
  }
  parseFunctionParams(node, isConstructor) {
    this.expect(6);
    this.expressionScope.enter(parameterDeclarationScope);
    node.params = this.parseBindingList(7, 41, 2 | (isConstructor ? 4 : 0));
    this.expressionScope.exit();
  }
  registerFunctionStatementId(node) {
    if (!node.id) return;
    this.scope.declareName(node.id.name, !this.options.annexB || this.state.strict || node.generator || node.async ? this.scope.treatFunctionsAsVar ? 5 : 8201 : 17, node.id.start);
  }
  parseClass(node, isStatement, optionalId) {
    this.next();
    const oldStrict = this.state.strict;
    this.state.strict = true;
    this.parseClassId(node, isStatement, optionalId);
    this.parseClassSuper(node);
    node.body = this.parseClassBody(!!node.superClass, oldStrict);
    return this.finishNode(node, isStatement ? "ClassDeclaration" : "ClassExpression");
  }
  isClassProperty() {
    return this.match(25) || this.match(9) || this.match(4) || this.match(22) && this.hasPrecedingLineBreak();
  }
  isClassMethod() {
    return this.match(6);
  }
  nameIsConstructor(key) {
    return key.type === "Identifier" && key.name === "constructor" || key.type === "StringLiteral" && key.value === "constructor";
  }
  isNonstaticConstructor(method) {
    return !method.computed && !method.static && this.nameIsConstructor(method.key);
  }
  parseClassBody(hadSuperClass, oldStrict) {
    this.classScope.enter();
    const state = {
      hadConstructor: false,
      hadSuperClass
    };
    let decorators = [];
    const classBody = this.startNode();
    classBody.body = [];
    this.expect(2);
    while (!this.match(4)) {
      if (this.eat(9)) {
        if (decorators.length > 0) {
          throw this.raise(Errors.DecoratorSemicolon, this.state.lastTokEndLoc);
        }
        continue;
      }
      if (this.match(22)) {
        decorators.push(this.parseDecorator());
        continue;
      }
      const member = this.startNode();
      if (decorators.length) {
        member.decorators = decorators;
        this.resetStartLocationFromNode(member, decorators[0]);
        decorators = [];
      }
      this.parseClassMember(classBody, member, state);
    }
    this.state.strict = oldStrict;
    this.next();
    if (decorators.length) {
      throw this.raise(Errors.TrailingDecorator, this.state.startLoc);
    }
    this.classScope.exit();
    return this.finishNode(classBody, "ClassBody");
  }
  parseClassMemberFromModifier(classBody, member) {
    const key = this.parseIdentifier(true);
    if (this.isClassMethod()) {
      const method = member;
      method.kind = "method";
      method.computed = false;
      method.key = key;
      method.static = false;
      this.pushClassMethod(classBody, method, false, false, false, false);
      return true;
    } else if (this.isClassProperty()) {
      const prop = member;
      prop.computed = false;
      prop.key = key;
      prop.static = false;
      classBody.body.push(this.parseClassProperty(prop));
      return true;
    }
    this.resetPreviousNodeTrailingComments(key);
    return false;
  }
  parseClassMember(classBody, member, state) {
    const isStatic = this.isContextual(103);
    if (isStatic) {
      if (this.parseClassMemberFromModifier(classBody, member)) {
        return;
      }
      if (this.eat(2)) {
        this.parseClassStaticBlock(classBody, member);
        return;
      }
    }
    this.parseClassMemberWithIsStatic(classBody, member, state, isStatic);
  }
  parseClassMemberWithIsStatic(classBody, member, state, isStatic) {
    const publicMethod = member;
    const privateMethod = member;
    const publicProp = member;
    const privateProp = member;
    const accessorProp = member;
    const method = publicMethod;
    const publicMember = publicMethod;
    member.static = isStatic;
    this.parsePropertyNamePrefixOperator(member);
    if (this.eat(51)) {
      method.kind = "method";
      const isPrivateName = this.match(137);
      this.parseClassElementName(method);
      this.parsePostMemberNameModifiers(method);
      if (isPrivateName) {
        this.pushClassPrivateMethod(classBody, privateMethod, true, false);
        return;
      }
      if (this.isNonstaticConstructor(publicMethod)) {
        this.raise(Errors.ConstructorIsGenerator, publicMethod.key);
      }
      this.pushClassMethod(classBody, publicMethod, true, false, false, false);
      return;
    }
    const isContextual = !this.state.containsEsc && tokenIsIdentifier(this.state.type);
    const key = this.parseClassElementName(member);
    const maybeContextualKw = isContextual ? key.name : null;
    const isPrivate = this.isPrivateName(key);
    const maybeQuestionTokenStartLoc = this.state.startLoc;
    this.parsePostMemberNameModifiers(publicMember);
    if (this.isClassMethod()) {
      method.kind = "method";
      if (isPrivate) {
        this.pushClassPrivateMethod(classBody, privateMethod, false, false);
        return;
      }
      const isConstructor = this.isNonstaticConstructor(publicMethod);
      let allowsDirectSuper = false;
      if (isConstructor) {
        publicMethod.kind = "constructor";
        if (publicMethod.decorators && publicMethod.decorators.length > 0) {
          this.raise(Errors.DecoratorConstructor, member);
        }
        if (state.hadConstructor && !this.hasPlugin("typescript")) {
          this.raise(Errors.DuplicateConstructor, key);
        }
        if (isConstructor && this.hasPlugin("typescript") && member.override) {
          this.raise(Errors.OverrideOnConstructor, key);
        }
        state.hadConstructor = true;
        allowsDirectSuper = state.hadSuperClass;
      }
      this.pushClassMethod(classBody, publicMethod, false, false, isConstructor, allowsDirectSuper);
    } else if (this.isClassProperty()) {
      if (isPrivate) {
        this.pushClassPrivateProperty(classBody, privateProp);
      } else {
        this.pushClassProperty(classBody, publicProp);
      }
    } else if (maybeContextualKw === "async" && !this.isLineTerminator()) {
      this.resetPreviousNodeTrailingComments(key);
      const isGenerator = this.eat(51);
      if (publicMember.optional) {
        this.unexpected(maybeQuestionTokenStartLoc);
      }
      method.kind = "method";
      const isPrivate2 = this.match(137);
      this.parseClassElementName(method);
      this.parsePostMemberNameModifiers(publicMember);
      if (isPrivate2) {
        this.pushClassPrivateMethod(classBody, privateMethod, isGenerator, true);
      } else {
        if (this.isNonstaticConstructor(publicMethod)) {
          this.raise(Errors.ConstructorIsAsync, publicMethod.key);
        }
        this.pushClassMethod(classBody, publicMethod, isGenerator, true, false, false);
      }
    } else if ((maybeContextualKw === "get" || maybeContextualKw === "set") && !(this.match(51) && this.isLineTerminator())) {
      this.resetPreviousNodeTrailingComments(key);
      method.kind = maybeContextualKw;
      const isPrivate2 = this.match(137);
      this.parseClassElementName(publicMethod);
      if (isPrivate2) {
        this.pushClassPrivateMethod(classBody, privateMethod, false, false);
      } else {
        if (this.isNonstaticConstructor(publicMethod)) {
          this.raise(Errors.ConstructorIsAccessor, publicMethod.key);
        }
        this.pushClassMethod(classBody, publicMethod, false, false, false, false);
      }
      this.checkGetterSetterParams(publicMethod);
    } else if (maybeContextualKw === "accessor" && !this.isLineTerminator()) {
      this.expectPlugin("decoratorAutoAccessors");
      this.resetPreviousNodeTrailingComments(key);
      const isPrivate2 = this.match(137);
      this.parseClassElementName(publicProp);
      this.pushClassAccessorProperty(classBody, accessorProp, isPrivate2);
    } else if (this.isLineTerminator()) {
      if (isPrivate) {
        this.pushClassPrivateProperty(classBody, privateProp);
      } else {
        this.pushClassProperty(classBody, publicProp);
      }
    } else {
      this.unexpected();
    }
  }
  parseClassElementName(member) {
    const {
      type,
      value
    } = this.state;
    if ((type === 131 || type === 133) && member.static && value === "prototype") {
      this.raise(Errors.StaticPrototype, this.state.startLoc);
    }
    if (type === 137) {
      if (value === "constructor") {
        this.raise(Errors.ConstructorClassPrivateField, this.state.startLoc);
      }
      const key = this.parsePrivateName();
      member.key = key;
      return key;
    }
    this.parsePropertyName(member);
    return member.key;
  }
  parseClassStaticBlock(classBody, member) {
    this.scope.enter(576 | 128 | 16);
    const oldLabels = this.state.labels;
    this.state.labels = [];
    this.prodParam.enter(0);
    const body = member.body = [];
    this.parseBlockOrModuleBlockBody(body, void 0, false, 4);
    this.prodParam.exit();
    this.scope.exit();
    this.state.labels = oldLabels;
    classBody.body.push(this.finishNode(member, "StaticBlock"));
    if (member.decorators?.length) {
      this.raise(Errors.DecoratorStaticBlock, member);
    }
  }
  pushClassProperty(classBody, prop) {
    if (!prop.computed && this.nameIsConstructor(prop.key)) {
      this.raise(Errors.ConstructorClassField, prop.key);
    }
    classBody.body.push(this.parseClassProperty(prop));
  }
  pushClassPrivateProperty(classBody, prop) {
    const node = this.parseClassPrivateProperty(prop);
    classBody.body.push(node);
    this.classScope.declarePrivateName(this.getPrivateNameSV(node.key), 0, node.key.start);
  }
  pushClassAccessorProperty(classBody, prop, isPrivate) {
    if (!isPrivate && !prop.computed && this.nameIsConstructor(prop.key)) {
      this.raise(Errors.ConstructorClassField, prop.key);
    }
    const node = this.parseClassAccessorProperty(prop);
    classBody.body.push(node);
    if (isPrivate) {
      this.classScope.declarePrivateName(this.getPrivateNameSV(node.key), 0, node.key.start);
    }
  }
  pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper) {
    classBody.body.push(this.parseMethod(method, isGenerator, isAsync, isConstructor, allowsDirectSuper, "ClassMethod", true));
  }
  pushClassPrivateMethod(classBody, method, isGenerator, isAsync) {
    const node = this.parseMethod(method, isGenerator, isAsync, false, false, "ClassPrivateMethod", true);
    classBody.body.push(node);
    const kind = node.kind === "get" ? node.static ? 6 : 2 : node.kind === "set" ? node.static ? 5 : 1 : 0;
    this.declareClassPrivateMethodInScope(node, kind);
  }
  declareClassPrivateMethodInScope(node, kind) {
    this.classScope.declarePrivateName(this.getPrivateNameSV(node.key), kind, node.key.start);
  }
  parsePostMemberNameModifiers(methodOrProp) {
  }
  parseClassPrivateProperty(node) {
    this.parseInitializer(node);
    this.semicolon();
    return this.finishNode(node, "ClassPrivateProperty");
  }
  parseClassProperty(node) {
    this.parseInitializer(node);
    this.semicolon();
    return this.finishNode(node, "ClassProperty");
  }
  parseClassAccessorProperty(node) {
    this.parseInitializer(node);
    this.semicolon();
    return this.finishNode(node, "ClassAccessorProperty");
  }
  parseInitializer(node) {
    this.scope.enter(576 | 16);
    this.expressionScope.enter(sharedExpressionScope);
    this.prodParam.enter(0);
    node.value = this.eat(25) ? this.parseMaybeAssignAllowIn() : null;
    this.expressionScope.exit();
    this.prodParam.exit();
    this.scope.exit();
  }
  parseClassId(node, isStatement, optionalId, bindingType = 8331) {
    if (tokenIsIdentifier(this.state.type)) {
      node.id = this.parseIdentifier();
      this.checkStrictBindReservedWord(node.id, bindingType);
      if (isStatement) {
        this.declareNameFromIdentifier(node.id, bindingType);
      }
    } else {
      if (optionalId || !isStatement) {
        node.id = null;
      } else {
        throw this.raise(Errors.MissingClassName, this.state.startLoc);
      }
    }
  }
  parseClassSuper(node) {
    if (this.eat(77)) {
      this.state.canStartArrow = false;
      this.classHeritageStart = this.state.start;
      node.superClass = this.parseExprSubscripts();
    } else {
      node.superClass = null;
    }
  }
  parseStructDeclaration(node, optionalId) {
    this.next();
    const oldStrict = this.state.strict;
    this.state.strict = true;
    this.parseClassId(node, true, optionalId);
    this.parseClassSuper(node);
    node.body = this.parseStructBody(!!node.superClass, oldStrict);
    return this.finishNode(node, "StructDeclaration");
  }
  parseStructBody(hadSuperClass, oldStrict) {
    this.classScope.enter();
    const state = {
      hadConstructor: false,
      hadSuperClass
    };
    const structBody = this.startNode();
    structBody.body = [];
    this.expect(2);
    while (!this.match(4)) {
      if (this.eat(9)) {
        continue;
      }
      const member = this.startNode();
      this.parseClassMember(structBody, member, state);
    }
    this.state.strict = oldStrict;
    this.next();
    this.classScope.exit();
    return this.finishNode(structBody, "StructBody");
  }
  parseExport(node, decorators) {
    const maybeDefaultIdentifier = this.parseMaybeImportPhase(node, true);
    const hasDefault = this.maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier);
    const parseAfterDefault = !hasDefault || this.eat(8);
    const hasStar = parseAfterDefault && this.eatExportStar(node);
    const hasNamespace = hasStar && this.maybeParseExportNamespaceSpecifier(node);
    const parseAfterNamespace = parseAfterDefault && !hasNamespace;
    if (hasStar && !hasNamespace) {
      if (hasDefault) this.unexpected();
      if (decorators) {
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      }
      if (node.phase === "defer") {
        this.raise(Errors.DeferExportInvalidAll, node);
      }
      this.parseExportFrom(node, true);
      this.sawUnambiguousESM = true;
      return this.finishNode(node, "ExportAllDeclaration");
    }
    const hasSpecifiers = parseAfterNamespace && this.maybeParseExportNamedSpecifiers(node);
    const isFromRequired = hasDefault || hasStar || node.phase === "defer" || hasSpecifiers && node.specifiers[0]?.type === "ExportNamespaceSpecifier";
    if (hasDefault && parseAfterDefault && !hasStar && !hasSpecifiers) {
      this.unexpected(null, 2);
    }
    let hasDeclaration;
    if (isFromRequired || hasSpecifiers) {
      hasDeclaration = false;
      if (decorators) {
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      }
      this.parseExportFrom(node, isFromRequired);
    } else {
      hasDeclaration = this.maybeParseExportDeclaration(node);
    }
    if (isFromRequired || hasSpecifiers || hasDeclaration) {
      const node2 = node;
      this.checkNamedExport(node2, !!node2.source);
      if (node2.declaration?.type === "ClassDeclaration") {
        this.maybeTakeDecorators(decorators, node2.declaration, node2);
      } else if (decorators) {
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      }
      if (this.hasPlugin("deferredReexports")) node2.phase ??= null;
      this.sawUnambiguousESM = true;
      return this.finishNode(node2, "ExportNamedDeclaration");
    }
    if (this.eat(61)) {
      const node2 = node;
      const decl = this.parseExportDefaultExpression();
      node2.declaration = decl;
      if (decl.type === "ClassDeclaration") {
        this.maybeTakeDecorators(decorators, decl, node2);
      } else if (decorators) {
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      }
      this.checkDuplicateExports(node, "default");
      if (this.hasPlugin("exportDefaultFrom")) {
        if (decl.type === "Identifier" && decl.name === "from" && decl.end - decl.start === 4 && !decl.extra?.parenthesized) {
          this.raise(Errors.ExportDefaultFromAsIdentifier, decl);
        }
      }
      this.sawUnambiguousESM = true;
      return this.finishNode(node2, "ExportDefaultDeclaration");
    }
    throw this.unexpected(null, 2);
  }
  eatExportStar(_) {
    return this.eat(51);
  }
  maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier) {
    if (maybeDefaultIdentifier || this.isExportDefaultSpecifier()) {
      this.expectPlugin("exportDefaultFrom", maybeDefaultIdentifier?.start);
      const id = maybeDefaultIdentifier || this.parseIdentifier(true);
      const specifier = this.startNodeAtNode(id);
      specifier.exported = id;
      node.specifiers = [this.finishNode(specifier, "ExportDefaultSpecifier")];
      return true;
    }
    return false;
  }
  maybeParseExportNamespaceSpecifier(node) {
    if (this.isContextual(90)) {
      node.specifiers ??= [];
      const specifier = this.startNodeAt(this.state.lastTokStartLoc);
      this.next();
      specifier.exported = this.parseModuleExportName();
      node.specifiers.push(this.finishNode(specifier, "ExportNamespaceSpecifier"));
      return true;
    }
    return false;
  }
  maybeParseExportNamedSpecifiers(node) {
    if (this.match(2)) {
      const node2 = node;
      if (!node2.specifiers) node2.specifiers = [];
      const isTypeExport = node2.exportKind === "type";
      const startLoc = this.state.startLoc;
      this.setLoc(startLoc);
      const specifiers = this.parseExportSpecifiers(isTypeExport);
      if (this.isContextual(90) && !this.hasPrecedingLineBreak()) {
        this.expectPlugin("namespaceImportFilter");
        const specifier = this.startNodeAt(startLoc);
        specifier.exportsFilter = this.toNamespaceExportsFilter(specifiers);
        this.next();
        specifier.exported = this.parseModuleExportName();
        node2.specifiers.push(this.finishNode(specifier, "ExportNamespaceSpecifier"));
      } else {
        node2.specifiers.push(...specifiers);
      }
      node2.source = null;
      node2.attributes = [];
      node2.declaration = null;
      return true;
    }
    return false;
  }
  maybeParseExportDeclaration(node) {
    if (this.shouldParseExportDeclaration()) {
      node.specifiers = [];
      node.source = null;
      node.attributes = [];
      node.declaration = this.parseExportDeclaration(node);
      return true;
    }
    return false;
  }
  isAsyncFunction() {
    if (!this.isContextual(92)) return false;
    const next = this.nextTokenInLineStart();
    return this.isUnparsedContextual(next, "function");
  }
  parseExportDefaultExpression() {
    const expr = this.startNode();
    if (this.match(64)) {
      this.next();
      return this.parseFunction(expr, 1 | 4);
    } else if (this.isAsyncFunction()) {
      this.next();
      this.next();
      return this.parseFunction(expr, 1 | 4 | 8);
    }
    if (this.match(76)) {
      return this.parseClass(expr, true, true);
    }
    if (this.isContextual(104)) {
      const next = this.nextTokenInLineStart();
      const nextCh = this.codePointAtPos(next);
      if (nextCh === 123 || this.chStartsBindingIdentifier(nextCh, next)) {
        this.expectPlugin("structs");
        return this.parseStructDeclaration(expr, true);
      }
    }
    if (this.match(22)) {
      return this.parseClass(this.maybeTakeDecorators(this.parseDecorators(false), this.startNode()), true, true);
    }
    if (this.match(71) || this.match(70) || this.isLet() && !this.isReservedWordOnNewLineAfterLet(this.nextTokenStart()) || this.isUsing() || this.isAwaitUsing()) {
      throw this.raise(Errors.UnsupportedDefaultExport, this.state.startLoc);
    }
    const res = this.parseMaybeAssignAllowIn();
    this.semicolon();
    return res;
  }
  parseExportDeclaration(node) {
    if (this.match(76)) {
      const node2 = this.parseClass(this.startNode(), true, false);
      return node2;
    }
    if (this.isContextual(104) && this.nextTokenIsIdentifierOnSameLine()) {
      this.expectPlugin("structs");
      const node2 = this.parseStructDeclaration(this.startNode(), false);
      return node2;
    }
    if (this.isContextual(97)) {
      return this.parseVarStatement(this.startNode(), "let");
    }
    return this.parseStatementListItem();
  }
  isExportDefaultSpecifier() {
    const {
      type
    } = this.state;
    if (tokenIsIdentifier(type)) {
      if (type === 92 && !this.state.containsEsc || type === 97) {
        return false;
      }
      if ((type === 129 || type === 128 || type === 104) && !this.state.containsEsc) {
        const next2 = this.nextTokenStart();
        const nextChar = this.input.charCodeAt(next2);
        if (nextChar === 123 || this.chStartsBindingIdentifier(nextChar, next2) && !this.isUnparsedContextual(next2, "from")) {
          if (type !== 104) {
            this.expectOnePlugin(["flow", "typescript"]);
          }
          return false;
        }
      }
    } else if (!this.match(61)) {
      return false;
    }
    const next = this.nextTokenStart();
    const hasFrom = this.isUnparsedContextual(next, "from");
    if (this.input.charCodeAt(next) === 44 || tokenIsIdentifier(this.state.type) && hasFrom) {
      return true;
    }
    if (this.match(61) && hasFrom) {
      const nextAfterFrom = this.input.charCodeAt(this.hasPlugin("exportDefaultFrom") ? this.nextTokenStartSince(next + 4) : this.nextTokenInLineStartSince(next + 4));
      return nextAfterFrom === 34 || nextAfterFrom === 39;
    }
    return false;
  }
  parseExportFrom(node, expect) {
    if (this.eatContextual(95)) {
      node.source = this.parseImportSource();
      this.maybeParseImportAttributes(node);
    } else if (expect) {
      this.unexpected(null, 95);
    }
    this.semicolon();
  }
  shouldParseExportDeclaration() {
    const {
      type
    } = this.state;
    if (type === 22) {
      this.expectOnePlugin(["decorators", "decorators-legacy"]);
      if (this.hasPlugin("decorators")) {
        return true;
      }
    }
    if (this.isUsing()) {
      this.raise(Errors.UsingDeclarationExport, this.state.startLoc);
      return true;
    }
    if (this.isAwaitUsing()) {
      this.raise(Errors.UsingDeclarationExport, this.state.startLoc);
      return true;
    }
    return type === 70 || type === 71 || type === 64 || type === 76 || this.isLet() || this.isAsyncFunction() || this.isContextual(104) && this.nextTokenIsIdentifierOnSameLine();
  }
  checkNamedExport(node, isFrom) {
    if (node.specifiers?.length) {
      for (const specifier of node.specifiers) {
        const {
          exported
        } = specifier;
        const exportName = exported.type === "Identifier" ? exported.name : exported.value;
        this.checkDuplicateExports(specifier, exportName);
        if (!isFrom && specifier.type === "ExportSpecifier") {
          const {
            local
          } = specifier;
          if (local.type !== "Identifier") {
            this.raise(Errors.ExportBindingIsString, specifier, {
              localName: local.value,
              exportName,
              typeModifierIn: node.exportKind === "type" ? "declaration" : specifier.exportKind === "type" ? "specifier" : void 0
            });
          } else {
            this.checkReservedWord(local.name, local.start, true, false);
            this.scope.checkLocalExport(local);
          }
        }
      }
    } else if (node.declaration) {
      const decl = node.declaration;
      if (decl.type === "FunctionDeclaration" || decl.type === "ClassDeclaration" || decl.type === "StructDeclaration") {
        const {
          id
        } = decl;
        if (!id) throw new Error("Assertion failure");
        this.checkDuplicateExports(node, id.name);
      } else if (decl.type === "VariableDeclaration") {
        for (const declaration of decl.declarations) {
          this.checkDeclaration(declaration.id);
        }
      }
    }
  }
  checkDeclaration(node) {
    if (node.type === "Identifier") {
      this.checkDuplicateExports(node, node.name);
    } else if (node.type === "ObjectPattern") {
      for (const prop of node.properties) {
        this.checkDeclaration(prop);
      }
    } else if (node.type === "ArrayPattern") {
      for (const elem of node.elements) {
        if (elem) {
          this.checkDeclaration(elem);
        }
      }
    } else if (node.type === "ObjectProperty") {
      this.checkDeclaration(node.value);
    } else if (node.type === "RestElement") {
      this.checkDeclaration(node.argument);
    } else if (node.type === "AssignmentPattern") {
      this.checkDeclaration(node.left);
    }
  }
  checkDuplicateExports(node, exportName) {
    if (this.exportedIdentifiers.has(exportName)) {
      if (exportName === "default") {
        this.raise(Errors.DuplicateDefaultExport, node);
      } else {
        this.raise(Errors.DuplicateExport, node, {
          exportName
        });
      }
    }
    this.exportedIdentifiers.add(exportName);
  }
  parseExportSpecifiers(isInTypeExport) {
    const nodes = [];
    let first = true;
    this.expect(2);
    while (!this.eat(4)) {
      if (first) {
        first = false;
      } else {
        this.expect(8);
        if (this.eat(4)) break;
      }
      const isMaybeTypeOnly = this.isContextual(129);
      const isString = this.match(133);
      const node = this.startNode();
      node.local = this.parseModuleExportName();
      nodes.push(this.parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly));
    }
    return nodes;
  }
  parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly) {
    if (this.eatContextual(90)) {
      node.exported = this.parseModuleExportName();
    } else if (isString) {
      node.exported = this.cloneStringLiteral(node.local);
    } else if (!node.exported) {
      node.exported = this.cloneIdentifier(node.local);
    }
    return this.finishNode(node, "ExportSpecifier");
  }
  parseModuleExportName() {
    if (this.match(133)) {
      const result = this.parseStringLiteral(this.state.value);
      const surrogate = loneSurrogate.exec(result.value);
      if (surrogate) {
        this.raise(Errors.ModuleExportNameHasLoneSurrogate, result, {
          surrogateCharCode: surrogate[0].charCodeAt(0)
        });
      }
      return result;
    }
    return this.parseIdentifier(true);
  }
  toNamespaceExportsFilter(specifiers) {
    const seen = /* @__PURE__ */ new Set();
    return specifiers.map((specifier) => {
      let name, alias, kind;
      if (specifier.type === "ImportSpecifier") {
        ({
          imported: name,
          local: alias,
          importKind: kind
        } = specifier);
      } else {
        ({
          local: name,
          exported: alias,
          exportKind: kind
        } = specifier);
      }
      const nameString = name.type === "Identifier" ? name.name : this.isStringModuleExportName(name) ? name.value : null;
      if (nameString !== null) {
        if (seen.has(nameString)) {
          this.raise(Errors.FilteredNamespaceDuplicateName, name, {
            name: nameString
          });
        }
        seen.add(nameString);
      }
      let invalid = false;
      if (alias.start !== name.start) {
        this.raise(Errors.FilteredNamespaceRename, alias);
        invalid = true;
      }
      if (kind === "type" || kind === "typeof") {
        this.raise(Errors.FilteredNamespaceTypeModifier, specifier);
        invalid = true;
      }
      if (invalid) {
        return specifier;
      }
      this.replaceNodeInPendingComments(specifier, name);
      return name;
    });
  }
  checkImportPhase(node) {
    if (node.phase == null) {
      return;
    }
    const {
      specifiers
    } = node;
    const singleBindingType = specifiers.length === 1 ? specifiers[0].type : null;
    if (node.phase === "source") {
      if (singleBindingType !== "ImportDefaultSpecifier") {
        this.raise(Errors.SourcePhaseImportRequiresDefault, node);
      }
    } else if (node.phase === "defer") {
      if (singleBindingType !== "ImportNamespaceSpecifier") {
        this.raise(Errors.DeferImportRequiresNamespace, node);
      }
    }
  }
  isPotentialImportPhase(isExport) {
    if (isExport) {
      if (!this.isContextual(94)) return false;
      const ch = this.lookaheadCharCode();
      return ch === 123 || ch === 42;
    }
    return this.isContextual(102) || this.isContextual(94);
  }
  applyImportPhase(node, isExport, phase, loc) {
    if (isExport) {
      if (phase === "defer") {
        this.expectPlugin("deferredReexports", loc);
        node.phase = "defer";
      }
      return;
    }
    if (phase === "source") {
      this.expectPlugin("sourcePhaseImports", loc);
      node.phase = "source";
    } else if (phase === "defer") {
      this.expectPlugin("deferredImportEvaluation", loc);
      node.phase = "defer";
    } else if (this.hasPlugin("sourcePhaseImports") || this.hasPlugin("deferredImportEvaluation")) {
      node.phase = null;
    }
  }
  parseMaybeImportPhase(node, isExport) {
    if (!this.isPotentialImportPhase(isExport)) {
      this.applyImportPhase(node, isExport, null);
      return null;
    }
    const phaseIdentifier = this.startNode();
    const phaseIdentifierName = this.parseIdentifierName(true);
    const {
      type
    } = this.state;
    const isImportPhase = tokenIsKeywordOrIdentifier(type) ? type !== 95 || this.lookaheadCharCode() === 102 : type !== 8;
    if (isImportPhase) {
      this.applyImportPhase(node, isExport, phaseIdentifierName, phaseIdentifier.start);
      return null;
    } else {
      this.applyImportPhase(node, isExport, null);
      return this.createIdentifier(phaseIdentifier, phaseIdentifierName);
    }
  }
  isPrecedingIdImportPhase(phase) {
    const {
      type
    } = this.state;
    return tokenIsIdentifier(type) ? type !== 95 || this.lookaheadCharCode() === 102 : type !== 8;
  }
  parseImport(node) {
    if (this.match(133)) {
      return this.parseImportSourceAndAttributes(node);
    }
    return this.parseImportSpecifiersAndAfter(node, this.parseMaybeImportPhase(node, false));
  }
  parseImportSpecifiersAndAfter(node, maybeDefaultIdentifier) {
    node.specifiers = [];
    const hasDefault = this.maybeParseDefaultImportSpecifier(node, maybeDefaultIdentifier);
    const parseNext = !hasDefault || this.eat(8);
    const hasStar = parseNext && this.maybeParseStarImportSpecifier(node);
    if (parseNext && !hasStar) this.parseNamedOrFilteredImportSpecifiers(node);
    this.expectContextual(95);
    return this.parseImportSourceAndAttributes(node);
  }
  parseImportSourceAndAttributes(node) {
    node.specifiers ??= [];
    node.source = this.parseImportSource();
    this.maybeParseImportAttributes(node);
    this.checkImportPhase(node);
    this.semicolon();
    this.sawUnambiguousESM = true;
    return this.finishNode(node, "ImportDeclaration");
  }
  parseImportSource() {
    if (!this.match(133)) this.unexpected();
    return this.parseExprAtom();
  }
  parseImportSpecifierLocal(node, specifier, type) {
    specifier.local = this.parseIdentifier();
    node.specifiers.push(this.finishImportSpecifier(specifier, type));
  }
  finishImportSpecifier(specifier, type) {
    this.checkLVal(specifier.local, {
      type
    }, 8201);
    return this.finishNode(specifier, type);
  }
  parseImportAttributes() {
    this.expect(2);
    const attrs = [];
    const attrNames = /* @__PURE__ */ new Set();
    do {
      if (this.match(4)) {
        break;
      }
      const node = this.startNode();
      const keyName = this.state.value;
      if (attrNames.has(keyName)) {
        this.raise(Errors.ModuleAttributesWithDuplicateKeys, this.state.startLoc, {
          key: keyName
        });
      }
      attrNames.add(keyName);
      if (this.match(133)) {
        node.key = this.parseStringLiteral(keyName);
      } else {
        node.key = this.parseIdentifier(true);
      }
      this.expect(10);
      if (!this.match(133)) {
        throw this.raise(Errors.ModuleAttributeInvalidValue, this.state.startLoc);
      }
      node.value = this.parseStringLiteral(this.state.value);
      attrs.push(this.finishNode(node, "ImportAttribute"));
    } while (this.eat(8));
    this.expect(4);
    return attrs;
  }
  maybeParseImportAttributes(node) {
    let attributes;
    if (this.match(72)) {
      if (this.hasPrecedingLineBreak() && this.lookaheadCharCode() === 40) {
        return;
      }
      this.next();
      attributes = this.parseImportAttributes();
    } else {
      attributes = [];
    }
    node.attributes = attributes;
  }
  maybeParseDefaultImportSpecifier(node, maybeDefaultIdentifier) {
    if (maybeDefaultIdentifier) {
      const specifier = this.startNodeAtNode(maybeDefaultIdentifier);
      specifier.local = maybeDefaultIdentifier;
      node.specifiers.push(this.finishImportSpecifier(specifier, "ImportDefaultSpecifier"));
      return true;
    } else if (tokenIsKeywordOrIdentifier(this.state.type)) {
      this.parseImportSpecifierLocal(node, this.startNode(), "ImportDefaultSpecifier");
      return true;
    }
    return false;
  }
  maybeParseStarImportSpecifier(node) {
    if (this.match(51)) {
      const specifier = this.startNode();
      this.next();
      this.expectContextual(90);
      this.parseImportSpecifierLocal(node, specifier, "ImportNamespaceSpecifier");
      return true;
    }
    return false;
  }
  parseNamedOrFilteredImportSpecifiers(node) {
    const startLoc = this.state.startLoc;
    this.setLoc(startLoc);
    const specifiersStart = node.specifiers.length;
    this.parseNamedImportSpecifiers(node);
    if (this.isContextual(90)) {
      this.expectPlugin("namespaceImportFilter");
      const specifier = this.startNodeAt(startLoc);
      specifier.exportsFilter = this.toNamespaceExportsFilter(node.specifiers.splice(specifiersStart));
      this.next();
      this.parseImportSpecifierLocal(node, specifier, "ImportNamespaceSpecifier");
      return;
    }
    const isInTypeOnlyImport = node.importKind === "type" || node.importKind === "typeof";
    for (let i = specifiersStart; i < node.specifiers.length; i++) {
      this.checkImportSpecifier(node.specifiers[i], isInTypeOnlyImport);
    }
  }
  parseNamedImportSpecifiers(node) {
    let first = true;
    this.expect(2);
    while (!this.eat(4)) {
      if (first) {
        first = false;
      } else {
        if (this.eat(10)) {
          throw this.raise(Errors.DestructureNamedImport, this.state.startLoc);
        }
        this.expect(8);
        if (this.eat(4)) break;
      }
      const specifier = this.startNode();
      const importedIsString = this.match(133);
      const isMaybeTypeOnly = this.isContextual(129);
      specifier.imported = this.parseModuleExportName();
      const importSpecifier = this.parseImportSpecifier(specifier, importedIsString, node.importKind === "type" || node.importKind === "typeof", isMaybeTypeOnly);
      node.specifiers.push(importSpecifier);
    }
  }
  parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly) {
    if (this.eatContextual(90)) {
      specifier.local = this.parseIdentifier();
    } else {
      specifier.local ??= this.cloneIdentifier(specifier.imported);
    }
    return this.finishNode(specifier, "ImportSpecifier");
  }
  checkImportSpecifier(specifier, isInTypeOnlyImport, bindingType = 8201, checkReservedWord = true) {
    const {
      imported,
      local
    } = specifier;
    if (this.isStringModuleExportName(local)) {
      throw this.raise(Errors.ImportBindingIsString, specifier, {
        importName: imported.value
      });
    }
    if (checkReservedWord && local.start === imported.start) {
      this.checkReservedWord(local.name, local.start, true, true);
    }
    this.checkLVal(local, {
      type: "ImportSpecifier"
    }, bindingType);
  }
  isStringModuleExportName(node) {
    return node.type === "StringLiteral" || node.type === "Literal";
  }
  isThisParam(param) {
    return param.type === "Identifier" && param.name === "this";
  }
};
var keywordAndTSRelationalOperator = /in(?:stanceof)?|as|satisfies/y;
function nonNull(x) {
  if (x == null) {
    throw new Error(`Unexpected ${x} value.`);
  }
  return x;
}
function assert(x) {
  if (!x) {
    throw new Error("Assert fail");
  }
}
var TSErrorTemplates = {
  AbstractMethodHasImplementation: ({
    methodName
  }) => `Method '${methodName}' cannot have an implementation because it is marked abstract.`,
  AbstractPropertyHasInitializer: ({
    propertyName
  }) => `Property '${propertyName}' cannot have an initializer because it is marked abstract.`,
  AccessorCannotBeOptional: "An 'accessor' property cannot be declared optional.",
  AccessorCannotDeclareThisParameter: "'get' and 'set' accessors cannot declare 'this' parameters.",
  AccessorCannotHaveTypeParameters: "An accessor cannot have type parameters.",
  ClassMethodHasDeclare: "Class methods cannot have the 'declare' modifier.",
  ClassMethodHasReadonly: "Class methods cannot have the 'readonly' modifier.",
  ConstInitializerMustBeStringOrNumericLiteralOrLiteralEnumReference: "A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference.",
  ConstructorHasTypeParameters: "Type parameters cannot appear on a constructor declaration.",
  DeclaratorDefiniteAssertionRequiresTypeAnnotation: "Declarations with definite assignment assertions must also have type annotations.",
  DeclaratorDefiniteAssertionWithInitializer: "Declarations with initializers cannot also have definite assignment assertions.",
  DeclareAccessor: ({
    kind
  }) => `'declare' is not allowed in ${kind}ters.`,
  DeclareClassFieldHasInitializer: "Initializers are not allowed in ambient contexts.",
  DeclareFunctionHasImplementation: "An implementation cannot be declared in ambient contexts.",
  DecoratorAbstractMethod: ({
    kind
  }) => `Decorators can't be used with ${kind.startsWith("a") ? "an" : "a"} ${kind}.`,
  DuplicateAccessibilityModifier: ({
    modifier
  }) => `Accessibility modifier already seen: '${modifier}'.`,
  DuplicateModifier: ({
    modifier
  }) => `Duplicate modifier: '${modifier}'.`,
  EmptyHeritageClauseType: ({
    token
  }) => `'${token}' list cannot be empty.`,
  EmptyNamespaceName: "Namespace must be given a name.",
  EmptyTypeArguments: "Type argument list cannot be empty.",
  EmptyTypeParameters: "Type parameter list cannot be empty.",
  ExpectedAmbientAfterExportDeclare: "'export declare' must be followed by an ambient declaration.",
  ExportAssignmentInTSNamespace: "An export assignment cannot be used in a namespace.",
  ExportInTSNamespace: "Export declarations are not permitted in a namespace.",
  ImportAliasHasImportType: "An import alias can not use 'import type'.",
  ImportInTSNamespace: "Import declarations in a namespace cannot reference a module.",
  IncompatibleModifiers: ({
    modifiers
  }) => `'${modifiers[0]}' modifier cannot be used with '${modifiers[1]}' modifier.`,
  IndexSignatureHasAbstract: "Index signatures cannot have the 'abstract' modifier.",
  IndexSignatureHasAccessibility: ({
    modifier
  }) => `Index signatures cannot have an accessibility modifier ('${modifier}').`,
  IndexSignatureHasDeclare: "Index signatures cannot have the 'declare' modifier.",
  IndexSignatureHasOverride: "'override' modifier cannot appear on an index signature.",
  IndexSignatureHasStatic: "Index signatures cannot have the 'static' modifier.",
  InitializerNotAllowedInAmbientContext: "Initializers are not allowed in ambient contexts.",
  InlineModuleDeclarationMustUseString: "`module ... {}` declarations must have a string name. Use `namespace ... {}` instead.",
  InvalidHeritageClauseType: ({
    token
  }) => `'${token}' list can only include identifiers or qualified-names with optional type arguments.`,
  InvalidModifierOnAwaitUsingDeclaration: (modifier) => `'${modifier}' modifier cannot appear on an await using declaration.`,
  InvalidModifierOnTypeMember: ({
    modifier
  }) => `'${modifier}' modifier cannot appear on a type member.`,
  InvalidModifierOnTypeParameter: ({
    modifier
  }) => `'${modifier}' modifier cannot appear on a type parameter.`,
  InvalidModifierOnTypeParameterPositions: ({
    modifier
  }) => `'${modifier}' modifier can only appear on a type parameter of a class, interface or type alias.`,
  InvalidModifierOnUsingDeclaration: (modifier) => `'${modifier}' modifier cannot appear on a using declaration.`,
  InvalidModifiersOrder: ({
    orderedModifiers
  }) => `'${orderedModifiers[0]}' modifier must precede '${orderedModifiers[1]}' modifier.`,
  InvalidNamespaceName: (value) => `Namespace name cannot be '${value}'.`,
  InvalidPropertyAccessAfterInstantiationExpression: "Invalid property access after an instantiation expression. You can either wrap the instantiation expression in parentheses, or delete the type arguments.",
  InvalidTupleMemberLabel: "Tuple members must be labeled with a simple identifier.",
  MissingInterfaceName: "'interface' declarations must be followed by an identifier.",
  NamespaceExportInTSNamespace: "Global module exports may only appear at top level.",
  NonAbstractClassHasAbstractMethod: "Abstract methods can only appear within an abstract class.",
  NonClassMethodPropertyHasAbstractModifier: "'abstract' modifier can only appear on a class, method, or property declaration.",
  OptionalTypeBeforeRequired: "A required element cannot follow an optional element.",
  OverrideNotInSubClass: "This member cannot have an 'override' modifier because its containing class does not extend another class.",
  PatternIsOptional: "A binding pattern parameter cannot be optional in an implementation signature.",
  PrivateElementHasAbstract: "Private elements cannot have the 'abstract' modifier.",
  PrivateElementHasAccessibility: ({
    modifier
  }) => `Private elements cannot have an accessibility modifier ('${modifier}').`,
  ReadonlyForMethodSignature: "'readonly' modifier can only appear on a property declaration or index signature.",
  ReservedArrowTypeParam: "This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma, as in `<T,>() => ...`.",
  ReservedTypeAssertion: "This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead.",
  SetAccessorCannotHaveOptionalParameter: "A 'set' accessor cannot have an optional parameter.",
  SetAccessorCannotHaveRestParameter: "A 'set' accessor cannot have rest parameter.",
  SetAccessorCannotHaveReturnType: "A 'set' accessor cannot have a return type annotation.",
  SingleTypeParameterWithoutTrailingComma: ({
    typeParameterName
  }) => `Single type parameter ${typeParameterName} should have a trailing comma. Example usage: <${typeParameterName},>.`,
  StaticBlockCannotHaveModifier: "Static class blocks cannot have any modifier.",
  TupleOptionalAfterType: "A labeled tuple optional element must be declared using a question mark after the name and before the colon (`name?: type`), rather than after the type (`name: type?`).",
  TypeAnnotationAfterAssign: "Type annotations must come before default assignments, e.g. instead of `age = 25: number` use `age: number = 25`.",
  TypeImportCannotSpecifyDefaultAndNamed: "A type-only import can specify a default import or named bindings, but not both.",
  TypeModifierIsUsedInTypeExports: "The 'type' modifier cannot be used on a named export when 'export type' is used on its export statement.",
  TypeModifierIsUsedInTypeImports: "The 'type' modifier cannot be used on a named import when 'import type' is used on its import statement.",
  UnexpectedParameterInitializer: "A parameter initializer is only allowed in a function or constructor implementation.",
  UnexpectedParameterModifier: "A parameter property is only allowed in a constructor implementation.",
  UnexpectedReadonly: "'readonly' type modifier is only permitted on array and tuple literal types.",
  UnexpectedTypeAnnotation: "Did not expect a type annotation here.",
  UnexpectedTypeCastInParameter: "Unexpected type cast in parameter position.",
  UnexpectedTypeDeclaration: (type) => `'${type}' declarations can only be declared inside a block.`,
  UnsupportedImportTypeArgument: "Argument in a type import must be a string literal.",
  UnsupportedParameterPropertyKind: "A parameter property may not be declared using a binding pattern.",
  UnsupportedSignatureParameterKind: ({
    type
  }) => `Name in a signature must be an Identifier, ObjectPattern or ArrayPattern, instead got ${type}.`,
  UsingDeclarationInAmbientContext: (kind) => `'${kind}' declarations are not allowed in ambient contexts.`
};
var TSErrors = ParseErrorEnum`typescript`(TSErrorTemplates);
function keywordTypeFromName(value) {
  switch (value) {
    case "any":
      return "TSAnyKeyword";
    case "boolean":
      return "TSBooleanKeyword";
    case "bigint":
      return "TSBigIntKeyword";
    case "never":
      return "TSNeverKeyword";
    case "number":
      return "TSNumberKeyword";
    case "object":
      return "TSObjectKeyword";
    case "string":
      return "TSStringKeyword";
    case "symbol":
      return "TSSymbolKeyword";
    case "undefined":
      return "TSUndefinedKeyword";
    case "unknown":
      return "TSUnknownKeyword";
    default:
      return void 0;
  }
}
function tsIsAccessModifier(modifier) {
  return modifier === "private" || modifier === "public" || modifier === "protected";
}
function tsIsVarianceAnnotations(modifier) {
  return modifier === "in" || modifier === "out";
}
function tsIsEntityName(node) {
  if (node.extra?.parenthesized) {
    return false;
  }
  switch (node.type) {
    case "Identifier":
      return true;
    case "MemberExpression":
      return !node.computed && tsIsEntityName(node.object);
    case "TSInstantiationExpression":
      return tsIsEntityName(node.expression);
    default:
      return false;
  }
}
function tsIsTypeCast(node) {
  switch (node.type) {
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
      return true;
    default:
      return false;
  }
}
function tsIsInvalidArrowParamsError(error, returnTypeStart) {
  if (error.pos >= returnTypeStart) return false;
  switch (error.reasonCode) {
    case "AwaitBindingIdentifier":
    case "AwaitExpressionFormalParameter":
    case "IllegalLanguageModeDirective":
    case "ParamDupe":
    case "StrictEvalArgumentsBinding":
    case "VarRedeclaration":
    case "YieldInParameter":
      return false;
    default:
      return true;
  }
}
function tsHasUnambiguousArrowParams(params) {
  if (!params?.length) return true;
  let first = params[0];
  if (first?.type === "AssignmentPattern" || first?.type === "AssignmentExpression") {
    first = first.left;
  }
  switch (first?.type) {
    case "RestElement":
    case "SpreadElement":
      return true;
    case "TSTypeCastExpression":
      return first.expression.type === "Identifier" || first.expression.type === "ThisExpression";
    case "Identifier":
      return !!first.typeAnnotation || !!first.optional;
    default:
      return false;
  }
}
var ClassMemberModifiers = buildModifiersMap(["declare", "private", "public", "protected", "override", "abstract", "readonly", "static"], ["in", "out"]);
var IndexSignatureModifiers = buildModifiersMap(["readonly"], ["declare", "abstract", "private", "protected", "public", "static", "override"]);
var BindingElementModifiers = buildModifiersMap(["public", "private", "protected", "override", "readonly"]);
var AccessModifiers = buildModifiersMap(["private", "public", "protected"]);
var typescript = (superClass) => class TypeScriptParserMixin extends superClass {
  getScopeHandler() {
    return TypeScriptScopeHandler;
  }
  tsIsIdentifier() {
    return tokenIsIdentifier(this.state.type);
  }
  tsTokenCanFollowModifier() {
    return this.match(0) || this.match(2) || this.match(51) || this.match(17) || this.match(137) || this.isLiteralPropertyName();
  }
  tsNextTokenOnSameLineAndCanFollowModifier() {
    this.next();
    if (this.hasPrecedingLineBreak()) {
      return false;
    }
    return this.tsTokenCanFollowModifier();
  }
  tsNextTokenCanFollowModifier() {
    if (this.match(103)) {
      this.next();
      return this.tsTokenCanFollowModifier();
    }
    return this.tsNextTokenOnSameLineAndCanFollowModifier();
  }
  tsParseModifier(modifiers, stopOnStartOfClassStaticBlock, hasSeenStaticModifier) {
    if (!tokenIsIdentifier(this.state.type) && this.state.type !== 54 && this.state.type !== 71) {
      return void 0;
    }
    const modifier = this.state.value;
    if (modifiers.has(modifier)) {
      if (hasSeenStaticModifier && this.match(103)) {
        return void 0;
      }
      if (stopOnStartOfClassStaticBlock && this.tsIsStartOfStaticBlocks()) {
        return void 0;
      }
      const escapedKeywordLoc = this.state.containsEsc && !tokenIsIdentifier(this.state.type) ? this.state.startLoc : null;
      if (escapedKeywordLoc) this.state.containsEsc = false;
      if (this.tsTryParse(this.tsNextTokenCanFollowModifier.bind(this))) {
        if (escapedKeywordLoc) {
          this.raise(Errors.InvalidEscapedReservedWord, escapedKeywordLoc, {
            reservedWord: modifier
          });
        }
        return modifier;
      }
      if (escapedKeywordLoc) this.state.containsEsc = true;
    }
    return void 0;
  }
  tsParseModifiers(modifiers, errorTemplate = TSErrors.InvalidModifierOnTypeMember, modified, stopOnStartOfClassStaticBlock = false) {
    const enforceOrder = (loc, modifier, before, after) => {
      if (modifier === before && modified[after]) {
        this.raise(TSErrors.InvalidModifiersOrder, loc, {
          orderedModifiers: [before, after]
        });
      }
    };
    const incompatible = (loc, modifier, mod1, mod2) => {
      if (modified[mod1] && modifier === mod2 || modified[mod2] && modifier === mod1) {
        this.raise(TSErrors.IncompatibleModifiers, loc, {
          modifiers: [mod1, mod2]
        });
      }
    };
    for (; ; ) {
      const {
        startLoc
      } = this.state;
      const modifier = this.tsParseModifier(modifiers, stopOnStartOfClassStaticBlock, modified.static);
      if (!modifier) break;
      if (tsIsAccessModifier(modifier)) {
        if (modified.accessibility) {
          this.raise(TSErrors.DuplicateAccessibilityModifier, startLoc, {
            modifier
          });
        } else {
          enforceOrder(startLoc, modifier, modifier, "override");
          enforceOrder(startLoc, modifier, modifier, "static");
          enforceOrder(startLoc, modifier, modifier, "readonly");
          modified.accessibility = modifier;
        }
      } else if (tsIsVarianceAnnotations(modifier)) {
        if (modified[modifier]) {
          this.raise(TSErrors.DuplicateModifier, startLoc, {
            modifier
          });
        }
        modified[modifier] = true;
        enforceOrder(startLoc, modifier, "in", "out");
      } else {
        if (Object.hasOwn(modified, modifier)) {
          this.raise(TSErrors.DuplicateModifier, startLoc, {
            modifier
          });
        } else {
          enforceOrder(startLoc, modifier, "static", "readonly");
          enforceOrder(startLoc, modifier, "static", "override");
          enforceOrder(startLoc, modifier, "override", "readonly");
          enforceOrder(startLoc, modifier, "abstract", "override");
          incompatible(startLoc, modifier, "declare", "override");
          incompatible(startLoc, modifier, "static", "abstract");
        }
        modified[modifier] = true;
      }
      if (!modifiers.get(modifier)) {
        this.raise(errorTemplate, startLoc, {
          modifier
        });
      }
    }
  }
  tsIsListTerminator(kind) {
    switch (kind) {
      case "EnumMembers":
      case "TypeMembers":
        return this.match(4);
      case "HeritageClauseElement":
        return this.match(2);
      case "TupleElementTypes":
        return this.match(1);
      case "TypeParametersOrArguments":
        return this.match(44);
    }
  }
  tsParseList(kind, parseElement) {
    const result = [];
    while (!this.tsIsListTerminator(kind)) {
      result.push(parseElement());
    }
    return result;
  }
  tsParseDelimitedList(kind, parseElement, refTrailingCommaPos) {
    return nonNull(this.tsParseDelimitedListWorker(kind, parseElement, true, refTrailingCommaPos));
  }
  tsParseDelimitedListWorker(kind, parseElement, expectSuccess, refTrailingCommaPos) {
    const result = [];
    let trailingCommaPos = -1;
    for (; ; ) {
      if (this.tsIsListTerminator(kind)) {
        break;
      }
      trailingCommaPos = -1;
      const element = parseElement();
      if (element == null) {
        return void 0;
      }
      result.push(element);
      if (this.eat(8)) {
        trailingCommaPos = this.state.lastTokStartLoc.index;
        continue;
      }
      if (this.tsIsListTerminator(kind)) {
        break;
      }
      if (expectSuccess) {
        this.expect(8);
      }
      return void 0;
    }
    if (refTrailingCommaPos) {
      refTrailingCommaPos.value = trailingCommaPos;
    }
    return result;
  }
  tsParseBracketedList(kind, parseElement, bracket, skipFirstToken, refTrailingCommaPos) {
    if (!skipFirstToken) {
      if (bracket) {
        this.expect(0);
      } else {
        this.expect(43);
      }
    }
    const result = this.tsParseDelimitedList(kind, parseElement, refTrailingCommaPos);
    if (bracket) {
      this.expect(1);
    } else {
      this.expect(44);
    }
    return result;
  }
  tsParseImportType() {
    const node = this.startNode();
    this.expect(79);
    this.expect(6);
    if (!this.match(133)) {
      this.raise(TSErrors.UnsupportedImportTypeArgument, this.state.startLoc);
      node.source = this.tsParseNonConditionalType();
    } else {
      node.source = this.parseStringLiteral(this.state.value);
    }
    if (this.eat(8)) {
      node.options = this.tsParseImportTypeOptions();
    } else {
      node.options = null;
    }
    this.expect(7);
    if (this.eat(12)) {
      node.qualifier = this.tsParseEntityName(1 | 2);
    }
    if (this.match(43)) {
      node.typeArguments = this.tsParseTypeArguments();
    }
    return this.finishNode(node, "TSImportType");
  }
  tsParseImportTypeOptions() {
    const node = this.startNode();
    this.expect(2);
    const withProperty = this.startNode();
    if (this.isContextual(72)) {
      withProperty.method = false;
      withProperty.key = this.parseIdentifier(true);
      withProperty.computed = false;
      withProperty.shorthand = false;
    } else {
      this.unexpected(null, 72);
    }
    this.expect(10);
    withProperty.value = this.tsParseImportTypeWithPropertyValue();
    node.properties = [this.finishObjectProperty(withProperty)];
    this.eat(8);
    this.expect(4);
    return this.finishNode(node, "ObjectExpression");
  }
  tsParseImportTypeWithPropertyValue() {
    const node = this.startNode();
    const properties = [];
    this.expect(2);
    while (!this.match(4)) {
      const type = this.state.type;
      if (tokenIsIdentifier(type) || type === 133) {
        properties.push(super.parsePropertyDefinition(null));
      } else {
        this.unexpected();
      }
      this.eat(8);
    }
    node.properties = properties;
    this.next();
    return this.finishNode(node, "ObjectExpression");
  }
  tsParseEntityName(flags) {
    let entity;
    if (flags & 1 && this.match(74)) {
      if (flags & 2) {
        entity = this.parseIdentifier(true);
      } else {
        const node = this.startNode();
        this.next();
        entity = this.finishNode(node, "ThisExpression");
      }
    } else {
      entity = this.parseIdentifier(!!(flags & 1));
    }
    while (this.eat(12)) {
      const node = this.startNodeAtNode(entity);
      node.left = entity;
      node.right = this.parseIdentifier(!!(flags & 1));
      entity = this.finishNode(node, "TSQualifiedName");
    }
    return entity;
  }
  tsParseTypeReference() {
    const node = this.startNode();
    node.typeName = this.tsParseEntityName(1);
    if (!this.hasPrecedingLineBreak() && this.match(43)) {
      node.typeArguments = this.tsParseTypeArguments();
    }
    return this.finishNode(node, "TSTypeReference");
  }
  tsParseThisTypePredicate(lhs) {
    this.next();
    const node = this.startNodeAtNode(lhs);
    node.parameterName = lhs;
    node.typeAnnotation = this.tsParseTypeAnnotation(false);
    node.asserts = false;
    return this.finishNode(node, "TSTypePredicate");
  }
  tsParseThisTypeNode() {
    const node = this.startNode();
    this.next();
    return this.finishNode(node, "TSThisType");
  }
  tsParseTypeQuery() {
    const node = this.startNode();
    this.expect(83);
    if (this.match(79)) {
      node.exprName = this.tsParseImportType();
    } else {
      node.exprName = this.tsParseEntityName(1);
    }
    if (!this.hasPrecedingLineBreak() && this.match(43)) {
      node.typeArguments = this.tsParseTypeArguments();
    }
    return this.finishNode(node, "TSTypeQuery");
  }
  tsParseInOutModifiers = this.tsParseModifiers.bind(this, buildModifiersMap(["in", "out"], ["const", "public", "private", "protected", "readonly", "declare", "abstract", "override"]), TSErrors.InvalidModifierOnTypeParameter);
  tsParseConstModifier = this.tsParseModifiers.bind(this, buildModifiersMap(["const"], ["in", "out"]), TSErrors.InvalidModifierOnTypeParameterPositions);
  tsParseInOutConstModifiers = this.tsParseModifiers.bind(this, buildModifiersMap(["in", "out", "const"], ["public", "private", "protected", "readonly", "declare", "abstract", "override"]), TSErrors.InvalidModifierOnTypeParameter);
  tsParseTypeParameter(parseModifiers) {
    const node = this.startNode();
    parseModifiers(node);
    node.name = this.tsParseTypeParameterName();
    node.constraint = this.tsEatThenParseType(77);
    node.default = this.tsEatThenParseType(25);
    return this.finishNode(node, "TSTypeParameter");
  }
  tsTryParseTypeParameters(parseModifiers) {
    if (this.match(43)) {
      return this.tsParseTypeParameters(parseModifiers);
    }
  }
  tsParseTypeParameters(parseModifiers) {
    const node = this.startNode();
    if (this.match(43) || this.match(141)) {
      this.next();
    } else {
      this.unexpected();
    }
    const refTrailingCommaPos = {
      value: -1
    };
    node.params = this.tsParseBracketedList("TypeParametersOrArguments", this.tsParseTypeParameter.bind(this, parseModifiers), false, true, refTrailingCommaPos);
    if (node.params.length === 0) {
      this.raise(TSErrors.EmptyTypeParameters, node);
    }
    if (refTrailingCommaPos.value !== -1) {
      this.addExtra(node, "trailingComma", refTrailingCommaPos.value);
    }
    return this.finishNode(node, "TSTypeParameterDeclaration");
  }
  tsFillSignature(returnToken, signature) {
    const returnTokenRequired = returnToken === 15;
    const paramsKey = "params";
    const returnTypeKey = "returnType";
    signature.typeParameters = this.tsTryParseTypeParameters(this.tsParseConstModifier);
    this.expect(6);
    signature[paramsKey] = this.tsParseBindingListForSignature();
    if (returnTokenRequired) {
      signature[returnTypeKey] = this.tsParseTypeOrTypePredicateAnnotation(returnToken);
    } else if (this.match(returnToken)) {
      signature[returnTypeKey] = this.tsParseTypeOrTypePredicateAnnotation(returnToken);
    }
  }
  tsParseBindingListForSignature() {
    const list = super.parseBindingList(7, 41, 2);
    for (const pattern of list) {
      const {
        type
      } = pattern;
      if (type === "AssignmentPattern" || type === "TSParameterProperty") {
        this.raise(TSErrors.UnsupportedSignatureParameterKind, pattern, {
          type
        });
      }
    }
    return list;
  }
  tsParseTypeMemberSemicolon() {
    if (!this.eat(8) && !this.isLineTerminator()) {
      this.expect(9);
    }
  }
  tsParseSignatureMember(kind, node) {
    this.tsFillSignature(10, node);
    this.tsParseTypeMemberSemicolon();
    return this.finishNode(node, kind);
  }
  tsIsUnambiguouslyIndexSignature() {
    this.next();
    if (tokenIsIdentifier(this.state.type)) {
      this.next();
      return this.match(10);
    }
    return false;
  }
  tsTryParseIndexSignature(node) {
    if (!(this.match(0) && this.tsLookAhead(this.tsIsUnambiguouslyIndexSignature.bind(this)))) {
      return;
    }
    this.expect(0);
    const id = this.parseIdentifier();
    id.typeAnnotation = this.tsParseTypeAnnotation();
    this.resetEndLocation(id);
    this.expect(1);
    node.parameters = [id];
    const type = this.tsTryParseTypeAnnotation();
    if (type) node.typeAnnotation = type;
    this.tsParseTypeMemberSemicolon();
    return this.finishNode(node, "TSIndexSignature");
  }
  tsParsePropertyOrMethodSignature(node, readonly) {
    if (this.eat(13)) node.optional = true;
    if (this.match(6) || this.match(43)) {
      if (readonly) {
        this.raise(TSErrors.ReadonlyForMethodSignature, node);
      }
      const method = node;
      if (method.kind && this.match(43)) {
        this.raise(TSErrors.AccessorCannotHaveTypeParameters, this.state.curPosition());
      }
      this.tsFillSignature(10, method);
      this.tsParseTypeMemberSemicolon();
      if (method.kind === "get") {
        if (method.params.length > 0) {
          this.raise(Errors.BadGetterArity, this.state.curPosition());
          if (this.isThisParam(method.params[0])) {
            this.raise(TSErrors.AccessorCannotDeclareThisParameter, this.state.curPosition());
          }
        }
      } else if (method.kind === "set") {
        if (method.params.length !== 1) {
          this.raise(Errors.BadSetterArity, this.state.curPosition());
        } else {
          const firstParameter = method.params[0];
          if (this.isThisParam(firstParameter)) {
            this.raise(TSErrors.AccessorCannotDeclareThisParameter, this.state.curPosition());
          }
          if (firstParameter.type === "Identifier" && firstParameter.optional) {
            this.raise(TSErrors.SetAccessorCannotHaveOptionalParameter, this.state.curPosition());
          }
          if (firstParameter.type === "RestElement") {
            this.raise(TSErrors.SetAccessorCannotHaveRestParameter, this.state.curPosition());
          }
        }
        if (method.returnType) {
          this.raise(TSErrors.SetAccessorCannotHaveReturnType, method.returnType);
        }
      } else {
        method.kind = "method";
      }
      return this.finishNode(method, "TSMethodSignature");
    } else {
      const property = node;
      if (readonly) property.readonly = true;
      const type = this.tsTryParseTypeAnnotation();
      if (type) property.typeAnnotation = type;
      this.tsParseTypeMemberSemicolon();
      return this.finishNode(property, "TSPropertySignature");
    }
  }
  tsParseTypeMember() {
    const node = this.startNode();
    if (this.match(6) || this.match(43)) {
      return this.tsParseSignatureMember("TSCallSignatureDeclaration", node);
    }
    if (this.match(73)) {
      const id = this.startNode();
      this.next();
      if (this.match(6) || this.match(43)) {
        return this.tsParseSignatureMember("TSConstructSignatureDeclaration", node);
      } else {
        node.key = this.createIdentifier(id, "new");
        return this.tsParsePropertyOrMethodSignature(node, false);
      }
    }
    this.tsParseModifiers(IndexSignatureModifiers, void 0, node);
    const idx = this.tsTryParseIndexSignature(node);
    if (idx) {
      return idx;
    }
    super.parsePropertyName(node);
    if (!node.computed && node.key.type === "Identifier" && (node.key.name === "get" || node.key.name === "set") && this.tsTokenCanFollowModifier()) {
      node.kind = node.key.name;
      super.parsePropertyName(node);
      if (!this.match(6) && !this.match(43)) {
        this.unexpected(null, 6);
      }
    }
    return this.tsParsePropertyOrMethodSignature(node, !!node.readonly);
  }
  tsParseTypeLiteral() {
    const node = this.startNode();
    node.members = this.tsParseObjectTypeMembers();
    return this.finishNode(node, "TSTypeLiteral");
  }
  tsParseObjectTypeMembers() {
    this.expect(2);
    const members = this.tsParseList("TypeMembers", this.tsParseTypeMember.bind(this));
    this.expect(4);
    return members;
  }
  tsIsStartOfMappedType() {
    this.next();
    if (this.eat(49)) {
      return this.isContextual(121);
    }
    if (this.isContextual(121)) {
      this.next();
    }
    if (!this.match(0)) {
      return false;
    }
    this.next();
    if (!this.tsIsIdentifier()) {
      return false;
    }
    this.next();
    return this.match(54);
  }
  tsParseMappedType() {
    const node = this.startNode();
    this.expect(2);
    if (this.match(49)) {
      node.readonly = this.state.value;
      this.next();
      this.expectContextual(121);
    } else if (this.eatContextual(121)) {
      node.readonly = true;
    }
    this.expect(0);
    node.key = this.tsParseTypeParameterName();
    node.constraint = this.tsExpectThenParseType(54);
    node.nameType = this.eatContextual(90) ? this.tsParseType() : null;
    this.expect(1);
    if (this.match(49)) {
      node.optional = this.state.value;
      this.next();
      this.expect(13);
    } else if (this.eat(13)) {
      node.optional = true;
    }
    node.typeAnnotation = this.tsTryParseType();
    this.semicolon();
    this.expect(4);
    return this.finishNode(node, "TSMappedType");
  }
  tsParseTupleType() {
    const node = this.startNode();
    node.elementTypes = this.tsParseBracketedList("TupleElementTypes", this.tsParseTupleElementType.bind(this), true, false);
    let seenOptionalElement = false;
    node.elementTypes.forEach((elementNode) => {
      const {
        type
      } = elementNode;
      if (seenOptionalElement && type !== "TSRestType" && type !== "TSOptionalType" && !(type === "TSNamedTupleMember" && elementNode.optional)) {
        this.raise(TSErrors.OptionalTypeBeforeRequired, elementNode);
      }
      seenOptionalElement ||= type === "TSNamedTupleMember" && elementNode.optional || type === "TSOptionalType";
    });
    return this.finishNode(node, "TSTupleType");
  }
  tsParseTupleElementType() {
    const restStartLoc = this.state.startLoc;
    const rest = this.eat(17);
    const {
      startLoc
    } = this.state;
    let labeled;
    let label;
    let optional;
    let type;
    const isWord = tokenIsKeywordOrIdentifier(this.state.type);
    const chAfterWord = isWord ? this.lookaheadCharCode() : null;
    if (chAfterWord === 58) {
      labeled = true;
      optional = false;
      label = this.parseIdentifier(true);
      this.expect(10);
      type = this.tsParseType();
    } else if (chAfterWord === 63) {
      optional = true;
      const wordName = this.state.value;
      const typeOrLabel = this.tsParseNonArrayType();
      if (this.lookaheadCharCode() === 58) {
        labeled = true;
        label = this.createIdentifier(this.startNodeAt(startLoc), wordName);
        this.expect(13);
        this.expect(10);
        type = this.tsParseType();
      } else {
        labeled = false;
        type = typeOrLabel;
        this.expect(13);
      }
    } else {
      type = this.tsParseType();
      optional = this.eat(13);
      labeled = this.eat(10);
    }
    if (labeled) {
      let labeledNode;
      if (label) {
        labeledNode = this.startNodeAt(startLoc);
        labeledNode.optional = optional;
        labeledNode.label = label;
        labeledNode.elementType = type;
        if (this.eat(13)) {
          labeledNode.optional = true;
          this.raise(TSErrors.TupleOptionalAfterType, this.state.lastTokStartLoc);
        }
      } else {
        labeledNode = this.startNodeAt(startLoc);
        labeledNode.optional = optional;
        this.raise(TSErrors.InvalidTupleMemberLabel, type);
        labeledNode.label = type;
        labeledNode.elementType = this.tsParseType();
      }
      type = this.finishNode(labeledNode, "TSNamedTupleMember");
    } else if (optional) {
      const optionalTypeNode = this.startNodeAt(startLoc);
      optionalTypeNode.typeAnnotation = type;
      type = this.finishNode(optionalTypeNode, "TSOptionalType");
    }
    if (rest) {
      const restNode = this.startNodeAt(restStartLoc);
      restNode.typeAnnotation = type;
      type = this.finishNode(restNode, "TSRestType");
    }
    return type;
  }
  tsParseParenthesizedType() {
    const node = this.startNode();
    this.expect(6);
    node.typeAnnotation = this.tsParseType();
    this.expect(7);
    return this.finishNode(node, "TSParenthesizedType");
  }
  tsParseFunctionOrConstructorType(type, abstract) {
    const node = this.startNode();
    if (type === "TSConstructorType") {
      node.abstract = !!abstract;
      if (abstract) this.next();
      this.next();
    }
    this.tsInAllowConditionalTypesContext(() => this.tsFillSignature(15, node));
    return this.finishNode(node, type);
  }
  tsParseLiteralTypeNode() {
    const node = this.startNode();
    switch (this.state.type) {
      case 134:
      case 135:
      case 133:
      case 81:
      case 82:
        node.literal = super.parseExprAtom();
        break;
      default:
        this.unexpected();
    }
    return this.finishNode(node, "TSLiteralType");
  }
  tsParseTemplateLiteralType() {
    const startLoc = this.state.startLoc;
    let curElt = this.parseTemplateElement(false);
    const quasis = [curElt];
    if (curElt.tail) {
      const node = this.startNodeAt(startLoc);
      const literal = this.startNodeAt(startLoc);
      literal.expressions = [];
      literal.quasis = quasis;
      node.literal = this.finishNode(literal, "TemplateLiteral");
      return this.finishNode(node, "TSLiteralType");
    } else {
      const substitutions = [];
      while (!curElt.tail) {
        substitutions.push(this.tsParseType());
        this.readTemplateContinuation();
        quasis.push(curElt = this.parseTemplateElement(false));
      }
      const node = this.startNodeAt(startLoc);
      node.types = substitutions;
      node.quasis = quasis;
      return this.finishNode(node, "TSTemplateLiteralType");
    }
  }
  parseTemplateSubstitution() {
    if (this.state.inType) return this.tsParseType();
    return super.parseTemplateSubstitution();
  }
  tsParseThisTypeOrThisTypePredicate() {
    const thisKeyword = this.tsParseThisTypeNode();
    if (this.isContextual(115) && !this.hasPrecedingLineBreak()) {
      return this.tsParseThisTypePredicate(thisKeyword);
    } else {
      return thisKeyword;
    }
  }
  tsParseNonArrayType() {
    switch (this.state.type) {
      case 133:
      case 134:
      case 135:
      case 81:
      case 82:
        return this.tsParseLiteralTypeNode();
      case 49:
        if (this.state.value === "-") {
          const node = this.startNode();
          const nextToken = this.lookahead();
          if (nextToken.type !== 134 && nextToken.type !== 135) {
            this.unexpected();
          }
          node.literal = this.parseMaybeUnary();
          return this.finishNode(node, "TSLiteralType");
        }
        break;
      case 74:
        return this.tsParseThisTypeOrThisTypePredicate();
      case 83:
        return this.tsParseTypeQuery();
      case 79:
        return this.tsParseImportType();
      case 2:
        return this.tsLookAhead(this.tsIsStartOfMappedType.bind(this)) ? this.tsParseMappedType() : this.tsParseTypeLiteral();
      case 0:
        return this.tsParseTupleType();
      case 6:
        if (!(this.optionFlags & 2048)) {
          const startLoc = this.state.startLoc;
          this.next();
          const type = this.tsParseType();
          this.expect(7);
          this.addExtra(type, "parenthesized", true);
          this.addExtra(type, "parenStart", startLoc.index);
          return type;
        }
        return this.tsParseParenthesizedType();
      case 21:
      case 20:
        return this.tsParseTemplateLiteralType();
      default: {
        const {
          type
        } = this.state;
        if (tokenIsIdentifier(type) || type === 84 || type === 80) {
          const nodeType = type === 84 ? "TSVoidKeyword" : type === 80 ? "TSNullKeyword" : keywordTypeFromName(this.state.value);
          if (nodeType !== void 0 && this.lookaheadCharCode() !== 46) {
            const node = this.startNode();
            this.next();
            return this.finishNode(node, nodeType);
          }
          return this.tsParseTypeReference();
        }
      }
    }
    throw this.unexpected();
  }
  tsParseArrayTypeOrHigher() {
    const {
      startLoc
    } = this.state;
    let type = this.tsParseNonArrayType();
    while (!this.hasPrecedingLineBreak() && this.eat(0)) {
      if (this.match(1)) {
        const node = this.startNodeAt(startLoc);
        node.elementType = type;
        this.expect(1);
        type = this.finishNode(node, "TSArrayType");
      } else {
        const node = this.startNodeAt(startLoc);
        node.objectType = type;
        node.indexType = this.tsParseType();
        this.expect(1);
        type = this.finishNode(node, "TSIndexedAccessType");
      }
    }
    return type;
  }
  tsParseTypeOperator() {
    const node = this.startNode();
    const operator = this.state.value;
    this.next();
    node.operator = operator;
    node.typeAnnotation = this.tsParseTypeOperatorOrHigher();
    if (operator === "readonly") {
      this.tsCheckTypeAnnotationForReadOnly(node);
    }
    return this.finishNode(node, "TSTypeOperator");
  }
  tsCheckTypeAnnotationForReadOnly(node) {
    switch (node.typeAnnotation.type) {
      case "TSTupleType":
      case "TSArrayType":
        return;
      default:
        this.raise(TSErrors.UnexpectedReadonly, node);
    }
  }
  tsParseInferType() {
    const node = this.startNode();
    this.expectContextual(114);
    const typeParameter = this.startNode();
    typeParameter.name = this.tsParseTypeParameterName();
    typeParameter.constraint = this.tsTryParse(() => this.tsParseConstraintForInferType());
    node.typeParameter = this.finishNode(typeParameter, "TSTypeParameter");
    return this.finishNode(node, "TSInferType");
  }
  tsParseConstraintForInferType() {
    if (this.eat(77)) {
      const constraint = this.tsInDisallowConditionalTypesContext(() => this.tsParseType());
      if (this.state.inDisallowConditionalTypesContext || !this.match(13)) {
        return constraint;
      }
    }
  }
  tsParseTypeOperatorOrHigher() {
    const isTypeOperator = tokenIsTSTypeOperator(this.state.type) && !this.state.containsEsc;
    return isTypeOperator ? this.tsParseTypeOperator() : this.isContextual(114) ? this.tsParseInferType() : this.tsInAllowConditionalTypesContext(() => this.tsParseArrayTypeOrHigher());
  }
  tsParseUnionOrIntersectionType(kind, parseConstituentType, operator) {
    const startLoc = this.state.startLoc;
    const hasLeadingOperator = this.eat(operator);
    const first = parseConstituentType();
    if (!hasLeadingOperator && !this.match(operator)) {
      return first;
    }
    const node = this.startNodeAt(startLoc);
    const types2 = [first];
    while (this.eat(operator)) types2.push(parseConstituentType());
    node.types = types2;
    return this.finishNode(node, kind);
  }
  tsParseIntersectionTypeOrHigher() {
    return this.tsParseUnionOrIntersectionType("TSIntersectionType", this.tsParseTypeOperatorOrHigher.bind(this), 41);
  }
  tsParseUnionTypeOrHigher() {
    return this.tsParseUnionOrIntersectionType("TSUnionType", this.tsParseIntersectionTypeOrHigher.bind(this), 39);
  }
  tsIsStartOfFunctionType() {
    if (this.match(43)) {
      return true;
    }
    return this.match(6) && this.tsLookAhead(this.tsIsUnambiguouslyStartOfFunctionType.bind(this));
  }
  tsSkipParameterStart() {
    if (tokenIsIdentifier(this.state.type) || this.match(74)) {
      this.next();
      return true;
    }
    const isObjectPattern = this.match(2);
    if (isObjectPattern || this.match(0)) {
      if (!isObjectPattern) this.next();
      const {
        errors
      } = this.state;
      const previousErrorCount = errors.length;
      const scopeStacksSnapshot = this.snapshotScopeStacks();
      try {
        if (isObjectPattern) {
          this.parseObjectLike(4, true);
        } else {
          super.parseBindingList(1, 93, 1);
        }
        return errors.length === previousErrorCount;
      } catch {
        this.restoreScopeStacks(scopeStacksSnapshot);
        return false;
      }
    }
    return false;
  }
  tsIsUnambiguouslyStartOfFunctionType() {
    this.next();
    if (this.match(7) || this.match(17)) {
      return true;
    }
    if (this.tsSkipParameterStart()) {
      if (this.match(10) || this.match(8) || this.match(13) || this.match(25)) {
        return true;
      }
      if (this.match(7)) {
        this.next();
        if (this.match(15)) {
          return true;
        }
      }
    }
    return false;
  }
  tsParseTypeOrTypePredicateAnnotation(returnToken) {
    return this.tsInType(() => {
      const t = this.startNode();
      this.expect(returnToken);
      const startLoc = this.state.startLoc;
      const asserts = this.match(108) && !!this.tsTryParse(this.tsParseTypePredicateAsserts.bind(this));
      if (asserts && this.match(74)) {
        const node2 = this.startNodeAt(startLoc);
        let thisTypePredicate = this.tsParseThisTypeOrThisTypePredicate();
        if (thisTypePredicate.type === "TSThisType") {
          node2.parameterName = thisTypePredicate;
          node2.asserts = true;
          node2.typeAnnotation = null;
          thisTypePredicate = this.finishNode(node2, "TSTypePredicate");
        } else {
          this.resetStartLocationFromNode(thisTypePredicate, node2);
          thisTypePredicate.asserts = true;
        }
        t.typeAnnotation = thisTypePredicate;
        return this.finishNode(t, "TSTypeAnnotation");
      }
      const typePredicateVariable = this.tsIsIdentifier() && this.tsTryParse(this.tsParseTypePredicatePrefix.bind(this));
      if (!typePredicateVariable) {
        if (!asserts) {
          return this.tsParseTypeAnnotation(false, t);
        }
        const node2 = this.startNodeAt(startLoc);
        node2.parameterName = this.parseIdentifier();
        node2.asserts = asserts;
        node2.typeAnnotation = null;
        t.typeAnnotation = this.finishNode(node2, "TSTypePredicate");
        return this.finishNode(t, "TSTypeAnnotation");
      }
      const node = this.startNodeAt(startLoc);
      const type = this.tsParseTypeAnnotation(false);
      node.parameterName = typePredicateVariable;
      node.typeAnnotation = type;
      node.asserts = asserts;
      t.typeAnnotation = this.finishNode(node, "TSTypePredicate");
      return this.finishNode(t, "TSTypeAnnotation");
    });
  }
  tsTryParseTypeOrTypePredicateAnnotation() {
    if (this.match(10)) {
      return this.tsParseTypeOrTypePredicateAnnotation(10);
    }
  }
  tsTryParseTypeAnnotation() {
    if (this.match(10)) {
      return this.tsParseTypeAnnotation();
    }
  }
  tsTryParseType() {
    return this.tsEatThenParseType(10);
  }
  tsParseTypePredicatePrefix() {
    const id = this.parseIdentifier();
    if (this.isContextual(115) && !this.hasPrecedingLineBreak()) {
      this.next();
      return id;
    }
  }
  tsParseTypePredicateAsserts() {
    if (this.state.type !== 108) {
      return false;
    }
    const containsEsc = this.state.containsEsc;
    this.next();
    if (!tokenIsIdentifier(this.state.type) && !this.match(74)) {
      return false;
    }
    if (containsEsc) {
      this.raise(Errors.InvalidEscapedReservedWord, this.state.lastTokStartLoc, {
        reservedWord: "asserts"
      });
    }
    return true;
  }
  tsParseTypeAnnotation(eatColon = true, t = this.startNode()) {
    this.tsInType(() => {
      if (eatColon) this.expect(10);
      t.typeAnnotation = this.tsParseType();
    });
    return this.finishNode(t, "TSTypeAnnotation");
  }
  tsParseType() {
    assert(this.state.inType);
    const type = this.tsParseNonConditionalType();
    if (this.state.inDisallowConditionalTypesContext || this.hasPrecedingLineBreak() || !this.eat(77)) {
      return type;
    }
    const node = this.startNodeAtNode(type);
    node.checkType = type;
    node.extendsType = this.tsInDisallowConditionalTypesContext(() => this.tsParseNonConditionalType());
    this.expect(13);
    node.trueType = this.tsInAllowConditionalTypesContext(() => this.tsParseType());
    this.expect(10);
    node.falseType = this.tsInAllowConditionalTypesContext(() => this.tsParseType());
    return this.finishNode(node, "TSConditionalType");
  }
  isAbstractConstructorSignature() {
    return this.isContextual(123) && this.isLookaheadContextual("new");
  }
  tsParseNonConditionalType() {
    if (this.tsIsStartOfFunctionType()) {
      return this.tsParseFunctionOrConstructorType("TSFunctionType");
    }
    if (this.match(73)) {
      return this.tsParseFunctionOrConstructorType("TSConstructorType");
    } else if (this.isAbstractConstructorSignature()) {
      return this.tsParseFunctionOrConstructorType("TSConstructorType", true);
    }
    return this.tsParseUnionTypeOrHigher();
  }
  tsParseTypeAssertion() {
    if (this.getPluginOption("typescript", "disallowAmbiguousJSXLike")) {
      this.raise(TSErrors.ReservedTypeAssertion, this.state.startLoc);
    }
    const node = this.startNode();
    node.typeAnnotation = this.tsInType(() => {
      this.next();
      return this.match(71) ? this.tsParseTypeReference() : this.tsParseType();
    });
    this.expect(44);
    this.state.canStartArrow = false;
    node.expression = this.parseMaybeUnary();
    return this.finishNode(node, "TSTypeAssertion");
  }
  tsParseHeritageClause(token) {
    const originalStartLoc = this.state.startLoc;
    const delimitedList = this.tsParseDelimitedList("HeritageClauseElement", () => {
      const expression = (this.state.canStartArrow = false, super.parseExprSubscripts());
      if (!tsIsEntityName(expression)) {
        this.raise(TSErrors.InvalidHeritageClauseType, expression.start, {
          token
        });
      }
      const nodeType = token === "extends" ? "TSInterfaceHeritage" : "TSClassImplements";
      if (expression.type === "TSInstantiationExpression") {
        expression.type = nodeType;
        return expression;
      }
      const node = this.startNodeAtNode(expression);
      node.expression = expression;
      if (this.match(43) || this.match(47)) {
        node.typeArguments = this.tsParseTypeArgumentsInExpression();
      }
      return this.finishNode(node, nodeType);
    });
    if (!delimitedList.length) {
      this.raise(TSErrors.EmptyHeritageClauseType, originalStartLoc, {
        token
      });
    }
    return delimitedList;
  }
  tsParseInterfaceDeclaration(node, properties = {}) {
    if (this.hasFollowingLineBreak()) return null;
    this.expectContextual(128);
    if (properties.declare) node.declare = true;
    if (tokenIsIdentifier(this.state.type)) {
      node.id = this.parseIdentifier();
      this.checkIdentifier(node.id, 130);
    } else {
      node.id = null;
      this.raise(TSErrors.MissingInterfaceName, this.state.startLoc);
    }
    node.typeParameters = this.tsTryParseTypeParameters(this.tsParseInOutConstModifiers);
    if (this.eat(77)) {
      node.extends = this.tsParseHeritageClause("extends");
    }
    const body = this.startNode();
    body.body = this.tsInType(this.tsParseObjectTypeMembers.bind(this));
    node.body = this.finishNode(body, "TSInterfaceBody");
    return this.finishNode(node, "TSInterfaceDeclaration");
  }
  tsParseTypeAliasDeclaration(node) {
    node.id = this.parseIdentifier();
    this.checkIdentifier(node.id, 2);
    node.typeAnnotation = this.tsInType(() => {
      node.typeParameters = this.tsTryParseTypeParameters(this.tsParseInOutModifiers);
      this.expect(25);
      if (this.isContextual(113) && this.lookaheadCharCode() !== 46) {
        const node2 = this.startNode();
        this.next();
        return this.finishNode(node2, "TSIntrinsicKeyword");
      }
      return this.tsParseType();
    });
    this.semicolon();
    return this.finishNode(node, "TSTypeAliasDeclaration");
  }
  tsInTopLevelContext(cb) {
    if (this.curContext() !== types.brace) {
      const oldContext = this.state.context;
      this.state.context = [oldContext[0]];
      try {
        return cb();
      } finally {
        this.state.context = oldContext;
      }
    } else {
      return cb();
    }
  }
  tsInType(cb) {
    const oldInType = this.state.inType;
    this.state.inType = true;
    try {
      return cb();
    } finally {
      this.state.inType = oldInType;
    }
  }
  tsInDisallowConditionalTypesContext(cb) {
    const oldInDisallowConditionalTypesContext = this.state.inDisallowConditionalTypesContext;
    this.state.inDisallowConditionalTypesContext = true;
    try {
      return cb();
    } finally {
      this.state.inDisallowConditionalTypesContext = oldInDisallowConditionalTypesContext;
    }
  }
  tsInAllowConditionalTypesContext(cb) {
    const oldInDisallowConditionalTypesContext = this.state.inDisallowConditionalTypesContext;
    this.state.inDisallowConditionalTypesContext = false;
    try {
      return cb();
    } finally {
      this.state.inDisallowConditionalTypesContext = oldInDisallowConditionalTypesContext;
    }
  }
  tsEatThenParseType(token) {
    if (this.match(token)) {
      return this.tsNextThenParseType();
    }
  }
  tsExpectThenParseType(token) {
    return this.tsInType(() => {
      this.expect(token);
      return this.tsParseType();
    });
  }
  tsNextThenParseType() {
    return this.tsInType(() => {
      this.next();
      return this.tsParseType();
    });
  }
  tsParseEnumMember() {
    const node = this.startNode();
    node.id = this.match(133) ? super.parseStringLiteral(this.state.value) : this.parseIdentifier(true);
    if (this.eat(25)) {
      node.initializer = super.parseMaybeAssignAllowIn();
    }
    return this.finishNode(node, "TSEnumMember");
  }
  tsParseEnumDeclaration(node, properties = {}) {
    if (properties.const) node.const = true;
    if (properties.declare) node.declare = true;
    this.expectContextual(125);
    node.id = this.parseIdentifier();
    this.checkIdentifier(node.id, node.const ? 8971 : 8459);
    node.body = this.tsParseEnumBody();
    return this.finishNode(node, "TSEnumDeclaration");
  }
  tsParseEnumBody() {
    const node = this.startNode();
    this.expect(2);
    node.members = this.tsParseDelimitedList("EnumMembers", this.tsParseEnumMember.bind(this));
    this.expect(4);
    return this.finishNode(node, "TSEnumBody");
  }
  tsParseModuleBlock(isGlobal) {
    const node = this.startNode();
    if (!isGlobal) {
      this.scope.enter(0);
    }
    this.expect(2);
    super.parseBlockOrModuleBlockBody(node.body = [], void 0, true, 4);
    if (!isGlobal) {
      this.scope.exit();
    }
    return this.finishNode(node, "TSModuleBlock");
  }
  tsParseNamespaceDeclaration(node) {
    node.id = this.tsParseEntityName(0);
    if (node.id.type === "Identifier") {
      this.checkIdentifier(node.id, 1024);
    }
    this.scope.enter(2048);
    this.prodParam.enter(0);
    node.body = this.tsParseModuleBlock(false);
    this.prodParam.exit();
    this.scope.exit();
    return this.finishNode(node, "TSModuleDeclaration");
  }
  tsParseAmbientExternalModuleDeclaration(node) {
    const isGlobal = this.isContextual(111);
    if (isGlobal) {
      node.kind = "global";
      node.id = this.parseIdentifier();
    } else {
      node.kind = "module";
      const {
        type,
        value
      } = this.state;
      if (type === 133) {
        node.id = super.parseStringLiteral(value);
      } else if (tokenIsIdentifier(type)) {
        this.raise(TSErrors.InlineModuleDeclarationMustUseString, this.state.startLoc);
        node.id = this.tsParseEntityName(0);
      } else if (type === 2) {
        this.raise(TSErrors.EmptyNamespaceName, this.state.startLoc);
      } else {
        this.raise(TSErrors.InvalidNamespaceName, this.state.startLoc, value);
        node.id = super.parseExprAtom();
      }
    }
    if (this.match(2)) {
      if (!isGlobal) {
        this.scope.enter(1024);
      }
      this.prodParam.enter(0);
      node.body = this.tsParseModuleBlock(isGlobal);
      this.prodParam.exit();
      if (!isGlobal) {
        this.scope.exit();
      }
    } else {
      this.semicolon();
    }
    return this.finishNode(node, "TSModuleDeclaration");
  }
  tsParseImportEqualsDeclaration(node, maybeDefaultIdentifier) {
    node.id = maybeDefaultIdentifier || this.parseIdentifier();
    this.checkIdentifier(node.id, 4096);
    this.expect(25);
    const moduleReference = this.tsParseModuleReference();
    if (node.importKind === "type" && moduleReference.type !== "TSExternalModuleReference") {
      this.raise(TSErrors.ImportAliasHasImportType, moduleReference);
    }
    node.moduleReference = moduleReference;
    this.semicolon();
    return this.finishNode(node, "TSImportEqualsDeclaration");
  }
  tsIsExternalModuleReference() {
    return this.isContextual(118) && this.lookaheadCharCode() === 40;
  }
  tsParseModuleReference() {
    return this.tsIsExternalModuleReference() ? this.tsParseExternalModuleReference() : this.tsParseEntityName(0);
  }
  tsParseExternalModuleReference() {
    const node = this.startNode();
    this.expectContextual(118);
    this.expect(6);
    if (!this.match(133)) {
      this.unexpected();
    }
    node.expression = super.parseExprAtom();
    this.expect(7);
    this.sawUnambiguousESM = true;
    return this.finishNode(node, "TSExternalModuleReference");
  }
  tsLookAhead(f) {
    const state = this.state.clone();
    const res = f();
    this.state = state;
    return res;
  }
  tsTryParseAndCatch(f) {
    const result = this.tryParse((abort) => f() || abort());
    if (result.aborted || !result.node) return;
    if (result.error) this.state = result.failState;
    return result.node;
  }
  tsTryParse(f) {
    const state = this.state.clone();
    const result = f();
    if (result !== void 0 && result !== false) {
      return result;
    }
    this.state = state;
  }
  tsTryParseDeclare(node) {
    if (this.isLineTerminator()) {
      return;
    }
    const startType = this.state.type;
    return this.tsInAmbientContext(() => {
      switch (startType) {
        case 64:
          node.declare = true;
          return super.parseFunctionStatement(node, false, 2);
        case 76:
          node.declare = true;
          return this.parseClass(node, true, false);
        case 125:
          return this.tsParseEnumDeclaration(node, {
            declare: true
          });
        case 111:
          return this.tsParseAmbientExternalModuleDeclaration(node);
        case 97:
          if (this.state.containsEsc) {
            return;
          }
        case 71:
        case 70:
          if (!this.match(71) || !this.isLookaheadContextual("enum")) {
            node.declare = true;
            return this.parseVarStatement(node, this.state.value, true);
          }
          this.expect(71);
          return this.tsParseEnumDeclaration(node, {
            const: true,
            declare: true
          });
        case 106:
          if (this.isUsing()) {
            this.raise(TSErrors.InvalidModifierOnUsingDeclaration, this.state.startLoc, "declare");
            node.declare = true;
            return this.parseVarStatement(node, "using", true);
          }
          break;
        case 93:
          if (this.isAwaitUsing()) {
            this.raise(TSErrors.InvalidModifierOnAwaitUsingDeclaration, this.state.startLoc, "declare");
            node.declare = true;
            this.next();
            return this.parseVarStatement(node, "await using", true);
          }
          break;
        case 128: {
          const result = this.tsParseInterfaceDeclaration(node, {
            declare: true
          });
          if (result) return result;
        }
        default:
          if (tokenIsIdentifier(startType)) {
            return this.tsParseDeclaration(node, this.state.type, true, null);
          }
      }
    });
  }
  tsTryParseExportDeclaration() {
    return this.tsParseDeclaration(this.startNode(), this.state.type, true, null);
  }
  tsParseDeclaration(node, type, next, decorators) {
    switch (type) {
      case 123:
        if (this.tsCheckLineTerminator(next) && (this.match(76) || tokenIsIdentifier(this.state.type))) {
          return this.tsParseAbstractDeclaration(node, decorators);
        }
        break;
      case 126:
        if (this.tsCheckLineTerminator(next)) {
          return this.tsParseAmbientExternalModuleDeclaration(node);
        }
        break;
      case 127:
        if (this.tsCheckLineTerminator(next) && tokenIsIdentifier(this.state.type)) {
          node.kind = "namespace";
          return this.tsParseNamespaceDeclaration(node);
        }
        break;
      case 129:
        if (this.tsCheckLineTerminator(next) && tokenIsIdentifier(this.state.type)) {
          return this.tsParseTypeAliasDeclaration(node);
        }
        break;
    }
  }
  tsCheckLineTerminator(next) {
    if (next) {
      if (this.hasFollowingLineBreak()) return false;
      this.next();
      return true;
    }
    return !this.isLineTerminator();
  }
  tsTryParseGenericAsyncArrowFunction(startLoc) {
    if (!this.match(43)) return;
    const res = this.tsTryParseAndCatch(() => {
      const node = this.startNodeAt(startLoc);
      node.typeParameters = this.tsParseTypeParameters(this.tsParseConstModifier);
      super.parseFunctionParams(node);
      node.returnType = this.tsTryParseTypeOrTypePredicateAnnotation();
      const arrowStartPos = this.offsetToSourcePos(startLoc.index);
      if (node.returnType && this.match(15) && this.tsIsArrowReturnTypeRestrictedAt(arrowStartPos)) {
        this.tsArrowReturnTypeAt.set(arrowStartPos, node.returnType.start);
      }
      this.expect(15);
      return node;
    });
    if (!res) return;
    const startPos = this.offsetToSourcePos(startLoc.index);
    const parse2 = () => res.returnType && this.tsIsArrowReturnTypeRestrictedAt(startPos) ? this.tsParseWithDeferredArrowErrors(() => super.parseArrowExpression(res, null, true)) : super.parseArrowExpression(res, null, true);
    return this.tsIsArrowReturnTypeRestrictedAt(startPos) ? this.tsParseWithRestrictedArrowReturnType(parse2, this.hasPlugin("jsx") || this.state.tsArrowReturnTypeAllowed) : parse2();
  }
  tsParseTypeArgumentsInExpression() {
    if (this.reScan_lt() !== 43) return;
    return this.tsParseTypeArguments();
  }
  tsParseTypeArguments() {
    const node = this.startNode();
    node.params = this.tsInType(() => this.tsInTopLevelContext(() => {
      this.expect(43);
      return this.tsParseDelimitedList("TypeParametersOrArguments", this.tsParseType.bind(this));
    }));
    if (node.params.length === 0) {
      this.raise(TSErrors.EmptyTypeArguments, node);
    } else if (!this.state.inType && this.curContext() === types.brace) {
      this.reScan_lt_gt();
    }
    this.expect(44);
    return this.finishNode(node, "TSTypeParameterInstantiation");
  }
  tsIsDeclarationStart() {
    return tokenIsTSDeclarationStart(this.state.type);
  }
  isExportDefaultSpecifier() {
    if (this.tsIsDeclarationStart()) return false;
    return super.isExportDefaultSpecifier();
  }
  parseBindingElement(flags, decorators) {
    const startLoc = decorators.length ? null : this.state.startLoc;
    const modified = {};
    this.tsParseModifiers(BindingElementModifiers, void 0, modified);
    const accessibility = modified.accessibility;
    const override = modified.override;
    const readonly = modified.readonly;
    if (!(flags & 4) && (accessibility || readonly || override)) {
      this.raise(TSErrors.UnexpectedParameterModifier, startLoc || decorators[0]);
    }
    const startLoc2 = this.state.startLoc;
    const left = this.parseMaybeDefault(startLoc2);
    if (flags & 2) {
      this.parseFunctionParamType(left);
    }
    const elt = this.parseMaybeDefault(startLoc2, left);
    if (accessibility || readonly || override) {
      const pp = startLoc ? this.startNodeAt(startLoc) : this.startNodeAtNode(decorators[0]);
      if (decorators.length) {
        pp.decorators = decorators;
      }
      if (accessibility) pp.accessibility = accessibility;
      if (readonly) pp.readonly = readonly;
      if (override) pp.override = override;
      if (elt.type !== "Identifier" && elt.type !== "AssignmentPattern") {
        this.raise(TSErrors.UnsupportedParameterPropertyKind, startLoc || decorators[0]);
      }
      pp.parameter = elt;
      return this.finishNode(pp, "TSParameterProperty");
    }
    if (decorators.length) {
      left.decorators = decorators;
    }
    return elt;
  }
  isSimpleParameter(node) {
    return node.type === "TSParameterProperty" && super.isSimpleParameter(node.parameter) || super.isSimpleParameter(node);
  }
  tsDisallowOptionalPattern(node) {
    for (const param of node.params) {
      if (param.type !== "Identifier" && param.optional && !this.state.isAmbientContext) {
        this.raise(TSErrors.PatternIsOptional, param);
      }
    }
  }
  setArrowFunctionParameters(node, params, trailingCommaLoc) {
    super.setArrowFunctionParameters(node, params, trailingCommaLoc);
    this.tsDisallowOptionalPattern(node);
  }
  parseFunctionBodyAndFinish(node, type, isMethod = false) {
    if (this.match(10)) {
      node.returnType = this.tsParseTypeOrTypePredicateAnnotation(10);
    }
    const bodilessType = type === "FunctionDeclaration" ? "TSDeclareFunction" : type === "ClassMethod" || type === "ClassPrivateMethod" ? "TSDeclareMethod" : void 0;
    if (bodilessType && !this.match(2) && this.isLineTerminator()) {
      if (bodilessType === "TSDeclareMethod" && node.kind === "constructor") {
        for (const param of node.params) {
          if (param.type === "TSParameterProperty") {
            this.raise(TSErrors.UnexpectedParameterModifier, param);
          } else if (param.type === "AssignmentPattern") {
            this.raise(TSErrors.UnexpectedParameterInitializer, param);
          }
        }
      } else {
        for (const param of node.params) {
          if (param.type === "AssignmentPattern") {
            this.raise(TSErrors.UnexpectedParameterInitializer, param);
          }
        }
      }
      return this.finishNode(node, bodilessType);
    }
    if (bodilessType && this.state.isAmbientContext) {
      this.raise(TSErrors.DeclareFunctionHasImplementation, this.state.startLoc);
      if (bodilessType === "TSDeclareFunction" && node.declare) {
        return super.parseFunctionBodyAndFinish(node, bodilessType, isMethod);
      }
    }
    this.tsDisallowOptionalPattern(node);
    return super.parseFunctionBodyAndFinish(node, type, isMethod);
  }
  registerFunctionStatementId(node) {
    if (!node.body && node.id) {
      this.checkIdentifier(node.id, 1024);
    } else {
      super.registerFunctionStatementId(node);
    }
  }
  tsCheckForInvalidTypeCasts(items) {
    items.forEach((node) => {
      if (node?.type === "TSTypeCastExpression") {
        this.raise(TSErrors.UnexpectedTypeAnnotation, node.typeAnnotation);
      }
    });
  }
  toReferencedList(exprList, isInParens) {
    this.tsCheckForInvalidTypeCasts(exprList);
    return exprList;
  }
  parseArrayLike(close, refExpressionErrors) {
    const node = super.parseArrayLike(close, refExpressionErrors);
    if (node.type === "ArrayExpression") {
      this.tsCheckForInvalidTypeCasts(node.elements);
    }
    return node;
  }
  parseSubscript(base, startLoc, noCalls, state) {
    if (!this.hasPrecedingLineBreak() && this.match(31)) {
      this.state.canStartJSXElement = false;
      this.next();
      const nonNullExpression = this.startNodeAt(startLoc);
      nonNullExpression.expression = base;
      return this.finishNode(nonNullExpression, "TSNonNullExpression");
    }
    let isOptionalCall = false;
    if (this.match(14) && this.lookaheadCharCode() === 60) {
      if (noCalls) {
        state.stop = true;
        return base;
      }
      state.optionalChainMember = isOptionalCall = true;
      this.next();
    }
    if (this.match(43) || this.match(47)) {
      let missingParenErrorLoc;
      let parsingAsyncArrow = true;
      const parseAttempt = () => {
        if (!noCalls && this.atPossibleAsyncArrow(base)) {
          const asyncArrowFn = this.tsTryParseGenericAsyncArrowFunction(startLoc);
          if (asyncArrowFn) {
            state.stop = true;
            return asyncArrowFn;
          }
        }
        parsingAsyncArrow = false;
        const typeArguments = this.tsParseTypeArgumentsInExpression();
        if (!typeArguments) return;
        if (isOptionalCall && !this.match(6)) {
          missingParenErrorLoc = this.state.curPosition();
          return;
        }
        if (tokenIsTemplate(this.state.type)) {
          const result2 = super.parseTaggedTemplateExpression(base, startLoc, state);
          result2.typeArguments = typeArguments;
          return result2;
        }
        if (!noCalls && this.eat(6)) {
          const node2 = this.startNodeAt(startLoc);
          node2.callee = base;
          node2.arguments = this.parseCallExpressionArguments();
          this.tsCheckForInvalidTypeCasts(node2.arguments);
          node2.typeArguments = typeArguments;
          if (state.optionalChainMember) {
            node2.optional = isOptionalCall;
          }
          return this.finishCallExpression(node2, state.optionalChainMember);
        }
        const tokenType = this.state.type;
        if (tokenType === 44 || tokenType === 48 || tokenType !== 6 && tokenType !== 90 && tokenType !== 119 && tokenCanStartExpression(tokenType) && !this.hasPrecedingLineBreak()) {
          return;
        }
        const node = this.startNodeAt(startLoc);
        node.expression = base;
        node.typeArguments = typeArguments;
        return this.finishNode(node, "TSInstantiationExpression");
      };
      const attempt = this.tryParse((abort) => parseAttempt() || abort());
      if (attempt.thrown && parsingAsyncArrow && this.tsShouldKeepArrowErrorAt(attempt.error, this.offsetToSourcePos(startLoc.index))) {
        throw attempt.error;
      }
      const result = attempt.node;
      if (result && attempt.error) this.state = attempt.failState;
      if (missingParenErrorLoc) {
        this.unexpected(missingParenErrorLoc, 6);
      }
      if (result) {
        if (result.type === "TSInstantiationExpression") {
          if (this.match(12) || this.match(14) && this.lookaheadCharCode() !== 40) {
            this.raise(TSErrors.InvalidPropertyAccessAfterInstantiationExpression, this.state.startLoc);
          }
          if (!this.match(12) && !this.match(14)) {
            result.expression = super.stopParseSubscript(base, state);
          }
        }
        return result;
      }
    }
    return super.parseSubscript(base, startLoc, noCalls, state);
  }
  parseNewCallee(node) {
    super.parseNewCallee(node);
    const {
      callee
    } = node;
    if (callee.type === "TSInstantiationExpression" && !callee.extra?.parenthesized) {
      node.typeArguments = callee.typeArguments;
      node.callee = callee.expression;
    }
  }
  parseExprOp(left, leftStartLoc, minPrec) {
    let isSatisfies;
    if (tokenOperatorPrecedence(54) > minPrec && !this.hasPrecedingLineBreak() && (this.isContextual(90) || (isSatisfies = this.isContextual(119)))) {
      const node = this.startNodeAt(leftStartLoc);
      node.expression = left;
      node.typeAnnotation = this.tsInType(() => {
        this.next();
        if (this.match(71)) {
          if (isSatisfies) {
            this.raise(Errors.UnexpectedKeyword, this.state.startLoc, {
              keyword: "const"
            });
          }
          return this.tsParseTypeReference();
        }
        return this.tsParseType();
      });
      const result = this.finishNode(node, isSatisfies ? "TSSatisfiesExpression" : "TSAsExpression");
      this.reScan_lt_gt();
      return this.parseExprOp(result, leftStartLoc, minPrec);
    }
    return super.parseExprOp(left, leftStartLoc, minPrec);
  }
  checkReservedWord(word, startLoc, checkKeywords, isBinding) {
    if (!this.state.isAmbientContext) {
      super.checkReservedWord(word, startLoc, checkKeywords, isBinding);
    }
  }
  checkDuplicateExports() {
  }
  isPotentialImportPhase(isExport) {
    if (super.isPotentialImportPhase(isExport)) return true;
    if (this.isContextual(129)) {
      const ch = this.lookaheadCharCode();
      return isExport ? ch === 123 || ch === 42 : ch !== 61;
    }
    return !isExport && this.isContextual(83);
  }
  applyImportPhase(node, isExport, phase, loc) {
    super.applyImportPhase(node, isExport, phase, loc);
    if (isExport) {
      node.exportKind = phase === "type" ? "type" : "value";
    } else {
      node.importKind = phase === "type" || phase === "typeof" ? phase : "value";
    }
  }
  parseImport(node) {
    if (this.match(133)) {
      node.importKind = "value";
      if (this.scope.inTSNamespace) {
        this.raise(TSErrors.ImportInTSNamespace, node);
      }
      return super.parseImport(node);
    }
    let importNode;
    if (tokenIsIdentifier(this.state.type) && this.lookaheadCharCode() === 61) {
      node.importKind = "value";
      const result = this.tsParseImportEqualsDeclaration(node);
      if (this.scope.inTSNamespace && result.moduleReference.type === "TSExternalModuleReference") {
        this.raise(TSErrors.ImportInTSNamespace, node);
      }
      return result;
    } else if (this.isContextual(129)) {
      const maybeDefaultIdentifier = this.parseMaybeImportPhase(node, false);
      if (this.lookaheadCharCode() === 61) {
        if (this.scope.inTSNamespace) {
          this.raise(TSErrors.ImportInTSNamespace, node);
        }
        return this.tsParseImportEqualsDeclaration(node, maybeDefaultIdentifier);
      } else {
        importNode = super.parseImportSpecifiersAndAfter(node, maybeDefaultIdentifier);
      }
    } else {
      importNode = super.parseImport(node);
    }
    if (importNode.importKind === "type" && importNode.specifiers.length > 1 && importNode.specifiers[0].type === "ImportDefaultSpecifier") {
      this.raise(TSErrors.TypeImportCannotSpecifyDefaultAndNamed, importNode);
    } else if (this.scope.inTSNamespace) {
      this.raise(TSErrors.ImportInTSNamespace, importNode);
    }
    return importNode;
  }
  parseExport(node, decorators) {
    if (this.match(79)) {
      const nodeImportEquals = this.startNode();
      this.next();
      let maybeDefaultIdentifier = null;
      if (this.isContextual(129) && this.isPotentialImportPhase(false)) {
        maybeDefaultIdentifier = this.parseMaybeImportPhase(nodeImportEquals, false);
      } else {
        nodeImportEquals.importKind = "value";
      }
      const declaration = this.tsParseImportEqualsDeclaration(nodeImportEquals, maybeDefaultIdentifier);
      node.attributes = [];
      node.declaration = declaration;
      node.exportKind = "value";
      node.source = null;
      node.specifiers = [];
      return this.finishNode(node, "ExportNamedDeclaration");
    } else if (this.eat(25)) {
      const assign = node;
      assign.expression = super.parseExpression();
      this.semicolon();
      this.sawUnambiguousESM = true;
      if (this.scope.inTSNamespace) {
        this.raise(TSErrors.ExportAssignmentInTSNamespace, assign);
      }
      return this.finishNode(assign, "TSExportAssignment");
    } else if (this.eatContextual(90)) {
      const decl = node;
      this.expectContextual(127);
      decl.id = this.parseIdentifier();
      this.checkIdentifier(decl.id, 8201);
      this.semicolon();
      if (this.scope.inTSNamespace) {
        this.raise(TSErrors.NamespaceExportInTSNamespace, decl);
      }
      return this.finishNode(decl, "TSNamespaceExportDeclaration");
    } else {
      const result = super.parseExport(node, decorators);
      if (this.scope.inTSNamespace && (result.type !== "ExportNamedDeclaration" || result.source || !result.declaration && !this.state.isAmbientContext)) {
        this.raise(TSErrors.ExportInTSNamespace, result);
      }
      return result;
    }
  }
  isAbstractClass() {
    return this.isContextual(123) && this.isLookaheadContextual("class");
  }
  parseExportDefaultExpression() {
    if (this.isAbstractClass()) {
      const cls = this.startNode();
      this.next();
      cls.abstract = true;
      return this.parseClass(cls, true, true);
    }
    if (this.match(128)) {
      const result = this.tsParseInterfaceDeclaration(this.startNode());
      if (result) return result;
    }
    return super.parseExportDefaultExpression();
  }
  parseVarStatement(node, kind, allowMissingInitializer = false) {
    const {
      isAmbientContext
    } = this.state;
    const declaration = super.parseVarStatement(node, kind, allowMissingInitializer || isAmbientContext);
    if (isAmbientContext && !node.declare && (kind === "using" || kind === "await using")) {
      this.raiseOverwrite(TSErrors.UsingDeclarationInAmbientContext, node, kind);
      return declaration;
    }
    for (const declarator of declaration.declarations) {
      const {
        id,
        init,
        definite
      } = declarator;
      if (definite) {
        if (init) {
          this.raise(TSErrors.DeclaratorDefiniteAssertionWithInitializer, id);
        } else if (!id.typeAnnotation) {
          this.raise(TSErrors.DeclaratorDefiniteAssertionRequiresTypeAnnotation, id);
        }
      }
      if (isAmbientContext && init) {
        if (kind === "var" || kind === "let" || !!id.typeAnnotation) {
          this.raise(TSErrors.InitializerNotAllowedInAmbientContext, init);
        } else if (!isValidAmbientConstInitializer(init, this.hasPlugin("estree"))) {
          this.raise(TSErrors.ConstInitializerMustBeStringOrNumericLiteralOrLiteralEnumReference, init);
        }
      }
    }
    return declaration;
  }
  parseStatementContent(flags, decorators) {
    const allowDeclaration = !!(flags & 2);
    if (!this.state.containsEsc) {
      switch (this.state.type) {
        case 71: {
          if (this.isLookaheadContextual("enum")) {
            const node = this.startNode();
            this.next();
            return this.tsParseEnumDeclaration(node, {
              const: true
            });
          }
          break;
        }
        case 123:
        case 124: {
          if (this.nextTokenIsIdentifierAndNotTSRelationalOperatorOnSameLine()) {
            const token = this.state.type;
            const node = this.startNode();
            this.next();
            const declaration = token === 124 ? this.tsTryParseDeclare(node) : this.tsParseAbstractDeclaration(node, decorators);
            if (declaration) {
              if (token === 124) {
                declaration.declare = true;
              }
              return declaration;
            } else {
              node.expression = this.createIdentifier(this.startNodeAtNode(node), token === 124 ? "declare" : "abstract");
              this.semicolon(false);
              return this.finishNode(node, "ExpressionStatement");
            }
          }
          break;
        }
        case 125:
          return this.tsParseEnumDeclaration(this.startNode());
        case 111: {
          const nextCh = this.lookaheadCharCode();
          if (nextCh === 123) {
            const node = this.startNode();
            return this.tsParseAmbientExternalModuleDeclaration(node);
          }
          break;
        }
        case 128: {
          const result = this.tsParseInterfaceDeclaration(this.startNode());
          if (result) {
            if (!allowDeclaration) {
              this.raise(TSErrors.UnexpectedTypeDeclaration, result, "interface");
            }
            return result;
          }
          break;
        }
        case 126: {
          if (this.nextTokenIsStringLiteralOnSameLine()) {
            const node = this.startNode();
            this.next();
            return this.tsParseDeclaration(node, 126, false, decorators);
          } else if (this.nextTokenIsIdentifierOnSameLine()) {
            this.raise(TSErrors.InlineModuleDeclarationMustUseString, this.state.startLoc);
            const node = this.startNode();
            this.next();
            return this.tsParseDeclaration(node, 127, false, decorators);
          }
          break;
        }
        case 127: {
          if (this.nextTokenIsIdentifierOnSameLine()) {
            const node = this.startNode();
            this.next();
            return this.tsParseDeclaration(node, 127, false, decorators);
          }
          break;
        }
        case 129: {
          if (this.nextTokenIsIdentifierOnSameLine()) {
            const node = this.startNode();
            if (!allowDeclaration) {
              this.raise(TSErrors.UnexpectedTypeDeclaration, node, "type");
            }
            this.next();
            return this.tsParseTypeAliasDeclaration(node);
          }
          break;
        }
      }
    }
    return super.parseStatementContent(flags, decorators);
  }
  parseAccessModifier() {
    return this.tsParseModifier(AccessModifiers);
  }
  tsHasSomeModifiers(member, modifiers) {
    return modifiers.some((modifier) => {
      if (tsIsAccessModifier(modifier)) {
        return member.accessibility === modifier;
      }
      return !!member[modifier];
    });
  }
  tsIsStartOfStaticBlocks() {
    return this.isContextual(103) && this.lookaheadCharCode() === 123;
  }
  parseClassMember(classBody, member, state) {
    this.tsParseModifiers(ClassMemberModifiers, TSErrors.InvalidModifierOnTypeParameterPositions, member, true);
    const callParseClassMemberWithIsStatic = () => {
      if (this.tsIsStartOfStaticBlocks()) {
        this.next();
        this.next();
        if (this.tsHasSomeModifiers(member, ["declare", "private", "public", "protected", "override", "abstract", "readonly", "static"])) {
          this.raise(TSErrors.StaticBlockCannotHaveModifier, this.state.curPosition());
        }
        super.parseClassStaticBlock(classBody, member);
      } else {
        this.parseClassMemberWithIsStatic(classBody, member, state, !!member.static);
      }
    };
    if (member.declare) {
      this.tsInAmbientContext(callParseClassMemberWithIsStatic);
    } else {
      callParseClassMemberWithIsStatic();
    }
    if (member.decorators && member.decorators.length > 0 && !this.hasPlugin("decorators-legacy")) {
      if (member.type === "TSAbstractMethodDefinition" || member.type === "TSDeclareMethod") {
        this.raise(TSErrors.DecoratorAbstractMethod, member, {
          kind: "abstract method"
        });
      } else if (member.type === "ClassProperty" && member.abstract || member.type === "ClassProperty" && member.declare || member.type === "TSAbstractPropertyDefinition" || member.type === "PropertyDefinition" && member.declare) {
        this.raise(TSErrors.DecoratorAbstractMethod, member, {
          kind: member.declare ? "declare field" : "abstract field"
        });
      }
    }
  }
  parseClassMemberWithIsStatic(classBody, member, state, isStatic) {
    const idx = this.tsTryParseIndexSignature(member);
    if (idx) {
      classBody.body.push(idx);
      if (member.abstract) {
        this.raise(TSErrors.IndexSignatureHasAbstract, member);
      }
      if (member.accessibility) {
        this.raise(TSErrors.IndexSignatureHasAccessibility, member, {
          modifier: member.accessibility
        });
      }
      if (member.declare) {
        this.raise(TSErrors.IndexSignatureHasDeclare, member);
      }
      if (member.override) {
        this.raise(TSErrors.IndexSignatureHasOverride, member);
      }
      return;
    }
    if (!this.state.inAbstractClass && member.abstract) {
      this.raise(TSErrors.NonAbstractClassHasAbstractMethod, member);
    }
    if (member.override) {
      if (!state.hadSuperClass) {
        this.raise(TSErrors.OverrideNotInSubClass, member);
      }
    }
    super.parseClassMemberWithIsStatic(classBody, member, state, isStatic);
  }
  parsePostMemberNameModifiers(methodOrProp) {
    const optional = this.eat(13);
    if (optional) methodOrProp.optional = true;
    if (methodOrProp.readonly && this.match(6)) {
      this.raise(TSErrors.ClassMethodHasReadonly, methodOrProp);
    }
    if (methodOrProp.declare && this.match(6)) {
      this.raise(TSErrors.ClassMethodHasDeclare, methodOrProp);
    }
  }
  shouldParseExportDeclaration() {
    if (this.tsIsDeclarationStart()) return true;
    return super.shouldParseExportDeclaration();
  }
  parseConditional(expr, startLoc, refExpressionErrors) {
    if (!this.match(13)) return expr;
    if (refExpressionErrors != null) {
      const nextCh = this.lookaheadCharCode();
      if (nextCh === 44 || nextCh === 61 || nextCh === 58 || nextCh === 41) {
        this.setOptionalParametersError(refExpressionErrors);
        return expr;
      }
    }
    const startPos = this.offsetToSourcePos(startLoc.index);
    const isRestricted = this.tsIsArrowReturnTypeRestrictedAt(startPos);
    const allowsReturnType = isRestricted && this.state.tsArrowReturnTypeAllowed;
    this.next();
    const node = this.startNodeAt(startLoc);
    node.test = expr;
    node.consequent = this.tsParseWithRestrictedArrowReturnType(() => this.parseMaybeAssignAllowIn());
    this.expect(10);
    node.alternate = isRestricted ? this.tsParseWithRestrictedArrowReturnType(() => this.parseMaybeAssign(), allowsReturnType) : this.parseMaybeAssign();
    return this.finishNode(node, "ConditionalExpression");
  }
  tsIsArrowReturnTypeRestrictedAt(sourcePos) {
    return this.state.tsArrowReturnTypeRestrictionAt === sourcePos;
  }
  tsRestrictArrowReturnTypeAt(sourcePos, allowsReturnType, genericParams = false) {
    this.state.tsArrowReturnTypeRestrictionAt = sourcePos;
    this.state.tsArrowReturnTypeAllowed = allowsReturnType;
    this.state.tsGenericArrowParams = genericParams;
  }
  tsParseWithRestrictedArrowReturnType(parse2, allowsReturnType = false, genericParams = false) {
    const oldAllowed = this.state.tsArrowReturnTypeAllowed;
    const oldGeneric = this.state.tsGenericArrowParams;
    const oldStart = this.state.tsArrowReturnTypeRestrictionAt;
    this.tsRestrictArrowReturnTypeAt(this.state.start, allowsReturnType, genericParams);
    const result = parse2();
    this.state.tsArrowReturnTypeRestrictionAt = oldStart;
    this.state.tsArrowReturnTypeAllowed = oldAllowed;
    this.state.tsGenericArrowParams = oldGeneric;
    return result;
  }
  parseParenItem(node, startLoc) {
    const newNode = super.parseParenItem(node, startLoc);
    if (this.eat(13)) {
      newNode.optional = true;
      this.resetEndLocation(node);
    }
    if (this.match(10)) {
      const typeCastNode = this.startNodeAt(startLoc);
      typeCastNode.expression = node;
      typeCastNode.typeAnnotation = this.tsParseTypeAnnotation();
      return this.finishNode(typeCastNode, "TSTypeCastExpression");
    }
    return node;
  }
  parseExportDeclaration(node) {
    if (!this.state.isAmbientContext && this.isContextual(124)) {
      return this.tsInAmbientContext(() => this.parseExportDeclaration(node));
    }
    const startLoc = this.state.startLoc;
    const isDeclare = this.eatContextual(124);
    if (isDeclare && (this.isContextual(124) || !this.shouldParseExportDeclaration())) {
      throw this.raise(TSErrors.ExpectedAmbientAfterExportDeclare, this.state.startLoc);
    }
    const isIdentifier = tokenIsIdentifier(this.state.type);
    const declaration = isIdentifier && this.tsTryParseExportDeclaration() || super.parseExportDeclaration(node);
    if (!declaration) return null;
    if (declaration.type === "TSInterfaceDeclaration" || declaration.type === "TSTypeAliasDeclaration" || isDeclare) {
      node.exportKind = "type";
    }
    if (isDeclare && declaration.type !== "TSImportEqualsDeclaration") {
      this.resetStartLocation(declaration, startLoc);
      declaration.declare = true;
    }
    return declaration;
  }
  parseClassId(node, isStatement, optionalId, bindingType) {
    if ((!isStatement || optionalId) && this.isContextual(112)) {
      node.id = null;
      return;
    }
    super.parseClassId(node, isStatement, optionalId, node.declare ? 1024 : 8331);
    const typeParameters = this.tsTryParseTypeParameters(this.tsParseInOutConstModifiers);
    if (typeParameters) node.typeParameters = typeParameters;
  }
  parseClassPropertyAnnotation(node) {
    if (!node.optional) {
      if (this.eat(31)) {
        node.definite = true;
      } else if (this.eat(13)) {
        node.optional = true;
      }
    }
    const type = this.tsTryParseTypeAnnotation();
    if (type) node.typeAnnotation = type;
    if (node.definite) {
      if (this.match(25)) {
        this.raise(TSErrors.DeclaratorDefiniteAssertionWithInitializer, node);
      } else if (!type) {
        this.raise(TSErrors.DeclaratorDefiniteAssertionRequiresTypeAnnotation, node);
      }
    }
  }
  parseClassProperty(node) {
    this.parseClassPropertyAnnotation(node);
    if (this.state.isAmbientContext && !(node.readonly && !node.typeAnnotation) && this.match(25)) {
      this.raise(TSErrors.DeclareClassFieldHasInitializer, this.state.startLoc);
    }
    if (node.abstract && this.match(25)) {
      const {
        key
      } = node;
      this.raise(TSErrors.AbstractPropertyHasInitializer, this.state.startLoc, {
        propertyName: key.type === "Identifier" && !node.computed ? key.name : `[${this.input.slice(this.offsetToSourcePos(key.start), this.offsetToSourcePos(key.end))}]`
      });
    }
    return super.parseClassProperty(node);
  }
  parseClassPrivateProperty(node) {
    if (node.abstract) {
      this.raise(TSErrors.PrivateElementHasAbstract, node);
    }
    if (node.accessibility) {
      this.raise(TSErrors.PrivateElementHasAccessibility, node, {
        modifier: node.accessibility
      });
    }
    this.parseClassPropertyAnnotation(node);
    return super.parseClassPrivateProperty(node);
  }
  parseClassAccessorProperty(node) {
    this.parseClassPropertyAnnotation(node);
    if (node.optional) {
      this.raise(TSErrors.AccessorCannotBeOptional, node);
    }
    return super.parseClassAccessorProperty(node);
  }
  pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper) {
    const typeParameters = this.tsTryParseTypeParameters(this.tsParseConstModifier);
    if (typeParameters && isConstructor) {
      this.raise(TSErrors.ConstructorHasTypeParameters, typeParameters);
    }
    const {
      declare = false,
      kind
    } = method;
    if (declare && (kind === "get" || kind === "set")) {
      this.raise(TSErrors.DeclareAccessor, method, {
        kind
      });
    }
    if (typeParameters) method.typeParameters = typeParameters;
    super.pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper);
  }
  pushClassPrivateMethod(classBody, method, isGenerator, isAsync) {
    const typeParameters = this.tsTryParseTypeParameters(this.tsParseConstModifier);
    if (typeParameters) method.typeParameters = typeParameters;
    super.pushClassPrivateMethod(classBody, method, isGenerator, isAsync);
  }
  declareClassPrivateMethodInScope(node, kind) {
    if (node.type === "TSDeclareMethod") return;
    if (node.type === "MethodDefinition" && node.value.body == null) {
      return;
    }
    super.declareClassPrivateMethodInScope(node, kind);
  }
  parseClassSuper(node) {
    super.parseClassSuper(node);
    if (node.superClass) {
      if (node.superClass.type === "TSInstantiationExpression") {
        const tsInstantiationExpression = node.superClass;
        const superClass2 = tsInstantiationExpression.expression;
        this.takeSurroundingComments(superClass2, superClass2.start, superClass2.end);
        const superTypeArguments = tsInstantiationExpression.typeArguments;
        this.takeSurroundingComments(superTypeArguments, superTypeArguments.start, superTypeArguments.end);
        node.superClass = superClass2;
        node.superTypeArguments = superTypeArguments;
      } else if (this.match(43) || this.match(47)) {
        node.superTypeArguments = this.tsParseTypeArgumentsInExpression();
      }
    }
    if (this.eatContextual(112)) {
      node.implements = this.tsParseHeritageClause("implements");
    }
  }
  parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors) {
    const typeParameters = this.tsTryParseTypeParameters(this.tsParseConstModifier);
    if (typeParameters) prop.typeParameters = typeParameters;
    return super.parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors);
  }
  parseFunctionParams(node, isConstructor) {
    const typeParameters = this.tsTryParseTypeParameters(this.tsParseConstModifier);
    if (typeParameters) node.typeParameters = typeParameters;
    super.parseFunctionParams(node, isConstructor);
  }
  parseVarId(decl, kind) {
    super.parseVarId(decl, kind);
    if (decl.id.type === "Identifier" && !this.hasPrecedingLineBreak() && this.eat(31)) {
      decl.definite = true;
    }
    const type = this.tsTryParseTypeAnnotation();
    if (type) {
      decl.id.typeAnnotation = type;
      this.resetEndLocation(decl.id);
    }
  }
  parseMaybeAssign(refExpressionErrors, isParenItem) {
    const startPos = this.state.start;
    if (!this.tsIsArrowReturnTypeRestrictedAt(startPos)) {
      return this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
    }
    const oldStart = this.state.tsArrowReturnTypeRestrictionAt;
    const oldAllowed = this.state.tsArrowReturnTypeAllowed;
    const oldGeneric = this.state.tsGenericArrowParams;
    const node = this.match(6) || this.match(43) || this.isContextual(92) ? this.tsParseMaybeArrowWithRestrictedReturnType(startPos, refExpressionErrors, isParenItem) : this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
    this.state.tsArrowReturnTypeRestrictionAt = oldStart;
    this.state.tsArrowReturnTypeAllowed = oldAllowed;
    this.state.tsGenericArrowParams = oldGeneric;
    return node;
  }
  tsParseWithDeferredArrowErrors(parse2) {
    if (this.optionFlags & 4096) return parse2();
    this.optionFlags |= 4096;
    try {
      return parse2();
    } finally {
      this.optionFlags &= -4097;
    }
  }
  tsShouldKeepArrowErrorAt(error, startPos) {
    if (!this.tsIsArrowReturnTypeRestrictedAt(startPos)) return false;
    const returnTypeStart = this.tsArrowReturnTypeAt.get(startPos);
    return returnTypeStart !== void 0 && !tsIsInvalidArrowParamsError(error, returnTypeStart);
  }
  tsArrowReturnTypeAt = /* @__PURE__ */ new Map();
  tsParseMaybeArrowWithRestrictedReturnType(startPos, refExpressionErrors, isParenItem) {
    if (!this.noArrowAt.has(startPos)) {
      const allowsReturnType = this.state.tsArrowReturnTypeAllowed;
      const parse2 = () => this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
      let state = this.state.clone();
      const {
        tokensLength
      } = state;
      this.tsArrowReturnTypeAt.delete(startPos);
      let result = this.tryParse(parse2, state);
      const returnTypeStart = this.tsArrowReturnTypeAt.get(startPos);
      if (result.thrown && returnTypeStart !== void 0 && !tsIsInvalidArrowParamsError(result.error, returnTypeStart) && !(this.optionFlags & 4096)) {
        state = this.state.clone();
        this.optionFlags |= 4096;
        try {
          result = this.tryParse(parse2, state);
        } finally {
          this.optionFlags &= -4097;
        }
      }
      if (result.thrown) {
        if (!this.tsArrowReturnTypeAt.has(startPos)) throw result.error;
      } else {
        if (result.error) this.state = result.failState;
        const node = result.node;
        if (node.type !== "ArrowFunctionExpression" || !node.returnType || node.extra?.parenthesized) {
          return node;
        }
        const {
          start
        } = node.returnType;
        const hasInvalidParams = result.error != null && this.state.errors.slice(state.errors.length).some((error) => tsIsInvalidArrowParamsError(error, start));
        const isUnambiguous = node.typeParameters ? this.hasPlugin("jsx") : tsHasUnambiguousArrowParams(node.params);
        if (!hasInvalidParams && (allowsReturnType || this.match(10)) || isUnambiguous && !(hasInvalidParams && node.async)) {
          if (result.error && !(this.optionFlags & 4096)) {
            throw result.error;
          }
          return node;
        }
      }
      this.noArrowAt.add(startPos);
      this.state = state;
      this.state.tokensLength = tokensLength;
    }
    return this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
  }
  tsParseMaybeAssign(refExpressionErrors, isParenItem) {
    let state;
    let jsx2;
    let typeCast;
    if (this.hasPlugin("jsx") && (this.match(141) || this.match(43))) {
      state = this.state.clone();
      jsx2 = this.tryParse(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), state);
      if (!jsx2.error) return jsx2.node;
      const {
        context
      } = this.state;
      const currentContext = context[context.length - 1];
      if (currentContext === types.j_oTag || currentContext === types.j_expr) {
        context.pop();
      }
    }
    if (!jsx2?.error && !this.match(43)) {
      return super.parseMaybeAssign(refExpressionErrors, isParenItem);
    }
    if (!state || state === this.state) state = this.state.clone();
    let typeParameters;
    const arrow = this.tryParse((abort) => {
      const startPos = this.state.start;
      if (this.noArrowAt.has(startPos)) abort();
      const allowsReturnType = !this.match(43) || this.state.tsArrowReturnTypeAllowed;
      const isRestricted = this.tsIsArrowReturnTypeRestrictedAt(startPos);
      typeParameters = this.tsParseTypeParameters(this.tsParseConstModifier);
      let expr;
      if (isRestricted) {
        const paramsStartPos = this.state.start;
        this.tsArrowReturnTypeAt.delete(paramsStartPos);
        try {
          expr = this.tsParseWithRestrictedArrowReturnType(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), allowsReturnType, true);
        } finally {
          const returnTypeStart = this.tsArrowReturnTypeAt.get(paramsStartPos);
          if (returnTypeStart !== void 0) {
            this.tsArrowReturnTypeAt.set(startPos, returnTypeStart);
          }
        }
      } else {
        expr = super.parseMaybeAssign(refExpressionErrors, isParenItem);
      }
      if (expr.type !== "ArrowFunctionExpression" || expr.extra?.parenthesized) {
        abort();
      }
      if (typeParameters?.params.length !== 0) {
        this.resetStartLocationFromNode(expr, typeParameters);
      }
      expr.typeParameters = typeParameters;
      if (this.hasPlugin("jsx") && expr.typeParameters.params.length === 1 && !expr.typeParameters.extra?.trailingComma) {
        const parameter = expr.typeParameters.params[0];
        if (!parameter.constraint) {
          this.raise(TSErrors.SingleTypeParameterWithoutTrailingComma, this.optionFlags & 256 ? createPositionWithColumnOffset(parameter.loc.end, 1) : parameter, {
            typeParameterName: parameter.name.name
          });
        }
      }
      return expr;
    }, state);
    if (jsx2 && arrow.node && arrow.error && !(this.optionFlags & 4096)) {
      throw arrow.error;
    }
    if (arrow.error && this.tsShouldKeepArrowErrorAt(arrow.error, state.start)) {
      if (!arrow.node) throw arrow.error;
      this.state = arrow.failState;
      if (typeParameters) this.reportReservedArrowTypeParam(typeParameters);
      return arrow.node;
    }
    if (!arrow.error && !arrow.aborted) {
      if (typeParameters) this.reportReservedArrowTypeParam(typeParameters);
      return arrow.node;
    }
    if (!jsx2) {
      assert(!this.hasPlugin("jsx"));
      typeCast = this.tryParse(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), state);
      if (!typeCast.error) return typeCast.node;
    }
    if (jsx2?.node) {
      this.state = jsx2.failState;
      return jsx2.node;
    }
    if (arrow.node) {
      this.state = arrow.failState;
      if (typeParameters) this.reportReservedArrowTypeParam(typeParameters);
      return arrow.node;
    }
    if (typeCast?.node) {
      this.state = typeCast.failState;
      return typeCast.node;
    }
    throw jsx2?.error || arrow.error || typeCast?.error;
  }
  reportReservedArrowTypeParam(node) {
    if (node.params.length === 1 && !node.params[0].constraint && !node.extra?.trailingComma && this.getPluginOption("typescript", "disallowAmbiguousJSXLike")) {
      this.raise(TSErrors.ReservedArrowTypeParam, node);
    }
  }
  parseMaybeUnary(refExpressionErrors, sawUnary) {
    if (!this.hasPlugin("jsx") && this.match(43)) {
      return this.tsParseTypeAssertion();
    }
    return super.parseMaybeUnary(refExpressionErrors, sawUnary);
  }
  parseArrow(node) {
    if (this.match(10)) {
      const startPos = this.offsetToSourcePos(node.start);
      if (this.noArrowAt.has(startPos)) return;
      const returnTypeStart = this.sourceToOffsetPos(this.state.start);
      const result = this.tryParse((abort) => {
        const returnType = this.tsParseTypeOrTypePredicateAnnotation(10);
        if (this.canInsertSemicolon() || !this.match(15)) abort();
        return returnType;
      });
      if (result.aborted) return;
      if (!result.thrown) {
        if (result.error) this.state = result.failState;
        node.returnType = result.node;
        if (this.tsIsArrowReturnTypeRestrictedAt(startPos)) {
          this.tsArrowReturnTypeAt.set(startPos, returnTypeStart);
        }
      }
    }
    return super.parseArrow(node);
  }
  parseFunctionParamType(param) {
    if (this.eat(13)) {
      param.optional = true;
    }
    const type = this.tsTryParseTypeAnnotation();
    if (type) param.typeAnnotation = type;
    this.resetEndLocation(param);
    return param;
  }
  isAssignable(node, isBinding) {
    switch (node.type) {
      case "TSTypeCastExpression":
        return this.isAssignable(node.expression, isBinding);
      case "TSParameterProperty":
        return true;
      default:
        return super.isAssignable(node, isBinding);
    }
  }
  toAssignable(node, isLHS = false) {
    if (tsIsTypeCast(node)) {
      if (isLHS) {
        this.expressionScope.recordArrowParameterBindingError(TSErrors.UnexpectedTypeCastInParameter, node);
      } else {
        this.raiseOnce(TSErrors.UnexpectedTypeCastInParameter, node);
      }
      this.toAssignable(node.expression, isLHS);
      return;
    }
    switch (node.type) {
      case "ParenthesizedExpression":
        this.toAssignableParenthesizedExpression(node, isLHS);
        break;
      case "AssignmentExpression":
        if (!isLHS && node.left.type === "TSTypeCastExpression") {
          node.left = this.typeCastToParameter(node.left);
        }
      default:
        super.toAssignable(node, isLHS);
    }
  }
  toAssignableParenthesizedExpression(node, isLHS) {
    if (tsIsTypeCast(node.expression) || node.expression.type === "ParenthesizedExpression") {
      this.toAssignable(node.expression, isLHS);
    } else {
      super.toAssignable(node, isLHS);
    }
  }
  checkToRestConversion(node, allowPattern) {
    if (tsIsTypeCast(node)) {
      this.checkToRestConversion(node.expression, false);
    } else {
      super.checkToRestConversion(node, allowPattern);
    }
  }
  isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding) {
    switch (type) {
      case "TSTypeCastExpression":
        return true;
      case "TSParameterProperty":
        return "parameter";
      case "TSNonNullExpression":
        return "expression";
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSTypeAssertion":
        return (binding !== 64 || !isUnparenthesizedInAssign) && ["expression", true];
      default:
        return super.isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding);
    }
  }
  parseBindingAtom() {
    if (this.state.type === 74) {
      return this.parseIdentifier(true);
    }
    return super.parseBindingAtom();
  }
  parseMaybeDecoratorArguments(expr, startLoc) {
    if (this.match(43) || this.match(47)) {
      const typeArguments = this.tsParseTypeArgumentsInExpression();
      if (this.match(6)) {
        const call = super.parseMaybeDecoratorArguments(expr, startLoc);
        call.typeArguments = typeArguments;
        return call;
      }
      this.unexpected(null, 6);
    }
    return super.parseMaybeDecoratorArguments(expr, startLoc);
  }
  checkCommaAfterRest(close) {
    if (this.state.isAmbientContext && this.match(8) && this.lookaheadCharCode() === close) {
      this.next();
      return false;
    }
    return super.checkCommaAfterRest(close);
  }
  isClassMethod() {
    return this.match(43) || super.isClassMethod();
  }
  isClassProperty() {
    return this.match(31) || this.match(10) || super.isClassProperty();
  }
  parseMaybeDefault(startLoc, left) {
    const node = super.parseMaybeDefault(startLoc, left);
    if (node.type === "AssignmentPattern" && node.typeAnnotation && node.right.start < node.typeAnnotation.start) {
      this.raise(TSErrors.TypeAnnotationAfterAssign, node.typeAnnotation);
    }
    return node;
  }
  getTokenFromCode(code2) {
    if (this.state.inType) {
      if (code2 === 62) {
        this.finishOp(44, 1);
        return;
      }
      if (code2 === 60) {
        this.finishOp(43, 1);
        return;
      }
    }
    super.getTokenFromCode(code2);
  }
  reScan_lt_gt() {
    const {
      type
    } = this.state;
    if (type === 43) {
      this.state.pos -= 1;
      this.readToken_lt();
    } else if (type === 44) {
      this.state.pos -= 1;
      this.readToken_gt();
    }
  }
  reScan_lt() {
    const {
      type
    } = this.state;
    if (type === 47) {
      this.state.pos -= 2;
      this.finishOp(43, 1);
      return 43;
    }
    return type;
  }
  toAssignableListItem(exprList, index, isLHS) {
    const node = exprList[index];
    if (node.type === "TSTypeCastExpression") {
      exprList[index] = this.typeCastToParameter(node);
    }
    super.toAssignableListItem(exprList, index, isLHS);
  }
  typeCastToParameter(node) {
    node.expression.typeAnnotation = node.typeAnnotation;
    this.resetEndLocationFromNode(node.expression, node.typeAnnotation);
    return node.expression;
  }
  shouldParseArrow(params) {
    if (this.match(10)) {
      return params.every((expr) => this.isAssignable(expr, true));
    }
    return super.shouldParseArrow(params);
  }
  parseAsyncArrowHead(startLoc) {
    if (!this.match(10)) return super.parseAsyncArrowHead(startLoc);
    const returnTypeStart = this.sourceToOffsetPos(this.state.start);
    const result = this.tryParse((abort) => {
      const returnType = this.tsParseTypeAnnotation();
      if (!this.match(15)) abort();
      return returnType;
    });
    if (result.aborted || result.thrown) return void 0;
    if (result.error) this.state = result.failState;
    const startPos = this.offsetToSourcePos(startLoc.index);
    if (this.tsIsArrowReturnTypeRestrictedAt(startPos)) {
      this.tsArrowReturnTypeAt.set(startPos, returnTypeStart);
    }
    const node = this.startNodeAt(startLoc);
    node.returnType = result.node;
    return node;
  }
  atPossibleAsyncArrow(base) {
    return super.atPossibleAsyncArrow(base) && !this.noArrowAt.has(this.offsetToSourcePos(base.start));
  }
  parseMaybeConditional(refExpressionErrors) {
    if (!this.tsIsArrowReturnTypeRestrictedAt(this.state.start)) {
      return super.parseMaybeConditional(refExpressionErrors);
    }
    const allowsReturnType = this.state.tsArrowReturnTypeAllowed;
    const expr = super.parseMaybeConditional(refExpressionErrors);
    if (tokenIsAssignment(this.state.type)) {
      this.tsRestrictArrowReturnTypeAt(this.nextTokenStart(), allowsReturnType);
    }
    return expr;
  }
  parseArrowExpression(node, params, isAsync, trailingCommaLoc) {
    const startPos = this.offsetToSourcePos(node.start);
    if (this.tsIsArrowReturnTypeRestrictedAt(startPos)) {
      const genericParams = this.state.tsGenericArrowParams;
      const parse2 = () => super.parseArrowExpression(node, params, isAsync, trailingCommaLoc);
      return this.tsParseWithRestrictedArrowReturnType(genericParams && node.returnType ? () => this.tsParseWithDeferredArrowErrors(parse2) : parse2, this.state.tsArrowReturnTypeAllowed || !genericParams && tsHasUnambiguousArrowParams(params));
    }
    return super.parseArrowExpression(node, params, isAsync, trailingCommaLoc);
  }
  canHaveLeadingDecorator() {
    return super.canHaveLeadingDecorator() || this.isAbstractClass();
  }
  jsxParseOpeningElementAfterName(node) {
    if (this.match(43) || this.match(47)) {
      const typeArguments = this.tsTryParseAndCatch(() => this.tsParseTypeArgumentsInExpression());
      if (typeArguments) {
        node.typeArguments = typeArguments;
      }
    }
    return super.jsxParseOpeningElementAfterName(node);
  }
  getGetterSetterExpectedParamCount(method) {
    const baseCount = super.getGetterSetterExpectedParamCount(method);
    const params = this.getObjectOrClassMethodParams(method);
    const firstParam = params[0];
    const hasContextParam = firstParam && this.isThisParam(firstParam);
    return hasContextParam ? baseCount + 1 : baseCount;
  }
  parseCatchClauseParam() {
    const param = super.parseCatchClauseParam();
    const type = this.tsTryParseTypeAnnotation();
    if (type) {
      param.typeAnnotation = type;
      this.resetEndLocation(param);
    }
    return param;
  }
  tsInAmbientContext(cb) {
    const {
      isAmbientContext: oldIsAmbientContext,
      strict: oldStrict
    } = this.state;
    this.state.isAmbientContext = true;
    this.state.strict = false;
    try {
      return cb();
    } finally {
      this.state.isAmbientContext = oldIsAmbientContext;
      this.state.strict = oldStrict;
    }
  }
  parseClass(node, isStatement, optionalId) {
    const oldInAbstractClass = this.state.inAbstractClass;
    this.state.inAbstractClass = !!node.abstract;
    try {
      return super.parseClass(node, isStatement, optionalId);
    } finally {
      this.state.inAbstractClass = oldInAbstractClass;
    }
  }
  tsParseAbstractDeclaration(node, decorators) {
    if (this.match(76)) {
      node.abstract = true;
      return this.maybeTakeDecorators(decorators, this.parseClass(node, true, false));
    } else if (this.isContextual(128)) {
      if (!this.hasFollowingLineBreak()) {
        node.abstract = true;
        this.raise(TSErrors.NonClassMethodPropertyHasAbstractModifier, node);
        return this.tsParseInterfaceDeclaration(node);
      } else {
        return null;
      }
    }
    throw this.unexpected(null, 76);
  }
  parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope) {
    const method = super.parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope);
    if (method.abstract || method.type === "TSAbstractMethodDefinition") {
      const hasEstreePlugin = this.hasPlugin("estree");
      const methodFn = hasEstreePlugin ? method.value : method;
      if (methodFn.body) {
        const {
          key
        } = method;
        this.raise(TSErrors.AbstractMethodHasImplementation, method, {
          methodName: key.type === "Identifier" && !method.computed ? key.name : `[${this.input.slice(this.offsetToSourcePos(key.start), this.offsetToSourcePos(key.end))}]`
        });
      }
    }
    return method;
  }
  tsParseTypeParameterName() {
    return this.parseIdentifier();
  }
  shouldParseAsAmbientContext() {
    return !!this.getPluginOption("typescript", "dts");
  }
  parse() {
    if (this.shouldParseAsAmbientContext()) {
      this.state.isAmbientContext = true;
    }
    return super.parse();
  }
  getExpression() {
    if (this.shouldParseAsAmbientContext()) {
      this.state.isAmbientContext = true;
    }
    return super.getExpression();
  }
  parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly) {
    if (!isString && isMaybeTypeOnly) {
      this.parseTypeOnlyExportSpecifier(node, isInTypeExport);
      return this.finishNode(node, "ExportSpecifier");
    }
    node.exportKind = "value";
    return super.parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly);
  }
  parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly) {
    if (!importedIsString && isMaybeTypeOnly) {
      this.parseTypeOnlyImportSpecifier(specifier);
      return this.finishNode(specifier, "ImportSpecifier");
    }
    specifier.importKind = "value";
    return super.parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly);
  }
  checkImportSpecifier(specifier, isInTypeOnlyImport) {
    const hasTypeSpecifier = specifier.importKind === "type";
    if (hasTypeSpecifier && isInTypeOnlyImport) {
      this.raise(TSErrors.TypeModifierIsUsedInTypeImports, specifier);
    }
    super.checkImportSpecifier(specifier, isInTypeOnlyImport, hasTypeSpecifier || isInTypeOnlyImport ? 4098 : 4096);
  }
  parseTypeOnlyImportSpecifier(node) {
    let leftOfAs = node.imported;
    let hasTypeSpecifier = false;
    if (this.isContextual(90)) {
      const firstAs = this.parseIdentifier();
      if (this.isContextual(90)) {
        const secondAs = this.parseIdentifier();
        if (tokenIsKeywordOrIdentifier(this.state.type)) {
          hasTypeSpecifier = true;
          leftOfAs = firstAs;
          node.local = this.parseIdentifier();
        } else {
          node.local = secondAs;
        }
      } else if (tokenIsKeywordOrIdentifier(this.state.type)) {
        node.local = this.parseIdentifier();
      } else {
        hasTypeSpecifier = true;
        leftOfAs = firstAs;
      }
    } else if (this.tsIsStartOfModuleExportName()) {
      hasTypeSpecifier = true;
      leftOfAs = this.parseModuleExportName();
    }
    node.imported = leftOfAs;
    node.importKind = hasTypeSpecifier ? "type" : "value";
    node.local ??= this.eatContextual(90) ? this.parseIdentifier() : this.cloneIdentifier(node.imported);
  }
  parseTypeOnlyExportSpecifier(node, isInTypeOnly) {
    const local = node.local;
    let hasTypeSpecifier = false;
    if (this.isContextual(90)) {
      const firstAs = this.parseIdentifier();
      if (this.isContextual(90)) {
        const secondAs = this.parseIdentifier();
        if (this.tsIsStartOfModuleExportName()) {
          hasTypeSpecifier = true;
          node.local = firstAs;
          node.exported = this.parseModuleExportName();
        } else {
          node.exported = secondAs;
        }
      } else if (this.tsIsStartOfModuleExportName()) {
        node.exported = this.parseModuleExportName();
      } else {
        hasTypeSpecifier = true;
        node.local = firstAs;
      }
    } else if (this.tsIsStartOfModuleExportName()) {
      hasTypeSpecifier = true;
      node.local = this.parseModuleExportName();
    }
    if (hasTypeSpecifier && isInTypeOnly) {
      this.raise(TSErrors.TypeModifierIsUsedInTypeExports, local);
    }
    node.exportKind = hasTypeSpecifier ? "type" : "value";
    node.exported ??= this.eatContextual(90) ? this.parseModuleExportName() : this.isStringModuleExportName(node.local) ? this.cloneStringLiteral(node.local) : this.cloneIdentifier(node.local);
  }
  tsIsStartOfModuleExportName() {
    return tokenIsKeywordOrIdentifier(this.state.type) || this.match(133);
  }
  fillOptionalPropertiesForTSESLint(node) {
    switch (node.type) {
      case "ImportDeclaration":
        node.phase ??= null;
        return;
      case "ExpressionStatement":
        node.directive ??= void 0;
        return;
      case "RestElement":
        node.value = void 0;
      case "Identifier":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "ObjectPattern":
        node.decorators ??= [];
        node.optional ??= false;
        node.typeAnnotation ??= void 0;
        return;
      case "TSParameterProperty":
        node.accessibility ??= void 0;
        node.decorators ??= [];
        node.override ??= false;
        node.readonly ??= false;
        node.static ??= false;
        return;
      case "TSEmptyBodyFunctionExpression":
        node.body = null;
      case "TSDeclareFunction":
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ClassMethod":
      case "ClassPrivateMethod":
        node.declare ??= false;
        node.returnType ??= void 0;
        node.typeParameters ??= void 0;
        return;
      case "Property":
        node.optional ??= false;
        return;
      case "TSMethodSignature":
      case "TSPropertySignature":
        node.optional ??= false;
      case "TSIndexSignature":
        node.accessibility ??= void 0;
        node.readonly ??= false;
        node.static ??= false;
        return;
      case "TSAbstractPropertyDefinition":
      case "PropertyDefinition":
      case "TSAbstractAccessorProperty":
      case "AccessorProperty":
        node.declare ??= false;
        node.definite ??= false;
        node.readonly ??= false;
        node.typeAnnotation ??= void 0;
      case "TSAbstractMethodDefinition":
      case "MethodDefinition":
        node.accessibility ??= void 0;
        node.decorators ??= [];
        node.override ??= false;
        node.optional ??= false;
        return;
      case "ClassExpression":
        node.id ??= null;
      case "ClassDeclaration":
        node.abstract ??= false;
        node.declare ??= false;
        node.decorators ??= [];
        node.implements ??= [];
        node.superTypeArguments ??= void 0;
        node.typeParameters ??= void 0;
        return;
      case "TSTypeAliasDeclaration":
      case "VariableDeclaration":
        node.declare ??= false;
        return;
      case "VariableDeclarator":
        node.definite ??= false;
        return;
      case "TSEnumDeclaration":
        node.const ??= false;
        node.declare ??= false;
        return;
      case "TSEnumMember":
        node.computed ??= false;
        return;
      case "TSImportType":
        node.qualifier ??= null;
        node.options ??= null;
        node.typeArguments ??= null;
        return;
      case "TSInterfaceDeclaration":
        node.declare ??= false;
        node.extends ??= [];
        return;
      case "TSMappedType":
        node.optional ??= false;
        node.readonly ??= void 0;
        return;
      case "TSModuleDeclaration":
        node.declare ??= false;
        node.global ??= node.kind === "global";
        return;
      case "TSTypeParameter":
        node.const ??= false;
        node.in ??= false;
        node.out ??= false;
        return;
    }
  }
  chStartsBindingIdentifierAndNotRelationalOperator(ch, pos) {
    if (isIdentifierStart(ch)) {
      keywordAndTSRelationalOperator.lastIndex = pos;
      if (keywordAndTSRelationalOperator.test(this.input)) {
        const endCh = this.codePointAtPos(keywordAndTSRelationalOperator.lastIndex);
        if (!isIdentifierChar(endCh) && endCh !== 92) {
          return false;
        }
      }
      return true;
    } else if (ch === 92) {
      return true;
    } else {
      return false;
    }
  }
  nextTokenIsIdentifierAndNotTSRelationalOperatorOnSameLine() {
    const next = this.nextTokenInLineStart();
    const nextCh = this.codePointAtPos(next);
    return this.chStartsBindingIdentifierAndNotRelationalOperator(nextCh, next);
  }
  nextTokenIsStringLiteralOnSameLine() {
    const next = this.nextTokenInLineStart();
    const nextCh = this.codePointAtPos(next);
    return nextCh === 34 || nextCh === 39;
  }
};
function isPossiblyLiteralEnum(expression) {
  if (expression.type !== "MemberExpression") return false;
  const {
    computed,
    property
  } = expression;
  if (computed && property.type !== "StringLiteral" && (property.type !== "TemplateLiteral" || property.expressions.length > 0)) {
    return false;
  }
  return isUncomputedMemberExpressionChain(expression.object);
}
function isValidAmbientConstInitializer(expression, estree2) {
  const {
    type
  } = expression;
  if (expression.extra?.parenthesized) {
    return false;
  }
  if (estree2) {
    if (type === "Literal") {
      const {
        value
      } = expression;
      if (typeof value === "string" || typeof value === "boolean") {
        return true;
      }
    }
  } else {
    if (type === "StringLiteral" || type === "BooleanLiteral") {
      return true;
    }
  }
  if (isNumber(expression, estree2) || isNegativeNumber(expression, estree2)) {
    return true;
  }
  if (type === "TemplateLiteral" && expression.expressions.length === 0) {
    return true;
  }
  if (isPossiblyLiteralEnum(expression)) {
    return true;
  }
  return false;
}
function isNumber(expression, estree2) {
  if (estree2) {
    return expression.type === "Literal" && (typeof expression.value === "number" || "bigint" in expression);
  }
  return expression.type === "NumericLiteral" || expression.type === "BigIntLiteral";
}
function isNegativeNumber(expression, estree2) {
  if (expression.type === "UnaryExpression") {
    const {
      operator,
      argument
    } = expression;
    if (operator === "-" && isNumber(argument, estree2)) {
      return true;
    }
  }
  return false;
}
function isUncomputedMemberExpressionChain(expression) {
  if (expression.type === "Identifier") return true;
  if (expression.type !== "MemberExpression" || expression.computed) {
    return false;
  }
  return isUncomputedMemberExpressionChain(expression.object);
}
function buildModifiersMap(allowed, disallow = []) {
  const map = /* @__PURE__ */ new Map();
  for (const modifier of allowed) {
    map.set(modifier, true);
  }
  for (const modifier of disallow) {
    map.set(modifier, false);
  }
  return map;
}
var PlaceholderErrorTemplates = {
  ClassNameIsRequired: "A class name is required.",
  UnexpectedSpace: "Unexpected space in placeholder."
};
var PlaceholderErrors = ParseErrorEnum`placeholders`(PlaceholderErrorTemplates);
var placeholders = (superClass) => class PlaceholdersParserMixin extends superClass {
  parsePlaceholder(expectedNode) {
    if (this.match(132)) {
      const node = this.startNode();
      this.next();
      this.assertNoSpace();
      node.name = super.parseIdentifier(true);
      this.assertNoSpace();
      this.expect(132);
      return this.finishPlaceholder(node, expectedNode);
    }
  }
  finishPlaceholder(node, expectedNode) {
    let placeholder = node;
    if (!placeholder.expectedNode || !placeholder.type) {
      placeholder = this.finishNode(placeholder, "Placeholder");
    }
    placeholder.expectedNode = expectedNode;
    return placeholder;
  }
  getTokenFromCode(code2) {
    if (code2 === 37 && this.input.charCodeAt(this.state.pos + 1) === 37) {
      this.finishOp(132, 2);
    } else {
      super.getTokenFromCode(code2);
    }
  }
  parseExprAtom(refExpressionErrors) {
    return this.parsePlaceholder("Expression") || super.parseExprAtom(refExpressionErrors);
  }
  parseIdentifier(liberal) {
    return this.parsePlaceholder("Identifier") || super.parseIdentifier(liberal);
  }
  checkReservedWord(word, startLoc, checkKeywords, isBinding) {
    if (word !== void 0) {
      super.checkReservedWord(word, startLoc, checkKeywords, isBinding);
    }
  }
  cloneIdentifier(node) {
    const cloned = super.cloneIdentifier(node);
    if (cloned.type === "Placeholder") {
      cloned.expectedNode = node.expectedNode;
    }
    return cloned;
  }
  cloneStringLiteral(node) {
    if (node.type === "Placeholder") {
      return this.cloneIdentifier(node);
    }
    return super.cloneStringLiteral(node);
  }
  parseBindingAtom() {
    return this.parsePlaceholder("Pattern") || super.parseBindingAtom();
  }
  isValidLVal(type, disallowCallExpression, isParenthesized, binding) {
    return type === "Placeholder" || super.isValidLVal(type, disallowCallExpression, isParenthesized, binding);
  }
  toAssignable(node, isLHS) {
    if (node && node.type === "Placeholder" && node.expectedNode === "Expression") {
      node.expectedNode = "Pattern";
    } else {
      super.toAssignable(node, isLHS);
    }
  }
  chStartsBindingIdentifier(ch, pos) {
    if (super.chStartsBindingIdentifier(ch, pos)) {
      return true;
    }
    const next = this.nextTokenStart();
    if (this.input.charCodeAt(next) === 37 && this.input.charCodeAt(next + 1) === 37) {
      return true;
    }
    return false;
  }
  verifyBreakContinue(node, isBreak) {
    if (node.label?.type === "Placeholder") return;
    super.verifyBreakContinue(node, isBreak);
  }
  parseExpressionStatement(node, expr, flags) {
    if (expr.type !== "Placeholder" || expr.extra?.parenthesized) {
      return super.parseExpressionStatement(node, expr, flags);
    }
    if (this.match(10)) {
      const stmt = node;
      stmt.label = this.finishPlaceholder(expr, "Identifier");
      this.next();
      stmt.body = flags & 8 ? super.parseStatementOrSloppyAnnexBFunctionDeclaration(true) : super.parseStatement();
      return this.finishNode(stmt, "LabeledStatement");
    }
    this.semicolon();
    const stmtPlaceholder = node;
    stmtPlaceholder.name = expr.name;
    return this.finishPlaceholder(stmtPlaceholder, "Statement");
  }
  parseBlock(allowDirectives, createNewLexicalScope, afterBlockParse) {
    return this.parsePlaceholder("BlockStatement") || super.parseBlock(allowDirectives, createNewLexicalScope, afterBlockParse);
  }
  parseFunctionId(requireId) {
    return this.parsePlaceholder("Identifier") || super.parseFunctionId(requireId);
  }
  parseClass(node, isStatement, optionalId) {
    const type = isStatement ? "ClassDeclaration" : "ClassExpression";
    this.next();
    const oldStrict = this.state.strict;
    const placeholder = this.parsePlaceholder("Identifier");
    if (placeholder) {
      if (this.match(77) || this.match(132) || this.match(2)) {
        node.id = placeholder;
      } else if (optionalId || !isStatement) {
        node.id = null;
        node.body = this.finishPlaceholder(placeholder, "ClassBody");
        return this.finishNode(node, type);
      } else {
        throw this.raise(PlaceholderErrors.ClassNameIsRequired, this.state.startLoc);
      }
    } else {
      this.parseClassId(node, isStatement, optionalId);
    }
    super.parseClassSuper(node);
    node.body = this.parsePlaceholder("ClassBody") || super.parseClassBody(!!node.superClass, oldStrict);
    return this.finishNode(node, type);
  }
  parseExport(node, decorators) {
    const placeholder = this.parsePlaceholder("Identifier");
    if (!placeholder) return super.parseExport(node, decorators);
    const node2 = node;
    if (!this.isContextual(95) && !this.match(8)) {
      node2.specifiers = [];
      node2.source = null;
      node2.declaration = this.finishPlaceholder(placeholder, "Declaration");
      return this.finishNode(node2, "ExportNamedDeclaration");
    }
    this.expectPlugin("exportDefaultFrom");
    const specifier = this.startNode();
    specifier.exported = placeholder;
    node2.specifiers = [this.finishNode(specifier, "ExportDefaultSpecifier")];
    return super.parseExport(node2, decorators);
  }
  isExportDefaultSpecifier() {
    if (this.match(61)) {
      const next = this.nextTokenStart();
      if (this.isUnparsedContextual(next, "from")) {
        if (this.input.startsWith(tokenLabelName(132), this.hasPlugin("exportDefaultFrom") ? this.nextTokenStartSince(next + 4) : this.nextTokenInLineStartSince(next + 4))) {
          return true;
        }
      }
    }
    return super.isExportDefaultSpecifier();
  }
  maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier) {
    if (node.specifiers?.length) {
      return true;
    }
    return super.maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier);
  }
  checkNamedExport() {
  }
  parseImport(node) {
    const placeholder = this.parsePlaceholder("Identifier");
    if (!placeholder) return super.parseImport(node);
    node.specifiers = [];
    if (!this.isContextual(95) && !this.match(8)) {
      node.source = this.finishPlaceholder(placeholder, "StringLiteral");
      this.maybeParseImportAttributes(node);
      this.semicolon();
      this.sawUnambiguousESM = true;
      return this.finishNode(node, "ImportDeclaration");
    }
    const specifier = this.startNodeAtNode(placeholder);
    specifier.local = placeholder;
    node.specifiers.push(this.finishNode(specifier, "ImportDefaultSpecifier"));
    if (this.eat(8)) {
      const hasStarImport = this.maybeParseStarImportSpecifier(node);
      if (!hasStarImport) this.parseNamedOrFilteredImportSpecifiers(node);
    }
    this.expectContextual(95);
    return super.parseImportSourceAndAttributes(node);
  }
  parseImportSource() {
    return this.parsePlaceholder("StringLiteral") || super.parseImportSource();
  }
  assertNoSpace() {
    if (this.state.start > this.offsetToSourcePos(this.state.lastTokEndLoc.index)) {
      this.raise(PlaceholderErrors.UnexpectedSpace, this.state.lastTokEndLoc);
    }
  }
};
var v8intrinsic = (superClass) => class V8IntrinsicMixin extends superClass {
  parseV8Intrinsic() {
    if (this.match(50)) {
      const v8IntrinsicStartLoc = this.state.startLoc;
      const node = this.startNode();
      this.next();
      if (tokenIsIdentifier(this.state.type)) {
        this.setLoc(this.state.startLoc);
        const name = this.parseIdentifierName();
        const identifier = this.createIdentifier(node, name);
        this.castNodeTo(identifier, "V8IntrinsicIdentifier");
        if (this.match(6)) {
          return identifier;
        }
      }
      this.unexpected(v8IntrinsicStartLoc);
    }
  }
  parseExprAtom(refExpressionErrors) {
    return this.parseV8Intrinsic() || super.parseExprAtom(refExpressionErrors);
  }
};
var PIPELINE_PROPOSALS = ["fsharp", "hack"];
var TOPIC_TOKENS = ["^^", "@@", "^", "%", "#"];
function validatePlugins(pluginsMap) {
  if (pluginsMap.has("decorators")) {
    if (pluginsMap.has("decorators-legacy")) {
      throw new Error("Cannot use the decorators and decorators-legacy plugin together");
    }
  }
  if (pluginsMap.has("flow") && pluginsMap.has("typescript")) {
    throw new Error("Cannot combine flow and typescript plugins.");
  }
  if (pluginsMap.has("placeholders") && pluginsMap.has("v8intrinsic")) {
    throw new Error("Cannot combine placeholders and v8intrinsic plugins.");
  }
  if (pluginsMap.has("pipelineOperator")) {
    const proposal = pluginsMap.get("pipelineOperator").proposal;
    if (!PIPELINE_PROPOSALS.includes(proposal)) {
      const proposalList = PIPELINE_PROPOSALS.map((p) => `"${p}"`).join(", ");
      throw new Error(`"pipelineOperator" requires "proposal" option whose value must be one of: ${proposalList}.`);
    }
    if (proposal === "hack") {
      if (pluginsMap.has("placeholders")) {
        throw new Error("Cannot combine placeholders plugin and Hack-style pipes.");
      }
      if (pluginsMap.has("v8intrinsic")) {
        throw new Error("Cannot combine v8intrinsic plugin and Hack-style pipes.");
      }
      const topicToken = pluginsMap.get("pipelineOperator").topicToken;
      if (!TOPIC_TOKENS.includes(topicToken)) {
        const tokenList = TOPIC_TOKENS.map((t) => `"${t}"`).join(", ");
        throw new Error(`"pipelineOperator" in "proposal": "hack" mode also requires a "topicToken" option whose value must be one of: ${tokenList}.`);
      }
    }
  }
  if (pluginsMap.has("moduleAttributes")) {
    throw new Error("`moduleAttributes` has been removed in Babel 8, please migrate to import attributes instead.");
  }
  if (pluginsMap.has("importAssertions")) {
    throw new Error("`importAssertions` has been removed in Babel 8, please use import attributes instead.");
  }
  if (pluginsMap.has("deprecatedImportAssert")) {
    console.warn("`deprecatedImportAssert` has been removed in Babel 8, please use import attributes instead.");
  } else if (pluginsMap.has("importAttributes") && pluginsMap.get("importAttributes").deprecatedAssertSyntax) {
    console.warn("The 'importAttributes' plugin has been removed in Babel 8. Please migrate any usage of `assert`-style attributes to `with`.");
  }
  if (pluginsMap.has("recordAndTuple")) {
    throw new Error("The 'recordAndTuple' plugin has been removed in Babel 8. Please remove it from your configuration.");
  }
  if (pluginsMap.has("asyncDoExpressions") && !pluginsMap.has("doExpressions")) {
    const error = new Error("'asyncDoExpressions' requires 'doExpressions', please add 'doExpressions' to parser plugins.");
    error.missingPlugins = "doExpressions";
    throw error;
  }
  if (pluginsMap.has("optionalChainingAssign") && pluginsMap.get("optionalChainingAssign").version !== "2023-07") {
    throw new Error("The 'optionalChainingAssign' plugin requires a 'version' option, representing the last proposal update. Currently, the only supported value is '2023-07'.");
  }
  if (pluginsMap.has("discardBinding") && pluginsMap.get("discardBinding").syntaxType !== "void") {
    throw new Error("The 'discardBinding' plugin requires a 'syntaxType' option. Currently the only supported value is 'void'.");
  }
  if (pluginsMap.has("decimal")) {
    throw new Error("The 'decimal' plugin has been removed in Babel 8. Please remove it from your configuration.");
  }
  if (pluginsMap.has("importReflection")) {
    throw new Error("The 'importReflection' plugin has been removed in Babel 8. Use 'sourcePhaseImports' instead, and replace 'import module' with 'import source' in your code.");
  }
  if (pluginsMap.has("deferredReexports") && !pluginsMap.has("deferredImportEvaluation")) {
    throw new Error("The 'deferredReexports' plugin requires 'deferredImportEvaluation'.");
  }
}
var mixinPlugins = {
  estree,
  jsx,
  flow,
  typescript,
  v8intrinsic,
  placeholders
};
var mixinPluginNames = Object.keys(mixinPlugins);
var Parser = class extends StatementParser {
  constructor(options, input, pluginsMap) {
    const normalizedOptions = getOptions(options);
    super(normalizedOptions, input);
    this.options = normalizedOptions;
    this.initializeScopes();
    this.plugins = pluginsMap;
    this.filename = normalizedOptions.sourceFilename;
    this.startIndex = normalizedOptions.startIndex;
    let optionFlags = 0;
    if (normalizedOptions.allowAwaitOutsideFunction) {
      optionFlags |= 1;
    }
    if (normalizedOptions.allowReturnOutsideFunction) {
      optionFlags |= 2;
    }
    if (normalizedOptions.allowImportExportEverywhere) {
      optionFlags |= 8;
    }
    if (normalizedOptions.allowSuperOutsideMethod) {
      optionFlags |= 16;
    }
    if (normalizedOptions.allowUndeclaredExports) {
      optionFlags |= 64;
    }
    if (normalizedOptions.allowNewTargetOutsideFunction) {
      optionFlags |= 4;
    }
    if (normalizedOptions.allowYieldOutsideFunction) {
      optionFlags |= 32;
    }
    if (normalizedOptions.ranges) {
      optionFlags |= 128;
    }
    if (normalizedOptions.locations === true) {
      optionFlags |= 256;
    }
    if (normalizedOptions.tokens) {
      optionFlags |= 512;
    }
    if (normalizedOptions.createImportExpressions) {
      optionFlags |= 1024;
    }
    if (normalizedOptions.createParenthesizedExpressions) {
      optionFlags |= 2048;
    }
    if (normalizedOptions.errorRecovery) {
      optionFlags |= 4096;
    }
    if (normalizedOptions.attachComment) {
      optionFlags |= 8192;
    }
    if (normalizedOptions.annexB) {
      optionFlags |= 16384;
    }
    this.optionFlags = optionFlags;
  }
  getScopeHandler() {
    return ScopeHandler;
  }
  parse() {
    this.enterInitialScopes();
    const file = this.startNode();
    const program = this.startNode();
    this.nextToken();
    file.errors = [];
    const result = this.parseTopLevel(file, program);
    result.errors = this.state.errors;
    result.comments.length = this.state.commentsLen;
    return result;
  }
};
function parse(input, options) {
  if (options?.sourceType === "unambiguous") {
    options = {
      ...options
    };
    try {
      options.sourceType = "module";
      const parser = getParser(options, input);
      const ast = parser.parse();
      if (parser.sawUnambiguousESM) {
        return ast;
      }
      if (parser.ambiguousScriptDifferentAst) {
        try {
          options.sourceType = "script";
          return getParser(options, input).parse();
        } catch {
        }
      } else {
        ast.program.sourceType = "script";
      }
      return ast;
    } catch (moduleError) {
      try {
        options.sourceType = "script";
        return getParser(options, input).parse();
      } catch {
      }
      throw moduleError;
    }
  } else {
    return getParser(options, input).parse();
  }
}
function parseExpression(input, options) {
  const parser = getParser(options, input);
  if (parser.options.strictMode) {
    parser.state.strict = true;
  }
  return parser.getExpression();
}
function generateExportedTokenTypes(internalTokenTypes) {
  const tokenTypes2 = {};
  for (const typeName of Object.keys(internalTokenTypes)) {
    tokenTypes2[typeName] = getExportedToken(internalTokenTypes[typeName]);
  }
  return tokenTypes2;
}
var tokTypes = generateExportedTokenTypes(tt);
function getParser(options, input) {
  let cls = Parser;
  const pluginsMap = /* @__PURE__ */ new Map();
  if (options?.plugins) {
    for (const plugin of options.plugins) {
      let name, opts;
      if (typeof plugin === "string") {
        name = plugin;
      } else {
        [name, opts] = plugin;
      }
      if (!pluginsMap.has(name)) {
        pluginsMap.set(name, opts || {});
      }
    }
    validatePlugins(pluginsMap);
    cls = getParserClass(pluginsMap);
  }
  return new cls(options, input, pluginsMap);
}
var parserClassCache = /* @__PURE__ */ new Map();
function getParserClass(pluginsMap) {
  const pluginList = [];
  for (const name of mixinPluginNames) {
    if (pluginsMap.has(name)) {
      pluginList.push(name);
    }
  }
  const key = pluginList.join("|");
  let cls = parserClassCache.get(key);
  if (!cls) {
    cls = Parser;
    for (const plugin of pluginList) {
      cls = mixinPlugins[plugin](cls);
    }
    parserClassCache.set(key, cls);
  }
  return cls;
}

// ../cli/src/weakening/js.ts
var TEST_FUNCTIONS = /* @__PURE__ */ new Set(["it", "test", "xit", "xtest", "fit"]);
var SUITE_FUNCTIONS = /* @__PURE__ */ new Set(["describe", "suite", "xdescribe", "fdescribe"]);
var MODIFIERS = /* @__PURE__ */ new Set([
  "skip",
  "only",
  "todo",
  "skipIf",
  "runIf",
  "each",
  "for",
  "concurrent",
  "sequential",
  "fails",
  "failing",
  "shuffle"
]);
var STRICT_MATCHERS = /* @__PURE__ */ new Set(["toBe", "toEqual", "toStrictEqual", "toHaveBeenCalledWith"]);
var LOOSE_MATCHERS = /* @__PURE__ */ new Set(["toBeDefined", "toBeTruthy", "toBeFalsy", "toHaveBeenCalled"]);
var THROW_MATCHERS = /* @__PURE__ */ new Set(["toThrow", "toThrowError"]);
var BUILTIN_ERROR_CLASSES = /* @__PURE__ */ new Set([
  "Error",
  "AggregateError",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError"
]);
var SYNCHRONOUS_MATCHERS = /* @__PURE__ */ new Set([
  ...STRICT_MATCHERS,
  ...LOOSE_MATCHERS,
  ...THROW_MATCHERS,
  "toMatchObject",
  "toHaveBeenCalledTimes",
  "toHaveReturned",
  "toHaveReturnedTimes",
  "toHaveReturnedWith",
  "toBeNull",
  "toBeUndefined",
  "toBeNaN"
]);
var LOSS_MATCHERS = /* @__PURE__ */ new Set([
  ...SYNCHRONOUS_MATCHERS,
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toContain",
  "toContainEqual",
  "toHaveLength",
  "toHaveProperty",
  "toMatch",
  "toHaveBeenCalledWith",
  "toHaveBeenLastCalledWith",
  "toHaveBeenNthCalledWith",
  "toHaveLastReturnedWith",
  "toHaveNthReturnedWith"
]);
var CONTEXT_ASSERTIONS = /* @__PURE__ */ new Set([
  "assert",
  "is",
  "not",
  "deepEqual",
  "notDeepEqual",
  "like",
  "true",
  "false",
  "truthy",
  "falsy",
  "throws",
  "throwsAsync",
  "notThrows",
  "notThrowsAsync",
  "regex",
  "notRegex",
  "snapshot"
]);
var CONFIG_FILE = /^\.?(?:jest\.config|vitest\.config|vitest\.workspace|stryker\.config|stryker\.conf)\.(?:[cm]?[jt]s|json)$/;
var MODULE_FILE = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/;
var TS_CONFIG = /^(?:tsconfig|jsconfig)(?:\.[^.]+)*\.json$/;
var LOADER_CONFIG = /^(?:(?:vite|vitest|jest|webpack|rollup|babel|next|astro|rspack|rsbuild|esbuild|tsup)\.config\.|vitest\.workspace\.)/;
var isProofConfig = (name) => name === "package.json" || TS_CONFIG.test(name) || LOADER_CONFIG.test(name) || name === ".babelrc";
var CONFIG_VERBS = { A: "added", M: "modified", D: "deleted", R: "renamed" };
var SKIPPED_KEYS = /* @__PURE__ */ new Set([
  "loc",
  "extra",
  "range",
  "leadingComments",
  "trailingComments",
  "innerComments"
]);
var RUNNERS = /* @__PURE__ */ new Set(["vitest", "@jest/globals", "node:test", "bun:test", "mocha"]);
var NODE_ASSERT = /* @__PURE__ */ new Set(["assert", "assert/strict", "node:assert", "node:assert/strict"]);
var NODE_ASSERT_FUNCTIONS = /* @__PURE__ */ new Set([
  "ok",
  "equal",
  "notEqual",
  "strictEqual",
  "notStrictEqual",
  "deepEqual",
  "notDeepEqual",
  "deepStrictEqual",
  "notDeepStrictEqual",
  "throws",
  "doesNotThrow",
  "rejects",
  "doesNotReject",
  "fail"
]);
var CALLBACK_METHODS = /* @__PURE__ */ new Set([
  "forEach",
  "map",
  "flatMap",
  "filter",
  "some",
  "every",
  "find",
  "findIndex",
  "reduce",
  "reduceRight"
]);
var MUTATING_ARRAY_METHODS = /* @__PURE__ */ new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin"
]);
var CHAI_TERMINALS = /* @__PURE__ */ new Set([
  "true",
  "false",
  "null",
  "undefined",
  "ok",
  "empty",
  "exist",
  "NaN"
]);
function jsWeakening(diff, classify, workingTree, budget, supervisedGroup, losses, runnerIdentity) {
  budget?.check();
  const gitBudget = supervisedGroup ? void 0 : budget;
  const isJsTest = (path) => {
    const kind = path === void 0 ? void 0 : classify(path);
    return kind?.role === "test" && kind.language !== "py";
  };
  const physicalRoot = realpathSync(diff.root);
  const readTestSource = (path, side) => {
    try {
      if (side === "head" && workingTree) {
        const actual = realpathSync(join(physicalRoot, path));
        return actual === join(physicalRoot, path) ? readFileSync(actual, "utf8") : null;
      }
      const revision = side === "base" ? diff.base : diff.head;
      const entry = git(
        diff.root,
        ["ls-tree", "-z", revision, "--", `:(literal)${path}`],
        gitBudget
      );
      if (!entry.startsWith("100644 blob ") && !entry.startsWith("100755 blob ")) return null;
      return git(diff.root, ["show", `${revision}:${path}`], gitBudget);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return null;
    }
  };
  const files = [];
  const unreadable = [];
  for (const file of diff.files) {
    const basePath = file.status === "A" ? void 0 : file.oldPath ?? file.path;
    const headPath = file.status === "D" ? void 0 : file.path;
    const baseTest = isJsTest(basePath);
    const headTest = isJsTest(headPath);
    const base = baseTest ? readTestSource(basePath, "base") : null;
    const head = headTest ? readTestSource(headPath, "head") : null;
    if (baseTest && base === null || headTest && head === null) {
      unreadable.push({
        rule: "weakening_unverified",
        severity: "warning",
        file: headPath ?? basePath ?? file.path,
        line: 1,
        test: null,
        detail: "could not safely read test file for static analysis"
      });
      continue;
    }
    const path = head !== null ? headPath : basePath;
    if (path !== void 0 && (base !== null || head !== null)) {
      files.push({ path, base, head, basePath });
    }
  }
  const symlinkCache = /* @__PURE__ */ new Map();
  const blobCache = /* @__PURE__ */ new Map();
  const traversesSymlink = (candidate, side) => {
    try {
      let links = symlinkCache.get(side);
      if (!links) {
        const entries = side === "head" && workingTree ? git(diff.root, ["ls-files", "--stage", "-z"], gitBudget) : git(
          diff.root,
          ["ls-tree", "-r", "-z", side === "base" ? diff.base : diff.head],
          gitBudget
        );
        const records = entries.split("\0");
        links = new Set(
          records.filter((entry) => entry.startsWith("120000 ")).map((entry) => entry.slice(entry.indexOf("	") + 1))
        );
        if (side !== "head" || !workingTree)
          blobCache.set(
            side,
            new Set(
              records.filter(
                (entry) => entry.startsWith("100644 blob ") || entry.startsWith("100755 blob ")
              ).map((entry) => entry.slice(entry.indexOf("	") + 1))
            )
          );
        symlinkCache.set(side, links);
      }
      let path = "";
      for (const part of candidate.split("/")) {
        path = path ? `${path}/${part}` : part;
        if (links.has(path)) return true;
        const entry = lstatSync(join(physicalRoot, path), { throwIfNoEntry: false });
        if (entry?.isSymbolicLink()) return true;
      }
      return false;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return true;
    }
  };
  const moduleCache = /* @__PURE__ */ new Map();
  const readSource = (candidate, side) => {
    const key = `${side}:${candidate}`;
    if (!moduleCache.has(key)) {
      let source = null;
      try {
        if (traversesSymlink(candidate, side)) {
          source = null;
        } else if (side === "head" && workingTree) {
          const actual = realpathSync(join(physicalRoot, candidate));
          const within = relative(physicalRoot, actual);
          if (within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within)) {
            source = readFileSync(actual, "utf8");
          }
        } else if (blobCache.get(side)?.has(candidate)) {
          source = git(
            diff.root,
            ["show", `${side === "base" ? diff.base : diff.head}:${candidate}`],
            gitBudget
          );
        }
      } catch (error) {
        if (error instanceof BudgetExceeded) throw error;
        source = null;
      }
      moduleCache.set(key, source);
    }
    return moduleCache.get(key) ?? null;
  };
  const readTarget = (target, side) => {
    if (target === ".." || target.startsWith("../") || posix.isAbsolute(target)) return null;
    const extension = posix.extname(target);
    const candidates = extension ? [
      target,
      ...extension === ".js" ? [`${target.slice(0, -3)}.ts`, `${target.slice(0, -3)}.tsx`] : []
    ] : [
      target,
      ...[".ts", ".tsx", ".js", ".mjs", ".cjs"].map((suffix) => `${target}${suffix}`),
      ...[".ts", ".tsx", ".js", ".mjs", ".cjs"].map((suffix) => `${target}/index${suffix}`)
    ];
    const found = [];
    for (const candidate of candidates) {
      if (traversesSymlink(candidate, side)) return null;
      const source = readSource(candidate, side);
      if (source !== null) found.push({ path: candidate, source });
      if (candidate === target && found.length) return found[0] ?? null;
    }
    return found.length === 1 ? found[0] ?? null : null;
  };
  const readModule = (from, specifier, side) => {
    if (!isLocalSpecifier(specifier) || specifier.includes("\0")) return null;
    let target;
    if (specifier.startsWith("#")) {
      if (specifier === "#" || specifier.endsWith("/") || specifier.includes("*")) return null;
      let directory = posix.dirname(from);
      let mapping;
      let matched = null;
      for (; ; ) {
        const packageSource = readSource(posix.join(directory, "package.json"), side);
        if (packageSource !== null) {
          try {
            const parsed = JSON.parse(packageSource);
            const imports = parsed && typeof parsed === "object" && "imports" in parsed ? parsed.imports : null;
            if (!imports || typeof imports !== "object" || Array.isArray(imports)) return null;
            const entries = imports;
            if (Object.hasOwn(entries, specifier)) {
              mapping = entries[specifier];
            } else {
              const patterns = Object.keys(entries).filter((key) => {
                const star = key.indexOf("*");
                return star !== -1 && star === key.lastIndexOf("*") && specifier.startsWith(key.slice(0, star)) && specifier.endsWith(key.slice(star + 1)) && specifier.length >= key.length;
              }).sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
              const pattern = patterns[0];
              if (pattern) {
                const star = pattern.indexOf("*");
                matched = specifier.slice(star, specifier.length - (pattern.length - star - 1));
                mapping = entries[pattern];
              }
            }
          } catch {
            return null;
          }
          break;
        }
        if (directory === ".") return null;
        directory = posix.dirname(directory);
      }
      if (typeof mapping !== "string" || !mapping.startsWith("./")) return null;
      if (matched === null && mapping.includes("*")) return null;
      const relativeTarget = (matched === null ? mapping : mapping.replaceAll("*", matched)).slice(
        2
      );
      if (relativeTarget.includes("%") || relativeTarget.includes("\\") || relativeTarget.includes("?") || relativeTarget.includes("#") || relativeTarget.split("/").some(
        (segment) => !segment || segment === "." || segment === ".." || segment === "node_modules"
      ))
        return null;
      target = posix.join(directory, relativeTarget);
    } else {
      target = posix.normalize(posix.join(posix.dirname(from), specifier));
    }
    return readTarget(target, side);
  };
  const snapshotCache = /* @__PURE__ */ new Map();
  const snapshotPaths = (side) => {
    const cached = snapshotCache.get(side);
    if (cached) return cached;
    const paths = side === "head" && workingTree ? git(
      diff.root,
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      gitBudget
    ) : git(
      diff.root,
      ["ls-tree", "-r", "--name-only", "-z", side === "base" ? diff.base : diff.head],
      gitBudget
    );
    const result = new Set(paths.split("\0").filter(Boolean));
    snapshotCache.set(side, result);
    return result;
  };
  const configPathsCache = /* @__PURE__ */ new Map();
  const configPaths = (side) => {
    const cached = configPathsCache.get(side);
    if (cached) return cached;
    const result = new Set(
      [...snapshotPaths(side)].filter((path) => isProofConfig(posix.basename(path)))
    );
    configPathsCache.set(side, result);
    return result;
  };
  const metadataCache = /* @__PURE__ */ new Map();
  const metadata = (side) => {
    const cached = metadataCache.get(side);
    if (cached) return cached;
    const result = {
      manifests: [],
      aliases: [],
      uncertain: false,
      customResolver: false,
      relativeUncertain: false,
      paths: /* @__PURE__ */ new Set()
    };
    for (const path of snapshotPaths(side)) {
      if (/(?:^|\/)node_modules(?:\/|$)/.test(path)) {
        result.uncertain = true;
        continue;
      }
      const name = posix.basename(path);
      if (LOADER_CONFIG.test(name) || name === ".babelrc") {
        result.paths.add(path);
        result.uncertain = true;
        result.customResolver = true;
        continue;
      }
      const isPackage = name === "package.json";
      const isTsconfig = TS_CONFIG.test(name);
      if (!isPackage && !isTsconfig) continue;
      result.paths.add(path);
      const source = readSource(path, side);
      if (source === null) {
        result.uncertain = true;
        if (isTsconfig) result.relativeUncertain = true;
        continue;
      }
      let data;
      try {
        data = JSON.parse(source);
      } catch {
        result.uncertain = true;
        if (isTsconfig) result.relativeUncertain = true;
        continue;
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        result.uncertain = true;
        if (isTsconfig) result.relativeUncertain = true;
        continue;
      }
      const object = data;
      if (isPackage) {
        result.manifests.push({ directory: posix.dirname(path), data: object });
        if (["jest", "browser", "react-native", "alias", "_moduleAliases"].some(
          (key) => key in object
        ))
          result.customResolver = true;
        if (result.customResolver || "imports" in object && typeof object.imports !== "object")
          result.uncertain = true;
      } else {
        if ("extends" in object) {
          result.uncertain = true;
          result.relativeUncertain = true;
        }
        const compiler = object.compilerOptions;
        if (compiler && typeof compiler === "object" && !Array.isArray(compiler)) {
          const options = compiler;
          if ("baseUrl" in options) result.uncertain = true;
          if ("rootDirs" in options) result.relativeUncertain = true;
          if ("paths" in options) {
            if (!options.paths || typeof options.paths !== "object" || Array.isArray(options.paths))
              result.uncertain = true;
            else result.aliases.push(...Object.keys(options.paths));
          }
        } else if (compiler !== void 0) {
          result.uncertain = true;
          result.relativeUncertain = true;
        }
      }
    }
    metadataCache.set(side, result);
    return result;
  };
  const inertChanges = diff.changedPaths.every(
    (path) => MODULE_FILE.test(path) && !path.split("/").includes("__mocks__")
  );
  const configCache = /* @__PURE__ */ new Map();
  const readProofConfig = (path, side) => {
    if (!inertChanges) return null;
    const key = `${side}:${path}`;
    if (configCache.has(key)) return configCache.get(key) ?? null;
    const unverified = () => {
      configCache.set(key, null);
      return null;
    };
    try {
      const paths = configPaths(side);
      const otherPaths = configPaths(side === "base" ? "head" : "base");
      const records = [];
      let directory = posix.dirname(path);
      if (traversesSymlink(path, side)) return unverified();
      for (; ; ) {
        for (const name of readdirSync(join(physicalRoot, directory))) {
          if (!isProofConfig(name)) continue;
          const candidate = posix.join(directory, name);
          if (!paths.has(candidate) && (side === "head" && workingTree || !otherPaths.has(candidate)))
            return unverified();
        }
        for (const candidate of [...paths].filter((item) => posix.dirname(item) === directory).sort()) {
          const source = readSource(candidate, side);
          if (source === null) return unverified();
          const name = posix.basename(candidate);
          if (name === "package.json" || TS_CONFIG.test(name)) {
            const data = JSON.parse(source);
            if (!data || typeof data !== "object" || Array.isArray(data)) return unverified();
            const compiler = "compilerOptions" in data ? data.compilerOptions : void 0;
            if (name === "package.json" && "jest" in data || TS_CONFIG.test(name) && ("extends" in data || "references" in data || compiler !== void 0 && (compiler === null || typeof compiler !== "object" || Array.isArray(compiler)) || compiler !== null && typeof compiler === "object" && "plugins" in compiler))
              return unverified();
          } else {
            const parsed = parseProof(source, candidate);
            if ("error" in parsed || !staticLoaderConfig(parsed.program)) return unverified();
          }
          records.push([candidate, source]);
        }
        if (directory === ".") break;
        directory = posix.dirname(directory);
      }
      for (let directory2 = dirname(physicalRoot); ; directory2 = dirname(directory2)) {
        if (readdirSync(directory2).some(isProofConfig)) return unverified();
        if (directory2 === dirname(directory2)) break;
      }
      const context = JSON.stringify(records);
      configCache.set(key, context);
      return context;
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return unverified();
    }
  };
  const resolvedCache = /* @__PURE__ */ new Map();
  const readProofModule = (from, specifier, side, mode, loss) => {
    if (loss && specifier === "vitest" && runnerIdentity?.[side][from] !== true) return null;
    if (specifier.includes("\0") || isAbsolute(specifier)) return null;
    const { manifests, aliases, uncertain, customResolver, relativeUncertain, paths } = metadata(side);
    if (side === "head" && workingTree) {
      let directory = posix.dirname(from);
      for (; ; ) {
        let names;
        try {
          names = readdirSync(join(diff.root, directory));
        } catch {
          return null;
        }
        if (names.some((name) => isProofConfig(name) && !paths.has(posix.join(directory, name))))
          return null;
        if (directory === ".") break;
        directory = posix.dirname(directory);
      }
    }
    const matchesAlias = aliases.some((alias) => {
      const star = alias.indexOf("*");
      return star < 0 ? alias === specifier : star !== alias.lastIndexOf("*") || specifier.startsWith(alias.slice(0, star)) && specifier.endsWith(alias.slice(star + 1));
    });
    if (isLocalSpecifier(specifier)) {
      if (customResolver || (specifier.startsWith("#") ? uncertain || matchesAlias : relativeUncertain))
        return null;
      return readModule(from, specifier, side);
    }
    if (uncertain || matchesAlias) return null;
    if (isBuiltin(specifier)) return "external";
    const pieces = specifier.split("/");
    const packageName = specifier.startsWith("@") ? pieces.slice(0, 2).join("/") : pieces[0];
    if (!packageName) return null;
    const resolved = () => {
      const key = JSON.stringify([from, specifier, mode]);
      try {
        if (!resolvedCache.has(key)) {
          const path = join(physicalRoot, from);
          const args = [
            "--preserve-symlinks",
            "--experimental-import-meta-resolve",
            "--input-type=module",
            "--eval",
            mode === "require" ? "import {createRequire} from 'node:module';process.stdout.write(createRequire(process.argv[2]).resolve(process.argv[1]))" : "process.stdout.write(import.meta.resolve(process.argv[1],process.argv[2]))",
            "--",
            specifier,
            mode === "require" ? path : pathToFileURL(path).href
          ];
          let output;
          if (budget) {
            const resolverBudget = new RunBudget(5 / 60);
            const limit = resolverBudget.deadline < budget.deadline ? resolverBudget : budget;
            try {
              const run = spawnWithBudget(
                process.execPath,
                args,
                { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
                limit,
                supervisedGroup
              );
              if (run.error || run.status !== 0) throw run.error ?? new Error("Resolver failed");
              output = run.stdout;
            } catch (error) {
              if (error instanceof BudgetExceeded && limit !== budget && error.message === new BudgetExceeded().message) {
                budget.check();
                resolvedCache.set(key, null);
                return null;
              }
              throw error;
            }
          } else {
            output = execFileSync(process.execPath, args, {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "pipe"],
              timeout: 5e3
            });
          }
          resolvedCache.set(key, mode === "require" ? output : fileURLToPath(output));
        }
        const target = resolvedCache.get(key);
        if (!target || !isAbsolute(target)) return null;
        const within = relative(physicalRoot, target);
        if (within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within)) {
          if (traversesSymlink(within.split(sep).join("/"), side)) return null;
        } else {
          let current = parsePath(target).root;
          for (const part of target.slice(current.length).split(sep)) {
            current = join(current, part);
            const entry = lstatSync(current, { throwIfNoEntry: false });
            if (!entry || entry.isSymbolicLink()) return null;
          }
        }
        for (let directory = dirname(target); ; directory = dirname(directory)) {
          const manifest = join(directory, "package.json");
          const path = relative(physicalRoot, manifest);
          if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)) {
            if (traversesSymlink(path.split(sep).join("/"), side)) return null;
          } else if (lstatSync(manifest, { throwIfNoEntry: false })?.isSymbolicLink()) {
            return null;
          }
          if (directory === dirname(directory)) break;
        }
        return realpathSync(target);
      } catch (error) {
        if (error instanceof BudgetExceeded || supervisedGroup && error instanceof Error && "code" in error && error.code === "ESUPERVISOR")
          throw error;
        resolvedCache.set(key, null);
        return null;
      }
    };
    const local = manifests.filter(({ data }) => data.name === packageName);
    if (local.length > 1) return null;
    if (local.length === 1) {
      const manifest = local[0];
      if (!manifest) return null;
      const subpath = specifier.slice(packageName.length);
      const exports = manifest.data.exports;
      const mapping = typeof exports === "string" && subpath === "" ? exports : exports && typeof exports === "object" && !Array.isArray(exports) ? exports[subpath ? `.${subpath}` : "."] : void 0;
      if (typeof mapping !== "string" || !mapping.startsWith("./")) return null;
      const target = mapping.slice(2);
      if (target.includes("%") || target.includes("\\") || target.includes("?") || target.includes("#") || target.split("/").some(
        (segment) => !segment || segment === "." || segment === ".." || segment === "node_modules"
      ))
        return null;
      const module = readTarget(posix.join(manifest.directory, target), side);
      if (!module) return null;
      const directory = posix.dirname(from);
      const scope = manifests.filter(
        (item) => item.directory === "." || directory === item.directory || directory.startsWith(`${item.directory}/`)
      ).sort((a, b) => b.directory.length - a.directory.length)[0];
      if (scope === manifest) return module;
      const actual2 = resolved();
      if (!actual2) return null;
      const within = relative(physicalRoot, actual2);
      return within.split(sep).join("/") === module.path ? module : null;
    }
    const actual = resolved();
    if (actual) {
      const relativePath = relative(physicalRoot, actual);
      if (relativePath !== ".." && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath) && !relativePath.split(sep).includes("node_modules")) {
        const path = relativePath.split(sep).join("/");
        const source = readSource(path, side);
        return source === null ? null : { path, source };
      }
      return "external";
    }
    return null;
  };
  const provenLosses = losses ? [] : void 0;
  const findings = [
    ...unreadable,
    ...analyzeJsTests(files, readModule, readProofModule, readProofConfig, provenLosses),
    ...configFindings(diff.files)
  ].sort(
    (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
  );
  budget?.check();
  if (losses && provenLosses) losses.push(...provenLosses);
  return findings;
}
function isLocalSpecifier(specifier) {
  return specifier.startsWith(".") || specifier.startsWith("#");
}
function analyzeJsTests(files, readModule, readProofModule, readProofConfig, losses) {
  const findings = [];
  const report = (file, rule, severity, line, test, detail) => findings.push({
    rule,
    severity,
    file,
    line,
    test: test === null ? null : `${file} \u203A ${test}`,
    detail
  });
  const unverified = /* @__PURE__ */ new Map();
  const warn = (file, line, test, part) => {
    const key = JSON.stringify([file, test]);
    const entry = unverified.get(key) ?? { file, line, test, parts: /* @__PURE__ */ new Set() };
    entry.parts.add(part);
    unverified.set(key, entry);
  };
  const pairs = [];
  for (const file of files) {
    const basePath = file.basePath ?? file.path;
    const base = file.base === null ? null : scan(
      file.base,
      basePath,
      (specifier) => readModule?.(basePath, specifier, "base") ?? null,
      (specifier, mode, loss) => readProofModule ? readProofModule(basePath, specifier, "base", mode, loss) : isLocalSpecifier(specifier) ? readModule?.(basePath, specifier, "base") ?? null : null,
      (path) => readProofConfig ? readProofConfig(path, "base") : "",
      Boolean(losses)
    );
    const head = file.head === null ? null : scan(
      file.head,
      file.path,
      (specifier) => readModule?.(file.path, specifier, "head") ?? null,
      (specifier, mode, loss) => readProofModule ? readProofModule(file.path, specifier, "head", mode, loss) : isLocalSpecifier(specifier) ? readModule?.(file.path, specifier, "head") ?? null : null,
      (path) => readProofConfig ? readProofConfig(path, "head") : "",
      Boolean(losses)
    );
    if (head === null && (base === null || "error" in base || base.suite.tests.length === 0 && !base.suite.unknownRegistrations && base.suite.generatedLine === null)) {
      const why = base !== null && "error" in base ? "could not be parsed" : "has no recognizable tests";
      report(
        file.path,
        "test_file_deleted",
        "error",
        1,
        null,
        `test file deleted; its base version ${why}`
      );
      continue;
    }
    const failed = [
      base !== null && "error" in base ? `base: ${base.error}` : null,
      head !== null && "error" in head ? `head: ${head.error}` : null
    ].filter((reason) => reason !== null);
    if (failed.length > 0) {
      const tests = base !== null && "suite" in base ? base.suite.tests.length : null;
      report(
        file.path,
        "test_parse_failed",
        "warning",
        1,
        null,
        `could not parse ${failed.join("; ")}; ${tests === null ? "its tests" : plural(tests, "base test")} could not be verified`
      );
      continue;
    }
    const baseSuite = base === null ? null : base.suite;
    const headSuite = head === null ? null : head.suite;
    preserveParameterizedTemplates(baseSuite, headSuite);
    preserveParameterizedTemplates(headSuite, baseSuite);
    pairs.push({
      path: file.path,
      basePath,
      base: baseSuite,
      head: headSuite,
      blocks: pairBlocks(baseSuite, headSuite),
      changed: file.base !== file.head
    });
  }
  const uncertainTest = (test, suite, knownRowCount = false) => test.conditional === true || test.counts?.indirect === true || test.chain.some(
    (block) => block.indirect || block.callbackUnknown || block.pairingUnknown || block.rowIdentityUnknown || block.skipMayRun || block.suite && suite?.blocks.some((other) => other !== block && other.suite && other.id === block.id) || Boolean(
      block.unverified?.some(
        (part) => part !== "parameterized table" || !knownRowCount || !test.parameterized || !block.rowTitleUnknown
      )
    )
  ) || Boolean(
    suite?.tests.some(
      (other) => other !== test && (other.id === test.id || test.parameterized && other.parameterized?.template === test.parameterized.template && other.parameterized.group !== test.parameterized.group)
    )
  );
  const provenLosses = /* @__PURE__ */ new Map();
  const identity = (test) => {
    const titles = test.chain.map((block) => block.proofTitle);
    return titles.some((title) => title === null) ? null : JSON.stringify(titles);
  };
  const uniqueRegistration = (suite, target) => {
    if (!target.registration || !target.registrationKey) return false;
    const registrations = /* @__PURE__ */ new Map();
    for (const test of suite.tests) {
      const block = test.chain.at(-1);
      if (!block?.registration || !block.registrationKey) return false;
      registrations.set(block.registrationKey, block.registration);
    }
    return [...registrations].every(
      ([key, range]) => key === target.registrationKey || range.endLine < (target.registration?.startLine ?? 0) || range.startLine > (target.registration?.endLine ?? 0)
    );
  };
  const before = /* @__PURE__ */ new Map();
  const uncertainBefore = /* @__PURE__ */ new Set();
  const uncertainTables = /* @__PURE__ */ new Set();
  const lost = /* @__PURE__ */ new Map();
  const movedRows = /* @__PURE__ */ new Set();
  const pool = /* @__PURE__ */ new Map();
  const addedTests = [];
  const generatedCandidates = [];
  for (const { path, base, head, blocks, changed } of pairs) {
    const wrapperLine = head?.wrapperLine ?? base?.wrapperLine;
    if (wrapperLine !== null && wrapperLine !== void 0) {
      warn(path, wrapperLine, null, "test registration wrapper");
    }
    const generatedLine = head?.generatedLine ?? base?.generatedLine;
    if (generatedLine !== null && generatedLine !== void 0) {
      warn(path, generatedLine, null, "generated test registrations");
    }
    const conditionalLine = head?.conditionalLine ?? base?.conditionalLine;
    if (conditionalLine !== null && conditionalLine !== void 0) {
      warn(path, conditionalLine, null, "conditional test registration");
    }
    const unresolvedRunnerLine = head?.unresolvedRunnerLine ?? base?.unresolvedRunnerLine;
    if (unresolvedRunnerLine !== null && unresolvedRunnerLine !== void 0) {
      warn(path, unresolvedRunnerLine, null, "local test runner binding");
    }
    if (changed) {
      for (const [suite, tests] of [
        [base, base?.tests ?? []],
        [head, head?.tests ?? []]
      ]) {
        for (const test of tests) {
          const identity2 = test.virtual ? test.parameterized?.template ?? null : test.id;
          if (uncertainTest(test, suite))
            warn(path, test.line, identity2, "test identity or execution");
          if (test.counts?.indirect)
            warn(path, test.line, identity2, "assertion helper or control flow");
        }
      }
    }
    const oldGenerated = [...base?.generated ?? []];
    const changedGenerated = [];
    for (const next of head?.generated ?? []) {
      const index = oldGenerated.findIndex(
        (old) => old.signature === next.signature && JSON.stringify(old.rows) === JSON.stringify(next.rows) && old.scope === next.scope && old.skip === next.skip && old.skipMayRun === next.skipMayRun
      );
      if (index < 0) changedGenerated.push(next);
      else oldGenerated.splice(index, 1);
    }
    const oldTitles = oldGenerated.flatMap(
      (item) => item.skip && !item.skipMayRun ? [] : item.rows?.map((row) => row.title) ?? []
    );
    for (const next of changedGenerated) {
      if (next.skip && !next.skipMayRun) continue;
      if (next.rows === null) {
        generatedCandidates.push({ path, title: next.title, uncertain: true });
        continue;
      }
      for (const { title } of next.rows) {
        const index = oldTitles.indexOf(title);
        if (index >= 0) oldTitles.splice(index, 1);
        else generatedCandidates.push({ path, title, uncertain: false });
      }
    }
    const baseTests = new Map(base?.tests.map((test) => [test.chain.at(-1), test]));
    const headByBase = new Map([...blocks].map(([next, old]) => [old, next]));
    for (const test of head?.tests ?? []) {
      const block = test.chain.at(-1);
      const match = block ? baseTests.get(blocks.get(block)) : void 0;
      if (match) {
        before.set(test, match);
        if (match.virtual !== test.virtual || match.virtual && test.virtual && match.chain.at(-1)?.rowKind !== test.chain.at(-1)?.rowKind) {
          movedRows.add(path);
          warn(path, test.line, null, "test replacement identity");
        }
      }
      const unknownSuite = test.chain.find((ancestor) => blocks.get(ancestor)?.callbackUnknown);
      if (unknownSuite) {
        uncertainBefore.add(test);
        warn(path, unknownSuite.line, unknownSuite.id, "suite callback");
      }
    }
    const removed = (base?.tests ?? []).filter((test) => {
      if ([...before.values()].includes(test)) return false;
      if (test.virtual && isDefinitelySkipped(test)) return false;
      if (test.conditional) return false;
      if (head?.unknownRegistrations) return false;
      const unknownSuite = test.chain.map((block) => headByBase.get(block)).find((block) => block?.callbackUnknown);
      if (unknownSuite) {
        warn(path, unknownSuite.line, unknownSuite.id, "suite callback");
        return false;
      }
      if (head !== null) {
        const unknownTable = test.chain.find((block) => block.each?.rows === null);
        if (unknownTable) warn(path, test.line, test.id, "parameterized table");
        if (test.counts === null) warn(path, test.line, test.id, "test callback");
        if (unknownTable || test.counts === null) return false;
      }
      return true;
    });
    const added = (head?.tests ?? []).filter((test) => !before.has(test));
    for (const [old, renamed] of matchRewrites(removed, added)) {
      before.set(renamed, old);
      if (old.virtual !== renamed.virtual || old.virtual && renamed.virtual && old.chain.at(-1)?.rowKind !== renamed.chain.at(-1)?.rowKind) {
        movedRows.add(path);
        warn(path, renamed.line, null, "test replacement identity");
      }
    }
    lost.set(
      path,
      removed.filter((test) => ![...before.values()].includes(test))
    );
    for (const test of added) {
      if (!before.has(test) && !isDefinitelySkipped(test)) addedTests.push({ path, test });
      if (before.has(test) || test.body === null) continue;
      if (isDefinitelySkipped(test)) continue;
      pool.set(test.body, [...pool.get(test.body) ?? [], test]);
    }
  }
  for (const { path, head } of pairs) {
    for (const test of head?.tests ?? []) {
      const previous = before.get(test);
      if (!previous || !isDefinitelySkipped(test) || isDefinitelySkipped(previous)) continue;
      const replacement = addedTests.find(
        (entry) => entry.path !== path && !before.has(entry.test) && (previous.virtual || entry.test.virtual) && (!previous.chain.at(-1)?.rowTitleUnknown && !entry.test.chain.at(-1)?.rowTitleUnknown && entry.test.title === previous.title || sameRowCallback(previous, entry.test))
      );
      if (!replacement) continue;
      before.delete(test);
      before.set(replacement.test, previous);
      movedRows.add(path);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const candidates = test.body === null ? void 0 : pool.get(test.body);
      let moved = candidates?.shift();
      while (moved && before.has(moved)) moved = candidates?.shift();
      if (!moved) continue;
      before.set(moved, test);
      tests.splice(tests.indexOf(test), 1);
      if (test.virtual || moved.virtual) {
        movedRows.add(path);
        warn(path, 1, null, "test replacement identity");
      }
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const match = addedTests.find(
        (entry) => entry.path !== path && !before.has(entry.test) && sameRowCallback(test, entry.test)
      );
      if (!match) continue;
      before.set(match.test, test);
      tests.splice(tests.indexOf(test), 1);
      movedRows.add(path);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const match = addedTests.find(
        (entry) => entry.path !== path && !before.has(entry.test) && (test.virtual || entry.test.virtual) && !test.chain.at(-1)?.rowTitleUnknown && !entry.test.chain.at(-1)?.rowTitleUnknown && entry.test.title === test.title
      );
      if (!match) continue;
      before.set(match.test, test);
      tests.splice(tests.indexOf(test), 1);
      movedRows.add(path);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [path, tests] of lost) {
    for (const test of [...tests]) {
      const index = generatedCandidates.findIndex(
        (candidate2) => candidate2.title === test.title || candidate2.title === null && candidate2.path === path
      );
      if (index < 0) continue;
      const candidate = generatedCandidates[index];
      if (!candidate?.uncertain) generatedCandidates.splice(index, 1);
      tests.splice(tests.indexOf(test), 1);
      warn(path, 1, null, "test replacement identity");
    }
  }
  for (const [test, previous] of before) {
    if (test.conditional || previous.conditional) uncertainBefore.add(test);
    if ([...test.chain, ...previous.chain].some(
      (block) => block.each?.rows === null || block.rowIdentityUnknown
    )) {
      uncertainBefore.add(test);
      uncertainTables.add(test);
    }
  }
  for (const { path, basePath, base, head, blocks } of pairs) {
    const gone = lost.get(path) ?? [];
    const matched = new Set(before.values());
    const guaranteed = head?.unknownRegistrations ? 0 : (base?.conditionalGroups ?? []).reduce(
      (total, group) => total + Math.min(
        ...group.branches.map((branch) => branch.filter((test) => !matched.has(test)).length)
      ),
      0
    );
    const otherAdditions = addedTests.filter(
      (entry) => entry.path !== path && !before.has(entry.test)
    );
    const unknownReplacement = addedTests.some(
      (entry) => !before.has(entry.test) && entry.test.chain.some((block) => block.each?.rows === null)
    ) || generatedCandidates.some((candidate) => candidate.uncertain);
    for (const test of gone) {
      if (test.counts === null) warn(path, test.line, test.id, "test callback");
      for (const part of test.counts?.unverified ?? []) {
        if (part !== "imported assertion helper" && part !== "imported value helper") {
          warn(path, test.line, test.id, part);
        }
      }
      if (test.chain.some(
        (block) => block.each && (block.each.rows === null || block.each.signature === null)
      ))
        warn(path, test.line, test.id, "parameterized table");
      if (test.chain.some((block) => block.skipMayRun))
        warn(path, test.line, test.id, "conditional skip");
    }
    if (head === null) {
      const conditionalLost2 = unknownReplacement ? 0 : Math.max(0, guaranteed - otherAdditions.length);
      if (gone.length > 0 || conditionalLost2 > 0 || base && base.tests.length === 0 && otherAdditions.length === 0 && !unknownReplacement) {
        report(
          path,
          "test_file_deleted",
          otherAdditions.length > 0 || unknownReplacement || movedRows.has(path) ? "warning" : "error",
          1,
          null,
          gone.length + conditionalLost2 > 0 ? `test file deleted with ${plural(gone.length + conditionalLost2, "test")} not found in another changed test file` : "test file deleted; its tests could not be identified statically"
        );
      }
      continue;
    }
    const unmatched = head.tests.filter(
      (test) => !before.has(test) && !test.chain.some((block) => block.skip && !block.skipMayRun || block.each?.rows === 0)
    ).length;
    const unknownTableAddition = head.tests.some(
      (test) => !before.has(test) && !isDefinitelySkipped(test) && test.chain.some((block) => block.each?.rows === null)
    );
    const lostCount = unknownTableAddition ? 0 : gone.length - unmatched;
    const conditionalLost = unknownReplacement ? 0 : Math.max(0, guaranteed - Math.max(0, unmatched + otherAdditions.length - gone.length));
    if ((unmatched > 0 || unknownTableAddition) && gone.length > 0) {
      warn(path, 1, null, "test replacement identity");
    }
    const reportedDeletedGroups = /* @__PURE__ */ new Set();
    gone.forEach((test, index) => {
      if (index >= lostCount) return;
      const group = test.parameterized?.group;
      if (group !== void 0 && reportedDeletedGroups.has(group)) return;
      if (group !== void 0) reportedDeletedGroups.add(group);
      const certain = !uncertainTest(test, base, true) && unmatched === 0 && !movedRows.has(path) && otherAdditions.length === 0 && !unknownReplacement;
      report(
        path,
        "test_deleted",
        certain ? "error" : "warning",
        unmatched > 0 ? 1 : test.line,
        unmatched > 0 ? null : test.id,
        unmatched > 0 ? `${gone.length} tests removed and only ${unmatched} added in this file, so at least ${lostCount} were lost` : "test removed and not found renamed or moved in a changed test file"
      );
    });
    if (conditionalLost > 0) {
      report(
        path,
        "test_deleted",
        "warning",
        base?.conditionalGroups[0]?.line ?? 1,
        null,
        `at least ${plural(conditionalLost, "test")} removed across conditional alternatives`
      );
    }
    const reportedSkipGroups = /* @__PURE__ */ new Set();
    const reportedSkippedTests = /* @__PURE__ */ new Set();
    const reportedFocusGroups = /* @__PURE__ */ new Set();
    for (const block of head.blocks) {
      const old = blocks.get(block);
      const uncertainPairing = hasUncertainPairing(block) || block.conditional || old?.conditional;
      if (block.callbackUnknown || old?.callbackUnknown)
        warn(path, block.line, block.id, "suite callback");
      if (block.rowIdentityUnknown) warn(path, block.line, block.id, "parameterized row identity");
      const unverifiedParts = [...block.unverified ?? [], ...old?.unverified ?? []];
      const rowTest = block.rowTitleUnknown && unverifiedParts.length ? head.tests.find((test) => test.chain.at(-1) === block) : void 0;
      for (const part of unverifiedParts) {
        warn(
          path,
          block.line,
          block.rowTitleUnknown ? rowTest?.parameterized?.template ?? block.id : block.id,
          part
        );
      }
      const oldRows = old?.each ? old.each.rows : old ? 1 : null;
      const newRows = block.each ? block.each.rows : 1;
      if (block.groupLoss) {
        report(
          path,
          "test_deleted",
          "warning",
          block.line,
          block.id,
          `parameterized rows fell from ${block.groupLoss.before} to ${block.groupLoss.after} across repeated registrations`
        );
      }
      if (block.pairingUnknown) warn(path, block.line, block.id, "parameterized table pairing");
      if (!uncertainPairing && oldRows !== null && newRows !== null && newRows < oldRows) {
        const test = head.tests.find((item) => item.chain.at(-1) === block);
        const previous = test ? before.get(test) : void 0;
        const descendants = head.tests.filter((item) => item.chain.includes(block));
        const oldDescendants = old ? base?.tests.filter((item) => item.chain.includes(old)) ?? [] : [];
        const certainSuite = block.suite && old?.suite && block.each && old.each && descendants.length > 0 && oldDescendants.length > 0 && descendants.every((item) => !uncertainTest(item, head)) && oldDescendants.every((item) => !uncertainTest(item, base));
        report(
          path,
          "test_deleted",
          (certainSuite || test && previous && !uncertainTest(test, head) && !uncertainTest(previous, base)) && unmatched === 0 && !movedRows.has(path) && otherAdditions.length === 0 && !unknownReplacement ? "error" : "warning",
          block.line,
          block.id,
          `${old?.each?.label ?? block.each?.label ?? "test"} rows fell from ${oldRows} to ${newRows}`
        );
      }
      if (old?.each && (old.each.rows === null || old.each.signature === null) || block.each && (block.each.rows === null || block.each.signature === null)) {
        warn(path, block.line, block.id, "parameterized table");
      }
      if (old?.skipMayRun || block.skipMayRun) {
        const test = head.tests.find((item) => item.chain.at(-1) === block);
        warn(
          path,
          block.line,
          test?.virtual ? test.parameterized?.template ?? null : block.id,
          "conditional skip"
        );
      }
      if (block.skip && !block.skipMayRun && uncertainPairing && !old?.skip)
        warn(path, block.line, block.id, "test skip identity or execution");
      if (block.skip && !block.skipMayRun && !uncertainPairing) {
        const stopped = head.tests.filter((test) => {
          const previous = before.get(test);
          return test.chain.includes(block) && previous !== void 0 && !uncertainBefore.has(test) && !previous.chain.some((old2) => old2.skip && (!old2.skipMayRun || block.skipMayRun));
        });
        const ordinary = stopped.filter((test) => !test.virtual).length;
        if (ordinary > 0) {
          const certain = stopped.filter((test) => !test.virtual).every((test) => {
            const previous = before.get(test);
            return previous && !uncertainTest(test, head) && !uncertainTest(previous, base);
          });
          report(
            path,
            "test_skipped",
            certain ? "error" : "warning",
            block.line,
            block.id,
            `${block.skip} added; ${plural(ordinary, "existing test")} no longer run`
          );
        }
        for (const test of stopped.filter((item) => item.virtual)) {
          if (reportedSkippedTests.has(test)) continue;
          reportedSkippedTests.add(test);
          const group = test.parameterized?.group;
          if (group !== void 0 && reportedSkipGroups.has(group)) continue;
          if (group !== void 0) reportedSkipGroups.add(group);
          const previous = before.get(test);
          report(
            path,
            "test_skipped",
            test.parameterized && previous?.parameterized && !uncertainTest(test, head, true) && !uncertainTest(previous, base, true) && !movedRows.has(path) ? "error" : "warning",
            block.line,
            test.id,
            `${block.skip} added; existing generated test no longer runs`
          );
        }
      }
      if (block.only && !old?.only) {
        const test = head.tests.find((item) => item.chain.at(-1) === block);
        const group = test?.parameterized?.group;
        if (group !== void 0 && reportedFocusGroups.has(group)) continue;
        if (group !== void 0) reportedFocusGroups.add(group);
        report(
          path,
          "test_focused",
          !uncertainPairing && !block.indirect && !head.blocks.some(
            (other) => other !== block && other.suite && block.suite && other.id === block.id
          ) && (!test || (!test.virtual || test.parameterized) && !uncertainTest(test, head, Boolean(test.parameterized))) ? "error" : "warning",
          block.line,
          block.id,
          `${block.only} added; the other tests in the file are silently skipped`
        );
      }
    }
    const reportedTestGroups = /* @__PURE__ */ new Set();
    for (const test of head.tests) {
      const previous = before.get(test);
      if (isDefinitelySkipped(test)) continue;
      if (test.conditional) continue;
      if (uncertainBefore.has(test) && !uncertainTables.has(test)) continue;
      if (test.chain.some((block) => block.pairingUnknown)) continue;
      if (test.counts?.unverified.has("generated callback control flow") || previous?.counts?.unverified.has("generated callback control flow")) {
        warn(
          path,
          test.line,
          test.parameterized?.template ?? null,
          "generated callback control flow"
        );
        continue;
      }
      if (test.counts === null || previous?.counts === null) {
        warn(path, test.line, test.id, "test callback");
      }
      const sameBody = test.body !== null && test.body === previous?.body;
      const oldImports = previous?.counts?.imports;
      const newImports = test.counts?.imports;
      const changedImports = oldImports && newImports && [.../* @__PURE__ */ new Set([...newImports.keys(), ...oldImports.keys()])].some(
        (name) => (sameBody || newImports.has(name) && oldImports.has(name)) && newImports.get(name) !== oldImports.get(name)
      );
      if (changedImports) warn(path, test.line, test.id, "imported assertion helper binding");
      for (const part of [
        ...test.counts?.unverified ?? [],
        ...previous?.counts?.unverified ?? []
      ]) {
        if ((part === "imported assertion helper" || part === "imported value helper") && sameBody && !changedImports)
          continue;
        if (part === "imported value helper" && !changedImports) {
          const now2 = test.counts;
          const before2 = previous?.counts;
          const removed = before2?.unverified.has(part) && !now2?.unverified.has(part);
          if (!removed && now2 && now2.assertions > 0 && (!before2 || now2.assertions >= before2.assertions)) {
            continue;
          }
        }
        warn(path, test.line, test.id, part);
      }
      if (test.counts === null || previous?.counts === null) continue;
      if (uncertainTables.has(test)) continue;
      const now = test.counts;
      const then = previous?.counts;
      if (losses && base && previous && then && base.tests.includes(previous) && !base.unknownRegistrations && !head.unknownRegistrations && !isDefinitelySkipped(previous) && !uncertainTest(previous, base) && !uncertainTest(test, head) && !uncertainBefore.has(test) && previous.chain.length === test.chain.length && test.chain.every((block, index) => blocks.get(block) === previous.chain[index]) && hasOwnMatcherLoss(then, now)) {
        const oldBlock = previous.chain.at(-1);
        const newBlock = test.chain.at(-1);
        const parameterized = Boolean(previous.parameterized || test.parameterized) || [...previous.chain, ...test.chain].some((block) => block.each !== null);
        const oldIdentity = identity(previous);
        const newIdentity = identity(test);
        if (oldBlock?.proofRegistration && oldBlock.proofRegistration === newBlock?.proofRegistration && (!previous.virtual || previous.parameterized) && (!test.virtual || test.parameterized) && (parameterized ? uniqueRegistration(base, oldBlock) && uniqueRegistration(head, newBlock) : oldIdentity !== null && oldIdentity === newIdentity && base.tests.filter((item) => identity(item) === oldIdentity).length === 1 && head.tests.filter((item) => identity(item) === newIdentity).length === 1)) {
          const proof = parameterized ? {
            baseFile: basePath,
            file: path,
            language: "js",
            identity: "",
            parameterized: true,
            baseRegistration: oldBlock.registration,
            registration: newBlock.registration
          } : { baseFile: basePath, file: path, language: "js", identity: oldIdentity };
          provenLosses.set(JSON.stringify(proof), proof);
        }
      }
      if (then && now.unverified.size === 0 && now.assertions < then.assertions) {
        const group = test.parameterized?.group;
        const key = `assertions_removed:${group}`;
        if (group === void 0 || !reportedTestGroups.has(key)) {
          if (group !== void 0) reportedTestGroups.add(key);
          report(
            path,
            "assertions_removed",
            "warning",
            test.line,
            test.id,
            `assertions fell from ${then.assertions} to ${now.assertions}`
          );
        }
      } else if (now.unverified.size === 0 && now.assertions === 0 && test.body !== null && test.body !== previous?.body) {
        const group = test.parameterized?.group;
        const key = `no_assertions:${group}`;
        if (group === void 0 || !reportedTestGroups.has(key)) {
          if (group !== void 0) reportedTestGroups.add(key);
          report(
            path,
            "no_assertions",
            "warning",
            test.line,
            test.id,
            `${previous ? "changed" : "added"} test has no assertions`
          );
        }
      }
      const verifiedMatchers = now.unverified.size === 0 && then?.unverified.size === 0;
      const loosening = then ? matcherLoosening(then, now, !test.virtual && !previous?.virtual) : null;
      const aggregateLoosening = then && now.strict < then.strict && now.loose > then.loose;
      if (loosening === "unverified" || loosening === "retained_unverified" || !verifiedMatchers && (loosening === "proven" || loosening === "possible")) {
        const generated = test.virtual && !test.parameterized && unverified.has(JSON.stringify([path, null]));
        warn(path, test.line, generated ? null : test.id, "changed assertion strength");
      }
      if (loosening === "changed_setup") {
        report(
          path,
          "weakening_unverified",
          "warning",
          test.line,
          test.id,
          "a retained strict matcher has changed test setup; its inputs could not be verified statically"
        );
      }
      if (then && verifiedMatchers && (loosening === "proven" || loosening === "possible" || aggregateLoosening && loosening !== "retained" && loosening !== "retained_unverified")) {
        const group = test.parameterized?.group;
        const key = `assertion_loosened:${group}`;
        if (group === void 0 || !reportedTestGroups.has(key)) {
          if (group !== void 0) reportedTestGroups.add(key);
          report(
            path,
            "assertion_loosened",
            !test.virtual && !previous?.virtual && previous?.id === test.id && !isDefinitelySkipped(previous) && !uncertainTest(test, head) && !uncertainTest(previous, base) && !then.indirect && !now.indirect && loosening === "proven" ? "error" : "warning",
            test.line,
            test.id,
            aggregateLoosening ? `strict matchers fell from ${then.strict} to ${now.strict} while loose ones rose from ${then.loose} to ${now.loose}` : loosening === "proven" ? "a strict matcher changed to a looser matcher on the same subject" : "a strict matcher may have changed to a looser matcher on the same subject"
          );
        }
      }
    }
  }
  for (const entry of unverified.values()) {
    report(
      entry.file,
      "weakening_unverified",
      "warning",
      entry.line,
      entry.test,
      `could not verify ${[...entry.parts].join(", ")} statically`
    );
  }
  if (losses) {
    const existing = new Set(losses.map((proof) => JSON.stringify(proof)));
    for (const [key, proof] of provenLosses) if (!existing.has(key)) losses.push(proof);
  }
  return findings;
}
function preserveParameterizedTemplates(suite, other) {
  if (!suite || !other) return;
  const groups = /* @__PURE__ */ new Map();
  for (const test of suite.tests) {
    if (test.parameterized) groups.set(test.parameterized.group, test);
  }
  const peers = /* @__PURE__ */ new Map();
  for (const test of other.tests) {
    if (test.parameterized) peers.set(test.parameterized.group, test);
  }
  const reserved = /* @__PURE__ */ new Set();
  const used = /* @__PURE__ */ new Set();
  const sameTemplate = (a, b) => a.parameterized?.template === b.parameterized?.template && a.parameterized?.block.each?.signature === b.parameterized?.block.each?.signature && a.parameterized?.block.each?.label === b.parameterized?.block.each?.label && isDefinitelySkipped(a) === isDefinitelySkipped(b);
  for (const [group, example] of groups) {
    const peer = [...peers].find(
      ([id, test]) => !used.has(id) && sameTemplate(example, test) && example.parameterized?.body === test.parameterized?.body
    );
    if (!peer) continue;
    reserved.add(group);
    used.add(peer[0]);
  }
  for (const [group, example] of groups) {
    if (reserved.has(group)) continue;
    const candidates = [...peers].filter(
      ([id, test]) => !used.has(id) && sameTemplate(example, test)
    );
    const similar = [...groups].filter(
      ([id, test]) => !reserved.has(id) && sameTemplate(example, test)
    );
    if (candidates.length !== 1 || similar.length !== 1) continue;
    reserved.add(group);
    used.add(candidates[0][0]);
  }
  for (const [group, example] of groups) {
    const template = example.parameterized;
    if (!template || reserved.has(group)) continue;
    const legacy = other.tests.filter((test) => {
      const block = test.chain.at(-1);
      return block?.each && block.parent?.id === template.block.parent?.id && block.each.label === template.block.each?.label;
    });
    const exact = legacy.some((test) => test.id === template.template);
    const signature = template.block.each?.signature;
    const matchingRows = legacy.filter(
      (test) => signature && test.chain.at(-1)?.each?.signature === signature
    );
    const similarGroups = [...groups.values()].filter(
      (test) => !reserved.has(test.parameterized?.group ?? -1) && test.parameterized?.block.parent?.id === template.block.parent?.id && test.parameterized?.block.each?.label === template.block.each?.label
    );
    const similarRows = similarGroups.filter(
      (test) => signature && test.parameterized?.block.each?.signature === signature
    );
    if (!exact && !(matchingRows.length === 1 && similarRows.length === 1) && !(legacy.length === 1 && similarGroups.length === 1))
      continue;
    const groupTests = suite.tests.filter((test) => test.parameterized?.group === group);
    const groupBlocks = new Set(groupTests.map((test) => test.chain.at(-1)));
    const testIndex = suite.tests.indexOf(groupTests[0]);
    const blockIndex = suite.blocks.findIndex((block) => groupBlocks.has(block));
    suite.tests = suite.tests.filter((test) => test.parameterized?.group !== group);
    suite.blocks = suite.blocks.filter((block) => !groupBlocks.has(block));
    suite.blocks.splice(blockIndex, 0, template.block);
    suite.tests.splice(testIndex, 0, {
      id: template.template,
      title: template.title,
      line: example.line,
      callback: example.callback,
      body: template.body,
      counts: example.counts,
      chain: [...example.chain.slice(0, -1), template.block],
      conditional: example.conditional
    });
  }
}
function sameRowCallback(old, next) {
  return Boolean(old.virtual) !== Boolean(next.virtual) && (old.virtual === true && !next.chain.some((block) => block.each) && old.parameterized?.body != null && old.parameterized.body === next.body || next.virtual === true && !old.chain.some((block) => block.each) && next.parameterized?.body != null && next.parameterized.body === old.body);
}
function matchRewrites(removed, added) {
  const pairs = [];
  const used = /* @__PURE__ */ new Set();
  for (const same of [
    (old, renamed) => old.body !== null && old.body === renamed.body,
    sameRowCallback,
    (old, renamed) => !old.chain.at(-1)?.rowTitleUnknown && !renamed.chain.at(-1)?.rowTitleUnknown && old.title === renamed.title
  ]) {
    for (const old of removed) {
      const renamed = added.find(
        (test) => !used.has(test) && !used.has(old) && (isDefinitelySkipped(old) || !isDefinitelySkipped(test)) && same(old, test)
      );
      if (!renamed) continue;
      used.add(old).add(renamed);
      pairs.push([old, renamed]);
    }
  }
  return pairs;
}
function sharesKnownTableRow(a, b) {
  if (!a?.signature || !b?.signature || a.rows === 0 || b.rows === 0) return false;
  if (a.signature === b.signature) return true;
  const rows = (signature) => {
    const value = JSON.parse(signature);
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : [];
  };
  const previous = rows(a.signature);
  return rows(b.signature).some((row) => previous.includes(row));
}
function pairBlocks(base, head) {
  const matches = /* @__PURE__ */ new Map();
  const pairChildren = (oldParent, newParent) => {
    const skipped = (block) => Number(Boolean(block.skip && !block.skipMayRun));
    const oldBlocks = (base?.blocks.filter((block) => block.parent === oldParent) ?? []).sort(
      (a, b) => skipped(a) - skipped(b)
    );
    const newBlocks = (head?.blocks.filter((block) => block.parent === newParent) ?? []).sort(
      (a, b) => skipped(a) - skipped(b)
    );
    const used = /* @__PURE__ */ new Set();
    const sameId = (a, b) => a.id === b.id && a.suite === b.suite && (!(a.rowTitleUnknown || b.rowTitleUnknown) || a.rowValue != null && a.rowValue === b.rowValue);
    for (const next of newBlocks) {
      if (!next.each?.signature) continue;
      const old = oldBlocks.find(
        (block) => !used.has(block) && sameId(block, next) && block.each?.signature === next.each?.signature
      );
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    const oldTests = new Map(base?.tests.map((test) => [test.chain.at(-1), test]));
    const newTests = new Map(head?.tests.map((test) => [test.chain.at(-1), test]));
    for (const next of newBlocks) {
      const body = newTests.get(next)?.body;
      if (matches.has(next) || next.suite || next.each || next.rowGroup !== void 0 || !body)
        continue;
      const candidates = oldBlocks.filter(
        (block) => !used.has(block) && !block.each && block.rowGroup === void 0 && sameId(block, next) && oldTests.get(block)?.body === body
      );
      const old = candidates.find((block) => skipped(block) === skipped(next)) ?? candidates[0];
      if (!old) continue;
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      if (matches.has(next) || !next.each || next.suite) continue;
      const exact = oldBlocks.filter((block) => !used.has(block) && sameId(block, next));
      const similar = newBlocks.filter((block) => !matches.has(block) && sameId(block, next));
      if (exact.length !== 1 || similar.length !== 1) continue;
      const old = exact[0];
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      if (matches.has(next) || !next.each?.signature || next.suite) continue;
      const signature = next.each.signature;
      const compatible = oldBlocks.filter(
        (block) => !used.has(block) && !block.suite && block.each?.label === next.each?.label && block.each?.signature === signature
      );
      const similar = newBlocks.filter(
        (block) => !matches.has(block) && !block.suite && block.each?.label === next.each?.label && block.each?.signature === signature
      );
      if (compatible.length !== 1 || similar.length !== 1) continue;
      const old = compatible[0];
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      const body = newTests.get(next)?.body;
      if (matches.has(next) || !next.each || next.suite || !body) continue;
      const compatible = oldBlocks.filter(
        (block) => !used.has(block) && !block.suite && block.each?.label === next.each?.label && oldTests.get(block)?.body === body
      );
      const similar = newBlocks.filter(
        (block) => !matches.has(block) && !block.suite && block.each?.label === next.each?.label && newTests.get(block)?.body === body
      );
      if (compatible.length !== 1 || similar.length !== 1) continue;
      const old = compatible[0];
      matches.set(next, old);
      used.add(old);
    }
    for (const next of newBlocks) {
      if (matches.has(next) || !next.each || next.suite) continue;
      const compatible = oldBlocks.filter(
        (block) => !used.has(block) && !block.suite && block.each?.label === next.each?.label
      );
      const similar = newBlocks.filter(
        (block) => !matches.has(block) && !block.suite && block.each?.label === next.each?.label
      );
      if (compatible.length !== 1 || similar.length !== 1) continue;
      const old = compatible[0];
      matches.set(next, old);
      used.add(old);
    }
    const groups = (blocks) => {
      const result = /* @__PURE__ */ new Map();
      for (const block of blocks) {
        if (block.rowGroup === void 0 || !block.rowKind) continue;
        result.set(block.rowGroup, [...result.get(block.rowGroup) ?? [], block]);
      }
      return [...result.values()];
    };
    const oldGroups = groups(oldBlocks);
    const newGroups = groups(newBlocks);
    for (const group of newGroups) {
      const kind = group[0]?.rowKind;
      const template = newTests.get(group[0])?.parameterized;
      const candidates = oldGroups.filter(
        (items) => items[0]?.rowKind === kind && items.some((block) => !used.has(block))
      );
      const sameTemplate = candidates.filter((items) => {
        const old = oldTests.get(items[0])?.parameterized;
        return template && old?.template === template.template && old.block.each?.signature === template.block.each?.signature;
      });
      const sameBody = sameTemplate.filter(
        (items) => oldTests.get(items[0])?.parameterized?.body === template?.body
      );
      const generated = template ? [] : candidates.filter(
        (items) => items[0] && group[0] && sameId(items[0], group[0]) && items[0].rowIndex === group[0].rowIndex && items[0].rowValue === group[0].rowValue
      );
      const sameGeneratedBody = generated.filter(
        (items) => oldTests.get(items[0])?.body === newTests.get(group[0])?.body
      );
      const candidate = sameBody[0] ?? sameGeneratedBody[0] ?? (sameTemplate.length === 1 ? sameTemplate[0] : void 0) ?? (generated.length === 1 ? generated[0] : void 0) ?? (candidates.length === 1 && newGroups.filter((items) => items[0]?.rowKind === kind).length === 1 ? candidates[0] : void 0);
      if (!candidate) continue;
      for (const next of group) {
        if (skipped(next) || next.rowValue == null) continue;
        const old = candidate.find(
          (block) => !used.has(block) && !skipped(block) && block.rowIndex === next.rowIndex && block.rowValue === next.rowValue
        );
        if (!old) continue;
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const next of newBlocks) {
      if (matches.has(next) || skipped(next) || next.suite) continue;
      const old = oldBlocks.find(
        (block) => !used.has(block) && !skipped(block) && sameId(block, next) && (block.rowGroup === void 0 || next.rowGroup === void 0)
      );
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const group of newGroups) {
      const kind = group[0]?.rowKind;
      const candidates = oldGroups.filter((items) => items[0]?.rowKind === kind);
      if (candidates.length !== 1 || newGroups.filter((items) => items[0]?.rowKind === kind).length !== 1)
        continue;
      for (const next of group) {
        if (matches.has(next) || next.rowValue == null) continue;
        const possible = candidates[0]?.filter(
          (block) => !used.has(block) && block.rowIndex === next.rowIndex && block.rowValue === next.rowValue
        );
        const old = possible?.find((block) => skipped(block) === skipped(next)) ?? possible?.[0];
        if (!old) continue;
        matches.set(next, old);
        used.add(old);
      }
      for (const next of group) {
        if (matches.has(next) || next.rowValue == null) continue;
        const remaining = candidates[0]?.filter(
          (block) => !used.has(block) && block.rowValue === next.rowValue
        );
        const similar = group.filter(
          (block) => !matches.has(block) && block.rowValue === next.rowValue
        );
        if (remaining?.length !== 1 || similar.length !== 1) continue;
        const old = remaining[0];
        matches.set(next, old);
        used.add(old);
      }
    }
    const grouped = /* @__PURE__ */ new Set();
    for (const next of newBlocks) {
      if (matches.has(next) || grouped.has(next)) continue;
      const remainingNew = newBlocks.filter((block) => !matches.has(block) && sameId(block, next));
      const remainingOld = oldBlocks.filter((block) => !used.has(block) && sameId(block, next));
      for (const block of remainingNew) grouped.add(block);
      if (remainingOld.length === 0 || remainingNew.length === 0 || remainingOld.length === 1 && remainingNew.length === 1 || ![...remainingOld, ...remainingNew].some((block) => block.each))
        continue;
      for (const block of remainingNew) block.pairingUnknown = true;
      const oldCounts = remainingOld.map((block) => block.each ? block.each.rows : 1);
      const newCounts = remainingNew.map((block) => block.each ? block.each.rows : 1);
      if (remainingOld.length === remainingNew.length && oldCounts.every((count) => count !== null) && newCounts.every((count) => count !== null)) {
        const before = oldCounts.reduce((sum, count) => sum + (count ?? 0), 0);
        const after = newCounts.reduce((sum, count) => sum + (count ?? 0), 0);
        if (before > after) next.groupLoss = { before, after };
      }
    }
    for (const next of newBlocks) {
      if (matches.has(next)) continue;
      const candidates = oldBlocks.filter((block) => !used.has(block) && sameId(block, next));
      const old = candidates.find(
        (block) => next.rowValue != null && block.rowValue === next.rowValue && skipped(block) === skipped(next)
      ) ?? candidates.find((block) => skipped(block) === skipped(next)) ?? candidates[0];
      if (old) {
        matches.set(next, old);
        used.add(old);
      }
    }
    for (const next of newBlocks) {
      const old = matches.get(next);
      if (old?.each && next.each && !old.suite && !next.suite && old.each.rows !== 0 && next.each.rows !== 0 && !sharesKnownTableRow(old.each, next.each)) {
        next.rowIdentityUnknown = true;
      }
      if (old) pairChildren(old, next);
    }
  };
  pairChildren(null, null);
  return matches;
}
function hasUncertainPairing(block) {
  let current = block;
  while (current) {
    if (current.pairingUnknown) return true;
    current = current.parent;
  }
  return false;
}
function configFindings(files) {
  return files.filter((file) => CONFIG_FILE.test(basename(file.path))).map((file) => ({
    rule: "test_config_changed",
    severity: "info",
    file: file.path,
    line: 1,
    test: null,
    detail: `test runner config ${CONFIG_VERBS[file.status]}`
  }));
}
function isDefinitelySkipped(test) {
  return test.chain.some((block) => block.skip !== null && !block.skipMayRun);
}
function matcherLoosening(before, after, warnUnmatched) {
  const remaining = [...after.matchers];
  const opaque = [...after.opaqueMatchers];
  const sameOtherBody = (old, next) => {
    if (before.proofBody === null || after.proofBody === null || old.node.start == null || old.node.end == null || next.node.start == null || next.node.end == null)
      return false;
    const outside = (tokens, start, end) => JSON.stringify(
      tokens.filter((token) => token.end <= start || token.start >= end).map((token) => token.text)
    );
    return outside(before.proofTokens, old.node.start, old.node.end) === outside(after.proofTokens, next.node.start, next.node.end) && proofShape(before.proofBody, /* @__PURE__ */ new Set([old.node])) === proofShape(after.proofBody, /* @__PURE__ */ new Set([next.node]));
  };
  const removed = before.matchers.flatMap((matcher, position) => {
    const index = remaining.findIndex((next) => next.signature === matcher.signature);
    if (index >= 0) {
      const equivalent2 = remaining[index];
      if (equivalent2 && proofShape(matcher.node, /* @__PURE__ */ new Set()) !== proofShape(equivalent2.node, /* @__PURE__ */ new Set()) && !sameOtherBody(matcher, equivalent2))
        return [{ matcher, position }];
      remaining.splice(index, 1);
      return [];
    }
    const opaqueIndex = opaque.findIndex((next) => next.signature === matcher.signature);
    if (opaqueIndex < 0) return [{ matcher, position }];
    const equivalent = opaque[opaqueIndex];
    if (!equivalent || !sameOtherBody(matcher, equivalent) || equivalent.chaiBoolean && (before.proofContext === null || before.proofContext !== after.proofContext))
      return [{ matcher, position }];
    opaque.splice(opaqueIndex, 1);
    return [];
  });
  const removedOpaque = before.opaqueMatchers.filter((previous) => {
    const index = opaque.findIndex((next) => next.signature === previous.signature);
    if (index >= 0) {
      const equivalent2 = opaque[index];
      if (equivalent2 && proofShape(previous.node, /* @__PURE__ */ new Set()) !== proofShape(equivalent2.node, /* @__PURE__ */ new Set()) && !sameOtherBody(previous, equivalent2))
        return true;
      opaque.splice(index, 1);
      return false;
    }
    const directIndex = remaining.findIndex((next) => next.signature === previous.signature);
    if (directIndex < 0) return true;
    const equivalent = remaining[directIndex];
    if (!equivalent || !sameOtherBody(previous, equivalent) || previous.chaiBoolean && (before.proofContext === null || before.proofContext !== after.proofContext))
      return true;
    remaining.splice(directIndex, 1);
    return false;
  });
  const weaker = (old, next) => {
    const sameExpected = old.arguments === 1 && next.arguments === 1 && old.expected !== null && old.expected === next.expected;
    const ladder = old.name === "toStrictEqual" && (next.name === "toEqual" || next.name === "toMatchObject") || old.name === "toEqual" && next.name === "toMatchObject" || old.name === "toBe" && (next.name === "toEqual" || next.name === "toStrictEqual");
    const countToPresence = old.name === "toHaveBeenCalledTimes" && next.name === "toHaveBeenCalled" || old.name === "toHaveReturnedTimes" && next.name === "toHaveReturned";
    return ladder && sameExpected && !old.primitive && !next.primitive && (next.name !== "toMatchObject" || old.objectExpected) || old.name === "toHaveBeenCalledWith" && next.name === "toHaveBeenCalled" && next.arguments === 0 || old.name === "toHaveReturnedWith" && old.arguments === 1 && next.name === "toHaveReturned" && next.arguments === 0 || countToPresence && old.positiveInteger && old.arguments === 1 && next.arguments === 0 || old.name === "toBeNull" && old.arguments === 0 && next.arguments === 0 && (next.name === "toBeDefined" || next.name === "toBeFalsy") || (old.name === "toBeUndefined" || old.name === "toBeNaN") && old.arguments === 0 && next.name === "toBeFalsy" && next.arguments === 0 || old.name === "toBeTruthy" && old.arguments === 0 && next.name === "toBeDefined" && next.arguments === 0 || THROW_MATCHERS.has(old.name) && old.throwExpectation === "specific" && THROW_MATCHERS.has(next.name) && next.throwExpectation === "any" || ["toBe", "toEqual", "toStrictEqual"].includes(old.name) && old.arguments === 1 && next.arguments === 0 && (next.name === "toBeDefined" && old.defined || next.name === "toBeTruthy" && old.truthy === true || next.name === "toBeFalsy" && old.truthy === false);
  };
  const retained = (old) => after.matchers.find(
    (next) => old.target === next.target && (old.signature === next.signature || before.proofContext !== null && before.proofContext === after.proofContext && old.context === next.context && (old.throwExpectation === "any" && next.throwExpectation === "any" || weaker(next, old) || old.arguments === 1 && next.arguments === 1 && old.expected !== null && old.expected === next.expected && ["toBe", "toEqual", "toStrictEqual"].includes(old.name) && ["toBe", "toEqual", "toStrictEqual"].includes(next.name) && old.primitive && next.primitive))
  );
  const sameContext = (old, next) => {
    if (before.assertions !== 1 || after.assertions !== 1 || before.proofContext === null || before.proofContext !== after.proofContext || old.subjectText === null || old.subjectText !== next.subjectText)
      return false;
    return sameOtherBody(old, next);
  };
  let possible = false;
  let retainedUnverified = false;
  for (const { matcher: old, position } of removed) {
    const sameConstraint = retained(old);
    if (sameConstraint) {
      if (!sameOtherBody(old, sameConstraint)) retainedUnverified = true;
      if ((before.proofWrites || after.proofWrites) && remaining.some(
        (next) => next.target === old.target && (LOOSE_MATCHERS.has(next.name) || THROW_MATCHERS.has(next.name) && next.arguments === 0)
      ))
        possible = true;
      continue;
    }
    for (const next of remaining) {
      if (old.target !== next.target) continue;
      const ladder = old.name === "toStrictEqual" && (next.name === "toEqual" || next.name === "toMatchObject") || old.name === "toEqual" && next.name === "toMatchObject" || old.name === "toBe" && (next.name === "toEqual" || next.name === "toStrictEqual");
      const sameExpected = old.arguments === 1 && next.arguments === 1 && old.expected !== null && old.expected === next.expected;
      const reverse = old.name === "toEqual" && next.name === "toStrictEqual" || old.name === "toMatchObject" && (next.name === "toEqual" || next.name === "toStrictEqual");
      if ((ladder || reverse) && !sameExpected) possible = true;
      if (ladder && sameExpected && !old.primitive && next.name === "toMatchObject" && !old.objectExpected)
        possible = true;
      const countToPresence = old.name === "toHaveBeenCalledTimes" && next.name === "toHaveBeenCalled" || old.name === "toHaveReturnedTimes" && next.name === "toHaveReturned";
      if (countToPresence && (!old.positiveInteger || old.arguments !== 1 || next.arguments !== 0))
        possible = true;
      if (!weaker(old, next)) continue;
      const ambiguous = removed.some(
        (other) => other.matcher !== old && other.matcher.target === old.target && (STRICT_MATCHERS.has(other.matcher.name) || THROW_MATCHERS.has(other.matcher.name) && other.matcher.arguments > 0)
      ) || opaque.some((other) => other.target === old.target) || remaining.some((other) => other !== next && other.target === old.target);
      if (!ambiguous && after.matchers[position] === next && sameContext(old, next))
        return "proven";
      possible = true;
    }
  }
  if (warnUnmatched && removed.some(
    ({ matcher }) => !retained(matcher) && (STRICT_MATCHERS.has(matcher.name) || THROW_MATCHERS.has(matcher.name) && matcher.arguments > 0) && (remaining.some(
      (next) => next.target !== matcher.target || LOOSE_MATCHERS.has(next.name) || THROW_MATCHERS.has(next.name) && next.arguments === 0
    ) || opaque.some((next) => next.target !== matcher.target))
  ))
    possible = true;
  if (possible) return "possible";
  if (retainedUnverified) return "retained_unverified";
  if ((remaining.length > 0 || opaque.length > 0) && (removed.some(({ matcher }) => !retained(matcher)) || removedOpaque.length > 0))
    return "unverified";
  const strict = before.matchers.filter(
    (matcher) => STRICT_MATCHERS.has(matcher.name) || THROW_MATCHERS.has(matcher.name) && matcher.arguments > 0
  );
  const setup = (counts) => {
    if (!counts.proofBody) return null;
    const statements = [];
    const visit = (node) => {
      if (counts.matchers.some((matcher) => matcher.node === node)) return;
      if (node.type === "VariableDeclaration" || node.type === "AssignmentExpression" || node.type === "UpdateExpression") {
        if (node.start == null || node.end == null) return;
        const start = node.start;
        const end = node.end;
        statements.push([
          proofShape(node, /* @__PURE__ */ new Set()),
          counts.proofTokens.filter((token) => token.start >= start && token.end <= end).map((token) => token.text)
        ]);
        return;
      }
      for (const child of children(node)) visit(child);
    };
    visit(counts.proofBody);
    return JSON.stringify(statements);
  };
  if (warnUnmatched && strict.some((old) => after.matchers.some((next) => next.signature === old.signature)) && setup(before) !== setup(after))
    return "changed_setup";
  return before.strict > 0 && strict.length === before.strict && strict.every((matcher) => {
    const next = retained(matcher);
    return Boolean(next);
  }) ? "retained" : null;
}
function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
function localModuleInfo(module) {
  const runners = /* @__PURE__ */ new Map();
  const nonAsserting = /* @__PURE__ */ new Set();
  const aliases = /* @__PURE__ */ new Map();
  const mutable = /* @__PURE__ */ new Set();
  let program;
  try {
    const plugins = /\.[cm]?tsx?$/.test(module.path) ? ["typescript"] : [];
    if (/\.(?:[cm]?jsx?|tsx)$/.test(module.path)) plugins.push("jsx");
    plugins.push("decorators");
    const parsed = parse(module.source, {
      sourceType: "unambiguous",
      errorRecovery: true,
      plugins
    });
    if (parsed.errors?.length) return { runners, nonAsserting };
    program = parsed.program;
  } catch {
    return { runners, nonAsserting };
  }
  const collectWrites = (node) => {
    if (node.type === "AssignmentExpression") {
      for (const name of parameterNames(node.left)) mutable.add(name);
    } else if (node.type === "UpdateExpression") {
      for (const name of parameterNames(node.argument)) mutable.add(name);
    } else if (node.type === "ForInStatement" || node.type === "ForOfStatement") {
      for (const name of parameterNames(node.left)) mutable.add(name);
    }
    for (const child of children(node)) collectWrites(child);
  };
  collectWrites(program);
  for (const statement of program.body) {
    if (statement.type !== "ImportDeclaration" || !RUNNERS.has(statement.source.value)) continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportSpecifier") {
        const name = specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value;
        if (isApiName(name)) aliases.set(specifier.local.name, name);
      } else if (specifier.type === "ImportDefaultSpecifier" && statement.source.value === "node:test") {
        aliases.set(specifier.local.name, "test");
      }
    }
  }
  const runnerValue = (node) => {
    if (node.type === "Identifier") return aliases.get(node.name);
    if (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression" || node.type === "ParenthesizedExpression") {
      return runnerValue(node.expression);
    }
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && node.callee.property.name === "extend") {
      return runnerValue(node.callee.object);
    }
    return void 0;
  };
  const pureFunctions = /* @__PURE__ */ new Set();
  const noAssertions = (node, parameters) => {
    if (node.type === "Identifier") return parameters.has(node.name);
    if (node.type !== "BlockStatement" && node.type !== "ReturnStatement" && node.type !== "IfStatement" && node.type !== "ExpressionStatement" && node.type !== "EmptyStatement" && node.type !== "BinaryExpression" && node.type !== "LogicalExpression" && node.type !== "ConditionalExpression" && node.type !== "UnaryExpression" && node.type !== "ParenthesizedExpression" && node.type !== "NumericLiteral" && node.type !== "StringLiteral" && node.type !== "BooleanLiteral" && node.type !== "BigIntLiteral" && node.type !== "NullLiteral")
      return false;
    if (node.type === "UnaryExpression" && node.operator === "delete") return false;
    return [...children(node)].every((child) => noAssertions(child, parameters));
  };
  const pureFunction = (fn) => fn.params.every((param) => param.type === "Identifier") && noAssertions(fn.body, new Set(fn.params.flatMap(parameterNames)));
  for (const statement of program.body) {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "FunctionDeclaration" && declaration.id && !mutable.has(declaration.id.name) && pureFunction(declaration)) {
      pureFunctions.add(declaration.id.name);
    }
    if (declaration?.type !== "VariableDeclaration" || declaration.kind === "var") continue;
    for (const binding of declaration.declarations) {
      if (binding.id.type !== "Identifier" || !binding.init || mutable.has(binding.id.name))
        continue;
      if ((binding.init.type === "ArrowFunctionExpression" || binding.init.type === "FunctionExpression") && pureFunction(binding.init)) {
        pureFunctions.add(binding.id.name);
      }
      const name = runnerValue(binding.init);
      if (name) aliases.set(binding.id.name, name);
    }
  }
  for (const statement of program.body) {
    if (statement.type === "ExportAllDeclaration" && RUNNERS.has(statement.source.value)) {
      for (const name of [...TEST_FUNCTIONS, ...SUITE_FUNCTIONS]) runners.set(name, name);
    } else if (statement.type === "ExportDefaultDeclaration") {
      const name = runnerValue(statement.declaration);
      if (name) runners.set("default", name);
    } else if (statement.type === "ExportNamedDeclaration") {
      if (statement.declaration?.type === "FunctionDeclaration" && statement.declaration.id && pureFunctions.has(statement.declaration.id.name)) {
        nonAsserting.add(statement.declaration.id.name);
      }
      if (statement.declaration?.type === "VariableDeclaration") {
        for (const binding of statement.declaration.declarations) {
          if (binding.id.type !== "Identifier") continue;
          const name = aliases.get(binding.id.name);
          if (name) runners.set(binding.id.name, name);
          if (pureFunctions.has(binding.id.name)) nonAsserting.add(binding.id.name);
        }
      }
      for (const specifier of statement.specifiers) {
        if (specifier.type !== "ExportSpecifier") continue;
        const local = specifier.local.type === "Identifier" ? specifier.local.name : specifier.local.value;
        const exported = specifier.exported.type === "Identifier" ? specifier.exported.name : specifier.exported.value;
        const name = statement.source ? RUNNERS.has(statement.source.value) && isApiName(local) ? local : void 0 : aliases.get(local);
        if (name) runners.set(exported, name);
        if (!statement.source && pureFunctions.has(local)) nonAsserting.add(exported);
      }
    }
  }
  return { runners, nonAsserting };
}
function proofShape(node, excluded) {
  return JSON.stringify(node, (key, value) => {
    if (value && typeof value === "object" && excluded.has(value)) return "<test-body>";
    if (typeof value === "bigint") return ["<bigint>", value.toString()];
    return key === "start" || key === "end" || SKIPPED_KEYS.has(key) ? void 0 : value;
  });
}
function hasOwnMatcherLoss(before, after) {
  if (before.proofBody === null || after.proofBody === null || before.lossContext === null || before.lossContext !== after.lossContext || !before.lossSafe || !after.lossSafe || before.indirect || after.indirect || before.proofWrites || after.proofWrites || before.unverified.size > 0 || after.unverified.size > 0 || before.lossMatchers.length <= after.lossMatchers.length)
    return false;
  const remaining = [...before.lossMatchers];
  for (const matcher of after.lossMatchers) {
    const shape = proofShape(matcher, /* @__PURE__ */ new Set());
    const index = remaining.findIndex((previous) => proofShape(previous, /* @__PURE__ */ new Set()) === shape);
    if (index < 0) return false;
    remaining.splice(index, 1);
  }
  const concise = /* @__PURE__ */ Symbol();
  const normalize = (value, excluded) => {
    if (typeof value === "bigint") return ["<bigint>", value.toString()];
    if (Array.isArray(value))
      return value.filter((item) => !excluded.has(item)).map((item) => normalize(item, excluded));
    if (!value || typeof value !== "object") return value;
    if (excluded.has(value)) return concise;
    return Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== "start" && key !== "end" && !SKIPPED_KEYS.has(key)).map(([key, item]) => [key, normalize(item, excluded)])
    );
  };
  const isNoop = (value) => {
    if (!value || typeof value !== "object") return false;
    const node = value;
    if (node.type === "BlockStatement") {
      return Array.isArray(node.directives) && node.directives.length === 0 && Array.isArray(node.body) && (node.body.length === 0 || node.body.length === 1 && isNoop(node.body[0]));
    }
    if (node.type === "ExpressionStatement") return isNoop(node.expression);
    const argument = node.argument;
    return node.type === "UnaryExpression" && node.operator === "void" && argument?.type === "NumericLiteral" && argument.value === 0;
  };
  const equal = (old, next) => {
    if (old === concise) return next === concise || isNoop(next);
    if (Array.isArray(old) || Array.isArray(next))
      return Array.isArray(old) && Array.isArray(next) && old.length === next.length && old.every((value, index) => equal(value, next[index]));
    if (old && next && typeof old === "object" && typeof next === "object") {
      const previous = old;
      const current = next;
      const keys = Object.keys(previous);
      return keys.length === Object.keys(current).length && keys.every((key) => Object.hasOwn(current, key) && equal(previous[key], current[key]));
    }
    return old === next;
  };
  const oldMatchers = new Set(before.lossMatchers);
  const newMatchers = new Set(after.lossMatchers);
  if (!equal(normalize(before.proofBody, oldMatchers), normalize(after.proofBody, newMatchers)))
    return false;
  if (remaining.some((matcher) => matcher.type === "CallExpression")) return true;
  const outside = (tokens, excluded) => {
    const ranges = [...excluded].map((node) => [node.start, node.end]);
    if (ranges.some(([start, end]) => start == null || end == null)) return null;
    return JSON.stringify(
      tokens.filter(
        (token) => ranges.every(
          ([start, end]) => token.end <= start || token.start >= end
        )
      ).map((token) => token.text)
    );
  };
  const oldTokens = outside(before.proofTokens, oldMatchers);
  return oldTokens !== null && oldTokens === outside(after.proofTokens, newMatchers);
}
function parseProof(source, path) {
  const plugins = /\.[cm]?tsx?$/.test(path) ? ["typescript"] : [];
  if (/\.(?:[cm]?jsx?|tsx)$/.test(path)) plugins.push("jsx");
  plugins.push("decorators");
  try {
    const file = parse(source, {
      sourceType: "unambiguous",
      errorRecovery: true,
      plugins,
      tokens: true
    });
    const [first] = file.errors ?? [];
    if (first) return { error: first.message };
    const tokens = (file.tokens ?? []).filter((token) => typeof token.type !== "string" && token.start < token.end).map((token) => ({
      start: token.start,
      end: token.end,
      text: source.slice(token.start, token.end)
    }));
    return { program: file.program, tokens };
  } catch (error) {
    return { error: error.message };
  }
}
function hasModuleDependency(node, staticImports = true, external, excluded) {
  if (excluded?.has(node)) return false;
  if (staticImports && (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration" && node.source !== null))
    return true;
  let source;
  let mode = "require";
  if (node.type === "ImportExpression") {
    source = node.source;
    mode = "import";
  } else if (node.type === "TSExternalModuleReference") source = node.expression;
  else if (node.type === "CallExpression" && (node.callee.type === "Identifier" && node.callee.name === "require" || node.callee.type === "Import" || node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier" && node.callee.object.name === "module" && (node.callee.property.type === "Identifier" && node.callee.property.name === "require" || node.callee.property.type === "StringLiteral" && node.callee.property.value === "require"))) {
    source = node.arguments[0];
    if (node.callee.type === "Import") mode = "import";
  }
  if (source && (staticImports || source.type !== "StringLiteral" || !external?.(source.value, mode)))
    return true;
  return [...children(node)].some(
    (child) => hasModuleDependency(child, staticImports, external, excluded)
  );
}
function inertAssertionModule(program) {
  if (program.type !== "Program") return false;
  const value = (node) => Boolean(
    node && (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || staticValue(node) !== null || node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments.length === 1 && node.arguments[0]?.type === "StringLiteral" && NODE_ASSERT.has(node.arguments[0].value))
  );
  const declaration = (node) => {
    if (node.type === "FunctionDeclaration")
      return Boolean(node.id && !["require", "exports", "module"].includes(node.id.name));
    return node.type === "VariableDeclaration" && node.kind === "const" && node.declarations.every(
      (item) => !parameterNames(item.id).some(
        (name) => ["require", "exports", "module"].includes(name)
      ) && value(item.init)
    );
  };
  return program.body.every((statement) => {
    if (statement.type === "ImportDeclaration") return NODE_ASSERT.has(statement.source.value);
    if (statement.type === "ExportAllDeclaration") return NODE_ASSERT.has(statement.source.value);
    if (statement.type === "ExportNamedDeclaration") {
      if (statement.source) return NODE_ASSERT.has(statement.source.value);
      return statement.declaration ? declaration(statement.declaration) : true;
    }
    if (statement.type === "ExportDefaultDeclaration") {
      return statement.declaration.type === "FunctionDeclaration" ? declaration(statement.declaration) : value(statement.declaration);
    }
    if (statement.type === "ExpressionStatement" && statement.expression.type === "AssignmentExpression" && statement.expression.operator === "=") {
      const path = memberPath(statement.expression.left);
      return Boolean(
        path && (path.length === 2 && path[0] === "exports" || path.length === 3 && path[0] === "module" && path[1] === "exports") && value(statement.expression.right)
      );
    }
    return declaration(statement);
  });
}
function hasCustomAssertions(node) {
  if (node.type === "CallExpression") {
    const path = memberPath(node.callee);
    if (path?.[0] === "expect" && path.length === 2 && (path[1] === "extend" || path[1] === "addEqualityTesters"))
      return true;
  }
  return [...children(node)].some(hasCustomAssertions);
}
function hasUnsafeRunnerMutation(node) {
  const namespaces = /* @__PURE__ */ new Set();
  if (node.type === "Program") {
    for (const statement of node.body) {
      if (statement.type !== "ImportDeclaration" || statement.source.value !== "vitest") continue;
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportNamespaceSpecifier") namespaces.add(specifier.local.name);
        if (specifier.type === "ImportSpecifier" && (specifier.imported.type === "Identifier" && specifier.imported.name === "vi" || specifier.imported.type === "StringLiteral" && specifier.imported.value === "vi"))
          return true;
      }
    }
  }
  const unsafe = (value, parent) => {
    if (value.type === "Identifier" && namespaces.has(value.name)) {
      const safeMember = parent?.type === "MemberExpression" && parent.object === value && !parent.computed && parent.property.type === "Identifier" && parent.property.name === "onTestFinished";
      if (parent?.type !== "ImportNamespaceSpecifier" && !safeMember) return true;
    }
    if (value.type === "CallExpression") {
      const path = memberPath(value.callee);
      if (path && (path[0] === "vi" || path[0] === "jest" || ["Object.assign", "Object.defineProperty", "Reflect.set"].includes(path.join("."))))
        return true;
    }
    if (value.type === "AssignmentExpression" || value.type === "UpdateExpression") {
      const target = value.type === "AssignmentExpression" ? value.left : value.argument;
      const path = memberPath(target);
      if (path && (path.includes("expect") || path.includes("onTestFinished"))) return true;
    }
    return [...children(value)].some((child) => unsafe(child, value));
  };
  return unsafe(node);
}
function staticLoaderConfig(program) {
  const value = (node) => {
    if (["BooleanLiteral", "NumericLiteral", "NullLiteral"].includes(node.type)) return true;
    if (node.type === "ArrayExpression")
      return node.elements.every(
        (element) => element !== null && element.type !== "SpreadElement" && value(element)
      );
    if (node.type === "ObjectExpression") {
      return node.properties.every(
        (property) => property.type === "ObjectProperty" && !property.computed && !property.shorthand && value(property.value)
      );
    }
    return false;
  };
  if (program.type !== "Program" || program.body.length !== 1) return false;
  const statement = program.body[0];
  if (statement?.type === "ExportDefaultDeclaration") return value(statement.declaration);
  if (statement?.type === "ExpressionStatement" && statement.expression.type === "AssignmentExpression" && statement.expression.operator === "=" && memberPath(statement.expression.left)?.join(".") === "module.exports")
    return value(statement.expression.right);
  return false;
}
function scan(source, path, readModule, readProofModule, readProofConfig, collectLosses = false) {
  const parsed = parseProof(source, path);
  if ("error" in parsed) return parsed;
  const { program, tokens } = parsed;
  const customAssertions = hasCustomAssertions(program);
  const aliases = /* @__PURE__ */ new Map();
  const namespaces = /* @__PURE__ */ new Set();
  const constants = /* @__PURE__ */ new Map();
  const mutations = /* @__PURE__ */ new Map();
  const optionEscapes = /* @__PURE__ */ new Set();
  const scopeAt = /* @__PURE__ */ new WeakMap();
  const valueScopes = /* @__PURE__ */ new WeakMap();
  const mutable = /* @__PURE__ */ new Set();
  const topLevel = new Set(
    program.type === "Program" ? program.body.flatMap((statement) => {
      if (statement.type === "ExpressionStatement") return [statement.expression];
      if (statement.type === "VariableDeclaration") {
        return statement.declarations.flatMap(
          (declaration) => declaration.init ? [declaration.init] : []
        );
      }
      return [];
    }) : []
  );
  const moduleBindings = /* @__PURE__ */ new Map();
  const importedHelpers = /* @__PURE__ */ new Map();
  const pureHelpers = /* @__PURE__ */ new Set();
  const localModuleCache = /* @__PURE__ */ new Map();
  const inspectLocal = (module) => {
    if (!localModuleCache.has(module.path))
      localModuleCache.set(module.path, localModuleInfo(module));
    return localModuleCache.get(module.path);
  };
  const localNamespaces = /* @__PURE__ */ new Map();
  const registrationNames = /* @__PURE__ */ new Set();
  const runnerUses = /* @__PURE__ */ new Set();
  const potentialAliases = /* @__PURE__ */ new Map();
  const potentialAliasLines = /* @__PURE__ */ new Map();
  const localBindings = /* @__PURE__ */ new Map();
  const declarations = /* @__PURE__ */ new Map();
  const errorClasses = /* @__PURE__ */ new Map();
  let localContextExpectParameters = 0;
  let dynamicScope = false;
  const declare = (name) => declarations.set(name, (declarations.get(name) ?? 0) + 1);
  const recordPotentialAlias = (name, initializer, line) => {
    const source2 = initializer && memberPath(initializer)?.[0];
    if (!source2) return;
    const sources = potentialAliases.get(name) ?? /* @__PURE__ */ new Set();
    sources.add(source2);
    potentialAliases.set(name, sources);
    potentialAliasLines.set(name, line);
  };
  const collectRegistrationNames = (node) => {
    if (node.type === "VariableDeclaration") {
      for (const declaration of node.declarations) {
        if (declaration.id.type !== "Identifier") continue;
        recordPotentialAlias(
          declaration.id.name,
          declaration.init,
          declaration.loc?.start.line ?? 1
        );
      }
    } else if (node.type === "AssignmentExpression" && node.operator === "=" && node.left.type === "Identifier") {
      recordPotentialAlias(node.left.name, node.right, node.loc?.start.line ?? 1);
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression" || node.type === "NewExpression") {
      const root = memberPath(node.callee)?.[0];
      if (root) runnerUses.add(root);
      for (const argument of node.arguments) {
        const name = memberPath(argument)?.[0];
        if (name) runnerUses.add(name);
        if (argument.type === "SpreadElement" && argument.argument.type === "ArrayExpression") {
          for (const element of argument.argument.elements) {
            const spread = element && memberPath(element)?.[0];
            if (spread) runnerUses.add(spread);
          }
        }
      }
    }
    if (node.type === "CallExpression" && (node.arguments[0]?.type === "StringLiteral" || node.arguments[0]?.type === "TemplateLiteral") && node.arguments.slice(1).some(
      (argument) => argument.type === "ArrowFunctionExpression" || argument.type === "FunctionExpression" || argument.type === "Identifier"
    )) {
      let callee = node.callee;
      while (callee.type === "CallExpression") callee = callee.callee;
      const root = memberPath(callee)?.[0];
      if (root) registrationNames.add(root);
    }
    for (const child of children(node)) collectRegistrationNames(child);
  };
  collectRegistrationNames(program);
  let previousUses;
  do {
    previousUses = runnerUses.size;
    for (const [name, sources] of potentialAliases) {
      if (runnerUses.has(name)) for (const source2 of sources) runnerUses.add(source2);
    }
  } while (runnerUses.size !== previousUses);
  let unresolvedRunnerLine = null;
  const unresolvedRunnerBindings = [];
  const markUnresolvedRunner = (node, name, owner) => {
    unresolvedRunnerLine ??= node.loc?.start.line ?? 1;
    unresolvedRunnerBindings.push({ name, owner });
  };
  for (const [name, sources] of potentialAliases) {
    if (runnerUses.has(name) && [...sources].some((source2) => isApiName(source2))) {
      unresolvedRunnerLine ??= potentialAliasLines.get(name) ?? 1;
      unresolvedRunnerBindings.push({ name, owner: null });
    }
  }
  const addModuleBinding = (name, scope, runner) => {
    moduleBindings.set(name, [...moduleBindings.get(name) ?? [], { scope, runner }]);
  };
  const collectModuleBindings = (node, scope = program, owner = null) => {
    const lexicalScope = node.type === "Program" || node.type === "BlockStatement" || node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "CatchClause" || node.type === "SwitchStatement" ? node : scope;
    const enclosing = node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression" ? node : owner;
    if (node.type === "ImportDeclaration") {
      const runnerLike = node.specifiers.some((specifier) => {
        if (specifier.type === "ImportNamespaceSpecifier") return true;
        if (isApiName(specifier.local.name) || registrationNames.has(specifier.local.name))
          return true;
        if (specifier.type !== "ImportSpecifier") return false;
        const name = specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value;
        return isApiName(name);
      });
      const helperLike = node.specifiers.some((specifier) => runnerUses.has(specifier.local.name));
      const local = isLocalSpecifier(node.source.value) && (runnerLike || helperLike) ? readModule(node.source.value) : null;
      const info = local ? inspectLocal(local) : void 0;
      const localExports = info?.runners ?? /* @__PURE__ */ new Map();
      for (const specifier of node.specifiers) {
        const imported = specifier.type === "ImportSpecifier" ? specifier.imported : null;
        const name = imported?.type === "Identifier" ? imported.name : imported?.value;
        const exported = specifier.type === "ImportDefaultSpecifier" ? "default" : name;
        if (!RUNNERS.has(node.source.value) && !NODE_ASSERT.has(node.source.value)) {
          importedHelpers.set(
            specifier.local.name,
            JSON.stringify([local?.path ?? node.source.value, exported ?? "*"])
          );
        }
        if (exported && info?.nonAsserting.has(exported)) pureHelpers.add(specifier.local.name);
        const localRunner = exported ? localExports.get(exported) : void 0;
        const localNamespace = isLocalSpecifier(node.source.value) && specifier.type === "ImportNamespaceSpecifier";
        if (localNamespace) {
          localNamespaces.set(specifier.local.name, localExports);
          if (localExports.size > 0) {
            namespaces.add(specifier.local.name);
            aliases.set(`${specifier.local.name}.*`, "local namespace");
            for (const [name2, runner2] of localExports) {
              aliases.set(`${specifier.local.name}.${name2}`, runner2);
            }
          }
        }
        const runner = Boolean(localRunner) || localNamespace && localExports.size > 0 || RUNNERS.has(node.source.value) && (specifier.type === "ImportNamespaceSpecifier" || specifier.type === "ImportDefaultSpecifier" && node.source.value === "node:test" || name !== void 0 && isApiName(name));
        addModuleBinding(specifier.local.name, program, runner);
        if (localRunner) aliases.set(specifier.local.name, localRunner);
        if (!runner && isLocalSpecifier(node.source.value) && (name !== void 0 && isApiName(name) || isApiName(specifier.local.name) || registrationNames.has(specifier.local.name))) {
          markUnresolvedRunner(node, specifier.local.name, enclosing);
        }
        if (runner && !localRunner && specifier.type === "ImportDefaultSpecifier") {
          aliases.set(specifier.local.name, "test");
        }
      }
    } else if (node.type === "VariableDeclarator") {
      let init = node.init;
      const member = init?.type === "MemberExpression" && !init.computed && init.property.type === "Identifier" ? init.property.name : void 0;
      if (init?.type === "MemberExpression") init = init.object;
      if (init?.type === "CallExpression" && init.callee.type === "Identifier" && init.callee.name === "require") {
        const source2 = init.arguments[0]?.type === "StringLiteral" ? init.arguments[0].value : null;
        if (node.id.type === "ObjectPattern") {
          for (const property of node.id.properties) {
            const name = property.type !== "ObjectProperty" || property.computed ? void 0 : property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : void 0;
            const target = property.type === "RestElement" ? property.argument : property.value;
            for (const local of parameterNames(target)) {
              const localModule = source2 && isLocalSpecifier(source2) && (name && isApiName(name) || isApiName(local) || registrationNames.has(local)) ? readModule(source2) : null;
              const localRunner = localModule && name ? inspectLocal(localModule)?.runners.get(name) : void 0;
              const runner = Boolean(localRunner) || source2 !== null && RUNNERS.has(source2) && name !== void 0 && isApiName(name);
              addModuleBinding(local, lexicalScope, runner);
              if (runner && (localRunner || name))
                aliases.set(local, localRunner ?? name ?? "test");
              if (!runner && (source2 !== null && isLocalSpecifier(source2) || source2 === null && runnerUses.has(local)) && (name && isApiName(name) || isApiName(local) || registrationNames.has(local))) {
                markUnresolvedRunner(node, local, enclosing);
              }
            }
          }
        } else {
          for (const local of parameterNames(node.id)) {
            const localModule = source2 && isLocalSpecifier(source2) && (member && isApiName(member) || isApiName(local) || registrationNames.has(local)) ? readModule(source2) : null;
            const localRunner = localModule ? inspectLocal(localModule)?.runners.get(member ?? "default") : void 0;
            const runner = Boolean(localRunner) || source2 !== null && RUNNERS.has(source2) && (member !== void 0 ? isApiName(member) : source2 === "node:test");
            addModuleBinding(local, lexicalScope, runner);
            if (runner) aliases.set(local, localRunner ?? member ?? "test");
            if (!runner && (source2 !== null && isLocalSpecifier(source2) || source2 === null && runnerUses.has(local)) && (member && isApiName(member) || isApiName(local) || registrationNames.has(local))) {
              markUnresolvedRunner(node, local, enclosing);
            }
          }
        }
      }
    }
    for (const child of children(node)) collectModuleBindings(child, lexicalScope, enclosing);
  };
  collectModuleBindings(program);
  const recordMutation = (target, expression, append, shadowed) => {
    let root = target;
    while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
      root = root.object;
    if (root.type !== "Identifier" || shadowed.has(root.name)) return;
    const changes = mutations.get(root.name) ?? [];
    changes.push({ at: expression.start ?? 0, topLevel: topLevel.has(expression), append });
    mutations.set(root.name, changes);
  };
  const recordWrite = (target, expression, shadowed) => {
    if (target.type === "Identifier") mutable.add(target.name);
    else if (target.type === "MemberExpression" || target.type === "OptionalMemberExpression") {
      recordMutation(target, expression, null, shadowed);
    } else if (target.type === "RestElement") recordWrite(target.argument, expression, shadowed);
    else if (target.type === "AssignmentPattern") recordWrite(target.left, expression, shadowed);
    else if (target.type === "ArrayPattern") {
      for (const element of target.elements)
        if (element) recordWrite(element, expression, shadowed);
    } else if (target.type === "ObjectPattern") {
      for (const property of target.properties) {
        recordWrite(
          property.type === "RestElement" ? property.argument : property.value,
          expression,
          shadowed
        );
      }
    }
  };
  const bindings = {
    expect: /* @__PURE__ */ new Set(["expect"]),
    assert: /* @__PURE__ */ new Set(["assert"]),
    nodeAssert: /* @__PURE__ */ new Set(),
    assertFunctions: /* @__PURE__ */ new Map()
  };
  const functions = /* @__PURE__ */ new Map();
  const collect = (node, inherited = /* @__PURE__ */ new Set(), scope = program) => {
    const parameterShadowed = new Set(inherited);
    if (node.type === "WithStatement" || node.type === "Identifier" && node.name === "eval")
      dynamicScope = true;
    const lexicalScope = node.type === "Program" || node.type === "BlockStatement" || node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "CatchClause" || node.type === "SwitchStatement" ? node : scope;
    if (node.type === "VariableDeclarator") {
      for (const name of parameterNames(node.id)) declare(name);
    } else if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers) declare(specifier.local.name);
    } else if (node.type === "CatchClause" && node.param) {
      for (const name of parameterNames(node.param)) declare(name);
    } else if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ClassDeclaration" || node.type === "ClassExpression") && node.id) {
      declare(node.id.name);
      if (node.type === "ClassDeclaration" && lexicalScope === program)
        errorClasses.set(node.id.name, node);
    }
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      const contextExpect = node.params.some(
        (param) => param.type === "ObjectPattern" && param.properties.some(
          (property) => property.type === "ObjectProperty" && !property.computed && property.key.type === "Identifier" && property.key.name === "expect" && property.value.type === "Identifier" && property.value.name === "expect"
        )
      );
      const directExpectUses = (value, parent) => {
        if (value.type === "Identifier" && value.name === "expect")
          return parent?.type === "CallExpression" && parent.callee === value;
        return [...children(value)].every((child) => directExpectUses(child, value));
      };
      for (const param of node.params)
        for (const name of parameterNames(param)) {
          parameterShadowed.add(name);
          declare(name);
          if (name === "expect" && contextExpect && directExpectUses(node.body))
            localContextExpectParameters++;
        }
    }
    const shadowed = new Set(parameterShadowed);
    for (const [name, bindings2] of moduleBindings) {
      const nearest = bindings2.filter(
        ({ scope: scope2 }) => scope2.start != null && scope2.end != null && node.start != null && node.end != null && scope2.start <= node.start && node.end <= scope2.end
      ).sort(
        (a, b) => (a.scope.end ?? 0) - (a.scope.start ?? 0) - ((b.scope.end ?? 0) - (b.scope.start ?? 0))
      )[0];
      if (nearest && !nearest.runner) shadowed.add(name);
      else if (!nearest && aliases.has(name) && !isApiName(name)) shadowed.add(name);
    }
    if (node.type === "VariableDeclarator" && node.init?.type === "Identifier") {
      recordMutation(node.init, node, null, shadowed);
    }
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
      const member = node.callee;
      const method = !member.computed && member.property.type === "Identifier" ? member.property.name : null;
      if (method === null || MUTATING_ARRAY_METHODS.has(method)) {
        const reorder = member.object.type === "Identifier" && topLevel.has(node) && (method === "reverse" && node.arguments.length === 0 || method === "sort" && numericSort(node.arguments, constants.get(member.object.name)));
        const append = reorder ? [] : method === "push" && member.object.type === "Identifier" && topLevel.has(node) && node.arguments.every(
          (argument) => argument.type !== "SpreadElement" && argument.type !== "ArgumentPlaceholder"
        ) ? node.arguments : null;
        recordMutation(member.object, node, append, shadowed);
      }
    }
    if (node.type === "ImportDeclaration" && node.specifiers.some((specifier) => specifier.local.name === "Object")) {
      constants.set("Object", null);
    }
    if (node.type === "FunctionDeclaration" && node.id?.name === "Object")
      constants.set("Object", null);
    scopeAt.set(node, shadowed);
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression" || node.type === "NewExpression") {
      const callee = node.callee;
      const registersTable = callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier" && (callee.property.name === "each" || callee.property.name === "for");
      const freezesTable = memberPath(callee)?.join(".") === "Object.freeze" && !shadowed.has("Object") && !constants.has("Object");
      const registersTest = resolveApi(
        node.callee,
        aliases,
        namespaces,
        constants,
        mutations,
        shadowed,
        valueScopes
      );
      if (!registersTable && !freezesTable && !registersTest) {
        for (const argument of node.arguments) {
          if (argument.type !== "Identifier" || shadowed.has(argument.name)) continue;
          if (topLevel.has(node)) recordMutation(argument, node, null, shadowed);
          else optionEscapes.add(argument.name);
        }
      }
    } else if (node.type === "AssignmentExpression") {
      recordWrite(node.left, node, shadowed);
    } else if (node.type === "ForOfStatement" || node.type === "ForInStatement") {
      recordWrite(node.left, node, shadowed);
    } else if (node.type === "UpdateExpression" && node.argument.type === "MemberExpression") {
      recordMutation(node.argument, node, null, shadowed);
    } else if (node.type === "UpdateExpression" && node.argument.type === "Identifier") {
      mutable.add(node.argument.name);
    } else if (node.type === "UnaryExpression" && node.operator === "delete" && node.argument.type === "MemberExpression") {
      recordMutation(node.argument, node, null, shadowed);
    }
    if (node.type === "VariableDeclaration") {
      for (const declaration of node.declarations) {
        if (declaration.id.type !== "Identifier") continue;
        const name = declaration.id.name;
        localBindings.set(name, [
          ...localBindings.get(name) ?? [],
          {
            scope: lexicalScope,
            initializer: declaration.init ?? null,
            source: node.kind === "const" && declaration.init ? memberPath(declaration.init) ?? null : null
          }
        ]);
        if (node.kind === "var") mutable.add(name);
        if (declaration.init) valueScopes.set(declaration.init, lexicalScope);
        constants.set(
          name,
          constants.has(name) || node.kind === "var" ? null : declaration.init ?? null
        );
      }
    }
    if (node.type === "ImportDeclaration" && RUNNERS.has(node.source.value)) {
      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportNamespaceSpecifier") {
          namespaces.add(specifier.local.name);
          bindings.expect.add(`${specifier.local.name}.expect`);
          bindings.assert.add(`${specifier.local.name}.assert`);
        }
        if (specifier.type !== "ImportSpecifier") continue;
        const { imported } = specifier;
        const name = imported.type === "Identifier" ? imported.name : imported.value;
        if (isApiName(name)) aliases.set(specifier.local.name, name);
        if (name === "expect") bindings.expect.add(specifier.local.name);
        if (name === "assert") bindings.assert.add(specifier.local.name);
      }
    } else if (node.type === "ImportDeclaration" && NODE_ASSERT.has(node.source.value)) {
      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") {
          bindings.assert.add(specifier.local.name);
          bindings.nodeAssert.add(specifier.local.name);
          continue;
        }
        const name = specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value;
        if (NODE_ASSERT_FUNCTIONS.has(name))
          bindings.assertFunctions.set(specifier.local.name, name);
        if (name === "strict") {
          bindings.assert.add(specifier.local.name);
          bindings.nodeAssert.add(specifier.local.name);
        }
      }
    } else if (node.type === "VariableDeclarator" && node.id.type === "ObjectPattern" && node.init?.type === "CallExpression" && node.init.callee.type === "Identifier" && node.init.callee.name === "require" && node.init.arguments[0]?.type === "StringLiteral" && RUNNERS.has(node.init.arguments[0].value)) {
      for (const property of node.id.properties) {
        if (property.type === "ObjectProperty" && property.key.type === "Identifier" && property.value.type === "Identifier" && isApiName(property.key.name)) {
          aliases.set(property.value.name, property.key.name);
        }
        if (property.type === "ObjectProperty" && property.key.type === "Identifier" && property.value.type === "Identifier") {
          if (property.key.name === "expect") bindings.expect.add(property.value.name);
          if (property.key.name === "assert") bindings.assert.add(property.value.name);
        }
      }
    } else if (node.type === "FunctionDeclaration" && node.id) {
      valueScopes.set(node, lexicalScope);
      define(functions, node.id.name, node);
    } else if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression")) {
      define(functions, node.id.name, node.init);
    }
    for (const child of children(node)) collect(child, parameterShadowed, lexicalScope);
  };
  collect(program);
  for (const name of mutable) {
    if (functions.has(name)) functions.set(name, null);
    if (constants.has(name)) constants.set(name, null);
  }
  const imports = program.type === "Program" ? program.body : [];
  const expectImports = imports.flatMap(
    (statement) => statement.type === "ImportDeclaration" ? statement.specifiers.filter((specifier) => specifier.local.name === "expect").map((specifier) => ({ specifier, source: statement.source.value })) : []
  );
  const requireExpect = imports.some(
    (statement) => statement.type === "VariableDeclaration" && statement.kind === "const" && statement.declarations.some(
      (declaration) => declaration.id.type === "ObjectPattern" && declaration.id.properties.some(
        (property) => property.type === "ObjectProperty" && !property.computed && property.key.type === "Identifier" && property.key.name === "expect" && property.value.type === "Identifier" && property.value.name === "expect"
      ) && declaration.init?.type === "CallExpression" && declaration.init.callee.type === "Identifier" && declaration.init.callee.name === "require" && declaration.init.arguments.length === 1 && declaration.init.arguments[0]?.type === "StringLiteral" && declaration.init.arguments[0].value === "@jest/globals"
    )
  );
  const trustedExpect = !dynamicScope && !hasUnsafeRunnerMutation(program) && !mutable.has("expect") && !constants.has("expect") && !functions.has("expect") && (expectImports.length === 0 ? !declarations.has("expect") || requireExpect && declarations.get("expect") === 1 && !declarations.has("require") : expectImports.length === 1 && declarations.get("expect") === 1 + localContextExpectParameters && expectImports[0]?.specifier.type === "ImportSpecifier" && expectImports[0].specifier.imported.type === "Identifier" && expectImports[0].specifier.imported.name === "expect" && ["vitest", "@jest/globals", "bun:test"].includes(expectImports[0].source));
  const vitestTests = new Set(
    imports.flatMap(
      (statement) => statement.type === "ImportDeclaration" && statement.source.value === "vitest" ? statement.specifiers.flatMap(
        (specifier) => specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier" && (specifier.imported.name === "test" || specifier.imported.name === "it") ? [specifier.local.name] : []
      ) : []
    )
  );
  const completionBindings = new Set(
    imports.flatMap(
      (statement) => statement.type === "ImportDeclaration" && statement.source.value === "vitest" ? statement.specifiers.flatMap(
        (specifier) => specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier" && specifier.imported.name === "onTestFinished" && declarations.get(specifier.local.name) === 1 && !mutable.has(specifier.local.name) && !constants.has(specifier.local.name) && !functions.has(specifier.local.name) ? [specifier.local.name] : []
      ) : []
    )
  );
  const wrapperApis = /* @__PURE__ */ new WeakMap();
  const wrappers = [];
  const references = /* @__PURE__ */ new Map();
  const runnerReference = (node, seen = /* @__PURE__ */ new Set()) => {
    if (seen.has(node)) return void 0;
    seen.add(node);
    if (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression" || node.type === "TSTypeAssertion" || node.type === "TSNonNullExpression" || node.type === "ParenthesizedExpression") {
      return runnerReference(node.expression, seen);
    }
    if (node.type !== "Identifier" && node.type !== "MemberExpression") return void 0;
    const api = resolveApi(
      node,
      aliases,
      namespaces,
      constants,
      mutations,
      scopeAt.get(node),
      valueScopes
    );
    if (api) {
      const root = memberPath(node)?.[0];
      const uncertain = root !== void 0 && (mutable.has(root) || !aliases.has(root) && !namespaces.has(root) && (constants.has(root) || functions.has(root)));
      return { api, uncertain };
    }
    if (node.type !== "Identifier" || scopeAt.get(node)?.has(node.name)) return void 0;
    const value = constants.get(node.name);
    return value && inScope(value, node, valueScopes) ? runnerReference(value, seen) : void 0;
  };
  const collectWrappers = (node) => {
    if (node.type === "Identifier") {
      references.set(node.name, (references.get(node.name) ?? 0) + 1);
    }
    if (node.type === "MemberExpression") {
      const path2 = memberPath(node);
      const root = path2?.[0];
      const local = root && localNamespaces.get(root);
      if (root && local && path2?.[1] && isApiName(path2[1]) && !local.has(path2[1])) {
        markUnresolvedRunner(node, root, null);
      }
    }
    if ((node.type === "CallExpression" || node.type === "OptionalCallExpression" || node.type === "NewExpression") && !resolveApi(
      node.callee,
      aliases,
      namespaces,
      constants,
      mutations,
      scopeAt.get(node.callee),
      valueScopes
    )) {
      const runnerArgs = node.arguments.map((arg) => {
        if (arg.type === "SpreadElement" && arg.argument.type === "ArrayExpression") {
          const runner2 = arg.argument.elements.map((element) => element && runnerReference(element)).find(Boolean);
          return runner2 ? { ...runner2, arg, spread: true } : void 0;
        }
        const runner = runnerReference(arg);
        return runner ? { ...runner, arg, spread: false } : void 0;
      });
      if (runnerArgs.some(Boolean)) {
        const value = resolveValue(
          node.callee,
          functions,
          constants,
          /* @__PURE__ */ new Set(),
          scopeAt.get(node.callee),
          valueScopes
        );
        const fn = value.kind === "function" ? value.fn : null;
        const parameters = /* @__PURE__ */ new Map();
        let uncertain = false;
        runnerArgs.forEach((runner, index) => {
          if (!runner) return;
          const param = fn?.params[index];
          if (runner.spread || runner.uncertain || param?.type !== "Identifier" || runner.api.skip || runner.api.only || runner.api.each || runner.arg.type === "Identifier" && mutable.has(runner.arg.name)) {
            uncertain = true;
          } else {
            parameters.set(param.name, runner.api.suite ? "describe" : "test");
          }
        });
        wrappers.push({ call: node, fn, parameters, uncertain });
      }
    }
    for (const child of children(node)) collectWrappers(child);
  };
  collectWrappers(program);
  let unknownRegistrations = false;
  for (const wrapper of wrappers) {
    const { call, fn, parameters, uncertain } = wrapper;
    const name = call.callee.type === "Identifier" ? call.callee.name : null;
    const direct = !uncertain && call.type === "CallExpression" && name !== null && references.get(name) === 2 && topLevel.has(call) && fn?.type === "FunctionDeclaration" && !fn.async && !fn.generator && program.type === "Program" && program.body.includes(fn) && fn.body.body.every((statement) => {
      if (statement.type !== "ExpressionStatement" || statement.expression.type !== "CallExpression")
        return false;
      const registration = statement.expression;
      const callback = registration.arguments[1];
      return registration.callee.type === "Identifier" && parameters.has(registration.callee.name) && registration.arguments.length === 2 && registration.arguments[0]?.type === "StringLiteral" && (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression");
    });
    if (!direct || !fn) {
      unknownRegistrations = true;
      continue;
    }
    for (const statement of fn.body.body) {
      if (statement.type !== "ExpressionStatement" || statement.expression.type !== "CallExpression")
        continue;
      const registration = statement.expression;
      if (registration.callee.type === "Identifier") {
        const name2 = parameters.get(registration.callee.name);
        if (name2) wrapperApis.set(registration, name2);
      }
    }
  }
  const registered = /* @__PURE__ */ new Set();
  const register = (node) => {
    if (node.type === "CallExpression" && resolveApi(
      node.callee,
      aliases,
      namespaces,
      constants,
      mutations,
      scopeAt.get(node.callee),
      valueScopes,
      wrapperApis.get(node)
    )) {
      for (const arg of node.arguments) {
        const value = resolveValue(
          arg,
          functions,
          constants,
          /* @__PURE__ */ new Set(),
          scopeAt.get(arg),
          valueScopes
        );
        if (value.kind === "function") registered.add(value.fn);
      }
    }
    for (const child of children(node)) register(child);
  };
  register(program);
  const testBodies = /* @__PURE__ */ new Set();
  const testCalls = /* @__PURE__ */ new Set();
  const suite = {
    blocks: [],
    tests: [],
    conditionalGroups: [],
    wrapperLine: wrappers[0]?.call.loc?.start.line ?? (wrappers.length ? 1 : null),
    generatedLine: null,
    conditionalLine: null,
    generated: [],
    unresolvedRunnerLine,
    unknownRegistrations: unknownRegistrations || unresolvedRunnerBindings.some(
      ({ name, owner }) => runnerUses.has(name) && (owner?.type !== "FunctionDeclaration" || !owner.id || program.type !== "Program" || !program.body.includes(owner) || (references.get(owner.id.name) ?? 0) > 1)
    )
  };
  const text = (node) => source.slice(node.start ?? 0, node.end ?? 0);
  const executedSuiteCallbacks = /* @__PURE__ */ new WeakSet();
  const abrupt = (node, insideBreakable = false) => {
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression" || node.type === "ObjectMethod" || node.type === "ClassMethod" || node.type === "ClassPrivateMethod")
      return false;
    if (node.type === "ReturnStatement" || node.type === "ThrowStatement") return true;
    if (node.type === "BreakStatement" || node.type === "ContinueStatement")
      return !insideBreakable || node.label !== null;
    const breakable = insideBreakable || node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "WhileStatement" || node.type === "DoWhileStatement" || node.type === "SwitchStatement";
    return [...children(node)].some((child) => abrupt(child, breakable));
  };
  const precededByAbrupt = (target) => {
    const start = target.start;
    const end = target.end;
    if (start == null || end == null) return true;
    const find = (node) => {
      if (node.start == null || node.end == null || node.start > start || node.end < end)
        return false;
      if (node.type === "ObjectMethod" || node.type === "ClassMethod" || node.type === "ClassPrivateMethod" || (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") && !executedSuiteCallbacks.has(node))
        return true;
      if (node !== target && (node.type === "SwitchStatement" || node.type === "TryStatement" || node.type === "CatchClause" || node.type === "ConditionalExpression" || node.type === "LogicalExpression" || node.type === "OptionalCallExpression" || node.type === "OptionalMemberExpression" || node.type === "AssignmentExpression" && ["&&=", "||=", "??="].includes(node.operator)))
        return true;
      if ((node.type === "Program" || node.type === "BlockStatement") && node.body.some((statement) => (statement.end ?? Infinity) <= start && abrupt(statement)))
        return true;
      return [...children(node)].some(find);
    };
    return find(program);
  };
  const visit = (node, chain, generated = null, conditional = false, guarded = false) => {
    if (node.type === "Program" || node.type === "BlockStatement") {
      let afterAbrupt = guarded;
      for (const statement of node.body) {
        if (!registered.has(statement))
          visit(statement, chain, generated, conditional, afterAbrupt);
        afterAbrupt ||= abrupt(statement);
      }
      return;
    }
    if (node.type === "IfStatement") {
      const truth = literalTruthiness(node.test);
      visit(node.test, chain, generated, conditional, guarded);
      const start = suite.tests.length;
      if (truth !== false && !registered.has(node.consequent)) {
        visit(node.consequent, chain, generated, true, guarded);
      }
      const split = suite.tests.length;
      if (truth !== true && node.alternate && !registered.has(node.alternate)) {
        visit(node.alternate, chain, generated, true, guarded);
      }
      const direct = (branch) => {
        const statements = branch.type === "BlockStatement" ? branch.body : [branch];
        return statements.length > 0 && statements.every((statement) => {
          if (statement.type !== "ExpressionStatement" || statement.expression.type !== "CallExpression")
            return false;
          const api2 = resolveApi(
            statement.expression.callee,
            aliases,
            namespaces,
            constants,
            mutations,
            scopeAt.get(statement.expression.callee),
            valueScopes
          );
          return api2 && !api2.suite && !api2.each;
        });
      };
      if (truth === null && !conditional && !generated && node.alternate && direct(node.consequent) && direct(node.alternate) && !precededByAbrupt(node)) {
        const runnable = (test) => !test.virtual && !isDefinitelySkipped(test) && !test.chain.some((block2) => block2.skipMayRun);
        const consequent = suite.tests.slice(start, split).filter(runnable);
        const alternate = suite.tests.slice(split).filter(runnable);
        if (consequent.length && alternate.length) {
          suite.conditionalGroups.push({
            line: node.loc?.start.line ?? 1,
            branches: [consequent, alternate]
          });
        }
      }
      return;
    }
    if (node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "WhileStatement" || node.type === "DoWhileStatement") {
      for (const child of children(node))
        if (!registered.has(child)) visit(child, chain, generated ?? node, conditional, guarded);
      return;
    }
    const api = node.type === "CallExpression" ? resolveApi(
      node.callee,
      aliases,
      namespaces,
      constants,
      mutations,
      scopeAt.get(node.callee),
      valueScopes,
      wrapperApis.get(node),
      topLevel.has(node)
    ) : void 0;
    const title = node.type === "CallExpression" ? node.arguments[0] : void 0;
    if (node.type !== "CallExpression" || !api || !title) {
      const iteration = node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && CALLBACK_METHODS.has(node.callee.property.name);
      const guardedChild = guarded || node.type === "SwitchStatement" || node.type === "TryStatement" || node.type === "CatchClause" || node.type === "ConditionalExpression" || node.type === "LogicalExpression" || node.type === "OptionalCallExpression" || node.type === "OptionalMemberExpression" || node.type === "AssignmentExpression" && ["&&=", "||=", "??="].includes(node.operator);
      for (const child of children(node)) {
        if (!registered.has(child))
          visit(child, chain, generated ?? (iteration ? node : null), conditional, guardedChild);
      }
      return;
    }
    const name = titleText(title, text);
    const id = [...chain.map((block2) => block2.id), name].join(" \u203A ");
    let directCallee = node.callee;
    let indirectCallee = false;
    while (directCallee.type === "CallExpression" || directCallee.type === "TaggedTemplateExpression" || directCallee.type === "MemberExpression") {
      if (directCallee.type === "CallExpression") {
        if (directCallee.callee.type === "MemberExpression" && directCallee.callee.property.type === "Identifier" && (directCallee.callee.property.name === "each" || directCallee.callee.property.name === "for")) {
          const table = stripType(directCallee.arguments[0]);
          if (table?.type !== "ArrayExpression" || table.elements.some(
            (row) => !row || row.type === "SpreadElement" || staticValue(row) === null
          ))
            indirectCallee = true;
        } else indirectCallee = true;
        directCallee = directCallee.callee;
      } else if (directCallee.type === "TaggedTemplateExpression") {
        if (taggedRows(directCallee.quasi).signature === null) indirectCallee = true;
        directCallee = directCallee.tag;
      } else {
        if (directCallee.computed || directCallee.property.type !== "Identifier" || directCallee.property.name === "skipIf" || directCallee.property.name === "runIf")
          indirectCallee = true;
        directCallee = directCallee.object;
      }
    }
    const root = directCallee.type === "Identifier" ? directCallee.name : "";
    const indirect = indirectCallee || !isApiName(root) || aliases.has(root) && aliases.get(root) !== root || importedHelpers.has(root) || constants.has(root) || functions.has(root) || wrapperApis.has(node) || Boolean(generated) || conditional || title.type !== "StringLiteral" || chain.some((parent) => parent.indirect) || node.arguments.slice(1).some(
      (argument) => argument.type !== "ArrowFunctionExpression" && argument.type !== "FunctionExpression" && argument.type !== "ObjectExpression" && argument.type !== "NumericLiteral"
    );
    if (!indirect) conditional ||= guarded;
    if (conditional) suite.conditionalLine ??= node.loc?.start.line ?? 1;
    const block = {
      id,
      proofTitle: title.type === "StringLiteral" ? title.value : null,
      parent: chain.at(-1) ?? null,
      line: node.loc?.start.line ?? 1,
      conditional,
      indirect: indirect || conditional,
      ...api
    };
    const rest = node.arguments.slice(1);
    const values = rest.map((arg) => {
      const value = resolveValue(
        arg,
        functions,
        constants,
        /* @__PURE__ */ new Set(),
        scopeAt.get(arg),
        valueScopes
      );
      if (value.kind === "options" && value.references.some(
        (name2) => optionEscapes.has(name2) || (mutations.get(name2) ?? []).some(
          (change) => !change.topLevel || !topLevel.has(node) || change.at < (node.start ?? 0)
        )
      ))
        return { kind: "unknown" };
      return value;
    });
    const callable = values.findLast((value) => value.kind === "function");
    const callback = callable?.kind === "function" ? callable.fn : values.some((value) => value.kind === "unknown") ? null : void 0;
    if (!api.suite && node.loc) {
      if (callback) block.proofRegistration = proofShape(node, /* @__PURE__ */ new Set([callback.body]));
      block.registration = { startLine: node.loc.start.line, endLine: node.loc.end.line };
      block.registrationKey = `${node.start}:${node.end}`;
    }
    const resolvedOptions = values.find((value) => value.kind === "options");
    const options = resolvedOptions?.kind === "options" ? resolvedOptions.object : void 0;
    if (callback && values.some((value) => value.kind === "unknown")) {
      block.unverified = ["test options"];
    }
    if (options) {
      let skipOption;
      let todoOption;
      let onlyOption;
      if (options.properties.some(
        (property) => property.type === "SpreadElement" || property.computed
      )) {
        block.unverified = ["test options"];
      }
      for (const property of options.properties) {
        if (property.type === "ObjectProperty" && !property.computed && (property.key.type === "Identifier" || property.key.type === "StringLiteral")) {
          const key = property.key.type === "Identifier" ? property.key.name : property.key.value;
          if (key !== "skip" && key !== "todo" && key !== "only") continue;
          if (property.value.type !== "BooleanLiteral") {
            block.unverified = ["test options"];
            if (key !== "only") {
              block.skip ??= `${key} option`;
              block.skipMayRun = true;
            }
          } else if (key === "skip") skipOption = property.value.value;
          else if (key === "todo") todoOption = property.value.value;
          else onlyOption = property.value.value;
        }
      }
      if (!api.suite && skipOption === false && !block.skip?.endsWith(".todo")) {
        block.skip = null;
        block.skipMayRun = false;
      }
      if (!api.suite && todoOption === false && block.skip?.endsWith(".todo")) {
        block.skip = null;
        block.skipMayRun = false;
      }
      if (skipOption || todoOption) {
        block.skip = todoOption ? "todo option" : "skip option";
        block.skipMayRun = false;
      }
      if (onlyOption) block.only ??= "only option";
      else if (onlyOption === false && !api.suite) block.only = null;
    }
    if (!api.suite && block.skip && block.unverified) block.skipMayRun = true;
    if (block.only && block.unverified) block.only = null;
    if (!api.suite && callback === void 0) block.skip ??= "test without callback";
    const contextIndex = api.each?.label.endsWith(".for") ? 1 : 0;
    const contextParam = callback?.params[contextIndex];
    const context2 = contextParam?.type === "Identifier" ? contextParam.name : null;
    if (!api.suite) {
      testCalls.add(node);
      if (callback) testBodies.add(callback.body);
    }
    if (!api.suite && callback && !block.skip) {
      const skip = runtimeSkip(callback, context2, contextIndex);
      if (skip) {
        block.skip = skip.label;
        block.skipMayRun = skip.mayRun;
        block.indirect = true;
      }
    }
    const testCounts = (virtual = false) => callback === null ? null : callback ? measure(
      callback.body,
      context2,
      callback.params,
      contextIndex,
      bindings,
      importedHelpers,
      localBindings,
      pureHelpers,
      functions,
      constants,
      mutations,
      valueScopes,
      tokens,
      virtual,
      customAssertions,
      declarations,
      errorClasses,
      mutable,
      dynamicScope,
      trustedExpect,
      completionBindings,
      vitestTests.has(root) && !hasUnsafeRunnerMutation(program)
    ) : {
      assertions: 0,
      strict: 0,
      loose: 0,
      unverified: /* @__PURE__ */ new Set(),
      imports: /* @__PURE__ */ new Map(),
      indirect: false,
      proofTokens: [],
      proofBody: null,
      proofContext: null,
      lossContext: null,
      proofWrites: true,
      lossMatchers: [],
      lossSafe: false,
      opaqueMatchers: [],
      matchers: []
    };
    const addRows = (rows, parameterized) => {
      const counts = testCounts(true);
      for (const row of rows) {
        const rowName = row.title ?? `${name} [row ${row.index}]`;
        const rowId = [...chain.map((item) => item.id), rowName].join(" \u203A ");
        const rowBlock = {
          ...block,
          id: rowId,
          proofTitle: null,
          each: null,
          rowValue: row.value,
          rowIndex: row.index,
          rowGroup: node.start ?? 0,
          rowKind: parameterized ? api.each?.label : generated?.type,
          rowTitleUnknown: row.title === null
        };
        suite.blocks.push(rowBlock);
        suite.tests.push({
          id: rowId,
          title: rowName,
          line: block.line,
          callback: callback ?? null,
          body: callback && row.value !== null ? JSON.stringify([text(callback.body).replace(/\s+/g, " "), row.value]) : null,
          counts,
          chain: [...chain, rowBlock],
          virtual: true,
          conditional,
          parameterized: parameterized ? {
            group: node.start ?? 0,
            template: id,
            title: name,
            block,
            body: callback ? text(callback.body).replace(/\s+/g, " ") : null
          } : void 0
        });
      }
    };
    if (generated) {
      suite.generatedLine ??= node.loc?.start.line ?? 1;
      const rows = api.suite || api.each ? null : generatedRows(generated, node, constants, mutations, valueScopes);
      if (rows && callback !== null && !block.unverified && rows.every((row) => row.title !== null)) {
        addRows(rows, false);
        return;
      }
      const skipped = [...chain, block].find((item) => item.skip && !item.skipMayRun)?.skip ?? null;
      const skipMayRun = skipped === null && [...chain, block].some((item) => item.skipMayRun);
      const table = generated.type === "ForOfStatement" ? generated.right : generated.type === "CallExpression" && generated.callee.type === "MemberExpression" ? generated.callee.object : null;
      const input = table?.type === "Identifier" ? constants.get(table.name) : null;
      const inputImport = table?.type === "Identifier" ? importedHelpers.get(table.name) : null;
      const changes = table?.type === "Identifier" ? (mutations.get(table.name) ?? []).map((change) => ({
        before: change.at < (generated.start ?? 0),
        topLevel: change.topLevel,
        append: change.append
      })) : [];
      suite.generated.push({
        signature: JSON.stringify(
          [generated, node, input, inputImport, changes],
          (key, value) => key === "start" || key === "end" || SKIPPED_KEYS.has(key) ? void 0 : value
        ),
        rows,
        title: !api.suite && title.type === "StringLiteral" ? title.value : null,
        scope: chain.map((item) => item.id).join(" \u203A "),
        skip: skipped,
        skipMayRun
      });
      return;
    }
    if (!api.suite && api.each?.signature !== null && api.each && callback !== null && !block.unverified) {
      const rows = parameterizedRows(node, constants, mutations, valueScopes);
      if (rows) {
        if (rows.some((row) => row.title === null)) {
          block.unverified = [...block.unverified ?? [], "parameterized table"];
        }
        addRows(rows, true);
        return;
      }
      if (node.callee.type === "CallExpression" && node.callee.arguments[0]?.type === "ArrayExpression") {
        block.unverified = [...block.unverified ?? [], "parameterized table"];
      }
    }
    suite.blocks.push(block);
    if (api.suite) {
      if (callback === null) block.callbackUnknown = true;
      if (callback) {
        block.suiteCallback = callback;
        executedSuiteCallbacks.add(callback);
        visit(callback.body, [...chain, block], generated, conditional, guarded);
      }
      return;
    }
    suite.tests.push({
      id,
      title: name,
      line: block.line,
      callback: callback ?? null,
      body: callback ? text(callback.body).replace(/\s+/g, " ") : null,
      counts: testCounts(),
      chain: [...chain, block],
      conditional
    });
  };
  visit(program, []);
  const excluded = /* @__PURE__ */ new Set([...testBodies, ...testCalls]);
  const ranges = [...excluded].filter((body) => body.start != null && body.end != null).map((body) => ({ start: body.start, end: body.end })).sort((a, b) => a.start - b.start || b.end - a.end);
  let range = 0;
  const outerTokens = tokens.filter((token) => {
    while (ranges[range] && (ranges[range]?.end ?? 0) <= token.start) range++;
    const current = ranges[range];
    return !current || token.start < current.start || token.end > current.end;
  });
  const modules = [];
  const lossModules = [];
  const configuration = readProofConfig(path);
  const external = (specifier, mode) => readProofModule(specifier, mode) === "external";
  let complete = configuration !== null && ranges.length === excluded.size && !customAssertions && !hasModuleDependency(program, false, external);
  let lossComplete = collectLosses && configuration !== null && ranges.length === excluded.size && !customAssertions;
  const dependencySnapshot = (root, excludedNodes) => {
    const dependencies = [];
    let valid = true;
    const visit2 = (node) => {
      if (excludedNodes?.has(node)) return;
      let request;
      let mode = "require";
      if (node.type === "ImportExpression") {
        request = node.source;
        mode = "import";
      } else if (node.type === "TSExternalModuleReference") request = node.expression;
      else if (node.type === "CallExpression" && (node.callee.type === "Identifier" && node.callee.name === "require" || node.callee.type === "Import" || node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier" && node.callee.object.name === "module" && (node.callee.property.type === "Identifier" && node.callee.property.name === "require" || node.callee.property.type === "StringLiteral" && node.callee.property.value === "require"))) {
        request = node.arguments[0];
        if (node.callee.type === "Import") mode = "import";
      }
      if (request) {
        if (request.type !== "StringLiteral") valid = false;
        else {
          const dependency = readProofModule(request.value, mode, true);
          if (dependency === "external") dependencies.push([request.value, mode, "external"]);
          else if (!dependency) valid = false;
          else {
            const parsed2 = parseProof(dependency.source, dependency.path);
            const config = readProofConfig(dependency.path);
            if ("error" in parsed2 || config === null || hasCustomAssertions(parsed2.program) || hasModuleDependency(parsed2.program) && !inertAssertionModule(parsed2.program))
              valid = false;
            else
              dependencies.push([request.value, mode, dependency.path, dependency.source, config]);
          }
        }
      }
      for (const child of children(node)) visit2(child);
    };
    visit2(root);
    return valid ? dependencies : null;
  };
  const sharedDependencies = lossComplete ? dependencySnapshot(program, testBodies) : null;
  if (sharedDependencies === null) lossComplete = false;
  if (program.type === "Program") {
    for (const statement of program.body) {
      const source2 = statement.type === "ImportDeclaration" || statement.type === "ExportAllDeclaration" ? statement.source : statement.type === "ExportNamedDeclaration" ? statement.source : null;
      if (!source2) continue;
      const module = readProofModule(source2.value, "import");
      const runnerBinding = statement.type === "ImportDeclaration" && statement.specifiers.some(
        (specifier) => specifier.type === "ImportNamespaceSpecifier" || specifier.type === "ImportSpecifier" && ["test", "it", "describe", "suite", "expect", "onTestFinished"].includes(
          specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value
        )
      );
      if (lossComplete && source2.value === "vitest" && runnerBinding && !readProofModule(source2.value, "import", true))
        lossComplete = false;
      if (module === "external") continue;
      if (!module) {
        complete = false;
        lossComplete = false;
        continue;
      }
      const parsedModule = parseProof(module.source, module.path);
      if ("error" in parsedModule || hasCustomAssertions(parsedModule.program)) {
        complete = false;
        lossComplete = false;
        continue;
      }
      const moduleConfiguration = readProofConfig(module.path);
      if (moduleConfiguration === null) {
        complete = false;
        lossComplete = false;
        continue;
      }
      const item = [module.path, module.source, moduleConfiguration];
      if (hasModuleDependency(parsedModule.program)) {
        complete = false;
        if (lossComplete && inertAssertionModule(parsedModule.program)) lossModules.push(item);
        else lossComplete = false;
      } else {
        modules.push(item);
        lossModules.push(item);
      }
    }
  }
  const context = complete ? JSON.stringify([
    outerTokens.map((token) => token.text),
    proofShape(program, excluded),
    configuration,
    modules
  ]) : null;
  const bodies = /* @__PURE__ */ new Map();
  if (lossComplete) {
    for (const test of suite.tests) {
      const body = test.counts?.proofBody;
      if (!body || bodies.has(body)) continue;
      const dependencies = dependencySnapshot(body);
      if (dependencies === null) lossComplete = false;
      else bodies.set(body, dependencies);
    }
  }
  const lossContext = lossComplete ? JSON.stringify([
    outerTokens.map((token) => token.text),
    proofShape(program, excluded),
    configuration,
    lossModules,
    sharedDependencies,
    [...bodies.values()]
  ]) : null;
  for (const test of suite.tests) {
    if (test.counts) {
      test.counts.proofContext = context;
      test.counts.lossContext = lossContext;
    }
  }
  return { suite, program, testBodies, suiteCallbacks: executedSuiteCallbacks, functions };
}
function scanCensusFacts(source, file, cwd, readModule) {
  let scanned;
  try {
    scanned = scan(
      source,
      file,
      readModule,
      () => null,
      () => null
    );
  } catch {
    return null;
  }
  if ("error" in scanned) return null;
  const { suite, program, testBodies, suiteCallbacks, functions: scannedFunctions } = scanned;
  const unsupportedModule = (name) => /^(?:(?:node:)?assert(?:\/strict)?|chai(?:\/.*)?|should(?:\/.*)?|power-assert(?:\/.*)?|@power-assert\/.*)$/.test(
    name
  );
  const writeMethods = /* @__PURE__ */ new Set([
    "writeFile",
    "writeFileSync",
    "appendFile",
    "appendFileSync",
    "truncate",
    "truncateSync",
    "unlink",
    "unlinkSync",
    "rm",
    "rmSync",
    "rename",
    "renameSync",
    "copyFile",
    "copyFileSync",
    "link",
    "linkSync",
    "symlink",
    "symlinkSync",
    "open",
    "openSync",
    "createWriteStream",
    "write",
    "writeSync",
    "writev",
    "writevSync",
    "ftruncate",
    "ftruncateSync"
  ]);
  const request = (node) => {
    if (node?.type === "AwaitExpression") return request(node.argument);
    const argument = node?.type === "ImportExpression" ? node.source : node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments.length === 1 ? node.arguments[0] : void 0;
    return argument?.type === "StringLiteral" ? argument.value : null;
  };
  const emptyBindings = () => ({
    assertions: /* @__PURE__ */ new Set(),
    installers: /* @__PURE__ */ new Set(),
    chai: /* @__PURE__ */ new Set(),
    fs: /* @__PURE__ */ new Set(),
    writers: /* @__PURE__ */ new Map(),
    locals: /* @__PURE__ */ new Map()
  });
  const add = (bindings, name, module, member) => {
    if ((module === "chai" || module === "vitest") && (member === "should" || member === "Should")) {
      bindings.installers.add(name);
      return;
    }
    if (module === "chai" && member === null || module === "vitest" && member === "chai")
      bindings.chai.add(name);
    if (unsupportedModule(module) || module === "vitest" && ["assert", "chai"].includes(member ?? ""))
      bindings.assertions.add(name);
    else if (module === "fs" || module === "node:fs" || module === "fs/promises" || module === "node:fs/promises") {
      if (member && writeMethods.has(member)) bindings.writers.set(name, member);
      else if (member === null || member === "promises") bindings.fs.add(name);
    } else if (module.startsWith("./") || module.startsWith("../")) {
      bindings.locals.set(name, { request: module, member });
    }
  };
  const global = emptyBindings();
  const requests = /* @__PURE__ */ new Set();
  const collect = (node, bindings, skipTests, parent) => {
    if (skipTests && testBodies.has(node)) return;
    if (skipTests && (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") && !suiteCallbacks.has(node))
      return;
    if (node.type === "ImportDeclaration") {
      if (bindings === global && (node.source.value.startsWith("./") || node.source.value.startsWith("../")))
        requests.add(node.source.value);
      for (const specifier of node.specifiers) {
        const member = specifier.type === "ImportSpecifier" ? specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value : specifier.type === "ImportDefaultSpecifier" ? "default" : null;
        add(
          bindings,
          specifier.local.name,
          node.source.value,
          member === "default" ? null : member
        );
      }
    } else if (node.type === "VariableDeclarator") {
      const module = request(node.init);
      if (bindings === global && (module?.startsWith("./") || module?.startsWith("../")))
        requests.add(module);
      if (module && node.id.type === "Identifier") add(bindings, node.id.name, module, null);
      else if (module && node.id.type === "ObjectPattern") {
        for (const property of node.id.properties) {
          if (property.type === "ObjectProperty" && !property.computed && property.value.type === "Identifier" && (property.key.type === "Identifier" || property.key.type === "StringLiteral")) {
            add(
              bindings,
              property.value.name,
              module,
              property.key.type === "Identifier" ? property.key.name : property.key.value
            );
          }
        }
      } else if (node.id.type === "Identifier" && node.init) {
        const access = node.init.type === "MemberExpression" || node.init.type === "OptionalMemberExpression" ? node.init : null;
        const direct = access && request(access.object);
        const path = memberPath(node.init);
        const root = path?.[0];
        if (access && direct && unsupportedModule(direct)) {
          const property = access.property;
          add(
            bindings,
            node.id.name,
            direct,
            property.type === "Identifier" && !access.computed ? property.name : property.type === "StringLiteral" ? property.value : null
          );
        } else if (root && parent?.type === "VariableDeclaration") {
          if (path.length === 1 && bindings.installers.has(root) || path.length === 2 && bindings.chai.has(root) && ["should", "Should"].includes(path[1] ?? ""))
            bindings.installers.add(node.id.name);
          else if (bindings.locals.has(root)) {
            const local = bindings.locals.get(root);
            if (path.length === 1 || path.length === 2 && local.member === null)
              bindings.locals.set(node.id.name, {
                request: local.request,
                member: local.member ?? path[1] ?? null
              });
          } else if (bindings.assertions.has(root)) {
            bindings.assertions.add(node.id.name);
            if (path.length === 1 && bindings.chai.has(root)) bindings.chai.add(node.id.name);
          }
        }
      }
    }
    for (const child of children(node)) collect(child, bindings, skipTests, node);
  };
  collect(program, global, true);
  const localNames = (fn) => {
    const shadowed = fn.params.flatMap(parameterNames);
    if (fn.body.type === "BlockStatement")
      for (const statement of fn.body.body) {
        if (statement.type === "VariableDeclaration")
          for (const declaration of statement.declarations)
            shadowed.push(...parameterNames(declaration.id));
        if (statement.type === "FunctionDeclaration" && statement.id)
          shadowed.push(statement.id.name);
      }
    return shadowed;
  };
  const scopedBindings = (fn, outer) => {
    const bindings = {
      assertions: new Set(outer.assertions),
      installers: new Set(outer.installers),
      chai: new Set(outer.chai),
      fs: new Set(outer.fs),
      writers: new Map(outer.writers),
      locals: new Map(outer.locals)
    };
    for (const name of localNames(fn)) {
      bindings.assertions.delete(name);
      bindings.installers.delete(name);
      bindings.chai.delete(name);
      bindings.fs.delete(name);
      bindings.writers.delete(name);
      bindings.locals.delete(name);
    }
    if (fn.body.type === "BlockStatement") {
      for (const statement of fn.body.body)
        if (statement.type === "VariableDeclaration") collect(statement, bindings, true);
    }
    return bindings;
  };
  const installsShould = (node, bindings, collection2 = false) => {
    if (collection2 && testBodies.has(node)) return false;
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      if (!collection2 || !suiteCallbacks.has(node)) return false;
      bindings = scopedBindings(node, bindings);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      return installsShould(node.test, bindings, collection2) || condition !== false && installsShould(node.consequent, bindings, collection2) || condition !== true && node.alternate !== null && node.alternate !== void 0 && installsShould(node.alternate, bindings, collection2);
    }
    if (node.type === "ImportDeclaration" && /^chai\/register-should(?:\.js)?$/.test(node.source.value))
      return true;
    if (node.type === "CallExpression") {
      const path = memberPath(node.callee);
      const root = path?.[0];
      if (root && (path?.length === 1 && bindings.installers.has(root) || path?.length === 2 && bindings.chai.has(root) && ["should", "Should"].includes(path[1] ?? "")))
        return true;
    }
    return [...children(node)].some((child) => installsShould(child, bindings, collection2));
  };
  let globalShould = installsShould(program, global, true);
  const helperCache = /* @__PURE__ */ new Map();
  const helper = (name) => {
    if (helperCache.has(name)) return helperCache.get(name) ?? null;
    let module;
    try {
      module = readModule(name);
    } catch {
      module = null;
    }
    if (!module) {
      helperCache.set(name, null);
      return null;
    }
    const parsed = parseProof(module.source, module.path);
    if ("error" in parsed) {
      helperCache.set(name, null);
      return null;
    }
    const bindings = emptyBindings();
    collect(parsed.program, bindings, false);
    const result = { program: parsed.program, path: module.path, bindings };
    helperCache.set(name, result);
    return result;
  };
  const helperExport = (body, member) => {
    if (body.type !== "Program") return null;
    const wanted = member ?? "default";
    for (const statement of body.body) {
      if (statement.type === "ExportDefaultDeclaration" && wanted === "default")
        return statement.declaration;
      const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : null;
      if (declaration?.type === "FunctionDeclaration" && declaration.id?.name === wanted)
        return declaration;
      if (declaration?.type === "VariableDeclaration") {
        const value = declaration.declarations.find(
          (item) => item.id.type === "Identifier" && item.id.name === wanted
        );
        if (value?.init) return value.init;
      }
      if (statement.type === "ExpressionStatement" && statement.expression.type === "AssignmentExpression" && memberPath(statement.expression.left)?.join(".") === `exports.${wanted}`)
        return statement.expression.right;
    }
    return null;
  };
  const literalRequest = (node) => {
    const module = request(node);
    if (module) return module;
    if (node?.type === "AwaitExpression") return literalRequest(node.argument);
    const argument = node?.type === "ImportExpression" ? node.source : node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments.length === 1 ? node.arguments[0] : null;
    return argument?.type === "TemplateLiteral" && argument.expressions.length === 0 ? argument.quasis[0]?.value.cooked ?? null : null;
  };
  const vitestNamespaces = (node, names = /* @__PURE__ */ new Set()) => {
    if (node.type === "ImportDeclaration" && node.source.value === "vitest") {
      for (const specifier of node.specifiers)
        if (specifier.type === "ImportNamespaceSpecifier" || specifier.type === "ImportDefaultSpecifier")
          names.add(specifier.local.name);
    }
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && literalRequest(node.init) === "vitest")
      names.add(node.id.name);
    for (const child of children(node)) vitestNamespaces(child, names);
    return names;
  };
  const referencesUnsupported = (node, namespaces, localRequests) => {
    const module = node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration" ? node.source?.value : literalRequest(node);
    if (module && unsupportedModule(module)) return true;
    if (node.type === "ImportDeclaration" && module === "vitest" && node.specifiers.some(
      (specifier) => specifier.type === "ImportSpecifier" && (specifier.imported.type === "Identifier" || specifier.imported.type === "StringLiteral") && ["assert", "chai"].includes(
        specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value
      )
    ))
      return true;
    if (node.type === "VariableDeclarator" && node.id.type === "ObjectPattern" && (literalRequest(node.init) === "vitest" || node.init?.type === "Identifier" && namespaces.has(node.init.name)) && node.id.properties.some(
      (property) => property.type === "ObjectProperty" && (property.key.type === "Identifier" || property.key.type === "StringLiteral") && ["assert", "chai"].includes(
        property.key.type === "Identifier" ? property.key.name : property.key.value
      )
    ))
      return true;
    if ((node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && (literalRequest(node.object) === "vitest" || node.object.type === "Identifier" && namespaces.has(node.object.name)) && (node.property.type === "Identifier" || node.property.type === "StringLiteral") && ["assert", "chai"].includes(
      node.property.type === "Identifier" ? node.property.name : node.property.value
    ))
      return true;
    if (module && (module.startsWith("./") || module.startsWith("../"))) localRequests?.add(module);
    return [...children(node)].some(
      (child) => referencesUnsupported(child, namespaces, localRequests)
    );
  };
  const referencedModules = /* @__PURE__ */ new Set();
  const fileReferencesUnsupported = referencesUnsupported(program, vitestNamespaces(program), referencedModules) || [...referencedModules].some((name) => {
    const module = helper(name);
    return module ? referencesUnsupported(module.program, vitestNamespaces(module.program)) : false;
  });
  for (const local of requests) {
    const module = helper(local);
    if (!module || installsShould(module.program, module.bindings, true)) globalShould = true;
  }
  const callsShouldInstaller = (node, bindings, skipTests) => {
    if (skipTests && testBodies.has(node)) return false;
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      if (!suiteCallbacks.has(node)) return false;
      bindings = scopedBindings(node, bindings);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      return callsShouldInstaller(node.test, bindings, skipTests) || condition !== false && callsShouldInstaller(node.consequent, bindings, skipTests) || condition !== true && node.alternate !== null && node.alternate !== void 0 && callsShouldInstaller(node.alternate, bindings, skipTests);
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const path = memberPath(node.callee);
      const binding = path?.[0] && bindings.locals.get(path[0]);
      if (binding) {
        const module = helper(binding.request);
        const target = module && helperExport(module.program, binding.member ?? path?.[1] ?? null);
        if (!module || !target) return true;
        if ((target.type === "FunctionDeclaration" || target.type === "FunctionExpression" || target.type === "ArrowFunctionExpression") && installsShould(target.body, module.bindings, true))
          return true;
      }
    }
    return [...children(node)].some((child) => callsShouldInstaller(child, bindings, skipTests));
  };
  globalShould ||= callsShouldInstaller(program, global, true);
  const activeSuites = /* @__PURE__ */ new WeakSet();
  const runnable = suite.tests.filter((test) => !isDefinitelySkipped(test));
  for (const test of runnable)
    for (const block of test.chain) if (block.suiteCallback) activeSuites.add(block.suiteCallback);
  const hookKinds = /* @__PURE__ */ new Set(["beforeAll", "beforeEach", "aroundEach", "afterAll", "afterEach"]);
  const hookNames = new Map([...hookKinds].map((name) => [name, name]));
  const eachHookNames = /* @__PURE__ */ new Set(["beforeEach", "aroundEach", "afterEach"]);
  const afterAllNames = /* @__PURE__ */ new Set(["afterAll"]);
  const hookNamespaces = /* @__PURE__ */ new Set(["globalThis", "global"]);
  const addHookAlias = (name, alias, names) => {
    if (hookKinds.has(name)) names.set(alias, name);
  };
  const addHookDeclaration = (declaration, names, namespaces) => {
    const module = request(declaration.init);
    if (!module || !RUNNERS.has(module)) return;
    if (declaration.id.type === "Identifier") namespaces.add(declaration.id.name);
    if (declaration.id.type === "ObjectPattern") {
      for (const property of declaration.id.properties)
        if (property.type === "ObjectProperty" && property.key.type === "Identifier" && property.value.type === "Identifier")
          addHookAlias(property.key.name, property.value.name, names);
    }
  };
  const removeHookShadows = (statements, names, namespaces) => {
    for (const statement of statements) {
      const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      const shadowed = declaration?.type === "VariableDeclaration" ? declaration.declarations.flatMap((item) => parameterNames(item.id)) : (declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") && declaration.id ? [declaration.id.name] : statement.type === "ImportDeclaration" ? statement.specifiers.map((specifier) => specifier.local.name) : [];
      for (const name of shadowed) {
        names.delete(name);
        namespaces.delete(name);
      }
    }
  };
  const hoistedHookDeclarations = (root) => {
    const declarations = [];
    const visit = (node) => {
      if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression" || node.type === "ObjectMethod" || node.type === "ClassMethod" || node.type === "ClassPrivateMethod")
        return;
      if (node.type === "VariableDeclaration" && node.kind === "var")
        declarations.push(...node.declarations);
      for (const child of children(node)) visit(child);
    };
    visit(root);
    return declarations;
  };
  if (program.type === "Program") {
    removeHookShadows(program.body, hookNames, hookNamespaces);
    const hoisted = hoistedHookDeclarations(program);
    for (const declaration of hoisted)
      for (const name of parameterNames(declaration.id)) {
        hookNames.delete(name);
        hookNamespaces.delete(name);
      }
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration" && RUNNERS.has(statement.source.value)) {
        for (const specifier of statement.specifiers) {
          if (specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier")
            addHookAlias(specifier.imported.name, specifier.local.name, hookNames);
          if (specifier.type === "ImportNamespaceSpecifier" || specifier.type === "ImportDefaultSpecifier")
            hookNamespaces.add(specifier.local.name);
        }
      }
      if (statement.type === "VariableDeclaration")
        for (const declaration of statement.declarations)
          addHookDeclaration(declaration, hookNames, hookNamespaces);
    }
    for (const declaration of hoisted) addHookDeclaration(declaration, hookNames, hookNamespaces);
  }
  const hookExpression = (node) => {
    while (node.type === "TSAsExpression" || node.type === "TSTypeAssertion" || node.type === "TSSatisfiesExpression" || node.type === "TSNonNullExpression" || node.type === "TSInstantiationExpression" || node.type === "ParenthesizedExpression")
      node = node.expression;
    return node;
  };
  const hookNamespace = (node, hooks) => {
    const object = hookExpression(node);
    return object.type === "Identifier" && hooks.namespaces.has(object.name) || RUNNERS.has(request(object) ?? "");
  };
  const hookName = (node, hooks) => {
    node = hookExpression(node);
    if (node.type === "Identifier") return hooks.names.get(node.name) ?? null;
    if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
      if (hookNamespace(node.object, hooks) && (!node.computed && node.property.type === "Identifier" || node.computed && node.property.type === "StringLiteral")) {
        const name = node.property.type === "Identifier" ? node.property.name : node.property.value;
        if (hookKinds.has(name)) return name;
      }
    }
    return null;
  };
  const scopedHooks = (fn, outer) => {
    const shadowed = new Set(localNames(fn));
    if (fn.type !== "ArrowFunctionExpression" && fn.id) shadowed.add(fn.id.name);
    const hoisted = hoistedHookDeclarations(fn.body);
    for (const declaration of hoisted)
      for (const name of parameterNames(declaration.id)) shadowed.add(name);
    const names = new Map([...outer.names].filter(([name]) => !shadowed.has(name)));
    const namespaces = new Set([...outer.namespaces].filter((name) => !shadowed.has(name)));
    if (fn.body.type === "BlockStatement") {
      for (const statement of fn.body.body)
        if (statement.type === "VariableDeclaration")
          for (const declaration of statement.declarations)
            addHookDeclaration(declaration, names, namespaces);
    }
    for (const declaration of hoisted) addHookDeclaration(declaration, names, namespaces);
    return { names, namespaces };
  };
  const hookShould = (node, bindings, hooks) => {
    if (testBodies.has(node)) return false;
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      if (!activeSuites.has(node)) return false;
      bindings = scopedBindings(node, bindings);
      hooks = scopedHooks(node, hooks);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      return hookShould(node.test, bindings, hooks) || condition !== false && hookShould(node.consequent, bindings, hooks) || condition !== true && node.alternate !== null && node.alternate !== void 0 && hookShould(node.alternate, bindings, hooks);
    }
    if ((node.type === "CallExpression" || node.type === "OptionalCallExpression") && hookName(node.callee, hooks)) {
      const callback = node.arguments[0];
      if (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression") {
        const hookBindings = scopedBindings(callback, bindings);
        if (installsShould(callback.body, hookBindings) || callsShouldInstaller(callback.body, hookBindings, false))
          return true;
      }
    }
    return [...children(node)].some((child) => hookShould(child, bindings, hooks));
  };
  if (runnable.length > 0)
    globalShould ||= hookShould(program, global, { names: hookNames, namespaces: hookNamespaces });
  function unsupportedHelper(request2, member, shouldActive) {
    const module = helper(request2);
    const target = module && helperExport(module.program, member);
    if (!module || !target) return true;
    return hasUnsupported(
      target,
      module.bindings,
      false,
      shouldActive || installsShould(target, module.bindings),
      /* @__PURE__ */ new Set(),
      /* @__PURE__ */ new Map()
    );
  }
  const hasUnsupported = (node, bindings, followLocal, shouldActive, contexts = /* @__PURE__ */ new Set(), localFunctions = scannedFunctions, parent) => {
    if (node.type === "Identifier") {
      const property = parent?.type === "MemberExpression" && parent.property === node && !parent.computed;
      const key = parent?.type === "ObjectProperty" && parent.key === node && !parent.computed && !parent.shorthand;
      const declaration = parent?.type === "VariableDeclarator" && parent.id === node;
      const installer = bindings.chai.has(node.name) && parent?.type === "MemberExpression" && parent.object === node && !parent.computed && parent.property.type === "Identifier" && ["should", "Should"].includes(parent.property.name);
      if (!property && !key && !declaration && !installer && bindings.assertions.has(node.name))
        return true;
      if (!property && !key && !declaration && localFunctions.has(node.name) && !(parent?.type === "CallExpression" && parent.callee === node)) {
        const fn = localFunctions.get(node.name);
        if (!followLocal || !fn || hasUnsupported(fn.body, bindings, false, shouldActive, contexts, localFunctions))
          return true;
      }
      if (bindings.installers.has(node.name) && parent?.type === "CallExpression" && parent.callee !== node)
        return true;
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const path = memberPath(node.callee);
      const root = path?.[0];
      if (root && contexts.has(root) && (path?.[1] === "assert" || CONTEXT_ASSERTIONS.has(path?.[1] ?? "")))
        return true;
      if (root && bindings.assertions.has(root) && !(bindings.chai.has(root) && ["should", "Should"].includes(path?.at(-1) ?? "")))
        return true;
      if (root && bindings.locals.has(root)) {
        if (!followLocal) return true;
        const binding = bindings.locals.get(root);
        if (unsupportedHelper(binding.request, binding.member ?? path?.[1] ?? null, shouldActive))
          return true;
      }
      if (node.callee.type === "MemberExpression") {
        let first = node.callee;
        while (first.object.type === "MemberExpression") first = first.object;
        const local = request(first.object);
        if (local?.startsWith("./") || local?.startsWith("../")) {
          if (!followLocal) return true;
          const member = !first.computed && first.property.type === "Identifier" ? first.property.name : null;
          if (!member || unsupportedHelper(local, member, shouldActive)) return true;
        }
      }
      if (root && localFunctions.has(root)) {
        const fn = localFunctions.get(root);
        if (!followLocal || !fn || hasUnsupported(fn.body, bindings, false, shouldActive, contexts, localFunctions))
          return true;
      }
      if (node.callee.type === "MemberExpression" && request(node.callee.object) && unsupportedModule(request(node.callee.object)))
        return true;
    }
    if (shouldActive && node.type === "MemberExpression" && (!node.computed && node.property.type === "Identifier" && node.property.name === "should" || node.computed && node.property.type === "StringLiteral" && node.property.value === "should"))
      return true;
    const module = request(node);
    if (module && unsupportedModule(module)) return true;
    if (!followLocal && module && (module.startsWith("./") || module.startsWith("../")))
      return true;
    if ((node.type === "ImportExpression" || node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "require") && !module)
      return true;
    return [...children(node)].some(
      (child) => hasUnsupported(child, bindings, followLocal, shouldActive, contexts, localFunctions, node)
    );
  };
  const identities = (test) => {
    if (test.virtual || test.parameterized || test.conditional || test.chain.some(
      (block) => block.each !== null || block.indirect || block.conditional || block.callbackUnknown || block.pairingUnknown || block.rowIdentityUnknown || block.proofTitle === null
    ))
      return null;
    return JSON.stringify(test.chain.map((block) => block.proofTitle));
  };
  const occurrence = /* @__PURE__ */ new Map();
  for (const test of suite.tests) {
    const identity = identities(test);
    if (identity !== null) occurrence.set(identity, (occurrence.get(identity) ?? 0) + 1);
  }
  const facts = /* @__PURE__ */ new Map();
  let unknownRegistrations = suite.unknownRegistrations;
  const prepared = suite.tests.map((test) => {
    const block = test.chain.at(-1);
    const parameterized = Boolean(test.parameterized) || test.chain.some((item) => item.each !== null);
    const candidate = identities(test);
    const identity = candidate !== null && occurrence.get(candidate) === 1 ? candidate : null;
    let bindings = global;
    for (const suiteBlock of test.chain)
      if (suiteBlock.suiteCallback) bindings = scopedBindings(suiteBlock.suiteCallback, bindings);
    if (bindings === global) {
      bindings = {
        assertions: new Set(global.assertions),
        installers: new Set(global.installers),
        chai: new Set(global.chai),
        fs: new Set(global.fs),
        writers: new Map(global.writers),
        locals: new Map(global.locals)
      };
    }
    if (test.counts?.proofBody) collect(test.counts.proofBody, bindings, false);
    const shadowed = new Set(test.callback?.params.flatMap(parameterNames) ?? []);
    const testFunctions = new Map(scannedFunctions);
    if (test.counts?.proofBody?.type === "BlockStatement") {
      for (const statement of test.counts.proofBody.body) {
        if (statement.type === "VariableDeclaration") {
          for (const declaration of statement.declarations) {
            if (!request(declaration.init)) {
              for (const name of parameterNames(declaration.id)) {
                shadowed.add(name);
                if (declaration.id.type === "Identifier" && (declaration.init?.type === "ArrowFunctionExpression" || declaration.init?.type === "FunctionExpression"))
                  testFunctions.set(name, declaration.init);
                else testFunctions.delete(name);
              }
            }
          }
        } else if (statement.type === "FunctionDeclaration" && statement.id) {
          shadowed.add(statement.id.name);
          testFunctions.set(statement.id.name, statement);
        }
      }
    }
    for (const name of shadowed) {
      bindings.assertions.delete(name);
      bindings.installers.delete(name);
      bindings.chai.delete(name);
      bindings.fs.delete(name);
      bindings.writers.delete(name);
      bindings.locals.delete(name);
      if (test.callback?.params.some((param) => parameterNames(param).includes(name)))
        testFunctions.delete(name);
    }
    if (test.counts?.proofBody) collect(test.counts.proofBody, bindings, false);
    const contexts = /* @__PURE__ */ new Set();
    const parameter = test.callback?.params[test.parameterized?.block.each?.label.endsWith(".for") ? 1 : 0];
    if (parameter?.type === "Identifier") contexts.add(parameter.name);
    if (parameter?.type === "ObjectPattern") {
      for (const property of parameter.properties) {
        if (property.type === "ObjectProperty" && !property.computed && property.key.type === "Identifier" && property.key.name === "assert" && property.value.type === "Identifier")
          bindings.assertions.add(property.value.name);
      }
    }
    const uncertain = test.conditional || test.chain.some(
      (item) => item.indirect || item.conditional || item.callbackUnknown || item.pairingUnknown || item.rowIdentityUnknown
    );
    const body = test.counts?.proofBody;
    const localShould = Boolean(
      body && (installsShould(body, bindings) || callsShouldInstaller(body, bindings, false))
    );
    return {
      test,
      block,
      parameterized,
      identity,
      bindings,
      contexts,
      testFunctions,
      uncertain,
      localShould
    };
  });
  const possibleShould = globalShould || prepared.some(({ test, localShould }) => !isDefinitelySkipped(test) && localShould);
  for (const {
    test,
    block,
    parameterized,
    identity,
    bindings,
    contexts,
    testFunctions,
    uncertain,
    localShould
  } of prepared) {
    const unsupported = !test.counts?.proofBody || Boolean(uncertain) || !parameterized && identity === null || hasUnsupported(
      test.counts.proofBody,
      bindings,
      true,
      possibleShould || localShould,
      contexts,
      testFunctions
    );
    if (identity === null && !parameterized) unknownRegistrations = true;
    const key = block?.registrationKey ?? `${test.line}:${test.id}`;
    const old = facts.get(key);
    facts.set(key, {
      identity: parameterized ? null : identity,
      registration: block?.registration ?? null,
      unsupported: unsupported || Boolean(old?.unsupported)
    });
  }
  const unsupportedHookScopes = /* @__PURE__ */ new Set();
  let afterAllUnsupported = false;
  let otherUnsupportedHook = false;
  const makesCall = (node) => node.type === "CallExpression" || node.type === "OptionalCallExpression" || node.type === "NewExpression" || node.type === "ImportExpression" || node.type === "TaggedTemplateExpression" || [...children(node)].some(makesCall);
  const inspectHooks = (node, scope, bindings, hooks, directCalls, parent, grandparent) => {
    if (testBodies.has(node)) return;
    if (node.type.startsWith("TSType") && node.type !== "TSTypeAssertion") return;
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      if (testBodies.has(node.body) || suiteCallbacks.has(node) && !activeSuites.has(node))
        return;
      if (activeSuites.has(node)) {
        scope = node;
        directCalls = true;
      } else {
        directCalls = false;
      }
      bindings = scopedBindings(node, bindings);
      hooks = scopedHooks(node, hooks);
    }
    if (node.type === "ObjectMethod" || node.type === "ClassMethod" || node.type === "ClassPrivateMethod") {
      directCalls = false;
      hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
      for (const parameter of node.params)
        for (const name2 of parameterNames(parameter)) {
          hooks.names.delete(name2);
          hooks.namespaces.delete(name2);
        }
      const hoisted = hoistedHookDeclarations(node.body);
      for (const declaration of hoisted)
        for (const name2 of parameterNames(declaration.id)) {
          hooks.names.delete(name2);
          hooks.namespaces.delete(name2);
        }
      for (const declaration of hoisted)
        addHookDeclaration(declaration, hooks.names, hooks.namespaces);
    }
    if (node.type === "CatchClause" && node.param) {
      hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
      for (const name2 of parameterNames(node.param)) {
        hooks.names.delete(name2);
        hooks.namespaces.delete(name2);
      }
    }
    if (node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement") {
      const declaration = node.type === "ForStatement" ? node.init : node.left;
      if (declaration?.type === "VariableDeclaration") {
        hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
        removeHookShadows([declaration], hooks.names, hooks.namespaces);
        for (const item of declaration.declarations)
          addHookDeclaration(item, hooks.names, hooks.namespaces);
      }
    }
    if (node.type === "BlockStatement") {
      hooks = { names: new Map(hooks.names), namespaces: new Set(hooks.namespaces) };
      removeHookShadows(node.body, hooks.names, hooks.namespaces);
      for (const statement of node.body)
        if (statement.type === "VariableDeclaration")
          for (const declaration of statement.declarations)
            addHookDeclaration(declaration, hooks.names, hooks.namespaces);
    }
    if (node.type === "IfStatement") {
      const condition = literalTruthiness(node.test);
      inspectHooks(node.test, scope, bindings, hooks, directCalls, node, parent);
      if (condition !== false)
        inspectHooks(node.consequent, scope, bindings, hooks, directCalls, node, parent);
      if (condition !== true && node.alternate)
        inspectHooks(node.alternate, scope, bindings, hooks, directCalls, node, parent);
      return;
    }
    if (fileReferencesUnsupported && (node.type === "ExportAllDeclaration" && node.exportKind !== "type" && RUNNERS.has(node.source.value) || node.type === "ExportNamedDeclaration" && node.exportKind !== "type" && node.source && RUNNERS.has(node.source.value) && node.specifiers.some(
      (specifier) => specifier.type === "ExportNamespaceSpecifier" || specifier.type === "ExportSpecifier" && specifier.exportKind !== "type" && eachHookNames.has(
        specifier.local.type === "Identifier" ? specifier.local.name : specifier.local.value
      )
    ))) {
      otherUnsupportedHook = true;
      unsupportedHookScopes.add(scope);
    }
    if (fileReferencesUnsupported && node.type === "VariableDeclarator" && node.id.type === "ObjectPattern" && node.init?.type === "Identifier" && hooks.namespaces.has(node.init.name) && node.id.properties.some(
      (property) => property.type === "ObjectProperty" && (!property.computed && property.key.type === "Identifier" || property.key.type === "StringLiteral") && eachHookNames.has(
        property.key.type === "Identifier" ? property.key.name : property.key.value
      )
    )) {
      otherUnsupportedHook = true;
      unsupportedHookScopes.add(scope);
    }
    if (fileReferencesUnsupported && (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && node.computed && node.property.type !== "StringLiteral" && hookNamespace(node.object, hooks)) {
      otherUnsupportedHook = true;
      unsupportedHookScopes.add(scope);
    }
    const name = node.type === "CallExpression" || node.type === "OptionalCallExpression" ? hookName(node.callee, hooks) : null;
    if (directCalls && name && (!eachHookNames.has(name) || fileReferencesUnsupported) && (node.type === "CallExpression" || node.type === "OptionalCallExpression")) {
      const argument = node.arguments[0];
      const callback = argument?.type === "Identifier" ? scannedFunctions.get(argument.name) : argument;
      const imported = argument?.type === "Identifier" && bindings.locals.get(argument.name);
      const importedModule = imported && helper(imported.request);
      const hookBody = imported ? importedModule && helperExport(importedModule.program, imported.member) : callback;
      const isFunction = hookBody && (hookBody.type === "FunctionDeclaration" || hookBody.type === "FunctionExpression" || hookBody.type === "ArrowFunctionExpression");
      if (eachHookNames.has(name) && fileReferencesUnsupported && (!isFunction || makesCall(hookBody.body))) {
        otherUnsupportedHook = true;
        unsupportedHookScopes.add(scope);
      } else if (callback && (callback.type === "FunctionDeclaration" || callback.type === "FunctionExpression" || callback.type === "ArrowFunctionExpression")) {
        const hookFunctions = new Map(scannedFunctions);
        for (const name2 of localNames(callback)) hookFunctions.delete(name2);
        if (callback.body.type === "BlockStatement")
          for (const statement of callback.body.body) {
            if (statement.type === "FunctionDeclaration" && statement.id)
              hookFunctions.set(statement.id.name, statement);
            if (statement.type === "VariableDeclaration") {
              for (const declaration of statement.declarations)
                if (declaration.id.type === "Identifier" && (declaration.init?.type === "ArrowFunctionExpression" || declaration.init?.type === "FunctionExpression"))
                  hookFunctions.set(declaration.id.name, declaration.init);
            }
          }
        if (hasUnsupported(
          callback.body,
          scopedBindings(callback, bindings),
          true,
          possibleShould,
          /* @__PURE__ */ new Set(),
          hookFunctions
        )) {
          if (afterAllNames.has(name)) afterAllUnsupported = true;
          else otherUnsupportedHook = true;
          if (eachHookNames.has(name)) unsupportedHookScopes.add(scope);
        }
      } else if (!imported || unsupportedHelper(imported.request, imported.member, possibleShould)) {
        if (afterAllNames.has(name)) afterAllUnsupported = true;
        else otherUnsupportedHook = true;
        if (eachHookNames.has(name)) unsupportedHookScopes.add(scope);
      }
    }
    if (fileReferencesUnsupported && parent && eachHookNames.has(hookName(node, hooks) ?? "")) {
      const reference = node.type !== "Identifier" || !((parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") && parent.property === node && !parent.computed || parent.type === "ObjectProperty" && (parent.key === node && !parent.computed || grandparent?.type === "ObjectPattern") || (parent.type === "ObjectMethod" || parent.type === "ClassMethod" || parent.type === "ClassProperty") && parent.key === node && !parent.computed || parent.type === "VariableDeclarator" && parent.id === node || parent.type === "ImportSpecifier" || parent.type === "ImportDefaultSpecifier" || parent.type === "ImportNamespaceSpecifier" || parent.type === "ExportNamespaceSpecifier" || parent.type === "PrivateName" || parent.type === "ImportAttribute" || parent.type === "TSEnumMember" && parent.id === node || parent.type === "ExportSpecifier" && (parent.local !== node || grandparent?.type === "ExportNamedDeclaration" && !!grandparent.source) || parent.type === "ObjectPattern" || parent.type === "ArrayPattern" || parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement" || parent.type === "AssignmentExpression" && parent.left === node);
      const directCall = (parent.type === "CallExpression" || parent.type === "OptionalCallExpression") && parent.callee === node;
      if (reference && !directCall) {
        otherUnsupportedHook = true;
        unsupportedHookScopes.add(scope);
      }
    }
    if (hookExpression(node) !== node && hookName(node, hooks)) return;
    for (const child of children(node))
      inspectHooks(child, scope, bindings, hooks, directCalls, node, parent);
  };
  if (runnable.length > 0)
    inspectHooks(program, program, global, { names: hookNames, namespaces: hookNamespaces }, true);
  for (const test of runnable) {
    if (!unsupportedHookScopes.has(program) && !test.chain.some(
      (block) => block.suiteCallback && unsupportedHookScopes.has(block.suiteCallback)
    ))
      continue;
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const fact = facts.get(key);
    if (fact) fact.unsupported = true;
  }
  const shared = /* @__PURE__ */ new Set();
  if (program.type === "Program")
    for (const statement of program.body) {
      const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      if (declaration?.type === "VariableDeclaration" && declaration.kind !== "const")
        for (const item of declaration.declarations)
          for (const name of parameterNames(item.id)) shared.add(name);
    }
  const escaped = /* @__PURE__ */ new Set();
  const findWrites = (node, shadowed) => {
    if (node.type === "AssignmentExpression") {
      for (const name of parameterNames(node.left))
        if (shared.has(name) && !shadowed.has(name)) escaped.add(name);
    }
    for (const child of children(node)) findWrites(child, shadowed);
  };
  for (const test of suite.tests) {
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const body = test.counts?.proofBody;
    if (facts.get(key)?.unsupported && body) {
      const shadowed = new Set(test.callback?.params.flatMap(parameterNames) ?? []);
      if (body.type === "BlockStatement")
        for (const statement of body.body) {
          if (statement.type === "VariableDeclaration")
            for (const declaration of statement.declarations)
              for (const name of parameterNames(declaration.id)) shadowed.add(name);
          if (statement.type === "FunctionDeclaration" && statement.id)
            shadowed.add(statement.id.name);
        }
      findWrites(body, shadowed);
    }
  }
  const referencesEscaped = (node, parent) => {
    if (node.type === "Identifier" && escaped.has(node.name) && !(parent?.type === "MemberExpression" && parent.property === node && !parent.computed) && !(parent?.type === "ObjectProperty" && parent.key === node && !parent.computed && !parent.shorthand))
      return true;
    return [...children(node)].some((child) => referencesEscaped(child, node));
  };
  for (const test of suite.tests) {
    if (!test.counts?.proofBody) continue;
    const shadowed = test.callback?.params.flatMap(parameterNames) ?? [];
    if (shadowed.some((name) => escaped.has(name))) continue;
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const fact = facts.get(key);
    if (fact && referencesEscaped(test.counts.proofBody)) fact.unsupported = true;
  }
  const collection = (node, bindings) => {
    if (testBodies.has(node)) return false;
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression")
      return false;
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const root = memberPath(node.callee)?.[0];
      if (root && bindings.assertions.has(root) && !(bindings.chai.has(root) && ["should", "Should"].includes(memberPath(node.callee)?.at(-1) ?? "")))
        return true;
      if (node.callee.type === "MemberExpression" && request(node.callee.object) && unsupportedModule(request(node.callee.object)))
        return true;
    }
    return [...children(node)].some((child) => collection(child, bindings));
  };
  const collectionImport = (node) => {
    if (testBodies.has(node)) return false;
    if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") && !suiteCallbacks.has(node))
      return false;
    if (node.type === "ImportDeclaration" && unsupportedModule(node.source.value)) return true;
    const module = request(node);
    if (module && unsupportedModule(module)) return true;
    return [...children(node)].some(collectionImport);
  };
  const unsupportedSuites = new Set(
    suite.blocks.filter(
      (block) => block.suiteCallback && collection(block.suiteCallback.body, global)
    )
  );
  const unsupportedFile = collection(program, global);
  for (const test of suite.tests) {
    if (!unsupportedFile && !test.chain.some((block) => unsupportedSuites.has(block))) continue;
    const key = test.chain.at(-1)?.registrationKey ?? `${test.line}:${test.id}`;
    const fact = facts.get(key);
    if (fact) fact.unsupported = true;
  }
  const writes = /* @__PURE__ */ new Set();
  let unknownWrite = false;
  const all = emptyBindings();
  collect(program, all, false);
  const shadowsFilename = (node) => {
    if (node.type === "VariableDeclarator" && parameterNames(node.id).includes("__filename"))
      return true;
    if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") && node.params.some((param) => parameterNames(param).includes("__filename")))
      return true;
    if (node.type === "ImportDeclaration" && node.specifiers.some((specifier) => specifier.local.name === "__filename"))
      return true;
    return [...children(node)].some(shadowsFilename);
  };
  const filenameShadowed = shadowsFilename(program);
  const functionsIn = (body, skipTests = false) => {
    const found = /* @__PURE__ */ new Map();
    const addFunction = (name, fn) => found.set(name, found.has(name) ? null : fn);
    const visit = (node) => {
      if (skipTests && testBodies.has(node)) return;
      if (node.type === "FunctionDeclaration" && node.id) addFunction(node.id.name, node);
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && (node.init?.type === "ArrowFunctionExpression" || node.init?.type === "FunctionExpression"))
        addFunction(node.id.name, node.init);
      for (const child of children(node)) visit(child);
    };
    visit(body);
    return found;
  };
  const functions = functionsIn(program, true);
  const active = /* @__PURE__ */ new Set();
  function collectTargetWrites(module, target) {
    const fn = target.type === "FunctionDeclaration" || target.type === "FunctionExpression" || target.type === "ArrowFunctionExpression";
    if (!fn) unknownWrite = true;
    collectWrites(
      fn ? target.body : target,
      module.bindings,
      module.path,
      false,
      shadowsFilename(module.program),
      functionsIn(module.program),
      true
    );
    collectExportedWrites(module);
  }
  const collectWrites = (node, bindings, sourceFile, followLocal, filenameBlocked, available, skipFunctions = false) => {
    if (skipFunctions && (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression"))
      return;
    if (node.type === "IfStatement") {
      collectWrites(
        node.test,
        bindings,
        sourceFile,
        followLocal,
        filenameBlocked,
        available,
        skipFunctions
      );
      const condition = literalTruthiness(node.test);
      if (condition !== false)
        collectWrites(
          node.consequent,
          bindings,
          sourceFile,
          followLocal,
          filenameBlocked,
          available,
          skipFunctions
        );
      if (condition !== true && node.alternate)
        collectWrites(
          node.alternate,
          bindings,
          sourceFile,
          followLocal,
          filenameBlocked,
          available,
          skipFunctions
        );
      return;
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const path = memberPath(node.callee);
      const root = path?.[0];
      const directModule = node.callee.type === "MemberExpression" ? request(node.callee.object) : null;
      const method = root && (bindings.writers.get(root) ?? (bindings.fs.has(root) ? path?.at(-1) : void 0));
      const directMethod = ["fs", "node:fs", "fs/promises", "node:fs/promises"].includes(directModule ?? "") && node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" ? node.callee.property.name : void 0;
      let memberRoot = node.callee;
      while (memberRoot.type === "MemberExpression" || memberRoot.type === "OptionalMemberExpression")
        memberRoot = memberRoot.object;
      if (!path && memberRoot.type === "Identifier" && bindings.fs.has(memberRoot.name))
        unknownWrite = true;
      const writer = method ?? directMethod;
      if (writer && writeMethods.has(writer)) {
        const indices = /^(?:rename|copyFile|link|symlink)/.test(writer) ? [0, 1] : [0];
        for (const index of indices) {
          const target = node.arguments[index];
          if (target?.type === "StringLiteral") writes.add(resolve(cwd, target.value));
          else if (target?.type === "Identifier" && target.name === "__filename" && !filenameBlocked)
            writes.add(isAbsolute(sourceFile) ? sourceFile : resolve(cwd, sourceFile));
          else unknownWrite = true;
        }
      }
      if (root && bindings.locals.has(root) && followLocal) {
        const binding = bindings.locals.get(root);
        const module = helper(binding.request);
        const target = module && helperExport(module.program, binding.member ?? path?.[1] ?? null);
        if (!module || !target) unknownWrite = true;
        else collectTargetWrites(module, target);
      }
      if (node.callee.type === "MemberExpression" && followLocal) {
        const local = request(node.callee.object);
        if (local?.startsWith("./") || local?.startsWith("../")) {
          const module = helper(local);
          const member = !node.callee.computed && node.callee.property.type === "Identifier" ? node.callee.property.name : null;
          const target = module && member && helperExport(module.program, member);
          if (!module || !target) unknownWrite = true;
          else collectTargetWrites(module, target);
        }
      }
      if (root && available.has(root)) {
        const fn = available.get(root);
        if (!fn) unknownWrite = true;
        else if (!active.has(fn)) {
          active.add(fn);
          collectWrites(
            fn.body,
            bindings,
            sourceFile,
            followLocal,
            filenameBlocked,
            available,
            true
          );
          active.delete(fn);
        }
      }
      for (const argument of node.arguments) {
        if ((argument.type === "FunctionExpression" || argument.type === "ArrowFunctionExpression") && !testBodies.has(argument.body))
          collectWrites(
            argument.body,
            bindings,
            sourceFile,
            followLocal,
            filenameBlocked,
            available,
            true
          );
      }
    }
    for (const child of children(node))
      collectWrites(
        child,
        bindings,
        sourceFile,
        followLocal,
        filenameBlocked,
        available,
        skipFunctions
      );
  };
  const visitedHelpers = /* @__PURE__ */ new Set();
  function collectExportedWrites(module) {
    if (visitedHelpers.has(module.path) || module.program.type !== "Program") return;
    visitedHelpers.add(module.path);
    const available = functionsIn(module.program);
    const inspect = (value) => {
      const fn = value.type === "FunctionDeclaration" || value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression" ? value : value.type === "Identifier" ? available.get(value.name) : null;
      if (fn)
        collectWrites(
          fn.body,
          module.bindings,
          module.path,
          false,
          shadowsFilename(module.program),
          available,
          true
        );
    };
    for (const statement of module.program.body) {
      if (statement.type === "ExportDefaultDeclaration") inspect(statement.declaration);
      if (statement.type === "ExportNamedDeclaration") {
        const declaration = statement.declaration;
        if (declaration?.type === "FunctionDeclaration") inspect(declaration);
        if (declaration?.type === "VariableDeclaration") {
          for (const item of declaration.declarations) if (item.init) inspect(item.init);
        }
        for (const specifier of statement.specifiers)
          if (specifier.type === "ExportSpecifier" && specifier.local.type === "Identifier")
            inspect(specifier.local);
      }
      if (statement.type !== "ExpressionStatement" || statement.expression.type !== "AssignmentExpression")
        continue;
      const assignment = statement.expression;
      const path = memberPath(assignment.left)?.join(".");
      if (path?.startsWith("exports.") || path?.startsWith("module.exports."))
        inspect(assignment.right);
      else if (path === "module.exports") {
        if (assignment.right.type === "ObjectExpression") {
          for (const property of assignment.right.properties)
            if (property.type === "ObjectProperty") inspect(property.value);
        } else inspect(assignment.right);
      }
    }
  }
  collectWrites(program, all, file, true, filenameShadowed, functions, true);
  for (const test of suite.tests) {
    const body = test.counts?.proofBody;
    if (isDefinitelySkipped(test) || !body) continue;
    const available = new Map(functions);
    if (body.type === "BlockStatement") {
      for (const statement of body.body) {
        if (statement.type === "FunctionDeclaration" && statement.id)
          available.set(statement.id.name, statement);
        if (statement.type !== "VariableDeclaration") continue;
        for (const declaration of statement.declarations) {
          for (const name of parameterNames(declaration.id))
            if (available.has(name)) available.set(name, null);
          if (declaration.id.type === "Identifier" && (declaration.init?.type === "ArrowFunctionExpression" || declaration.init?.type === "FunctionExpression"))
            available.set(declaration.id.name, declaration.init);
        }
      }
    }
    collectWrites(body, all, file, true, filenameShadowed, available, true);
  }
  for (const request2 of requests) {
    const module = helper(request2);
    if (!module) unknownWrite = true;
    else
      collectWrites(
        module.program,
        module.bindings,
        module.path,
        false,
        shadowsFilename(module.program),
        functionsIn(module.program),
        true
      );
  }
  return {
    tests: [...facts.values()],
    unknownRegistrations,
    collectionUnsupported: collectionImport(program) || [...requests].some((request2) => {
      const module = helper(request2);
      return module ? collectionImport(module.program) : false;
    }),
    onlyAfterAllUnsupported: afterAllUnsupported && !otherUnsupportedHook && !unknownRegistrations && ![...facts.values()].some((fact) => fact.unsupported),
    sourceWrites: unknownWrite ? null : [...writes]
  };
}
function define(functions, name, fn) {
  functions.set(name, functions.has(name) ? null : fn);
}
function parameterNames(node) {
  if (node.type === "Identifier") return [node.name];
  if (node.type === "RestElement") return parameterNames(node.argument);
  if (node.type === "AssignmentPattern") return parameterNames(node.left);
  if (node.type === "TSParameterProperty") return parameterNames(node.parameter);
  if (node.type === "ObjectPattern")
    return node.properties.flatMap(
      (property) => property.type === "RestElement" ? parameterNames(property.argument) : parameterNames(property.value)
    );
  if (node.type === "ArrayPattern")
    return node.elements.flatMap((element) => element ? parameterNames(element) : []);
  return [];
}
function numericSort(args, table) {
  if (table?.type !== "ArrayExpression" || !table.elements.every((item) => item?.type === "NumericLiteral"))
    return false;
  if (args.length === 0) return true;
  const comparator = args[0];
  if (args.length !== 1 || comparator?.type !== "ArrowFunctionExpression" || comparator.async || comparator.params.length !== 2)
    return false;
  const [left, right] = comparator.params;
  const body = comparator.body;
  return left?.type === "Identifier" && right?.type === "Identifier" && body.type === "BinaryExpression" && body.operator === "-" && body.left.type === "Identifier" && body.right.type === "Identifier" && (body.left.name === left.name && body.right.name === right.name || body.left.name === right.name && body.right.name === left.name);
}
function inScope(value, use, scopes) {
  const scope = scopes.get(value);
  return scope?.start != null && scope.end != null && use.start != null && use.end != null && scope.start <= use.start && use.end <= scope.end;
}
function resolveValue(node, functions, constants, seen = /* @__PURE__ */ new Set(), shadowed = /* @__PURE__ */ new Set(), scopes = /* @__PURE__ */ new WeakMap()) {
  if (seen.has(node)) return { kind: "unknown" };
  seen.add(node);
  if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || node.type === "FunctionDeclaration") {
    return { kind: "function", fn: node };
  }
  if (node.type === "ObjectExpression") return { kind: "options", object: node, references: [] };
  if (node.type === "NumericLiteral" || node.type === "StringLiteral") return { kind: "other" };
  if (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression" || node.type === "ParenthesizedExpression") {
    return resolveValue(node.expression, functions, constants, seen, shadowed, scopes);
  }
  if (node.type === "Identifier") {
    if (shadowed.has(node.name)) return { kind: "unknown" };
    const fn = functions.get(node.name);
    if (fn && inScope(fn, node, scopes)) return { kind: "function", fn };
    const value = constants.get(node.name);
    if (!value || !inScope(value, node, scopes)) return { kind: "unknown" };
    const resolved = resolveValue(value, functions, constants, seen, shadowed, scopes);
    return resolved.kind === "options" ? { ...resolved, references: [node.name, ...resolved.references] } : resolved;
  }
  if (node.type === "CallExpression" && node.callee.type === "Identifier" && !shadowed.has(node.callee.name) && node.arguments.length === 0) {
    const fn = functions.get(node.callee.name);
    if (fn && inScope(fn, node, scopes) && fn.params.length === 0) {
      const body = fn.body;
      const returned = body.type !== "BlockStatement" ? body : body.body.length === 1 && body.body[0]?.type === "ReturnStatement" ? body.body[0].argument : null;
      if (returned) return resolveValue(returned, functions, constants, seen, shadowed, scopes);
    }
  }
  return { kind: "unknown" };
}
function runtimeSkip(fn, context, contextIndex) {
  const param = fn.params[contextIndex];
  let skipName;
  if (param?.type === "ObjectPattern") {
    for (const property of param.properties) {
      if (property.type === "ObjectProperty" && property.key.type === "Identifier" && property.key.name === "skip" && property.value.type === "Identifier") {
        skipName = property.value.name;
      }
    }
  }
  const match = (node) => {
    if (node.type !== "CallExpression") return null;
    const path = memberPath(node.callee);
    const isContextSkip = context !== null && path?.length === 2 && path[0] === context && path[1] === "skip";
    const isDestructuredSkip = skipName !== void 0 && path?.length === 1 && path[0] === skipName;
    if (!isContextSkip && !isDestructuredSkip) return null;
    const condition = node.arguments[0];
    if (condition?.type === "BooleanLiteral" && !condition.value) return null;
    return {
      label: isContextSkip ? `${context}.skip()` : `${skipName}()`,
      mayRun: condition !== void 0 && condition.type !== "BooleanLiteral"
    };
  };
  const visit = (node, conditional) => {
    const found = match(node);
    if (found) return { ...found, mayRun: conditional || found.mayRun };
    if (node !== fn.body && (node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression" || node.type === "FunctionDeclaration"))
      return null;
    for (const child of children(node)) {
      const result = visit(
        child,
        conditional || node.type === "IfStatement" || node.type === "ConditionalExpression" || node.type === "LogicalExpression"
      );
      if (result && !result.mayRun) return result;
      if (result) return result;
    }
    return null;
  };
  return visit(fn.body, false);
}
function isApiName(name) {
  return TEST_FUNCTIONS.has(name) || SUITE_FUNCTIONS.has(name);
}
function resolveApi(callee, aliases, namespaces, constants, mutations, shadowed = /* @__PURE__ */ new Set(), scopes = /* @__PURE__ */ new WeakMap(), wrapperApi, orderKnown = true) {
  const modifiers = [];
  let args = null;
  let table = null;
  let node = callee;
  for (; ; ) {
    if (node.type === "CallExpression") {
      args = node.arguments;
      node = node.callee;
    } else if (node.type === "TaggedTemplateExpression") {
      args = null;
      table = node.quasi;
      node = node.tag;
    } else if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
      modifiers.unshift({ name: node.property.name, args, table });
      args = null;
      table = null;
      node = node.object;
    } else break;
  }
  if (node.type !== "Identifier") return void 0;
  if (shadowed.has(node.name) && !wrapperApi) return void 0;
  const namespaceName = namespaces.has(node.name) ? modifiers.shift()?.name : void 0;
  const localNamespace = aliases.has(`${node.name}.*`);
  const name = wrapperApi ?? (namespaceName && localNamespace ? aliases.get(`${node.name}.${namespaceName}`) : namespaceName && isApiName(namespaceName) ? namespaceName : aliases.get(node.name) ?? (isApiName(node.name) ? node.name : void 0));
  if (name === void 0) return void 0;
  if (!modifiers.every((modifier) => MODIFIERS.has(modifier.name))) return void 0;
  let skip = name.startsWith("x") ? name : null;
  let skipMayRun = false;
  let each = null;
  for (const { name: modifier, args: modifierArgs, table: tagged } of modifiers) {
    const [first] = modifierArgs ?? [];
    const literal = first?.type === "BooleanLiteral" ? first.value : void 0;
    if (modifier === "skip" || modifier === "todo") {
      skip = `${name}.${modifier}`;
      skipMayRun = false;
    } else if (modifier === "skipIf" || modifier === "runIf") {
      const shouldSkip = literal === void 0 ? void 0 : modifier === "skipIf" ? literal : !literal;
      skip = shouldSkip === false ? null : `${name}.${modifier}`;
      skipMayRun = shouldSkip === void 0;
    }
    if (modifier === "each" || modifier === "for") {
      const info = tagged ? taggedRows(tagged) : tableRows(
        first,
        constants,
        mutations,
        callee.start ?? 0,
        shadowed,
        /* @__PURE__ */ new Set(),
        scopes,
        orderKnown
      );
      each = { label: `${name}.${modifier}`, ...info };
    }
  }
  const only = name.startsWith("f") ? name : modifiers.some((modifier) => modifier.name === "only") ? `${name}.only` : null;
  return { suite: SUITE_FUNCTIONS.has(name), skip, skipMayRun, only, each };
}
function stripType(node) {
  while (node && (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression" || node.type === "TSTypeAssertion" || node.type === "TSNonNullExpression" || node.type === "ParenthesizedExpression"))
    node = node.expression;
  return node;
}
function tableRows(node, constants, mutations, at, shadowed = /* @__PURE__ */ new Set(), seen = /* @__PURE__ */ new Set(), scopes = /* @__PURE__ */ new WeakMap(), orderKnown = true) {
  const safeFreeze = !shadowed.has("Object") && !constants.has("Object");
  if (node && seen.has(node)) return { rows: null, signature: null };
  if (node) seen.add(node);
  if (safeFreeze && node?.type === "CallExpression" && memberPath(node.callee)?.join(".") === "Object.freeze" && node.arguments.length === 1) {
    return tableRows(
      node.arguments[0],
      constants,
      mutations,
      at,
      shadowed,
      seen,
      scopes,
      orderKnown
    );
  }
  if (node?.type !== "Identifier") return arrayRows(node, [], safeFreeze);
  if (shadowed.has(node.name)) return { rows: null, signature: null };
  const appended = [];
  for (const change of mutations.get(node.name) ?? []) {
    if (!orderKnown) return { rows: null, signature: null };
    if (change.topLevel && change.at > at) continue;
    if (!change.append) return { rows: null, signature: null };
    appended.push(...change.append);
  }
  const value = constants.get(node.name);
  if (!value || !inScope(value, node, scopes)) return { rows: null, signature: null };
  if (appended.length === 0 && value?.type === "CallExpression" && safeFreeze && memberPath(value.callee)?.join(".") === "Object.freeze") {
    return tableRows(value, constants, mutations, at, shadowed, seen, scopes, orderKnown);
  }
  return arrayRows(value, appended, safeFreeze);
}
function arrayRows(node, appended = [], safeFreeze = true) {
  node = stripType(node);
  if (safeFreeze && node?.type === "CallExpression" && memberPath(node.callee)?.join(".") === "Object.freeze" && node.arguments.length === 1) {
    return arrayRows(node.arguments[0], appended, safeFreeze);
  }
  const elements = node?.type === "ArrayExpression" ? [...node.elements, ...appended] : [];
  if (node?.type !== "ArrayExpression" || elements.some((element) => element === null || element.type === "SpreadElement")) {
    return { rows: null, signature: null };
  }
  const values = elements.map((element) => element && staticValue(element));
  return {
    rows: elements.length,
    signature: values.every((value) => value !== null) ? JSON.stringify(values.sort()) : null
  };
}
function taggedRows(template) {
  let raw = "";
  template.quasis.forEach((quasi, index) => {
    raw += quasi.value.cooked ?? quasi.value.raw;
    if (index < template.expressions.length) raw += `\uE000${index}\uE001`;
  });
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const [header, ...rows] = lines;
  if (!header || header.includes("\uE000") || rows.length === 0 || rows.some((row) => !row.includes("\uE000"))) {
    return { rows: null, signature: null };
  }
  let known = true;
  const values = rows.map(
    (row) => row.replace(/\uE000(\d+)\uE001/g, (_match, index) => {
      const expression = template.expressions[Number(index)];
      const value = expression ? staticValue(expression) : null;
      if (value === null) known = false;
      return value ?? "?";
    }).replace(/\s+/g, "")
  );
  return {
    rows: rows.length,
    signature: known ? JSON.stringify([header.replace(/\s+/g, ""), values.sort()]) : null
  };
}
function staticValue(node) {
  const value = stripType(node);
  if (!value) return null;
  node = value;
  if (node.type === "StringLiteral" || node.type === "NumericLiteral" || node.type === "BooleanLiteral" || node.type === "BigIntLiteral") {
    return JSON.stringify([
      node.type,
      typeof node.value === "bigint" ? String(node.value) : node.value
    ]);
  }
  if (node.type === "NullLiteral") return "null";
  if (node.type === "UnaryExpression" && (node.operator === "-" || node.operator === "+")) {
    const value2 = staticValue(node.argument);
    return value2 === null ? null : JSON.stringify([node.operator, value2]);
  }
  if (node.type === "ArrayExpression") {
    const values = node.elements.map(
      (item) => item && item.type !== "SpreadElement" ? staticValue(item) : null
    );
    return values.every((value2) => value2 !== null) ? JSON.stringify(values) : null;
  }
  if (node.type === "ObjectExpression") {
    const values = node.properties.map((property) => {
      if (property.type !== "ObjectProperty" || property.computed) return null;
      const key = property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : null;
      const value2 = staticValue(property.value);
      return key === null || value2 === null ? null : [key, value2];
    });
    return values.every((value2) => value2 !== null) ? JSON.stringify(values) : null;
  }
  return null;
}
function generatedRows(loop, registration, constants, mutations, scopes) {
  let variable = null;
  let indexVariable = null;
  let rows;
  let skipsHoles = false;
  if (loop.type === "ForOfStatement" && !loop.await && loop.left.type === "VariableDeclaration" && loop.left.kind === "const" && loop.left.declarations.length === 1 && loop.left.declarations[0]?.id.type === "Identifier") {
    variable = loop.left.declarations[0].id.name;
    const statement = loop.body.type === "BlockStatement" && loop.body.body.length === 1 ? loop.body.body[0] : loop.body;
    if (statement?.type !== "ExpressionStatement" || statement.expression !== registration)
      return null;
    rows = loop.right;
  } else if (loop.type === "CallExpression" && loop.callee.type === "MemberExpression" && !loop.callee.computed && loop.callee.property.type === "Identifier" && loop.callee.property.name === "forEach") {
    const callback = loop.arguments[0];
    if (!callback || callback.type !== "ArrowFunctionExpression" && callback.type !== "FunctionExpression" || callback.async || callback.generator || callback.params.length > 2 || callback.params[0] && callback.params[0].type !== "Identifier" || callback.params[1] && callback.params[1].type !== "Identifier")
      return null;
    variable = callback.params[0]?.type === "Identifier" ? callback.params[0].name : null;
    indexVariable = callback.params[1]?.type === "Identifier" ? callback.params[1].name : null;
    const statement = callback.body.type === "BlockStatement" && callback.body.body.length === 1 ? callback.body.body[0] : callback.body;
    if (statement !== registration && (statement?.type !== "ExpressionStatement" || statement.expression !== registration))
      return null;
    rows = loop.callee.object;
    skipsHoles = true;
  } else return null;
  if (rows.type === "Identifier") {
    if (mutations.get(rows.name)?.length) return null;
    const value = constants.get(rows.name);
    if (!value || !inScope(value, rows, scopes)) return null;
    rows = value;
  }
  if (rows.type !== "ArrayExpression") return null;
  const title = registration.arguments[0];
  if (!title) return null;
  const evaluate = (node, value, index) => {
    if (node.type === "StringLiteral" || node.type === "NumericLiteral" || node.type === "BooleanLiteral")
      return node.value;
    if (node.type === "NullLiteral") return null;
    if (node.type === "Identifier" && node.name === variable) return value;
    if (node.type === "Identifier" && node.name === indexVariable) return index;
    if (node.type === "ObjectExpression") {
      const result2 = /* @__PURE__ */ Object.create(null);
      for (const property of node.properties) {
        if (property.type !== "ObjectProperty" || property.computed) return void 0;
        const key = property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : null;
        if (key === null || key === "__proto__") return void 0;
        const item = evaluate(property.value, value, index);
        if (item === void 0 || item !== null && typeof item === "object") return void 0;
        result2[key] = item;
      }
      return result2;
    }
    if (node.type === "MemberExpression" && !node.computed && node.object.type === "Identifier" && node.object.name === variable && node.property.type === "Identifier" && value !== null && typeof value === "object" && Object.hasOwn(value, node.property.name))
      return value[node.property.name];
    if (node.type === "UnaryExpression" && (node.operator === "+" || node.operator === "-")) {
      const operand = evaluate(node.argument, value, index);
      return typeof operand === "number" ? node.operator === "-" ? -operand : operand : void 0;
    }
    if (node.type === "BinaryExpression" && node.operator === "+") {
      const left = evaluate(node.left, value, index);
      const right = evaluate(node.right, value, index);
      if (left === void 0 || right === void 0 || left !== null && typeof left === "object" || right !== null && typeof right === "object")
        return void 0;
      return typeof left === "string" || typeof right === "string" ? String(left) + String(right) : Number(left) + Number(right);
    }
    if (node.type === "TemplateLiteral") {
      let result2 = node.quasis[0]?.value.cooked ?? "";
      for (let i = 0; i < node.expressions.length; i++) {
        const expression = node.expressions[i];
        const part = expression && evaluate(expression, value, index);
        if (part === void 0 || part !== null && typeof part === "object") return void 0;
        result2 += String(part) + (node.quasis[i + 1]?.value.cooked ?? "");
      }
      return result2;
    }
    return void 0;
  };
  const result = [];
  for (const [index, row] of rows.elements.entries()) {
    if (!row && skipsHoles) continue;
    if (!row || row.type === "SpreadElement") return null;
    const value = evaluate(row, void 0, index);
    const name = evaluate(title, value, index);
    result.push({
      title: name === void 0 || name !== null && typeof name === "object" ? null : String(name),
      value: value === void 0 ? null : JSON.stringify(value),
      index
    });
  }
  return result;
}
function parameterizedRows(registration, constants, mutations, scopes) {
  const title = registration.arguments[0];
  if (title?.type !== "StringLiteral") return null;
  let callee = registration.callee;
  let table;
  let tagged;
  let method;
  while (callee.type === "CallExpression" || callee.type === "MemberExpression" || callee.type === "TaggedTemplateExpression") {
    if (callee.type === "TaggedTemplateExpression" && callee.tag.type === "MemberExpression" && !callee.tag.computed && callee.tag.property.type === "Identifier" && (callee.tag.property.name === "each" || callee.tag.property.name === "for")) {
      tagged = callee.quasi;
      method = callee.tag.property.name;
      break;
    }
    if (callee.type === "CallExpression" && callee.callee.type === "MemberExpression" && !callee.callee.computed && callee.callee.property.type === "Identifier" && (callee.callee.property.name === "each" || callee.callee.property.name === "for")) {
      table = callee.arguments[0];
      method = callee.callee.property.name;
      break;
    }
    callee = callee.type === "CallExpression" ? callee.callee : callee.type === "TaggedTemplateExpression" ? callee.tag : callee.object;
  }
  table = stripType(table) ?? void 0;
  if (table?.type === "Identifier") {
    if (mutations.get(table.name)?.length) return null;
    const value = constants.get(table.name);
    if (!value || !inScope(value, table, scopes)) return null;
    table = stripType(value) ?? void 0;
  }
  if (!tagged && table?.type !== "ArrayExpression") return null;
  const literal = (node) => {
    if (!node) return void 0;
    if (node.type === "StringLiteral" || node.type === "NumericLiteral" || node.type === "BooleanLiteral")
      return node.value;
    if (node.type === "NullLiteral") return null;
    if (node.type === "UnaryExpression" && (node.operator === "-" || node.operator === "+") && node.argument.type === "NumericLiteral") {
      return node.operator === "-" ? -node.argument.value : node.argument.value;
    }
    if (node.type === "ArrayExpression") {
      const items = node.elements.map(literal);
      return items.every((item) => item !== void 0) ? items : void 0;
    }
    if (node.type === "ObjectExpression") {
      const object = /* @__PURE__ */ Object.create(null);
      for (const property of node.properties) {
        if (property.type !== "ObjectProperty" || property.computed) return void 0;
        const key = property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : null;
        const value = literal(property.value);
        if (key === null || key === "__proto__" || value === void 0) return void 0;
        object[key] = value;
      }
      return object;
    }
    return void 0;
  };
  const unsupportedTitle = /%(?![sidfjo#$])/.test(title.value);
  const rowValues = [];
  if (tagged) {
    const header = tagged.quasis.map((item) => item.value.cooked ?? item.value.raw).join("").trim().replace(/ /g, "").split("\n")[0]?.split("|");
    if (!header?.length || header.some(
      (key) => !/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(key) || key === "__proto__"
    ) || tagged.expressions.length % header.length !== 0)
      return null;
    for (let i = 0; i < tagged.expressions.length; i += header.length) {
      const value = /* @__PURE__ */ Object.create(null);
      for (const [offset, key] of header.entries()) {
        const expression = tagged.expressions[i + offset];
        const item = expression ? literal(expression) : void 0;
        if (item === void 0) return null;
        value[key] = item;
      }
      rowValues.push(value);
    }
  } else if (table?.type === "ArrayExpression") {
    for (const row of table.elements) {
      if (!row || row.type === "SpreadElement") return null;
      const value = literal(row);
      if (value === void 0) return null;
      rowValues.push(value);
    }
  }
  const identity = (value) => {
    if (value === null) return ["null"];
    if (Array.isArray(value)) return ["array", value.map(identity)];
    if (typeof value === "object") {
      return ["object", Object.entries(value).map(([key, item]) => [key, identity(item)])];
    }
    if (typeof value === "number") {
      return ["number", Object.is(value, -0) ? "-0" : String(value)];
    }
    return [typeof value, value];
  };
  const spreadEach = method === "each" && rowValues.every(Array.isArray);
  const result = [];
  for (const [index, value] of rowValues.entries()) {
    const values = Array.isArray(value) ? value : [value];
    let position = 0;
    let missing = false;
    const name = title.value.replace(
      /%([sidfjo#$])|\$([\p{ID_Continue}.$]+)/gu,
      (match, token, path) => {
        if (path) {
          const keys = path.split(".");
          const first = keys.shift();
          let entry = /^\d+$/.test(first) ? values[Number(first)] : value !== null && typeof value === "object" && !Array.isArray(value) ? value[first] : void 0;
          if (entry === void 0 && !/^\d+$/.test(first) && (value === null || typeof value !== "object"))
            return match;
          for (const key of keys) {
            if (entry === null || typeof entry !== "object" || !Object.hasOwn(entry, key)) {
              entry = void 0;
              break;
            }
            entry = entry[key];
          }
          if (entry === void 0 || entry !== null && typeof entry === "object" || typeof entry === "string" && entry.length > 40) {
            missing = true;
            return "";
          }
          return String(entry);
        }
        if (token === "#") return String(index);
        if (token === "$") return String(index + 1);
        const item = values[position++];
        if (item === void 0 || item !== null && typeof item === "object" || token === "o" && typeof item === "string" && item.length > 38 || token === "f" && Object.is(item, -0)) {
          missing = true;
          return "";
        }
        if (token === "j") return JSON.stringify(item);
        if (token === "o") return typeof item === "string" ? `'${item}'` : format("%o", item);
        return format(`%${token}`, item);
      }
    );
    result.push({
      title: unsupportedTitle || missing ? null : name,
      value: JSON.stringify(identity(spreadEach ? values : [value])),
      index
    });
  }
  return result;
}
function looseLiteralEqual(left, right) {
  if (typeof left === typeof right) return left === right;
  if (left == null || right == null) return left == null && right == null;
  if (typeof left === "boolean") return looseLiteralEqual(Number(left), right);
  if (typeof right === "boolean") return looseLiteralEqual(left, Number(right));
  if (typeof left === "number" && typeof right === "string") return left === Number(right);
  if (typeof left === "string" && typeof right === "number") return Number(left) === right;
  if (typeof left === "string" && typeof right === "bigint") return looseLiteralEqual(right, left);
  if (typeof left === "bigint" && typeof right === "string") {
    try {
      return left === BigInt(right);
    } catch {
      return false;
    }
  }
  if (typeof left === "number" && typeof right === "bigint") return looseLiteralEqual(right, left);
  if (typeof left === "bigint" && typeof right === "number")
    return Number.isInteger(right) && left === BigInt(right);
  return false;
}
function literalValue(node) {
  if (node.type === "BooleanLiteral" || node.type === "NumericLiteral" || node.type === "StringLiteral")
    return { value: node.value };
  if (node.type === "NullLiteral") return { value: null };
  if (node.type === "BigIntLiteral") return { value: BigInt(node.value) };
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    const value = node.quasis[0]?.value.cooked;
    return value == null ? null : { value };
  }
  if (node.type === "UnaryExpression") {
    const argument = literalValue(node.argument);
    if (!argument) return null;
    if (node.operator === "!") return { value: !argument.value };
    if (node.operator === "void") return { value: void 0 };
    if (node.operator === "-" && typeof argument.value === "number")
      return { value: -argument.value };
    if (node.operator === "-" && typeof argument.value === "bigint")
      return { value: -argument.value };
    if (node.operator === "+" && typeof argument.value === "number") return argument;
  }
  if (node.type === "BinaryExpression") {
    const left = literalValue(node.left);
    const right = literalValue(node.right);
    if (!left || !right) return null;
    if (node.operator === "===") return { value: left.value === right.value };
    if (node.operator === "!==") return { value: left.value !== right.value };
    if (node.operator === "==") return { value: looseLiteralEqual(left.value, right.value) };
    if (node.operator === "!=") return { value: !looseLiteralEqual(left.value, right.value) };
    const a = left.value === null ? 0 : left.value === void 0 ? NaN : left.value;
    const b = right.value === null ? 0 : right.value === void 0 ? NaN : right.value;
    if (node.operator === "<") return { value: a < b };
    if (node.operator === "<=") return { value: a <= b };
    if (node.operator === ">") return { value: a > b };
    if (node.operator === ">=") return { value: a >= b };
  }
  return null;
}
function literalTruthiness(node) {
  const result = literalValue(node);
  return result ? Boolean(result.value) : null;
}
function titleText(node, text) {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? text(node);
  }
  return text(node);
}
function measure(body, context, parameters, contextIndex, fileBindings, importedHelpers, localBindings, pureHelpers, functions, constants, mutations, scopes, tokens, virtual = false, customAssertions = false, declarations = /* @__PURE__ */ new Map(), errorClasses = /* @__PURE__ */ new Map(), mutable = /* @__PURE__ */ new Set(), dynamicScope = false, trustedExpect = false, completionBindings = /* @__PURE__ */ new Set(), vitestContext = false) {
  const counts = {
    assertions: 0,
    strict: 0,
    loose: 0,
    unverified: /* @__PURE__ */ new Set(),
    imports: /* @__PURE__ */ new Map(),
    indirect: false,
    proofTokens: tokens.filter(
      (token) => token.start >= (body.start ?? Infinity) && token.end <= (body.end ?? -Infinity)
    ),
    proofBody: body,
    proofContext: null,
    lossContext: null,
    proofWrites: false,
    lossMatchers: [],
    lossSafe: trustedExpect,
    opaqueMatchers: [],
    matchers: []
  };
  const canonical = (item, expectation, omitThrowArgument = false) => JSON.stringify(item, function(key, value) {
    if (key === "start" || key === "end" || SKIPPED_KEYS.has(key)) return void 0;
    if (typeof value === "bigint") return ["<bigint>", value.toString()];
    if (key === "arguments" && this === item && omitThrowArgument) return [];
    if (key === "arguments" && this === expectation && value.length === 2) return [value[0]];
    if (key === "callee" && this === expectation) {
      const modifier = memberPath(value)?.at(-1);
      return modifier === "soft" || modifier === "poll" ? `<expect>.${modifier}` : "<expect>";
    }
    return value;
  });
  const booleanAssertion = (target, value, expectation) => {
    const modifier = memberPath(expectation.callee)?.at(-1);
    return JSON.stringify([
      "boolean assertion",
      canonical(target),
      value,
      modifier === "soft" || modifier === "poll" ? modifier : null
    ]);
  };
  const parents = /* @__PURE__ */ new WeakMap();
  const recordParents = (node) => {
    for (const child of children(node)) {
      parents.set(child, node);
      recordParents(child);
    }
  };
  recordParents(body);
  const assertionContext = (node, knownSynchronous = false) => {
    const parts = [];
    const synchronous = knownSynchronous || !customAssertions && node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && node.callee.object.type === "CallExpression" && isExpectCall(node.callee.object, bindings) && !["soft", "poll"].includes(memberPath(node.callee.object.callee)?.at(-1) ?? "") && SYNCHRONOUS_MATCHERS.has(node.callee.property.name);
    let child = node;
    while (child !== body) {
      const parent = parents.get(child);
      if (!parent) break;
      if (parent.type !== "BlockStatement" && !(synchronous && parent.type === "ExpressionStatement" && child === node))
        parts.push(proofShape(parent, /* @__PURE__ */ new Set([child])));
      child = parent;
    }
    return JSON.stringify(parts);
  };
  const assertionSignature = (node, signature, knownSynchronous = false) => JSON.stringify([signature, assertionContext(node, knownSynchronous)]);
  const literalMessage = (node) => node?.type === "StringLiteral" || node?.type === "TemplateLiteral" && node.expressions.length === 0;
  const expectArguments = (node) => node.arguments.length === 1 || node.arguments.length === 2 && literalMessage(node.arguments[1]);
  const subjectText = (expectation) => {
    const start = expectation.start;
    const end = expectation.end;
    const calleeEnd = expectation.callee.end;
    if (start == null || end == null || calleeEnd == null) return null;
    const parts = counts.proofTokens.filter((token) => token.start >= start && token.end <= end);
    const open = parts.findIndex((token) => token.start >= calleeEnd && token.text === "(");
    if (open < 0 || parts.at(-1)?.text !== ")") return null;
    const secondStart = expectation.arguments[1]?.start;
    let close = secondStart == null ? parts.length - 1 : parts.findIndex((token) => token.start >= secondStart);
    if (close < 0) return null;
    if (parts[close - 1]?.text === ",") close--;
    return JSON.stringify(parts.slice(open + 1, close).map((token) => token.text));
  };
  const bindings = {
    expect: new Set(fileBindings.expect),
    assert: fileBindings.assert,
    nodeAssert: fileBindings.nodeAssert,
    assertFunctions: fileBindings.assertFunctions
  };
  const parameter = parameters[contextIndex];
  if (context) bindings.expect.add(`${context}.expect`);
  const contextExpect = /* @__PURE__ */ new Set();
  const locallyRebound = (node, name) => {
    if (node.type === "VariableDeclarator" && parameterNames(node.id).includes(name)) return true;
    if ((node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") && ("id" in node && node.id?.name === name || node.params.some((param) => parameterNames(param).includes(name))))
      return true;
    if (node.type === "CatchClause" && node.param && parameterNames(node.param).includes(name))
      return true;
    return [...children(node)].some((child) => locallyRebound(child, name));
  };
  if (vitestContext && context && !mutable.has(context) && !locallyRebound(body, context)) {
    contextExpect.add(`${context}.expect`);
  }
  if (parameter?.type === "ObjectPattern") {
    for (const property of parameter.properties) {
      if (property.type === "ObjectProperty" && property.key.type === "Identifier" && property.key.name === "expect" && property.value.type === "Identifier") {
        bindings.expect.add(property.value.name);
        if (vitestContext && !mutable.has(property.value.name) && !locallyRebound(body, property.value.name))
          contextExpect.add(property.value.name);
      }
    }
  }
  counts.lossSafe ||= contextExpect.size > 0;
  const throwExpectation = (node) => {
    if (node.callee.type !== "MemberExpression" && node.callee.type !== "OptionalMemberExpression" || node.callee.computed || node.callee.property.type !== "Identifier" || !THROW_MATCHERS.has(node.callee.property.name))
      return null;
    if (node.arguments.length === 0) return "any";
    if (node.arguments.length !== 1) return "unknown";
    if (customAssertions || dynamicScope) return "unknown";
    const argument = node.arguments[0];
    if (!argument) return "unknown";
    if (argument.type === "Identifier" && argument.name === "undefined" && !declarations.has("undefined"))
      return "any";
    const literal = literalValue(argument);
    if (literal && literal.value === void 0) return "any";
    if (literal && typeof literal.value === "string" && literal.value.length > 0)
      return "specific";
    if (argument.type === "RegExpLiteral" && /^[a-zA-Z0-9 _-]+$/.test(argument.pattern))
      return "specific";
    const builtin = (name) => BUILTIN_ERROR_CLASSES.has(name) && !declarations.has(name) && !mutable.has(name) && !mutations.has(name) && !["globalThis", "global", "window", "self"].some((root) => mutations.has(root));
    const knownClass = (name) => {
      const definition = errorClasses.get(name);
      return definition !== void 0 && declarations.get(name) === 1 && !mutations.has(name) && !definition.decorators?.length && (!definition.superClass || definition.superClass.type === "Identifier" && builtin(definition.superClass.name)) && !definition.body.body.some(
        (member) => member.type === "StaticBlock" || "static" in member && member.static && "computed" in member && member.computed
      );
    };
    if (argument.type === "Identifier" && !mutable.has(argument.name) && (builtin(argument.name) || knownClass(argument.name)))
      return "specific";
    if (argument.type === "NewExpression" && argument.callee.type === "Identifier" && builtin(argument.callee.name) && argument.arguments.every((value) => literalValue(value) !== null))
      return "specific";
    return "unknown";
  };
  const active = /* @__PURE__ */ new Set();
  const terminalReturns = /* @__PURE__ */ new WeakSet();
  const recordTerminalReturn = (functionBody) => {
    if (functionBody.type !== "BlockStatement") return;
    const last = functionBody.body.at(-1);
    if (last?.type === "ReturnStatement") terminalReturns.add(last);
  };
  recordTerminalReturn(body);
  const shadowed = new Set(parameters.flatMap(parameterNames));
  const nearestBinding = (name, use) => (localBindings.get(name) ?? []).filter(
    ({ scope }) => scope.start != null && scope.end != null && use.start != null && use.end != null && scope.start <= use.start && use.end <= scope.end
  ).sort(
    (a, b) => (a.scope.end ?? 0) - (a.scope.start ?? 0) - ((b.scope.end ?? 0) - (b.scope.start ?? 0))
  )[0];
  const importedBinding = (name, use) => {
    if (!name || shadowed.has(name)) return void 0;
    const local = nearestBinding(name, use);
    if (!local) return importedHelpers.get(name);
    const { source, initializer } = local;
    const root = source?.[0];
    if (!source || source.length > 2 || !root || shadowed.has(root) || !initializer || (initializer.end ?? Infinity) > (use.start ?? -Infinity))
      return void 0;
    if (nearestBinding(root, initializer)) return void 0;
    const fn = functions.get(root);
    if (functions.has(root) && (!fn || inScope(fn, initializer, scopes))) return void 0;
    const binding = importedHelpers.get(root);
    return binding && source.length > 1 ? JSON.stringify([binding, source[1]]) : binding;
  };
  const primitive = (argument) => argument.type === "StringLiteral" || argument.type === "NumericLiteral" || argument.type === "BooleanLiteral" || argument.type === "BigIntLiteral" || argument.type === "NullLiteral" || argument.type === "UnaryExpression" && (argument.operator === "+" || argument.operator === "-") && (argument.argument.type === "NumericLiteral" || argument.argument.type === "BigIntLiteral");
  const containsObject = (argument) => argument.type === "ObjectExpression" || argument.type === "ArrayExpression" && argument.elements.some((item) => item !== null && containsObject(item));
  const visitFunction = (fn) => {
    counts.indirect = true;
    if (active.has(fn)) {
      counts.unverified.add("recursive callback");
      return;
    }
    active.add(fn);
    recordTerminalReturn(fn.body);
    const added = fn.params.flatMap(parameterNames).filter((name) => !shadowed.has(name));
    for (const name of added) shadowed.add(name);
    visit(fn.body, fn);
    for (const name of added) shadowed.delete(name);
    active.delete(fn);
  };
  const visit = (node, parent) => {
    if (node.type === "AssignmentExpression" || node.type === "UpdateExpression" || node.type === "WithStatement" || node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "eval")
      counts.proofWrites = true;
    if (node.type === "IfStatement" || node.type === "ConditionalExpression" || node.type === "LogicalExpression" || node.type === "SwitchStatement" || node.type === "TryStatement" || node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "WhileStatement" || node.type === "DoWhileStatement" || node.type === "ReturnStatement" && !terminalReturns.has(node) || node.type === "ThrowStatement")
      counts.indirect = true;
    if (virtual && (node.type === "IfStatement" || node.type === "ConditionalExpression" || node.type === "LogicalExpression" || node.type === "SwitchStatement" || node.type === "TryStatement" || node.type === "ForStatement" || node.type === "ForOfStatement" || node.type === "ForInStatement" || node.type === "WhileStatement" || node.type === "DoWhileStatement" || node.type === "ReturnStatement" && !terminalReturns.has(node) || node.type === "ThrowStatement")) {
      counts.unverified.add("generated callback control flow");
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const throwState = throwExpectation(node);
      countCall(node, context, bindings, counts, throwState);
      if (active.size === 0 && isExpectCall(node, bindings) && !expectArguments(node))
        counts.unverified.add("assertion message or subject");
      if (active.size === 0 && node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && node.callee.object.type === "CallExpression" && node.callee.object.callee.type === "Identifier" && node.callee.object.callee.name === "expect" && bindings.expect.has("expect") && !shadowed.has("expect") && !constants.has("expect") && !functions.has("expect") && expectArguments(node.callee.object)) {
        const target = node.callee.object.arguments[0];
        const expected = node.arguments[0] ? literalValue(node.arguments[0]) : null;
        if (target) {
          counts.matchers.push({
            target: canonical(target),
            signature: assertionSignature(
              node,
              node.callee.property.name === "toBe" && node.arguments.length === 1 && node.arguments[0]?.type === "BooleanLiteral" ? booleanAssertion(target, node.arguments[0].value, node.callee.object) : canonical(node, node.callee.object, throwState === "any")
            ),
            context: assertionContext(node),
            subjectText: subjectText(node.callee.object),
            node,
            name: node.callee.property.name,
            arguments: node.arguments.length,
            expected: node.arguments[0] && (staticValue(node.arguments[0]) !== null || expected !== null) ? canonical(node.arguments[0]) : null,
            primitive: expected !== null,
            objectExpected: node.arguments[0] ? containsObject(node.arguments[0]) : false,
            positiveInteger: expected !== null && typeof expected.value === "number" && Number.isSafeInteger(expected.value) && expected.value > 0,
            defined: expected !== null && expected.value !== void 0 || node.arguments[0]?.type === "ObjectExpression" || node.arguments[0]?.type === "ArrayExpression",
            truthy: expected !== null ? Boolean(expected.value) : node.arguments[0]?.type === "ObjectExpression" || node.arguments[0]?.type === "ArrayExpression" ? true : null,
            throwExpectation: throwState
          });
        }
      }
      if (active.size === 0 && (node.callee.type === "MemberExpression" || node.callee.type === "OptionalMemberExpression")) {
        let root2 = node.callee.object;
        while (root2.type === "MemberExpression" || root2.type === "OptionalMemberExpression")
          root2 = root2.object;
        if ((root2.type === "CallExpression" || root2.type === "OptionalCallExpression") && isExpectCall(root2, bindings) && expectArguments(root2) && (node.callee.object !== root2 || root2.callee.type !== "Identifier" || root2.callee.name !== "expect" || node.callee.computed || node.type === "OptionalCallExpression" || node.callee.type === "OptionalMemberExpression")) {
          const target = root2.arguments[0];
          if (target) {
            const directBoolean = node.callee.object === root2 && !node.callee.computed && node.callee.property.type === "Identifier" && node.callee.property.name === "toBe" && node.arguments.length === 1 && node.arguments[0]?.type === "BooleanLiteral";
            counts.opaqueMatchers.push({
              target: canonical(target),
              node,
              signature: assertionSignature(
                node,
                directBoolean && node.arguments[0]?.type === "BooleanLiteral" ? booleanAssertion(target, node.arguments[0].value, root2) : canonical(node, root2, throwState === "any")
              )
            });
          }
        }
      }
      const assertionPath = memberPath(node.callee);
      const assertionName = assertionPath?.join(".");
      if (active.size === 0 && assertionName && node.arguments[0] && ([...bindings.assert].some(
        (name) => assertionName === name || assertionName.startsWith(`${name}.`)
      ) || bindings.assertFunctions.has(assertionName) || context !== null && assertionPath?.[0] === context && CONTEXT_ASSERTIONS.has(assertionPath[1] ?? ""))) {
        const method = bindings.assertFunctions.get(assertionName) ?? (assertionPath?.length === 2 && bindings.nodeAssert.has(assertionPath[0] ?? "") ? assertionPath[1] : void 0);
        counts.opaqueMatchers.push({
          target: canonical(node.arguments[0]),
          node,
          signature: assertionSignature(
            node,
            method && ["strictEqual", "notStrictEqual"].includes(method) ? JSON.stringify(["node:assert", method, node.arguments.map((arg) => canonical(arg))]) : canonical(node)
          )
        });
      }
      const root = memberPath(node.callee)?.[0];
      if (root && root !== "expect" && (constants.has(root) || functions.has(root))) {
        counts.indirect = true;
      }
      const imported = importedBinding(root, node.callee);
      if (root && imported) counts.imports.set(root, imported);
      for (const argument of node.arguments) {
        const name = memberPath(argument)?.[0];
        const binding = importedBinding(name, argument);
        if (name && binding) counts.imports.set(name, binding);
      }
      if (root && importedHelpers.has(root) && !(node.callee.type === "Identifier" && pureHelpers.has(root) && !shadowed.has(root) && node.arguments.every(primitive))) {
        counts.unverified.add(
          node === body || parent?.type === "ExpressionStatement" || parent?.type === "AwaitExpression" ? "imported assertion helper" : "imported value helper"
        );
      }
      if (node.callee.type === "Identifier") {
        const name = node.callee.name;
        if (functions.has(name) || constants.has(name)) {
          const helper = resolveValue(
            node.callee,
            functions,
            constants,
            /* @__PURE__ */ new Set(),
            shadowed,
            scopes
          );
          if (helper.kind === "function") visitFunction(helper.fn);
          else if (helper.kind === "unknown") counts.unverified.add("assertion helper");
        }
      }
      if (node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && CALLBACK_METHODS.has(node.callee.property.name)) {
        const receiver = node.callee.object.type === "Identifier" && shadowed.has(node.callee.object.name) ? { rows: null, signature: null } : tableRows(
          node.callee.object,
          constants,
          mutations,
          node.start ?? 0,
          shadowed,
          /* @__PURE__ */ new Set(),
          scopes
        );
        const argument = node.arguments[0];
        if (receiver.rows === null) counts.unverified.add("array callback receiver");
        if (receiver.rows !== 0 && argument) {
          const callback = argument.type === "Identifier" && shadowed.has(argument.name) ? { kind: "unknown" } : resolveValue(argument, functions, constants, /* @__PURE__ */ new Set(), shadowed, scopes);
          if (callback.kind === "function" && receiver.rows !== null) {
            visitFunction(callback.fn);
          } else if (callback.kind !== "function") {
            counts.unverified.add("array callback");
          }
        }
      }
      if (node.callee.type === "ArrowFunctionExpression" || node.callee.type === "FunctionExpression") {
        visitFunction(node.callee);
      }
    } else if ((node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && node.property.type === "Identifier" && CHAI_TERMINALS.has(node.property.name) && isExpectChain(node.object, bindings)) {
      counts.assertions++;
      let root = node.object;
      while (root.type === "MemberExpression" || root.type === "OptionalMemberExpression")
        root = root.object;
      if ((root.type === "CallExpression" || root.type === "OptionalCallExpression") && expectArguments(root) && root.arguments[0]) {
        const be = node.object;
        const to = be.type === "MemberExpression" && !be.computed && be.property.type === "Identifier" && be.property.name === "be" ? be.object : null;
        const exactBoolean = (node.property.name === "true" || node.property.name === "false") && to?.type === "MemberExpression" && !to.computed && to.property.type === "Identifier" && to.property.name === "to" && to.object === root;
        counts.opaqueMatchers.push({
          target: canonical(root.arguments[0]),
          node,
          chaiBoolean: exactBoolean,
          signature: assertionSignature(
            node,
            exactBoolean ? booleanAssertion(root.arguments[0], node.property.name === "true", root) : canonical(node, root),
            exactBoolean
          )
        });
      }
    }
    if (node !== body && (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression"))
      return;
    for (const child of children(node)) visit(child, node);
  };
  visit(body);
  const completionCallbacks = /* @__PURE__ */ new Set();
  const collectLossMatchers = (node, parent) => {
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression" || node.type === "ObjectMethod" || node.type === "ClassMethod" || node.type === "ClassPrivateMethod") {
      if (!completionCallbacks.has(node)) {
        counts.lossSafe = false;
        return;
      }
    }
    if (node.type === "CallExpression") {
      const callback = node.arguments[0];
      if (node.callee.type === "Identifier" && completionBindings.has(node.callee.name) && (node === body || parent?.type === "ExpressionStatement" && parents.get(parent) === body) && node.arguments.length === 1 && (callback?.type === "ArrowFunctionExpression" || callback?.type === "FunctionExpression") && !callback.async && !("generator" in callback && callback.generator) && callback.params.length === 0) {
        completionCallbacks.add(callback);
      }
      if (node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.type === "Identifier" && LOSS_MATCHERS.has(node.callee.property.name)) {
        let target = node.callee.object;
        if (target.type === "MemberExpression" && !target.computed && target.property.type === "Identifier" && target.property.name === "not")
          target = target.object;
        if (target.type === "CallExpression" && bindings.expect.has(memberPath(target.callee)?.join(".") ?? "") && (target.callee.type === "Identifier" && target.callee.name === "expect" && trustedExpect && !shadowed.has("expect") || contextExpect.has(memberPath(target.callee)?.join(".") ?? "")) && expectArguments(target)) {
          if (parent?.type === "ExpressionStatement" && parent.expression === node)
            counts.lossMatchers.push(parent);
          else if (node === body || parent?.type === "ArrowFunctionExpression" && parent.body === node && completionCallbacks.has(parent))
            counts.lossMatchers.push(node);
        }
      }
    }
    for (const child of children(node)) collectLossMatchers(child, node);
  };
  collectLossMatchers(body);
  return counts;
}
function countCall(call, context, bindings, counts, throwExpectation) {
  const path = memberPath(call.callee);
  const fullPath = path?.join(".");
  if (fullPath && ([...bindings.assert].some((name) => fullPath === name || fullPath.startsWith(`${name}.`)) || bindings.assertFunctions.has(fullPath)))
    counts.assertions++;
  else if (context !== null && path?.[0] === context && CONTEXT_ASSERTIONS.has(path[1] ?? "")) {
    counts.assertions++;
  } else if (path && (path.at(-1) === "anything" || path.at(-1) === "any") && bindings.expect.has(path.slice(0, -1).join("."))) {
    counts.loose++;
  }
  const { callee } = call;
  if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return;
  if (callee.property.type !== "Identifier" || !isExpectChain(callee.object, bindings)) return;
  counts.assertions++;
  const matcher = callee.property.name;
  const throws = THROW_MATCHERS.has(matcher);
  if (STRICT_MATCHERS.has(matcher) || throws && throwExpectation !== "any") counts.strict++;
  else if (LOOSE_MATCHERS.has(matcher) || throws) counts.loose++;
}
function isExpectCall(node, bindings) {
  if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return false;
  const path = memberPath(node.callee);
  if (!path) return false;
  if (bindings.expect.has(path.join("."))) return true;
  return (path.at(-1) === "soft" || path.at(-1) === "poll") && bindings.expect.has(path.slice(0, -1).join("."));
}
function isExpectChain(node, bindings) {
  let current = node;
  while (current.type === "MemberExpression" || current.type === "OptionalMemberExpression") {
    current = current.object;
  }
  return isExpectCall(current, bindings);
}
function memberPath(node) {
  const names = [];
  let current = node;
  while (current.type === "MemberExpression" || current.type === "OptionalMemberExpression") {
    if (current.computed && current.property.type === "StringLiteral") {
      names.unshift(current.property.value);
    } else if (!current.computed && current.property.type === "Identifier") {
      names.unshift(current.property.name);
    } else return void 0;
    current = current.object;
  }
  if (current.type !== "Identifier") return void 0;
  names.unshift(current.name);
  return names;
}
function* children(node) {
  for (const [key, value] of Object.entries(node)) {
    if (SKIPPED_KEYS.has(key) || value === null || typeof value !== "object") continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === "object" && typeof item.type === "string") {
        yield item;
      }
    }
  }
}

export {
  parse,
  parseExpression,
  jsWeakening,
  analyzeJsTests,
  scanCensusFacts
};
