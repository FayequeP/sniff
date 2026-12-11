"""Extract pytest/unittest test facts from Python sources for sniff's weakening rules.

Reads {"files": [{"key": str, "source": str, "classes": [str], "functions": [str]}]} as JSON on stdin and writes
{"files": [{"key": str, "tests": [...]} | {"key": str, "error": str}]} to stdout.
Given {"configs": {side: {filename: text}}} instead, it writes {side: discovery} with the pytest
python_files, python_classes, python_functions and testpaths each side's first matching config sets.
Stdlib only; run as "python3 -I sniff_pyscan.py" on Python 3.10 or newer.
"""

import ast
import base64
import configparser
import fnmatch
import hashlib
import importlib.machinery
import json
import math
import os
import re
import shlex
import stat
import subprocess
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
            if constant_expression(test):
                continue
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
                if node.args and constant_expression(node.args[0]):
                    continue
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


def constant_expression(node):
    return not any(isinstance(child, ast.Name) for child in ast.walk(node))


EQUAL_METHODS = {
    "assertEqual",
    "assertEquals",
    "assertListEqual",
    "assertTupleEqual",
    "assertDictEqual",
    "assertSetEqual",
    "assertSequenceEqual",
    "assertMultiLineEqual",
}
BOUND_METHODS = {
    "assertGreater": ">",
    "assertGreaterEqual": ">=",
    "assertLess": "<",
    "assertLessEqual": "<=",
    "assertNotEqual": "!=",
}
BOUND_OPS = {ast.Gt: ">", ast.GtE: ">=", ast.Lt: "<", ast.LtE: "<=", ast.NotEq: "!="}
FLIPPED = {">": "<", ">=": "<=", "<": ">", "<=": ">=", "!=": "!="}
SWALLOWED_ERRORS = {"AssertionError", "Exception", "BaseException"}


def pattern_key(node):
    return hashlib.sha256(ast.dump(node, include_attributes=False).encode()).hexdigest()


def pattern_subject(node):
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "len"
        and len(node.args) == 1
        and not node.keywords
    ):
        return "len:" + pattern_key(node.args[0])
    return pattern_key(node)


def pattern_number(node):
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        value = pattern_number(node.operand)
        return None if value is None else -value
    if isinstance(node, ast.Constant) and type(node.value) is float and math.isfinite(node.value):
        return node.value
    if isinstance(node, ast.Constant) and type(node.value) is int and abs(node.value) <= 2 ** 53:
        return node.value
    return None


def pattern_literal(node):
    if isinstance(node, (ast.List, ast.Tuple, ast.Set)) and not any(isinstance(item, ast.Starred) for item in node.elts):
        return {"elems": [pattern_key(item) for item in node.elts]}
    if isinstance(node, ast.Constant) and type(node.value) is str:
        return {"text": node.value}
    return None


def member_fact(container, item):
    fact = {"kind": "member", "a": pattern_key(container), "b": pattern_key(item), "mode": "element"}
    for side, node in (("aLit", container), ("bLit", item)):
        found = pattern_literal(node)
        if found:
            fact[side] = found
    return fact


def approx_tolerance(node):
    if not (isinstance(node, ast.Call) and dotted(node) in ("approx", "pytest.approx") and len(node.args) == 1):
        return None
    tolerance = {}
    for keyword in node.keywords:
        value = pattern_number(keyword.value)
        if keyword.arg not in ("rel", "abs") or value is None:
            return None
        tolerance[keyword.arg] = value
    return node.args[0], tolerance


def swallowing(handler):
    names = handler.type.elts if isinstance(handler.type, ast.Tuple) else [handler.type]
    if handler.type is not None and not any(dotted(name) in SWALLOWED_ERRORS for name in names if name is not None):
        return False
    return not any(
        isinstance(node, ast.Raise)
        or (isinstance(node, ast.Call) and dotted(node).rsplit(".", 1)[-1] == "fail")
        for statement in handler.body
        for node in ast.walk(statement)
    )


def loosening_patterns(fn):
    facts = []

    def equal(first, second):
        fact = {
            "kind": "eq",
            "a": pattern_key(first), "b": pattern_key(second),
            "aConst": constant_expression(first), "bConst": constant_expression(second),
        }
        for side, node in (("aLit", first), ("bLit", second)):
            found = pattern_literal(node)
            if found:
                fact[side] = found
        facts.append(fact)
        for subject, expected in ((first, second), (second, first)):
            number = pattern_number(expected)
            if number is not None:
                facts.append({"kind": "num", "a": pattern_subject(subject), "op": "==", "n": number})

    def bound(subject, op, expected, flipped=False):
        number = pattern_number(expected)
        if number is not None:
            facts.append({"kind": "num", "a": pattern_subject(subject), "op": FLIPPED[op] if flipped else op, "n": number})

    def compare(test):
        left, op, right = test.left, test.ops[0], test.comparators[0]
        if isinstance(op, ast.Eq):
            approx = approx_tolerance(right)
            if approx:
                facts.append({"kind": "approx", "a": pattern_subject(left), "b": pattern_key(approx[0]), "tol": approx[1]})
            else:
                equal(left, right)
        elif isinstance(op, ast.In):
            facts.append(member_fact(right, left))
        elif type(op) in BOUND_OPS:
            if pattern_number(right) is not None:
                bound(left, BOUND_OPS[type(op)], right)
            else:
                bound(right, BOUND_OPS[type(op)], left, flipped=True)

    def method(call):
        name = call.func.attr
        args = call.args
        if any(isinstance(arg, ast.Starred) for arg in args):
            return
        if name in EQUAL_METHODS and len(args) >= 2:
            equal(args[0], args[1])
        elif name == "assertIn" and len(args) >= 2:
            facts.append(member_fact(args[1], args[0]))
        elif name in BOUND_METHODS and len(args) >= 2:
            bound(args[0], BOUND_METHODS[name], args[1])
        elif name == "assertTrue" and args:
            facts.append({"kind": "truthy", "a": pattern_subject(args[0])})
        elif name == "assertAlmostEqual" and len(args) >= 2:
            keywords = {keyword.arg: keyword.value for keyword in call.keywords if keyword.arg in ("places", "delta")}
            if len(args) >= 3:
                keywords.setdefault("places", args[2])
            tolerance = {key: pattern_number(value) for key, value in keywords.items()}
            if len(tolerance) <= 1 and all(value is not None for value in tolerance.values()):
                facts.append({"kind": "approx", "a": pattern_subject(args[0]), "b": pattern_key(args[1]), "tol": tolerance or {"places": 7}})

    def visit(node, swallowed):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)) and node is not fn:
            return
        if isinstance(node, ast.Try) or (hasattr(ast, "TryStar") and isinstance(node, ast.TryStar)):
            inner = swallowed or any(swallowing(handler) for handler in node.handlers)
            for statement in node.body:
                visit(statement, inner)
            for statement in node.handlers + node.orelse + node.finalbody:
                visit(statement, swallowed)
            return
        call = node.value if isinstance(node, ast.Expr) else None
        is_method = (
            isinstance(call, ast.Call)
            and isinstance(call.func, ast.Attribute)
            and isinstance(call.func.value, ast.Name)
            and call.func.value.id == "self"
            and call.func.attr.startswith("assert")
        )
        if isinstance(node, ast.Assert) or is_method:
            facts.append({"kind": "swallowed" if swallowed else "asserted", "a": pattern_key(node)})
        if isinstance(node, ast.Assert) and not constant_expression(node.test):
            test = node.test
            if isinstance(test, ast.Compare) and len(test.ops) == 1:
                compare(test)
            elif not boolean_expression(test):
                facts.append({"kind": "truthy", "a": pattern_subject(test)})
        elif is_method:
            method(call)
        for child in ast.iter_child_nodes(node):
            visit(child, swallowed)

    for statement in fn.body:
        visit(statement, False)
    return facts


def loosening_fact(fact):
    if fact and constant_expression(fact[0]):
        return fact[0], "other"
    return fact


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
    _fields = ("family", "subject", "message")

    def __init__(self, family, subject, message):
        self.family = family
        self.subject = subject
        self.message = message


def unsafe_dynamic(tree):
    for node in ast.walk(tree):
        if isinstance(node, (ast.Global, ast.Nonlocal)):
            return True
        if isinstance(node, (ast.Attribute, ast.Subscript)) and isinstance(node.ctx, (ast.Store, ast.Del)):
            return True
        if isinstance(node, ast.ImportFrom) and any(alias.name == "*" for alias in node.names):
            return True
        if isinstance(node, ast.Import) and any(alias.name == "inspect" for alias in node.names):
            return True
        if isinstance(node, ast.ImportFrom) and node.module == "inspect":
            return True
        if isinstance(node, ast.ImportFrom) and node.module in {"importlib", "builtins"}:
            if any(alias.name in {"import_module", "__import__"} for alias in node.names):
                return True
        if isinstance(node, ast.Attribute) and node.attr in {"import_module", "__import__"}:
            return True
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in {
            "__import__", "eval", "exec", "compile", "getattr", "setattr", "delattr",
            "globals", "locals", "vars", "open",
        }:
            return True
        if isinstance(node, ast.Call) and dotted(node).startswith(("os.", "subprocess.")):
            if dotted(node) != "os.environ.get":
                return True
    return False


def plugin_module(tree, test_file):
    pytest_names = set()
    fixtures = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            pytest_names.update(alias.asname or alias.name for alias in node.names if alias.name == "pytest")
        elif isinstance(node, ast.ImportFrom) and node.module == "pytest":
            fixtures.update(alias.asname or alias.name for alias in node.names if alias.name == "fixture")
    fixtures.update(name + ".fixture" for name in pytest_names)
    has_tests = any(
        isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test")
        for node in ast.walk(tree)
    )
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("pytest_"):
            return True
        if not (test_file and has_tests) and isinstance(node, ast.Name) and node.id == "pytest_plugins" and isinstance(node.ctx, ast.Store):
            return True
        if isinstance(node, ast.Call) and "pluginmanager.register" in dotted(node):
            return True
        if not (test_file and has_tests) and isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if any(dotted(decorator) in fixtures for decorator in node.decorator_list):
                return True
    return False


def bindings(tree):
    result = {}

    def add(name, node):
        result.setdefault(name, []).append(node)

    for stmt in tree.body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            add(stmt.name, stmt)
        elif isinstance(stmt, ast.Import):
            for alias in stmt.names:
                add(alias.asname or alias.name.split(".")[0], stmt)
        elif isinstance(stmt, ast.ImportFrom):
            for alias in stmt.names:
                add(alias.asname or alias.name, stmt)
        elif isinstance(stmt, ast.Assign):
            for target in stmt.targets:
                for node in ast.walk(target):
                    if isinstance(node, ast.Name):
                        add(node.id, stmt)
        elif isinstance(stmt, ast.AnnAssign) and isinstance(stmt.target, ast.Name):
            add(stmt.target.id, stmt)
        elif isinstance(stmt, (ast.AugAssign, ast.Delete, ast.If, ast.For, ast.AsyncFor, ast.While, ast.Try, ast.With, ast.AsyncWith)):
            for node in ast.walk(stmt):
                if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
                    add(node.id, stmt)
                elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    add(node.name, stmt)
                elif isinstance(node, ast.Import):
                    for alias in node.names:
                        add(alias.asname or alias.name.split(".")[0], stmt)
                elif isinstance(node, ast.ImportFrom):
                    for alias in node.names:
                        add(alias.asname or alias.name, stmt)
    return result


class ProofSnapshot:
    def __init__(self, config):
        self.config = config
        self.paths = set(config["paths"]) if config else set()
        self.manifest = {}
        self.sources = {}
        self.modules = {}
        self.installed_modules = {}
        self.environments = {}
        self.environment = None
        self.unsafe_tests = None
        self.unsafe_loss_tests = None
        self.ordinary = True
        if not config:
            return
        try:
            self.manifest = self.tree(config["base"])
            head_tree = self.tree(config["head"]) if config.get("head") else None
            represented = {path for item in config["files"] for path in (item["path"], item.get("oldPath", item["path"]))}
            self.ordinary = all(self.ordinary_path(path) and path in represented for path in self.paths)
            for item in config["files"]:
                old, new, status = item.get("oldPath", item["path"]), item["path"], item["status"]
                if status != "A":
                    self.validate(old, config["base"], self.manifest)
                if status != "D":
                    self.validate(new, config.get("head"), head_tree)
            if self.ordinary and self.registered_plugin_changed():
                self.ordinary = False
        except (OSError, ValueError, UnicodeError, SyntaxError, RecursionError, subprocess.SubprocessError):
            self.ordinary = False

    def git(self, *args):
        result = subprocess.run(
            ["git", "-C", self.config["root"], *args], stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, check=True, timeout=10,
        )
        return result.stdout

    def tree(self, revision):
        result = {}
        for record in self.git("ls-tree", "-r", "-z", revision).split(b"\0"):
            if not record:
                continue
            metadata, path = record.split(b"\t", 1)
            mode, _, _ = metadata.split(b" ", 2)
            result[path.decode("utf-8")] = mode
        return result

    @staticmethod
    def ordinary_path(path):
        name = path.rsplit("/", 1)[-1]
        return (
            path.endswith(".py")
            and not path.startswith("/")
            and all(part not in {"", ".", ".."} for part in path.split("/"))
            and name not in {"conftest.py", "setup.py", "conanfile.py", "requirements.py", "sitecustomize.py", "usercustomize.py", "pytest.py", "noxfile.py"}
            and not name.startswith("pytest_")
            and not name.endswith("_pytest.py")
        )

    def source(self, path, revision):
        key = (revision, path)
        if key not in self.sources:
            if revision:
                data = self.git("show", f"{revision}:{path}")
            else:
                root = os.path.realpath(self.config["root"])
                full = os.path.join(root, *path.split("/"))
                if os.path.realpath(full) != full or not stat.S_ISREG(os.lstat(full).st_mode):
                    raise ValueError("not a regular source file")
                with open(full, "rb") as file:
                    data = file.read()
            self.sources[key] = ast.parse(data, filename=path)
        return self.sources[key]

    def validate(self, path, revision, manifest):
        if revision and (manifest is None or manifest.get(path) not in {b"100644", b"100755"}):
            raise ValueError("not a regular tracked source")
        test_file = path in self.config.get("tests", [])
        if plugin_module(self.source(path, revision), test_file):
            raise ValueError("changed pytest plugin")

    def registered_plugin_changed(self):
        test_paths = set(self.config.get("tests", []))
        declarations = set()
        for path in test_paths:
            parts = path.split("/")[:-1]
            declarations.update("/".join(parts[:index] + ["conftest.py"]) for index in range(len(parts) + 1))
        for path in declarations:
            if self.manifest.get(path) not in {b"100644", b"100755"}:
                continue
            try:
                body = self.source(path, self.config["base"]).body
            except (OSError, ValueError, UnicodeError, SyntaxError, RecursionError, subprocess.SubprocessError):
                continue
            for node in body:
                if isinstance(node, ast.Assign):
                    targets, value = node.targets, node.value
                elif isinstance(node, ast.AnnAssign):
                    targets, value = [node.target], node.value
                else:
                    continue
                if any(isinstance(target, ast.Name) and target.id == "pytest_plugins" for target in targets):
                    try:
                        names = ast.literal_eval(value)
                    except (ValueError, TypeError):
                        continue
                    if isinstance(names, str):
                        names = names.split(",") if names else []
                    if not isinstance(names, (list, tuple)):
                        continue
                    for name in names:
                        if not isinstance(name, str) or not all(part.isidentifier() for part in name.split(".")):
                            continue
                        module = name.replace(".", "/")
                        suffixes = (module + ".py", module + "/__init__.py")
                        if any(changed == suffix or changed.endswith("/" + suffix) for changed in self.paths for suffix in suffixes):
                            return True
        return False

    def test_package_unsafe(self, path):
        if not self.config or not path:
            return False
        parts = path.split("/")[:-1]
        for index in range(1, len(parts) + 1):
            init = "/".join(parts[:index]) + "/__init__.py"
            if init in self.paths:
                return True
            if init in self.manifest:
                try:
                    if self.manifest[init] not in {b"100644", b"100755"}:
                        return True
                    if any(
                        not isinstance(stmt, ast.Pass)
                        and not (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant))
                        and not (isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant))
                        for stmt in self.source(init, self.config["base"]).body
                    ):
                        return True
                except (OSError, ValueError, UnicodeError, SyntaxError, subprocess.SubprocessError):
                    return True
        return False

    def other_tests_unsafe(self, path, loss=False):
        if not self.config:
            return False
        field = "unsafe_loss_tests" if loss else "unsafe_tests"
        unsafe_tests = getattr(self, field)
        if unsafe_tests is None:
            unsafe_tests = set()
            files = {item["path"]: item for item in self.config["files"]}
            for test in set(self.config.get("tests", [])):
                item = files.get(test)
                if not item or item["status"] != "M":
                    unsafe_tests.add(test)
                    continue
                try:
                    old = self.source(test, self.config["base"])
                    new = self.source(test, self.config.get("head"))
                    if (
                        unsafe_dynamic(old) or unsafe_dynamic(new)
                        or test_context(old, loss) != test_context(new, loss)
                    ):
                        unsafe_tests.add(test)
                except (OSError, ValueError, UnicodeError, SyntaxError, RecursionError, subprocess.SubprocessError):
                    unsafe_tests.add(test)
            setattr(self, field, unsafe_tests)
        return bool(unsafe_tests - {path})

    def select_environment(self, path):
        if not self.config or not path:
            self.environment = None
            return
        if path not in self.environments:
            root = os.path.realpath(self.config.get("originRoot") or self.config["root"])
            parts = path.split("/")[:-1]
            candidates = [
                os.path.join(root, *parts[:index], ".venv")
                for index in range(len(parts), -1, -1)
                if os.path.lexists(os.path.join(root, *parts[:index], ".venv"))
            ]
            if not candidates:
                environment = None
            elif len(candidates) == 1 and candidates[0] == os.path.join(root, ".venv"):
                executable = "Scripts/python.exe" if os.name == "nt" else "bin/python"
                environment = os.path.join(candidates[0], executable)
                if not os.path.isfile(environment):
                    environment = False
            else:
                environment = False
            self.environments[path] = environment
        self.environment = self.environments[path]

    def module(self, name, symbol=None, visiting=None):
        if not name or symbol == "*":
            return False
        if not self.config:
            return self.installed(name)
        visiting = set() if visiting is None else visiting
        key = (self.environment, name, symbol)
        if key in self.modules:
            return self.modules[key]
        if key in visiting:
            return False
        visiting.add(key)
        try:
            rel = name.replace(".", "/")
            suffixes = (rel + ".py", rel + "/__init__.py")
            candidates = {
                path for path in self.manifest.keys() | self.paths
                if any(path == suffix or path.endswith("/" + suffix) for suffix in suffixes)
            }
            if not candidates:
                root = name.split(".")[0]
                roots = (root + ".py", root + "/__init__.py")
                ambiguous = any(
                    path == suffix or path.endswith("/" + suffix)
                    for path in self.manifest.keys() | self.paths for suffix in roots
                )
                result = not ambiguous and self.installed(name)
            elif len(candidates) != 1:
                result = False
            else:
                path = next(iter(candidates))
                result = self.module_path(path, name, symbol, visiting)
            self.modules[key] = result
            return result
        except (OSError, ValueError, UnicodeError, SyntaxError, RecursionError, subprocess.SubprocessError):
            self.modules[key] = False
            return False
        finally:
            visiting.remove(key)

    def installed(self, name):
        root = name.split(".")[0]
        if root in sys.stdlib_module_names:
            return True
        key = (self.environment, root)
        if key in self.installed_modules:
            return self.installed_modules[key]
        try:
            if self.environment is False:
                result = False
            elif self.environment:
                script = "import importlib.machinery,sys; sys.exit(importlib.machinery.PathFinder.find_spec(sys.argv[1]) is None)"
                result = subprocess.run(
                    [self.environment, "-I", "-c", script, root], stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL, timeout=10,
                ).returncode == 0
            else:
                result = importlib.machinery.PathFinder.find_spec(root) is not None
        except (OSError, ImportError, ValueError, subprocess.SubprocessError):
            result = False
        self.installed_modules[key] = result
        return result

    def module_path(self, path, name, symbol, visiting):
        if path in self.paths or self.manifest.get(path) not in {b"100644", b"100755"}:
            return False
        rel = name.replace(".", "/")
        suffix = rel + ("/__init__.py" if path.endswith("/__init__.py") else ".py")
        prefix = path[:-len(suffix)]
        parts = name.split(".")
        for index in range(1, len(parts)):
            init = prefix + "/".join(parts[:index]) + "/__init__.py"
            if init in self.paths or not self.check_module(init, ".".join(parts[:index]), None, visiting):
                return False
        return self.check_module(path, name, symbol, visiting)

    def check_module(self, path, name, symbol, visiting):
        if self.manifest.get(path) not in {b"100644", b"100755"}:
            return False
        tree = self.source(path, self.config["base"])
        if unsafe_dynamic(tree) or (symbol and len(bindings(tree).get(symbol, [])) != 1):
            return False
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                if any(not self.module(alias.name, visiting=visiting) for alias in node.names):
                    return False
            elif isinstance(node, ast.ImportFrom):
                module = node.module or ""
                if node.level:
                    package = name.split(".") if path.endswith("/__init__.py") else name.split(".")[:-1]
                    if node.level > len(package):
                        return False
                    module = ".".join(package[:len(package) - node.level + 1] + ([module] if module else []))
                if not module or any(not self.module(module, alias.name, visiting) for alias in node.names):
                    return False
        return True


def local_names(fn):
    names = {arg.arg for arg in (*fn.args.posonlyargs, *fn.args.args, *fn.args.kwonlyargs)}
    if fn.args.vararg:
        names.add(fn.args.vararg.arg)
    if fn.args.kwarg:
        names.add(fn.args.kwarg.arg)
    names.update(node.id for node in ast.walk(fn) if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store))
    return names


def subject_dependencies(subject, fn, snapshot, module_bindings, test_nodes, dynamic, setup_names, parameter_names=frozenset()):
    if not snapshot.ordinary or dynamic:
        return False
    arguments = {arg.arg for arg in (*fn.args.posonlyargs, *fn.args.args, *fn.args.kwonlyargs)}
    local = local_names(fn) - arguments
    seen = set()

    def expression(node, locals_):
        return all(
            name.id in locals_ or resolve(name.id)
            for name in ast.walk(node)
            if isinstance(name, ast.Name) and isinstance(name.ctx, ast.Load)
        )

    def resolve(name):
        if name in seen:
            return False
        found = module_bindings.get(name, [])
        if not found:
            return name in PURE_BUILTINS
        if len(found) != 1:
            return False
        seen.add(name)
        try:
            node = found[0]
            if isinstance(node, ast.Import):
                return all(
                    snapshot.module(alias.name)
                    for alias in node.names
                    if (alias.asname or alias.name.split(".")[0]) == name
                )
            if isinstance(node, ast.ImportFrom):
                if node.level or not node.module:
                    return False
                return all(
                    snapshot.module(node.module, alias.name)
                    for alias in node.names if (alias.asname or alias.name) == name
                )
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                if id(node) in test_nodes:
                    return False
                if any(isinstance(child, (ast.Import, ast.ImportFrom)) for child in ast.walk(node)):
                    return False
                return expression(node, local_names(node) | {node.name})
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                return node.value is not None and expression(node.value, set())
            return False
        finally:
            seen.remove(name)

    if any(not resolve(name) for name in setup_names):
        return False
    for name in (node.id for node in ast.walk(subject) if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)):
        if name in local:
            continue
        if name in arguments:
            if name in parameter_names:
                continue
            if name == "self":
                return False
            found = module_bindings.get(name, [])
            if len(found) != 1 or not isinstance(found[0], ast.FunctionDef):
                return False
            fixture = found[0]
            if not any(dotted(decorator) == "pytest.fixture" for decorator in fixture.decorator_list):
                return False
            if fixture.args.args or fixture.args.posonlyargs or fixture.args.kwonlyargs or not resolve(name):
                return False
        elif not resolve(name):
            return False
    return True


def standard_assertion_method(fn, tree, owners):
    owner = owners.get(id(fn))
    if owner is None or owner.decorator_list or owner.keywords or len(owner.bases) != 1:
        return False
    base = owner.bases[0]
    if not isinstance(base, ast.Attribute) or base.attr != "TestCase" or not isinstance(base.value, ast.Name):
        return False
    module_bindings = bindings(tree).get(base.value.id, [])
    if len(module_bindings) != 1 or not isinstance(module_bindings[0], ast.Import):
        return False
    if not any(alias.name == "unittest" and (alias.asname or alias.name) == base.value.id for alias in module_bindings[0].names):
        return False
    names = {"assertEqual", "assertTrue", "__getattribute__", "__getattr__", "__setattr__"}
    return not any(name in names for name in bindings(owner))


def matcher_evidence(fn, tree, snapshot, module_context, module_bindings, test_nodes, dynamic, owners, method_cache, setup_names):
    direct = {}
    reachable = (
        not fn.decorator_list and fn.returns is None and not fn.args.defaults
        and not any(fn.args.kw_defaults)
        and not any(isinstance(node, ast.arg) and node.annotation for node in ast.walk(fn.args))
    )
    for position, stmt in enumerate(fn.body):
        node = stmt
        fact = loosening_fact(matcher(stmt.test)) if isinstance(stmt, ast.Assert) else None
        family = "assert"
        message = stmt.msg if isinstance(stmt, ast.Assert) else None
        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
            node = stmt.value
            fact = loosening_fact(method_matcher(node))
            family = "method"
            if fact:
                positional = 2 if node.func.attr == "assertEqual" else 1
                messages = ([node.args[positional]] if len(node.args) > positional else []) + [keyword.value for keyword in node.keywords]
                if len(messages) > 1:
                    fact = None
                elif messages:
                    message = messages[0]
        if fact and fact[1] != "other" and reachable:
            body = list(fn.body)
            body[position] = AssertionSlot(family, fact[0], message)
            context = ast.dump(ast.Module(body=body, type_ignores=[]), include_attributes=False)
            direct[id(node)] = (position, hashlib.sha256(context.encode()).hexdigest())
        reachable = reachable and (
            isinstance(stmt, ast.Pass)
            or (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant))
            or (isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant)
                and all(isinstance(target, ast.Name) for target in stmt.targets))
            or (isinstance(stmt, ast.Assert) and isinstance(stmt.test, ast.Constant) and bool(stmt.test.value))
        )

    facts = []
    dependency_cache = {}
    owner = owners.get(id(fn))
    if owner and id(owner) not in method_cache:
        method_cache[id(owner)] = standard_assertion_method(fn, tree, owners)
    method_safe = method_cache.get(id(owner), False)
    owner_safe = not owner or (
        not owner.decorator_list and not owner.keywords and (not owner.bases or method_safe)
    )

    def add(subject, kind, position=None, method=False):
        dump = ast.dump(subject, include_attributes=False)
        if dump not in dependency_cache:
            dependency_cache[dump] = owner_safe and subject_dependencies(subject, fn, snapshot, module_bindings, test_nodes, dynamic, setup_names)
        fact_position, context = position if position is not None else (None, None)
        facts.append({
            "subject": hashlib.sha256(dump.encode()).hexdigest(), "kind": kind,
            "position": fact_position, "context": context,
            "dependencies": dependency_cache[dump] and (not method or method_safe),
        })

    for node in ast.walk(fn):
        if isinstance(node, ast.Assert):
            subject, kind = loosening_fact(matcher(node.test))
            add(subject, kind, direct.get(id(node)))
            for child in ast.walk(node.test):
                if child is not node.test and isinstance(child, ast.Compare):
                    add(child.left, "other")
        elif isinstance(node, ast.Call):
            fact = loosening_fact(method_matcher(node))
            if fact:
                add(fact[0], fact[1], direct.get(id(node)), method=True)
                for arg in node.args:
                    for child in ast.walk(arg):
                        if isinstance(child, ast.Compare):
                            add(child.left, "other")
    return {"context": module_context, "facts": facts}


def sibling_context(fn):
    if all(
        isinstance(stmt, ast.Pass)
        or isinstance(stmt, ast.Assert) and all(
            isinstance(node, (ast.expr, ast.expr_context, ast.Constant, ast.Compare, ast.cmpop, ast.operator, ast.unaryop, ast.boolop))
            and not isinstance(node, (ast.Name, ast.Call, ast.Attribute, ast.Subscript))
            for node in ast.walk(stmt.test)
        ) and (stmt.msg is None or isinstance(stmt.msg, ast.Constant))
        for stmt in fn.body
    ):
        return "inert"
    body = []
    for stmt in fn.body:
        if isinstance(stmt, ast.Assert):
            fact = matcher(stmt.test)
            if fact[1] != "other":
                body.append(AssertionSlot("assert", fact[0], stmt.msg))
                continue
        elif isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
            call = stmt.value
            fact = method_matcher(call)
            if fact and fact[1] != "other":
                positional = 2 if call.func.attr == "assertEqual" else 1
                messages = ([call.args[positional]] if len(call.args) > positional else []) + [keyword.value for keyword in call.keywords]
                if len(messages) <= 1:
                    body.append(AssertionSlot("method", fact[0], messages[0] if messages else None))
                    continue
        body.append(stmt)
    text = ast.dump(ast.Module(body=body, type_ignores=[]), include_attributes=False)
    return hashlib.sha256(text.encode()).hexdigest()


def loss_sibling_context(fn, fallback=None):
    fallback = sibling_context(fn) if fallback is None else fallback
    if fallback == "inert":
        return fallback
    if (
        not isinstance(fn, ast.FunctionDef) or fn.decorator_list
        or fn.args.posonlyargs or fn.args.args or fn.args.kwonlyargs
        or fn.args.vararg or fn.args.kwarg or fn.returns is not None
        or getattr(fn, "type_params", [])
    ):
        return fallback

    def literal(node):
        if isinstance(node, ast.Constant):
            return type(node.value) in (type(None), bool, int, float, complex, str, bytes)
        return (
            isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub))
            and isinstance(node.operand, ast.Constant)
            and type(node.operand.value) in (int, float, complex)
        )

    names = set()
    body = []
    for stmt in fn.body:
        if isinstance(stmt, ast.Pass):
            body.append(stmt)
        elif (
            isinstance(stmt, ast.Assign) and len(stmt.targets) == 1
            and isinstance(stmt.targets[0], ast.Name) and literal(stmt.value)
        ):
            names.add(stmt.targets[0].id)
            body.append(stmt)
        elif (
            isinstance(stmt, ast.Assert) and isinstance(stmt.test, ast.Compare)
            and (stmt.msg is None or isinstance(stmt.msg, ast.Constant))
            and all(
                literal(node) or isinstance(node, ast.Name) and node.id in names
                for node in [stmt.test.left, *stmt.test.comparators]
            )
        ):
            continue
        else:
            return fallback
    text = ast.dump(ast.Module(body=body, type_ignores=[]), include_attributes=False)
    return "local-inert:" + hashlib.sha256(text.encode()).hexdigest()


def test_context(tree, loss=False):
    nodes = [
        node for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test")
    ]
    bodies = [node.body for node in nodes]
    try:
        for node in nodes:
            context = loss_sibling_context(node) if loss else sibling_context(node)
            node.body = [ast.Expr(value=ast.Constant(value=context))]
        return ast.dump(tree, include_attributes=False)
    finally:
        for node, body in zip(nodes, bodies):
            node.body = body


def body_hash(fn):
    dump = ast.dump(ast.Module(body=fn.body, type_ignores=[]))
    return hashlib.sha256(dump.encode()).hexdigest()[:16]


def loss_evidence(fn, name, tree, snapshot, context, module_bindings, scope_bindings, test_nodes, dynamic, setup_names):
    if not snapshot.config or not snapshot.ordinary or dynamic:
        return None
    docstring = ast.get_docstring(tree, clean=False)
    if docstring and "PYTEST_DONT_REWRITE" in docstring:
        return None
    if fn.returns is not None or fn.args.defaults or any(fn.args.kw_defaults):
        return None
    if fn.args.vararg or fn.args.kwarg or any(arg.annotation for arg in ast.walk(fn.args) if isinstance(arg, ast.arg)):
        return None
    unsupported = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp, ast.Import, ast.ImportFrom, ast.Yield, ast.YieldFrom)
    for stmt in fn.body:
        for node in ast.walk(stmt):
            if isinstance(node, unsupported):
                return None
            if isinstance(node, ast.Call):
                called = dotted(node).rsplit(".", 1)[-1]
                if called.startswith("assert") or called in {"fail", "raises", "warns", "deprecated_call"}:
                    return None

    scope = tree
    owners = []
    parts = name.split("::")
    for part in parts[:-1]:
        if id(scope) not in scope_bindings:
            scope_bindings[id(scope)] = bindings(scope)
        found = scope_bindings[id(scope)].get(part, [])
        if len(found) != 1 or not isinstance(found[0], ast.ClassDef):
            return None
        scope = found[0]
        if scope.bases or scope.keywords:
            return None
        owners.append(scope)
    if id(scope) not in scope_bindings:
        scope_bindings[id(scope)] = bindings(scope)
    if scope_bindings[id(scope)].get(parts[-1], []) != [fn]:
        return None

    parameter_names = set()
    decorators = [decorator for owner in owners for decorator in owner.decorator_list] + fn.decorator_list
    for decorator in decorators:
        if not isinstance(decorator, ast.Call):
            return None
        mark = dotted(decorator.func).split(".")
        if len(mark) != 3 or mark[1:] != ["mark", "parametrize"]:
            return None
        imported = module_bindings.get(mark[0], [])
        if len(imported) != 1 or not isinstance(imported[0], ast.Import) or not any(
            alias.name == "pytest" and (alias.asname or alias.name) == mark[0]
            for alias in imported[0].names
        ) or not snapshot.module("pytest"):
            return None
        indirect = argument(decorator, 2, "indirect")
        if indirect is not None and not (isinstance(indirect, ast.Constant) and indirect.value is False):
            return None
        names = argument(decorator, 0, "argnames")
        values = argument(decorator, 1, "argvalues")
        try:
            names = ast.literal_eval(names)
        except (TypeError, ValueError, SyntaxError):
            return None
        if isinstance(names, str):
            names = [name.strip() for name in names.split(",")]
        if not isinstance(names, (list, tuple)) or not names or not all(
            isinstance(name, str) and name.isidentifier() and name not in parameter_names for name in names
        ) or not isinstance(values, (ast.List, ast.Tuple)) or not values.elts:
            return None
        for value in values.elts:
            if isinstance(value, ast.Call) and dotted(value.func) == mark[0] + ".param":
                if any(keyword.arg != "id" for keyword in value.keywords):
                    return None
                literals = value.args + [keyword.value for keyword in value.keywords]
            else:
                literals = [value]
            try:
                for literal in literals:
                    ast.literal_eval(literal)
            except (TypeError, ValueError, SyntaxError):
                return None
        parameter_names.update(names)

    arguments = {arg.arg for arg in (*fn.args.posonlyargs, *fn.args.args, *fn.args.kwonlyargs)}
    if not parameter_names <= arguments:
        return None
    if not subject_dependencies(fn, fn, snapshot, module_bindings, test_nodes, dynamic, setup_names, parameter_names):
        return None
    for name in arguments - parameter_names - ({"self"} if owners else set()):
        subject = ast.Name(id=name, ctx=ast.Load())
        if not subject_dependencies(subject, fn, snapshot, module_bindings, test_nodes, dynamic, setup_names, parameter_names):
            return None

    body = []
    assertions = []
    for stmt in fn.body:
        if isinstance(stmt, ast.Assert):
            assertions.append({"anchor": len(body), "expression": ast.dump(stmt, include_attributes=False)})
        else:
            body.append(stmt)
    if len(fn.body) == 1 and isinstance(fn.body[0], ast.Pass):
        body = []
    shape = ast.dump(ast.Module(body=body, type_ignores=[]), include_attributes=False)
    return {
        "context": hashlib.sha256((context + shape).encode()).hexdigest(),
        "assertions": assertions,
        "parameterized": bool(decorators),
    }


def is_case(cls, cases):
    return any(dotted(b).endswith("TestCase") or dotted(b) in cases for b in cls.bases)


def unittest_method(name):
    return name.startswith("test")


def matches(name, patterns):
    return any(
        fnmatch.fnmatchcase(name, p) if any(ch in p for ch in "*?[") else name.startswith(p)
        for p in patterns
    )


def collect(body, prefix, inherited, params, tests, cases, names, scope, discovery):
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
                "patterns": loosening_patterns(stmt),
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
            collect(stmt.body, path, marks, groups, tests, cases, names, methods, discovery)


def scan(source, classes, functions, snapshot, path, losses=False):
    snapshot.select_environment(path)
    tree = ast.parse(source)
    defs = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
    module_marks = module_level_marks(tree.body) + skip_calls(
        [stmt for stmt in tree.body if not isinstance(stmt, defs)]
    )
    tests = {}
    discovery = {"classes": classes, "functions": lambda name: matches(name, functions)}
    collect(
        tree.body, "", module_marks, [], tests, set(), {}, discovery["functions"], discovery
    )
    entries = list(tests.values())
    nodes = [test.pop("_node") for test in entries]
    bodies = [node.body for node in nodes]
    try:
        for node in nodes:
            node.body = [ast.Pass()]
        shell = hashlib.sha256(ast.dump(tree, include_attributes=False).encode()).hexdigest()
    finally:
        for node, body in zip(nodes, bodies):
            node.body = body
    module_bindings = bindings(tree)
    test_nodes = {id(node) for node in nodes}
    imports_safe = all(
        all(snapshot.module(alias.name) for alias in stmt.names)
        if isinstance(stmt, ast.Import)
        else bool(stmt.module) and not stmt.level and all(snapshot.module(stmt.module, alias.name) for alias in stmt.names)
        for stmt in tree.body if isinstance(stmt, (ast.Import, ast.ImportFrom))
    )
    setup_names = {
        node.id for stmt in tree.body
        if not isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom))
        for node in ast.walk(stmt) if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)
    }
    base_dynamic = not imports_safe or unsafe_dynamic(tree) or snapshot.test_package_unsafe(path)
    dynamic = base_dynamic or snapshot.other_tests_unsafe(path)
    owners = {
        id(method): owner
        for owner in ast.walk(tree) if isinstance(owner, ast.ClassDef)
        for method in owner.body if isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef))
    }
    hashes = [sibling_context(node) for node in nodes]
    prefix = [""]
    for value in hashes:
        prefix.append(hashlib.sha256((prefix[-1] + value).encode()).hexdigest())
    suffix = [""] * (len(hashes) + 1)
    for index in range(len(hashes) - 1, -1, -1):
        suffix[index] = hashlib.sha256((hashes[index] + suffix[index + 1]).encode()).hexdigest()
    if losses:
        loss_dynamic = base_dynamic or snapshot.other_tests_unsafe(path, loss=True)
        loss_hashes = [loss_sibling_context(node, value) for node, value in zip(nodes, hashes)]
        loss_prefix = [""]
        for value in loss_hashes:
            loss_prefix.append(hashlib.sha256((loss_prefix[-1] + value).encode()).hexdigest())
        loss_suffix = [""] * (len(loss_hashes) + 1)
        for index in range(len(loss_hashes) - 1, -1, -1):
            loss_suffix[index] = hashlib.sha256(
                (loss_hashes[index] + loss_suffix[index + 1]).encode()
            ).hexdigest()
    method_cache = {}
    scope_bindings = {id(tree): module_bindings}
    for index, (test, node) in enumerate(zip(entries, nodes)):
        context = shell + prefix[index] + suffix[index + 1]
        test["matchers"] = matcher_evidence(node, tree, snapshot, context, module_bindings, test_nodes, dynamic, owners, method_cache, setup_names)
        if losses:
            loss_context = shell + loss_prefix[index] + loss_suffix[index + 1]
            evidence = loss_evidence(node, test["name"], tree, snapshot, loss_context, module_bindings, scope_bindings, test_nodes, loss_dynamic, setup_names)
            if evidence is not None:
                test["loss"] = evidence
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
    snapshot = ProofSnapshot(request.get("proof"))
    results = []
    for item in request["files"]:
        try:
            source = base64.b64decode(item["bytes"], validate=True) if "bytes" in item else item["source"]
            results.append({"key": item["key"], "tests": scan(source, item["classes"], item["functions"], snapshot, item.get("path"), request.get("losses", False))})
        except (SyntaxError, ValueError, RecursionError) as error:
            version = "{}.{}".format(*sys.version_info[:2])
            message = f"{type(error).__name__}: {error} (parsed with Python {version})"
            results.append({"key": item["key"], "error": message})
    sys.stdout.buffer.write(json.dumps({"files": results}).encode("utf-8"))


if __name__ == "__main__":
    main()
