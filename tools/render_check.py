"""Render each Hoop Universe page in headless Chrome at 1280 and 390 px (local only).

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
PAGES = {  # url path under /hoopuniverse/ -> (shot name, marker that must be in the rendered DOM)
    "": ("home", 'class="card"'),
    "predictions/": ("predictions", 'class="game'),
    "about/": ("about", "Not affiliated"),
    "nope/": ("404", "Air ball."),
}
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

    def translate_path(self, path):
        path = path.split("?", 1)[0]
        if path.startswith("/hoopuniverse/"):
            path = path[len("/hoopuniverse"):]
        return str(ROOT / "site") + path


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
        for path, (name, marker) in PAGES.items():
            url = f"http://127.0.0.1:{port}/hoopuniverse/{path}"
            for width in WIDTHS:
                profile = Path(tempfile.mkdtemp(prefix="hu_chrome_", dir=ROOT / "tmp"))
                base = [CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                        f"--user-data-dir={profile}", "--disable-extensions", "--disable-sync",
                        "--enable-logging=stderr", "--v=0", "--virtual-time-budget=10000", f"--window-size={width},2200"]
                code1, dom = run_chrome(base + ["--dump-dom", url])
                code2, log2 = run_chrome(base + [f"--screenshot={shots / f'{name}_{width}.png'}", url])
                shutil.rmtree(profile, ignore_errors=True)
                errors = [ln for ln in (dom + log2).splitlines() if CONSOLE_ERR.search(ln) and "favicon" not in ln]
                if name == "404":  # the 404 status itself is expected on that page
                    errors = [ln for ln in errors if "404" not in ln]
                ok = code1 == 0 and code2 == 0 and marker in dom and not errors
                failures += not ok
                print(f"{'PASS' if ok else 'FAIL'} {name} {width}px marker={'yes' if marker in dom else 'NO'} console_errors={len(errors)}")
                for ln in errors[:3]:
                    print("   ", ln[:200])
    finally:
        server.shutdown()
    print("render_check:", "ok" if not failures else f"{failures} failures", f"(screenshots in {shots})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
