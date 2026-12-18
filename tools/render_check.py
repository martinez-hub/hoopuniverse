"""Render each Hoop Universe page in headless Chrome at 1280 and 390 px (local only).

Page list: projects.json plus the fixed pages, including three extra views of the home arena (?list=1, ?spot=floor,
?tour=1). 1280 px: marker per page (home: body data-arena and the project cards, plus the open card for ?spot= and
?tour=; Elo: render status and spot rows; shots: hexes drawn and "Data through"; others: their h1 text). 390 px: a
390-wide same-origin iframe in a wrapper page; PASS only if the framed page's scrollWidth <= clientWidth (and, for
the arena views, its data-arena is as expected). Arena views use viewport-sized windows (1280 x 800; a 390 x 844
frame) and 20 s of virtual time; Chrome gets WebGL from SwiftShader (on the CPU).
Serves site/ under /hoopuniverse/ on 127.0.0.1, so absolute 404 paths resolve. For every page and width:
  - takes a screenshot to tmp/shots/<page>_<width>.png;
  - dumps the DOM and checks the page's marker text is present;
  - scans Chrome's stderr log for console errors and failed loads (IGNORED lists the only lines let through).
Pages fetch live picks from martinez-hub.github.io, so a network connection is needed.
One Chrome at a time; each run is killed with its process group after TIMEOUT_S.
Exit 0 only if every page passes. Usage: python tools/render_check.py [shot name ...]   (default: every page)
"""
from __future__ import annotations

import functools
import http.server
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
GL_FLAGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]   # WebGL in headless Chrome, rendered on the CPU
CONSOLE_ERR = re.compile(r":CONSOLE|Uncaught|Failed to load resource|ERR_FILE_NOT_FOUND|net::ERR_")
IGNORED: list[tuple[re.Pattern, str]] = [   # (pattern, why) for console lines that are not page errors
    (re.compile(r"GL Driver Message \(OpenGL, Performance, GL_CLOSE_PATH_NV, High\): GPU stall due to ReadPixels"),
     "Chrome's GPU-driver performance notice under SwiftShader when the WebGL canvas is read back for the screenshot or "
     "the software compositor; it comes from the browser, not from page code, and is not an error"),
]
FIXED = {  # url path under /hoopuniverse/ -> shot name
    "": "home",
    "?list=1": "home_list",
    "?spot=floor": "home_spot",
    "?tour=1": "home_tour",
    "predictions/": "predictions",
    "about/": "about",
    "nope/": "404",
}
FIXED_MARKERS = {"predictions": 'class="game', "about": "Not affiliated", "404": "Air ball."}
ARENA_EXPECT = {"home": "ready", "home_list": "list", "home_spot": "ready", "home_tour": "ready"}   # body data-arena
ARENA_VIEWS = {"home", "home_spot", "home_tour"}   # viewport-sized windows and a phone-sized 390 frame
ONLY_1280 = {"home_tour"}
# Elo spot rows (data-check key -> cells that must each appear whole in the row), from the page's own check script.
ELO_ROWS = {
    "champ-1946-47": ["1946-47", "PHW", "Warriors", "CHS", "1947-04-22", "1446.2", "derived"],
    "champ-1980-81": ["1980-81", "BOS", "Celtics", "HOU", "1981-05-14", "1692.0", "Wikidata"],
    "champ-2025-26": ["2025-26", "NYK", "Knicks", "SAS", "2026-06-13", "1811.7", "derived"],
    "peak-2016-17-GSW": ["1", "2016-17", "GSW", "1865.5", "2017-06-07", "67-15", "champion"],
    "peak-1995-96-CHI": ["2", "1995-96", "CHI", "1853.1", "1996-06-09", "72-10", "champion"],
    "peak-1985-86-BOS": ["5", "1985-86", "BOS", "1815.7", "1986-05-29", "67-15", "champion"],
}
FRAMES = {"/__frame__/": (2200, 6000), "/__phone__/": (844, 15000)}   # url prefix -> (iframe height, read delay ms)
FRAME_HTML = (
    '<!doctype html><body style="margin:0;background:#888"><iframe id=f src="/hoopuniverse/%(src)s" '
    'style="width:390px;height:%(h)dpx;border:0;background:#fff"></iframe><pre id=o style="margin:0;background:#fff"></pre>'
    '<script>setTimeout(function(){var w=document.getElementById("f").contentDocument,d=w.documentElement;'
    'document.getElementById("o").textContent="SW="+d.scrollWidth+" CW="+d.clientWidth+" ARENA="+(w.body.getAttribute("data-arena")||"none");'
    '},%(delay)d)</script>'
)
WIDTHS = (1280, 390)
TIMEOUT_S = 60
ARENA_TIMEOUT_S = 240


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # keep output small
        pass

    def send_error(self, code, message=None, explain=None):
        if code == 404:  # serve the site's 404 page, as GitHub Pages does
            body = (ROOT / "site/404.html").read_bytes()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().send_error(code, message, explain)

    def do_GET(self):
        for prefix, (height, delay) in FRAMES.items():
            if self.path.startswith(prefix):  # same-origin 390 px wrapper, built in memory (never written to site/)
                body = (FRAME_HTML % {"src": self.path[len(prefix):], "h": height, "delay": delay}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
        super().do_GET()

    def translate_path(self, path):
        path = path.split("?", 1)[0]
        if path.startswith("/hoopuniverse/"):
            path = path[len("/hoopuniverse"):]
        return str(ROOT / "site") + path


def page_list() -> dict[str, str]:
    """url path -> shot name: the fixed pages plus every project in projects.json."""
    pages = dict(FIXED)
    for p in json.loads((ROOT / "site/projects.json").read_text(encoding="utf-8")):
        pages.setdefault(str(p["href"]), str(p["slug"]))
    return pages


def h1_text(path: str) -> str:
    html = (ROOT / "site" / path / "index.html").read_text(encoding="utf-8")
    m = re.search(r"<h1[^>]*>(.*?)</h1>", html, re.S)
    return re.sub(r"<[^>]+>", "", m.group(1)).strip() if m else ""


def text_of(html: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html)).strip()


def spot_title(spot: str) -> str:
    for p in json.loads((ROOT / "site/projects.json").read_text(encoding="utf-8")):
        if (p.get("arena") or {}).get("spot") == spot:
            return str(p["title"])
    return ""


def arena_check(name: str, dom: str) -> tuple[bool, str]:
    """Home views: body data-arena as expected, the plain list's cards present, and the open card where asked."""
    m = re.search(r'<body[^>]*\sdata-arena="([a-z]+)"', dom)
    state = m.group(1) if m else "none"
    cards = dom.count('class="card"')
    ok = state == ARENA_EXPECT[name] and cards > 0
    note = f"data-arena={state} cards={cards}"
    if name in ("home_spot", "home_tour"):
        tag = re.search(r'<div class="arena-card" id="arena-card"[^>]*>', dom)
        is_open = bool(tag) and "hidden" not in tag.group(0)
        title = re.search(r'id="arena-card-title">(.*?)</h2>', dom, re.S)
        kicker = re.search(r'id="arena-card-kicker">(.*?)</p>', dom, re.S)
        title, kicker = text_of(title.group(1)) if title else "", text_of(kicker.group(1)) if kicker else ""
        want = title == spot_title("floor") if name == "home_spot" else kicker.startswith("Tour · 1 of")
        ok = ok and is_open and want
        note += f" card={'open' if is_open else 'closed'} [{kicker}: {title}]"
    return ok, note


def marker_check(name: str, path: str, dom: str) -> tuple[bool, str]:
    """Is this page's own marker in the rendered DOM? Returns (ok, short note)."""
    if name in ARENA_EXPECT:
        return arena_check(name, dom)
    if name in FIXED_MARKERS:
        m = FIXED_MARKERS[name]
        return m in dom, f"marker={'yes' if m in dom else 'NO'}"
    if name == "elo":
        tag = re.search(r'<p[^>]*id="render-status"[^>]*>', dom)
        ok_flag = bool(tag and 'data-ok="1"' in tag.group(0))
        bad = []
        for key, want in ELO_ROWS.items():
            m = re.search(r'<tr[^>]*data-check="' + re.escape(key) + r'"[^>]*>(.*?)</tr>', dom, re.S)
            cells = [text_of(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", m.group(1), re.S)] if m else []
            if not (m and all(any(c == w or c.startswith(w + " (") for c in cells) for w in want)):
                bad.append(key)
        return ok_flag and not bad, f"data-ok={'1' if ok_flag else '0'} spot_rows={len(ELO_ROWS) - len(bad)}/{len(ELO_ROWS)}"
    if name == "shots":
        hx = len(re.findall(r'class="hx"', dom))
        thru = re.search(r"Data through (\d{4}-\d{2}-\d{2})", dom)
        return hx > 0 and bool(thru), f"hexes={hx} data_through={thru.group(1) if thru else 'NO'}"
    h1 = h1_text(path)
    return bool(h1) and h1 in dom, f"h1={'yes' if h1 and h1 in dom else 'NO'}"


def run_chrome(args: list[str], timeout: int) -> tuple[int, str]:
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except OSError:   # some sandboxes refuse a group kill: kill the browser process itself
            proc.kill()
        try:
            out, err = proc.communicate(timeout=30)
        except subprocess.TimeoutExpired:
            out, err = "", ""
        return 124, out + err
    return proc.returncode, out + "\n" + err


def console_errors(name: str, text: str) -> list[str]:
    errors = [ln for ln in text.splitlines() if CONSOLE_ERR.search(ln) and "favicon" not in ln]
    if name == "404":  # the 404 status itself is expected on that page
        errors = [ln for ln in errors if "404" not in ln]
    return [ln for ln in errors if not any(rx.search(ln) for rx, _ in IGNORED)]


def main(argv: list[str]) -> int:
    only = set(argv[1:])   # shot names, or name@width for one width
    wanted = lambda name, width: not only or name in only or f"{name}@{width}" in only
    shots = ROOT / "tmp/shots"
    shots.mkdir(parents=True, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler))
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    failures = 0
    try:
        for path, name in page_list().items():
            arena, home = name in ARENA_VIEWS, name in ARENA_EXPECT
            for width in ((1280,) if name in ONLY_1280 else WIDTHS):
                if not wanted(name, width):
                    continue
                t0 = time.monotonic()
                if width >= 1000:
                    url = f"http://127.0.0.1:{port}/hoopuniverse/{path}"
                    win = f"--window-size={width},{800 if arena else 2200}"
                else:  # real 390 px: a 390-wide same-origin iframe inside a wrapper page (phone-height for the arena)
                    url = f"http://127.0.0.1:{port}{'/__phone__/' if arena else '/__frame__/'}{path}"
                    win = f"--window-size=420,{900 if arena else 2300}"
                profile = Path(tempfile.mkdtemp(prefix="hu_chrome_", dir=ROOT / "tmp"))
                base = [CHROME, "--headless=new", *GL_FLAGS, "--no-first-run", "--no-default-browser-check",
                        f"--user-data-dir={profile}", "--disable-extensions", "--disable-sync",
                        "--enable-logging=stderr", "--v=0", f"--virtual-time-budget={20000 if home else 10000}", win]
                limit = ARENA_TIMEOUT_S if home else TIMEOUT_S
                code1, dom = run_chrome(base + ["--dump-dom", url], limit)
                code2, log2 = run_chrome(base + [f"--screenshot={shots / f'{name}_{width}.png'}", url], limit)
                shutil.rmtree(profile, ignore_errors=True)
                errors = console_errors(name, dom + log2)
                if width >= 1000:
                    marker_ok, note = marker_check(name, path, dom)
                else:  # marker is checked at 1280; at 390 the pass condition is no horizontal overflow
                    m = re.search(r"SW=(\d+) CW=(\d+) ARENA=(\w+)", dom)
                    marker_ok = bool(m) and int(m.group(1)) <= int(m.group(2))
                    if m and home:
                        marker_ok = marker_ok and m.group(3) == ARENA_EXPECT[name]
                    note = f"scrollWidth={m.group(1)} clientWidth={m.group(2)}" + (f" data-arena={m.group(3)}" if home else "") if m else "scrollWidth=NONE"
                ok = code1 == 0 and code2 == 0 and marker_ok and not errors
                failures += not ok
                print(f"{'PASS' if ok else 'FAIL'} {name} {width}px {note} console_errors={len(errors)}"
                      + ("" if code1 == code2 == 0 else f" exit={code1},{code2}") + f" ({time.monotonic() - t0:.0f} s)")
                for ln in errors[:3]:
                    print("   ", ln[:200])
    finally:
        server.shutdown()
    print("render_check:", "ok" if not failures else f"{failures} failures", f"(screenshots in {shots})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
