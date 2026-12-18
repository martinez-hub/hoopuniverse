"""Render each Hoop Universe page in headless Chrome at 1280 and 390 px (local only).

Page list: projects.json plus the four fixed pages. 1280 px: marker per page (Elo: render status and spot rows;
shots: hexes drawn and "Data through"; others: their h1 text). 390 px: a 390-wide same-origin iframe in a wrapper
page; PASS only if the framed page's scrollWidth <= clientWidth.
Serves site/ under /hoopuniverse/ on 127.0.0.1, so absolute 404 paths resolve. For every page and width:
  - takes a screenshot to tmp/shots/<page>_<width>.png;
  - dumps the DOM and checks the page's marker text is present;
  - scans Chrome's stderr log for console errors and failed loads.
Pages fetch live picks from martinez-hub.github.io, so a network connection is needed.
One Chrome at a time; each run is killed with its process group after 60 s.
Exit 0 only if every page passes. Usage: python tools/render_check.py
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
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
CONSOLE_ERR = re.compile(r":CONSOLE|Uncaught|Failed to load resource|ERR_FILE_NOT_FOUND|net::ERR_")
FIXED = {  # url path under /hoopuniverse/ -> shot name
    "": "home",
    "predictions/": "predictions",
    "about/": "about",
    "nope/": "404",
}
FIXED_MARKERS = {"home": 'class="card"', "predictions": 'class="game', "about": "Not affiliated", "404": "Air ball."}
# Elo spot rows (data-check key -> cells that must each appear whole in the row), from the page's own check script.
ELO_ROWS = {
    "champ-1946-47": ["1946-47", "PHW", "Warriors", "CHS", "1947-04-22", "1446.2", "derived"],
    "champ-1980-81": ["1980-81", "BOS", "Celtics", "HOU", "1981-05-14", "1692.0", "Wikidata"],
    "champ-2025-26": ["2025-26", "NYK", "Knicks", "SAS", "2026-06-13", "1811.7", "derived"],
    "peak-2016-17-GSW": ["1", "2016-17", "GSW", "1865.5", "2017-06-07", "67-15", "champion"],
    "peak-1995-96-CHI": ["2", "1995-96", "CHI", "1853.1", "1996-06-09", "72-10", "champion"],
    "peak-1985-86-BOS": ["5", "1985-86", "BOS", "1815.7", "1986-05-29", "67-15", "champion"],
}
FRAME_PREFIX = "/__frame__/"
FRAME_HTML = (
    '<!doctype html><body style="margin:0;background:#888"><iframe id=f src="/hoopuniverse/%s" '
    'style="width:390px;height:2200px;border:0;background:#fff"></iframe><pre id=o style="margin:0;background:#fff"></pre>'
    '<script>setTimeout(function(){var d=document.getElementById("f").contentDocument.documentElement;'
    'document.getElementById("o").textContent="SW="+d.scrollWidth+" CW="+d.clientWidth;},6000)</script>'
)
WIDTHS = (1280, 390)
TIMEOUT_S = 60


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
        if self.path.startswith(FRAME_PREFIX):  # same-origin 390 px wrapper, built in memory (never written to site/)
            body = (FRAME_HTML % self.path[len(FRAME_PREFIX):]).encode()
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


def marker_check(name: str, path: str, dom: str) -> tuple[bool, str]:
    """Is this page's own marker in the rendered DOM? Returns (ok, short note)."""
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


def run_chrome(args: list[str]) -> tuple[int, str]:
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
    try:
        out, err = proc.communicate(timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        out, err = proc.communicate()
        return 124, out + err
    return proc.returncode, out + "\n" + err


def main() -> int:
    shots = ROOT / "tmp/shots"
    shots.mkdir(parents=True, exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler))
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    failures = 0
    try:
        for path, name in page_list().items():
            for width in WIDTHS:
                if width >= 1000:
                    url = f"http://127.0.0.1:{port}/hoopuniverse/{path}"
                    win = f"--window-size={width},2200"
                else:  # real 390 px: a 390-wide same-origin iframe inside a wrapper page
                    url = f"http://127.0.0.1:{port}{FRAME_PREFIX}{path}"
                    win = "--window-size=420,2300"
                profile = Path(tempfile.mkdtemp(prefix="hu_chrome_", dir=ROOT / "tmp"))
                base = [CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                        f"--user-data-dir={profile}", "--disable-extensions", "--disable-sync",
                        "--enable-logging=stderr", "--v=0", "--virtual-time-budget=10000", win]
                code1, dom = run_chrome(base + ["--dump-dom", url])
                code2, log2 = run_chrome(base + [f"--screenshot={shots / f'{name}_{width}.png'}", url])
                shutil.rmtree(profile, ignore_errors=True)
                errors = [ln for ln in (dom + log2).splitlines() if CONSOLE_ERR.search(ln) and "favicon" not in ln]
                if name == "404":  # the 404 status itself is expected on that page
                    errors = [ln for ln in errors if "404" not in ln]
                if width >= 1000:
                    marker_ok, note = marker_check(name, path, dom)
                else:  # marker is checked at 1280; at 390 the pass condition is no horizontal overflow
                    m = re.search(r"SW=(\d+) CW=(\d+)", dom)
                    marker_ok = bool(m) and int(m.group(1)) <= int(m.group(2))
                    note = f"scrollWidth={m.group(1)} clientWidth={m.group(2)}" if m else "scrollWidth=NONE"
                ok = code1 == 0 and code2 == 0 and marker_ok and not errors
                failures += not ok
                print(f"{'PASS' if ok else 'FAIL'} {name} {width}px {note} console_errors={len(errors)}")
                for ln in errors[:3]:
                    print("   ", ln[:200])
    finally:
        server.shutdown()
    print("render_check:", "ok" if not failures else f"{failures} failures", f"(screenshots in {shots})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
