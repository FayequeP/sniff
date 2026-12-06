import _thread
import atexit
import os
import sys
from collections import Counter
from pathlib import Path

PROCESS_EVENTS = {"os.exec", "os.fork", "os.forkpty", "os.posix_spawn", "os.spawn", "os.startfile", "os.system", "_posixsubprocess.fork_exec"}
SUBPROCESS_INTERNAL = {"os.posix_spawn", "_posixsubprocess.fork_exec"}
REASONS = {
    "origin": "a subprocess imported code from the original checkout",
    "bootstrap": "a subprocess did not run the census bootstrap, so its imports cannot be verified",
    "program": "a subprocess started a program other than the census Python while the Python path points into the original checkout",
    "process": "a process was started outside subprocess while the Python path points into the original checkout",
    "raised": "a subprocess launch raised, so the census cannot prove whether a program ran",
    "evidence": "the census could not record evidence",
    "unfinished": "a subprocess did not reach the census exit callback without a recorded census fault",
}


def append(log, line):
    descriptor = os.open(log, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    try:
        os.write(descriptor, (line + "\n").encode())
    finally:
        os.close(descriptor)


def inside(path, root):
    return path == root or root in path.parents


def redirect_to_snapshot(root, origin, runtime):
    if origin == root:
        return False
    live = False
    for index, entry in enumerate(sys.path):
        if not entry:
            continue
        path = Path(entry).resolve()
        if not inside(path, origin) or inside(path, root) or inside(path, runtime):
            continue
        live = True
        target = root / path.relative_to(origin)
        if target.is_dir():
            sys.path[index] = str(target)
    return live


class Watch:
    def __init__(self, log, root, origin, runtime):
        self.log = log
        self.root = root
        self.origin = origin
        self.runtime = runtime
        self.python = os.path.realpath(sys.executable)
        self.live = {}
        self.reported = set()
        self.spawns = 0
        self.attempts = {}
        self.checked_in = None

    def write(self, line):
        append(self.log, line)

    def report(self, kind):
        if kind not in self.reported:
            self.reported.add(kind)
            self.write(kind)

    def fault(self):
        self.reported.add("evidence")
        try:
            self.write("evidence")
        except Exception:
            pass

    def finish(self):
        # A done record means this exit callback ran with no recorded census fault, not that the process exited; atexit cleanup registered earlier still runs afterwards.
        try:
            if self.checked_in is not None and "evidence" not in self.reported:
                self.write(f"done {os.getpid()} {self.checked_in}")
        except Exception:
            pass

    def check(self, filename):
        if not isinstance(filename, (str, bytes, os.PathLike)):
            return
        filename = os.fsdecode(filename)
        if filename not in self.live:
            path = Path(filename)
            path = path.resolve() if path.is_absolute() else None
            self.live[filename] = path is not None and inside(path, self.origin) and not inside(path, self.root) and not inside(path, self.runtime)
        if self.live[filename]:
            self.report("origin")

    def runs_census_python(self, executable, cwd, env):
        try:
            executable = os.fsdecode(executable)
            base = os.getcwd() if cwd is None else os.fsdecode(cwd)
            directories = [""] if os.path.dirname(executable) else map(os.fsdecode, os.get_exec_path(env))
            for directory in directories:
                path = os.path.join(base, directory, executable)
                if os.path.isfile(path) and os.access(path, os.X_OK):
                    return os.path.realpath(path) == self.python
            return False
        except Exception:
            return False

    def follow_launches(self):
        import subprocess
        launch = subprocess.Popen._execute_child

        def _execute_child(popen, *args, **kwargs):
            attempt = {}
            try:
                attempts = self.attempts.setdefault(_thread.get_ident(), [])
                attempts.append(attempt)
            except Exception:
                self.fault()
                return launch(popen, *args, **kwargs)
            try:
                return launch(popen, *args, **kwargs)
            except BaseException as error:
                attempt["error"] = error
                raise
            finally:
                try:
                    if attempts.pop() is not attempt:
                        raise RuntimeError("unbalanced subprocess launches")
                    self.settle(popen, attempt, subprocess.SubprocessError)
                except Exception:
                    self.fault()

        subprocess.Popen._execute_child = _execute_child

    def settle(self, popen, attempt, subprocess_error):
        if "program" not in attempt:
            return
        error = attempt.get("error")
        created = getattr(popen, "_child_created", True)
        if error is None:
            if attempt["program"]:
                self.report("program")
        elif isinstance(error, OSError) and not created or isinstance(error, (OSError, subprocess_error)) and created and popen.returncode is not None:
            self.spawns -= 1
            self.write(f"failed {os.getpid()}")
        else:
            self.report("raised")
            if attempt["program"]:
                self.report("program")

    def process(self, event, args):
        try:
            if event == "subprocess.Popen":
                self.spawns += 1
                program = not self.runs_census_python(args[0], args[2], args[3])
                attempts = self.attempts.get(_thread.get_ident())
                attempt = attempts[-1] if attempts else None
                if attempt is None:
                    if program:
                        self.report("program")
                else:
                    attempt["program"] = program
                self.write(f"spawn {os.getpid()}")
            elif event in PROCESS_EVENTS and not (event in SUBPROCESS_INTERNAL and sys._getframe(2).f_globals.get("__name__") == "subprocess"):
                self.report("process")
        except Exception:
            self.fault()

    def audit(self, event, args):
        if event not in ("exec", "import", "cpython.run_file"):
            self.process(event, args)
            return
        try:
            if event == "exec":
                self.check(args[0].co_filename)
            elif event == "import" and len(args) > 1:
                self.check(args[1])
            elif event == "cpython.run_file":
                self.check(args[0])
        except Exception:
            self.fault()

    def verify(self):
        try:
            return self.tally()
        except Exception:
            return {REASONS[kind] for kind in self.reported} | {REASONS["evidence"]}

    def tally(self):
        reasons = {REASONS[kind] for kind in self.reported}
        started = Counter()
        done = Counter()
        spawned = Counter()
        try:
            lines = Path(self.log).read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            lines = []
        for line in lines:
            kind, *values = line.split(" ")
            if kind == "started" and len(values) == 2:
                started[values[1]] += 1
            elif kind == "done" and len(values) == 2:
                done[values[1]] += 1
            elif kind == "spawn" and len(values) == 1:
                spawned[values[0]] += 1
            elif kind == "failed" and len(values) == 1:
                spawned[values[0]] -= 1
            elif kind in REASONS and not values:
                reasons.add(REASONS[kind])
            else:
                reasons.add(REASONS["bootstrap"])
        spawned[str(os.getpid())] = self.spawns
        if +started != +spawned:
            reasons.add(REASONS["bootstrap"])
        if done != started:
            reasons.add(REASONS["unfinished"])
        return reasons


def bootstrap():
    directory = os.path.normcase(os.path.dirname(os.path.abspath(__file__)))
    sys.path[:] = [entry for entry in sys.path if not is_bootstrap(entry, directory)]
    try:
        root = Path(os.environ["SNIFF_CENSUS_ROOT"])
        origin = Path(os.environ["SNIFF_CENSUS_ORIGIN"])
        runtime = Path(sys.prefix).resolve()
        watch = Watch(os.environ["SNIFF_CENSUS_LOG"], root, origin, runtime)
        redirect_to_snapshot(root, origin, runtime)
        sys.addaudithook(watch.audit)
        watch.follow_launches()
        for module in list(sys.modules.values()):
            watch.check(getattr(module, "__file__", None))
        atexit.register(watch.finish)
        parent = os.getppid()
        watch.write(f"started {os.getpid()} {parent}")
        watch.checked_in = parent
    except Exception:
        record_fault()
    # The project's own sitecustomize runs exactly as it would without the census, so its exceptions propagate unchanged.
    module = sys.modules.pop(__name__)
    try:
        import sitecustomize  # noqa: F401
    except ImportError as error:
        if error.name != "sitecustomize":
            raise
        sys.modules[__name__] = module


def is_bootstrap(entry, directory):
    try:
        return bool(entry) and os.path.normcase(os.path.abspath(entry)) == directory
    except Exception:
        return False


def record_fault():
    try:
        append(os.environ["SNIFF_CENSUS_LOG"], "evidence")
    except Exception:
        pass


if __name__ == "sitecustomize":
    bootstrap()
