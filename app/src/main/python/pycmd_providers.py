"""AI providers for the agent: your own API key, any model the provider offers, no PyCmd limits.

Every provider here speaks the OpenAI chat-completions API (most do natively, Gemini and Anthropic
through their OpenAI-compatible endpoints), so one small client covers them all, tool calling
included. The model list is read live from the provider's own /models endpoint with your key, so
new models show up without an app update.

Keys stay on the device, in <workspace>/.pycmd/ai-keys.json, and go only to the provider they
belong to. The page never gets a key back - only whether one is saved and its last four letters.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request

PROVIDERS = {
    "nvidia": {"name": "NVIDIA NIM", "base": "https://integrate.api.nvidia.com/v1", "key_url": "https://build.nvidia.com/settings/api-keys",
               "note": "Free: sign in at build.nvidia.com and make a key.", "default": "meta/llama-3.3-70b-instruct"},
    "openrouter": {"name": "OpenRouter", "base": "https://openrouter.ai/api/v1", "key_url": "https://openrouter.ai/keys",
                   "note": "Hundreds of models; the ones ending in :free cost nothing.", "default": "meta-llama/llama-3.3-70b-instruct:free"},
    "groq": {"name": "Groq", "base": "https://api.groq.com/openai/v1", "key_url": "https://console.groq.com/keys",
             "note": "Very fast; has a free tier.", "default": "llama-3.3-70b-versatile"},
    "gemini": {"name": "Google Gemini", "base": "https://generativelanguage.googleapis.com/v1beta/openai", "key_url": "https://aistudio.google.com/apikey",
               "note": "Free tier with a Google account.", "default": "gemini-2.5-flash"},
    "cerebras": {"name": "Cerebras", "base": "https://api.cerebras.ai/v1", "key_url": "https://cloud.cerebras.ai/",
                 "note": "Very fast; has a free tier.", "default": "llama-3.3-70b"},
    "mistral": {"name": "Mistral", "base": "https://api.mistral.ai/v1", "key_url": "https://console.mistral.ai/api-keys",
                "note": "Has a free tier.", "default": "mistral-small-latest"},
    "openai": {"name": "OpenAI", "base": "https://api.openai.com/v1", "key_url": "https://platform.openai.com/api-keys", "note": "Paid.", "default": "gpt-4o-mini"},
    "anthropic": {"name": "Anthropic Claude", "base": "https://api.anthropic.com/v1", "key_url": "https://console.anthropic.com/settings/keys",
                  "note": "Paid.", "default": "claude-sonnet-4-5"},
    "deepseek": {"name": "DeepSeek", "base": "https://api.deepseek.com/v1", "key_url": "https://platform.deepseek.com/api_keys", "note": "Paid, low prices.", "default": "deepseek-chat"},
    "xai": {"name": "xAI Grok", "base": "https://api.x.ai/v1", "key_url": "https://console.x.ai/", "note": "Paid.", "default": "grok-3-mini"},
    "together": {"name": "Together AI", "base": "https://api.together.xyz/v1", "key_url": "https://api.together.xyz/settings/api-keys", "note": "Paid; some free models.", "default": "meta-llama/Llama-3.3-70B-Instruct-Turbo-Free"},
    "fireworks": {"name": "Fireworks", "base": "https://api.fireworks.ai/inference/v1", "key_url": "https://fireworks.ai/account/api-keys", "note": "Paid.", "default": "accounts/fireworks/models/llama-v3p3-70b-instruct"},
    "huggingface": {"name": "Hugging Face", "base": "https://router.huggingface.co/v1", "key_url": "https://huggingface.co/settings/tokens",
                    "note": "Free monthly credits.", "default": "meta-llama/Llama-3.3-70B-Instruct"},
    "custom": {"name": "Custom (OpenAI-compatible)", "base": "", "key_url": "", "note": "Any server that speaks the OpenAI API: LM Studio, vLLM, Ollama on your PC, a company proxy…", "default": ""},
}
ORDER = list(PROVIDERS)
NOT_CHAT = re.compile(r"(embed|whisper|tts|dall-e|image|audio|speech|moderation|rerank|transcri|vision-encoder|clip|stable-diffusion|flux|sdxl|guard|reward|safety)", re.I)
TIMEOUT = 600
_lock = threading.Lock()
_models_cache = {}


class ProviderError(Exception):
    pass


def _keys_path(workspace: str) -> str:
    folder = os.path.join(workspace or os.getcwd(), ".pycmd")
    os.makedirs(folder, exist_ok=True)
    return os.path.join(folder, "ai-keys.json")


def _load(workspace: str) -> dict:
    try:
        with open(_keys_path(workspace), encoding="utf-8") as handle:
            data = json.load(handle)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(workspace: str, data: dict) -> None:
    path = _keys_path(workspace)
    with _lock:
        with open(path + ".tmp", "w", encoding="utf-8") as handle:
            json.dump(data, handle)
        os.replace(path + ".tmp", path)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _entry(workspace: str, pid: str) -> dict:
    if pid not in PROVIDERS:
        raise ProviderError(f"Unknown AI provider '{pid}'.")
    return _load(workspace).get(pid) or {}


def _base(pid: str, entry: dict) -> str:
    base = (entry.get("base") or PROVIDERS[pid]["base"]).strip().rstrip("/")
    if not base:
        raise ProviderError("Set the server address for the custom provider first (🔑 at the top of the agent).")
    if not re.match(r"https?://", base):
        raise ProviderError("The server address must start with http:// or https://")
    return base


def _headers(pid: str, key: str) -> dict:
    h = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "PyCmd-Agent"}
    if key:
        h["Authorization"] = "Bearer " + key
    if pid == "anthropic":
        h["x-api-key"] = key
        h["anthropic-version"] = "2023-06-01"
    if pid == "openrouter":
        h["HTTP-Referer"] = "https://pycmd.pages.dev"
        h["X-Title"] = "PyCmd"
    return h


def _request(url: str, headers: dict, body=None, timeout: float = TIMEOUT):
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as error:
        text = error.read().decode("utf-8", "replace")[:2000]
        try:
            payload = json.loads(text)
            if isinstance(payload, list):          # Gemini answers errors as a list: [{"error": {...}}]
                payload = next((p for p in payload if isinstance(p, dict)), {})
            if not isinstance(payload, dict):
                payload = {"message": str(payload)}
            message = payload.get("error")
            message = message.get("message") if isinstance(message, dict) else message or payload.get("message") or payload.get("detail")
        except ValueError:
            message = text.strip()[:300]
        hint = {401: "The API key was refused - check it under 🔑 in the agent.", 403: "The key is not allowed to do that.",
                404: "Not found - is the model name right?", 429: "The provider says: too many requests or out of credits right now."}.get(error.code, "")
        err = ProviderError(f"{hint} ({error.code}: {str(message or '')[:240]})" if hint else f"The provider answered {error.code}: {str(message or '')[:300]}")
        err.code = error.code
        raise err from None
    except (urllib.error.URLError, OSError) as error:
        err = ProviderError(f"Could not reach the provider: {getattr(error, 'reason', error)}")
        err.code = 0
        raise err from None


# ---------------------------------------------------------------- what the page sees

def listing(workspace: str) -> dict:
    keys = _load(workspace)
    rows = []
    for pid in ORDER:
        p, e = PROVIDERS[pid], keys.get(pid) or {}
        k = str(e.get("key") or "")
        rows.append({"id": pid, "name": p["name"], "note": p["note"], "key_url": p["key_url"], "has_key": bool(k) or (pid == "custom" and bool(e.get("base"))),
                     "key_end": k[-4:] if len(k) > 8 else "", "base": e.get("base", "") if pid == "custom" else "", "model": e.get("model") or p["default"]})
    ready = [r["id"] for r in rows if r["has_key"]]
    return {"ok": True, "providers": rows, "ready": ready}


def set_key(workspace: str, pid: str, key: str = None, base: str = None, model: str = None) -> dict:
    if pid not in PROVIDERS:
        return {"ok": False, "error": f"Unknown AI provider '{pid}'."}
    data = _load(workspace)
    e = dict(data.get(pid) or {})
    if key is not None:
        key = str(key).strip()
        if key:
            e["key"] = key
        else:
            e.pop("key", None)
    if base is not None:
        e["base"] = str(base).strip()
    if model is not None and str(model).strip():
        e["model"] = str(model).strip()
    if e:
        data[pid] = e
    else:
        data.pop(pid, None)
    _save(workspace, data)
    _models_cache.pop(pid, None)
    return {"ok": True}


def models(workspace: str, pid: str, refresh: bool = False) -> dict:
    """The provider's models, read live from its /models endpoint with the saved key."""
    e = _entry(workspace, pid)
    key = str(e.get("key") or "")
    if not key and pid != "custom":
        return {"ok": False, "error": "Add your API key for " + PROVIDERS[pid]["name"] + " first.", "need_key": True}
    cached = _models_cache.get(pid)
    if cached and not refresh and time.time() - cached[0] < 3600:
        return {"ok": True, "models": cached[1], "cached": True}
    url = _base(pid, e) + "/models"
    reply = _request(url, _headers(pid, key), timeout=30)
    rows = reply.get("data") if isinstance(reply, dict) else reply
    if isinstance(reply, dict) and rows is None:
        rows = reply.get("models") or []
    names = []
    for m in rows or []:
        mid = m.get("id") or m.get("name") if isinstance(m, dict) else str(m)
        if not mid:
            continue
        mid = str(mid).replace("models/", "", 1) if pid == "gemini" else str(mid)
        if NOT_CHAT.search(mid) or (isinstance(m, dict) and m.get("type") in ("embedding", "image", "audio", "moderation", "rerank")):
            continue
        names.append(mid)
    names = sorted(set(names), key=lambda n: (not n.endswith(":free"), n.lower()))
    _models_cache[pid] = (time.time(), names)
    return {"ok": True, "models": names}


def test(workspace: str, pid: str) -> dict:
    try:
        found = models(workspace, pid, refresh=True)
    except ProviderError as error:
        return {"ok": False, "error": str(error)}
    if not found.get("ok"):
        return found
    return {"ok": True, "count": len(found["models"]), "message": f"Works - {len(found['models'])} models available."}


# ---------------------------------------------------------------- the chat itself

def _no_pictures(messages: list) -> list:
    """The same chat with pictures turned into a note - for models that cannot see."""
    out = []
    for m in messages:
        c = m.get("content")
        if isinstance(c, list):
            text = " ".join(p.get("text", "") for p in c if isinstance(p, dict) and p.get("type") == "text")
            pics = sum(1 for p in c if isinstance(p, dict) and p.get("type") == "image_url")
            m = dict(m, content=text + f"\n\n[{pics} picture(s) were attached, but this model cannot see pictures - "
                                       "say so, and suggest a model that can, such as Gemini or GPT-4o.]")
        out.append(m)
    return out


def _flatten(messages: list) -> list:
    """The same chat without native tool messages, for models that cannot take them: steps become plain text."""
    messages = _no_pictures(messages)
    out = []
    for m in messages:
        if m.get("tool_calls"):
            fn = m["tool_calls"][0].get("function") or {}
            out.append({"role": "assistant", "content": f"{fn.get('name')}({fn.get('arguments') or '{}'})"})
        elif m.get("role") == "tool":
            out.append({"role": "user", "content": "Result:\n" + str(m.get("content") or "")})
        else:
            out.append({"role": m["role"], "content": m.get("content") or ""})
    merged = []
    for m in out:   # some servers want user and assistant turns to alternate
        if merged and merged[-1]["role"] == m["role"] and m["role"] != "system":
            merged[-1]["content"] += "\n\n" + m["content"]
        else:
            merged.append(dict(m))
    return merged


def chat(workspace: str, pid: str, model: str, messages: list, tools: list = None, max_tokens: int = 8000) -> dict:
    """One chat-completions request. Returns {text, tool_calls: [{name, args}], tokens}."""
    e = _entry(workspace, pid)
    key = str(e.get("key") or "")
    if not key and pid != "custom":
        raise ProviderError("Add your API key for " + PROVIDERS[pid]["name"] + " - tap 🔑 at the top of the agent.")
    model = model or e.get("model") or PROVIDERS[pid]["default"]
    if not model:
        raise ProviderError("Pick a model first.")
    body = {"model": model, "messages": messages, "max_tokens": int(max_tokens), "temperature": 0.3}
    if tools:
        body["tools"] = tools
        body["tool_choice"] = "auto"
    try:
        reply = _request(_base(pid, e) + "/chat/completions", _headers(pid, key), body)
    except ProviderError as error:
        reply, code = None, getattr(error, "code", 0)
        # A model that cannot see pictures: ask again with them as a note.
        if code in (400, 413, 415, 422) and any(isinstance(m.get("content"), list) for m in body["messages"]):
            body["messages"] = messages = _no_pictures(body["messages"])
            try:
                reply = _request(_base(pid, e) + "/chat/completions", _headers(pid, key), body)
            except ProviderError as again:
                error, code = again, getattr(again, "code", 0)
        # Some providers refuse the earlier tool steps in the history (their format differs a little):
        # ask again with those steps written out as text, tools still on.
        if reply is None and code in (400, 422) and any(m.get("tool_calls") or m.get("role") == "tool" for m in messages):
            body["messages"] = _flatten(messages)
            try:
                reply = _request(_base(pid, e) + "/chat/completions", _headers(pid, key), body)
            except ProviderError as again:
                error, code = again, getattr(again, "code", 0)
        # Some models cannot call tools at all: ask again without them, the agent then reads tool lines from the text.
        if reply is None and tools and code in (400, 404, 422) and re.search(r"tool|function", str(error), re.I):
            body.pop("tools", None)
            body.pop("tool_choice", None)
            body["messages"] = _flatten(messages)
            reply = _request(_base(pid, e) + "/chat/completions", _headers(pid, key), body)
        if reply is None:
            raise error
    if isinstance(reply, list):
        reply = next((r for r in reply if isinstance(r, dict)), {})
    if not isinstance(reply, dict):
        raise ProviderError("The provider sent an answer PyCmd could not read.")
    choice = (reply.get("choices") or [{}])[0]
    msg = choice.get("message") or {}
    text = msg.get("content") or ""
    if isinstance(text, list):
        text = "".join(part.get("text", "") for part in text if isinstance(part, dict))
    calls = []
    for c in msg.get("tool_calls") or []:
        fn = c.get("function") or {}
        raw = fn.get("arguments")
        try:
            args = json.loads(raw) if isinstance(raw, str) and raw.strip() else (raw if isinstance(raw, dict) else {})
        except ValueError:
            args = {}
        if fn.get("name"):
            calls.append({"name": fn["name"], "args": args if isinstance(args, dict) else {}})
    usage = reply.get("usage") or {}
    tokens = int(usage.get("total_tokens") or (usage.get("prompt_tokens") or 0) + (usage.get("completion_tokens") or 0) or 0)
    text = re.sub(r"(?s)<think>.*?</think>", "", str(text)).strip()
    return {"text": text, "tool_calls": calls, "tokens": tokens, "model": reply.get("model") or model}


def api(workspace: str, op: str, body: dict) -> dict:
    body = body or {}
    try:
        if op == "list":
            return listing(workspace)
        if op == "set":
            return set_key(workspace, str(body.get("id") or ""), body.get("key"), body.get("base"), body.get("model"))
        if op == "models":
            return models(workspace, str(body.get("id") or ""), bool(body.get("refresh")))
        if op == "test":
            return test(workspace, str(body.get("id") or ""))
    except ProviderError as error:
        return {"ok": False, "error": str(error)}
    return {"ok": False, "error": f"no provider call {op}"}
