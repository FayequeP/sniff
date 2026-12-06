import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("sniff_census_child", sys.argv[1])
child = importlib.util.module_from_spec(spec)
spec.loader.exec_module(child)
work = Path(tempfile.mkdtemp()).resolve()
(work / "origin").mkdir()
EVIDENCE = child.REASONS["evidence"]
current = []
sys.addaudithook(lambda event, args: current[-1].audit(event, args) if current else None)


def watch(name, prefix=None):
    observed = child.Watch(str(work / name), work / "root", work / "origin", Path(sys.prefix).resolve())
    observed.injected = False
    write = observed.write

    def flaky(line):
        if prefix and not observed.injected and line.startswith(prefix):
            observed.injected = True
            raise OSError("injected census write failure")
        write(line)

    observed.write = flaky
    return observed


def outcome(call):
    try:
        return "returned", call()
    except BaseException as error:
        return "raised", (type(error), getattr(error, "errno", None), getattr(error, "filename", None))


def unverified(observed, point):
    assert observed.injected or point.endswith(("(prologue)", "finalize")), point
    assert EVIDENCE in observed.verify(), point
    print(f"{point}: unchanged and unverified")


observed = watch("audit", "spawn")
assert observed.audit("subprocess.Popen", (sys.executable, [sys.executable], None, None)) is None
unverified(observed, "audit hook")

origin_file = work / "origin" / "module.py"
origin_file.write_text("VALUE = 1\n")
observed = watch("origin", "origin")
assert observed.audit("exec", (compile("VALUE = 1", str(origin_file), "exec"),)) is None
unverified(observed, "record write")

absent = lambda: subprocess.run(["sniff-absent-program"])
shell = lambda: subprocess.run(["/bin/sh", "-c", "exit 3"]).returncode
python = lambda: subprocess.run([sys.executable, "-c", "print(5)"], stdout=subprocess.PIPE, text=True).stdout
expected = {"failed": outcome(absent), "program": outcome(shell), "prologue": outcome(python)}
original = subprocess.Popen._execute_child
for point, call in (("failed", absent), ("program", shell), ("prologue", python)):
    observed = watch(point, None if point == "prologue" else point)
    if point == "prologue":
        observed.attempts = None
    observed.follow_launches()
    current.append(observed)
    try:
        assert outcome(call) == expected[point], point
    finally:
        current.pop()
        subprocess.Popen._execute_child = original
    unverified(observed, f"launch wrapper ({point})")

boot = work / "boot"
boot.mkdir()
shutil.copyfile(sys.argv[1], boot / "sitecustomize.py")
command = [sys.executable, "-c", "print('ran'); raise SystemExit(7)"]
plain = subprocess.run(command, capture_output=True, text=True)
log = work / "bootstrap"
environment = {key: value for key, value in os.environ.items() if not key.startswith(("PYTHON", "SNIFF_CENSUS_"))}
faulty = subprocess.run(command, capture_output=True, text=True, env=dict(environment, PYTHONPATH=str(boot), SNIFF_CENSUS_LOG=str(log)))
assert (faulty.returncode, faulty.stdout, faulty.stderr) == (plain.returncode, plain.stdout, plain.stderr) == (7, "ran\n", "")
assert log.read_text().splitlines() == ["evidence"]
print("bootstrap: unchanged and unverified")

custom = work / "custom"
custom.mkdir()
environment["PYTHONUSERBASE"] = str(work / "user")
user_site = Path(subprocess.run([sys.executable, "-c", "import site; print(site.getusersitepackages())"], capture_output=True, text=True, env=environment, check=True).stdout.strip())
user_site.mkdir(parents=True)
(user_site / "unreadable-entry.pth").write_text("import sys; sys.path.append(type('Entry', (), {'__fspath__': lambda self: 1 / 0})())\n")
for source in ("print('project')\n", "raise RuntimeError('project failure')\n"):
    (custom / "sitecustomize.py").write_text(source)
    log.unlink()
    plain = subprocess.run(command, capture_output=True, text=True, env=dict(environment, PYTHONPATH=str(custom)))
    faulty = subprocess.run(command, capture_output=True, text=True, env=dict(environment, PYTHONPATH=os.pathsep.join((str(boot), str(custom))), SNIFF_CENSUS_LOG=str(log)))
    assert (faulty.returncode, faulty.stdout, faulty.stderr) == (plain.returncode, plain.stdout, plain.stderr), (faulty, plain)
    assert "project" in plain.stdout + plain.stderr
    assert log.read_text().splitlines() == ["evidence"]
print("project sitecustomize: unchanged and unverified")

observed = watch("finalize")
observed.log = str(work)
unverified(observed, "finalize")
shutil.rmtree(work)
