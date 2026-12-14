import ast
import builtins
import dis
import glob
import importlib.util
import inspect
import json
import multiprocessing.process
import os
import re
import shutil
import subprocess
import sys
import threading
import _thread
from collections import Counter
from pathlib import Path

child_spec = importlib.util.spec_from_file_location("sniff_census_child", Path(__file__).resolve().with_name("sniff_census_child.py"))
child = importlib.util.module_from_spec(child_spec)
child_spec.loader.exec_module(child)
inside = child.inside
redirect_to_snapshot = child.redirect_to_snapshot

sys.path.insert(0, os.getcwd())


def editable_finder_reaches(root, origin, runtime):
    if origin == root:
        return False
    for finder in sys.meta_path:
        module = sys.modules.get(getattr(finder, "__module__", None))
        mapping = getattr(module, "MAPPING", None)
        namespaces = getattr(module, "NAMESPACES", None)
        paths = list(mapping.values()) if isinstance(mapping, dict) else []
        if isinstance(namespaces, dict):
            paths += [entry for entries in namespaces.values() if isinstance(entries, (list, tuple)) for entry in entries]
        for path in paths:
            if isinstance(path, str) and os.path.isabs(path):
                path = Path(path).resolve()
                if inside(path, origin) and not inside(path, root) and not inside(path, runtime):
                    return True
    return False


census_paths = (Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve(), Path(sys.prefix).resolve())
ORIGIN_PATHS = redirect_to_snapshot(*census_paths) | editable_finder_reaches(*census_paths)

try:
    import pytest
except ImportError:
    pytest = None


def write_report(path, tests, state, reason, focused=None, collected=None, considered=None):
    Path(path).write_text(
        json.dumps({"tests": tests, "focused": focused or [], "state": state, "reason": reason, "collectedFiles": collected or [], "consideredFiles": considered or []}),
        encoding="utf-8",
    )


def node_path(node):
    return Path(str(getattr(node, "path", None) or node.fspath)).resolve()


if pytest is None:
    write_report(sys.argv[1], [], "unverified", "pytest is not installed in the selected Python environment")
    sys.exit(0)

version = re.match(r"^(\d+)\.(\d+)(?:\.(\d+))?", pytest.__version__)
if sys.version_info < (3, 8) or version is None or tuple(map(int, version.groups(default="0"))) < (5, 3, 0):
    write_report(sys.argv[1], [], "unverified", "Python 3.8 and pytest 5.3 or later are required for isolated assertion caches")
    sys.exit(0)

pytest_version = tuple(map(int, version.groups(default="0")))
if not (7, 2, 0) <= pytest_version < (10, 0, 0):
    write_report(sys.argv[1], [], "unverified", "pytest discovery is verified only for pytest 7.2 through 9.x")
    sys.exit(0)


class UnverifiedDiscovery(Exception):
    pass


class Census:
    def __init__(self, root, origin, cwd, selected, scratch):
        self.root = root
        self.origin = origin
        self.cwd = cwd
        self.selected = set(selected)
        self.raised = set()
        self.scratch = scratch
        self.support_dirs = {path.parent for path in selected if path.parent != cwd}
        self.collected_files = set()
        self.considered_files = set()
        self.items = []
        self.selected_items = []
        self.collection_finished = False
        self.focused = []
        self.reports = {}
        self.counts = Counter()
        self.issues = set()
        self.item_issues = {}
        self.count_issues = set()
        self.shared_fixture_setup = 0
        self.probing = False
        self.probe_seen = False
        self.probe = None
        self.current = None
        self.analyzed = {}
        self.source_assertions = {}
        self.discovery_verified = True
        self.pytest_dir = Path(pytest.__file__).resolve().parent
        import _pytest
        self.pytest_internal_dir = Path(_pytest.__file__).resolve().parent
        self.stdlib_dir = Path(os.__file__).resolve().parent
        self.runtime_dir = Path(sys.prefix).resolve()
        from _pytest.fixtures import FixtureDef
        self.fixture_finish = FixtureDef.finish.__code__
        self.thread_start = threading.Thread.start.__code__
        self.subprocess_start = subprocess.Popen.__init__.__code__
        self.multiprocessing_start = multiprocessing.process.BaseProcess.start.__code__
        self.pytest_raises = pytest.raises.__code__
        self.thread_calls = {getattr(_thread, name) for name in ("start_new_thread", "start_new") if hasattr(_thread, name)}
        self.process_calls = {getattr(os, name) for name in ("fork", "forkpty", "posix_spawn", "posix_spawnp", "system") if hasattr(os, name)}
        try:
            import _posixsubprocess
            if hasattr(_posixsubprocess, "fork_exec"):
                self.process_calls.add(_posixsubprocess.fork_exec)
        except ImportError:
            pass
        self.setting_profile = False
        self.audit_seen = False
        self.paths = {}
        self.project_files = {}
        self.live_files = {}
        self.categories = {}
        self.project_frames = 0
        self.helper = Path(__file__).resolve()
        self.watch = None

    def resolved(self, filename):
        if filename not in self.paths:
            path = Path(filename)
            self.paths[filename] = path.resolve() if path.is_absolute() else None
        return self.paths[filename]

    def category(self, filename):
        if filename not in self.categories:
            self.check_live_path(filename)
            path = self.resolved(filename)
            if path is None or path == self.helper or any(inside(path, directory) for directory in (self.scratch, self.pytest_dir, self.pytest_internal_dir)):
                category = "ignored"
            elif self.in_project(filename):
                category = "project"
            elif inside(path, self.stdlib_dir) and "site-packages" not in path.parts:
                category = "unittest" if "unittest" in path.parts else "stdlib"
            else:
                category = "library"
            self.categories[filename] = category
        elif self.live_files.get(filename):
            self.check_live_path(filename)
        return self.categories[filename]

    def in_project(self, filename):
        if filename not in self.project_files:
            path = self.resolved(filename)
            self.project_files[filename] = path is not None and inside(path, self.root) and not inside(path, self.runtime_dir)
        return self.project_files[filename]

    def watch_subprocesses(self):
        bootstrap = self.scratch / "child"
        bootstrap.mkdir()
        shutil.copyfile(child.__file__, bootstrap / "sitecustomize.py")
        self.watch = child.Watch(str(self.scratch / "subprocesses.log"), self.root, self.origin, self.runtime_dir)
        self.watch.follow_launches()
        os.environ["PYTHONPATH"] = os.pathsep.join(filter(None, (str(bootstrap), os.environ.get("PYTHONPATH"))))
        os.environ.update(SNIFF_CENSUS_ROOT=str(self.root), SNIFF_CENSUS_ORIGIN=str(self.origin), SNIFF_CENSUS_LOG=self.watch.log)

    def subprocess_started(self, frame=None):
        self.count_issue("assertions in subprocesses cannot be instrumented", frame or sys._getframe(1))

    def check_live_path(self, filename):
        if self.origin == self.root or not isinstance(filename, (str, bytes, os.PathLike)):
            return
        filename = os.fsdecode(filename)
        if filename not in self.live_files:
            path = self.resolved(filename)
            self.live_files[filename] = path is not None and path != self.helper and inside(path, self.origin) and not inside(path, self.root) and not inside(path, self.runtime_dir)
        if self.live_files[filename]:
            self.issue("Python imported code from the original checkout instead of the snapshot")

    def audit(self, event, args):
        if self.watch is not None:
            self.watch.process(event, args)
        try:
            if event == "exec":
                self.check_live_path(args[0].co_filename)
            elif event == "import" and len(args) > 1 and args[1]:
                self.check_live_path(args[1])
            elif event in ("os.fork", "os.forkpty", "os.posix_spawn", "os.system", "os.spawn", "subprocess.Popen", "_posixsubprocess.fork_exec"):
                self.subprocess_started()
            elif event == "_thread.start_new_thread":
                self.issue("assertions in spawned threads cannot be instrumented")
            elif event == "sys.setprofile" and not self.setting_profile:
                self.issue("the Python profiler was changed during pytest")
            elif event == "sniff_census.audit_probe":
                self.audit_seen = True
        except Exception:
            self.issues.add(child.REASONS["evidence"])

    def set_profile(self, profile):
        self.setting_profile = True
        try:
            sys.setprofile(profile)
        finally:
            self.setting_profile = False

    def watch_workers(self, frame, event, arg):
        try:
            if event == "c_call" and arg in self.thread_calls or event == "call" and frame.f_code is self.thread_start:
                self.issue("assertions in spawned threads cannot be instrumented")
            elif event == "c_call" and arg in self.process_calls or event == "call" and frame.f_code in (self.subprocess_start, self.multiprocessing_start):
                self.subprocess_started(frame)
        except Exception:
            self.issues.add(child.REASONS["evidence"])

    def check_loaded_modules(self):
        for module in list(sys.modules.values()):
            self.check_live_path(getattr(module, "__file__", None))

    def is_support(self, path):
        if path in self.selected or path.name == "conftest.py" and inside(path, self.cwd):
            return True
        return any(inside(path, directory) for directory in self.support_dirs)

    def issue(self, reason):
        self.issues.add(reason)
        if self.current is not None:
            self.item_issues.setdefault(self.current, set()).add(reason)

    def in_shared_fixture(self, frame):
        if self.shared_fixture_setup:
            return True
        while frame:
            if frame.f_code is self.fixture_finish:
                fixture = frame.f_locals.get("self")
                request = frame.f_locals.get("request")
                if getattr(request, "scope", getattr(fixture, "scope", None)) != "function":
                    return True
            frame = frame.f_back
        return False

    def count_issue(self, reason, frame=None):
        if self.in_shared_fixture(frame or sys._getframe(1)):
            return
        if self.current is None:
            self.issue(reason)
            return
        self.count_issues.add(reason)
        self.item_issues.setdefault(self.current, set()).add(reason)

    @pytest.hookimpl(hookwrapper=True, tryfirst=True)
    def pytest_load_initial_conftests(self, early_config):
        if (7, 3, 2) <= pytest_version < (7, 4, 0) and early_config.getini("testpaths"):
            raise UnverifiedDiscovery("pytest 7.3.2 can load unrelated conftests from testpaths; upgrade to pytest 7.4 or later, or downgrade to 7.3.1")
        probe_path = self.scratch / "sniff_census_probe.py"
        probe_path.write_text("def probe():\n    assert True\n", encoding="utf-8")
        sys.path.insert(0, str(self.scratch))
        names = {"sniff_census_probe"}
        for directory in self.support_dirs:
            for path in directory.rglob("*.py"):
                if any(part.startswith(".") or part in {"__pycache__", "node_modules"} for part in path.relative_to(directory).parts):
                    continue
                parts = list(path.relative_to(self.cwd).with_suffix("").parts)
                if parts and parts[-1] == "__init__":
                    parts.pop()
                for index in range(len(parts)):
                    name = ".".join(parts[index:])
                    if name and name not in sys.modules and all(part.isidentifier() for part in parts[index:]):
                        names.add(name)
        pytest.register_assert_rewrite(*names)
        try:
            import sniff_census_probe
            self.probe = sniff_census_probe.probe
        except Exception:
            self.issue("pytest assertion instrumentation could not be initialized")
        namespace = early_config.known_args_namespace
        original = namespace.file_or_dir
        try:
            if namespace.pyargs:
                raise ValueError("package-name selection")
            if pytest_version < (7, 4, 0):
                paths = list(original)
                if not paths and early_config.invocation_params.dir == early_config.rootpath:
                    for path in early_config.getini("testpaths"):
                        paths.extend(sorted(glob.iglob(path, recursive=True)))
                if not paths:
                    paths = [str(early_config.invocation_params.dir)]
            else:
                paths, _ = early_config._decide_args(
                    args=original,
                    pyargs=namespace.pyargs,
                    testpaths=early_config.getini("testpaths"),
                    invocation_dir=early_config.invocation_params.dir,
                    rootpath=early_config.rootpath,
                    warn=False,
                )
            roots = [(self.cwd / path.partition("::")[0]).resolve() for path in paths]
            eligible = [path for path in self.selected if any(inside(path, root) for root in roots)]
            namespace.file_or_dir = list(map(str, eligible)) or [str(probe_path)]
        except Exception:
            self.discovery_verified = False
            self.issue("pytest discovery roots could not be verified")
            namespace.file_or_dir = [str(probe_path)]
        try:
            yield
        finally:
            namespace.file_or_dir = original

    def pytest_configure(self, config):
        if not self.discovery_verified or config.getoption("pyargs", default=False):
            self.issue("pytest package-name selection cannot be verified")
            config.args[:] = []
        else:
            selected_args = []
            for arg in config.args:
                name, separator, _ = arg.partition("::")
                path = (self.cwd / name).resolve()
                if any(inside(selected, path) for selected in self.selected):
                    selected_args.append(arg)
                    if separator:
                        self.issue("pytest selects individual test nodes")
            config.args[:] = selected_args
        if config.getoption("numprocesses", default=0) not in (None, 0, "0"):
            self.issue("parallel pytest workers cannot be instrumented")
        if sys.flags.optimize:
            self.issue("optimized Python disables assertions")
        if not config.getini("enable_assertion_pass_hook") or config.getoption("assertmode") != "rewrite":
            self.issue("pytest assertion instrumentation is disabled")

    def ignore_unselected(self, path, outcome):
        resolved = Path(str(path)).resolve()
        if resolved in self.selected and outcome.get_result() is not True:
            self.considered_files.add(resolved)
        elif not any(inside(selected, resolved) for selected in self.selected):
            outcome.force_result(True)

    if pytest_version >= (7, 0, 0):
        @pytest.hookimpl(hookwrapper=True, tryfirst=True)
        def pytest_ignore_collect(self, collection_path):
            outcome = yield
            self.ignore_unselected(collection_path, outcome)
    else:
        @pytest.hookimpl(hookwrapper=True, tryfirst=True)
        def pytest_ignore_collect(self, path):
            outcome = yield
            self.ignore_unselected(path, outcome)

    def pytest_collectstart(self, collector):
        path = getattr(collector, "path", None) or getattr(collector, "fspath", None)
        if path is not None:
            resolved = Path(str(path)).resolve()
            if resolved in self.selected:
                self.collected_files.add(resolved)
                self.considered_files.add(resolved)

    def pytest_collectreport(self, report):
        if report.failed or report.skipped:
            self.issue("pytest collection failed or skipped a collector")

    def pytest_itemcollected(self, item):
        self.items.append(item.nodeid)

    def pytest_deselected(self, items):
        if items:
            self.issue("pytest deselected collected tests")

    def pytest_collection_finish(self, session):
        self.collection_finished = True
        self.selected_items = list(session.items)
        if Counter(self.items) != Counter(item.nodeid for item in session.items):
            self.issue("pytest collection was filtered or changed")
        if len({item.nodeid for item in session.items}) != len(session.items):
            self.issue("pytest produced duplicate test identities")
        for item in session.items:
            if node_path(item) not in self.selected:
                self.issue("pytest collected a test outside the selected files")
            if inspect.iscoroutinefunction(getattr(item, "obj", None)):
                self.issue("asynchronous test execution cannot be fully instrumented")
        names = {getattr(impl.plugin, "__name__", "") for impl in session.config.hook.pytest_collection_modifyitems.get_hookimpls()}
        known = {
            "only": "pytest_only.plugin" in names,
            "focus": "pytest_autofocus.plugin" in names,
        }
        active = {
            "only": known["only"] and session.config.getoption("enable_only", default=False),
            "focus": known["focus"] and session.config.getoption("auto_focus", default=False),
        }
        for item in session.items:
            marks = {name for name in known if item.get_closest_marker(name) is not None}
            if any(not known[name] for name in marks):
                self.issue("pytest focus markers cannot be verified for this plugin")
            if any(active[name] for name in marks):
                path = node_path(item)
                if path in self.selected:
                    line = item.location[1]
                    self.focused.append({
                        "file": path.relative_to(self.root).as_posix(),
                        "name": item.nodeid.partition("::")[2] or item.name,
                        "line": line + 1 if isinstance(line, int) and line >= 0 else None,
                    })

    def pytest_runtest_logreport(self, report):
        if report.outcome == "passed" and (report.nodeid, report.when) in self.raised:
            self.issue("pytest reported a passing phase that raised")
        phases = self.reports.setdefault(report.nodeid, {})
        if report.when in phases:
            self.issue("pytest reported a test phase more than once")
        phases[report.when] = (report.outcome, hasattr(report, "wasxfail"))

    @pytest.hookimpl(hookwrapper=True)
    def pytest_runtest_makereport(self, item, call):
        yield
        if call.excinfo is not None:
            self.raised.add((item.nodeid, call.when))
        if call.excinfo is not None and isinstance(call.excinfo.value, (ImportError, FileNotFoundError, PermissionError, pytest.FixtureLookupError)):
            self.issue("a required Python dependency or pytest fixture is unavailable")

    @pytest.hookimpl(hookwrapper=True, tryfirst=True)
    def pytest_fixture_setup(self, request):
        shared = request.scope != "function"
        if shared:
            self.shared_fixture_setup += 1
        try:
            yield
        finally:
            if shared:
                self.shared_fixture_setup -= 1

    def pytest_assertion_pass(self, item, lineno, orig, expl):
        if self.probing:
            self.probe_seen = True
            return
        frame = sys._getframe(1)
        if self.in_shared_fixture(frame):
            return
        while frame:
            path = self.resolved(frame.f_code.co_filename)
            if path is not None:
                if self.in_project(frame.f_code.co_filename) and path != self.helper:
                    if not self.is_support(path):
                        self.count_issue("an assertion ran outside the instrumented test files and helpers")
                    else:
                        self.counts[item.nodeid] += 1
                    return
            frame = frame.f_back
        self.count_issue("an assertion's source could not be identified")

    def source_nodes(self, path, code):
        try:
            if path not in self.source_assertions:
                tree = ast.parse(path.read_bytes(), filename=str(path))
                self.source_assertions[path] = tree
            tree = self.source_assertions[path]
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == code.co_name:
                    start = min([node.lineno, *(decorator.lineno for decorator in node.decorator_list)])
                    if start == code.co_firstlineno:
                        return list(ast.walk(node))
            lines = [line for _, line in dis.findlinestarts(code) if line is not None]
            end = max(lines, default=code.co_firstlineno)
            return [node for node in ast.walk(tree) if hasattr(node, "lineno") and code.co_firstlineno <= node.lineno <= end]
        except (OSError, SyntaxError, UnicodeError, ValueError):
            return None

    def profile(self, frame, event, arg):
        try:
            self.observe(frame, event, arg)
        except Exception:
            self.issues.add(child.REASONS["evidence"])

    def observe(self, frame, event, arg):
        if self.probing:
            return
        self.watch_workers(frame, event, arg)
        if event == "c_call" and arg in (builtins.exec, builtins.eval, builtins.compile):
            source = self.resolved(frame.f_code.co_filename)
            if source is not None and inside(source, self.root):
                self.issue("dynamic Python code cannot be fully instrumented")
            return
        if event == "return":
            if self.category(frame.f_code.co_filename) == "project":
                self.project_frames = max(0, self.project_frames - 1)
            return
        if event != "call":
            return
        code = frame.f_code
        if self.category(code.co_filename) == "project":
            self.project_frames += 1
        if code is self.pytest_raises:
            self.count_issue("pytest.raises and non-assert-statement checks are not counted", frame)
            return
        category = self.category(code.co_filename)
        if category == "ignored" or frame.f_globals.get("__name__", "").startswith("pluggy."):
            return
        path = self.resolved(code.co_filename)
        in_project = category == "project"
        if in_project and code.co_flags & (inspect.CO_COROUTINE | inspect.CO_ASYNC_GENERATOR):
            self.issue("asynchronous test execution cannot be fully instrumented")
        if not in_project:
            if category in ("stdlib", "unittest"):
                if category == "unittest" and code.co_name.startswith("assert"):
                    self.count_issue("unittest assertions are not counted by pytest", frame)
                return
            if not self.project_frames:
                return
        key = (code, "@pytest_ar" in frame.f_globals)
        reasons = self.analyzed.get(key)
        if reasons is None:
            names = set(code.co_names)
            reasons = set()
            instructions = list(dis.get_instructions(code))
            if "raises" in names or any(instruction.opname in ("LOAD_ATTR", "LOAD_METHOD") and (str(instruction.argval).startswith("assert") or instruction.argval == "fail") for instruction in instructions):
                reasons.add("pytest.raises and non-assert-statement checks are not counted")
            if any(frame.f_globals.get(name) is pytest.raises or frame.f_globals.get(name) is pytest.fail for name in names):
                reasons.add("pytest.raises and non-assert-statement checks are not counted")
            nodes = None
            if "AssertionError" in names or "@pytest_ar" not in frame.f_globals:
                nodes = self.source_nodes(path, code)
            if "AssertionError" in names and (nodes is None or any(
                isinstance(node, ast.Raise) and (
                    isinstance(node.exc, ast.Name) and node.exc.id == "AssertionError"
                    or isinstance(node.exc, ast.Call) and isinstance(node.exc.func, ast.Name) and node.exc.func.id == "AssertionError"
                ) for node in nodes
            )):
                reasons.add("explicit AssertionError checks are not counted")
            if "@pytest_ar" not in frame.f_globals:
                if any(instruction.opname == "LOAD_ASSERTION_ERROR" for instruction in instructions) or nodes is None or any(isinstance(node, ast.Assert) for node in nodes):
                    reasons.add("an executed assertion is not rewritten by pytest")
                if in_project and path in self.selected:
                    reasons.add("a selected test module was not rewritten by pytest")
            self.analyzed[key] = reasons
        for reason in reasons:
            if reason == "a selected test module was not rewritten by pytest":
                self.issue(reason)
            else:
                self.count_issue(reason, frame)

    @pytest.hookimpl(hookwrapper=True, tryfirst=True)
    def pytest_runtest_protocol(self, item, nextitem):
        self.current = item.nodeid
        previous = sys.getprofile()
        if previous != self.watch_workers:
            self.issue("the Python profiler was changed during pytest")
        self.project_frames = 0
        self.set_profile(self.profile)
        try:
            yield
        finally:
            if sys.getprofile() != self.profile:
                self.issue("the Python profiler was changed during a test")
            self.set_profile(previous)
            self.current = None

    def check_probe(self):
        self.probe_seen = False
        self.probing = True
        try:
            if self.probe is not None:
                self.probe()
        finally:
            self.probing = False
        if not self.probe_seen:
            self.issue("pytest did not report the assertion instrumentation probe")

    @pytest.hookimpl(hookwrapper=True, tryfirst=True)
    def pytest_runtest_setup(self, item):
        self.check_probe()
        yield

    @pytest.hookimpl(hookwrapper=True, tryfirst=True)
    def pytest_runtest_call(self, item):
        self.check_probe()
        yield

    @pytest.hookimpl(hookwrapper=True, tryfirst=True)
    def pytest_runtest_teardown(self, item, nextitem):
        self.check_probe()
        yield

    def result(self, exit_code):
        tests = []
        self.check_loaded_modules()
        if self.watch is not None:
            for reason in self.watch.verify():
                self.issue(reason)
        if not self.collection_finished:
            self.issue("pytest did not complete collection")
        for item in self.selected_items:
            path = node_path(item)
            if path not in self.selected:
                continue
            phases = self.reports.get(item.nodeid, {})
            setup = phases.get("setup")
            if setup is None or "teardown" not in phases or setup[0] == "passed" and "call" not in phases:
                self.issue("pytest did not complete every test phase")
            if any(outcome == "failed" for outcome, _ in phases.values()):
                status = "failed"
            elif any(outcome == "skipped" or xfail for outcome, xfail in phases.values()):
                status = "skipped"
            else:
                status = "passed"
            name = item.nodeid.partition("::")[2] or item.name
            location = item.location[1]
            tests.append({
                "file": path.relative_to(self.root).as_posix(),
                "name": name,
                "status": status,
                "assertions": None if status != "passed" or item.nodeid in self.item_issues else self.counts[item.nodeid],
                "line": location + 1 if isinstance(location, int) and location >= 0 else None,
            })
        if exit_code not in (0, 1, 5):
            self.issue("pytest did not complete normally")
        if exit_code == 5 and tests:
            self.issue("pytest reported no tests despite collected items")
        if exit_code == 1 and not any(test["status"] == "failed" for test in tests):
            self.issue("pytest failed without a reported test failure")
        if self.issues:
            return tests, "unverified", "; ".join(sorted(self.issues))
        if any(test["status"] == "failed" for test in tests):
            return tests, "failed", "pytest reported a test failure"
        reason = None if not self.count_issues else "Some assertion counts are unavailable: " + "; ".join(sorted(self.count_issues))
        return tests, "ok", reason


report_path = sys.argv[1]
root = Path(sys.argv[2]).resolve()
cwd = Path.cwd().resolve()
origin = Path(sys.argv[3]).resolve()
scratch = Path(sys.argv[4]).resolve()
files = [Path(path).resolve() for path in sys.argv[5:]]
if not sys.pycache_prefix or Path(sys.pycache_prefix).resolve() != scratch / "bytecode":
    write_report(report_path, [], "unverified", "Python did not enable the isolated assertion cache")
    sys.exit(0)
census = Census(root, origin, cwd, files, scratch)
try:
    if ORIGIN_PATHS:
        census.watch_subprocesses()
    census.check_loaded_modules()
    sys.addaudithook(census.audit)
    sys.audit("sniff_census.audit_probe")
    if not census.audit_seen:
        census.issue("worker audit monitoring could not be installed")
    if any(thread is not threading.main_thread() for thread in threading.enumerate()):
        census.issue("pre-existing threads cannot be instrumented")
    previous = sys.getprofile()
    if previous is not None:
        census.issue("an existing Python profiler prevents complete instrumentation")
    census.set_profile(census.watch_workers)
    try:
        result = pytest.main(
            ["--assert=rewrite", "-o", "enable_assertion_pass_hook=true", "-o", f"cache_dir={scratch / 'pytest-cache'}"],
            plugins=[census],
        )
    finally:
        if sys.getprofile() != census.watch_workers:
            census.issue("the Python profiler was changed during pytest")
        census.set_profile(previous)
    tests, state, reason = census.result(int(result))
    write_report(report_path, tests, state, reason, census.focused, sorted(path.relative_to(root).as_posix() for path in census.collected_files), sorted(path.relative_to(root).as_posix() for path in census.considered_files))
except UnverifiedDiscovery as error:
    write_report(report_path, [], "unverified", str(error))
except Exception:
    write_report(report_path, [], "unverified", "pytest census instrumentation failed")
