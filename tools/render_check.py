"""Render each Hoop Universe page in headless Chrome at 1280 and 390 px (local only).

Page list: projects.json plus the fixed pages, including four extra views of the home arena (?list=1, ?spot=floor,
?spot=jerseys, ?tour=1). 1280 px: marker per page (home: body data-arena and the project cards, plus the open card for
?spot= and ?tour=; Elo: render status and spot rows; shots: hexes drawn and "Data through"; Kobe: the script finished
and the closing line is there; others: their h1 text). 390 px: a
390-wide same-origin iframe in a wrapper page; PASS only if the framed page's scrollWidth <= clientWidth (and, for
the arena views, its data-arena is as expected). Arena views use viewport-sized windows (1280 x 800; a 390 x 844
frame) and 20 s of virtual time; Chrome gets WebGL from SwiftShader (on the CPU).
Serves site/ under check_site.PAGES_BASE (/hoopuniverse/) on 127.0.0.1, so absolute 404 paths resolve. For every
page and width:
  - takes a screenshot to tmp/shots/<page>_<width>.png;
  - dumps the DOM and checks the page's marker text is present;
  - scans Chrome's stderr log for console errors and failed loads (IGNORED lists the only lines let through).
Pages fetch live picks from martinez-hub.github.io, so a network connection is needed.
One Chrome at a time; each run is killed with its process group after TIMEOUT_S.
Game Previews: /previews/ is served with no manifest (the "unavailable" state, whatever is on disk), and with
--previews STAGE (the Mac publisher's stage folder: manifest.json plus <date>/<id>/) two more checks run on a second
local server that overlays one staged game: previews_fixture (the index with a one-game fixture manifest; 1280 and
390) and preview_page (the staged page, ?style=3d, through a same-origin probe frame at 1280 and 390: 0 console
errors, both banners, the site bar and the image credits in the DOM, the setup lines in a closed <details>, the 3D
frame's top above the fold (900 px tall at 1280, 844 at 390), tracks movement loaded, no horizontal overflow,
and no request outside the local server; the frame's resource list and the server's request log are printed; the
1280 screenshot is 1400 px tall, so it shows the frame's bottom strip and the stage caption). Nothing is written
to site/. Without --previews those two are reported as SKIP.
Exit 0 only if every page passes. An unknown option, an option without its value, a name that is not a shot, or a
named shot that would not be checked (preview_page without --previews, home_tour@390) is a FAIL before anything
runs. Usage:
  python tools/render_check.py [--previews STAGE [--preview-game DATE/ID]] [--shots DIR] [shot name[@1280|@390] ...]
"""
from __future__ import annotations

import functools
import html as htmllib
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

import check_site
import fetch_previews

ROOT = Path(__file__).resolve().parent.parent
BASE = check_site.PAGES_BASE   # the URL path the local server serves site/ under, as GitHub Pages does
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
GL_FLAGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]   # WebGL in headless Chrome, rendered on the CPU
CONSOLE_ERR = re.compile(r":CONSOLE|Uncaught|Failed to load resource|ERR_FILE_NOT_FOUND|net::ERR_")
IGNORED: list[tuple[re.Pattern, str]] = [   # (pattern, why) for console lines that are not page errors
    (re.compile(r"GL Driver Message \(OpenGL, Performance, GL_CLOSE_PATH_NV, High\): GPU stall due to ReadPixels"),
     "Chrome's GPU-driver performance notice under SwiftShader when the WebGL canvas is read back for the screenshot or "
     "the software compositor; it comes from the browser, not from page code, and is not an error"),
]
FIXED = {  # url path under BASE -> shot name
    "": "home",
    "?list=1": "home_list",
    "?spot=floor": "home_spot",
    "?spot=jerseys": "home_jerseys",
    "?tour=1": "home_tour",
    "predictions/": "predictions",
    "about/": "about",
    "nope/": "404",
}
FIXED_MARKERS = {"about": "Not affiliated", "404": "Air ball."}


def read_unavailable(js: Path) -> str:
    """The text the Game Previews index shows with no manifest: previews.js's exported UNAVAILABLE string."""
    m = re.search(r"""export const UNAVAILABLE = (['"])(.+?)\1;""", js.read_text(encoding="utf-8"))
    if not m:
        raise ValueError(f"{js}: no `export const UNAVAILABLE = '...';` line")
    return m.group(2)


PREVIEWS_UNAVAILABLE = read_unavailable(ROOT / "site/assets/previews.js")
PREVIEW_SHOTS = ("previews_fixture", "preview_page")   # these two run only with --previews
OPTIONS = ("--previews", "--preview-game", "--shots")   # each takes a value
ARENA_EXPECT = {"home": "ready", "home_list": "list", "home_spot": "ready", "home_jerseys": "ready", "home_tour": "ready"}   # body data-arena
ARENA_VIEWS = {"home", "home_spot", "home_jerseys", "home_tour"}   # viewport-sized windows and a phone-sized 390 frame
SPOT_VIEWS = {"home_spot": "floor", "home_jerseys": "jerseys"}   # ?spot= views: the card that must be open
KOBE_CLOSING = "Kobe Bryant, 1978–2020."   # the tribute's fixed closing line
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
    '<!doctype html><body style="margin:0;background:#888"><iframe id=f src="' + BASE + '%(src)s" '
    'style="width:390px;height:%(h)dpx;border:0;background:#fff"></iframe><pre id=o style="margin:0;background:#fff"></pre>'
    '<script>setTimeout(function(){var w=document.getElementById("f").contentDocument,d=w.documentElement;'
    'document.getElementById("o").textContent="SW="+d.scrollWidth+" CW="+d.clientWidth+" ARENA="+(w.body.getAttribute("data-arena")||"none");'
    '},%(delay)d)</script>'
)
# Same-origin probe for a page that is checked from inside: /__probe__/<w>/<h>/<delay ms>/<path> frames it at w x h
# and, after the delay, prints PROBE=<json> of what is in its DOM and every resource it loaded.
PROBE_HTML = (
    '<!doctype html><body style="margin:0;background:#888"><iframe id=f src="' + BASE + '%(src)s" '
    'style="width:%(w)dpx;height:%(h)dpx;border:0;background:#fff"></iframe><pre id=o style="margin:0;background:#fff;white-space:pre-wrap"></pre>'
    '<script>setTimeout(function(){var o={};try{var f=document.getElementById("f"),w=f.contentWindow,d=f.contentDocument,'
    'q=function(s){var e=d.querySelector(s);return e?e.textContent.replace(/\\s+/g," ").trim():null;};'
    'o.sw=d.documentElement.scrollWidth;o.cw=d.documentElement.clientWidth;o.title=d.title;o.h1=q("h1");'
    'o.stagecap=q(".stagecap");o.banner=q("#banner");o.bar=q("#hu-sitebar");'
    'var a=d.querySelector("#hu-sitebar a");o.barHref=a?a.getAttribute("href"):null;'
    'o.tracks=Object.keys(w.M2TRACKS||{});var m=d.getElementById("motion3d");o.motion=m?m.value:null;'
    'o.res=w.performance.getEntriesByType("resource").map(function(e){return e.name;});'
    'o.credits=Array.prototype.map.call(d.querySelectorAll("#credits li"),function(l){return l.textContent;});'
    'var s=d.getElementById("hu-setup");o.setup=s?(s.open?"open":"closed"):null;'
    'var c=d.getElementById("court");o.courtTop=c?Math.round(c.getBoundingClientRect().top):null;'
    '}catch(e){o.error=String(e);}document.getElementById("o").textContent="PROBE="+JSON.stringify(o);},%(delay)d)</script>'
)
WIDTHS = (1280, 390)
TIMEOUT_S = 60
ARENA_TIMEOUT_S = 240


class Handler(http.server.SimpleHTTPRequestHandler):
    overlay: dict | None = None   # Game Previews fixture: {"manifest": bytes, "game": "<date>/<id>", "dir": Path}
    seen: list[str] = []          # request paths, for the preview page's network list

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
        type(self).seen.append(self.path)
        if self.path.startswith("/__probe__/"):   # /__probe__/<w>/<h>/<delay>/<path>
            w, h, delay, src = self.path[len("/__probe__/"):].split("/", 3)
            return self.send_bytes((PROBE_HTML % {"src": src, "w": int(w), "h": int(h), "delay": int(delay)}).encode(), "text/html; charset=utf-8")
        if self.overlay and self.path.split("?", 1)[0] == f"{BASE}previews/manifest.json":
            return self.send_bytes(self.overlay["manifest"], "application/json")
        for prefix, (height, delay) in FRAMES.items():
            if self.path.startswith(prefix):  # same-origin 390 px wrapper, built in memory (never written to site/)
                body = FRAME_HTML % {"src": self.path[len(prefix):], "h": height, "delay": delay}
                return self.send_bytes(body.encode(), "text/html; charset=utf-8")
        super().do_GET()

    def send_bytes(self, body: bytes, ctype: str):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def translate_path(self, path):
        path = path.split("?", 1)[0]
        if path.startswith(BASE):
            path = path[len(BASE) - 1:]
        if path.startswith("/previews/") and path not in ("/previews/", "/previews/index.html"):
            # fetched previews are never read from site/: only the fixture overlay serves them (else 404)
            rest = path[len("/previews/"):]
            game = self.overlay["game"] + "/" if self.overlay else None
            if game and rest.startswith(game) and re.fullmatch(r"(?:[A-Za-z0-9][A-Za-z0-9._-]*)?", rest[len(game):]):
                return str(self.overlay["dir"] / (rest[len(game):] or ""))
            return str(ROOT / "tmp" / "__no_such_file__")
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
    if name in SPOT_VIEWS or name == "home_tour":
        tag = re.search(r'<div class="arena-card" id="arena-card"[^>]*>', dom)
        is_open = bool(tag) and "hidden" not in tag.group(0)
        title = re.search(r'id="arena-card-title">(.*?)</h2>', dom, re.S)
        kicker = re.search(r'id="arena-card-kicker">(.*?)</p>', dom, re.S)
        title, kicker = text_of(title.group(1)) if title else "", text_of(kicker.group(1)) if kicker else ""
        want = title == spot_title(SPOT_VIEWS[name]) if name in SPOT_VIEWS else kicker.startswith("Tour · 1 of")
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
    if name == "predictions":   # the slate box holds game cards, or its empty state on a day with no games
        m = re.search(r'<div[^>]*\sid="slate"[^>]*>(.*?)</section>', dom, re.S)
        slate = m.group(1) if m else ""
        cards, empty = 'class="game' in slate, 'class="nba-empty"' in slate
        return cards or empty, f"slate={'games' if cards else 'empty state' if empty else 'NO'}"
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
    if name == "previews":   # no manifest is served: the page must say so
        h1 = h1_text(path)
        ok = h1 == "Game Previews" and h1 in dom and PREVIEWS_UNAVAILABLE in dom
        return ok, f"h1={'yes' if h1 in dom else 'NO'} unavailable={'yes' if PREVIEWS_UNAVAILABLE in dom else 'NO'}"
    if name == "kobe":   # the tribute: its script finished (main data-ready="1") and the fixed closing line is there
        ready = bool(re.search(r'<main id="kobe"[^>]*data-ready="1"', dom))
        closing = KOBE_CLOSING in dom
        return ready and closing, f"data-ready={'1' if ready else '0'} closing={'yes' if closing else 'NO'}"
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
    # Chrome asks for /favicon.ico on pages without an icon link (the frame wrappers); other icon errors count.
    errors = [ln for ln in text.splitlines() if CONSOLE_ERR.search(ln) and "/favicon.ico" not in ln]
    if name == "404":  # the 404 status itself is expected on that page
        errors = [ln for ln in errors if "404" not in ln]
    return [ln for ln in errors if not any(rx.search(ln) for rx, _ in IGNORED)]


def chrome_base(width_flag: str, budget_ms: int) -> tuple[list[str], Path]:
    profile = Path(tempfile.mkdtemp(prefix="hu_chrome_", dir=ROOT / "tmp"))
    return [CHROME, "--headless=new", *GL_FLAGS, "--no-first-run", "--no-default-browser-check",
            f"--user-data-dir={profile}", "--disable-extensions", "--disable-sync",
            "--enable-logging=stderr", "--v=0", f"--virtual-time-budget={budget_ms}", width_flag], profile


def fixture_overlay(stage: Path, game: str | None) -> dict:
    """One staged game and a fixture manifest listing only it (display keys only, as fetch_previews.py writes it)."""
    man = json.loads((stage / "manifest.json").read_text(encoding="utf-8"))
    for g in man.get("games") or []:
        key = f"{g.get('date')}/{g.get('id')}" if isinstance(g, dict) else ""
        if fetch_previews.entry_problem(g) is None and (game in (None, key)) and (stage / key / "index.html").is_file():
            fixture = {"schema": 1, "generated": man.get("generated", ""), "games": [{k: g[k] for k in fetch_previews.OUT_KEYS}]}
            return {"manifest": json.dumps(fixture).encode(), "game": key, "dir": stage / key}
    raise ValueError(f"no staged game {game or ''} with a valid manifest entry in the --previews folder")


def preview_checks(shots: Path, stage: Path, game: str | None, wanted) -> int:
    """previews_fixture and preview_page, on a second local server overlaying one staged game. Returns failures."""
    try:
        overlay = fixture_overlay(stage, game)
    except (OSError, ValueError) as err:
        print(f"FAIL previews_fixture: {err}")
        return 1
    handler = type("FixtureHandler", (Handler,), {"overlay": overlay, "seen": []})
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    origin = f"http://127.0.0.1:{port}/"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    page = f"previews/{overlay['game']}/?style=3d"
    failures = 0
    try:
        for width in WIDTHS:   # the index with the one-game fixture manifest
            if not wanted("previews_fixture", width):
                continue
            t0 = time.monotonic()
            url = f"{origin}{BASE[1:]}previews/" if width >= 1000 else f"{origin}__frame__/previews/"
            base, profile = chrome_base(f"--window-size={width},2200" if width >= 1000 else "--window-size=420,2300", 10000)
            code1, dom = run_chrome(base + ["--dump-dom", url], TIMEOUT_S)
            code2, log2 = run_chrome(base + [f"--screenshot={shots / f'previews_fixture_{width}.png'}", url], TIMEOUT_S)
            shutil.rmtree(profile, ignore_errors=True)
            errors = console_errors("previews_fixture", dom + log2)
            if width >= 1000:
                cards = dom.count('class="card pv-card"')
                link = f'href="{overlay["game"]}/?style=3d"' in dom
                ok = "Game Previews</h1>" in dom and cards == 1 and link and PREVIEWS_UNAVAILABLE not in dom
                note = f"h1={'yes' if 'Game Previews</h1>' in dom else 'NO'} cards={cards} link={'yes' if link else 'NO'}"
            else:
                m = re.search(r"SW=(\d+) CW=(\d+)", dom)
                ok = bool(m) and int(m.group(1)) <= int(m.group(2))
                note = f"scrollWidth={m.group(1)} clientWidth={m.group(2)}" if m else "scrollWidth=NONE"
            ok = ok and code1 == code2 == 0 and not errors
            failures += not ok
            print(f"{'PASS' if ok else 'FAIL'} previews_fixture {width}px {note} console_errors={len(errors)} ({time.monotonic() - t0:.0f} s)")
            for ln in errors[:3]:
                print("   ", ln[:200])
        for width, (fw, fh) in ((1280, (1280, 900)), (390, (390, 844))):   # the staged preview page itself
            if not wanted("preview_page", width):
                continue
            t0 = time.monotonic()
            handler.seen.clear()
            probe = f"{origin}__probe__/{fw}/{fh}/15000/{page}"
            base, profile = chrome_base(f"--window-size={fw + 30},{fh + 60}", 20000)
            code1, dom = run_chrome(base + ["--dump-dom", probe], ARENA_TIMEOUT_S)
            shot_url = f"{origin}{BASE[1:]}{page}" if width >= 1000 else probe   # 390: the shot is through the 390 frame
            # 1280: tall enough to show the frame's bottom strip, the stage caption and the controls
            shot_base, profile2 = chrome_base(f"--window-size={fw},1400" if width >= 1000 else f"--window-size={fw + 30},{fh + 60}", 20000)
            code2, log2 = run_chrome(shot_base + [f"--screenshot={shots / f'preview_page_{width}.png'}", shot_url], ARENA_TIMEOUT_S)
            shutil.rmtree(profile, ignore_errors=True)
            shutil.rmtree(profile2, ignore_errors=True)
            errors = console_errors("preview_page", dom + log2)
            m = re.search(r"PROBE=(\{.*?\})</pre>", dom, re.S)
            info = json.loads(htmllib.unescape(m.group(1))) if m else {}
            res = info.get("res") or []
            outside = [r for r in res if not r.startswith(origin) and not r.startswith(("data:", "blob:"))]
            checks = {
                "probe": bool(info) and "error" not in info,
                "banners": "SIMULATION, NOT A REAL GAME" in (info.get("stagecap") or "") and "illustrative" in (info.get("stagecap") or "")
                           and "illustrative" in (info.get("banner") or ""),
                "site_bar": "Game Previews \u00b7 Hoop Universe" in (info.get("bar") or "") and info.get("barHref") == "../../",
                "tracks": bool(info.get("tracks")) and info.get("motion") == "tracks",
                "no_overflow": isinstance(info.get("sw"), int) and info["sw"] <= info.get("cw", -1),
                "local_only": not outside,
                "credits": bool(info.get("credits")),   # 3D view: the image credits card lists what is shown
                "setup_folded": info.get("setup") == "closed",   # the technical setup lines sit in a closed <details>
                "frame_above_fold": isinstance(info.get("courtTop"), int) and info["courtTop"] < fh,   # the 3D frame starts on screen
            }
            ok = all(checks.values()) and code1 == code2 == 0 and not errors
            failures += not ok
            print(f"{'PASS' if ok else 'FAIL'} preview_page {width}px " + " ".join(f"{k}={'yes' if v else 'NO'}" for k, v in checks.items())
                  + f" scrollWidth={info.get('sw')} clientWidth={info.get('cw')} frame_top={info.get('courtTop')}px of {fh}"
                  + f" console_errors={len(errors)}"
                  + ("" if code1 == code2 == 0 else f" exit={code1},{code2}") + f" ({time.monotonic() - t0:.0f} s)")
            print(f"    network (frame resources): {res}")
            print(f"    network (local server requests): {sorted(set(handler.seen))}")
            print(f"    image credits shown: {info.get('credits')}")
            for ln in errors[:3]:
                print("   ", ln[:200])
    finally:
        server.shutdown()
    return failures


def parse_args(args: list[str]) -> tuple[set[str], Path | None, str | None, Path]:
    """(shot selection, --previews stage, --preview-game, --shots folder) from the command line. Raises ValueError for
    an unknown option, an option without its value, --preview-game without --previews, or a name that is not a shot
    (name, or name@width)."""
    args, only = list(args), set()
    stage = game = None
    shots = ROOT / "tmp/shots"
    while args:
        a = args.pop(0)
        if a in OPTIONS:
            if not args or args[0].startswith("-"):
                raise ValueError(f"{a} needs a value")
            v = args.pop(0)
            if a == "--previews":
                stage = Path(v)
            elif a == "--preview-game":
                game = v
            else:
                shots = Path(v)
        elif a.startswith("-"):
            raise ValueError(f"unknown option {a}")
        else:
            only.add(a)   # shot names, or name@width for one width
    if game is not None and stage is None:
        raise ValueError("--preview-game needs --previews")
    names, widths = set(page_list().values()) | set(PREVIEW_SHOTS), {str(w) for w in WIDTHS}
    bad = sorted(a for a in only if a.partition("@")[0] not in names or ("@" in a and a.partition("@")[2] not in widths))
    if bad:
        raise ValueError(f"not a shot: {' '.join(bad)} (shots: {' '.join(sorted(names))}; add @1280 or @390 for one width)")
    return only, stage, game, shots


def selected(only: set[str], name: str, width: int) -> bool:
    return not only or name in only or f"{name}@{width}" in only


def planned(only: set[str], stage: Path | None) -> list[tuple[str, int]]:
    """The (shot, width) pairs a run with this selection checks."""
    pairs = [(name, w) for name in page_list().values() for w in ((1280,) if name in ONLY_1280 else WIDTHS)]
    if stage is not None:
        pairs += [(name, w) for name in PREVIEW_SHOTS for w in WIDTHS]
    return [(n, w) for n, w in pairs if selected(only, n, w)]


def main(argv: list[str]) -> int:
    try:
        only, stage, game, shots = parse_args(argv[1:])
    except ValueError as err:
        print(f"render_check: FAIL {err}")
        return 2
    plan = planned(only, stage)
    unrun = sorted(a for a in only if not any(a in (n, f"{n}@{w}") for n, w in plan))
    if not plan or unrun:
        needs_stage = stage is None and any(a.partition("@")[0] in PREVIEW_SHOTS for a in unrun)
        print(f"render_check: FAIL nothing to check for {' '.join(unrun)}"
              + (f" ({' and '.join(PREVIEW_SHOTS)} need --previews)" if needs_stage else ""))
        return 1
    wanted = functools.partial(selected, only)
    shots.mkdir(parents=True, exist_ok=True)
    (ROOT / "tmp").mkdir(exist_ok=True)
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
                    url = f"http://127.0.0.1:{port}{BASE}{path}"
                    win = f"--window-size={width},{800 if arena else 2200}"
                else:  # real 390 px: a 390-wide same-origin iframe inside a wrapper page (phone-height for the arena)
                    url = f"http://127.0.0.1:{port}{'/__phone__/' if arena else '/__frame__/'}{path}"
                    win = f"--window-size=420,{900 if arena else 2300}"
                base, profile = chrome_base(win, 20000 if home else 10000)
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
    if stage is None:
        for name in ("previews_fixture", "preview_page"):
            if any(wanted(name, w) for w in WIDTHS):
                print(f"SKIP {name}: no --previews stage folder given")
    else:
        failures += preview_checks(shots, stage, game, wanted)
    print("render_check:", "ok" if not failures else f"{failures} failures", f"(screenshots in {shots})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
