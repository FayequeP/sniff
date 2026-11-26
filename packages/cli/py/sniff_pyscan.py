"""Extract pytest/unittest test facts from Python sources for sniff's weakening rules.

Reads {"files": [{"key": str, "source": str}]} as JSON on stdin and writes
{"files": [{"key": str, "tests": [...]} | {"key": str, "error": str}]} to stdout.
Stdlib only; run as "python3 -I sniff_pyscan.py" on Python 3.10 or newer.
"""

import ast
import hashlib
import json
import sys
import warnings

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


def skip_marks(nodes):
    marks = []
    called = set()
    for root in nodes:
        for node in ast.walk(root):
            if isinstance(node, ast.Call) and mark_name(node.func):
                name = mark_name(node.func)
                called.add(id(node.func))
                conditions = mark_conditions(node, name)
                if conditions:
                    name += "(" + ", ".join(ast.unparse(c) for c in conditions) + ")"
                marks.append(name)
            elif id(node) not in called and mark_name(node):
                marks.append(mark_name(node))
    return marks


def is_parametrize(node):
    return isinstance(node, ast.Call) and dotted(node.func).endswith("mark.parametrize")


def argument(call, index, keyword):
    if len(call.args) > index:
        return call.args[index]
    return next((k.value for k in call.keywords if k.arg == keyword), None)


def constant(node):
    return node.value if isinstance(node, ast.Constant) else None


def param_rows(decorator):
    names = argument(decorator, 0, "argnames")
    values = argument(decorator, 1, "argvalues")
    if not isinstance(values, (ast.List, ast.Tuple)):
        return []
    ids = argument(decorator, 3, "ids")
    ids = ids.elts if isinstance(ids, (ast.List, ast.Tuple)) else []
    group = constant(names) if isinstance(constant(names), str) else ast.unparse(names)
    rows = []
    for index, value in enumerate(values.elts):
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
        rows.append({"group": group, "key": key, "skips": sorted(marks)})
    return rows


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


def body_hash(fn):
    dump = ast.dump(ast.Module(body=fn.body, type_ignores=[]))
    return hashlib.sha256(dump.encode()).hexdigest()[:16]


def is_case(cls, cases):
    return any(dotted(b).endswith("TestCase") or dotted(b) in cases for b in cls.bases)


def collect(body, prefix, inherited, tests, cases):
    for stmt in body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and stmt.name.startswith("test"):
            total, strict, loose = assertion_counts(stmt)
            decorators = [d for d in stmt.decorator_list if not is_parametrize(d)]
            rows = [row for d in stmt.decorator_list if is_parametrize(d) for row in param_rows(d)]
            tests[prefix + stmt.name] = {
                "name": prefix + stmt.name,
                "line": stmt.lineno,
                "hash": body_hash(stmt),
                "assertions": total,
                "strict": strict,
                "loose": loose,
                "skips": sorted(inherited + skip_marks(decorators) + skip_calls(stmt.body)),
                "rows": rows,
            }
        elif isinstance(stmt, ast.ClassDef):
            if is_case(stmt, cases):
                cases.add(stmt.name)
            elif not stmt.name.startswith("Test"):
                continue
            marks = inherited + skip_marks(stmt.decorator_list) + module_level_marks(stmt.body)
            collect(stmt.body, prefix + stmt.name + "::", marks, tests, cases)


def scan(source):
    tree = ast.parse(source)
    defs = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
    module_marks = module_level_marks(tree.body) + skip_calls(
        [stmt for stmt in tree.body if not isinstance(stmt, defs)]
    )
    tests = {}
    collect(tree.body, "", module_marks, tests, set())
    return list(tests.values())


def main():
    warnings.simplefilter("ignore")
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    results = []
    for item in request["files"]:
        try:
            results.append({"key": item["key"], "tests": scan(item["source"])})
        except (SyntaxError, ValueError, RecursionError) as error:
            version = "{}.{}".format(*sys.version_info[:2])
            message = f"{type(error).__name__}: {error} (parsed with Python {version})"
            results.append({"key": item["key"], "error": message})
    sys.stdout.buffer.write(json.dumps({"files": results}).encode("utf-8"))


if __name__ == "__main__":
    main()
