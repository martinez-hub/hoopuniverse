"""render_check.py without a browser: argument and shot selection, page markers, the console filter and the local server's
in-memory pages. Chrome and the local server are patched to raise, so no test can start them."""
import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import render_check as rc  # noqa: E402


def no_browser(*args, **kwargs):
    raise AssertionError("render_check started Chrome or its server")


def slate_page(slate: str, record: str = "", backtest: str = "") -> str:
    """The predictions page's sections as Chrome's --dump-dom writes them, with the given box contents."""
    return ('<main class="wrap"><p class="nba-stamp" id="stamp">Updated</p>'
            '<section aria-labelledby="slate-h"><h2 class="section-title" id="slate-h">Upcoming games</h2>'
            f'<div id="slate" class="slate">{slate}</div></section>'
            f'<section aria-labelledby="record-h"><div id="record">{record}</div><div id="results" class="results"></div></section>'
            f'<section aria-labelledby="backtest-h"><div id="backtest">{backtest}</div></section></main>')


CARD = '<div class="day"><h3 class="day-date">Sunday<br>December 20</h3><div class="day-games"><article class="game"><p>BOS</p></article></div></div>'
EMPTY = '<p class="nba-empty">No games in the next three days.</p>'


class RenderCheckArgsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.shots = Path(tmp.name) / "shots"
        for p in (mock.patch.object(rc, "run_chrome", no_browser), mock.patch.object(rc, "chrome_base", no_browser),
                  mock.patch.object(rc.http.server, "ThreadingHTTPServer", no_browser)):
            p.start()
            self.addCleanup(p.stop)

    def run_main(self, *args):
        out = io.StringIO()
        with redirect_stdout(out):
            code = rc.main(["render_check.py", *args])
        return code, out.getvalue()

    def test_mistyped_shot_name_fails(self):
        for args in (["predictons"], ["home", "predictons"], ["home@800"]):
            with self.subTest(args):
                code, out = self.run_main(*args, "--shots", str(self.shots))
                self.assertNotEqual(code, 0, out)
                self.assertIn("FAIL", out)
                self.assertFalse(self.shots.exists(), "refused before anything is set up")

    def test_flag_without_its_value_or_unknown_flag_fails(self):
        cases = {("--previews",): "--previews needs a value", ("home", "--shots"): "--shots needs a value",
                 ("home", "--preview-game"): "--preview-game needs a value",
                 ("--previews", "--shots", str(self.shots)): "--previews needs a value",
                 ("--preview", "stage"): "unknown option --preview"}
        for args, why in cases.items():
            with self.subTest(args):
                code, out = self.run_main(*args)
                self.assertNotEqual(code, 0, out)
                self.assertIn(f"FAIL {why}", out)

    def test_selection_that_runs_no_page_fails(self):
        for args in (["preview_page"], ["previews_fixture@390"], ["home_tour@390"]):
            with self.subTest(args):
                code, out = self.run_main(*args, "--shots", str(self.shots))
                self.assertNotEqual(code, 0, out)
                self.assertIn("FAIL", out)

    def test_preview_game_without_previews_fails(self):
        for args in (["--preview-game", "2026-12-20/1"], ["home", "--preview-game", "2026-12-20/1"]):
            with self.subTest(args):
                code, out = self.run_main(*args, "--shots", str(self.shots))
                self.assertNotEqual(code, 0, out)
                self.assertIn("FAIL --preview-game needs --previews", out)
                self.assertFalse(self.shots.exists(), "refused before anything is set up")

    def test_named_shot_that_would_not_run_fails(self):
        for args in (["home", "preview_page"], ["about", "previews_fixture@1280"], ["about", "home_tour@390"]):
            with self.subTest(args):
                code, out = self.run_main(*args, "--shots", str(self.shots))
                self.assertNotEqual(code, 0, out)
                self.assertIn("FAIL", out)
                self.assertIn(args[1], out)
                self.assertFalse(self.shots.exists(), "refused before anything is set up")

    def test_valid_selection_goes_on_to_run(self):
        """A valid selection is not refused: main() goes on to start the local server (patched here to raise)."""
        tmp = rc.ROOT / "tmp"
        if not tmp.exists():   # main() creates it before the server starts
            self.addCleanup(lambda: tmp.is_dir() and not any(tmp.iterdir()) and tmp.rmdir())
        with self.assertRaisesRegex(AssertionError, "started Chrome or its server"):
            self.run_main("about@1280", "--shots", str(self.shots))

    def test_selection(self):
        only, stage, game, shots = rc.parse_args(["--previews", "st", "--preview-game", "2026-12-20/1", "--shots", "d", "home", "kobe@390"])
        self.assertEqual((only, stage, game, shots), ({"home", "kobe@390"}, Path("st"), "2026-12-20/1", Path("d")))
        self.assertEqual(rc.parse_args([]), (set(), None, None, ROOT / "tmp/shots"))
        self.assertEqual(sorted(rc.planned({"home", "kobe@390", "home_tour"}, None)), [("home", 390), ("home", 1280), ("home_tour", 1280), ("kobe", 390)])
        self.assertEqual(sorted(rc.planned({"preview_page"}, Path("st"))), [("preview_page", 390), ("preview_page", 1280)])
        everything = rc.planned(set(), None)
        self.assertIn(("predictions", 390), everything)
        self.assertNotIn(("home_tour", 390), everything)
        self.assertFalse(any(name.startswith("preview") and name != "previews" for name, _ in everything), "no stage, no preview checks")


class RenderCheckMarkersTest(unittest.TestCase):
    def test_predictions_marker_accepts_game_cards_or_the_empty_state_in_the_slate(self):
        self.assertTrue(rc.marker_check("predictions", "predictions/", slate_page(CARD))[0])
        self.assertTrue(rc.marker_check("predictions", "predictions/", slate_page(EMPTY))[0])

    def test_predictions_marker_needs_the_slate_itself(self):
        elsewhere = '<p class="nba-empty">The backtest results are not published yet.</p>'
        self.assertFalse(rc.marker_check("predictions", "predictions/", slate_page("", record=elsewhere, backtest=elsewhere))[0])
        self.assertFalse(rc.marker_check("predictions", "predictions/", slate_page(""))[0])
        self.assertFalse(rc.marker_check("predictions", "predictions/", "<html><body></body></html>")[0])

    def test_other_fixed_markers_unchanged(self):
        self.assertTrue(rc.marker_check("about", "about/", "<p>Not affiliated with the NBA</p>")[0])
        self.assertTrue(rc.marker_check("404", "nope/", "<h1>Air ball.</h1>")[0])
        self.assertFalse(rc.marker_check("404", "nope/", "<h1>Home</h1>")[0])

    def test_console_filter_drops_only_the_favicon_ico_request(self):
        ico = ('[1220/120000.000:INFO:CONSOLE(0)] "Failed to load resource: the server responded with a status of 404 '
               '(File not found)", source: http://127.0.0.1:5000/favicon.ico (0)')
        svg = ('[1220/120000.000:INFO:CONSOLE(0)] "Failed to load resource: the server responded with a status of 404 '
               '(File not found)", source: http://127.0.0.1:5000/hoopuniverse/assets/favicon.svg (0)')
        self.assertEqual(rc.console_errors("about", "\n".join([ico, svg, "plain stderr line"])), [svg])


class RenderCheckServerTest(unittest.TestCase):
    def response(self, path: str) -> bytes:
        h = rc.Handler.__new__(rc.Handler)
        h.path, h.command, h.request_version = path, "GET", "HTTP/1.1"
        h.requestline, h.client_address, h.wfile = f"GET {path} HTTP/1.1", ("127.0.0.1", 0), io.BytesIO()
        h.date_time_string = lambda *a: "DATE"
        h.version_string = lambda: "SERVER"
        h.do_GET()
        return h.wfile.getvalue()

    def test_frame_wrapper_response_is_unchanged(self):
        for prefix, (height, delay) in rc.FRAMES.items():
            body = (rc.FRAME_HTML % {"src": "predictions/", "h": height, "delay": delay}).encode()
            head = ("HTTP/1.0 200 OK\r\nServer: SERVER\r\nDate: DATE\r\nContent-Type: text/html; charset=utf-8\r\n"
                    f"Content-Length: {len(body)}\r\n\r\n").encode()
            self.assertEqual(self.response(prefix + "predictions/"), head + body)
        self.assertIn(b'<iframe id=f src="/hoopuniverse/predictions/"', self.response("/__frame__/predictions/"))

    def test_site_is_served_under_the_pages_base(self):
        h = rc.Handler.__new__(rc.Handler)
        self.assertEqual(h.translate_path("/hoopuniverse/about/?x=1"), str(ROOT / "site") + "/about/")
        self.assertEqual(h.translate_path("/hoopuniverse/previews/"), str(ROOT / "site") + "/previews/")
        self.assertEqual(h.translate_path("/hoopuniverse/previews/2026-12-20/1/index.html"), str(ROOT / "tmp" / "__no_such_file__"))

    def test_unavailable_text_is_read_from_previews_js(self):
        text = rc.PREVIEWS_UNAVAILABLE
        self.assertTrue(text)
        self.assertIn(f"export const UNAVAILABLE = '{text}';", (ROOT / "site/assets/previews.js").read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as tmp:
            js = Path(tmp) / "previews.js"
            js.write_text("import x from './lib.js';\nexport const UNAVAILABLE = 'Changed text.';\n", encoding="utf-8")
            self.assertEqual(rc.read_unavailable(js), "Changed text.")
            js.write_text("export const OTHER = 'x';\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                rc.read_unavailable(js)


if __name__ == "__main__":
    unittest.main()
