"""Extract pytest/unittest test facts from Python sources for sniff's weakening rules.

Reads {"files": [{"key": str, "source": str, "classes": [str], "functions": [str]}]} as JSON on stdin and writes
{"files": [{"key": str, "tests": [...]} | {"key": str, "error": str}]} to stdout.
Given {"configs": {side: {filename: text}}} instead, it writes {side: discovery} with the pytest
python_files, python_classes, python_functions and testpaths each side's first matching config sets.
Stdlib only; run as "python3 -I sniff_pyscan.py" on Python 3.10 or newer.
"""

import ast
import configparser
import fnmatch
import hashlib
import json
import re
import shlex
import sys
import warnings

try:
    import tomllib
except ImportError:
    try:
        import tomli as tomllib
    except ImportError:
        tomllib = None

SKIP_MARKS = {"skip", "skipif", "xfail", "skipIf", "skipUnless", "expectedFailure"}
CONDITION_FIRST = {"xfail", "skipIf", "skipUnless"}
SKIP_CALLS = {"pytest.skip", "pytest.xfail", "skipTest"}
STRICT_OPS = (ast.Eq, ast.NotEq, ast.In, ast.NotIn)
STRICT_METHODS = {
    "assertEqual",
    "assertNotEqual",
    "assertIn",
    "assertNotIn",
    "assertAlmostEqual",
    "assertNotAlmostEqual",
    "assertCountEqual",
    "assertDictEqual",
    "assertListEqual",
    "assertMultiLineEqual",
    "assertSequenceEqual",
    "assertSetEqual",
    "assertTupleEqual",
    "assertRaisesRegex",
    "assertWarnsRegex",
}
LOOSE_METHODS = {"assertTrue", "assertFalse", "assertIsNotNone"}
RAISES = {"pytest.raises", "pytest.warns", "pytest.deprecated_call"}
BROAD_EXCEPTIONS = {"Exception", "BaseException"}
PURE_BUILTINS = {"int", "float", "str", "bool", "bytes", "len", "abs", "round", "sum", "min", "max", "all", "any"}


def dotted(node):
    if isinstance(node, ast.Call):
        node = node.func
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id)
    return ".".join(reversed(parts))


def mark_name(node):
    if not isinstance(node, (ast.Attribute, ast.Name)):
        return None
    name = dotted(node)
    last = name.rsplit(".", 1)[-1]
    parent = name.rsplit(".", 2)[-2] if name.count(".") else ""
    if last in SKIP_MARKS and (parent in ("mark", "unittest") or name == last):
        return name
    return None


def mark_conditions(call, name):
    last = name.rsplit(".", 1)[-1]
    if last == "skipif":
        conditions = list(call.args)
    elif last in CONDITION_FIRST:
        conditions = call.args[:1]
    else:
        conditions = []
    return conditions + [k.value for k in call.keywords if k.arg == "condition"]


def is_active(name, conditions):
    literals = [c.value for c in conditions if isinstance(c, ast.Constant)]
    if len(literals) < len(conditions) or any(isinstance(v, (str, bytes)) for v in literals):
        return True
    if name.endswith("skipUnless"):
        return not all(literals)
    return any(literals)


def skip_marks(nodes):
    marks = []
    stack = list(nodes)
    while stack:
        node = stack.pop()
        if is_parametrize(node):
            continue
        if isinstance(node, ast.Call) and mark_name(node.func):
            name = mark_name(node.func)
            conditions = mark_conditions(node, name)
            if conditions and not is_active(name, conditions):
                continue
            if conditions:
                name += "(" + ", ".join(ast.unparse(c) for c in conditions) + ")"
            marks.append(name)
            stack.extend(node.args + [k.value for k in node.keywords])
            continue
        if mark_name(node):
            marks.append(mark_name(node))
        stack.extend(ast.iter_child_nodes(node))
    return marks


def is_parametrize(node):
    return isinstance(node, ast.Call) and dotted(node.func).endswith("mark.parametrize")


def argument(call, index, keyword):
    if len(call.args) > index:
        return call.args[index]
    return next((k.value for k in call.keywords if k.arg == keyword), None)


def constant(node):
    return node.value if isinstance(node, ast.Constant) else None


def literal_list(node, names):
    if isinstance(node, ast.Name):
        node = names.get(node.id)
    return node.elts if isinstance(node, (ast.List, ast.Tuple)) else None


def literal_names(body, names):
    names = dict(names)
    for stmt in body:
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, (ast.List, ast.Tuple)):
            for target in stmt.targets:
                if isinstance(target, ast.Name):
                    names[target.id] = stmt.value
    return names


def param_groups(decorators, names):
    return [param_group(d, names) for d in decorators if is_parametrize(d)]


def argnames_key(node):
    if isinstance(constant(node), str):
        names = constant(node).split(",")
    elif isinstance(node, (ast.List, ast.Tuple)) and all(
        isinstance(constant(e), str) for e in node.elts
    ):
        names = [constant(e) for e in node.elts]
    else:
        return ast.unparse(node)
    return ",".join(name.strip() for name in names if name.strip())


def param_group(decorator, names):
    argnames = argument(decorator, 0, "argnames")
    group = argnames_key(argnames)
    values = literal_list(argument(decorator, 1, "argvalues"), names)
    if values is None:
        return {"group": group, "rows": None}
    ids = literal_list(argument(decorator, 3, "ids"), names) or []
    rows = []
    for index, value in enumerate(values):
        marks = []
        key = ast.unparse(value)
        if isinstance(value, ast.Call) and dotted(value.func) == "pytest.param":
            key = ", ".join(ast.unparse(arg) for arg in value.args)
            for keyword in value.keywords:
                if keyword.arg == "id" and isinstance(constant(keyword.value), str):
                    key = constant(keyword.value)
                elif keyword.arg == "marks":
                    marks = skip_marks([keyword.value])
        elif index < len(ids) and isinstance(constant(ids[index]), str):
            key = constant(ids[index])
        rows.append({"key": key, "skips": sorted(marks)})
    return {"group": group, "rows": rows}


def skip_calls(nodes):
    calls = []
    for root in nodes:
        for node in ast.walk(root):
            if isinstance(node, ast.Call):
                name = dotted(node)
                if name in SKIP_CALLS or name.endswith(".skipTest"):
                    calls.append(name + "()")
    return calls


def module_level_marks(body):
    marks = []
    for stmt in body:
        targets = []
        if isinstance(stmt, ast.Assign):
            targets = stmt.targets
        elif isinstance(stmt, ast.AnnAssign) and stmt.value is not None:
            targets = [stmt.target]
        if any(isinstance(t, ast.Name) and t.id == "pytestmark" for t in targets):
            marks += skip_marks([stmt.value])
    return marks


def is_broad(call):
    return bool(call.args) and dotted(call.args[0]) in BROAD_EXCEPTIONS


def assertion_counts(fn):
    total = strict = loose = 0
    for node in ast.walk(fn):
        if isinstance(node, ast.Assert):
            total += 1
            test = node.test
            if isinstance(test, ast.Compare):
                if any(isinstance(op, STRICT_OPS) for op in test.ops):
                    strict += 1
                elif all(isinstance(op, ast.IsNot) for op in test.ops) and all(
                    isinstance(c, ast.Constant) and c.value is None for c in test.comparators
                ):
                    loose += 1
            elif not isinstance(test, ast.BoolOp):
                loose += 1
        elif isinstance(node, ast.Call):
            name = dotted(node)
            last = name.rsplit(".", 1)[-1]
            if name in RAISES:
                total += 1
                if is_broad(node):
                    loose += 1
                elif node.args:
                    strict += 1
            elif last.startswith("assert") or last == "fail":
                total += 1
                if last in STRICT_METHODS:
                    strict += 1
                elif last in LOOSE_METHODS:
                    loose += 1
                elif last in ("assertRaises", "assertWarns"):
                    if is_broad(node):
                        loose += 1
                    else:
                        strict += 1
    return total, strict, loose


def matcher(test):
    if isinstance(test, ast.Compare):
        subject = test.left
        if len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq):
            expected = test.comparators[0]
            if isinstance(expected, ast.Constant) and expected.value is not None:
                if not boolean_expression(subject):
                    return subject, "equal_truthy" if bool(expected.value) else "equal_value"
        elif (
            len(test.ops) == 1
            and isinstance(test.ops[0], ast.IsNot)
            and isinstance(test.comparators[0], ast.Constant)
            and test.comparators[0].value is None
        ):
            return subject, "not_none"
        return subject, "other"
    if isinstance(test, ast.UnaryOp) and isinstance(test.op, ast.Not):
        return test.operand, "other"
    if isinstance(test, ast.BoolOp) or boolean_expression(test):
        return test, "other"
    return test, "truthy"


def boolean_expression(node):
    return isinstance(node, (ast.Compare, ast.BoolOp)) or (
        isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not)
    ) or (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "bool")


def method_matcher(call):
    if not (
        isinstance(call.func, ast.Attribute)
        and isinstance(call.func.value, ast.Name)
        and call.func.value.id == "self"
        and call.func.attr.startswith("assert")
        and call.args
    ):
        return None
    subject = call.args[0]
    name = call.func.attr
    plain = not any(isinstance(arg, ast.Starred) for arg in call.args) and all(
        keyword.arg == "msg" for keyword in call.keywords
    )
    if plain and not boolean_expression(subject):
        if name == "assertEqual" and len(call.args) in (2, 3):
            expected = call.args[1]
            if isinstance(expected, ast.Constant) and bool(expected.value):
                return subject, "method_equal_truthy"
        if name == "assertTrue" and len(call.args) in (1, 2):
            return subject, "method_truthy"
    return subject, "other"


class AssertionSlot(ast.stmt):
    _fields = ("family", "subject")

    def __init__(self, family, subject):
        self.family = family
        self.subject = subject


def module_evidence(tree, tests):
    dynamic = any(
        isinstance(node, (ast.Global, ast.Nonlocal))
        or (isinstance(node, ast.ImportFrom) and any(alias.name == "*" for alias in node.names))
        or (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in {"exec", "eval", "globals", "locals", "vars", "setattr", "delattr"}
        )
        for node in ast.walk(tree)
    )

    bindings = {}
    owners = {}
    method_writes = set()

    def bind(name, node):
        bindings.setdefault(name, []).append(node)

    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            bind(node.id, node)
        elif isinstance(node, ast.arg):
            bind(node.arg, node)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            bind(node.name, node)
            if isinstance(node, ast.ClassDef):
                owners.update(
                    {
                        id(stmt): node
                        for stmt in node.body
                        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef))
                    }
                )
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                if alias.name != "*":
                    bind(alias.asname or alias.name.split(".")[0], node)
        elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) and node.name:
            bind(node.name, node)
        elif isinstance(node, ast.MatchMapping) and node.rest:
            bind(node.rest, node)
        if isinstance(node, ast.Attribute) and isinstance(node.ctx, (ast.Store, ast.Del)):
            method_writes.add(node.attr)

    constants = set()
    constant_names = set()
    for stmt in tree.body:
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant):
            constants.update(id(target) for target in stmt.targets if isinstance(target, ast.Name))
            constant_names.update(
                target.id for target in stmt.targets if isinstance(target, ast.Name)
            )
        elif isinstance(stmt, ast.AnnAssign) and isinstance(stmt.value, ast.Constant):
            constants.add(id(stmt.target))
    independent = all(
        (
            isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef))
            and not stmt.decorator_list
            and not stmt.args.defaults
            and not any(stmt.args.kw_defaults)
            and stmt.returns is None
            and not any(
                isinstance(node, ast.arg) and node.annotation for node in ast.walk(stmt.args)
            )
        )
        or (isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant))
        or (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant))
        for stmt in tree.body
    )
    module_nodes = {id(stmt) for stmt in tree.body}
    inert = {id(node) for node in tests if id(node) in module_nodes and inert_test(node)}
    impure_tests = {id(node) for node in tests if id(node) not in inert}
    setup_names = {
        "setup_module",
        "teardown_module",
        "setup_function",
        "teardown_function",
        "setup_class",
        "teardown_class",
        "setup_method",
        "teardown_method",
        "setUpModule",
        "tearDownModule",
        "setUp",
        "tearDown",
        "setUpClass",
        "tearDownClass",
    }
    ambient = False
    for stmt in tree.body:
        if isinstance(stmt, ast.Import):
            ambient |= any(alias.name not in {"os", "pytest", "unittest"} for alias in stmt.names)
        elif isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            ambient |= stmt.name in setup_names or any(
                not isinstance(decorator, ast.Attribute) or dotted(decorator) != "pytest.fixture"
                for decorator in stmt.decorator_list
            )
        elif isinstance(stmt, ast.ClassDef):
            ambient |= bool(stmt.decorator_list) or any(
                isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef))
                and child.name in setup_names
                or isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef))
                and any(
                    isinstance(decorator, ast.Call) and dotted(decorator) == "pytest.fixture"
                    for decorator in child.decorator_list
                )
                for child in stmt.body
            )
        elif isinstance(stmt, ast.Assign):
            ambient |= not isinstance(stmt.value, ast.Constant) or any(
                isinstance(target, ast.Name) and target.id == "pytest_plugins"
                for target in stmt.targets
            )
        elif not (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant)):
            ambient = True
    return {
        "dynamic": dynamic,
        "ambient": ambient,
        "bindings": bindings,
        "constants": constants,
        "constant_names": constant_names,
        "independent": independent,
        "inert": inert,
        "impure_tests": impure_tests,
        "module_nodes": module_nodes,
        "owners": owners,
        "method_writes": method_writes,
        "method_cache": {},
    }


def subject_dependencies(subject, fn, tree, evidence):
    names = {
        node.id
        for node in ast.walk(subject)
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
    }
    if not names:
        return True
    impure = evidence["impure_tests"]
    if (evidence["ambient"] or len(impure) > (1 if id(fn) in impure else 0)) and not local_subject(
        subject, fn
    ):
        return False
    bindings = evidence["bindings"]
    if evidence["dynamic"]:
        return False
    constants = set(evidence["constants"])
    for stmt in fn.body:
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant):
            constants.update(id(target) for target in stmt.targets if isinstance(target, ast.Name))
        elif isinstance(stmt, ast.AnnAssign) and isinstance(stmt.value, ast.Constant):
            constants.add(id(stmt.target))

    def safe_helper(helper, fixture=False):
        if (
            isinstance(helper, ast.AsyncFunctionDef)
            or (helper.decorator_list and not fixture)
            or helper.args.defaults
            or any(helper.args.kw_defaults)
        ):
            return False
        if any(
            isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda))
            for stmt in helper.body
            for node in ast.walk(stmt)
        ):
            return False
        local = {arg.arg for arg in ast.walk(helper.args) if isinstance(arg, ast.arg)}
        local.update(
            node.id
            for node in ast.walk(helper)
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)
        )
        for node in (node for stmt in helper.body for node in ast.walk(stmt)):
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                return False
            if (
                not isinstance(node, ast.Name)
                or not isinstance(node.ctx, ast.Load)
                or node.id in local
            ):
                continue
            found = bindings.get(node.id, [])
            if not found and node.id in PURE_BUILTINS:
                continue
            if len(found) != 1:
                return False
            binding = found[0]
            if id(binding) in evidence["constants"]:
                continue
            if (
                isinstance(binding, ast.Import)
                and binding in tree.body
                and any(
                    (alias.asname or alias.name.split(".")[0]) == node.id and alias.name == "os"
                    for alias in binding.names
                )
                and environment_only(helper, node.id)
            ):
                continue
            return False
        return True

    for name in names:
        found = bindings.get(name, [])
        if len(found) == 2:
            args = [
                node for node in found if isinstance(node, ast.arg) and node in ast.walk(fn.args)
            ]
            fixtures = [
                node for node in found if isinstance(node, ast.FunctionDef) and node in tree.body
            ]
            pytest_binding = bindings.get("pytest", [])
            if (
                len(args) == len(fixtures) == 1
                and len(pytest_binding) == 1
                and isinstance(pytest_binding[0], ast.Import)
                and any(
                    alias.name == "pytest" and alias.asname is None
                    for alias in pytest_binding[0].names
                )
                and len(fixtures[0].decorator_list) == 1
                and isinstance(fixtures[0].decorator_list[0], ast.Attribute)
                and dotted(fixtures[0].decorator_list[0]) == "pytest.fixture"
                and not list(ast.walk(fixtures[0].args))[1:]
                and safe_helper(fixtures[0], fixture=True)
            ):
                continue
        if len(found) != 1:
            return False
        binding = found[0]
        if id(binding) in constants:
            continue
        if (
            isinstance(binding, (ast.FunctionDef, ast.AsyncFunctionDef))
            and id(binding) in evidence["module_nodes"]
            and safe_helper(binding)
        ):
            continue
        return False
    return True


def independent_subject(subject, fn, tree, evidence):
    if (
        id(fn) not in evidence["module_nodes"]
        or fn.args.posonlyargs
        or fn.args.args
        or fn.args.kwonlyargs
    ):
        return False
    if fn.args.vararg or fn.args.kwarg:
        return False
    impure = evidence["impure_tests"]
    if not evidence["independent"] or len(impure) > (1 if id(fn) in impure else 0):
        return False

    constants = evidence["constant_names"] | {
        target.id
        for stmt in fn.body
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant)
        for target in stmt.targets
        if isinstance(target, ast.Name)
    }
    for node in ast.walk(subject):
        if (
            isinstance(node, ast.Name)
            and isinstance(node.ctx, ast.Load)
            and node.id not in constants
        ):
            helpers = [
                stmt
                for stmt in evidence["bindings"].get(node.id, [])
                if isinstance(stmt, ast.FunctionDef) and id(stmt) in evidence["module_nodes"]
            ]
            if len(helpers) != 1:
                return False
            helper = helpers[0]
            if (
                helper.args.posonlyargs
                or helper.args.args
                or helper.args.kwonlyargs
                or helper.args.vararg
                or helper.args.kwarg
                or len(helper.body) != 1
                or not isinstance(helper.body[0], ast.Return)
                or not isinstance(helper.body[0].value, ast.Constant)
            ):
                return False
        elif isinstance(
            node,
            (
                ast.Attribute,
                ast.Subscript,
                ast.Lambda,
                ast.NamedExpr,
                ast.Await,
                ast.Yield,
                ast.YieldFrom,
            ),
        ):
            return False
        elif isinstance(node, ast.Call) and (
            not isinstance(node.func, ast.Name)
            or node.args
            or node.keywords
            or node.func.id in constants
        ):
            return False
    return True


def local_subject(subject, fn):
    constants = {
        target.id
        for stmt in fn.body
        if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant)
        for target in stmt.targets
        if isinstance(target, ast.Name)
    }
    return all(
        (
            node.id in constants
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
            else True
        )
        and not isinstance(
            node,
            (
                ast.Call,
                ast.Attribute,
                ast.Subscript,
                ast.Lambda,
                ast.NamedExpr,
                ast.Await,
                ast.Yield,
                ast.YieldFrom,
            ),
        )
        for node in ast.walk(subject)
    )


def inert_test(fn):
    if fn.decorator_list or any(isinstance(node, ast.arg) for node in ast.walk(fn.args)):
        return False
    pure = (
        ast.Constant,
        ast.Compare,
        ast.UnaryOp,
        ast.BinOp,
        ast.BoolOp,
        ast.operator,
        ast.unaryop,
        ast.boolop,
        ast.cmpop,
    )
    return all(
        isinstance(stmt, ast.Pass)
        or (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant))
        or (
            isinstance(stmt, ast.Assert)
            and all(isinstance(node, pure) for node in ast.walk(stmt.test))
            and (stmt.msg is None or isinstance(stmt.msg, ast.Constant))
        )
        for stmt in fn.body
    )


def environment_only(helper, name):
    parents = {child: node for node in ast.walk(helper) for child in ast.iter_child_nodes(node)}
    for node in ast.walk(helper):
        if not isinstance(node, ast.Name) or node.id != name or not isinstance(node.ctx, ast.Load):
            continue
        environment = parents.get(node)
        if not isinstance(environment, ast.Attribute) or environment.attr != "environ":
            return False
        access = parents.get(environment)
        if isinstance(access, ast.Subscript) and isinstance(access.ctx, ast.Load):
            continue
        if (
            isinstance(access, ast.Attribute)
            and access.attr == "get"
            and isinstance(parents.get(access), ast.Call)
            and parents[access].func is access
        ):
            continue
        return False
    return True


def standard_assertion_method(fn, evidence):
    owner = evidence["owners"].get(id(fn))
    impure = evidence["impure_tests"]
    if not owner or evidence["ambient"] or len(impure) > (1 if id(fn) in impure else 0):
        return False
    return cached_assertion_class(owner, evidence)


def cached_assertion_class(owner, evidence):
    cache = evidence["method_cache"]
    if id(owner) not in cache:
        cache[id(owner)] = standard_assertion_class(owner, evidence)
    return cache[id(owner)]


def standard_assertion_class(owner, evidence):
    if evidence["dynamic"] or owner.decorator_list or owner.keywords or len(owner.bases) != 1:
        return False
    base = owner.bases[0]
    if (
        not isinstance(base, ast.Attribute)
        or base.attr != "TestCase"
        or not isinstance(base.value, ast.Name)
    ):
        return False
    bindings = evidence["bindings"].get(base.value.id, [])
    if not (
        len(bindings) == 1
        and isinstance(bindings[0], ast.Import)
        and id(bindings[0]) in evidence["module_nodes"]
        and any(
            alias.name == "unittest" and (alias.asname or alias.name) == base.value.id
            for alias in bindings[0].names
        )
    ):
        return False
    names = {"assertEqual", "assertTrue", "__getattribute__", "__getattr__", "__setattr__"}
    if evidence["method_writes"] & names:
        return False
    return not any(
        isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
        and stmt.name in names
        or isinstance(stmt, ast.Assign)
        and any(isinstance(target, ast.Name) and target.id in names for target in stmt.targets)
        or isinstance(stmt, ast.AnnAssign)
        and isinstance(stmt.target, ast.Name)
        and stmt.target.id in names
        for stmt in owner.body
    )


def matcher_evidence(fn, tree, evidence, module_context):
    direct = {}
    skeleton = []
    reachable = not fn.decorator_list
    for position, stmt in enumerate(fn.body):
        fact = None
        family = "assert"
        node = stmt
        if isinstance(stmt, ast.Assert):
            fact = matcher(stmt.test)
        elif isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
            node = stmt.value
            fact = method_matcher(node)
            family = "method"
        if fact and fact[1] != "other":
            skeleton.append(AssertionSlot(family, fact[0]))
            if reachable:
                direct[id(node)] = position
        else:
            skeleton.append(stmt)
        reachable = reachable and (
            isinstance(stmt, ast.Pass)
            or (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant))
            or (
                isinstance(stmt, ast.Assign)
                and isinstance(stmt.value, ast.Constant)
                and all(isinstance(target, ast.Name) for target in stmt.targets)
            )
            or (
                isinstance(stmt, ast.Assert)
                and isinstance(stmt.test, ast.Constant)
                and bool(stmt.test.value)
            )
        )

    facts = []

    def add(subject, kind, position=None, method=False):
        dump = ast.dump(subject, include_attributes=False)
        facts.append(
            {
                "subject": hashlib.sha256(dump.encode()).hexdigest(),
                "kind": kind,
                "position": position,
                "dependencies": subject_dependencies(subject, fn, tree, evidence)
                and (not method or standard_assertion_method(fn, evidence)),
                "independent": independent_subject(subject, fn, tree, evidence),
                "local": not method and local_subject(subject, fn),
            }
        )

    for node in ast.walk(fn):
        if isinstance(node, ast.Assert):
            subject, kind = matcher(node.test)
            add(subject, kind, direct.get(id(node)))
            for child in ast.walk(node.test):
                if child is not node.test and isinstance(child, ast.Compare):
                    add(child.left, "other")
        elif isinstance(node, ast.Call):
            fact = method_matcher(node)
            if fact:
                add(fact[0], fact[1], direct.get(id(node)), method=True)
                for arg in node.args:
                    for child in ast.walk(arg):
                        if isinstance(child, ast.Compare):
                            add(child.left, "other")

    context = module_context + ast.dump(
        ast.Module(body=skeleton, type_ignores=[]), include_attributes=False
    )
    return {"context": hashlib.sha256(context.encode()).hexdigest(), "facts": facts}


def body_hash(fn):
    dump = ast.dump(ast.Module(body=fn.body, type_ignores=[]))
    return hashlib.sha256(dump.encode()).hexdigest()[:16]


def is_case(cls, cases):
    return any(dotted(b).endswith("TestCase") or dotted(b) in cases for b in cls.bases)


def unittest_method(name):
    return name.startswith("test")


def matches(name, patterns):
    return any(
        fnmatch.fnmatchcase(name, p) if any(ch in p for ch in "*?[") else name.startswith(p)
        for p in patterns
    )


def collect(body, prefix, inherited, params, tests, cases, names, scope, discovery, tree):
    names = literal_names(body, names)
    for stmt in body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and scope(stmt.name):
            total, strict, loose = assertion_counts(stmt)
            tests[prefix + stmt.name] = {
                "name": prefix + stmt.name,
                "line": stmt.lineno,
                "hash": body_hash(stmt),
                "assertions": total,
                "strict": strict,
                "loose": loose,
                "_node": stmt,
                "skips": sorted(inherited + skip_marks(stmt.decorator_list) + skip_calls(stmt.body)),
                "params": params + param_groups(stmt.decorator_list, names),
            }
        elif isinstance(stmt, ast.ClassDef):
            if is_case(stmt, cases):
                cases.add(stmt.name)
                methods = unittest_method
            elif matches(stmt.name, discovery["classes"]):
                methods = discovery["functions"]
            else:
                continue
            marks = inherited + skip_marks(stmt.decorator_list) + module_level_marks(stmt.body)
            groups = params + param_groups(stmt.decorator_list, names)
            path = prefix + stmt.name + "::"
            collect(stmt.body, path, marks, groups, tests, cases, names, methods, discovery, tree)


def scan(source, classes, functions):
    tree = ast.parse(source)
    defs = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
    module_marks = module_level_marks(tree.body) + skip_calls(
        [stmt for stmt in tree.body if not isinstance(stmt, defs)]
    )
    tests = {}
    discovery = {"classes": classes, "functions": lambda name: matches(name, functions)}
    collect(
        tree.body, "", module_marks, [], tests, set(), {}, discovery["functions"], discovery, tree
    )
    entries = list(tests.values())
    nodes = [test.pop("_node") for test in entries]
    evidence = module_evidence(tree, nodes)
    bodies = [node.body for node in nodes]
    hashes = [
        "inert"
        if id(node) in evidence["inert"]
        else hashlib.sha256(
            ast.dump(ast.Module(body=body, type_ignores=[]), include_attributes=False).encode()
        ).hexdigest()
        for node, body in zip(nodes, bodies)
    ]
    try:
        for node in nodes:
            node.body = [ast.Pass()]
        shell = hashlib.sha256(ast.dump(tree, include_attributes=False).encode()).hexdigest()
    finally:
        for node, body in zip(nodes, bodies):
            node.body = body
    prefix = [""]
    for value in hashes:
        prefix.append(hashlib.sha256((prefix[-1] + value).encode()).hexdigest())
    suffix = [""] * (len(hashes) + 1)
    for index in range(len(hashes) - 1, -1, -1):
        suffix[index] = hashlib.sha256((hashes[index] + suffix[index + 1]).encode()).hexdigest()
    for index, (test, node) in enumerate(zip(entries, nodes)):
        context = shell + prefix[index] + suffix[index + 1]
        test["matchers"] = matcher_evidence(node, tree, evidence, context)
    return list(tests.values())


DISCOVERY_KEYS = {
    "files": "python_files",
    "classes": "python_classes",
    "functions": "python_functions",
    "testpaths": "testpaths",
}
DEFAULT_DISCOVERY = {
    "files": ["test_*.py", "*_test.py"],
    "classes": ["Test"],
    "functions": ["test"],
    "testpaths": [],
}
CONFIG_FILES = [
    ("pytest.toml", "toml", True),
    (".pytest.toml", "toml", True),
    ("pytest.ini", "ini", True),
    (".pytest.ini", "ini", True),
    ("pyproject.toml", "toml", False),
    ("tox.ini", "ini", False),
    ("setup.cfg", "ini", False),
]
INI_SECTIONS = {"pytest.ini": "pytest", ".pytest.ini": "pytest", "tox.ini": "pytest", "setup.cfg": "tool:pytest"}
def toml_table(name, text):
    data = tomllib.loads(text)
    if name != "pyproject.toml":
        return data.get("pytest")
    pytest = data.get("tool", {}).get("pytest")
    if not isinstance(pytest, dict):
        return None
    return pytest.get("ini_options", pytest)


def ini_table(name, text):
    parser = configparser.ConfigParser(
        interpolation=None, strict=False, inline_comment_prefixes=("#", ";")
    )
    parser.read_string(text)
    section = INI_SECTIONS[name]
    return dict(parser[section]) if parser.has_section(section) else None


def discover(configs):
    for name, kind, always in CONFIG_FILES:
        if name not in configs:
            continue
        if kind == "toml" and tomllib is None:
            if not always and not re.search(
                r'''(?m)^\s*\[\s*["']?tool["']?\s*\.\s*["']?pytest["']?(?:\s*\.\s*["']?ini_options["']?)?\s*\]''',
                configs[name],
            ):
                continue
            version = "{}.{}".format(*sys.version_info[:2])
            return dict(
                DEFAULT_DISCOVERY,
                warning=f"could not read pytest discovery settings from {name}: Python {version} has "
                "no tomllib and tomli is not installed, so test discovery could not be verified",
                config=name,
            )
        try:
            table = (toml_table if kind == "toml" else ini_table)(name, configs[name])
        except (ValueError, configparser.Error):
            table = None
        if table is None and not always:
            continue
        table = table or {}
        result = {}
        for field, key in DISCOVERY_KEYS.items():
            value = table.get(key)
            if isinstance(value, str):
                try:
                    value = shlex.split(value)
                except ValueError:
                    value = value.split()
            result[field] = [str(v) for v in value] if isinstance(value, list) else DEFAULT_DISCOVERY[field]
        return result
    return DEFAULT_DISCOVERY


def main():
    warnings.simplefilter("ignore")
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    if "configs" in request:
        result = {side: discover(configs) for side, configs in request["configs"].items()}
        sys.stdout.buffer.write(json.dumps(result).encode("utf-8"))
        return
    results = []
    for item in request["files"]:
        try:
            results.append({"key": item["key"], "tests": scan(item["source"], item["classes"], item["functions"])})
        except (SyntaxError, ValueError, RecursionError) as error:
            version = "{}.{}".format(*sys.version_info[:2])
            message = f"{type(error).__name__}: {error} (parsed with Python {version})"
            results.append({"key": item["key"], "error": message})
    sys.stdout.buffer.write(json.dumps({"files": results}).encode("utf-8"))


if __name__ == "__main__":
    main()
