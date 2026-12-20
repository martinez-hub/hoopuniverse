import contextlib
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import import_project  # noqa: E402

PAGE = (
    "<!doctype html><html><head><title>Old</title></head>"
    "<body class=\"x\"><h1>Hello</h1><p>alpha beta</p>"
    "<script src=\"data/a.js\"></script></body></html>"
)


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.src = root / "src"
        (self.src / "data").mkdir(parents=True)
        (self.src / "page.html").write_text(PAGE, encoding="utf-8")
        (self.src / "data" / "a.js").write_text("var A=1;", encoding="utf-8")
        (self.src / "data" / "sub").mkdir()
        (self.src / "data" / "sub" / "b.js").write_text("var B=2;", encoding="utf-8")
        self.site = root / "site"
        self.site.mkdir()
        self.cfg_path = root / "cfg.json"

    def tearDown(self):
        self.tmp.cleanup()

    def cfg(self, **over):
        c = {"slug": "demo", "entry": "page.html", "files": ["data"], "title": "Demo page",
             "replacements": [], "extra_css": ""}
        c.update(over)
        self.cfg_path.write_text(json.dumps(c), encoding="utf-8")
        return self.cfg_path

    def run_import(self, **over):
        return import_project.main(["import_project.py", str(self.cfg(**over)), str(self.src), "--site", str(self.site)])

    def page(self):
        return (self.site / "projects" / "demo" / "index.html").read_text(encoding="utf-8")

    def test_normal_import(self):
        self.assertEqual(self.run_import(), 0)
        html = self.page()
        self.assertIn("<title>Demo page · Hoop Universe</title>", html)
        self.assertNotIn("Old", html)
        self.assertIn('<link rel="icon" type="image/svg+xml" href="../../assets/favicon.svg">', html)
        self.assertIn('<link rel="stylesheet" href="../../assets/project-shell.css">', html)
        self.assertIn('<body class="x"><div class="hu-bar"><a class="hu-bar-home" href="../../">', html)
        self.assertIn('href="../../#projects-h">All projects</a></div>', html)
        self.assertIn('<div class="hu-foot">Hoop Universe · Not affiliated with the NBA or its teams · <a href="../../about/">About and credits</a></div></body>', html)
        self.assertNotIn("<style>", html)
        out = self.site / "projects" / "demo"
        self.assertEqual((out / "data" / "a.js").read_bytes(), b"var A=1;")
        self.assertEqual((out / "data" / "sub" / "b.js").read_bytes(), b"var B=2;")

    def test_sha_lines_list_each_copied_file(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(self.run_import(), 0)
        self.assertIn(f"sha256 {hashlib.sha256(b'var A=1;').hexdigest()} data/a.js", buf.getvalue())
        self.assertIn(f"sha256 {hashlib.sha256(b'var B=2;').hexdigest()} data/sub/b.js", buf.getvalue())

    def test_replacement_applied_once(self):
        rep = [{"old": "alpha beta", "new": "gamma", "why": "test"}]
        self.assertEqual(self.run_import(replacements=rep), 0)
        self.assertIn("<p>gamma</p>", self.page())

    def test_span_replacement_by_markers(self):
        rep = [{"from": "alpha", "to": "beta", "new": "zeta", "why": "remove a span without spelling it out"}]
        self.assertEqual(self.run_import(replacements=rep), 0)
        self.assertIn("<p>zeta</p>", self.page())

    def test_span_replacement_needs_unique_start_and_an_end(self):
        self.assertNotEqual(self.run_import(replacements=[{"from": "nothere", "to": "beta", "new": "", "why": "t"}]), 0)
        self.assertNotEqual(self.run_import(replacements=[{"from": "beta", "to": "alpha", "new": "", "why": "t"}]), 0)

    def test_replacement_zero_or_twice_fails(self):
        self.assertNotEqual(self.run_import(replacements=[{"old": "nothere", "new": "x", "why": "t"}]), 0)
        self.assertNotEqual(self.run_import(replacements=[{"old": "a", "new": "x", "why": "t"}]), 0)

    def test_replacements_apply_in_order(self):
        rep = [{"old": "alpha", "new": "ZED", "why": "t"}, {"old": "ZED beta", "new": "ok", "why": "t"}]
        self.assertEqual(self.run_import(replacements=rep), 0)
        self.assertIn("<p>ok</p>", self.page())

    def test_missing_listed_file_fails(self):
        self.assertNotEqual(self.run_import(files=["data", "nope.js"]), 0)

    def test_missing_entry_fails(self):
        self.assertNotEqual(self.run_import(entry="missing.html"), 0)

    def test_bad_head_or_body_count_fails(self):
        (self.src / "page.html").write_text("<html><head></head><head></head><body></body></html>", encoding="utf-8")
        self.assertNotEqual(self.run_import(), 0)
        (self.src / "page.html").write_text("<html><head></head><body></body><body></body></html>", encoding="utf-8")
        self.assertNotEqual(self.run_import(), 0)

    def test_body_text_inside_script_is_ignored(self):
        page = PAGE.replace("</head>", "</head>").replace("<h1>", "<script>// before <body> exists\n</script><h1>")
        (self.src / "page.html").write_text(page, encoding="utf-8")
        self.assertEqual(self.run_import(), 0)
        self.assertIn('<body class="x"><div class="hu-bar">', self.page())

    def test_extra_css_in_style(self):
        self.assertEqual(self.run_import(extra_css="table{display:block}"), 0)
        self.assertIn("<style>table{display:block}</style></head>", self.page())

    def test_reimport_removes_stale_files(self):
        self.assertEqual(self.run_import(), 0)
        stale = self.site / "projects" / "demo" / "stale.txt"
        stale.write_text("x", encoding="utf-8")
        self.assertEqual(self.run_import(), 0)
        self.assertFalse(stale.exists())

    def test_bad_slug_refused_and_nothing_deleted(self):
        keep = self.site / "projects" / "keep" / "index.html"
        for slug in ("", ".", "..", "../x", "a/b", "Demo", "-x", "demo_2", "demo ", 5, None, "missing"):
            keep.parent.mkdir(parents=True, exist_ok=True)
            keep.write_text("keep", encoding="utf-8")
            with self.subTest(slug=slug):
                if slug == "missing":
                    cfg = {"entry": "page.html", "files": ["data"], "title": "Demo page"}
                    self.cfg_path.write_text(json.dumps(cfg), encoding="utf-8")
                    argv = ["import_project.py", str(self.cfg_path), str(self.src), "--site", str(self.site)]
                    with contextlib.redirect_stderr(io.StringIO()):
                        rc = import_project.main(argv)
                else:
                    with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
                        rc = self.run_import(slug=slug)
                self.assertEqual(rc, 1)
                self.assertEqual(keep.read_text(encoding="utf-8"), "keep")
                self.assertEqual(sorted(p.name for p in (self.site / "projects").iterdir()), ["keep"])
                self.assertEqual(sorted(p.name for p in self.site.iterdir()), ["projects"])

    def test_good_slugs_accepted(self):
        for slug in ("demo", "elo", "3d", "draft-combine"):
            with self.subTest(slug=slug), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(self.run_import(slug=slug), 0)
                self.assertTrue((self.site / "projects" / slug / "index.html").is_file())

    def test_unsafe_files_entry_refused_before_any_copy(self):
        root = Path(self.tmp.name)
        (root / "secret.js").write_text("var S=1;", encoding="utf-8")
        for files in (["data", "../secret.js"], ["data/../../secret.js"], [str(root / "secret.js")], [""], ["."], [5], "data"):
            with self.subTest(files=files):
                with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
                    rc = self.run_import(files=files)
                self.assertEqual(rc, 1)
                self.assertFalse((self.site / "projects").exists() and any((self.site / "projects").iterdir()),
                                 "nothing copied, no hu_import_ folder")
                self.assertEqual(sorted(p.name for p in root.iterdir()), ["cfg.json", "secret.js", "site", "src"])

    def test_unexpected_error_leaves_no_temp_folder(self):
        with self.assertRaises(TypeError), contextlib.redirect_stderr(io.StringIO()):
            self.run_import(replacements=[{"old": 5, "new": "x", "why": "a number where text belongs"}])
        self.assertEqual(list((self.site / "projects").glob("hu_import_*")), [])

    def test_failed_import_leaves_no_partial_folder_replacement_of_good_one(self):
        self.assertEqual(self.run_import(), 0)
        self.assertNotEqual(self.run_import(replacements=[{"old": "nothere", "new": "x", "why": "t"}]), 0)
        self.assertTrue((self.site / "projects" / "demo" / "index.html").is_file())


if __name__ == "__main__":
    unittest.main()
