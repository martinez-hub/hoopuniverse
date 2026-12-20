import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import check_site  # noqa: E402


def make_site(root: Path) -> Path:
    site = root / "site"
    for rel in ("index.html", "about/index.html", "predictions/index.html", "404.html"):
        f = site / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("<!doctype html><title>x</title>", encoding="utf-8")
    projects = [{"slug": "predictions", "title": "P", "blurb": "b", "href": "predictions/", "status": "live", "added": "2026-12-18"}]
    (site / "projects.json").write_text(json.dumps(projects), encoding="utf-8")
    return site


class CheckSiteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.site = make_site(Path(self.tmp.name))

    def tearDown(self):
        self.tmp.cleanup()

    def test_clean_site_passes(self):
        self.assertEqual(check_site.problems(self.site), [])

    def test_local_path_fails(self):
        (self.site / "a.js").write_text("const p = '/Volumes/ExtremeSSD/x';", encoding="utf-8")
        self.assertTrue(any("local file path" in p for p in check_site.problems(self.site)))

    def test_local_only_note_fails(self):
        (self.site / "b.html").write_text("<p>Local copy only, do not share</p>", encoding="utf-8")
        self.assertTrue(any("local-only note" in p for p in check_site.problems(self.site)))

    def test_model_library_name_fails_but_json_keys_pass(self):
        (self.site / "c.js").write_text("var k = 'equine_market';", encoding="utf-8")
        self.assertEqual(check_site.problems(self.site), [])
        (self.site / "d.html").write_text("<p>Built with EQUINE</p>", encoding="utf-8")
        self.assertTrue(any("model library name" in p for p in check_site.problems(self.site)))

    def test_internal_folder_name_fails(self):
        (self.site / "f.html").write_text("<p>see research/foo</p>", encoding="utf-8")
        self.assertTrue(any("internal folder name" in p for p in check_site.problems(self.site)))
        (self.site / "f.html").write_text("<p>see data_local/x</p>", encoding="utf-8")
        self.assertTrue(any("internal folder name" in p for p in check_site.problems(self.site)))

    def test_hyphenated_org_name_is_not_an_internal_folder(self):
        (self.site / "g.html").write_text('<a href="https://github.com/google-research/timesfm">x</a>', encoding="utf-8")
        self.assertEqual(check_site.problems(self.site), [])

    def test_missing_page_and_dead_project_link_fail(self):
        (self.site / "about/index.html").unlink()
        projects = [{"slug": "x", "title": "X", "blurb": "b", "href": "projects/x/", "status": "live", "added": "2026-12-18"}]
        (self.site / "projects.json").write_text(json.dumps(projects), encoding="utf-8")
        found = check_site.problems(self.site)
        self.assertIn("missing about/index.html", found)
        self.assertTrue(any("href 'projects/x/' has no page" in p for p in found))

    def test_project_href_outside_the_site_is_reported(self):
        outside = Path(self.tmp.name) / "outside" / "x"
        outside.mkdir(parents=True)
        (outside / "index.html").write_text("<h1>x</h1>", encoding="utf-8")
        (self.site / "projects").mkdir()
        (self.site / "projects/link").symlink_to(outside, target_is_directory=True)
        for href in (str(outside) + "/", "../outside/x/", "projects/link/", "about/../predictions/"):
            entry = {"slug": "x", "title": "X", "blurb": "b", "href": href, "status": "live", "added": "2026-12-18"}
            (self.site / "projects.json").write_text(json.dumps([entry]), encoding="utf-8")
            with self.subTest(href):
                self.assertTrue(any(f"href {href!r}" in p for p in check_site.problems(self.site)))

    def test_projects_json_not_a_list_is_reported(self):
        (self.site / "projects.json").write_text(json.dumps({"slug": "x", "href": "projects/nope/"}), encoding="utf-8")
        self.assertIn("projects.json: not a list", check_site.problems(self.site))

    def test_non_object_project_entry_is_reported(self):
        good = {"slug": "predictions", "title": "P", "blurb": "b", "href": "predictions/", "status": "live", "added": "2026-12-18"}
        (self.site / "projects.json").write_text(json.dumps([good, "oops", None]), encoding="utf-8")
        found = check_site.problems(self.site)
        self.assertEqual(found, ["projects.json: entry 1 is not an object", "projects.json: entry 2 is not an object"])

    def test_404_links_that_do_not_resolve_from_any_depth_are_reported(self):
        (self.site / "assets").mkdir()
        (self.site / "assets/hu.css").write_text("body{}", encoding="utf-8")   # the file exists; only the base is wrong
        for href in ("assets/hu.css", "../assets/hu.css", "/assets/hu.css", "/other-base/assets/hu.css"):
            (self.site / "404.html").write_text(f'<link rel="stylesheet" href="{href}">', encoding="utf-8")
            with self.subTest(href):
                self.assertTrue(any(href in p and p.startswith("404.html") for p in check_site.problems(self.site)))

    def test_404_links_under_the_pages_base_pass(self):
        base = check_site.PAGES_BASE
        (self.site / "assets").mkdir()
        (self.site / "assets/hu.css").write_text("body{}", encoding="utf-8")
        page = (f'<link rel="stylesheet" href="{base}assets/hu.css"><a href="{base}">Home</a><a href="{base}about/">About</a>'
                f'<a href="{base}predictions/#slate-h">P</a><a href="#content">Skip</a>'
                '<link href="https://fonts.googleapis.com/css2?family=X" rel="stylesheet"><a href="mailto:x@example.com">m</a>')
        (self.site / "404.html").write_text(page, encoding="utf-8")
        self.assertEqual(check_site.problems(self.site), [])
        (self.site / "404.html").write_text(f'<script src="{base}assets/missing.js"></script>', encoding="utf-8")
        self.assertTrue(any("missing.js" in p for p in check_site.problems(self.site)))

    def test_404_link_is_decoded_and_must_stay_inside_the_site(self):
        base = check_site.PAGES_BASE
        (self.site.parent / "README.md").write_text("outside the site", encoding="utf-8")
        (self.site / "assets").mkdir()
        (self.site / "assets/my file.css").write_text("body{}", encoding="utf-8")
        for href in (f"{base}../README.md", f"{base}assets/%2E%2E/%2E%2E/README.md"):
            (self.site / "404.html").write_text(f'<a href="{href}">x</a>', encoding="utf-8")
            with self.subTest(href):
                self.assertTrue(any(href in p for p in check_site.problems(self.site)))
        (self.site / "404.html").write_text(f'<link rel="stylesheet" href="{base}assets/my%20file.css">', encoding="utf-8")
        self.assertEqual(check_site.problems(self.site), [])

    def test_404_srcset_and_css_urls_are_checked(self):
        base = check_site.PAGES_BASE
        (self.site / "assets").mkdir()
        for name in ("a.png", "b.png", "bg.png"):
            (self.site / "assets" / name).write_bytes(b"png")
        good = (f'<img src="{base}assets/a.png" srcset="{base}assets/a.png 1x, {base}assets/b.png 2x">'
                f'<div style="background:url(\'{base}assets/bg.png\')"></div>'
                f'<style>body{{background:url("{base}assets/bg.png")}} .x{{background:url(data:image/png;base64,AAAA)}}</style>')
        (self.site / "404.html").write_text(good, encoding="utf-8")
        self.assertEqual(check_site.problems(self.site), [])
        bad = {"srcset": f'<img srcset="{base}assets/a.png 1x, assets/b.png 2x">',
               "style attribute": '<div style="background:url(\'assets/bg.png\')"></div>',
               "style block": "<style>body{background:url(/elsewhere/bg.png)}</style>"}
        for why, page in bad.items():
            (self.site / "404.html").write_text(page, encoding="utf-8")
            with self.subTest(why):
                found = check_site.problems(self.site)
                self.assertEqual(len(found), 1, found)
                self.assertTrue(found[0].startswith("404.html"), found)

    def test_real_404_matches_the_pages_base_and_fails_another(self):
        site = ROOT / "site"
        self.assertEqual(check_site.base_problems(site / "404.html", site), [])
        moved = check_site.base_problems(site / "404.html", site, base="/")
        self.assertTrue(moved, "a domain move (base /) must flag every site link in 404.html")

    def test_main_exit_codes(self):
        self.assertEqual(check_site.main(["check_site.py", str(self.site)]), 0)
        (self.site / "e.css").write_text("/* file:///tmp */", encoding="utf-8")
        self.assertEqual(check_site.main(["check_site.py", str(self.site)]), 1)


if __name__ == "__main__":
    unittest.main()
