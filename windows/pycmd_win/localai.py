"""Local AI on the PC: AirLLM, set up and run by PyCmd.

AirLLM runs big open models with little memory by streaming them from disk one
layer at a time. It needs real CPython with PyTorch, which a frozen PyCmd.exe
does not have, so PyCmd sets up its own private Python for it:

  %LOCALAPPDATA%\\PyCmd\\localai\\python   embeddable CPython 3.12 + pip
                                 \\hf       downloaded models (HF_HOME)
                                 \\shards   AirLLM's per-layer files
                                 \\server.py  the small local server PyCmd starts

The server listens on 127.0.0.1 only, with a random token, and runs inside a
Windows job object whose memory limit is the "RAM for AI" setting - so the
limit is enforced by Windows, not just hoped for.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import zipfile

from . import store

PY_VERSION = "3.12.10"
PY_URL = f"https://www.python.org/ftp/python/{PY_VERSION}/python-{PY_VERSION}-embed-amd64.zip"
GET_PIP = "https://bootstrap.pypa.io/get-pip.py"
AIRLLM = "airllm==4.0.1"
GB = 1024 ** 3

# Hand-picked, all open (no sign-in). params in billions; arch as AirLLM sees it.
CATALOGUE = [
    ("Qwen/Qwen2.5-0.5B-Instruct", 0.5, "Tiny and quick. Good for simple tasks."),
    ("Qwen/Qwen2.5-1.5B-Instruct", 1.5, "Small, fast, decent at following steps."),
    ("HuggingFaceTB/SmolLM2-1.7B-Instruct", 1.7, "Small and light."),
    ("Qwen/Qwen2.5-3B-Instruct", 3.1, "Good balance for most PCs."),
    ("microsoft/Phi-3.5-mini-instruct", 3.8, "Strong reasoning for its size."),
    ("Qwen/Qwen3-4B", 4.0, "Newer Qwen; thinks step by step."),
    ("mistralai/Mistral-7B-Instruct-v0.3", 7.2, "Classic all-rounder."),
    ("Qwen/Qwen2.5-7B-Instruct", 7.6, "Very good all-rounder; uses tools well."),
    ("Qwen/Qwen2.5-Coder-7B-Instruct", 7.6, "Best small model for code."),
    ("deepseek-ai/DeepSeek-R1-Distill-Qwen-7B", 7.6, "Reasoning model (thinks before answering)."),
    ("NousResearch/Hermes-3-Llama-3.1-8B", 8.0, "Llama 3.1 tuned for tools and chat."),
    ("Qwen/Qwen3-8B", 8.2, "Newer Qwen, strong all-round."),
    ("microsoft/phi-4", 14.7, "Smart, strong at maths and code."),
    ("Qwen/Qwen2.5-14B-Instruct", 14.8, "Smarter; slower."),
    ("Qwen/Qwen3-14B", 14.8, "Smarter Qwen 3."),
    ("deepseek-ai/DeepSeek-R1-Distill-Qwen-14B", 14.8, "Bigger reasoning model."),
    ("Qwen/Qwen2.5-Coder-32B-Instruct", 32.8, "Top open coding model; slow on CPU."),
    ("Qwen/Qwen3-32B", 32.8, "Very smart; slow without a GPU."),
    ("Qwen/Qwen2.5-72B-Instruct", 72.7, "Huge: AirLLM streams it; expect minutes per answer."),
    ("deepseek-ai/DeepSeek-R1-Distill-Llama-70B", 70.6, "Huge reasoning model."),
    ("moonshotai/Kimi-K3", 2780.0, "Gigantic (about 2.8 TB to download). AirLLM supports it, but only a big disk and lots of patience will do."),
]
LAYERS = [(1, 24), (2, 28), (4, 36), (9, 40), (16, 48), (40, 64), (100, 80), (10 ** 9, 61)]
SUPPORTED_EXTRA = {"ChatGLMModel", "ChatGLMForConditionalGeneration", "QWenLMHeadModel", "BaichuanForCausalLM",
                   "InternLMForCausalLM", "KimiK3ForConditionalGeneration", "Qwen3_5ForConditionalGeneration",
                   "Qwen4ExpForConditionalGeneration"}

_state = {"proc": None, "job": None, "port": 0, "token": "", "model": "", "installing": False, "step": "",
          "progress": 0.0, "error": "", "started": 0, "loaded": False, "pip": None, "cancel": False, "last_output": 0.0}
_lock = threading.Lock()


# ------------------------------------------------------------------ places and settings

def root() -> str:
    path = os.path.join(store.root(), "localai")
    os.makedirs(path, exist_ok=True)
    return path


def python_exe() -> str:
    return os.path.join(root(), "python", "python.exe" if os.name == "nt" else "bin/python3")


def _log_path() -> str:
    return os.path.join(root(), "localai.log")


def _log(line: str) -> None:
    try:
        with open(_log_path(), "a", encoding="utf-8") as f:
            f.write(time.strftime("%H:%M:%S ") + line.rstrip() + "\n")
    except OSError:
        pass


def settings() -> dict:
    from .features import _settings_get

    s = _settings_get("localai", {}) or {}
    total = machine()["ram_total_gb"]
    return {"model": s.get("model", ""), "ram_gb": float(s.get("ram_gb") or max(2.0, round(total * 0.5, 1))),
            "compression": s.get("compression", "auto"), "max_seq_len": int(s.get("max_seq_len") or 2048),
            "max_new_tokens": int(s.get("max_new_tokens") or 512), "temperature": float(s.get("temperature") or 0.3),
            "threads": int(s.get("threads") or 0), "prefetch": bool(s.get("prefetch", True)),
            "delete_original": bool(s.get("delete_original", True)), "device": s.get("device", "auto"),
            "autostart": bool(s.get("autostart", False)), "keep_loaded": bool(s.get("keep_loaded", True)),
            "gpu_build": s.get("gpu_build", "auto"), "backend": s.get("backend", "ollama"),
            "ollama_model": s.get("ollama_model", ""), "keep_minutes": int(s.get("keep_minutes") or 5)}


def save_settings(values: dict) -> dict:
    from .features import _settings_put

    current = settings()
    for key in list(current):
        if key in (values or {}):
            current[key] = values[key]
    total = machine()["ram_total_gb"]
    current["ram_gb"] = max(1.0, min(float(current["ram_gb"]), max(1.0, total - 0.5)))
    _settings_put("localai", current)
    return {"ok": True, "settings": current}


# ------------------------------------------------------------------ the machine

def machine() -> dict:
    total = avail = 0
    if os.name == "nt":
        try:
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("sullAvailExtendedVirtual", ctypes.c_ulonglong)]

            m = MEMORYSTATUSEX()
            m.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            total, avail = m.ullTotalPhys, m.ullAvailPhys
        except Exception:  # noqa: BLE001
            pass
    else:
        try:
            with open("/proc/meminfo") as f:
                info = dict(line.split(":", 1) for line in f)
            total = int(info["MemTotal"].split()[0]) * 1024
            avail = int(info["MemAvailable"].split()[0]) * 1024
        except (OSError, KeyError, ValueError):
            pass
    disk = shutil.disk_usage(root())
    gpu = _gpu()
    return {"ram_total_gb": round(total / GB, 1), "ram_free_gb": round(avail / GB, 1),
            "disk_free_gb": round(disk.free / GB, 1), "cores": os.cpu_count() or 1, "gpu": gpu,
            "installed": installed(), "folder": root()}


def _gpu() -> dict:
    exe = shutil.which("nvidia-smi")
    if not exe:
        return {}
    try:
        out = subprocess.run([exe, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=8,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.strip().splitlines()
        name, mem = [x.strip() for x in out[0].split(",")]
        return {"name": name, "vram_gb": round(int(mem) / 1024, 1)}
    except Exception:  # noqa: BLE001
        return {}


def installed() -> bool:
    return os.path.exists(python_exe()) and os.path.exists(os.path.join(root(), "python", ".airllm-ok"))


# ------------------------------------------------------------------ setting it all up

def _download(url: str, target: str, label: str, share: tuple) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": "PyCmd-LocalAI"})
    with urllib.request.urlopen(req, timeout=60) as res, open(target + ".part", "wb") as f:
        total, got = int(res.headers.get("Content-Length") or 0), 0
        while True:
            chunk = res.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            if total:
                _state["progress"] = share[0] + (share[1] - share[0]) * got / total
                _state["step"] = f"{label}: {got // (1 << 20)} of {total // (1 << 20)} MB"
    os.replace(target + ".part", target)


def _run(args: list, label: str, share: tuple, timeout: int = 3600) -> None:
    _state["step"], _state["progress"] = label, share[0]
    _log("$ " + " ".join(args))
    env = dict(os.environ, PIP_DISABLE_PIP_VERSION_CHECK="1", PYTHONNOUSERSITE="1", HF_HOME=os.path.join(root(), "hf"))
    try:
        from .runner import clean_env

        env = dict(clean_env(), **{k: env[k] for k in ("PIP_DISABLE_PIP_VERSION_CHECK", "PYTHONNOUSERSITE", "HF_HOME")})
    except Exception:  # noqa: BLE001
        pass
    if len(args) > 2 and args[1:3] == ["-m", "pip"] and args[3:4] == ["install"]:
        # Without a console pip shows no progress at all, so a 2.5 GB download looked frozen.
        # "raw" prints "Progress <done> of <total>" lines we can turn into a real bar.
        args = args[:4] + ["--progress-bar", "raw", "--no-cache-dir", "--retries", "10", "--timeout", "60"] + args[4:]
    _log("$ " + " ".join(args))
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env, cwd=root(),
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    _state["pip"], _state["last_output"] = proc, time.time()
    start, what, logged = time.time(), "", -1

    def watchdog():                         # says so when nothing has moved for a long time
        while proc.poll() is None:
            time.sleep(15)
            quiet = time.time() - _state["last_output"]
            if quiet > 600 and "no progress" not in _state["step"]:
                _state["step"] += f" - no progress for {int(quiet // 60)} min (slow or no connection?)"
    threading.Thread(target=watchdog, daemon=True).start()
    for line in proc.stdout:
        _state["last_output"] = time.time()
        if _state["cancel"]:
            proc.kill()
            raise RuntimeError("Cancelled")
        prog = re.match(r"Progress (\d+) of (\d+)", line.strip())
        if prog:
            done, total = int(prog.group(1)), max(1, int(prog.group(2)))
            pct = done / total
            if total > 20 * (1 << 20):         # big files move the bar; small ones would just flicker
                _state["progress"] = share[0] + (share[1] - share[0]) * 0.9 * pct
            size = lambda n: f"{n / (1 << 30):.2f} GB" if total > (1 << 30) else f"{n // (1 << 20)} MB"
            _state["step"] = f"{label}: {what} {size(done)} of {size(total)} ({int(pct * 100)}%)".replace("  ", " ")
            if int(pct * 20) != logged:          # the log gets every 5%, not every chunk
                logged = int(pct * 20)
                _log(line)
            continue
        _log(line)
        m = re.search(r"(Downloading|Collecting|Installing|Successfully)\s+(\S+)", line)
        if m:
            name = m.group(2).split("/")[-1].replace("%2B", "+")
            short = " ".join(name.split("-")[:2]) if name.endswith((".whl", ".tar.gz")) else name
            if m.group(1) == "Downloading":
                what = short[:40]
            word = {"Installing": "unpacking and installing (big packages take several minutes, the bar waits)",
                    "Successfully": "done"}.get(m.group(1), m.group(1).lower() + " " + short[:50])
            _state["step"] = f"{label}: {word}"
            logged = -1
        if time.time() - start > timeout:
            proc.kill()
            raise RuntimeError(f"{label} took too long")
    code = proc.wait()
    _state["pip"] = None
    if _state["cancel"]:
        raise RuntimeError("Cancelled")
    if code != 0:
        raise RuntimeError(f"{label} failed - see the log")


def install(force: bool = False) -> dict:
    """Sets up Python, PyTorch (GPU build when there is an NVIDIA card) and AirLLM. Runs in the background."""
    if os.name != "nt":
        return {"ok": False, "error": "Local AI setup runs on Windows."}
    if _state["installing"]:
        return {"ok": True, "already": True}
    if installed() and not force:
        return {"ok": True, "installed": True}
    free = shutil.disk_usage(root()).free / GB
    gpu_wanted = bool(_gpu()) and settings().get("gpu_build", "auto") != "cpu"
    need = 9 if gpu_wanted else 3
    if free < need:
        if gpu_wanted and free >= 3:
            gpu_wanted = False                 # not enough room for the GPU build: the CPU one still works
        else:
            return {"ok": False, "error": f"Setting up needs about {need} GB free; there is {free:.1f} GB."}

    def work():
        _state.update(installing=True, error="", progress=0.0, cancel=False)
        try:
            pydir = os.path.join(root(), "python")
            if force and os.path.isdir(pydir):
                shutil.rmtree(pydir, ignore_errors=True)
            if not os.path.exists(os.path.join(pydir, "python.exe")):
                os.makedirs(pydir, exist_ok=True)
                z = os.path.join(root(), "python.zip")
                _download(PY_URL, z, "Downloading Python", (0.0, 0.08))
                with zipfile.ZipFile(z) as archive:
                    for member in archive.namelist():        # no zip-slip: only plain names inside pydir
                        target = os.path.realpath(os.path.join(pydir, member))
                        if not target.startswith(os.path.realpath(pydir) + os.sep):
                            raise RuntimeError("bad file in the Python archive")
                    archive.extractall(pydir)
                os.remove(z)
                for name in os.listdir(pydir):              # turn on site-packages in the embeddable build
                    if name.endswith("._pth"):
                        path = os.path.join(pydir, name)
                        with open(path, encoding="utf-8") as f:
                            lines = [l for l in f.read().splitlines() if l.strip() != "#import site"]
                        lines += ["Lib\\site-packages", "import site"]
                        with open(path, "w", encoding="utf-8") as f:
                            f.write("\n".join(dict.fromkeys(lines)) + "\n")
            py = os.path.join(pydir, "python.exe")
            gp = os.path.join(root(), "get-pip.py")
            _download(GET_PIP, gp, "Downloading pip", (0.08, 0.1))
            _run([py, gp, "--no-warn-script-location"], "Installing pip", (0.1, 0.15))
            gpu = gpu_wanted
            index = "https://download.pytorch.org/whl/cu124" if gpu else "https://download.pytorch.org/whl/cpu"
            try:
                _run([py, "-m", "pip", "install", "--no-warn-script-location", "torch>=2.4", "--index-url", index],
                     "Installing PyTorch" + (" (GPU, about 2.5 GB)" if gpu else " (CPU, about 200 MB)"), (0.15, 0.7))
            except RuntimeError as error:
                if not gpu or "Cancelled" in str(error):
                    raise
                _log(f"GPU build failed ({error}) - trying the CPU build")
                gpu = False
                _run([py, "-m", "pip", "install", "--no-warn-script-location", "torch>=2.4", "--index-url",
                      "https://download.pytorch.org/whl/cpu"], "Installing PyTorch (CPU, about 200 MB)", (0.15, 0.7))
            _run([py, "-m", "pip", "install", "--no-warn-script-location", AIRLLM], "Installing AirLLM", (0.7, 0.95))
            if gpu:
                try:
                    _run([py, "-m", "pip", "install", "--no-warn-script-location", "bitsandbytes"],
                         "Installing 4-bit support", (0.95, 0.97))
                except RuntimeError:
                    _log("bitsandbytes did not install - compression stays off")
            _run([py, "-c", "import airllm, torch; print('ok', torch.__version__)"], "Checking", (0.97, 0.99))
            with open(os.path.join(pydir, ".airllm-ok"), "w") as f:
                f.write(AIRLLM)
            _state.update(step="Ready", progress=1.0)
        except Exception as error:  # noqa: BLE001
            _state.update(error=str(error), step="Setup failed")
            _log("ERROR " + str(error))
        finally:
            _state["installing"] = False
            for leftover in ("get-pip.py", "python.zip", "python.zip.part"):
                try:
                    os.remove(os.path.join(root(), leftover))
                except OSError:
                    pass

    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "started": True, "gpu": gpu_wanted}


def cancel() -> dict:
    """Stops a setup that is under way; the next Set up starts that step again."""
    _state["cancel"] = True
    proc = _state.get("pip")
    if proc and proc.poll() is None:
        proc.kill()
    return {"ok": True}


def _on_exit() -> None:
    """Closing PyCmd stops the local server and any setup, so nothing keeps running unseen."""
    try:
        cancel()
        stop()
    except Exception:  # noqa: BLE001
        pass


import atexit as _atexit  # noqa: E402

_atexit.register(_on_exit)


def uninstall() -> dict:
    stop()
    for name in ("python", "shards"):
        shutil.rmtree(os.path.join(root(), name), ignore_errors=True)
    return {"ok": True}


# ------------------------------------------------------------------ models

def _layers(params_b: float) -> int:
    for limit, n in LAYERS:
        if params_b <= limit:
            return n
    return 80


def estimate(params_b: float, sets: dict = None, m: dict = None) -> dict:
    """What a model costs here: download, disk, memory per layer and a rough speed."""
    sets, m = sets or settings(), m or machine()
    comp = sets["compression"]
    if comp == "auto":
        comp = "4bit" if m["gpu"] else "none"
    factor = {"4bit": 0.28, "8bit": 0.53}.get(comp, 1.0)
    download = params_b * 2.0                          # bf16 checkpoints: 2 bytes per parameter
    disk = download * (factor + (0 if sets["delete_original"] else 1)) + 1
    layer = download * factor / _layers(params_b)
    need = layer * 2.5 + 1.5                           # two layers in flight + PyTorch itself
    fits_ram = need <= sets["ram_gb"]
    whole_in_cache = download * factor + 2 <= m["ram_free_gb"]
    bandwidth = 12.0 if m["gpu"] else 1.2             # GB/s the layers stream at (disk / page cache)
    if whole_in_cache:
        bandwidth *= 3
    per_token = download * factor / bandwidth
    return {"download_gb": round(download, 1), "disk_gb": round(disk, 1), "ram_needed_gb": round(need, 1),
            "fits_ram": fits_ram, "fits_disk": disk <= m["disk_free_gb"] - 2,
            "sec_per_token": round(per_token, 1), "compression": comp}


def catalogue() -> dict:
    sets, m = settings(), machine()
    rows = []
    for repo, params, about in CATALOGUE:
        rows.append({"id": repo, "params_b": params, "about": about, **estimate(params, sets, m)})
    return {"ok": True, "models": rows, "best": best(rows), "machine": m, "settings": sets}


def best(rows: list) -> dict:
    """Three honest picks for this PC: fast, balanced and the smartest that still runs."""
    usable = [r for r in rows if r["fits_ram"] and r["fits_disk"]]
    if not usable:
        return {}
    fast = [r for r in usable if r["sec_per_token"] <= 1.0] or usable[:1]
    balanced = [r for r in usable if r["sec_per_token"] <= 6] or fast
    smart = [r for r in usable if r["params_b"] <= 80]
    return {"fast": max(fast, key=lambda r: r["params_b"])["id"],
            "balanced": max(balanced, key=lambda r: r["params_b"])["id"],
            "smartest": max(smart or usable, key=lambda r: r["params_b"])["id"]}


def _hf(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "PyCmd-LocalAI"})
    with urllib.request.urlopen(req, timeout=25) as res:
        return json.loads(res.read().decode("utf-8"))


def search(query: str = "", limit: int = 25) -> dict:
    """Open text models on Hugging Face that AirLLM can run (standard *ForCausalLM layouts)."""
    q = urllib.parse.urlencode([("search", str(query or "")), ("filter", "text-generation"), ("sort", "downloads"),
                                ("direction", "-1"), ("limit", "60")] +
                               [("expand[]", k) for k in ("safetensors", "config", "gated", "downloads", "tags", "private")])
    try:
        found = _hf("https://huggingface.co/api/models?" + q)
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"Hugging Face did not answer: {error}"}
    sets, m, rows = settings(), machine(), []
    for d in found:
        if d.get("gated") or d.get("private"):
            continue
        arch = ((d.get("config") or {}).get("architectures") or [""])[0]
        tags = d.get("tags") or []
        if "gguf" in tags or "mlx" in tags or not arch:
            continue
        if not (arch.endswith("ForCausalLM") or arch in SUPPORTED_EXTRA):
            continue
        params = ((d.get("safetensors") or {}).get("total") or 0) / 1e9
        if not params:
            continue
        rows.append({"id": d["id"], "params_b": round(params, 1), "arch": arch, "downloads": d.get("downloads", 0),
                     "about": f"{arch.replace('ForCausalLM', '')} · {d.get('downloads', 0):,} downloads",
                     **estimate(params, sets, m)})
        if len(rows) >= limit:
            break
    return {"ok": True, "models": rows}


def downloaded() -> list:
    hub = os.path.join(root(), "hf", "hub")
    out = []
    try:
        for name in os.listdir(hub):
            if name.startswith("models--"):
                full = os.path.join(hub, name)
                size = sum(os.path.getsize(os.path.join(b, f)) for b, _d, fs in os.walk(full) for f in fs)
                out.append({"id": name[8:].replace("--", "/"), "gb": round(size / GB, 2)})
    except OSError:
        pass
    return out


def _shards(model_id: str) -> str:
    """AirLLM's split layers, one folder per model (AirLLM itself would put every model in the same one)."""
    return os.path.join(root(), "shards", re.sub(r"[^\w.-]", "_", str(model_id).replace("/", "--")))


def delete_model(model_id: str) -> dict:
    if _state["model"] == model_id:
        stop()
    name = "models--" + str(model_id).replace("/", "--")
    if "/" in name[8:] or ".." in name:
        return {"ok": False, "error": "bad model name"}
    shutil.rmtree(os.path.join(root(), "hf", "hub", name), ignore_errors=True)
    shutil.rmtree(os.path.join(root(), "shards", name), ignore_errors=True)
    shutil.rmtree(_shards(model_id), ignore_errors=True)
    return {"ok": True}


# ------------------------------------------------------------------ running it

SERVER = r'''
import json, os, sys, threading, time, traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
args = json.loads(sys.argv[1])
TOKEN = args["token"]
state = {"model": None, "tok": None, "error": "", "busy": False, "loaded": False, "step": "starting"}
lock = threading.Lock()
def load():
    try:
        import torch
        if args.get("threads"):
            torch.set_num_threads(int(args["threads"]))
        from airllm import AutoModel
        from transformers import AutoTokenizer
        state["step"] = "downloading / splitting the model (first time can take long)"
        kw = dict(max_seq_len=int(args["max_seq_len"]), layer_shards_saving_path=args["shards"],
                  prefetching=bool(args["prefetch"]), delete_original=bool(args["delete_original"]))
        if args.get("compression") in ("4bit", "8bit"):
            try:
                import bitsandbytes  # noqa: F401
                kw["compression"] = args["compression"]
            except Exception:
                print("compression needs bitsandbytes, which is not installed - running without it", flush=True)
        if args.get("device") and args["device"] != "auto":
            kw["device"] = args["device"]
        state["model"] = AutoModel.from_pretrained(args["model"], **kw)
        state["tok"] = getattr(state["model"], "tokenizer", None) or AutoTokenizer.from_pretrained(args["model"], trust_remote_code=True)
        state["loaded"], state["step"] = True, "ready"
    except Exception as e:
        print(traceback.format_exc(), flush=True)          # the whole story goes to the log
        state["error"], state["step"] = friendly(e), "failed"
def friendly(e):
    t = (type(e).__name__ + ": " + str(e))
    low = t.lower()
    if "1455" in t or "paging file" in low or "commitment" in low:
        return ("Windows ran out of memory while preparing the model (the first start loads one big file of it). "
                "Close other apps, let Windows manage the page file size (System > About > Advanced > Performance), "
                "or pick a smaller model. Details are in the Log tab.")
    if "out of memory" in low and "cuda" in low:
        return "The graphics card ran out of memory. In Settings pick Device: CPU only, or turn on 4-bit compression."
    if "no space left" in low or "os error 112" in low or "disk full" in low:
        return "The disk is full. Free some space (try the Optimize tab) or pick a smaller model."
    if "401" in t or "gated" in low or "restricted" in low:
        return "This model needs a Hugging Face sign-in and approval. Pick an open model from the Library."
    if "404" in t or "repository not found" in low:
        return "Hugging Face does not have that model (check the name)."
    if "architectures" in low or "not supported" in low or "unrecognized" in low:
        return "AirLLM cannot run this kind of model yet. Pick one from the suggested list."
    if "connection" in low or "timed out" in low or "getaddrinfo" in low:
        return "The download stopped (no connection?). Press Run again to carry on."
    return t[-600:] + "  (full details in the Log tab)"
def generate(messages, max_new, temperature, tools):
    tok, model = state["tok"], state["model"]
    try:
        text = tok.apply_chat_template(messages, tools=tools or None, tokenize=False, add_generation_prompt=True)
    except Exception:
        text = tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    ids = tok([text], return_tensors="pt", truncation=True, max_length=int(args["max_seq_len"]))
    import torch
    dev = getattr(model, "running_device", None) or ("cuda" if torch.cuda.is_available() else "cpu")
    inp = ids["input_ids"].to(dev)
    out = model.generate(inp, max_new_tokens=int(max_new), use_cache=True, return_dict_in_generate=True,
                         do_sample=temperature > 0.05, temperature=max(0.05, float(temperature)))
    seq = out.sequences[0][inp.shape[1]:]
    return tok.decode(seq, skip_special_tokens=True), int(inp.shape[1]), int(seq.shape[0])
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.headers.get("X-Token") != TOKEN: return self.reply(403, {"ok": False})
        self.reply(200, {"ok": True, "loaded": state["loaded"], "busy": state["busy"], "step": state["step"], "error": state["error"]})
    def do_POST(self):
        if self.headers.get("X-Token") != TOKEN: return self.reply(403, {"ok": False})
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        if not state["loaded"]:
            return self.reply(503, {"ok": False, "error": state["error"] or "The model is still loading: " + state["step"]})
        with lock:
            state["busy"] = True; t = time.time()
            try:
                text, n_in, n_out = generate(body.get("messages") or [], body.get("max_new_tokens", 512),
                                             body.get("temperature", 0.3), body.get("tools"))
                self.reply(200, {"ok": True, "text": text, "tokens": n_in + n_out, "seconds": round(time.time() - t, 1)})
            except Exception:
                self.reply(500, {"ok": False, "error": traceback.format_exc()[-2000:]})
            finally:
                state["busy"] = False
threading.Thread(target=load, daemon=True).start()
ThreadingHTTPServer(("127.0.0.1", int(args["port"])), H).serve_forever()
'''


def _job_limit(proc, gb: float):
    """Puts the server in a Windows job object that may use at most `gb` of memory."""
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class IO(ctypes.Structure):
            _fields_ = [(n, ctypes.c_ulonglong) for n in ("r", "w", "o", "rb", "wb", "ob")]

        class BASIC(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_longlong), ("PerJobUserTimeLimit", ctypes.c_longlong),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]

        class EXT(ctypes.Structure):
            _fields_ = [("Basic", BASIC), ("Io", IO), ("ProcessMemoryLimit", ctypes.c_size_t),
                        ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                        ("PeakJobMemoryUsed", ctypes.c_size_t)]

        k = ctypes.windll.kernel32
        job = k.CreateJobObjectW(None, None)
        info = EXT()
        # A cap on the RAM it keeps (working set): Windows pages the rest out. A hard commit limit
        # (0x200) made the one-time split fail with "paging file is too small" (os error 1455).
        info.Basic.LimitFlags = 0x1 | 0x2000             # WORKINGSET + KILL_ON_JOB_CLOSE
        info.Basic.MinimumWorkingSetSize = 32 * 1024 * 1024
        info.Basic.MaximumWorkingSetSize = int(max(1.0, gb) * GB)
        k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
        k.AssignProcessToJobObject(job, int(proc._handle))
        return job
    except Exception as error:  # noqa: BLE001
        _log(f"memory limit not applied: {error}")
        return None


def start(model_id: str = "") -> dict:
    if not installed():
        return {"ok": False, "error": "Set up Local AI first."}
    sets = settings()
    model_id = str(model_id or sets["model"] or "").strip()
    if not re.match(r"^[\w.-]+/[\w.-]+$", model_id):
        return {"ok": False, "error": "Pick a model first."}
    with _lock:
        if _state["proc"] and _state["proc"].poll() is None and _state["model"] == model_id:
            return {"ok": True, "already": True}
        stop()
        save_settings({"model": model_id})
        script = os.path.join(root(), "server.py")
        with open(script, "w", encoding="utf-8") as f:
            f.write(SERVER)
        import socket

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        token = secrets.token_hex(16)
        comp = sets["compression"]
        if comp == "auto":
            comp = "4bit" if _gpu() else "none"
        legacy = os.path.join(root(), "shards")
        for old in ("splitted_model", "splitted_model.4bit", "splitted_model.8bit"):
            shutil.rmtree(os.path.join(legacy, old), ignore_errors=True)   # 8.0/8.1 shared one folder for every model
        args = {"token": token, "port": port, "model": model_id, "shards": _shards(model_id),
                "max_seq_len": sets["max_seq_len"], "prefetch": sets["prefetch"], "threads": sets["threads"],
                "delete_original": sets["delete_original"], "compression": comp, "device": sets["device"]}
        env = dict(os.environ, HF_HOME=os.path.join(root(), "hf"), PYTHONNOUSERSITE="1", PYTHONUNBUFFERED="1",
                   HF_HUB_DISABLE_TELEMETRY="1")
        try:
            from .runner import clean_env

            env = dict(clean_env(), HF_HOME=env["HF_HOME"], PYTHONNOUSERSITE="1", PYTHONUNBUFFERED="1",
                       HF_HUB_DISABLE_TELEMETRY="1")
        except Exception:  # noqa: BLE001
            pass
        log = open(_log_path(), "a", encoding="utf-8")
        proc = subprocess.Popen([python_exe(), script, json.dumps(args)], stdout=log, stderr=subprocess.STDOUT,
                                cwd=root(), env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        _state.update(proc=proc, port=port, token=token, model=model_id, started=time.time(), error="",
                      job=None)   # no hard OS memory cap: it broke loading; the slider only guides model choice
        _log(f"started {model_id} on port {port} (RAM limit {sets['ram_gb']} GB, compression {comp})")
    return {"ok": True, "started": True, "model": model_id}


def stop() -> dict:
    proc = _state.get("proc")
    if proc and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
    if _state.get("job") and os.name == "nt":
        try:
            import ctypes

            ctypes.windll.kernel32.CloseHandle(_state["job"])
        except Exception:  # noqa: BLE001
            pass
    _state.update(proc=None, job=None, port=0, token="", model="")
    return {"ok": True}


def _server(method: str, path: str, body=None, timeout: int = 15):
    req = urllib.request.Request(f"http://127.0.0.1:{_state['port']}{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"X-Token": _state["token"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read().decode())
    except urllib.error.HTTPError as error:
        try:
            return json.loads(error.read().decode())
        except Exception:  # noqa: BLE001
            return {"ok": False, "error": f"HTTP {error.code}"}


def status() -> dict:
    proc = _state.get("proc")
    running = bool(proc and proc.poll() is None)
    out = {"ok": True, "installed": installed(), "installing": _state["installing"], "step": _state["step"],
           "progress": round(_state["progress"], 3), "error": _state["error"], "running": running,
           "model": _state["model"] if running else "", "settings": settings()}
    if running:
        try:
            out["server"] = _server("GET", "/health", timeout=3)
        except Exception as error:  # noqa: BLE001
            out["server"] = {"ok": False, "step": f"starting ({error.__class__.__name__})"}
        if not out["server"].get("loaded"):
            detail = _last_progress()
            if detail:
                out["server"]["step"] = str(out["server"].get("step") or "loading") + " - " + detail
    elif proc is not None and proc.poll() is not None:
        out["error"] = out["error"] or f"The local model stopped (exit {proc.returncode}) - the log says why. " \
                                       "If it hit the RAM limit, raise it or pick a smaller model."
    return out


def _last_progress() -> str:
    """The newest download / split progress the model server printed (tqdm lines in the log)."""
    try:
        with open(_log_path(), "rb") as f:
            f.seek(max(0, os.path.getsize(_log_path()) - 6000))
            tail = f.read().decode("utf-8", "replace")
    except OSError:
        return ""
    bits = re.findall(r"([^\r\n|]{0,40})\|[^|\r\n]*\|\s*([^\r\n]{0,60})", tail) or []
    if not bits:
        return ""
    name, rest = bits[-1]
    pct = re.search(r"(\d+)%", name)
    return (name.strip()[-30:] + " " + rest.strip()[:40]).strip() if not pct else f"{name.strip()[-30:]} {rest.strip()[:40]}"


def log_tail(lines: int = 80) -> dict:
    try:
        with open(_log_path(), encoding="utf-8", errors="replace") as f:
            return {"ok": True, "log": "".join(f.readlines()[-int(lines):])}
    except OSError:
        return {"ok": True, "log": ""}


def chat(messages: list, tools: list = None, max_new: int = 0, temperature: float = -1) -> dict:
    """For the AI agent: one answer from the local model. No limits - it is this PC."""
    if settings().get("backend", "ollama") == "ollama":
        from . import ollama
        return ollama.chat(messages, tools, max_new, temperature)
    st = status()
    if not st["running"]:
        if not installed():
            return {"ok": False, "error": "Local AI is not set up yet (More › Local AI)."}
        start()
        return {"ok": False, "error": "The local model is starting - try again when Local AI says Ready.", "retry": True}
    if not (st.get("server") or {}).get("loaded"):
        return {"ok": False, "error": "The local model is still loading: " + str((st.get("server") or {}).get("step", "")),
                "retry": True}
    sets = settings()
    return _server("POST", "/chat", {"messages": messages, "tools": tools or None,
                                     "max_new_tokens": max_new or sets["max_new_tokens"],
                                     "temperature": sets["temperature"] if temperature < 0 else temperature},
                   timeout=6 * 3600)


def api(op: str, body: dict) -> dict:
    body = body or {}
    if op == "backend":                       # switch between Ollama (default) and AirLLM
        name = body.get("name")
        if name in ("ollama", "airllm"):
            from .features import _settings_get, _settings_put
            d = _settings_get("localai", {}) or {}
            d["backend"] = name
            _settings_put("localai", d)
        return {"ok": True, "backend": settings().get("backend")}
    if op == "settings" and body.get("values"):
        from .features import _settings_get, _settings_put
        d = _settings_get("localai", {}) or {}
        d.update({k: v for k, v in body["values"].items()})
        _settings_put("localai", d)
        return {"ok": True, "settings": settings()}
    backend = settings().get("backend", "ollama")
    if backend == "ollama" and op not in ("uninstall", "estimate"):
        from . import ollama
        return ollama.api(op, body)
    return _airllm_api(op, body)


def _airllm_api(op: str, body: dict) -> dict:
    body = body or {}
    if op == "status":
        return status()
    if op == "machine":
        return {"ok": True, **machine()}
    if op == "install":
        return install(bool(body.get("force")))
    if op == "cancel":
        return cancel()
    if op == "uninstall":
        return uninstall()
    if op == "catalogue":
        return catalogue()
    if op == "search":
        return search(body.get("query", ""))
    if op == "downloaded":
        return {"ok": True, "models": downloaded()}
    if op == "delete_model":
        return delete_model(body.get("id", ""))
    if op == "start":
        return start(body.get("id", ""))
    if op == "stop":
        return stop()
    if op == "settings":
        return save_settings(body.get("values") or {}) if body.get("values") else {"ok": True, "settings": settings()}
    if op == "log":
        return log_tail(body.get("lines", 80))
    if op == "estimate":
        return {"ok": True, **estimate(float(body.get("params_b") or 1))}
    return {"ok": False, "error": f"no local AI call {op}"}
