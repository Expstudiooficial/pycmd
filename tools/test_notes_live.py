"""Notes + the AI, live: the real Notes page (board.html) open in Chromium, the real engine and the AI's
notes_* tools in one process (as in the apps). Checks that what the AI does shows up in the open page,
that the page tells the AI what is selected, that the AI can select cards in the page, and that the
page never overwrites the AI's changes with its older copy. Run: python3 tools/test_notes_live.py
"""
import json, os, sys, tempfile, threading, subprocess, http.server, socketserver
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))
import pycmd_mcp, pycmd_control, pycmd_board

WS = tempfile.mkdtemp(prefix="notes_")
reg = pycmd_mcp.Registry("t", "1")
pycmd_control.register(reg, lambda: WS)
lock = threading.Lock()
def tool(name, args):
    with lock:
        return json.loads(reg.call(name, args)["content"][0]["text"])

class TS(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
WEB = os.path.join(ROOT, "app", "src", "main", "assets", "web")
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=WEB, **k)
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if self.path == "/board":
            out = pycmd_board.api(body["name"], json.dumps(body["payload"]), WS)
        else:
            out = json.dumps(tool(body["name"], body["payload"]))
        b = out.encode(); self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
srv = TS(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}"

JS = r"""
const { chromium } = require('playwright');
const URL = process.argv[2], out = { errors: [] };
const T = (name, payload) => fetch(URL + '/tool', { method: 'POST', body: JSON.stringify({ name, payload }) }).then(r => r.json());
(async () => {
  const br = await chromium.launch(); const page = await br.newPage({ viewport: { width: 1200, height: 800 } });
  page.on('pageerror', e => out.errors.push(e.message));
  await page.addInitScript(() => { window.PyBoard = { call: (name, payload) => fetch('/board', { method: 'POST', body: JSON.stringify({ name, payload }) }).then(r => r.json()) }; });
  await page.goto(URL + '/board.html'); await page.waitForFunction(() => document.querySelectorAll('.card').length > 0);
  await page.waitForTimeout(1700);
  const texts = () => page.$$eval('.card', cs => cs.map(c => c.innerText.trim()));
  out.before = (await texts()).length;
  // 1. the AI adds a card while Notes is open
  const add = await T('notes_add', { text: 'Added by the AI', color: 'blue' });
  out.addOk = add.ok; const t0 = Date.now();
  await page.waitForFunction(() => [...document.querySelectorAll('.card')].some(c => c.innerText.includes('Added by the AI')), null, { timeout: 5000 }).catch(() => {});
  out.appearedMs = Date.now() - t0;
  out.appeared = (await texts()).some(t => t.includes('Added by the AI'));
  // 2. the user selects it; the AI reads the selection
  await page.click('.card[data-id="' + add.card + '"]', { position: { x: 10, y: 10 } }); await page.waitForTimeout(1800);
  const rd = await T('notes_read', {}); out.readSelected = rd.selected; out.addId = add.card; out.openInNotes = rd.open_in_notes;
  // 3. "make this green and move it" on the selection
  const up = await T('notes_update', { card: 'selected', color: 'green', x: 40, y: 40 }); out.updOk = up.ok;
  await page.waitForTimeout(2200);
  out.moved = await page.evaluate(id => { const e = document.querySelector('.card[data-id="' + id + '"]'); return e && e.style.transform + '|' + e.style.left + ',' + e.style.top + '|' + e.className; }, add.card);
  // 4. the AI selects cards in the page
  const all = (await T('notes_read', {})).cards; const two = all.slice(0, 2).map(c => c.id);
  await T('notes_select', { cards: two }); await page.waitForTimeout(2200);
  out.pageSel = await page.$$eval('.card.sel', cs => cs.map(c => c.dataset.id)); out.wanted = two;
  // 5. Undo takes the AI's last change back
  const n1 = (await texts()).length; await T('notes_add', { text: 'Undo me' }); await page.waitForTimeout(2200);
  const n2 = (await texts()).length; await page.keyboard.press('Escape'); await page.click('#bUndo'); await page.waitForTimeout(300);
  out.undo = [n1, n2, (await texts()).length];
  await page.waitForTimeout(1200);
  // 6. the user edits while the AI edits: neither is lost
  const ids0 = await page.$$eval('.card', cs => cs.map(c => c.dataset.id));
  await page.keyboard.press('Escape'); await page.mouse.click(600, 700); await page.keyboard.press('n');     // the user adds a card...
  const mine = (await page.$$eval('.card', cs => cs.map(c => c.dataset.id))).filter(i => ids0.indexOf(i) < 0);
  const ai = await T('notes_add', { text: 'AI at the same time' });                                         // ...the AI too, before the page saved
  await page.keyboard.press('Escape'); await page.waitForTimeout(3500);
  const final = (await T('notes_read', {})).cards.map(c => c.id);
  const onPage = await page.$$eval('.card', cs => cs.map(c => c.dataset.id));
  out.both = [mine.length === 1 && final.includes(mine[0]), final.includes(ai.card)];
  out.pageBoth = [onPage.includes(mine[0]), onPage.includes(ai.card)];
  // 7. the AI makes a whole new board: the open page switches to it
  const nb = await T('notes_board', { action: 'new', name: 'Made by the AI', template: 'kanban' }); await page.waitForTimeout(2500);
  out.newBoard = [nb.ok, await page.inputValue('#boardName'), (await texts()).length];
  await page.screenshot({ path: process.argv[3] });
  console.log(JSON.stringify(out)); await br.close();
})();
"""
ok = bad = 0
def t(name, cond, extra=None):
    global ok, bad
    if cond: ok += 1; print("PASS", name)
    else: bad += 1; print("FAIL", name, json.dumps(extra)[:600] if extra is not None else "")
js = os.path.join(tempfile.mkdtemp(), "t.js"); open(js, "w").write(JS)
shot = os.environ.get("SHOTS", tempfile.gettempdir()) + "/notes-live.png"
env = dict(os.environ, NODE_PATH=subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip())
res = subprocess.run(["node", js, URL, shot], capture_output=True, text=True, env=env, timeout=180)
try:
    o = json.loads(res.stdout.strip().splitlines()[-1])
except Exception:
    print(res.stdout[-2000:], res.stderr[-2000:]); sys.exit(1)
t("AI card shows up in the open page", o["addOk"] and o["appeared"] and o["appearedMs"] < 4000, o.get("appearedMs"))
t("notes_read sees the user's selection", o["readSelected"] == [o["addId"]] and o["openInNotes"], o.get("readSelected"))
t("update 'selected' reaches the page (moved + recoloured)", o["updOk"] and "green" in o["moved"] and "40" in o["moved"], o.get("moved"))
t("notes_select selects in the page", sorted(o["pageSel"]) == sorted(o["wanted"]), [o.get("pageSel"), o.get("wanted")])
t("Undo takes the AI change back", o["undo"][1] == o["undo"][0] + 1 and o["undo"][2] == o["undo"][0], o.get("undo"))
t("user + AI at the same time: both kept (saved)", all(o["both"]), o.get("both"))
t("...and both on screen", all(o["pageBoth"]), o.get("pageBoth"))
t("a new board from the AI opens in the page", o["newBoard"][0] and o["newBoard"][1] == "Made by the AI" and o["newBoard"][2] >= 3, o.get("newBoard"))
t("no page errors", not o["errors"], o.get("errors"))
print(f"{ok} passed, {bad} failed"); sys.exit(1 if bad else 0)
