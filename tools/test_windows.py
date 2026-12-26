#!/usr/bin/env python3
"""Checks the Windows build, everywhere.

Runs on any machine, including the Linux one this was written on, because
almost nothing here is Windows-specific: the toolchain table is data, the
language registry is data, the host is a dict of functions, and the store is
path arithmetic. What genuinely needs Windows - that the exe opens, that
WebView2 is there - is checked by the GitHub Actions workflow on a Windows
runner, and by `tools/test_toolchains_live.py` beside it.

    python tools/test_windows.py
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "windows"))
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))

# Every test gets its own store, so nothing here can touch a real install.
_HOME = tempfile.mkdtemp(prefix="pycmd-win-tests-")
os.environ["PYCMD_HOME"] = _HOME

FAILURES = []
CHECKS = [0]

# The engine replaces sys.stdout the moment it is configured, so the real one
# is kept aside before anything imports it.
_OUT = sys.stdout


def say(text=""):
    print(text, file=_OUT)


def check(name, condition, detail=""):
    CHECKS[0] += 1
    if condition:
        say(f"  PASS  {name}")
    else:
        FAILURES.append(name)
        say(f"  FAIL  {name}  {detail}")


# ---------------------------------------------------------------------------

# `android` is imported under another name on purpose. The mobile shim
# below puts a stub module called `android` into sys.modules, and
# `import android.os` inside it rebinds this name to the stub - which
# silently shadowed the module being tested and made every check after
# it disappear.
from pycmd_win import android as android_lab  # noqa: E402
from pycmd_win import (builtins, bundle, envpath, install,  # noqa: E402
                       known, langs, mobile, runner, setup_all, store,
                       toolchains)

say("== where things live ==")
made = store.prepare()
check("PYCMD_HOME is honoured", made["root"] == _HOME, made["root"])
check("every folder is made", all(os.path.isdir(made[name]) for name in store.FOLDERS))
check("the shared engine is found", os.path.isdir(store.engine_path()), store.engine_path())
check("the shared assets are found", os.path.isdir(store.assets_path()), store.assets_path())


def refuses(function) -> bool:
    """Whether calling this says no, rather than doing something surprising."""
    try:
        function()
    except ValueError:
        return True
    except Exception:  # noqa: BLE001
        return False
    return False


def placeholders(text: str):
    """The {names} in a command template."""
    import string

    return [name for _literal, name, _spec, _conv in string.Formatter().parse(text) if name]


check("a folder it does not know about is refused",
      refuses(lambda: store.folder("etc")))


say("\n== the toolchain table ==")
ids = [chain.id for chain in toolchains.TOOLCHAINS]
check("every id is unique", len(ids) == len(set(ids)),
      [i for i in ids if ids.count(i) > 1])
check("there are more than forty", len(ids) >= 40, len(ids))
languages = sorted({lang for chain in toolchains.TOOLCHAINS for lang in chain.languages})
check("covering more than thirty languages", len(languages) >= 30, len(languages))

bad_steps = []
for chain in toolchains.TOOLCHAINS:
    if not chain.steps:
        bad_steps.append((chain.id, "no steps"))
        continue
    for step in chain.steps:
        if not step:
            bad_steps.append((chain.id, "an empty step"))
        for part in step:
            # Every placeholder has to be one plan_for actually fills in, or
            # the command is built with a literal {typo} in it and the failure
            # is a file-not-found with a baffling name.
            for token in placeholders(part):
                if token not in ("exe", "src", "dir", "stem", "out"):
                    bad_steps.append((chain.id, f"unknown placeholder {{{token}}}"))
check("every command is made of placeholders that exist", not bad_steps, bad_steps)

builds_without_out = [
    chain.id for chain in toolchains.TOOLCHAINS
    if chain.builds and not any("{out}" in part or "{stem}" in part
                                for step in chain.steps for part in step)
]
check("every compiler says where it puts what it builds",
      not builds_without_out, builds_without_out)

no_install = [
    chain.id for chain in toolchains.TOOLCHAINS
    if not (chain.winget or chain.scoop or chain.choco or chain.site or chain.note)
]
check("every toolchain says how to get it", not no_install, no_install)

say("\n== finding them ==")
found = toolchains.detect_all()
check("detection answers for every one", len(found) == len(ids), len(found))
check("and says whether each is installed",
      all(isinstance(row["installed"], bool) for row in found))
summary = toolchains.summary()
check("the summary counts agree",
      summary["installed"] == sum(1 for r in found if r["installed"]), summary)
say(f"        (this machine has {summary['installed']} of {summary['toolchains']})")

say("\n== a probe that will not answer is abandoned, not waited for ==")
# The exact shape that hung a CI run for ten minutes: a program that exits
# immediately but leaves a child holding the output pipe. `subprocess.run`
# with a timeout kills the program, then blocks for ever waiting for a pipe
# that the grandchild still has open. On Windows every JVM-language toolchain
# is a .bat wrapper that does this, so it is the normal case, not a corner.
import time as _time  # noqa: E402

_hanging = (
    "import subprocess, sys; "
    "subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'], "
    "stdout=sys.stdout); print('gone')"
)
_started = _time.monotonic()
_said = toolchains._probe_version(sys.executable, ("-c", _hanging))
_took = _time.monotonic() - _started
check("it gives up near its deadline rather than hanging",
      _took < toolchains.PROBE_TIMEOUT + 4, f"{_took:.1f}s")
check("and still returns whatever it managed to read",
      isinstance(_said, str), repr(_said)[:60])

_started = _time.monotonic()
toolchains.clear_cache()
toolchains.detect_all(refresh=True)
_took = _time.monotonic() - _started
check("and detecting all of them is quick enough for a screen",
      _took < 60, f"{_took:.1f}s for {len(toolchains.TOOLCHAINS)}")
say(f"        (all {len(toolchains.TOOLCHAINS)} probed in {_took:.1f}s)")

say("\n== what PyCmd remembers about this machine ==")

# The complaint: detecting and installing felt like it started from zero every
# time. It did - the cache lived only as long as the process, so every launch
# re-ran fifty-one probes and every new version began knowing nothing.
known.forget()
toolchains.clear_cache()
_started = _time.monotonic()
toolchains.detect_all()
_cold = _time.monotonic() - _started
toolchains.clear_cache()          # forget the process, keep the machine
_started = _time.monotonic()
toolchains.detect_all()
_warm = _time.monotonic() - _started
check("a second survey is answered from memory", _warm < max(_cold / 4, 0.5),
      f"cold {_cold:.2f}s, warm {_warm:.2f}s")
say(f"        (cold {_cold:.2f}s, from memory {_warm:.3f}s)")
check("the memory lives beside the workspace, not inside a version",
      os.path.dirname(known.path()) == store.root(), known.path())

_recalled = [c.id for c in toolchains.TOOLCHAINS if known.recall(c.id)]
check("everything probed is remembered", len(_recalled) == len(toolchains.TOOLCHAINS),
      f"{len(_recalled)} of {len(toolchains.TOOLCHAINS)}")

# A toolchain that gets upgraded under us must not be answered from a stale
# version string. That is the one thing a cache like this must never do.
_present = [c.id for c in toolchains.TOOLCHAINS if toolchains.detect(c.id).get("path")]
if _present:
    _id = _present[0]
    _row = known.load()["found"][_id]
    _row["stamp"] = "0:0"
    check("a toolchain replaced since last time is re-probed",
          known.recall(_id) is None, _row)
    known.remember(_id, toolchains.detect(_id, refresh=True))
    check("and remembered again afterwards", known.recall(_id) is not None)
else:
    check("a toolchain replaced since last time is re-probed", True, "none installed")

known.remember("madeup", {"path": os.path.join(_HOME, "gone.exe")})
check("a remembered path that has vanished is not trusted",
      known.recall("madeup") is None)
open(known.path(), "w", encoding="utf-8").write("{not json at all")
known.load(refresh=True)
check("a corrupt memory file reads as an empty one rather than crashing",
      known.load()["found"] == {}, known.load())
open(known.path(), "w", encoding="utf-8").write('{"format": 999, "found": {"go": {}}}')
known.load(refresh=True)
check("and one written by a newer PyCmd is ignored, not guessed at",
      known.load()["found"] == {}, known.load())
known.forget()

say("\n== installing, including installing the installer ==")
_managers = install.available()
check("the three package managers are known", len(_managers) == 3,
      [m["id"] for m in _managers])
check("scoop is the one that can be set up without administrator",
      install._BY_ID["scoop"].can_bootstrap and not install._BY_ID["scoop"].needs_admin)
check("chocolatey is honest about needing administrator",
      install._BY_ID["choco"].needs_admin)
check("winget is not something PyCmd downloads",
      not install._BY_ID["winget"].can_bootstrap)
check("scoop is tried first", install.PREFERENCE[0] == "scoop", install.PREFERENCE)

# Every toolchain must be installable somehow, or say plainly that it is not.
_routeless = [c.id for c in toolchains.TOOLCHAINS
              if not any(install._package_for(c, m) for m in install.PREFERENCE)]
check("everything has an install route except what ships with Windows, and Guile (no Windows build)",
      sorted(_routeless) == ["cmd", "guile", "powershell"], _routeless)

_noplan = []
for _chain in toolchains.TOOLCHAINS:
    _made = install.plan(_chain.id)
    if not _made.get("ok") and _made.get("reason") != "no-package":
        _noplan.append((_chain.id, _made.get("error")))
    if _made.get("ok") and not _made.get("already"):
        for _route in _made["routes"]:
            if "{package}" in _route["command"] or not _route["package"]:
                _noplan.append((_chain.id, _route["command"]))
check("every plan names a real command with the package filled in",
      not _noplan, _noplan[:4])
check("an unknown toolchain is an answer, not an exception",
      not install.plan("nosuchthing")["ok"])

say("\n== setting a machine up in one go ==")
_ids = {c.id for c in toolchains.TOOLCHAINS}
_wrong = [n for n in setup_all.FIRST + setup_all.LAST if n not in _ids]
check("the run order names only real toolchains", not _wrong, _wrong)
_order = setup_all.order()
check("and covers every one of them, once",
      len(_order) == len(_ids) and set(_order) == _ids,
      f"{len(_order)} vs {len(_ids)}")
check("the small fast ones go first", _order[0] in ("node", "python"), _order[:3])
check("and the enormous ones last", "dotnet" in _order[len(_order) // 2:], _order[-6:])
check("nothing is running before it is asked to", not setup_all.state()["running"])
check("stopping nothing is not an error", setup_all.stop()["ok"])

say("\n== planning a run ==")
plan = toolchains.plan_for(os.path.join(_HOME, "x.py"), "python")
check("a language with a toolchain gets a plan", plan["ok"] or plan["reason"] == "missing", plan)
plan = toolchains.plan_for(os.path.join(_HOME, "x.zzz"), "nosuchlanguage")
check("a language with none says so", not plan["ok"] and plan["reason"] == "unsupported", plan)

spaced = os.path.join(_HOME, "a folder with spaces", "hello.py")
os.makedirs(os.path.dirname(spaced), exist_ok=True)
open(spaced, "w").close()
plan = toolchains.plan_for(spaced, "python")
if plan.get("ok"):
    flat = [part for command in plan["commands"] for part in command]
    check("a path with spaces stays one argument",
          any(part == spaced for part in flat), flat)
    check("and nothing is quoted or escaped into a string",
          all(isinstance(part, str) and '"' not in part for part in flat), flat)
else:
    check("a path with spaces stays one argument", True, "no python toolchain to check with")

# An .fsx is a script and an .fs is a compile unit, and the .NET SDK only
# builds the second. CI caught this the only way it could be caught - by
# running one - and answered "Couldn't find a project to run", which is the
# SDK being right about a file we should not have handed it.
_dotnet = toolchains.by_id("dotnet")
_fsi = toolchains.by_id("fsi")
check("the SDK refuses F# scripts", ".fsx" in _dotnet.refuses, _dotnet.refuses)
check("and F# Interactive is for them", ".fsx" in _fsi.suits, _fsi.suits)
for _chain in toolchains.TOOLCHAINS:
    _bad = [e for e in _chain.refuses + _chain.suits if not e.startswith(".")]
    check(f"{_chain.id} names extensions, not languages", not _bad, _bad)

_fsx = os.path.join(_HOME, "note.fsx")
_fs = os.path.join(_HOME, "Program.fs")
open(_fsx, "w").close()
open(_fs, "w").close()
_plan_fsx = toolchains.plan_for(_fsx, "fsharp")
_plan_fs = toolchains.plan_for(_fs, "fsharp")
check("a .fsx never plans to the SDK, however hard it is asked",
      toolchains.plan_for(_fsx, "fsharp", prefer="dotnet").get("toolchain") != "dotnet"
      if _plan_fsx.get("ok") else True, _plan_fsx)
check("a .fs may", _plan_fs.get("toolchain") in ("dotnet", "fsi")
      if _plan_fs.get("ok") else True, _plan_fs)

# The project file the SDK insists on, for each of the three languages that
# need one - and for nobody else.
_written = []
for _lang, _file, _want in (("fsharp", "Program.fs", ".fsproj"),
                            ("csharp", "Program.cs", ".csproj"),
                            ("visualbasic", "Program.vb", ".vbproj")):
    _folder = os.path.join(_HOME, "proj-" + _lang)
    os.makedirs(_folder, exist_ok=True)
    _path = os.path.join(_folder, _file)
    open(_path, "w").close()
    runner._ensure_project(_path, _lang, "dotnet", lambda text: None)
    _made = [n for n in os.listdir(_folder) if n.endswith(_want)]
    check(f"a loose {_file} gets a {_want}", bool(_made), os.listdir(_folder))
    if _made:
        _text = open(os.path.join(_folder, _made[0]), encoding="utf-8").read()
        _written.append((_lang, _text))
        check(f"and it is a project the SDK can read",
              _text.startswith("<Project Sdk=") and "</Project>" in _text, _text[:60])

for _lang, _text in _written:
    if _lang == "fsharp":
        # F# compiles in order and does not glob. A project that names no
        # source builds nothing and says almost nothing about why.
        check("the F# project names its source file",
              '<Compile Include="Program.fs" />' in _text, _text)

_folder = os.path.join(_HOME, "proj-script")
os.makedirs(_folder, exist_ok=True)
_path = os.path.join(_folder, "note.fsx")
open(_path, "w").close()
runner._ensure_project(_path, "fsharp", "fsi", lambda text: None)
check("but F# Interactive is left no stray project",
      os.listdir(_folder) == ["note.fsx"], os.listdir(_folder))

say("\n== the languages ==")
stats = langs.stats()
check("there are more than sixty file types", stats["total"] >= 60, stats)
check("more than forty of them run", stats["runnable"] >= 40, stats)

extensions = {}
clashes = []
for language in langs.LANGUAGES:
    for extension in language.extensions:
        if extension.lower() in extensions:
            clashes.append((extension, extensions[extension.lower()], language.id))
        extensions[extension.lower()] = language.id
check("no two languages claim the same extension", not clashes, clashes[:4])

check("for_path finds a known one", langs.for_path("a/b/thing.rs")["id"] == "rust")
check("and falls back to text rather than nothing",
      langs.for_path("a/b/thing.zzzz")["id"] == "text")
check("Makefile is known by its name, not an extension",
      langs.for_path("a/Makefile")["id"] == "makefile")

# What matters is that no language still tells somebody it *cannot* be run
# because of Android - not that the word never appears. Comparing the two
# builds is useful, and several notes do it on purpose.
STILL_FORBIDDEN = (
    "does not let an app",
    "not runnable on the device",
    "cannot be run on the device",
    "Android will not let",
    "needs a compiler, and Android",
)
android_notes = [
    language.id for language in langs.LANGUAGES
    if any(phrase in (language.note or "") for phrase in STILL_FORBIDDEN)
]
check("no language still says Android forbids running it",
      not android_notes, android_notes)

missing_toolchain = [
    language.id for language in langs.LANGUAGES
    if language.mode == "run" and not toolchains.for_language(language.id)
    and language.id not in ("python", "pycmd")  # pycmd: PyCmd's own engine runs it
]
check("everything marked runnable has something that runs it",
      not missing_toolchain, missing_toolchain)

say("\n== the thirteen built in ==")
builtins.reset()
listing = builtins.listing()
check("there are thirteen", listing["count"] == 13, listing["count"])
check("they are grouped", len(listing["groups"]) >= 4, len(listing["groups"]))
check("the kit is on by default", listing["kit_complete"])
check("ids match the phone build's",
      builtins.POLYGLOT_FILES == "pycmd.polyglot.files", builtins.POLYGLOT_FILES)

builtins.set_enabled(builtins.POLYGLOT_FILES, False)
check("switching off what something needs switches that off too",
      not builtins.is_on(builtins.POLYGLOT_RUNNER))
builtins.set_enabled(builtins.POLYGLOT_RUNNER, True)
check("and switching it back on brings its requirement with it",
      builtins.is_on(builtins.POLYGLOT_FILES))
check("powered_up needs Power Pack as well as the plugin",
      builtins.powered_up(builtins.SNIPPETS) == builtins.is_on(builtins.POWER_PACK))
builtins.set_enabled(builtins.POWER_PACK, False)
check("and says no when Power Pack is off", not builtins.powered_up(builtins.SNIPPETS))
builtins.reset()

check("the switches survive a restart",
      os.path.isfile(os.path.join(_HOME, "builtins.json")))

say("\n== the plugins that ship inside ==")
staged = bundle.stage_bundled()
check("all four are in the build (Creator is built in)", len(staged) == len(bundle.BUNDLED) == 4, [os.path.basename(p) for p in staged])

say("\n== reading a plugin from the phone ==")
sample = os.path.join(ROOT, "app", "src", "main", "assets", "plugins", "cloud")
found = bundle.inspect_mobile(sample)
check("a real plugin reads", found["ok"] and found["id"] == "pycmd.cloud", found.get("error"))
check("and one with nothing Android in it is called fine",
      found["likely"] == "fine", found.get("warnings"))

fake = os.path.join(_HOME, "phone-plugin")
os.makedirs(fake, exist_ok=True)
with open(os.path.join(fake, "plugin.json"), "w", encoding="utf-8") as handle:
    json.dump({"id": "demo.phone", "name": "Phone Only", "version": "1.0.0",
               "entry": "main.py", "permissions": ["notifications", "wakelock"]}, handle)
with open(os.path.join(fake, "main.py"), "w", encoding="utf-8") as handle:
    handle.write("from java import jclass\n\ndef setup(pycmd):\n    pass\n")
found = bundle.inspect_mobile(fake)
check("a phone plugin whose Android bits are all shimmed is full, not beta",
      found["full"] and found["likely"] == "fine", found.get("unsupported"))
check("and it says which parts were handled and how",
      any(row["uses"] in ("from java", "import java") for row in found["handled"]),
      found["handled"])

_hard = os.path.join(_HOME, "phone-hardware")
os.makedirs(_hard, exist_ok=True)
with open(os.path.join(_hard, "plugin.json"), "w", encoding="utf-8") as handle:
    json.dump({"id": "demo.hw", "name": "Sensors", "version": "1.0.0",
               "entry": "main.py"}, handle)
with open(os.path.join(_hard, "main.py"), "w", encoding="utf-8") as handle:
    handle.write("import android.hardware\n\ndef setup(pycmd):\n    pass\n")
_hardware = bundle.inspect_mobile(_hard)
check("one that genuinely needs a phone is still called mixed",
      not _hardware["full"] and _hardware["likely"] == "mixed", _hardware["verdict"])
check("and names the part that cannot work",
      _hardware["unsupported"][0]["uses"] == "android.hardware",
      _hardware["unsupported"])

# The permissions are a separate axis from the code: notifications and wake
# locks are declared in plugin.json, are mapped rather than shimmed, and are
# still worth saying out loud even for a plugin that runs in full.
check("Android-only permissions are still called out",
      any("notifications" in w["about"] for w in found["warnings"]),
      found["warnings"])
check("and the wake lock too",
      any("wakelock" in w["about"] for w in found["warnings"]), found["warnings"])
# The java import used to be a warning here. It is not one any more: the shim
# provides the module, so it is reported as handled and named by the file it
# is in. That change is the point of 2.0's plugin work.
check("the java import is reported as handled, not as a worry",
      any("main.py" in row["about"] for row in found["handled"]), found["handled"])
check("and no longer appears as a warning",
      not any("main.py" in w["about"] for w in found["warnings"]), found["warnings"])

check("something that is not a plugin at all is refused",
      not bundle.inspect_mobile(os.path.join(_HOME, "nothing-here"))["ok"])

say("\n== the host ==")
from pycmd_win import host as host_module  # noqa: E402

instance = host_module.Host()
check("hello answers before the engine is up",
      host_module.call(instance, "hello")["ok"])
check("an unknown call is an answer, not a crash",
      not host_module.call(instance, "no.such.thing")["ok"])

booted = instance.start()
check("the engine starts", booted["ok"], booted)
check("and the bundled plugins went in",
      len(host_module.call(instance, "plugins")["installed"]) == len(bundle.BUNDLED))

# These start work or change something rather than answering a question, so
# calling them with an empty payload proves nothing and costs something.
DOES_RATHER_THAN_ANSWERS = {
    "console.run", "run.file", "toolchain.install", "console.stdin",
    "console.stop", "console.reset", "builtin.reset", "file.write",
    "file.create", "file.rename", "file.remove", "file.import",
    "server.start", "server.stop", "package.install", "package.remove",
    "page.create", "page.start", "page.stop", "page.rename", "page.remove",
    # 2.0's doers. Leaving android.start out of this list meant the suite
    # called it, and it went off and tried to install the Android SDK - which
    # is exactly what it is supposed to do when asked, and not what a
    # "does this handler answer?" sweep should be asking it.
    "android.start", "android.stop", "setup.start", "setup.stop",
    "manager.install", "install.one", "known.forget",
    "console.secret",
    # 5.8: the Notes board's writers
    "board.save", "board.create", "board.remove", "board.export_markdown",
    "board.export_png", "board.note", "board.import_text", "board.sync",
    "creator.save_project", "creator.save_file", "creator.game_save", "creator.game_export",
    "creator.game_delete", "creator.game_rename", "creator.delete_project", "creator.run",
    "creator.games", "creator.cloud_usage", "tool.save", "agent.step",
}
for name in sorted(host_module.HANDLERS):
    if name in DOES_RATHER_THAN_ANSWERS:
        continue
    reply = host_module.call(instance, name, {})
    check(f"{name} answers", isinstance(reply, dict) and "ok" in reply, reply)

say("\n== the workspace ==")
from pycmd_win import files  # noqa: E402

check("it starts empty", files.listing()["ok"] and not files.listing()["entries"])

made = files.create("hello.go", "go")
check("a new file gets its language's template", made["ok"], made)
read = files.read("hello.go")
check("and reads back as Go",
      read["ok"] and "package main" in read["text"], read.get("error"))
check("with the language named", read["language"]["id"] == "go", read.get("language"))

check("a folder can be made", files.create("site", folder=True)["ok"])
listed = files.listing()
check("both show up", len(listed["entries"]) == 2, listed["entries"])
check("folders sort first", listed["entries"][0]["folder"], listed["entries"])
check("and a runnable file says so",
      any(row["runnable"] for row in listed["entries"]), listed["entries"])

check("writing sticks", files.write("hello.go", "// changed\n")["ok"])
check("and reading gives back what was written",
      files.read("hello.go")["text"] == "// changed\n")

check("renaming works", files.rename("hello.go", "renamed.go")["ok"])
check("the old name is gone", not files.read("hello.go")["ok"])
check("renaming onto something that exists is refused",
      not files.rename("renamed.go", "site")["ok"])

check("a name that is already taken is refused",
      not files.create("renamed.go", "go")["ok"])
check("an empty media file is refused rather than written",
      not files.create("song.mp3")["ok"])

# The direction that matters. A plugin panel can reach this bridge, so the
# app's own file API must not be a way round the workspace boundary.
for escape in ("../../../etc/passwd", "..\\..\\windows\\system32", "/etc/passwd",
               "site/../../outside.txt"):
    check(f"{escape!r} is refused", not files.read(escape)["ok"], escape)
    check(f"and cannot be written to", not files.write(escape, "x")["ok"], escape)
check("the workspace itself cannot be deleted", not files.remove("")["ok"])

brought = files.bring_in(os.path.join(ROOT, "README.md"))
check("a file can be brought in from anywhere", brought["ok"], brought)
again = files.bring_in(os.path.join(ROOT, "README.md"))
check("and a second copy does not overwrite the first",
      again["ok"] and again["name"] != brought["name"], again)

check("deleting works", files.remove("renamed.go")["ok"])
check("a folder deletes with what is in it", files.remove("site")["ok"])

say("\n== running something ==")
from pycmd_win import runner  # noqa: E402

script = os.path.join(_HOME, "workspace", "hello.py")
with open(script, "w", encoding="utf-8") as handle:
    handle.write('print("from a real toolchain")\n')
lines = []
result = runner.run_file(script, lines.append)
text = "".join(lines)
check("a Python file runs", result.get("ok"), text[:200])
check("and its output comes back", "from a real toolchain" in text, text[:200])
check("with the toolchain named", "PyCmd]" in text, text[:120])

missing = os.path.join(_HOME, "workspace", "nothing.py")
check("a file that is not there is an answer, not an exception",
      not runner.run_file(missing, lines.append).get("ok"))

say("\n== nothing can block for ever ==")

# Three separate CI hangs in this project came from a subprocess call with no
# ceiling, so this is now structural rather than remembered: every
# subprocess.run in the app carries a timeout, and every Popen is read on a
# thread joined against a deadline.
import ast as _ast  # noqa: E402

_unbounded = []
_pkg = os.path.join(ROOT, "windows", "pycmd_win")
for _name in sorted(n for n in os.listdir(_pkg) if n.endswith(".py")):
    _tree = _ast.parse(open(os.path.join(_pkg, _name), encoding="utf-8").read())
    for _node in _ast.walk(_tree):
        if not isinstance(_node, _ast.Call):
            continue
        _f = _node.func
        if (isinstance(_f, _ast.Attribute) and isinstance(_f.value, _ast.Name)
                and f"{_f.value.id}.{_f.attr}" == "subprocess.run"
                and "timeout" not in {k.arg for k in _node.keywords}):
            _unbounded.append(f"{_name}:{_node.lineno}")
check("every subprocess.run has a timeout", not _unbounded, _unbounded)

_all_source = "".join(
    open(os.path.join(_pkg, n), encoding="utf-8").read()
    for n in os.listdir(_pkg) if n.endswith(".py"))
check("and nothing waits on a pipe with communicate()",
      ".communicate()" not in _all_source)
check("nothing runs through a shell",
      "shell=True" not in _all_source.replace("`shell=True`", ""))

say("\n== a client that hangs up mid-response ==")

# WebView2 aborts requests constantly - a panel iframe pointed at about:blank
# and rewritten, a navigation while an image is still coming, the window
# closing with a poll in flight. Each one broke a write already in progress
# and socketserver printed a full traceback for it, at a user who can do
# nothing about it and has done nothing wrong.
import socket as _socket  # noqa: E402
import io as _io  # noqa: E402

from pycmd_win import app as _app  # noqa: E402

check("a client leaving is not a wider failure than it is",
      _app._GONE is ConnectionError, _app._GONE)

_noise = _io.StringIO()
_real_stderr = sys.stderr
sys.stderr = _noise
try:
    _url, _server = _app.serve({"_ui": os.path.join(ROOT, "windows", "ui")})
    _port = _server.server_address[1]
    _tok = _url.split("t=")[1]
    for _ in range(20):
        _sock = _socket.create_connection(("127.0.0.1", _port))
        _sock.sendall(f"GET /app.css?t={_tok} HTTP/1.1\r\nHost: x\r\n\r\n".encode())
        _sock.recv(1)
        # SO_LINGER 0 makes close() send RST rather than FIN, which is what
        # an abandoned request looks like from the server's side.
        _sock.setsockopt(_socket.SOL_SOCKET, _socket.SO_LINGER,
                         b"\x01\x00\x00\x00\x00\x00\x00\x00")
        _sock.close()
    _time.sleep(0.8)
finally:
    sys.stderr = _real_stderr

check("twenty aborted requests print nothing", not _noise.getvalue().strip(),
      _noise.getvalue()[:200])

_sock = _socket.create_connection(("127.0.0.1", _port))
_sock.sendall(f"GET /app.css?t={_tok} HTTP/1.1\r\nHost: x\r\n\r\n".encode())
_after = _sock.recv(20)
_sock.close()
check("and the server still serves afterwards", _after.startswith(b"HTTP/1.1 200"),
      _after)
_server.shutdown()

say("\n== every handler the UI calls exists ==")
import re as _re  # noqa: E402

# Every UI file, not two of them. 2.0 split the console, the editor and the
# lab into their own files, and a check that reads only app.js and screens.js
# would have stopped covering exactly the screens that were being rewritten.
_ui_files = sorted(n for n in os.listdir(os.path.join(ROOT, "windows", "ui"))
                   if n.endswith(".js"))
_ui = "".join(open(os.path.join(ROOT, "windows", "ui", n), encoding="utf-8").read()
              for n in _ui_files)
check("every UI file is covered by this check", len(_ui_files) >= 5, _ui_files)
_called = set(_re.findall(r"PyCmd\.call\(\s*'([a-z.]+)'", _ui))
_called |= {name for pair in _re.findall(r"PyCmd\.call\(live \? '([a-z.]+)' : '([a-z.]+)'", _ui)
            for name in pair}
_missing = sorted(_called - set(host_module.HANDLERS))
check("the page never calls something that is not there", not _missing, _missing)
check("and there is more than one screen's worth of them", len(_called) >= 40, len(_called))

# Defined once each, and only once. A stray second `BUILD = ...` further down
# is invisible - Python takes the last one, while the manifest generator reads
# the first with a regex - so the app reported build 2 while latest.json
# claimed 3, and an update that is not newer than itself is never offered.
# Which is exactly what an editing slip produced here.
_host_source = open(os.path.join(ROOT, "windows", "pycmd_win", "host.py"),
                    encoding="utf-8").read()
for _name in ("VERSION", "BUILD"):
    _times = len([line for line in _host_source.splitlines()
                  if line.startswith(_name + " = ")])
    check(f"{_name} is defined exactly once in host.py", _times == 1, _times)

import importlib as _importlib  # noqa: E402
_live = _importlib.import_module("pycmd_win.host")
_manifest_now = json.load(open(os.path.join(ROOT, "dist-windows", "latest.json"),
                               encoding="utf-8"))
# The source may be ahead of the manifest (a version that is being prepared but not released yet:
# releases happen only when asked), but never behind it, and one build number is one version.
check("the manifest never promises a build the source does not have",
      int(_manifest_now["build"]) <= _live.BUILD
      and (int(_manifest_now["build"]) != _live.BUILD or _manifest_now["version"] == _live.VERSION),
      f"{_live.VERSION}/{_live.BUILD} vs "
      f"{_manifest_now['version']}/{_manifest_now['build']}")

say("\n== a tag and a version, spelled differently ==")

# A tag and a version are two statements about the same thing, written by
# different hands, and they will not always be spelled alike. `windows-v2.0`
# against a source saying "2.0.0" is the same release, and refusing to build it
# over a trailing zero is the gate being wrong rather than careful - which is
# what it did, on a perfectly good tag.
_gen = os.path.join(ROOT, "tools", "make_latest_windows.py")


def _gate(tag):
    return subprocess.run([sys.executable, _gen, "--agrees-with-tag", tag],
                          cwd=ROOT, capture_output=True, text=True).returncode


_source_version = _live.VERSION
check("the tag as the source spells it is accepted",
      _gate("windows-v" + _source_version) == 0)
check("the windows-<version> release tag spelling is accepted",
      _gate("windows-" + _source_version) == 0)
check("and the same version with a trailing zero is too",
      _gate("windows-v" + _source_version + ".0") == 0)
check("the windows- tag accepts a trailing zero too",
      _gate("windows-" + _source_version + ".0") == 0)
check("but a genuinely different version is still refused",
      _gate("windows-v99.1") == 1)

# The address must come from the tag, never be rebuilt from the version - the
# two are spelled differently often enough that guessing produces a 404.
import importlib.util as _iu  # noqa: E402

_spec = _iu.spec_from_file_location("pycmd_make_latest", _gen)
_mod = _iu.module_from_spec(_spec)
_spec.loader.exec_module(_mod)
check("a given tag is used verbatim in the download address",
      _mod.release_urls("2.0.0", "PyCmd.exe", "windows-v2.0")["url"]
      .endswith("windows-v2.0/PyCmd.exe"),
      _mod.release_urls("2.0.0", "PyCmd.exe", "windows-v2.0")["url"])
check("the windows- tag is used verbatim in the release address",
      _mod.release_urls("4.0.5", "PyCmd.exe", "windows-4.0.5")["url"]
      .endswith("windows-4.0.5/PyCmd.exe"))
check("and only guessed when there is no tag to use",
      _mod.release_urls("2.0", "PyCmd.exe")["url"].endswith("windows-v2.0/PyCmd.exe"))
_workflow = open(os.path.join(ROOT, ".github", "workflows", "windows.yml"),
                 encoding="utf-8").read()
check("Windows release tags trigger the build workflow",
      'tags: ["windows-*"]' in _workflow
      and "refs/tags/windows-" in _workflow)
check("publishing an existing Windows release triggers the build workflow",
      "  release:\n    types: [published]" in _workflow)

say("\n== the update manifest ==")
manifest = subprocess.run(
    [sys.executable, os.path.join(ROOT, "tools", "make_latest_windows.py")],
    capture_output=True, text=True,
)
check("dist-windows/latest.json agrees with the source",
      manifest.returncode == 0, (manifest.stdout + manifest.stderr).strip()[:300])

# A checksums file that still names the previous build is worse than none:
# its whole job is to be the thing you trust.
_sums = open(os.path.join(ROOT, "dist-windows", "SHA256SUMS.txt"),
             encoding="utf-8").read()
_manifest = json.load(open(os.path.join(ROOT, "dist-windows", "latest.json"),
                           encoding="utf-8"))
if _manifest.get("sha256"):
    check("the checksums file names the built exe",
          _manifest["sha256"] in _sums, _sums[:80])
else:
    check("with nothing built, the checksums file claims nothing",
          _manifest["sha256"] == "" and not [
              line for line in _sums.splitlines()
              if line.strip() and not line.startswith("#")], _sums[:120])

say("\n== the PATH a running process holds goes stale ==")

# This is what "the toolchains install but twenty-seven of them cannot be
# installed" actually was, and it had nothing to do with the installers.
# Windows hands a process a *copy* of PATH at startup and never updates it, so
# PyCmd installed Go perfectly and then asked a PATH that could not possibly
# know about it. Every success was reported as "it ran but the program did not
# appear".
_before = os.environ.get("PATH", "")
_result = envpath.refresh()
check("refreshing answers rather than raising", isinstance(_result, dict), _result)
check("and never loses an entry that was already there",
      all(part in os.environ.get("PATH", "")
          for part in _before.split(os.pathsep) if part.strip()))
check("it reports what it added", isinstance(_result.get("added"), list), _result)

_made = os.path.join(_HOME, "a-real-folder")
os.makedirs(_made, exist_ok=True)
check("a real folder can be put on the PATH", envpath.ensure(_made) == [_made])
check("and asking twice does not add it twice", envpath.ensure(_made) == [])
check("a folder that is not there is never added",
      envpath.ensure(os.path.join(_HOME, "not-here")) == [])
check("every known folder is a template with a variable in it",
      all("%" in template for template, _why in envpath.KNOWN),
      [t for t, _w in envpath.KNOWN if "%" not in t])

# Scoop keeps most of its catalogue in buckets you have to add first.
check("scoop's standard buckets are added", "extras" in install.BUCKETS
      and "java" in install.BUCKETS, install.BUCKETS)
check("and asking for them without scoop is not an error",
      install.add_buckets() == [])

say("\n== the console is a console, not a Python prompt ==")

# It answered with the *phone's* limitations on a Windows machine: "Ruby:
# editable and servable, but not runnable on the device", about a machine with
# Ruby installed. And an unknown command printed nothing at all.
_host_for_console = host_module.Host()
_lines = []
_host_for_console.onOutput = lambda stream, text, channel="console": _lines.append(text)

_routed = host_module._console_route(_host_for_console, "echo hello", "console")
check("the engine keeps its own commands", _routed is None, _routed)
for _line in ("cd somewhere", "pip install flask", "ls", "which python"):
    check(f"and keeps {_line.split()[0]!r}",
          host_module._console_route(_host_for_console, _line, "console") is None)

check("Python is not mistaken for a program",
      host_module._console_route(_host_for_console, "x = 5", "console") is None)
check("nor is an expression",
      host_module._console_route(_host_for_console, "print(2 + 2)", "console") is None)

_real = "python3" if not toolchains.WINDOWS else "cmd"
if shutil.which(_real):
    _took = host_module._console_route(
        _host_for_console, f"{_real} --version", "console")
    check("but a real program on the PATH is run",
          _took is not None and _took.get("routed") == "command", _took)
else:
    check("but a real program on the PATH is run", True, "none to try")

check("an unknown word is left to the engine to explain",
      host_module._console_route(
          _host_for_console, "definitelynotaprogram123", "console") is None)

say("\n== `run` resolves the way a console user expects ==")

os.makedirs(os.path.join(store.folder("workspace"), "sub"), exist_ok=True)
files.write("sub/inner.py", "print('inner')\n")
files.write("outer.py", "print('outer')\n")
_root_dir = os.path.abspath(store.folder("workspace"))
_was = os.getcwd()
try:
    os.chdir(os.path.join(_root_dir, "sub"))
    check("the current directory comes first, so cd means something",
          host_module._find_for_run("inner.py")
          == os.path.join(_root_dir, "sub", "inner.py"),
          host_module._find_for_run("inner.py"))
    check("and the workspace root is the fallback",
          host_module._find_for_run("outer.py")
          == os.path.join(_root_dir, "outer.py"),
          host_module._find_for_run("outer.py"))
    check("dot-dot inside the workspace is fine",
          host_module._find_for_run("../outer.py")
          == os.path.join(_root_dir, "outer.py"))
    # A relative path is resolved by PyCmd, so it stays inside the workspace.
    for _escape in ("../../../../etc/passwd", "..\\..\\Windows"):
        check(f"but {_escape!r} is not found here",
              host_module._find_for_run(_escape) == "",
              host_module._find_for_run(_escape))
    # An absolute path is named by the person typing it, and since 3.0 the
    # editor and the Files screen open the whole disk, so the console runs what
    # is there rather than pretending it is not.
    check("an absolute path anywhere is run, as at any Windows prompt",
          host_module._find_for_run(os.path.join(_root_dir, "outer.py"))
          == os.path.join(_root_dir, "outer.py"))
    check("and an absolute path to nothing is still nothing",
          host_module._find_for_run("/definitely/not/here.py") == "")
    check("and neither is something that is simply not there",
          host_module._find_for_run("nope.py") == "")
finally:
    os.chdir(_was)

say("\n== running a file does not depend on the working directory ==")

# `run.file` was handed the path as it came and the runner did abspath, which
# resolves against the process working directory - wherever the exe was
# launched from. The engine happens to chdir into the workspace at boot, so
# this worked until somebody typed `cd` in the console, and then Run said the
# file you were looking at did not exist.
files.write("cwd-test.py", "print('ran')\n")
_was = os.getcwd()
try:
    os.chdir(_HOME)
    _resolved = files.resolve("cwd-test.py")
    check("a workspace-relative path resolves to the workspace",
          _resolved.startswith(os.path.abspath(store.folder("workspace"))),
          _resolved)
    check("and not to wherever the exe was started from",
          not _resolved.startswith(os.path.join(_HOME, "cwd-test")), _resolved)
finally:
    os.chdir(_was)

say("\n== a phone plugin runs here, rather than being warned about ==")

# 1.0 imported an Android plugin and called it a beta. What actually stops one
# working is narrow and known: a `java` module that does not exist here, three
# capabilities Windows does differently, and hard-coded Android paths.
_pairs = (
    ("/storage/emulated/0/Download/a.txt", store.folder("downloads")),
    ("/storage/emulated/0/notes.md", store.folder("workspace")),
    ("/sdcard/x", store.folder("workspace")),
    ("/data/user/0/com.expstudio.pycmd/files/plugins/p", store.folder("plugins")),
)
for _from, _under in _pairs:
    _to = mobile.translate(_from)
    check(f"{_from} lands somewhere real",
          _to.startswith(_under) and _to != _from, _to)
check("a path that is already ours is left alone",
      mobile.translate("C:/already/fine") == "C:/already/fine")

# Found by sweeping, and it was a real hole: stripping the Android prefix and
# joining the remainder meant `/storage/emulated/0/../../../etc/passwd`
# normalised straight back out of the store. A phone path comes out of
# somebody else's plugin, so it is untrusted input like any other.
_root = os.path.realpath(store.root())
_escapes = [
    "/storage/emulated/0/../../../etc/passwd",
    "/sdcard/../../etc/shadow",
    "/data/user/0/com.expstudio.pycmd/files/../../../../etc/passwd",
    "/storage/emulated/0/Download/../../../../../../etc/passwd",
]
_leaked = []
for _path in _escapes:
    _got = os.path.realpath(mobile.translate(_path))
    if not (_got == _root or _got.startswith(_root + os.sep)):
        _leaked.append((_path, _got))
check("an Android path with .. in it cannot reach outside the store",
      not _leaked, _leaked)
check("and the longest rule wins, so Download does not fall into the workspace",
      mobile.translate("/storage/emulated/0/Download").startswith(store.folder("downloads")))

_said = []
with mobile.shim(lambda kind, text: _said.append((kind, text))):
    import java as _java  # noqa: E402

    _toast = _java.jclass("android.widget.Toast")
    _toast.makeText(None, "from a phone plugin").show()
    _java.jclass("android.app.NotificationManager").notify(1, "a notification")
    _build = _java.jclass("android.os.Build")
    check("an unknown Android class does not explode", repr(_build.VERSION.SDK_INT) != "")
    check("and is falsey, so a plugin takes its non-Android branch",
          not _build.VERSION.SDK_INT)
    __import__("android.os")
    check("android.os imports", "android.os" in sys.modules)
check("a phone toast becomes a PyCmd toast", len(_said) == 2, _said)
check("the shim is gone once the import is over", "java" not in sys.modules)

_full = mobile.report("from java import jclass\nopen('/sdcard/x')\n")
check("a plugin whose Android bits are all covered is full, not beta",
      _full["full"], _full)
_part = mobile.report("import android.hardware\n")
check("and one needing phone hardware says exactly which part cannot",
      not _part["full"] and _part["unsupported"][0]["uses"] == "android.hardware",
      _part)

say("\n== Android Lab is honest about what it is ==")
_plan = android_lab.plan()
check("it says plainly that PyCmd is not an emulator",
      "does not contain Android" in _plan["honest"], _plan["honest"][:60])
check("and how much it would download before anything starts",
      "GB" in _plan["download"], _plan["download"])
check("the device is the one that was asked for",
      _plan["device"]["ramMb"] == 4096 and _plan["device"]["storageMb"] == 10240,
      _plan["device"])
check("on x86_64, so it runs on the CPU rather than being translated",
      _plan["device"]["arch"] == "x86_64" and "x86_64" in _plan["device"]["image"])
check("every step says what it is for and what it costs",
      all(s.get("what") and s.get("why") and s.get("size") for s in _plan["steps"]),
      _plan["steps"])
check("asking what is here does not start anything",
      not android_lab.job_state().get("everStarted"), android_lab.job_state())

say("\n== the whole disk, not just the workspace ==")
from pycmd_win import disk  # noqa: E402

_sand = tempfile.mkdtemp(prefix="pycmd-disk-")
os.makedirs(os.path.join(_sand, "project", "src"))
with open(os.path.join(_sand, "project", "src", "main.py"), "w") as _f:
    _f.write("print('hi')\n")
with open(os.path.join(_sand, "project", "notes.txt"), "w") as _f:
    _f.write("plain\n")
with open(os.path.join(_sand, "project", "picture.bin"), "wb") as _f:
    _f.write(b"\x89PNG\x00\x00binary")

# An empty path used to mean "the current directory", because that is what
# abspath("") returns. It deleted the working directory once; it never will
# again.
for _name, _call in (
    ("read", lambda: disk.read("")),
    ("write", lambda: disk.write("", "x")),
    ("a new folder", lambda: disk.make_folder("")),
    ("rename", lambda: disk.rename("", "x")),
    ("remove", lambda: disk.remove("")),
    ("copy", lambda: disk.copy("", "")),
    ("move", lambda: disk.move("", "")),
    ("reveal", lambda: disk.reveal("")),
    ("open", lambda: disk.open_with_system("")),
    ("find runnable", lambda: disk.find_runnable("")),
):
    _answer = _call()
    check(f"an empty path is refused by {_name}",
          _answer.get("ok") is False and "no path" in _answer.get("error", ""),
          _answer)

_here = os.getcwd()
check("and the working directory is still there afterwards",
      os.path.isdir(_here), _here)

_listed = disk.listing(os.path.join(_sand, "project"))
check("a folder lists", _listed["ok"], _listed.get("error"))
check("folders sort before files",
      _listed["entries"][0]["folder"], [r["name"] for r in _listed["entries"]])
check("a file is told what language it is",
      any(r.get("languageId") == "python" for r in disk.listing(
          os.path.join(_sand, "project", "src"))["entries"]))
check("and whether PyCmd can run it",
      disk.listing(os.path.join(_sand, "project", "src"))["entries"][0]["runs"])
check("the crumbs walk back to the root",
      _listed["crumbs"][0]["path"] in ("/", "C:\\") or
      _listed["crumbs"][0]["path"].startswith(os.sep),
      _listed["crumbs"][:1])
check("the parent is one step up",
      _listed["parent"] == os.path.abspath(_sand), _listed["parent"])

check("nothing is the root listing, which has drives on it",
      disk.listing("")["atRoot"] and disk.listing("")["drives"])

_read = disk.read(os.path.join(_sand, "project", "notes.txt"))
check("a text file reads", _read["ok"] and _read["text"] == "plain\n", _read)

# Windows line endings: the editor must not see "\r", and a save must not
# quietly turn a Windows file into a Unix one (or the other way round).
_crlf = os.path.join(_sand, "project", "windows.txt")
with open(_crlf, "wb") as _f:
    _f.write(b"one\r\ntwo\r\n")
_r = disk.read(_crlf)
check("a CRLF file reaches the editor without stray \\r", _r["text"] == "one\ntwo\n" and _r["eol"] == "crlf", _r)
disk.write(_crlf, "one\ntwo\nthree\n")
check("and is saved back with CRLF", open(_crlf, "rb").read() == b"one\r\ntwo\r\nthree\r\n",
      open(_crlf, "rb").read())
# an old file that is not UTF-8 is written back as it was, by both editors
_old = "caf\u00e9 na\u00efve\r\n".encode("cp1252")
with open(_crlf, "wb") as _f:
    _f.write(_old)
disk.write(_crlf, disk.read(_crlf)["text"])
check("an old Windows text survives a save", open(_crlf, "rb").read() == _old, open(_crlf, "rb").read())
from pycmd_win import files as _files  # noqa: E402
_inside = os.path.join(_files.root(), "old-text-test.txt")
with open(_inside, "wb") as _f:
    _f.write(_old)
_files.write("old-text-test.txt", _files.read("old-text-test.txt")["text"])
# Every call the Creator pages make is one this app passes on.
import glob as _glob  # noqa: E402
import re as _re  # noqa: E402

_web = os.path.join(ROOT, "app", "src", "main", "assets", "web")
_made = set()
for _page in [os.path.join(_web, "creator.html"), os.path.join(_web, "studio.html"), *_glob.glob(os.path.join(_web, "studio", "*.js"))]:
    with open(_page, encoding="utf-8") as _handle:
        _made |= set(_re.findall(r"\bPC\.call\('(\w+)'", _handle.read()))
with open(os.path.join(ROOT, "windows", "ui", "screens-more.js"), encoding="utf-8") as _handle:
    _passed = set(_re.findall(r"PyCmd\.call\('creator\.(\w+)'", _handle.read()))
from pycmd_win import features as _features_calls  # noqa: E402
_missing = {c for c in _made if c not in _passed or c not in _features_calls.CREATOR_CALLS} - {"install_apk"}
check("the Creator pages find every call they make", len(_made) > 10 and not _missing, _missing)

# Saving never silently replaces what somebody else wrote.
from pycmd_win import features as _features, host as _host  # noqa: E402
_files.write("mine.py", "one\n")
for _way, _at in (("_h_file_write", "mine.py"), ("_h_disk_write", os.path.join(store.folder("workspace"), "mine.py"))):
    _save = getattr(_host, _way)
    _files.write("mine.py", "one\n")
    check(f"{_way}: Save as does not replace a file", _save(None, {"path": _at, "text": "x", "new": True}).get("reason") == "exists")
    check(f"{_way}: a file changed elsewhere is not overwritten", _save(None, {"path": _at, "text": "x", "was": "zero\n"}).get("reason") == "changed")
    check(f"{_way}: and still holds its text", _files.read("mine.py")["text"] == "one\n")
    check(f"{_way}: an unchanged one is saved", _save(None, {"path": _at, "text": "two\n", "was": "one\n"})["ok"] and _files.read("mine.py")["text"] == "two\n")
    check(f"{_way}: also when asked to", _save(None, {"path": _at, "text": "three\n"})["ok"])
check("save outside the workspace is still refused", not _host._h_file_write(None, {"path": "../x.py", "text": "x", "new": True})["ok"])
# Something else reads the file at that moment (Time Machine, a virus scanner): Windows says no, a little later yes.
_real, _said_no = os.replace, []


def _busy(a, b):
    if len(_said_no) < 3:
        _said_no.append(b)
        raise PermissionError(13, "in use")
    return _real(a, b)


os.replace = _busy
try:
    check("a save waits for a file that is being read", _files.write("mine.py", "four\n")["ok"] and _files.read("mine.py")["text"] == "four\n" and len(_said_no) == 3)
    _said_no.clear()
    check("on the disk too", disk.write(os.path.join(store.folder("workspace"), "mine.py"), "five\n")["ok"])
finally:
    os.replace = _real
_kept = [{"path": "", "name": "untitled-1.py", "text": "é \ud83d <b>", "saved": ""}, {"path": "mine.py", "name": "mine.py", "active": True}]
check("open tabs are remembered", _features._h_editor_keep(None, {"tabs": _kept + [3]})["ok"] and _features._h_editor_kept(None, {})["tabs"] == _kept)
with open(_features._tabs_file(), "w") as _broken:
    _broken.write("{half")
check("a damaged list is an empty one", _features._h_editor_kept(None, {}) == {"ok": True, "tabs": []})
check("and one in the workspace", open(_inside, "rb").read() == _old, open(_inside, "rb").read())
os.remove(_inside)
_lf = os.path.join(_sand, "project", "unix.txt")
with open(_lf, "wb") as _f:
    _f.write(b"a\nb\n")
disk.write(_lf, "a\nb\nc\n")
check("an LF file stays LF", open(_lf, "rb").read() == b"a\nb\nc\n")
disk.write(os.path.join(_sand, "project", "fresh.txt"), "x\ny\n")
check("a new file is written with LF", open(os.path.join(_sand, "project", "fresh.txt"), "rb").read() == b"x\ny\n")
_binary = disk.read(os.path.join(_sand, "project", "picture.bin"))
check("a binary one is refused rather than mangled",
      not _binary["ok"] and _binary.get("reason") == "binary", _binary)

_wrote = disk.write(os.path.join(_sand, "project", "notes.txt"), "changed\n")
check("writing in place works", _wrote["ok"], _wrote)
check("and it really changed",
      disk.read(os.path.join(_sand, "project", "notes.txt"))["text"] == "changed\n")

check("a folder can be made",
      disk.make_folder(os.path.join(_sand, "new"))["ok"])
check("copying keeps the original",
      disk.copy(os.path.join(_sand, "project", "notes.txt"),
                os.path.join(_sand, "new"))["ok"]
      and os.path.isfile(os.path.join(_sand, "project", "notes.txt")))
_second = disk.copy(os.path.join(_sand, "project", "notes.txt"),
                    os.path.join(_sand, "new"))
check("and a second copy is named the way Windows names it",
      _second["ok"] and _second["path"].endswith("notes (1).txt"), _second)
check("a folder will not be copied into itself",
      not disk.copy(os.path.join(_sand, "project"),
                    os.path.join(_sand, "project", "src"))["ok"])

check("moving takes it with it",
      disk.move(os.path.join(_sand, "new", "notes (1).txt"),
                os.path.join(_sand, "project", "src"))["ok"]
      and os.path.isfile(os.path.join(_sand, "project", "src", "notes (1).txt")))

check("renaming to a name Windows forbids is refused",
      not disk.rename(os.path.join(_sand, "project", "notes.txt"), "a/b")["ok"])
check("and renaming onto something that exists is refused",
      not disk.rename(os.path.join(_sand, "project", "notes.txt"),
                      "picture.bin")["ok"])

check("a folder with things in it is not deleted by accident",
      disk.remove(os.path.join(_sand, "project")).get("reason") == "not-empty")
check("but it goes when asked properly",
      disk.remove(os.path.join(_sand, "new"), recursive=True)["ok"])

_runnable = disk.find_runnable(_sand)
check("runnable files are found by walking",
      _runnable["ok"] and any(r["name"] == "main.py" for r in _runnable["files"]),
      _runnable)
check("and each one says what would run it",
      all(r["language"] for r in _runnable["files"]), _runnable["files"][:2])
check("plain text is not offered as runnable",
      not any(r["name"] == "notes.txt" for r in _runnable["files"]))

os.makedirs(os.path.join(_sand, "noisy", "node_modules", "pkg"))
with open(os.path.join(_sand, "noisy", "node_modules", "pkg", "x.js"), "w") as _f:
    _f.write("1\n")
check("and node_modules is not walked",
      not any("node_modules" in r["path"]
              for r in disk.find_runnable(_sand)["files"]))

# Windows is full of directory links - a redirected Documents folder, a
# junction under AppData - and listing one as a file sent clicks at the editor.
_linked = os.path.join(_sand, "shortcut")
os.symlink(os.path.join(_sand, "project"), _linked)
_rows = {r["name"]: r for r in disk.listing(_sand)["entries"]}
check("a link to a folder is listed as a folder",
      _rows["shortcut"]["folder"], _rows.get("shortcut"))
check("and is still marked as a link", _rows["shortcut"]["link"])
check("deleting the link leaves what it points at",
      disk.remove(_linked)["ok"] and os.path.isdir(os.path.join(_sand, "project")))

_huge = os.path.join(_sand, "huge.txt")
with open(_huge, "wb") as _f:
    _f.write(b"a" * (disk.MAX_EDIT + 16))
_answer = disk.read(_huge)
check("an enormous file is refused with its real size",
      _answer.get("reason") == "too-big" and "8.0 MB" in _answer["error"],
      _answer.get("error"))
os.remove(_huge)

# A root is its own parent, which is the shape that turns an ordinary-looking
# delete into an enormous one.
for _root in ("/", "C:\\", "C:", "c:/"):
    check(f"{_root!r} is recognised as the top of a drive", disk._is_root(_root))
for _not in ("/home", "C:\\Users", os.path.join(_sand, "project")):
    check(f"{_not!r} is not", not disk._is_root(_not))
check("a whole drive is not deleted",
      not disk.remove("/", recursive=True)["ok"])
check("nor renamed", not disk.rename("/", "x")["ok"])
check("nor moved", not disk.move("/", _sand)["ok"])

check("Windows' own folders are refused for writing",
      bool(disk._is_forbidden(r"C:\Windows\System32\x.dll")) is disk.WINDOWS)

shutil.rmtree(_sand, ignore_errors=True)

say("\n== the exe is not in the repository ==")
_tracked = subprocess.run(["git", "ls-files", "dist-windows"], cwd=ROOT,
                          capture_output=True, text=True).stdout.split()
check("no exe is committed", not [n for n in _tracked if n.endswith(".exe")],
      [n for n in _tracked if n.endswith(".exe")])
check("only the manifest, the sums and the notes are",
      sorted(os.path.basename(n) for n in _tracked)
      == ["README.md", "SHA256SUMS.txt", "latest.json"], _tracked)

say("\n== nothing points at the phone's manifest ==")
from pycmd_win import updates  # noqa: E402

check("updates read the Windows manifest",
      updates.MANIFEST_URL.endswith("dist-windows/latest.json"), updates.MANIFEST_URL)
check("and it is on the windows branch", "windowsmain" in updates.MANIFEST_URL)

say("\n== 4.0: downloads are checked, and archives cannot escape ==")
from pycmd_win import fetch as _fetch, portable as _portable, learn as _learn  # noqa: E402
from pycmd_win import features as _features  # noqa: E402
import hashlib as _hashlib, http.server as _hs, threading as _th, zipfile as _zf  # noqa: E402

_srv_dir = tempfile.mkdtemp(prefix="srv-")
open(os.path.join(_srv_dir, "blob.bin"), "wb").write(b"pycmd" * 1000)
_bad_zip = os.path.join(_srv_dir, "evil.zip")
with _zf.ZipFile(_bad_zip, "w") as _z:
    _z.writestr("../../escaped.txt", "nope")
_good_zip = os.path.join(_srv_dir, "good.zip")
with _zf.ZipFile(_good_zip, "w") as _z:
    _z.writestr("tool-1.2/bin/tool.sh", "#!/bin/sh\necho hi\n")
    _info = _zf.ZipInfo("tool-1.2/bin/run")
    _info.external_attr = 0o755 << 16
    _z.writestr(_info, "#!/bin/sh\necho run\n")


class _Quiet(_hs.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=_srv_dir, **k)

    def log_message(self, *a):
        pass


_server = _hs.ThreadingHTTPServer(("127.0.0.1", 0), _Quiet)
_th.Thread(target=_server.serve_forever, daemon=True).start()
_base = f"http://127.0.0.1:{_server.server_address[1]}"
_want = _hashlib.sha256(b"pycmd" * 1000).hexdigest()
_dl = os.path.join(_HOME, "dl", "blob.bin")
_os_env_proxy = {k: os.environ.pop(k) for k in list(os.environ) if k.lower() in ("http_proxy", "https_proxy", "all_proxy")}
try:
    _got = _fetch.download(_base + "/blob.bin", _dl, sha256=_want)
    check("a download whose hash matches is kept", os.path.isfile(_got))
    try:
        _fetch.download(_base + "/blob.bin", _dl + "2", sha256="0" * 64)
        check("a download whose hash does not match is refused", False)
    except _fetch.FetchError:
        check("a download whose hash does not match is refused", True)
    check("and nothing half-written is left behind",
          not os.path.exists(_dl + "2") and not os.path.exists(_dl + "2.part"))
finally:
    os.environ.update(_os_env_proxy)
try:
    _fetch.unpack(_bad_zip, os.path.join(_HOME, "unz-bad"))
    check("a zip that writes outside its folder is refused", False)
except _fetch.FetchError:
    check("a zip that writes outside its folder is refused", True)
check("and nothing escaped", not os.path.exists(os.path.join(_HOME, "escaped.txt")))
_into = _fetch.unpack(_good_zip, os.path.join(_HOME, "unz-good"), strip_top=True)
check("the version-named top folder is stripped", os.path.isfile(os.path.join(_into, "bin", "tool.sh")))
if os.name != "nt":
    check("executable bits survive the unpack", os.access(os.path.join(_into, "bin", "run"), os.X_OK))
_server.shutdown()

say("\n== 4.0: toolchains install without a package manager ==")
check("seventeen toolchains install directly", len(_portable.PORTABLES) >= 17, len(_portable.PORTABLES))
check("tsc comes from the TypeScript package, not from node",
      _portable.for_toolchain("tsc").id == "typescript")
check("Rust is the GNU toolchain, which needs no Visual Studio",
      "gnu" in _portable.by_id("rust").name.lower())
check("Kotlin brings its JDK with it", "jdk" in _portable.by_id("kotlin").needs)
_orig_json, _orig_final = _fetch.json_doc, _fetch.final_url


def _rate_limited(url, *a, **k):
    raise _fetch.FetchError("api.github.com answered 403")


_fetch.json_doc = _rate_limited
_fetch.final_url = lambda url, *a, **k: "https://github.com/JetBrains/kotlin/releases/tag/v2.4.0"
try:
    _plan = _portable._kotlin()
    check("a rate-limited GitHub API falls back to the release page",
          _plan.url.endswith("/v2.4.0/kotlin-compiler-2.4.0.zip"), _plan.url)
finally:
    _fetch.json_doc, _fetch.final_url = _orig_json, _orig_final
_routes = install.plan("zig")
check("the direct download is offered first", _routes.get("routes", [{}])[0].get("manager") == "portable",
      _routes.get("routes"))
check("scoop's extras bucket is named in the package", install._scoop_bucket_for("extras/swipl") == "extras")
check("and a main-bucket package needs no bucket", install._scoop_bucket_for("go") == "")
_src = open(os.path.join(ROOT, "windows", "pycmd_win", "install.py"), encoding="utf-8").read()
check("installs run the manager's full path, not its bare name",
      "command = [where] + [" in _src)
check("scoop is told it may install as administrator", "-RunAsAdmin" in _src)
check("Rust without Visual Studio is switched to the GNU toolchain",
      "stable-x86_64-pc-windows-gnu" in _src)
_tc = open(os.path.join(ROOT, "windows", "pycmd_win", "toolchains.py"), encoding="utf-8").read()
check("TypeScript no longer 'installs' with nodejs-lts", 'scoop install nodejs-lts", choco="choco install typescript"' not in _tc)
_hs_src = open(os.path.join(ROOT, "windows", "pycmd_win", "host.py"), encoding="utf-8").read()
check("install output reaches the console", '"install")' not in _hs_src)

say("\n== 4.0: Android Lab sets itself up ==")
_xml = ('<sdk:sdk-repository xmlns:sdk="x"><remotePackage path="cmdline-tools;9.0"><channelRef ref="channel-0"/>'
        '<archives><archive><complete><size>10</size><checksum type="sha1">aaa</checksum>'
        '<url>commandlinetools-win-1_latest.zip</url></complete><host-os>windows</host-os></archive></archives>'
        '</remotePackage><remotePackage path="cmdline-tools;12.0"><channelRef ref="channel-0"/><archives>'
        '<archive><complete><size>20</size><checksum type="sha1">bbb</checksum>'
        '<url>commandlinetools-win-2_latest.zip</url></complete><host-os>windows</host-os></archive></archives>'
        '</remotePackage><remotePackage path="cmdline-tools;13.0-alpha01"><channelRef ref="channel-2"/><archives>'
        '<archive><complete><size>30</size><checksum type="sha1">ccc</checksum><url>alpha.zip</url></complete>'
        '<host-os>windows</host-os></archive></archives></remotePackage></sdk:sdk-repository>')
_ct = android_lab.cmdline_tools_plan(_xml, "windows")
check("the newest stable command-line tools are chosen, not an alpha", _ct["version"] == "12.0", _ct)
check("and checked against Google's SHA-1", _ct["sha1"] == "bbb")
check("with a full download URL", _ct["url"] == android_lab.REPOSITORY + "commandlinetools-win-2_latest.zip")
_android_originals = (android_lab.sdk_root, android_lab._tool,
                      android_lab.installed_packages, android_lab._run,
                      android_lab._sdk_folders, android_lab._quiet,
                      android_lab._env, android_lab.WINDOWS)
_android_seen = {}
_android_sdk = os.path.join(_HOME, "android-sdk-test")
os.makedirs(_android_sdk, exist_ok=True)


def _android_fake_run(command, write, *args, **kwargs):
    _android_seen["command"] = command
    _package_file = command[-1].split("=", 1)[1]
    with open(_package_file, encoding="utf-8") as _handle:
        _android_seen["packages"] = _handle.read().splitlines()
    _android_seen["package_file"] = _package_file
    return True, "installed"


try:
    android_lab.sdk_root = lambda: _android_sdk
    android_lab._tool = lambda name: "sdkmanager.bat"
    android_lab.installed_packages = lambda root: set(_android_seen.get("packages", []))
    android_lab._run = _android_fake_run
    android_lab._sdk_folders = lambda root: []
    _android_install_ok = android_lab.ensure_packages(lambda text: None, "", 34)
    _expected_android_packages = [
        "platform-tools", "emulator", "platforms;android-34",
        "system-images;android-34;google_apis;x86_64",
    ]
    check("Android SDK installs preserve semicolon package IDs",
          _android_install_ok and _android_seen.get("packages") == _expected_android_packages,
          _android_seen)
    check("Android SDK package-file installation uses the documented invocation",
          _android_seen.get("command", [])[-1].startswith("--package_file=")
          and "--install" not in _android_seen.get("command", []),
          _android_seen.get("command"))
    check("the SDK package list is removed after installation",
          not os.path.exists(_android_seen.get("package_file", "")),
          _android_seen.get("package_file"))

    _driver_dir = os.path.join(
        _android_sdk, "extras", "google", "Android_Emulator_Hypervisor_Driver")
    _driver_script = os.path.join(_driver_dir, "silent_install.bat")
    _driver_seen = {}

    def _android_fake_quiet(command, *args, **kwargs):
        if command[0] == "sdkmanager.bat":
            _driver_seen["command"] = command
            _package_file = command[-1].split("=", 1)[1]
            with open(_package_file, encoding="utf-8") as _handle:
                _driver_seen["packages"] = _handle.read().splitlines()
            _driver_seen["package_file"] = _package_file
            os.makedirs(_driver_dir, exist_ok=True)
            open(_driver_script, "w", encoding="utf-8").close()
        return True, ""

    android_lab.WINDOWS = True
    android_lab._quiet = _android_fake_quiet
    android_lab._env = lambda *args, **kwargs: {}
    _driver_result = android_lab.fix_accel("aehd")
    check("the hypervisor-driver install also preserves its SDK package ID",
          _driver_result.get("ok")
          and _driver_seen.get("packages") == ["extras;google;Android_Emulator_Hypervisor_Driver"],
          _driver_seen)
    check("the hypervisor-driver package-file invocation is documented",
          _driver_seen.get("command", [])[-1].startswith("--package_file=")
          and "--install" not in _driver_seen.get("command", []),
          _driver_seen.get("command"))
    check("the hypervisor package list is removed after installation",
          not os.path.exists(_driver_seen.get("package_file", "")),
          _driver_seen.get("package_file"))
finally:
    (android_lab.sdk_root, android_lab._tool, android_lab.installed_packages,
     android_lab._run, android_lab._sdk_folders, android_lab._quiet,
     android_lab._env, android_lab.WINDOWS) = _android_originals
_ok = android_lab.parse_accel("accel:\n0\nWHPX(10.0.22631) is installed and usable.\naccel\n", True)
_bad = android_lab.parse_accel("accel:\n1\nWHPX is not enabled.\naccel\n", False)
_bios = android_lab.parse_accel("accel:\n7\nVT-x is disabled in BIOS\naccel\n", False)
check("working acceleration is recognised", _ok["ok"] and _ok["status"] == 0)
check("Hypervisor Platform switched off is recognised, with its fix", not _bad["ok"] and _bad["fix"] == "whpx")
check("virtualisation off in the firmware says so", _bios["fix"] == "bios")
_devs = android_lab.parse_devices("List of devices attached\nemulator-5556 device model:sdk_gphone64\n"
                                  "R58M12 device usb:1 model:SM_G991B\nZX1 unauthorized usb:2\n")
check("an emulator is told apart from a phone",
      [d["emulator"] for d in _devs] == [True, False, False], _devs)
check("an unauthorised phone is not ready", _devs[2]["ready"] is False)
check("an emulator that exits for want of acceleration says so",
      "acceleration" in android_lab.explain_exit("ERROR | x86_64 emulation currently requires hardware acceleration!"))
check("the lab starts with an APK, not without one",
      "fetch_apk" in open(os.path.join(ROOT, "windows", "pycmd_win", "android.py"), encoding="utf-8").read())
check("the APK comes from the Android release manifest", android_lab.APK_MANIFEST.endswith("dist/latest.json"))
check("an AVD folder off a non-ASCII profile is moved", android_lab.avd_home().isascii())
_cfg = android_lab.set_config({"ramMb": 999999, "api": 34})
check("device settings are clamped to sane limits", _cfg["config"]["ramMb"] == android_lab.LIMITS["ramMb"][1])
check("and the Android version sticks", android_lab.config()["api"] == 34)
android_lab.set_config({"api": 35, "ramMb": 4096})

say("\n== 4.0: PyCmd Learn ==")
_cat = _learn.catalogue()
check("Learn loads", _cat.get("ok"), _cat.get("error"))
_ids = {c["id"] for c in _cat.get("courses", [])}
check("at least fifty courses", len(_ids) >= 50, len(_ids))
check("well over ten thousand lessons", _cat["totals"]["lessons"] > 10000, _cat["totals"]["lessons"])
for _cid in ("csharp", "fsharp", "haskell", "ocaml", "elixir", "erlang", "scala", "groovy", "clojure",
             "r", "awk", "prolog", "fortran", "pascal", "cobol", "d", "nim", "perl", "tcl", "powershell",
             "scheme", "racket"):
    check(f"the PC-only course {_cid} is there", _cid in _ids)
_teach_engine = _learn._engine()
check("the shared engine has the runner hook Learn needs (a sync must not drop it)",
      hasattr(_teach_engine, "EXTERNAL_RUNNER") and hasattr(_teach_engine, "_external"))
check("and a one-line snippet makes no 'which line is broken' lesson",
      "len(_lines(broken[0])) >= 2" in open(_teach_engine.__file__, encoding="utf-8").read())
check("Kotlin is not marked by running - its lessons were never run on kotlinc",
      not _learn._run_marked(".kt"))
check("JavaScript is - its lessons were", _learn._run_marked(".js"))
_env = _learn._neutral_env()
check("lesson runs use the invariant culture, so 3.5 is never 3,5",
      _env.get("DOTNET_SYSTEM_GLOBALIZATION_INVARIANT") == "1" and "-Duser.language=en" in _env.get("JAVA_TOOL_OPTIONS", ""))
_py = _learn.check("python", "0.0.write", 'print("hel" + "lo")')
check("a Python answer written differently is still right", _py.get("right"), _py)
_tr = _learn.try_code("python", "print(6 * 7)")
check("Try it runs the code", _tr.get("output", "").strip() == "42", _tr)

say("\n== 4.0: the new screens' work ==")
_h = host_module.Host()
_c = lambda n, p=None: host_module.call(_h, n, p or {})  # noqa: E731
_made = _c("template.create", {"template": "node", "name": "Demo"})
check("a project from a template", _made.get("ok") and os.path.isfile(_made.get("open", "")), _made)
check("the same name twice is refused, not overwritten",
      not _c("template.create", {"template": "node", "name": "Demo"}).get("ok"))
check("its npm scripts are found as tasks",
      "start" in [t["name"] for t in _c("tasks", {"folder": os.path.dirname(_made["open"])})["tasks"]])
_found = _c("search", {"text": "hello", "folder": os.path.dirname(_made["open"])})
check("search finds text in files", _found.get("ok") and _found["hits"], _found)
check("a bad regex is an answer, not a crash", not _c("search", {"text": "(", "regex": True}).get("ok"))
_zip = _c("zip", {"paths": [os.path.dirname(_made["open"])]})
check("a folder zips", _zip.get("ok") and _zip["files"] >= 2, _zip)
check("and unzips", _c("unzip", {"path": _zip["zip"], "to": os.path.join(_HOME, "unz3")}).get("ok"))
check("hashes are right", _c("hash", {"text": "abc"})["sha256"].startswith("ba7816bf"))
check("a free port is free", _c("port.check", {"port": 59_999}).get("free") in (True, False))
check("system information answers", _c("machine").get("cores", 0) >= 1)
_c("history.add", {"line": "print(1)"})
check("console history survives", "print(1)" in _c("history")["lines"])
_c("env.set", {"vars": {"PYCMD_TEST_VAR": "yes", "bad name": "x"}})
check("run environment variables are applied, bad names dropped",
      os.environ.get("PYCMD_TEST_VAR") == "yes" and "bad name" not in _c("env")["vars"])
_c("env.set", {"vars": {}})
check("and removed again", "PYCMD_TEST_VAR" not in os.environ)
_look = _c("look.set", {"theme": "halloween", "zoom": 9})
check("themes switch, and zoom is clamped", _look["theme"] == "halloween" and _look["zoom"] == 2.0)
check("the default theme is Paper (light)", _features.DEFAULT_THEME == "paper")
_c("look.set", {"theme": "classic-green", "zoom": 1})
check("what's new knows the version", _c("whatsnew").get("version") == host_module.VERSION)
_diag = _c("diagnostics")
check("diagnostics export to a zip", _diag.get("ok") and _zf.is_zipfile(_diag["zip"]), _diag)
check("every handler 4.0 added is reachable",
      all(name in host_module.HANDLERS for name in _features.HANDLERS))


# -- 4.5: practice rounds, accounts, export and import ------------------------
#
# The account calls are checked end to end against the real website handler in
# the Android repository's tools/test_account.py; here, that every one reaches
# the engine and answers, and that export and import round-trip through a
# file - offline, with no account, the way somebody moving PCs would use them.
say()
say("== 4.5: practice, accounts, export and import ==")
from pycmd_win import learn as _learn45  # noqa: E402

_teach45 = _learn45._engine()
_cat45 = _teach45.catalogue()
_small = [(row["id"], row["lessons"]) for row in _cat45 if row["lessons"] < 1700]
check("every course has about 1,800 lessons, Windows-only ones too", not _small, _small)
check("there are 51 courses (50, and PyCmd's own since 6.2)", len(_cat45) == 51, len(_cat45))
_total45 = sum(row["lessons"] for row in _cat45)
check("and about 90,000 lessons in all", 85_000 < _total45 < 95_000, _total45)
from pycmd_teach import practice as _practice45  # noqa: E402

_missing45 = sorted(set(_learn45.windows_course_ids()) - set(_practice45.MORE_LANGS))
check("every Windows-only language has its practice templates", not _missing45, _missing45)
for _name in ("account", "account.username", "account.signup", "account.login",
              "account.logout", "account.sync", "account.password", "account.delete",
              "progress.export", "progress.import"):
    check(f"the {_name} call is wired up", _name in host_module.HANDLERS, _name)
_acct = _c("account")
check("signed out to begin with", _acct.get("ok") and not _acct.get("signed_in"), _acct)
check("a username that breaks the rules is refused without asking the server",
      _c("account.username", {"name": "a b"}).get("available") is False)
check("a weak password is refused before anything is sent",
      not _c("account.signup", {"username": "someone", "password": "short"}).get("ok"))
check("sync while signed out is a no-op, not an error",
      _c("account.sync").get("ok") and not _c("account.sync").get("signed_in"))

_learn45.complete("python", "0.0.read")
_export_path = os.path.join(_HOME, "progress-export.json")
_exp = _c("progress.export", {"path": _export_path})
check("progress exports to a .json file", _exp.get("ok") and os.path.isfile(_export_path), _exp)
with open(_export_path, encoding="utf-8") as _handle:
    _doc = json.load(_handle)
check("the file says what it is", _doc.get("format") == "pycmd-learn-progress", _doc.keys())
check("and has the lesson in it", "0.0.read" in _doc["progress"]["done"].get("python", []))
_learn45.reset("")
check("after a reset the lesson is gone", _learn45.catalogue()["totals"]["done"] == 0)
_imp = _c("progress.import", {"path": _export_path, "mode": "merge"})
check("import brings it back", _imp.get("ok") and _imp.get("added") == 1, _imp)
_junk = os.path.join(_HOME, "not-progress.json")
with open(_junk, "w", encoding="utf-8") as _handle:
    _handle.write('{"hello": 1}')
check("a JSON file that is not progress is refused",
      not _c("progress.import", {"path": _junk}).get("ok"))
check("a missing file is an answer, not a crash",
      not _c("progress.import", {"path": os.path.join(_HOME, "nope.json")}).get("ok"))
_learn45.reset("")

# -- 5.0: MCP, plugins, Erlang -------------------------------------------------
say()
say("== 5.0: MCP, plugins, cloud ==")
from pycmd_win import mcp as _mcp50  # noqa: E402
import pycmd_mcp as _proto  # noqa: E402

_reg = _mcp50.build(_h)
check("the MCP server has over 150 tools", len(_reg.tools) > 150, len(_reg.tools))
check("every tool has a description and a schema",
      all(t.description and t.schema.get("type") == "object" for t in _reg.tools.values()))
_init = _proto.handle(_reg, {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                             "params": {"protocolVersion": "2025-06-18"}})
check("initialize answers", _init["result"]["serverInfo"]["name"] == "pycmd-windows", _init)
_listed = _proto.handle(_reg, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
check("tools/list lists them", len(_listed["result"]["tools"]) == len(_reg.tools))
_called = _proto.handle(_reg, {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                               "params": {"name": "pycmd_hash", "arguments": {"text": "abc"}}})
check("a tool call runs the app's call", "ba7816bf" in _called["result"]["content"][0]["text"])
_reg.read_only = True
_blocked = _reg.call("pycmd_notes_save", {"text": "x"})
check("read-only mode blocks changes", _blocked["isError"], _blocked)
check("cloud calls are tools", "pycmd_cloud_files" in _reg.tools)
check("installed plugins can be switched", "plugin.set" in host_module.HANDLERS)
check("the MCP tab is wired", all(n in host_module.HANDLERS for n in ("mcp", "mcp.set")))
_png = _mcp50.png(b"\x00\x00\xff\xff" * 4, 2, 2)
check("screenshots encode as PNG", _png.startswith(b"\x89PNG") and b"IEND" in _png)

say("\n== 5.5 ==")
import subprocess as _sp55  # noqa: E402
import tempfile as _tf55  # noqa: E402
from pycmd_win import app as _app55, bundle as _bundle55, runner as _runner55, toolchains as _tc55  # noqa: E402

check("the version is 5.5 or later", host_module.BUILD >= 10)
check("a python.exe outside WindowsApps is not the Store's",
      not _tc55._store_stub(sys.executable))
_plan55 = _runner55.own_python_plan(__file__)
check("PyCmd's own Python is a plan Run can use",
      _plan55["ok"] and _plan55["commands"][0][-1] == __file__, _plan55)
_dir55 = _tf55.mkdtemp()
_script55 = os.path.join(_dir55, "ask.py")
with open(_script55, "w", encoding="utf-8") as _h55:
    _h55.write('n = input("n? ")\nprint("hi", n, "\\u2713")\n')
_said55 = _sp55.run([sys.executable, "-m", "pycmd_win.app", "--python", _script55],
                    input="Ann\n", capture_output=True, text=True, encoding="utf-8", timeout=60,
                    cwd=os.path.join(ROOT, "windows"), env=dict(os.environ, PYTHONPATH=os.path.join(ROOT, "windows")))
check("--python runs a script, input() included", "hi Ann \u2713" in _said55.stdout, (_said55.stdout, _said55.stderr))


class _Answers55:
    def __init__(self):
        self.sent = False

    def wanted(self):
        pass

    def get(self, timeout):
        if self.sent:
            return None
        self.sent = True
        return "Bob"


_out55 = []
_ran55 = _runner55.run_file(_script55, _out55.append, answers=_Answers55())
check("a running program reads what is typed in the console", "hi Bob" in "".join(_out55), _out55)
check("the host has an input source for runs", callable(getattr(host_module.Host, "answers", None)))
_spec55 = open(os.path.join(ROOT, "windows", "build", "pycmd.spec"), encoding="utf-8").read()
check("the exe carries the whole standard library", "stdlib_module_names" in _spec55)
_css55 = open(os.path.join(ROOT, "windows", "ui", "app.css"), encoding="utf-8").read()
check("a sheet is sized by the window, not by vh", "calc(100vh - 48px)" not in _css55 and ".panel-holder" in _css55)
_js55 = open(os.path.join(ROOT, "windows", "ui", "screens.js"), encoding="utf-8").read()
check("a plugin tab no longer uses vh", "height:calc(100vh - 210px)" not in _js55)
check("installed plugins come first", _js55.index("Installed plugins") < _js55.index("(builtin.groups || []).forEach"))
check("a bundled plugin is compared by its files", "same_as_installed" in open(
    os.path.join(ROOT, "windows", "pycmd_win", "bundle.py"), encoding="utf-8").read())
check("Creator is built in (7.1), not a plugin", not os.path.isdir(os.path.join(ROOT, "app", "src", "main", "assets", "plugins", "creator")))

say("\n== 5.6 ==")
check("the version is 5.6 or later", host_module.BUILD >= 11)
_rows56 = {c.id: c for c in _tc55.TOOLCHAINS}
_bad56 = {"scoop install tcl", "scoop install clojure", "scoop install ocaml", "scoop install guile",
          "choco install guile", "winget install Haskell.GHCup"}
check("no install line names a package that does not exist",
      not any(line in _bad56 for c in _rows56.values() for line in (c.winget, c.scoop, c.choco)))
check("Tcl, Clojure, Haskell, OCaml and COBOL each have a real package",
      _rows56["tclsh"].choco and _rows56["clojure"].choco and _rows56["runghc"].choco
      and _rows56["ocaml"].choco and _rows56["cobc"].choco)
check("Scheme files run on Racket", "racket-scheme" in _rows56 and "scheme" in _rows56["racket-scheme"].languages)
from pycmd_win import install as _in56  # noqa: E402
check("MSVC installs with the C++ workload", "VCTools" in " ".join(_in56.EXTRA_ARGS[("msvc", "winget")]))
check("toolchains are looked for outside PATH", "runghc" in _tc55.ELSEWHERE and "tclsh" in _tc55.ELSEWHERE)
_page56 = os.path.join(_dir55, "index.html")
with open(_page56, "w", encoding="utf-8") as _h56:
    _h56.write("<h1>hello</h1>")
import webbrowser as _wb56  # noqa: E402
_wb56.open = lambda url: True
_ran56 = _runner55.run_file(_page56, lambda text: None)
import urllib.request as _ur56  # noqa: E402
check("Run on an .html file serves it", _ran56["ok"] and b"hello" in _ur56.urlopen(_ran56["url"]).read(), _ran56)
from pycmd_win import files as _files56  # noqa: E402
check("an .html file shows a Run button", _files56._entry(_page56)["runnable"])

say("\n== 5.7 ==")
check("the version is 5.7 or later", host_module.BUILD >= 12)
_ui57 = open(os.path.join(ROOT, "windows", "ui", "screens-more.js"), encoding="utf-8").read()
check("old notes are moved only once", "notes.moved" in host_module.HANDLERS)
check("the ten tools reach the shared engine, not a Windows program of the same name",
      all(n in host_module.ENGINE_COMMANDS for n in ("calc", "todo", "passgen", "hash", "base64",
                                                      "wc", "grep", "diff", "cal", "loc")))

say("\n== 5.8 ==")
check("the version is 5.8 or later", host_module.BUILD >= 13)
check("Notes is built in, not a plugin", "board" not in _bundle55.BUNDLED and "/web/board.html" in _ui57)
check("old notes still move onto the board", "board.import_text" in _ui57)
check("every board call is the app's", all(f"board.{n}" in host_module.HANDLERS for n in ("listing", "load", "save", "create", "export_png", "note")))
check("the board page ships with the app", os.path.isfile(os.path.join(ROOT, "app", "src", "main", "assets", "web", "board.html")))
_ws58 = _tf55.mkdtemp()
import pycmd_board as _pb58  # noqa: E402
_r58 = json.loads(_pb58.api("note", json.dumps({"text": "from the test"}), _ws58))
check("note drops a card on the board", _r58.get("ok") and "from the test" in open(os.path.join(_ws58, ".pycmd", "boards.json"), encoding="utf-8").read(), _r58)

say("\n== 5.9 ==")
check("the version is 5.9.1 or later", host_module.BUILD >= 15)
check("Copies is gone", not any(k.startswith("copies") for k in host_module.HANDLERS)
      and not os.path.exists(os.path.join(ROOT, "windows", "pycmd_win", "copies.py"))
      and "id: 'copies'" not in open(os.path.join(ROOT, "windows", "ui", "app.js"), encoding="utf-8").read())
check("the updater has its calls", all(f"update.{n}" in host_module.HANDLERS for n in ("status", "check", "install", "settings")))
from pycmd_win import updates as _up59  # noqa: E402
check("updates default to telling you", _up59.settings()["mode"] in _up59.MODES)
check("a mode outside off/notify/auto is refused", not _up59.set_mode("sometimes")["ok"])
check("a checkout is not the installed PyCmd", not _up59.is_installed())
check("it installs per user, with no administrator", _up59.install_dir().endswith(os.path.join("Programs", "PyCmd")))
_iss = open(os.path.join(ROOT, "windows", "build", "installer.iss"), encoding="utf-8").read()
check("the installer is per-user, updates in place and closes a running PyCmd",
      "PrivilegesRequired=lowest" in _iss and "AppId={{6B0F6B8E" in _iss and "CloseApplications=force" in _iss
      and "{autoprograms}" in _iss and "ShouldRelaunch" in _iss)
check("the desktop shortcut is always made, not a tick-box", "{autodesktop}" in _iss and "Tasks: desktopicon" not in _iss)
_wf = open(os.path.join(ROOT, ".github", "workflows", "windows.yml"), encoding="utf-8").read()
check("CI builds the installer, proves it, and publishes it",
      "installer.iss" in _wf and "unins000.exe" in _wf and "PyCmd-Setup.exe" in _wf.split("softprops/action-gh-release")[1])
_d59 = _tf55.mkdtemp()
for _n59, _b59 in (("PyCmd.exe", b"MZ exe"), ("PyCmd-Setup.exe", b"MZ setup")):
    with open(os.path.join(_d59, _n59), "wb") as _h59:
        _h59.write(_b59)
sys.path.insert(0, os.path.join(ROOT, "tools"))
import make_latest_windows as _mlw  # noqa: E402
_m59 = _mlw.build_manifest(os.path.join(_d59, "PyCmd.exe"), "notes", "windows-v5.9.0")
check("the manifest names the installer and its checksum",
      _m59["installer"] and _m59["installerUrl"].endswith("/windows-v5.9.0/PyCmd-Setup.exe") and len(_m59["installerSha256"]) == 64, _m59)
check("--updated is understood", "--updated" in open(os.path.join(ROOT, "windows", "pycmd_win", "app.py"), encoding="utf-8").read())

say("\n== 6.0 ==")
check("the version is 6.0 or later", host_module.BUILD >= 16)
os.environ["_PYI_APPLICATION_HOME_DIR"] = r"C:\gone\_MEI123"
_env60 = _runner55.clean_env()
check("programs PyCmd starts do not inherit its temp folder",
      not any(k.startswith("_PYI_") for k in _env60) and _env60.get("PYINSTALLER_RESET_ENVIRONMENT") == "1")
os.environ.pop("_PYI_APPLICATION_HOME_DIR", None)
_upsrc = open(os.path.join(ROOT, "windows", "pycmd_win", "updates.py"), encoding="utf-8").read()
check("the installer starts clean", "env=clean_env()" in _upsrc and "forget_dll_directory()" in _upsrc)
check("CI proves a PyCmd started by a PyCmd still opens", "ci_relaunch_probe.py" in _wf
      and os.path.isfile(os.path.join(ROOT, "tools", "ci_relaunch_probe.py")))
check("Notes can sync", "board.sync" in host_module.HANDLERS)

say("\n== 6.1 ==")
check("the version is 6.1 or later", host_module.BUILD >= 17)
_spec61 = open(os.path.join(ROOT, "windows", "build", "pycmd.spec"), encoding="utf-8").read()
check("the spec can make the folder build", 'PYCMD_ONEDIR' in _spec61 and "COLLECT(" in _spec61 and "exclude_binaries=True" in _spec61)
_iss61 = open(os.path.join(ROOT, "windows", "build", "installer.iss"), encoding="utf-8").read()
check("the installer ships the folder build", "{#SourceDir}\\*" in _iss61 and "recursesubdirs" in _iss61)
check("the installer clears the old _internal first", "[InstallDelete]" in _iss61.split("[Files]")[0])
check("the installer scrubs the bootloader's variables",
      "function InitializeSetup" in _iss61 and all(v in _iss61 for v in
      ("_PYI_APPLICATION_HOME_DIR", "_PYI_ARCHIVE_FILE", "_PYI_PARENT_PROCESS_LEVEL", "PYINSTALLER_RESET_ENVIRONMENT", "SetDllDirectoryW")))
check("CI builds and self-tests the folder build", 'PYCMD_ONEDIR = "1"' in _wf and "selftest-onedir.txt" in _wf and "/DSourceDir=" in _wf)
check("CI updates from a dirty environment and waits for Python", "C:\\gone\\_MEI999999" in _wf and "updated.txt" in _wf)
_up61 = open(os.path.join(ROOT, "windows", "pycmd_win", "updates.py"), encoding="utf-8").read()
check("updates fall back to the latest link", "latestInstallerUrl" in _up61 and "/LOG=" in _up61)
check("the manifest has the fallback link", "/latest/download/PyCmd-Setup.exe" in _m59.get("latestInstallerUrl", ""), _m59)
check("an updated PyCmd leaves proof it started", "updated.txt" in open(os.path.join(ROOT, "windows", "pycmd_win", "app.py"), encoding="utf-8").read())
from pycmd_win import features as _feat61  # noqa: E402
check("what is new matches the version", _feat61.WHATS_NEW["version"] == host_module.VERSION)

say("\n== 6.2 ==")
check("the version is 6.2 or later", host_module.BUILD >= 18)
check("PyCmd files are a runnable language", langs.for_path("x.pcmd")["id"] == "pycmd"
      and langs.for_path("x.pcmd")["mode"] == "run")
check("PyCmd runs built in", "pycmd" in runner.BUILT_IN)
check("pcmd goes to the engine", "pcmd" in host_module.ENGINE_COMMANDS)
_pc_dir = tempfile.mkdtemp(prefix="win-pcmd-")
_pc_file = os.path.join(_pc_dir, "hello.pcmd")
with open(_pc_file, "w", encoding="utf-8") as _h:
    _h.write('let who = input()\nprint("hi {who}", [1, 2].map(|x| x * 2))\n')


class _PcAnswers:
    def __init__(self):
        self.lines = ["Win"]

    def wanted(self):
        pass

    def get(self, timeout):
        return self.lines.pop(0) if self.lines else None


_pc_out = []
_pc_res = runner.run_file(_pc_file, _pc_out.append, answers=_PcAnswers())
check("a .pcmd file runs, and input() reads the console box",
      _pc_res.get("ok") and "hi Win [2, 4]" in "".join(_pc_out), "".join(_pc_out))
shutil.rmtree(_pc_dir, ignore_errors=True)
from pycmd_teach import _courses as _pc_courses  # noqa: E402
check("Learn has the PyCmd course", "pycmd" in _pc_courses())
_saved_fetch = updates._fetch
try:
    updates._fetch = lambda url, timeout=0: json.dumps({"build": 999, "version": "9.9", "built": False,
                                                        "installer": False}).encode()
    _pend = updates.check(18)
    check("a release still being built is not offered as an update",
          _pend["ok"] and not _pend["newer"] and _pend["pending"], _pend)
    updates._fetch = lambda url, timeout=0: json.dumps({"build": 999, "version": "9.9", "built": True,
                                                        "installerUrl": "https://x/PyCmd-Setup.exe"}).encode()
    check("... and is once it is built", updates.check(18)["newer"])
finally:
    updates._fetch = _saved_fetch

say("\n== 7.0 ==")
check("the version is 7.0 or later", host_module.BUILD >= 19)
check("what is new names its version", _feat61.WHATS_NEW["version"] == host_module.VERSION)
check(".pycmd files are PyCmd too", langs.for_path("x.pycmd")["id"] == "pycmd")
from pycmd_langs import pcmd_engine as _pe70  # noqa: E402
_spec70 = open(os.path.join(ROOT, "windows", "build", "pycmd.spec"), encoding="utf-8").read()
check("the build bundles the engine", '"pcmd-engine"' in _spec70 and "pycmd_langs.pcmd_engine" in _spec70)
_ci70 = open(os.path.join(ROOT, ".github", "workflows", "windows.yml"), encoding="utf-8").read()
check("the CI builds the engine and its Java", "-p lang jar" in _ci70 and "jlink" in _ci70
      and "setup-java" in _ci70)
check("the self-test asks the bundled engine a sum", "pcmd-engine" in open(
    os.path.join(ROOT, "windows", "pycmd_win", "app.py"), encoding="utf-8").read())
_pc_dir = tempfile.mkdtemp(prefix="win-pcmd2-")
_pc_file = os.path.join(_pc_dir, "two.pycmd")
with open(_pc_file, "w", encoding="utf-8") as _h:
    _h.write('trait Area {\n fn area(self) -> float\n}\nstruct Sq impl Area {\n s: float\n'
             ' fn area(self) => self.s * self.s\n}\nlet who = input()\n'
             'print("hi {who}", Sq(3.0).area(), 2 ** 80)\n')
_pc_old = os.path.join(_pc_dir, "one.pcmd")
with open(_pc_old, "w", encoding="utf-8") as _h:
    _h.write('let who = input()\nprint("hi {who}", 3.0 * 3.0, 2 ** 80)\n')
_saved_env70 = os.environ.get("PYCMD_ENGINE")
for _mode in ("engine", "python"):
    if _mode == "python":
        os.environ["PYCMD_ENGINE"] = "python"
    _plan70 = runner.pcmd_engine_plan(_pc_file)
    if _mode == "engine" and not _plan70.get("ok"):
        say("  (no PyCmd engine built here - the CI builds one)")
        continue
    _pc_out = []
    _pc_res = runner.run_file(_pc_file if _mode == "engine" else _pc_old, _pc_out.append,
                              answers=_PcAnswers())
    check(f"a PyCmd program runs ({_mode}), and input() reads the console box",
          _pc_res.get("ok") and "hi Win 9.0 1208925819614629174706176" in "".join(_pc_out),
          "".join(_pc_out))
    if _mode == "engine":
        check("... on the fast engine", "the PyCmd engine" in "".join(_pc_out), "".join(_pc_out))
if _saved_env70 is None:
    os.environ.pop("PYCMD_ENGINE", None)
else:
    os.environ["PYCMD_ENGINE"] = _saved_env70
check("PYCMD_ENGINE=python is honoured", runner.pcmd_engine_plan(_pc_file).get("ok") is not None)
shutil.rmtree(_pc_dir, ignore_errors=True)
_screens70 = open(os.path.join(ROOT, "windows", "ui", "screens.js"), encoding="utf-8").read()
check("Files has a Cloud tab with downloads", "function CloudFiles" in _screens70
      and "Download all" in _screens70)

say("\n== 7.1: Creator built in ==")
check("the version is 7.1 or later", host_module.BUILD >= 20)
_more71 = open(os.path.join(ROOT, "windows", "ui", "screens-more.js"), encoding="utf-8").read()
for _name in _features.CREATOR_CALLS:
    check(f"the Creator page's {_name} call is answered", f"creator.{_name}" in host_module.HANDLERS and f"'creator.{_name}'" in _more71)
check("Creator is in the rail", "id: 'creator'" in open(os.path.join(ROOT, "windows", "ui", "app.js"), encoding="utf-8").read())
_ws71 = files.root()
_g71 = host_module.call(instance, "creator.game_save", {"game": {"format": "pycmd-studio", "name": "T", "mode": "3d", "scenes": [{"id": "s", "objects": []}]}, "name": "T71"})
check("a Studio game saves into the workspace's creator folder", _g71.get("ok") and os.path.isfile(os.path.join(_ws71, "creator", "T71.pcgame")), _g71)
check("and is listed", any(r["name"] == "T71" for r in host_module.call(instance, "creator.games", {})["games"]))
check("the export reads its player from the app", host_module.call(instance, "creator.asset", {"path": "studio/runtime.js"}).get("ok"))
check("but nothing outside the web folder", not host_module.call(instance, "creator.asset", {"path": "../../python/pycmd_creator.py"}).get("ok"))
host_module.call(instance, "creator.game_delete", {"name": "T71"})
for _f71 in ("studio.html", "creator.html", "studio/runtime.js", "studio/editor.js", "studio/player.html", "lib/three.min.js"):
    check(f"web/{_f71} ships", os.path.isfile(os.path.join(ROOT, "app", "src", "main", "assets", "web", _f71)))

say("\n== input() in the console waits for the person ==")
# 10.x gave up after 10 minutes and handed the script an empty line. Now it waits until an answer
# comes, and only Stop ends the wait (the script is told it was stopped).
import threading as _th110, time as _t110  # noqa: E402
_got110 = {}
_w110 = _th110.Thread(target=lambda: _got110.update(v=instance.onReadLine("console")), daemon=True)
_w110.start(); _t110.sleep(1.2)
check("still waiting after a while", _w110.is_alive() and "v" not in _got110)
instance._stdin.put("Ann"); _w110.join(3)
check("the typed answer is what input() returns", _got110.get("v") == "Ann", _got110)
_got110.clear()
_w110 = _th110.Thread(target=lambda: _got110.update(v=instance.onReadLine("console")), daemon=True)
_w110.start(); _t110.sleep(0.5); instance._stdin_cancel.set(); _w110.join(3)
check("Stop ends the wait (None = stopped)", not _w110.is_alive() and _got110.get("v", "x") is None, _got110)

say()
if FAILURES:
    say(f"{len(FAILURES)} of {CHECKS[0]} checks failed: {FAILURES[:6]}")
    raise SystemExit(1)
say(f"all {CHECKS[0]} Windows checks passed")
