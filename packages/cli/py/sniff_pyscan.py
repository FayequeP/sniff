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


def skip_marks(nodes):
    marks = []
    for root in nodes:
        for node in ast.walk(root):
            if isinstance(node, (ast.Attribute, ast.Name)):
                name = dotted(node)
                last = name.rsplit(".", 1)[-1]
                parent = name.rsplit(".", 2)[-2] if name.count(".") else ""
                if last in SKIP_MARKS and (parent in ("mark", "unittest") or name == last):
                    marks.append(name)
    return marks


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


def is_test_class(cls):
    return cls.name.startswith("Test") or any(dotted(b).endswith("TestCase") for b in cls.bases)


def collect(body, prefix, inherited, tests):
    for stmt in body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and stmt.name.startswith("test"):
            total, strict, loose = assertion_counts(stmt)
            tests[prefix + stmt.name] = {
                "name": prefix + stmt.name,
                "line": stmt.lineno,
                "hash": body_hash(stmt),
                "assertions": total,
                "strict": strict,
                "loose": loose,
                "skips": sorted(inherited + skip_marks(stmt.decorator_list) + skip_calls(stmt.body)),
            }
        elif isinstance(stmt, ast.ClassDef) and is_test_class(stmt):
            marks = inherited + skip_marks(stmt.decorator_list) + module_level_marks(stmt.body)
            collect(stmt.body, prefix + stmt.name + "::", marks, tests)


def scan(source):
    tree = ast.parse(source)
    defs = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
    module_marks = module_level_marks(tree.body) + skip_calls(
        [stmt for stmt in tree.body if not isinstance(stmt, defs)]
    )
    tests = {}
    collect(tree.body, "", module_marks, tests)
    return list(tests.values())


def main():
    warnings.simplefilter("ignore")
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    results = []
    for item in request["files"]:
        try:
            results.append({"key": item["key"], "tests": scan(item["source"])})
        except (SyntaxError, ValueError, RecursionError) as error:
            results.append({"key": item["key"], "error": f"{type(error).__name__}: {error}"})
    sys.stdout.buffer.write(json.dumps({"files": results}).encode("utf-8"))


if __name__ == "__main__":
    main()
