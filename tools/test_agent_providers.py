"""AI agent with your own key: the real page (agent.html) + the real Python agent + a fake provider.

A fake OpenAI-compatible server stands in for NVIDIA NIM / Groq / OpenRouter... It checks the key,
lists models (with some non-chat ones the app must hide), and answers chat requests: the first turn
asks for a tool natively (tool_calls), the next gives the final answer. A second fake provider
rejects tools, so the agent's no-tools fallback runs. Run: python3 tools/test_agent_providers.py
"""
import json, os, sys, tempfile, threading, subprocess, http.server, socketserver
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))
import pycmd_mcp, pycmd_agent, pycmd_providers as P

WS = tempfile.mkdtemp(prefix="ws_")
reg = pycmd_mcp.Registry("t", "1")
reg.add("file_list", "Lists files in the workspace.", lambda **kw: "hello.txt\nnotes.md", {}, read_only=True)
pycmd_agent.set_registry(reg, WS)
pycmd_agent.CORE = ("file_list",) + tuple(n for n in pycmd_agent.CORE if n != "file_list")
ok = bad = 0
def t(name, cond, extra=None):
    global ok, bad
    if cond: ok += 1; print("PASS", name)
    else: bad += 1; print("FAIL", name, json.dumps(extra)[:500] if extra is not None else "")

SEEN = []
class Fake(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def _auth(self):
        if self.headers.get("Authorization") != "Bearer sk-good-12345678":
            self._send(401, {"error": {"message": "Invalid API key"}}); return False
        return True
    def do_GET(self):
        if not self._auth(): return
        if self.path.endswith("/models"):
            return self._send(200, {"data": [{"id": "meta/llama-3.3-70b-instruct"}, {"id": "nvidia/nv-embedqa-e5-v5"}, {"id": "zeta/chat:free"}, {"id": "stabilityai/stable-diffusion-xl"}]})
        self._send(404, {})
    def do_POST(self):
        if not self._auth(): return
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        SEEN.append({"path": self.path, "body": body})
        notools = "/notools/" in self.path
        if "/strict/" in self.path and any(m.get("role") == "tool" for m in body["messages"]):
            # like Google Gemini: refuses this history, and sends the error as a LIST
            b = json.dumps([{"error": {"code": 400, "message": "Please ensure that function response turn comes immediately after a function call turn.", "status": "INVALID_ARGUMENT"}}]).encode()
            self.send_response(400); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b); return
        if "/alwaysbad/" in self.path:
            b = json.dumps([{"error": {"code": 400, "message": "API key not valid. Please pass a valid API key.", "status": "INVALID_ARGUMENT"}}]).encode()
            self.send_response(400); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b); return
        if notools and body.get("tools"):
            return self._send(400, {"error": {"message": "This model does not support tools / function calling"}})
        msgs = body["messages"]
        if msgs[0]["role"] != "system":
            return self._send(400, {"error": {"message": "no system"}})
        if any(m.get("role") == "tool" or str(m.get("content", "")).startswith("Result:") for m in msgs):
            return self._send(200, {"model": body["model"], "choices": [{"message": {"content": "<think>hmm</think>You have 2 files: hello.txt and notes.md."}}], "usage": {"total_tokens": 321}})
        if not body.get("tools") and not notools:
            return self._send(200, {"model": body["model"], "choices": [{"message": {"content": "Summary: the user said a, I said b."}}], "usage": {"total_tokens": 40}})
        if notools:
            return self._send(200, {"model": body["model"], "choices": [{"message": {"content": "file_list({})"}}], "usage": {"prompt_tokens": 50, "completion_tokens": 5}})
        return self._send(200, {"model": body["model"], "choices": [{"message": {"content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "file_list", "arguments": "{}"}}]}}], "usage": {"total_tokens": 123}})

class TS(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
fake = TS(("127.0.0.1", 0), Fake); threading.Thread(target=fake.serve_forever, daemon=True).start()
FAKE = f"http://127.0.0.1:{fake.server_address[1]}"
P.PROVIDERS["nvidia"]["base"] = FAKE + "/v1"          # NVIDIA NIM, pointed at the fake

# ---------------------------------------------------------------- Python level
api = lambda name, body: json.loads(pycmd_agent.api(name, json.dumps(body), "Android"))
r = api("chat", {"messages": [{"role": "user", "content": "hi"}], "settings": {}})
t("no key: need_key", r.get("ok") is False and r.get("need_key"), r)
r = api("providers", {"op": "list"}); t("list has NVIDIA first, 14 providers", r["providers"][0]["id"] == "nvidia" and len(r["providers"]) == 14 and r["ready"] == [], r)
r = api("providers", {"op": "set", "body": {"id": "nvidia", "key": "sk-wrong-0000000"}})
r = api("providers", {"op": "test", "body": {"id": "nvidia"}}); t("wrong key: friendly 401", r.get("ok") is False and "refused" in r["error"], r)
r = api("providers", {"op": "set", "body": {"id": "nvidia", "key": "sk-good-12345678"}})
r = api("providers", {"op": "test", "body": {"id": "nvidia"}}); t("test works", r.get("ok") and r["count"] == 2, r)
r = api("providers", {"op": "models", "body": {"id": "nvidia"}}); t("models: chat only, :free first", r.get("models") == ["zeta/chat:free", "meta/llama-3.3-70b-instruct"], r)
r = api("providers", {"op": "list"}); row = r["providers"][0]
t("list never returns the key", "sk-good" not in json.dumps(r) and row["key_end"] == "5678" and r["ready"] == ["nvidia"], r)
keyfile = os.path.join(WS, ".pycmd", "ai-keys.json"); t("key file is private", oct(os.stat(keyfile).st_mode & 0o777) == "0o600")
r = api("chat", {"messages": [{"role": "user", "content": "list my files"}], "settings": {"provider": "nvidia", "model": "meta/llama-3.3-70b-instruct"}})
t("native tool call", r.get("ok") and r.get("type") == "tool" and r["tool"] == "file_list" and r["tokens"] == 123 and r["provider"] == "nvidia", r)
t("tools sent natively", SEEN[-1]["body"].get("tools") and SEEN[-1]["body"]["model"] == "meta/llama-3.3-70b-instruct")
r = api("chat", {"messages": [{"role": "user", "content": "list my files"}, {"role": "tool", "name": "file_list", "args": {}, "content": "hello.txt\nnotes.md"}], "settings": {"provider": "nvidia"}})
t("final answer, <think> stripped", r.get("type") == "final" and r["text"] == "You have 2 files: hello.txt and notes.md.", r)
tm = [m for m in SEEN[-1]["body"]["messages"] if m["role"] == "tool"]
t("tool result sent with tool_call_id", tm and tm[0]["tool_call_id"].startswith("call_"))
# custom provider whose model cannot take tools
r = api("providers", {"op": "set", "body": {"id": "custom", "key": "sk-good-12345678", "base": FAKE + "/notools/v1"}})
r = api("chat", {"messages": [{"role": "user", "content": "list my files"}], "settings": {"provider": "custom", "model": "tiny"}})
t("no-tools model: falls back, reads text call", r.get("type") == "tool" and r["tool"] == "file_list", r)
r = api("chat", {"messages": [{"role": "user", "content": "list my files"}, {"role": "tool", "name": "file_list", "args": {}, "content": "hello.txt"}], "settings": {"provider": "custom", "model": "tiny"}})
last = SEEN[-1]["body"]["messages"]
t("fallback flattens tool turns", r.get("type") == "final" and not any(m["role"] == "tool" or m.get("tool_calls") for m in last), last)
r = api("compact", {"messages": [{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}], "provider": "nvidia", "model": "x"})
t("compact uses the provider", r.get("ok") and r.get("summary"), r)
r = api("usage", {}); t("no usage limits", r.get("unlimited"), r)
# a provider that refuses the tool history with a list-shaped error (Google Gemini): retried as text, works
P.set_key(WS, "custom", key="sk-good-12345678", base=FAKE + "/strict/v1")
r = api("chat", {"messages": [{"role": "user", "content": "list my files"}, {"role": "tool", "name": "file_list", "args": {}, "content": "hello.txt"}], "settings": {"provider": "custom", "model": "g"}})
t("Gemini-style refusal of the tool history: retried, final answer", r.get("ok") and r.get("type") == "final", r)
t("...the retry keeps tools on", bool(SEEN[-1]["body"].get("tools")) and not any(m["role"] == "tool" for m in SEEN[-1]["body"]["messages"]))
P.set_key(WS, "custom", key="sk-good-12345678", base=FAKE + "/alwaysbad/v1")
r = api("chat", {"messages": [{"role": "user", "content": "hi"}], "settings": {"provider": "custom", "model": "g"}})
t("a list-shaped error is read, not a crash", r.get("ok") is False and "API key not valid" in r.get("error", "") and "AttributeError" not in r.get("error", ""), r)
P.set_key(WS, "custom", key="", base="")

# ---------------------------------------------------------------- the page, in Chromium
ASSETS = os.path.join(ROOT, "app", "src", "main", "assets")
class Page(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ASSETS, **k)
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        out = pycmd_agent.api(body["name"], json.dumps(body["payload"]), "Android").encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(out))); self.end_headers(); self.wfile.write(out)
web = TS(("127.0.0.1", 0), Page); threading.Thread(target=web.serve_forever, daemon=True).start()
P.set_key(WS, "nvidia", key="")   # start with no key: the user adds it in the page
JS = r"""
const { chromium } = require('playwright');
(async () => {
  const out = { errors: [] }, URL = process.argv[2];
  const br = await chromium.launch(); const page = await br.newPage({ viewport: { width: 900, height: 800 } });
  await page.addInitScript(() => { window.PyTool = { agent: (name, payload) => fetch('/api', { method: 'POST', body: JSON.stringify({ name, payload }) }).then(r => r.json()) }; });
  page.on('pageerror', e => out.errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) out.errors.push(m.text()); });
  await page.goto(URL + '/web/tools/agent.html'); await page.waitForTimeout(800);
  out.provOptions = await page.$$eval('#prov option', o => o.map(x => x.textContent));
  out.meterNoKey = await page.textContent('#meter');
  // first run with no key: the setup opens by itself
  out.setupOpen = await page.isVisible('#onb.on');
  await page.screenshot({ path: process.argv[3].replace('.png', '-1-welcome.png') });
  await page.click('#obn'); await page.waitForTimeout(400);
  out.cards = await page.$$eval('#onb .pc', b => b.map(x => x.dataset.id));
  await page.screenshot({ path: process.argv[3].replace('.png', '-2-pick.png') });
  await page.click('#onb .pc[data-id=nvidia]'); await page.waitForTimeout(400);
  await page.evaluate(() => { window.__opened = []; PT.open = u => __opened.push(u); });
  await page.click('#obopen'); out.opened = await page.evaluate(() => __opened[0]);
  out.connectDisabled = await page.isDisabled('#obgo2');
  await page.fill('#obkey', 'nvapi-wrong-0000000000'); out.detect = await page.textContent('#obdet');
  await page.screenshot({ path: process.argv[3].replace('.png', '-3-key.png') });
  await page.click('#obgo2'); await page.waitForSelector('#onb .spin'); out.spinner = true;
  await page.waitForSelector('#obdet.bad', { timeout: 8000 }).catch(() => {}); out.badKeyMsg = await page.textContent('#obdet').catch(() => '');
  out.keptTyped = await page.inputValue('#obkey').catch(() => '');
  await page.fill('#obkey', 'gsk_but-this-is-groq-123456'); out.detectOther = await page.textContent('#obdet');
  await page.fill('#obkey', 'sk-good-12345678');
  await page.click('#obgo2');
  await page.waitForSelector('#onb .chk', { timeout: 8000 }).catch(() => {}); out.done = await page.isVisible('#onb .chk');
  await page.waitForTimeout(700); await page.screenshot({ path: process.argv[3].replace('.png', '-4-done.png') });
  out.doneText = await page.textContent('#obs');
  await page.click('#obstart'); await page.waitForTimeout(500); out.setupClosed = !(await page.isVisible('#onb.on'));
  out.panelHasKey = (await page.content()).includes('sk-good-12345678');
  await page.waitForTimeout(800);
  out.provSel = await page.inputValue('#prov');
  out.models = await page.$$eval('#mdl option', o => o.map(x => x.value));
  // the providers panel: guided setup button and "Get a key" opens the browser
  await page.click('#keys'); await page.waitForTimeout(400);
  out.guided = await page.isVisible('#obgo'); await page.click('.pv[data-id=gemini] .gk'); out.opened2 = await page.evaluate(() => __opened[1]);
  await page.evaluate(() => document.getElementById('side').classList.remove('on'));
  await page.selectOption('#mdl', 'meta/llama-3.3-70b-instruct');
  await page.fill('#q', 'list my files'); await page.click('#send');
  await page.waitForFunction(() => /2 files/.test(document.getElementById('log').innerText), null, { timeout: 15000 }).catch(() => {});
  out.log = await page.innerText('#log');
  out.meter = await page.textContent('#meter');
  out.saved = await page.evaluate(() => PT.get('agent.set', {}).models);
  await page.screenshot({ path: process.argv[3] });
  console.log(JSON.stringify(out)); await br.close();
})();
"""
shot = os.environ.get("SHOTS", tempfile.gettempdir()) + "/agent-providers.png"
js = os.path.join(tempfile.mkdtemp(), "t.js"); open(js, "w").write(JS)
env = dict(os.environ, NODE_PATH=subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip())
res = subprocess.run(["node", js, f"http://127.0.0.1:{web.server_address[1]}", shot], capture_output=True, text=True, env=env, timeout=120)
try:
    o = json.loads(res.stdout.strip().splitlines()[-1])
except Exception:
    print(res.stdout, res.stderr); o = {}
t("page: providers listed, NVIDIA first", (o.get("provOptions") or [""])[0] == "NVIDIA NIM" and len(o["provOptions"]) == 14, o.get("provOptions"))
t("page: meter asks for a key", "No AI provider" in (o.get("meterNoKey") or ""), o.get("meterNoKey"))
t("setup opens by itself when there is no key", o.get("setupOpen"))
t("setup offers NVIDIA, Gemini, Groq", o.get("cards") == ["nvidia", "gemini", "groq"], o.get("cards"))
t("'Open the key page' opens NVIDIA's key page", o.get("opened") == "https://build.nvidia.com/settings/api-keys", o.get("opened"))
t("Connect waits for a key", o.get("connectDisabled"))
t("the key is recognised as NVIDIA's", "NVIDIA NIM" in (o.get("detect") or ""), o.get("detect"))
t("a wrong key: back to the key step, a clear error, the typed key kept", "refused" in (o.get("badKeyMsg") or "") and o.get("keptTyped", "").startswith("nvapi-"), o.get("badKeyMsg"))
t("a key for another provider is recognised", "Groq" in (o.get("detectOther") or ""), o.get("detectOther"))
t("a good key: the done screen with the model count", o.get("done") and "2 models" in (o.get("doneText") or ""), o.get("doneText"))
t("Start chatting closes the setup", o.get("setupClosed"))
t("page: key not echoed into the page", o.get("panelHasKey") is False)
t("page: NVIDIA picked after the setup", o.get("provSel") == "nvidia", o.get("provSel"))
t("page: models loaded from the provider", (o.get("models") or [])[:2] == ["zeta/chat:free", "meta/llama-3.3-70b-instruct"] and "__refresh" in o["models"], o.get("models"))
t("providers panel: guided setup + Get a key opens the browser", o.get("guided") and o.get("opened2") == "https://aistudio.google.com/apikey", [o.get("guided"), o.get("opened2")])
t("page: tool step + final answer shown", "file_list" in (o.get("log") or "") and "2 files" in o["log"], o.get("log"))
t("page: meter shows provider and model", "NVIDIA NIM" in (o.get("meter") or "") and "llama-3.3-70b-instruct" in o["meter"], o.get("meter"))
t("page: model choice remembered", (o.get("saved") or {}).get("nvidia") == "meta/llama-3.3-70b-instruct", o.get("saved"))
t("page: no errors", not o.get("errors"), o.get("errors"))
print(f"{ok} passed, {bad} failed"); sys.exit(1 if bad else 0)
