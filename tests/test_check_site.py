import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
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

    def test_main_exit_codes(self):
        self.assertEqual(check_site.main(["check_site.py", str(self.site)]), 0)
        (self.site / "e.css").write_text("/* file:///tmp */", encoding="utf-8")
        self.assertEqual(check_site.main(["check_site.py", str(self.site)]), 1)


if __name__ == "__main__":
    unittest.main()
