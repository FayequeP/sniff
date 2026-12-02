"""Sniff's helper for mutmut 3.8: find the functions a diff touches, and map mutants to lines.

Stdlib only; run it as `python3 -I sniff_mutmut.py <command> <project_dir> ...`.

scan <project_dir>          stdin {"files": [{"path", "ranges": [{"start", "end"}]}]}
                            stdout {"functions": [{"file", "class", "name", "lines"}],
                                    "skipped": [{"file", "lines", "reason"}]}
map <project_dir>           stdin {"files": [path], "modules": {path: module}, "globs": [glob]}
                            stdout {"meta_files", "matched", "mutants": [{"key", "file", "function",
                                    "status", "tests", "line", "end_line", "original",
                                    "replacement"} | {"key", ..., "tests", "error"}]}
"""

import ast
import fnmatch
import json
import re
import sys
from pathlib import Path

SEP = "\u01c1"
STATUS = {1: "killed", 3: "killed", 0: "survived", 5: "no_tests", 33: "no_tests", 34: "skipped",
          36: "timeout", 24: "timeout", -24: "timeout", 152: "timeout", 255: "timeout",
          37: "caught_by_type_check", -11: "segfault", -9: "segfault"}
FUNCTION = (ast.FunctionDef, ast.AsyncFunctionDef)


def is_mutable(node):
    """mutmut 3.8 skips every decorated function except a single bare staticmethod or classmethod."""
    decorators = node.decorator_list
    return not decorators or (len(decorators) == 1 and isinstance(decorators[0], ast.Name)
                              and decorators[0].id in ("staticmethod", "classmethod"))


def regions(tree):
    """Yield (start, end, class_name, function_name | None) for every top-level statement span."""
    for node in tree.body:
        if isinstance(node, FUNCTION):
            yield node.lineno, node.end_lineno, None, node.name if is_mutable(node) else None
        elif isinstance(node, ast.ClassDef):
            for child in node.body:
                if isinstance(child, FUNCTION):
                    yield child.lineno, child.end_lineno, node.name, child.name if is_mutable(child) else None
                elif isinstance(child, ast.ClassDef):
                    yield child.lineno, child.end_lineno, node.name, None
        elif any(isinstance(n, (*FUNCTION, ast.ClassDef)) for n in ast.walk(node)):
            yield node.lineno, node.end_lineno, None, None


def scan_file(project, path, ranges):
    lines = (project / path).read_text(encoding="utf-8").split("\n")
    tree = ast.parse("\n".join(lines))
    changed = sorted({n for r in ranges for n in range(r["start"], r["end"] + 1)
                      if n <= len(lines) and lines[n - 1].strip() and not lines[n - 1].lstrip().startswith("#")})
    owner = {}
    for start, end, cls, name in regions(tree):
        for n in range(start, end + 1):
            owner[n] = (cls, name)
    functions, not_mutable, outside = {}, [], []
    for n in changed:
        if n not in owner:
            outside.append(n)
        elif owner[n][1] is None:
            not_mutable.append(n)
        else:
            functions.setdefault(owner[n], []).append(n)
    skipped = [{"file": path, "lines": found, "reason": reason}
               for found, reason in ((outside, "outside_function"), (not_mutable, "not_mutable")) if found]
    return [{"file": path, "class": cls, "name": name, "lines": found}
            for (cls, name), found in functions.items()], skipped


def scan(project):
    functions, skipped = [], []
    for entry in json.load(sys.stdin)["files"]:
        found, missed = scan_file(project, entry["path"], entry["ranges"])
        functions += found
        skipped += missed
    return {"functions": functions, "skipped": skipped}


def parse_key(key):
    func_part = key.rpartition(".")[2].partition("__mutmut_")[0]
    if func_part.startswith("x" + SEP):
        _, cls, name = func_part.split(SEP)
        return cls, name, func_part
    return None, func_part[2:], func_part


def find_defs(tree, cls, name):
    body = tree.body
    if cls is not None:
        body = [s for n in tree.body if isinstance(n, ast.ClassDef) and n.name == cls for s in n.body]
    return [n for n in body if isinstance(n, FUNCTION) and n.name == name]


def overload_imports(tree):
    names, modules = set(), set()
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module in ("typing", "typing_extensions"):
            names.update(alias.asname or alias.name for alias in node.names if alias.name == "overload")
        elif isinstance(node, ast.Import):
            modules.update(alias.asname or alias.name for alias in node.names
                           if alias.name in ("typing", "typing_extensions"))
    return names, modules


def is_overload(node, names, modules):
    return any((isinstance(dec, ast.Name) and dec.id in names) or
               (isinstance(dec, ast.Attribute) and dec.attr == "overload" and
                isinstance(dec.value, ast.Name) and dec.value.id in modules)
               for dec in node.decorator_list)


def segment(lines, node, old_name, new_name):
    seg = lines[node.lineno - 1:node.end_lineno]
    seg[0] = re.sub(r"(\bdef\s+)" + re.escape(old_name) + r"(?!\w)", lambda m: m.group(1) + new_name, seg[0], count=1)
    return seg


def map_file(project, rel, module, globs, tests_by_function, matched):
    meta_path = project / "mutants" / (rel + ".meta")
    exit_codes = json.loads(meta_path.read_text(encoding="utf-8"))["exit_code_by_key"]
    if not isinstance(exit_codes, dict):
        raise ValueError("mutmut result metadata is not a mapping")
    mut_lines = (project / "mutants" / rel).read_text(encoding="utf-8").split("\n")
    mut_tree = ast.parse("\n".join(mut_lines))
    nodes = [child for node in mut_tree.body
             for child in (node.body if isinstance(node, ast.ClassDef) else [node])]
    keys = [f"{module}.{node.name}" if module else node.name for node in nodes
            if isinstance(node, FUNCTION) and re.search(r"__mutmut_[0-9]+$", node.name)]
    keys = [key for key in keys if any(fnmatch.fnmatchcase(key, g) for g in globs)]
    generated = set(keys)
    missing = [key for key in keys if exit_codes.get(key) is None]
    unexpected = [key for key in exit_codes if any(fnmatch.fnmatchcase(key, g) for g in globs)
                  and key not in generated]
    if missing or unexpected:
        raise ValueError("mutmut did not report results for every selected mutant or its generated code: " +
                         ", ".join((missing + unexpected)[:5]))
    matched.extend(keys)
    if not keys:
        return
    src_lines = (project / rel).read_text(encoding="utf-8").split("\n")
    src_tree = ast.parse("\n".join(src_lines))
    names, modules = overload_imports(src_tree)
    for key in keys:
        code = exit_codes[key]
        cls, name, mangled = parse_key(key)
        mutant_name = key.rpartition(".")[2]
        record = {"key": key, "file": rel, "function": f"{cls}.{name}" if cls else name,
                  "status": STATUS.get(code, "suspicious"),
                  "tests": sorted(tests_by_function.get(key.partition("__mutmut_")[0], []))}
        src_defs = [node for node in find_defs(src_tree, cls, name) if not is_overload(node, names, modules)]
        if len(src_defs) > 1:
            yield {**record, "error": "ambiguous_function"}
            continue
        orig_defs = find_defs(mut_tree, cls, mangled + "__mutmut_orig")
        mut_defs = find_defs(mut_tree, cls, mutant_name)
        if not (src_defs and orig_defs and mut_defs):
            yield {**record, "error": "function_not_found"}
            continue
        src_def = src_defs[0]
        orig = segment(mut_lines, orig_defs[0], mangled + "__mutmut_orig", name)
        if orig != src_lines[src_def.lineno - 1:src_def.end_lineno]:
            yield {**record, "error": "orig_copy_mismatch"}
            continue
        mutant = segment(mut_lines, mut_defs[0], mutant_name, name)
        if orig == mutant:
            yield {**record, "error": "no_diff"}
            continue
        first = 0
        while first < min(len(orig), len(mutant)) and orig[first] == mutant[first]:
            first += 1
        orig_end, mutant_end = len(orig), len(mutant)
        while orig_end > first and mutant_end > first and orig[orig_end - 1] == mutant[mutant_end - 1]:
            orig_end -= 1
            mutant_end -= 1
        ambiguous_deletion = (mutant_end == first and first > 0 and orig_end > first and
                              orig[first - 1] == orig[orig_end - 1])
        ambiguous_insertion = (orig_end == first and first > 0 and mutant_end > first and
                               mutant[first - 1] == mutant[mutant_end - 1])
        if ambiguous_deletion or ambiguous_insertion:
            yield {**record, "error": "ambiguous_mutation"}
            continue
        last = max(orig_end, first + 1)
        yield {**record, "line": src_def.lineno + first, "end_line": src_def.lineno + last - 1,
               "original": "\n".join(s.strip() for s in orig[first:last]),
               "replacement": "\n".join(s.strip() for s in mutant[first:mutant_end])}


def map_mutants(project, request):
    globs = request["globs"]
    stats_path = project / "mutants" / "mutmut-stats.json"
    tests = json.loads(stats_path.read_text(encoding="utf-8")).get("tests_by_mangled_function_name", {}) \
        if stats_path.exists() else {}
    metas = [rel for rel in request["files"] if (project / "mutants" / (rel + ".meta")).is_file()]
    matched = []
    mutants = [r for rel in metas for r in map_file(project, rel, request["modules"][rel], globs, tests, matched)]
    return {"meta_files": len(metas), "matched": len(matched), "mutants": mutants}


def main():
    command, project = sys.argv[1], Path(sys.argv[2]).resolve()
    result = scan(project) if command == "scan" else map_mutants(project, json.load(sys.stdin))
    json.dump(result, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
