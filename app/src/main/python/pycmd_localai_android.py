"""Local AI on Android: open models run on the phone (Google's LiteRT-LM engine, .litertlm files).

The engine itself is Kotlin (com.expstudio.pycmd.ai.LocalAi); this module finds models on
Hugging Face, downloads them, picks the best one for the phone, and turns agent messages
into a request the engine understands. Same calls as the Windows AirLLM side (api(op, body)),
so one Local AI page serves both apps.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request

GB = 1024 ** 3
HF = "https://huggingface.co"
# Open models that are published as .litertlm (params in billions).
CATALOGUE = [
    ("litert-community/SmolLM-135M-Instruct", 0.135, "Tiny: answers instantly, knows little."),
    ("litert-community/Qwen3-0.6B", 0.6, "Very small Qwen 3; quick on any phone."),
    ("litert-community/Qwen2.5-0.5B-Instruct", 0.5, "Small and quick."),
    ("litert-community/granite-4.0-350m-litert-lm", 0.35, "Tiny IBM Granite."),
    ("litert-community/SmolLM2-360M-Instruct", 0.36, "Small and light."),
    ("litert-community/Qwen3.5-0.8B", 0.8, "Newest small Qwen."),
    ("litert-community/Gemma3-1B-IT", 1.0, "Google Gemma 3, good quality for its size."),
    ("litert-community/Qwen2.5-1.5B-Instruct", 1.5, "Good all-rounder, follows steps well."),
    ("litert-community/DeepSeek-R1-Distill-Qwen-1.5B", 1.5, "Reasoning model (thinks first)."),
    ("litert-community/Qwen3-1.7B", 1.7, "Strong small Qwen 3."),
    ("litert-community/Qwen3.5-2B", 2.0, "Newest Qwen, 2B."),
    ("litert-community/gemma-4-E2B-it-litert-lm", 2.0, "Gemma 4 (E2B): best quality under 3 GB."),
    ("litert-community/SmolLM3-3B", 3.0, "SmolLM 3, good reasoning."),
    ("litert-community/Phi-4-mini-instruct", 3.8, "Microsoft Phi-4 mini: smart, needs a strong phone."),
    ("litert-community/Qwen3-4B", 4.0, "Qwen 3 4B: smartest here, needs 8 GB+ RAM."),
    ("litert-community/Qwen3.5-4B", 4.0, "Newest Qwen 4B, needs 8 GB+ RAM."),
]
_state = {"downloading": "", "progress": 0.0, "step": "", "error": "", "cancel": False}


def _engine():
    from java import jclass  # Chaquopy

    return jclass("com.expstudio.pycmd.ai.LocalAi")


def _dir() -> str:
    return str(_engine().modelsDir())


def _settings_path() -> str:
    return os.path.join(_dir(), "settings.json")


def settings() -> dict:
    try:
        with open(_settings_path(), encoding="utf-8") as f:
            s = json.load(f)
    except (OSError, ValueError):
        s = {}
    return {"model": s.get("model", ""), "file": s.get("file", ""), "backend": s.get("backend", "cpu"),
            "context": int(s.get("context") or 4096), "threads": int(s.get("threads") or 0),
            "temperature": float(s.get("temperature") if s.get("temperature") is not None else 0.3),
            "max_new_tokens": int(s.get("max_new_tokens") or 512), "wifi_only": bool(s.get("wifi_only", True)),
            "ram_gb": float(s.get("ram_gb") or 0)}


def save_settings(values: dict) -> dict:
    s = settings()
    for k in list(s):
        if k in (values or {}):
            s[k] = values[k]
    with open(_settings_path(), "w", encoding="utf-8") as f:
        json.dump(s, f)
    return {"ok": True, "settings": s}


def machine() -> dict:
    d = json.loads(str(_engine().device()))
    for k in ("ram_total_gb", "ram_free_gb", "disk_free_gb"):
        d[k] = round(float(d.get(k, 0)), 1)
    d["installed"] = True                     # the engine is built into the app
    d["folder"] = _dir()
    return d


def _hf(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "PyCmd-LocalAI"})
    with urllib.request.urlopen(req, timeout=25) as res:
        return json.loads(res.read().decode("utf-8"))


def _pick_file(siblings: list):
    """The smallest .litertlm that is not tied to one chip vendor or meant for the web."""
    files = [(s["rfilename"], int(s.get("size") or 0)) for s in siblings or [] if s.get("rfilename", "").endswith(".litertlm")]
    plain = [f for f in files if not re.search(r"mediatek|qualcomm|qnn|npu|tensor|web|vl", f[0], re.I)]
    pool = plain or files
    return min(pool, key=lambda f: f[1]) if pool else None


def estimate(size_bytes: int, m: dict = None) -> dict:
    m = m or machine()
    gb = size_bytes / GB
    need = gb * 1.25 + 0.6                  # the weights + working memory
    budget = settings()["ram_gb"] or m["ram_total_gb"] * 0.6
    return {"download_gb": round(gb, 2), "ram_needed_gb": round(need, 1), "fits_ram": need <= budget,
            "fits_disk": gb + 0.5 <= m["disk_free_gb"],
            "speed": "fast" if gb < 0.8 else "ok" if gb < 2.2 else "slow"}


def _info(repo: str) -> dict:
    d = _hf(f"{HF}/api/models/{repo}?blobs=true")
    f = _pick_file(d.get("siblings"))
    if not f or d.get("gated"):
        return {}
    return {"id": repo, "file": f[0], "bytes": f[1]}


_cache = {"at": 0, "rows": []}


def catalogue() -> dict:
    m = machine()
    if time.time() - _cache["at"] > 3600 or not _cache["rows"]:
        rows = []
        for repo, params, about in CATALOGUE:
            try:
                info = _info(repo)
            except Exception:  # noqa: BLE001 - offline: show what we know
                info = {}
            if info:
                rows.append({**info, "params_b": params, "about": about})
        if rows:
            _cache.update(at=time.time(), rows=rows)
    rows = [dict(r, **estimate(r["bytes"], m), downloaded=os.path.exists(os.path.join(_dir(), _local_name(r["id"], r["file"]))))
            for r in _cache["rows"]]
    return {"ok": True, "models": rows, "best": best(rows), "machine": m, "settings": settings()}


def best(rows: list) -> dict:
    usable = [r for r in rows if r["fits_ram"] and r["fits_disk"]]
    if not usable:
        return {}
    fast = [r for r in usable if r["speed"] == "fast"] or usable
    balanced = [r for r in usable if r["speed"] in ("fast", "ok")] or usable
    return {"fast": max(fast, key=lambda r: r["params_b"])["id"], "balanced": max(balanced, key=lambda r: r["params_b"])["id"],
            "smartest": max(usable, key=lambda r: r["params_b"])["id"]}


def search(query: str = "") -> dict:
    q = urllib.parse.urlencode({"search": (str(query or "") + " litert").strip() if query else "litertlm",
                                "sort": "downloads", "direction": "-1", "limit": 40})
    try:
        found = _hf(f"{HF}/api/models?{q}") + (_hf(f"{HF}/api/models?author=litert-community&search={urllib.parse.quote(str(query or ''))}&limit=40") if query else [])
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"Hugging Face did not answer: {error}"}
    m, rows, seen = machine(), [], set()
    for d in found:
        repo = d.get("id", "")
        if repo in seen or d.get("gated") or d.get("private"):
            continue
        seen.add(repo)
        try:
            info = _info(repo)
        except Exception:  # noqa: BLE001
            continue
        if info:
            rows.append(dict(info, params_b=0, about=f"{d.get('downloads', 0):,} downloads", **estimate(info["bytes"], m)))
        if len(rows) >= 20:
            break
    return {"ok": True, "models": rows}


def _local_name(repo: str, file: str) -> str:
    return re.sub(r"[^\w.-]", "_", repo.replace("/", "__")) + "__" + re.sub(r"[^\w.-]", "_", file)


def downloaded() -> list:
    out = []
    for name in os.listdir(_dir()):
        if name.endswith(".litertlm"):
            full = os.path.join(_dir(), name)
            out.append({"id": name.split("__")[0] + "/" + name.split("__")[1] if "__" in name else name,
                        "name": name, "gb": round(os.path.getsize(full) / GB, 2)})
    return out


def download(repo: str, file: str = "") -> dict:
    if _state["downloading"]:
        return {"ok": False, "error": "Already downloading " + _state["downloading"]}
    if not file:
        info = _info(repo)
        if not info:
            return {"ok": False, "error": "That model has no file this phone can run."}
        file = info["file"]
    target = os.path.join(_dir(), _local_name(repo, file))

    def work():
        _state.update(downloading=repo, progress=0.0, error="", cancel=False, step="Starting")
        try:
            url = f"{HF}/{repo}/resolve/main/{urllib.parse.quote(file)}"
            req = urllib.request.Request(url, headers={"User-Agent": "PyCmd-LocalAI"})
            have = os.path.getsize(target + ".part") if os.path.exists(target + ".part") else 0
            if have:
                req.add_header("Range", f"bytes={have}-")
            with urllib.request.urlopen(req, timeout=60) as res, open(target + ".part", "ab" if have else "wb") as f:
                total = int(res.headers.get("Content-Length") or 0) + have
                got = have
                while True:
                    if _state["cancel"]:
                        raise RuntimeError("Cancelled")
                    chunk = res.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk)
                    got += len(chunk)
                    _state["progress"] = got / total if total else 0
                    _state["step"] = f"{got // (1 << 20)} of {total // (1 << 20)} MB"
            os.replace(target + ".part", target)
            save_settings({"model": repo, "file": os.path.basename(target)})
            _state["step"] = "Downloaded"
        except Exception as error:  # noqa: BLE001
            _state.update(error=str(error), step="Download stopped (it resumes next time)")
        finally:
            _state["downloading"] = ""

    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "started": True}


def delete_model(name: str) -> dict:
    name = os.path.basename(str(name))
    path = os.path.join(_dir(), name)
    if settings()["file"] == name:
        stop()
    for p in (path, path + ".part"):
        try:
            os.remove(p)
        except OSError:
            pass
    return {"ok": True}


def start(name: str = "") -> dict:
    s = settings()
    name = os.path.basename(str(name or s["file"]))
    path = os.path.join(_dir(), name)
    if not name or not os.path.exists(path):
        return {"ok": False, "error": "Download a model first."}
    save_settings({"file": name})
    _state["step"] = "Loading the model…"
    r = json.loads(str(_engine().load(path, s["backend"], int(s["context"]), int(s["threads"]))))
    if not r.get("ok") and s["backend"] == "gpu":       # not every phone's GPU can: fall back to the CPU
        r = json.loads(str(_engine().load(path, "cpu", int(s["context"]), int(s["threads"]))))
        r["note"] = "The GPU could not run it; using the CPU."
    _state["step"] = "Ready" if r.get("ok") else "Could not load"
    _state["error"] = "" if r.get("ok") else r.get("error", "")
    return r


def stop() -> dict:
    return json.loads(str(_engine().unload()))


def status() -> dict:
    m = machine()
    return {"ok": True, "installed": True, "installing": bool(_state["downloading"]), "downloading": _state["downloading"],
            "step": _state["step"], "progress": round(_state["progress"], 3), "error": _state["error"],
            "running": bool(m.get("loaded")), "model": os.path.basename(m.get("loaded") or ""), "settings": settings(),
            "machine": m, "server": {"loaded": bool(m.get("loaded")), "step": "ready" if m.get("loaded") else ""}}


def chat(messages: list, tools: list = None) -> dict:
    """For the agent: turns chat messages into one request for the phone's engine."""
    st = status()
    if not st["running"]:
        r = start()
        if not r.get("ok"):
            return {"ok": False, "error": "Local AI: " + r.get("error", "no model loaded") + " (More › Local AI)"}
    s = settings()
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    rest = [m for m in messages if m["role"] != "system"]
    if not rest:
        return {"ok": False, "error": "Nothing to answer."}
    prompt = rest[-1]["content"]
    history = []
    for m in rest[:-1]:
        role = "model" if m["role"] == "assistant" else "user"
        if history and history[-1]["role"] == role:        # the engine wants turns to alternate
            history[-1]["text"] += "\n\n" + m["content"]
        else:
            history.append({"role": role, "text": m["content"]})
    if history and history[0]["role"] == "model":
        history.insert(0, {"role": "user", "text": "(continuing)"})
    if history and history[-1]["role"] == "user":
        prompt = history.pop()["text"] + "\n\n" + prompt
    r = json.loads(str(_engine().generate(json.dumps({"system": system, "history": history, "prompt": prompt,
                                                      "temperature": s["temperature"]}))))
    if r.get("ok"):
        r["tokens"] = int((len(system) + sum(len(h["text"]) for h in history) + len(prompt) + len(r.get("text", ""))) / 3.6)
    return r


def api(op: str, body: dict) -> dict:
    body = body or {}
    if op == "status":
        return status()
    if op == "machine":
        return {"ok": True, **machine()}
    if op == "install":
        return {"ok": True, "installed": True, "note": "The engine is built into PyCmd - just download a model."}
    if op == "catalogue":
        return catalogue()
    if op == "search":
        return search(body.get("query", ""))
    if op == "downloaded":
        return {"ok": True, "models": downloaded()}
    if op == "download":
        return download(body.get("id", ""), body.get("file", ""))
    if op == "cancel":
        _state["cancel"] = True
        return {"ok": True}
    if op == "delete_model":
        return delete_model(body.get("name") or body.get("id", ""))
    if op == "start":
        return start(body.get("name", ""))
    if op == "stop":
        return stop()
    if op == "settings":
        return save_settings(body.get("values") or {}) if body.get("values") else {"ok": True, "settings": settings()}
    if op == "log":
        return {"ok": True, "log": f"{_state['step']}\n{_state['error']}"}
    return {"ok": False, "error": f"no local AI call {op}"}
