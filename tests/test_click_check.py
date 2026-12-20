"""tools/click_check.mjs serves the site under the same base as GitHub Pages (check_site.PAGES_BASE)."""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import check_site  # noqa: E402

SRC = (ROOT / "tools/click_check.mjs").read_text(encoding="utf-8")


class ClickCheckBaseTest(unittest.TestCase):
    def test_base_equals_pages_base(self):
        m = re.search(r"^const BASE = '([^']*)';", SRC, re.M)
        self.assertIsNotNone(m, "click_check.mjs has a top-level `const BASE = '...';`")
        self.assertEqual(m.group(1), check_site.PAGES_BASE)

    def test_base_is_written_only_in_that_line(self):
        if check_site.PAGES_BASE == "/":
            self.skipTest("a root base cannot be told apart from other paths")
        self.assertEqual(SRC.count(check_site.PAGES_BASE.rstrip("/")), 1, "every other use goes through BASE")


if __name__ == "__main__":
    unittest.main()
