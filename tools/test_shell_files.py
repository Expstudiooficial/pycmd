#!/usr/bin/env python3
"""The console's rm, mv and cp: no command may cost a file nobody meant.

Dangerous places (/, the home folder, the workspace's parents) are never handed to a command here: only the check that
protects them is asked for its answer. The commands themselves see one throwaway folder, and deleting or moving anything
outside it stops this script before it happens.
"""

from __future__ import annotations

import io
import os
import shutil
import sys
import tempfile
import types
from contextlib import redirect_stderr, redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

outer = os.path.realpath(tempfile.mkdtemp(prefix="pycmd-files-"))
workspace = os.path.join(outer, "workspace")
os.makedirs(workspace)
runtime = types.ModuleType("pycmd_runtime")
runtime._workspace = workspace
sys.modules["pycmd_runtime"] = runtime

import pycmd_history  # noqa: E402
import pycmd_shell as shell  # noqa: E402

passed = failed = 0


def check(cond, what, detail=""):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what, detail)


def fenced(function):
    def call(*args, **kwargs):
        for path in args[:2]:
            if isinstance(path, str) and not os.path.realpath(path).startswith(workspace + os.sep):
                raise SystemExit(f"STOPPED: {function.__name__} was about to touch {path}")
        return function(*args, **kwargs)
    return call


shell.shutil = types.SimpleNamespace(**{n: fenced(getattr(shutil, n)) for n in ("rmtree", "move", "copytree", "copy2")},
                                     Error=shutil.Error, copyfileobj=shutil.copyfileobj)


def run(line):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        reply = shell.handle(line)
    assert reply["handled"], line
    return reply["status"], out.getvalue() + err.getvalue()


def put(name, text):
    path = os.path.join(workspace, *name.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)


def has(name, text=None):
    path = os.path.join(workspace, *name.split("/"))
    if text is None:
        return os.path.exists(path)
    if not os.path.isfile(path):
        return False
    with open(path, encoding="utf-8") as handle:
        return handle.read() == text


os.chdir(workspace)
put("keep.txt", "keep")
put("sub/in.txt", "in")
put(".pycmd/keys.json", "KEY")

# ---- what is protected: asked, never tried
home = os.path.expanduser("~")
for path in (os.path.abspath(os.sep), home, os.path.dirname(home), outer, os.path.dirname(outer), workspace,
             os.path.join(workspace, ".pycmd"), os.path.join(workspace, ".pycmd", "keys.json")):
    check(shell._guarded(path), f"protected: {path}")
check(not shell._guarded(os.path.join(workspace, "keep.txt")) and not shell._guarded(os.path.join(workspace, "sub")), "ordinary files and folders are not")
if hasattr(os, "symlink") and os.name != "nt":
    os.symlink(workspace, os.path.join(outer, "link"))
    check(shell._guarded(os.path.join(outer, "link")), "nor a way around through a link")

# ---- the same inside the throwaway folder, really typed
for line in ("rm -r .", "rm -r .pycmd", "rm -f .pycmd/keys.json", "mv .pycmd elsewhere"):
    status, said = run(line)
    check(status == "error" and "stays" in said and has("keep.txt") and has(".pycmd/keys.json"), f"refused: {line}", said)
os.chdir(os.path.join(workspace, "sub"))
for line in ("rm -r .", "rm -r ../sub"):
    check(run(line)[0] == "error" and has("sub/in.txt"), f"refused inside a folder: {line}")
os.chdir(workspace)

put("one.txt", "1"); put("two.txt", "2")
status, said = run("mv one.txt two.txt backup")
check(status == "error" and has("one.txt", "1") and has("two.txt", "2"), "three names and no such folder: nothing moves", said)
run("mkdir backup")
check(run("mv one.txt two.txt backup")[0] == "ok" and has("backup/one.txt", "1") and has("backup/two.txt", "2"), "three names and a folder: both go in")
put("new.txt", "new"); put("old.txt", "old")
for which in ("mv", "cp"):
    status, said = run(f"{which} new.txt old.txt")
    check(status == "error" and has("old.txt", "old") and f"{which} -f" in said, f"{which} does not replace a file by itself", said)
check(run("cp -n new.txt old.txt")[0] == "ok" and has("old.txt", "old"), "cp -n leaves it")
status, said = run("rm -i old.txt")
check(status == "error" and has("old.txt"), "a flag PyCmd does not know does nothing", said)
check(run("cp -f new.txt old.txt")[0] == "ok" and has("old.txt", "new") and has("new.txt"), "cp -f replaces")
put("old.txt", "old")
check(run("mv -f new.txt old.txt")[0] == "ok" and has("old.txt", "new") and not has("new.txt"), "mv -f replaces")
put("x.txt", "x")
status, said = run("mv x.txt nofolder/")
check(status == "error" and has("x.txt") and not has("nofolder"), "a folder that is not there is not a file name", said)
put("it's.txt", "with"); put("its.txt", "without")
check(run("rm it's.txt")[0] == "ok" and not has("it's.txt") and has("its.txt", "without"), "an apostrophe is part of the name")
put("my notes.txt", "mine"); put("my", "other"); put("notes.txt", "notes")
status, said = run("mv my notes.txt")
check(status == "error" and has("notes.txt", "notes") and "quotes" in said, "a forgotten quote loses nothing", said)
check(run('rm "my notes.txt')[0] == "error" and has("my notes.txt"), "an open quote does nothing")
check(run('mv "my notes.txt" "your notes.txt"')[0] == "ok" and has("your notes.txt", "mine"), "quotes work")
if os.name != "nt":
    check(run("rm your\\ notes.txt")[0] == "ok" and not has("your notes.txt"), "so does a backslash before the space")
check(run("rm its.txt nothere.txt")[0] == "error" and has("its.txt"), "one missing name: nothing is deleted")
check(run("rm -f its.txt nothere.txt")[0] == "ok" and not has("its.txt"), "rm -f does not mind a missing one")
check(run("mv sub sub/deep")[0] == "error" and has("sub/in.txt"), "a folder does not go into itself")
put("p/a.txt", "p"); put("q/a.txt", "q")
check(run("cp p/a.txt q/a.txt backup")[0] == "error" and not has("backup/a.txt"), "two of the same name do not swallow each other")
check(run("rm sub")[0] == "error" and has("sub/in.txt"), "a folder needs -r")
put("žlté 🐍.txt", "z")
check(run('mv "žlté 🐍.txt" sub')[0] == "ok" and has("sub/žlté 🐍.txt", "z"), "emoji and accents")
check(run("rm -r sub")[0] == "ok" and not has("sub") and has("keep.txt"), "rm -r takes just that folder")

put("gone.txt", "first words")
pycmd_history.checkpoint(workspace, "save")
put("gone.txt", "newest words")
run("rm gone.txt")
versions = pycmd_history.api("versions", {"path": "gone.txt"}, workspace)["versions"]
pycmd_history.api("restore", {"path": "gone.txt", "id": next(v["id"] for v in versions if v["status"] != "deleted")}, workspace)
check(has("gone.txt", "newest words"), "what rm deleted comes back as it was", versions)

put("look/one.py", "import os\n# TODO first\nx = 1\n"); put("look/sub/two.py", "todo\n"); put("look/notes.txt", "a.b\naxb\n" + "line\n" * 20)
for line, wanted, unwanted in (
    ("head -n 2 look/one.py", ["import os", "TODO"], ["x = 1", "no such"]), ("head -n1 look/one.py", ["import os"], ["TODO"]), ("head -1 look/one.py", ["import os"], ["TODO"]),
    ("tail -n 1 look/one.py", ["x = 1"], ["TODO"]), ("tail 1 look/one.py", ["x = 1"], ["TODO"]),
    ("grep -n TODO look/one.py", ["2:"], ["no matches"]), ("grep -rn TODO look", ["one.py:2"], ["two.py"]), ("grep -rin todo look", ["one.py:2", "two.py:1"], []),
    ("grep -l import look", ["one.py"], ["import os"]), ("grep -F a.b look/notes.txt", ["a.b"], ["axb"]), ("grep -- -x look/one.py", ["no matches"], ["option"]),
    ("grep x look/none.py", ["no such file"], ["no matches"]),
    ('find look -name "*.py"', ["one.py", "two.py"], ["notes"]), ("find look -type d", ["sub"], ["one.py"]), ("find look -name one.py", ["one.py"], ["two.py"]),
    ('find "*.txt" look', ["notes.txt"], ["one.py"]), ("find ONE look", ["one.py"], ["two"]), ("find two", ["two.py"], ["one"]),
):
    said = run(line)[1]
    check(all(w in said for w in wanted) and not any(u in said for u in unwanted), line, said)
for line in ("head -c 5 look/one.py", "head -n", "find look -delete", "find look -exec rm x", "find -name", "find x look/none", "grep -Z x look"):
    status, said = run(line)
    check(status == "error" and has("look/one.py"), line, said)

os.chdir(HERE)
shutil.rmtree(outer)
print(f"console files: {passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
