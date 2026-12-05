"""Local AI on the PC with Ollama - the default runner.

Ollama runs open models (GGUF, already quantised) fast on CPU or GPU and manages its own
memory, so there is no "paging file too small" problem: this is why PyCmd uses it first and
keeps AirLLM only as a backup for the very biggest models.

PyCmd finds Ollama, offers to install it (winget, or the official installer), starts its
local server on 127.0.0.1:11434, pulls models, and chats over the HTTP API. Nothing here
runs as the app's frozen Python - it talks to the ollama.exe process.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request

from . import store

HOST = "http://127.0.0.1:11434"
GB = 1024 ** 3
INSTALLER = "https://ollama.com/download/OllamaSetup.exe"

# A curated, open, no-sign-in list. Sizes are the quantised download (GB); the user can also
# pull any other model by name. "ctx_gb" ~ RAM to run comfortably.
CATALOGUE = [
    ("qwen2.5:0.5b", 0.4, "Tiny and instant; simple tasks."),
    ("gemma3:1b", 0.8, "Google Gemma 3, tiny and good."),
    ("llama3.2:1b", 1.3, "Small Llama 3.2."),
    ("qwen2.5:1.5b", 1.0, "Small, follows steps well."),
    ("deepseek-r1:1.5b", 1.1, "Small reasoning model (thinks first)."),
    ("qwen2.5:3b", 1.9, "Good balance for most PCs."),
    ("llama3.2:3b", 2.0, "Capable small Llama."),
    ("phi3:mini", 2.2, "Microsoft Phi-3, strong reasoning."),
    ("qwen3:4b", 2.6, "Newer Qwen 3, thinks step by step."),
    ("mistral:7b", 4.4, "Classic 7B all-rounder."),
    ("qwen2.5:7b", 4.7, "Very good all-rounder; uses tools well."),
    ("qwen2.5-coder:7b", 4.7, "Best small model for code."),
    ("deepseek-r1:7b", 4.7, "Reasoning model, 7B."),
    ("llama3.1:8b", 4.9, "Llama 3.1 8B, great all-round."),
    ("gemma3:12b", 8.1, "Gemma 3 12B; needs a strong PC."),
    ("qwen2.5:14b", 9.0, "Smarter; slower."),
    ("qwen2.5-coder:32b", 20.0, "Top open coding model; needs lots of RAM/VRAM."),
    ("llama3.1:70b", 43.0, "Huge; a strong GPU or lots of RAM and patience."),
]

_state = {"installing": False, "step": "", "progress": 0.0, "error": "", "pulling": "", "cancel": False,
          "proc": None, "warm": ""}


# ------------------------------------------------------------------ finding / running Ollama

def exe() -> str:
    found = shutil.which("ollama")
    if found:
        return found
    for base in (os.environ.get("LOCALAPPDATA", ""), os.environ.get("PROGRAMFILES", ""),
                 os.environ.get("PROGRAMFILES(X86)", "")):
        if base:
            for sub in ("Programs\\Ollama\\ollama.exe", "Ollama\\ollama.exe"):
                p = os.path.join(base, sub)
                if os.path.exists(p):
                    return p
    return ""


def _get(path: str, timeout: int = 5):
    with urllib.request.urlopen(urllib.request.Request(HOST + path), timeout=timeout) as r:
        return json.loads(r.read().decode())


def _post(path: str, body: dict, timeout: int = 6 * 3600):
    req = urllib.request.Request(HOST + path, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def running() -> bool:
    try:
        _get("/api/version", timeout=3)
        return True
    except Exception:  # noqa: BLE001
        return False


def ensure_server() -> bool:
    """Start Ollama's own server if it is installed but not answering yet."""
    if running():
        return True
    path = exe()
    if not path:
        return False
    try:
        subprocess.Popen([path, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                         env=dict(os.environ, OLLAMA_HOST="127.0.0.1:11434"))
    except OSError:
        return False
    for _ in range(30):
        time.sleep(1)
        if running():
            return True
    return False


def installed() -> bool:
    return bool(exe()) or running()


# ------------------------------------------------------------------ installing Ollama

def install() -> dict:
    if os.name != "nt":
        return {"ok": False, "error": "Ollama setup here is for Windows."}
    if installed():
        ensure_server()
        return {"ok": True, "installed": True}
    if _state["installing"]:
        return {"ok": True, "already": True}

    def work():
        _state.update(installing=True, error="", progress=0.0, step="Installing Ollama…", cancel=False)
        try:
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            win = shutil.which("winget")
            done = False
            if win:
                _state["step"] = "Installing Ollama with winget…"
                r = subprocess.run([win, "install", "-e", "--id", "Ollama.Ollama", "--silent",
                                    "--accept-package-agreements", "--accept-source-agreements"],
                                   capture_output=True, text=True, creationflags=flags, timeout=1800)
                done = r.returncode == 0 or bool(exe())
                if not done:
                    _log("winget: " + (r.stdout + r.stderr)[-300:])
            if not done:
                _state["step"] = "Downloading the Ollama installer…"
                setup = os.path.join(store.folder("downloads"), "OllamaSetup.exe")
                with urllib.request.urlopen(urllib.request.Request(INSTALLER, headers={"User-Agent": "PyCmd"}),
                                            timeout=120) as resp, open(setup, "wb") as f:
                    total, got = int(resp.headers.get("Content-Length") or 0), 0
                    while True:
                        if _state["cancel"]:
                            raise RuntimeError("Cancelled")
                        chunk = resp.read(1 << 20)
                        if not chunk:
                            break
                        f.write(chunk)
                        got += len(chunk)
                        if total:
                            _state["progress"] = 0.5 * got / total
                            _state["step"] = f"Downloading Ollama: {got // (1 << 20)} of {total // (1 << 20)} MB"
                _state.update(step="Running the installer (a window may appear briefly)…", progress=0.6)
                # The installer is per-user and silent where supported; if the flags are ignored it
                # shows its normal window, which is fine.
                try:
                    subprocess.run([setup, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"],
                                   creationflags=flags, timeout=900)
                except subprocess.SubprocessError:
                    subprocess.Popen([setup])
            _state["step"] = "Starting Ollama…"
            for _ in range(40):
                if exe() and ensure_server():
                    break
                if _state["cancel"]:
                    raise RuntimeError("Cancelled")
                time.sleep(2)
            if not installed():
                raise RuntimeError("Ollama did not finish installing. You can install it yourself from ollama.com, "
                                   "then press Run again.")
            _state.update(step="Ready", progress=1.0)
        except Exception as error:  # noqa: BLE001
            _state.update(error=str(error)[:300], step="Setup failed")
        finally:
            _state["installing"] = False

    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "started": True}


def _log(line: str) -> None:
    try:
        with open(os.path.join(store.folder("logs"), "ollama.log"), "a", encoding="utf-8") as f:
            f.write(time.strftime("%H:%M:%S ") + str(line).rstrip() + "\n")
    except OSError:
        pass


# ------------------------------------------------------------------ models

def _machine() -> dict:
    from . import localai

    return localai.machine()


def estimate(size_gb: float, m: dict = None) -> dict:
    m = m or _machine()
    vram = (m.get("gpu") or {}).get("vram_gb", 0)
    need = size_gb * 1.2 + 0.6
    on_gpu = vram and size_gb + 1 <= vram
    ram_ok = need <= m["ram_total_gb"]
    return {"download_gb": round(size_gb, 1), "ram_needed_gb": round(need, 1), "fits_ram": ram_ok,
            "fits_disk": size_gb + 1 <= m["disk_free_gb"], "on_gpu": bool(on_gpu),
            "speed": "fast" if (on_gpu or size_gb < 2) else "ok" if size_gb < 6 else "slow"}


def have() -> list:
    try:
        data = _get("/api/tags")
    except Exception:  # noqa: BLE001
        return []
    return [{"id": t["name"], "gb": round(t.get("size", 0) / GB, 2)} for t in data.get("models", [])]


def catalogue() -> dict:
    m = _machine()
    mine = {h["id"]: h for h in have()}
    rows = []
    for name, gb, about in CATALOGUE:
        rows.append({"id": name, "params_b": gb, "about": about, "downloaded": name in mine, **estimate(gb, m)})
    for h in mine:                                    # anything the user pulled that is not in our list
        if h not in {c[0] for c in CATALOGUE}:
            gb = mine[h]["gb"]
            rows.append({"id": h, "params_b": gb, "about": "installed", "downloaded": True, **estimate(gb, m)})
    return {"ok": True, "models": rows, "best": best(rows), "machine": m, "settings": _settings()}


def best(rows: list) -> dict:
    usable = [r for r in rows if r["fits_ram"] and r["fits_disk"]]
    if not usable:
        return {}
    fast = [r for r in usable if r["speed"] == "fast"] or usable
    bal = [r for r in usable if r["speed"] in ("fast", "ok")] or usable
    return {"fast": max(fast, key=lambda r: r["params_b"])["id"],
            "balanced": max(bal, key=lambda r: r["params_b"])["id"],
            "smartest": max(usable, key=lambda r: r["params_b"])["id"]}


def search(query: str = "") -> dict:
    q = str(query or "").lower().strip()
    rows = [dict(id=n, params_b=g, about=a, downloaded=False, **estimate(g)) for n, g, a in CATALOGUE
            if not q or q in n.lower() or q in a.lower()]
    note = "" if rows else "No match in the list - type an exact Ollama model name (e.g. mistral:7b) and press Pull."
    return {"ok": True, "models": rows, "note": note, "free_text": True}


def pull(name: str) -> dict:
    name = str(name or "").strip()
    if not re.match(r"^[\w./:-]+$", name):
        return {"ok": False, "error": "Enter a model name like qwen2.5:3b"}
    if not ensure_server():
        return {"ok": False, "error": "Ollama is not running. Set it up first."}
    if _state["pulling"]:
        return {"ok": False, "error": "Already downloading " + _state["pulling"]}

    def work():
        _state.update(pulling=name, progress=0.0, error="", step="Starting download…", cancel=False)
        try:
            req = urllib.request.Request(HOST + "/api/pull", data=json.dumps({"name": name, "stream": True}).encode(),
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=6 * 3600) as resp:
                for raw in resp:
                    if _state["cancel"]:
                        break
                    line = raw.decode().strip()
                    if not line:
                        continue
                    msg = json.loads(line)
                    if msg.get("error"):
                        raise RuntimeError(msg["error"])
                    total, done = msg.get("total"), msg.get("completed")
                    st = msg.get("status", "")
                    if total and done:
                        _state["progress"] = done / total
                        _state["step"] = f"{st}: {done // (1 << 20)} of {total // (1 << 20)} MB"
                    else:
                        _state["step"] = st
            _state["step"] = "Downloaded" if not _state["cancel"] else "Cancelled"
        except Exception as error:  # noqa: BLE001
            _state["error"] = _friendly(error)
            _state["step"] = "Download failed"
        finally:
            _state["pulling"] = ""

    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "started": True}


def delete_model(name: str) -> dict:
    try:
        req = urllib.request.Request(HOST + "/api/delete", data=json.dumps({"name": name}).encode(),
                                     method="DELETE", headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=30)
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": str(error)[:120]}
    return {"ok": True}


def _friendly(e) -> str:
    t = str(e).lower()
    if "connection" in t or "refused" in t or "timed out" in t:
        return "Could not reach Ollama. It may still be starting - press Run again in a moment."
    if "not found" in t or "manifest" in t or "pull" in t:
        return "Ollama does not have a model by that name. Pick one from the list."
    if "memory" in t or "ram" in t:
        return "Not enough memory for that model. Pick a smaller one."
    return str(e)[:200]


# ------------------------------------------------------------------ settings, start, chat, status

def _settings() -> dict:
    from .features import _settings_get

    s = _settings_get("localai", {}) or {}
    return {"model": s.get("ollama_model", ""), "temperature": float(s.get("temperature") or 0.3),
            "max_new_tokens": int(s.get("max_new_tokens") or 512), "keep_minutes": int(s.get("keep_minutes") or 5)}


def _set_model(name: str) -> None:
    from .features import _settings_get, _settings_put

    s = _settings_get("localai", {}) or {}
    s["ollama_model"] = name
    _settings_put("localai", s)


def start(name: str = "") -> dict:
    s = _settings()
    name = str(name or s["model"] or "").strip()
    if not name:
        return {"ok": False, "error": "Pick a model first."}
    if not ensure_server():
        return {"ok": False, "error": "Ollama is not running. Set it up first."}
    _set_model(name)
    if name not in {h["id"] for h in have()}:
        return {"ok": False, "error": f"{name} is not downloaded yet - download it first.", "need_pull": True}

    def warm():
        _state["warm"] = name
        try:
            _post("/api/chat", {"model": name, "messages": [{"role": "user", "content": "hi"}],
                                "stream": False, "keep_alive": f"{s['keep_minutes']}m",
                                "options": {"num_predict": 1}}, timeout=600)
        except Exception as error:  # noqa: BLE001
            _state["error"] = _friendly(error)
        finally:
            _state["warm"] = ""

    threading.Thread(target=warm, daemon=True).start()
    return {"ok": True, "started": True, "model": name}


def stop() -> dict:
    s = _settings()
    if s["model"] and running():
        try:                                   # keep_alive 0 unloads the model from memory now
            _post("/api/chat", {"model": s["model"], "messages": [], "keep_alive": 0}, timeout=15)
        except Exception:  # noqa: BLE001
            pass
    return {"ok": True}


def status() -> dict:
    s = _settings()
    is_running = running()
    out = {"ok": True, "backend": "ollama", "installed": installed(), "installing": _state["installing"] or bool(_state["pulling"]),
           "step": _state["step"], "progress": round(_state["progress"], 3), "error": _state["error"],
           "running": bool(is_running and s["model"]), "model": s["model"], "settings": s,
           "downloading": _state["pulling"], "machine": _machine()}
    loaded = False
    if is_running and s["model"]:
        try:
            ps = _get("/api/ps", timeout=3)
            loaded = any(m.get("name") == s["model"] or m.get("model") == s["model"] for m in ps.get("models", []))
        except Exception:  # noqa: BLE001
            loaded = False
    out["server"] = {"loaded": loaded or bool(_state["warm"]), "step": "warming up…" if _state["warm"] else
                     ("ready" if loaded else "idle (first message loads the model)")}
    return out


def chat(messages: list, tools: list = None, max_new: int = 0, temperature: float = -1) -> dict:
    s = _settings()
    if not s["model"]:
        return {"ok": False, "error": "Pick a model in Local AI first."}
    if not ensure_server():
        return {"ok": False, "error": "Ollama is not running (set it up in Local AI).", "retry": True}
    body = {"model": s["model"], "messages": messages, "stream": False, "keep_alive": f"{s['keep_minutes']}m",
            "options": {"temperature": s["temperature"] if temperature < 0 else temperature,
                        "num_predict": max_new or s["max_new_tokens"]}}
    t0 = time.time()
    try:
        out = _post("/api/chat", body, timeout=6 * 3600)
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode()).get("error", "")
        except Exception:  # noqa: BLE001
            msg = f"HTTP {e.code}"
        if "not found" in msg.lower() or e.code == 404:
            return {"ok": False, "error": f"{s['model']} is not downloaded. Open Local AI and download it.", "retry": False}
        return {"ok": False, "error": _friendly(msg), "retry": True}
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": _friendly(error), "retry": True}
    text = (out.get("message") or {}).get("content", "")
    tokens = int(out.get("prompt_eval_count", 0)) + int(out.get("eval_count", 0))
    return {"ok": True, "text": text, "tokens": tokens, "seconds": round(time.time() - t0, 1)}


def cancel() -> dict:
    _state["cancel"] = True
    return {"ok": True}


def log_tail(lines: int = 80) -> dict:
    p = os.path.join(store.folder("logs"), "ollama.log")
    try:
        with open(p, encoding="utf-8", errors="replace") as f:
            return {"ok": True, "log": "".join(f.readlines()[-int(lines):])}
    except OSError:
        return {"ok": True, "log": _state["step"] + ("\n" + _state["error"] if _state["error"] else "")}


def api(op: str, body: dict) -> dict:
    body = body or {}
    if op == "status":
        return status()
    if op == "machine":
        return {"ok": True, **_machine()}
    if op == "install":
        return install()
    if op == "cancel":
        return cancel()
    if op == "catalogue":
        return catalogue()
    if op == "search":
        return search(body.get("query", ""))
    if op == "downloaded":
        return {"ok": True, "models": have()}
    if op == "download":
        return pull(body.get("id") or body.get("name", ""))
    if op == "delete_model":
        return delete_model(body.get("id") or body.get("name", ""))
    if op == "start":
        return start(body.get("id") or body.get("name", ""))
    if op == "stop":
        return stop()
    if op == "settings":
        if body.get("values"):
            from .features import _settings_get, _settings_put

            cur = _settings_get("localai", {}) or {}
            cur.update({k: v for k, v in body["values"].items()})
            _settings_put("localai", cur)
        return {"ok": True, "settings": _settings()}
    if op == "log":
        return log_tail(body.get("lines", 80))
    return {"ok": False, "error": f"no local AI call {op}"}
