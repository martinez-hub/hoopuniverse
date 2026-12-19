from __future__ import annotations

import hashlib
import io
import json
import sys
import tarfile
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import fetch_previews as fp  # noqa: E402

PAGE = b'<!doctype html><title>Simulated preview</title><script src="tn_tracks_1_0.js"></script>'


def tarball(members: dict) -> bytes:
    """members: name -> bytes, or name -> ("symlink"|"hardlink"|"dir", target)."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for name, val in members.items():
            ti = tarfile.TarInfo(name)
            if isinstance(val, tuple):
                kind, target = val
                ti.type = {"symlink": tarfile.SYMTYPE, "hardlink": tarfile.LNKTYPE, "dir": tarfile.DIRTYPE}[kind]
                ti.linkname = target
                tf.addfile(ti)
            else:
                ti.size = len(val)
                tf.addfile(ti, io.BytesIO(val))
    return buf.getvalue()


GOOD = {"index.html": PAGE, "tn_tracks_1_0.js": b"(window.M2TRACKS = window.M2TRACKS || {})['1_0'] = {};"}


def entry(date, gid, data, **extra):
    e = {"date": date, "id": gid, "away": "LAC", "home": "MIA", "away_name": "Clippers", "home_name": "Heat",
         "tip_utc": "2026-12-19T01:00:00Z", "asset": f"{date}_{gid}.tar.gz", "sha256": hashlib.sha256(data).hexdigest(),
         "bytes": len(data)}
    e.update(extra)
    return e


class Release:
    """A fake release: asset name -> bytes; a missing name raises FetchError, like gh would fail."""

    def __init__(self, assets: dict | None):
        self.assets, self.asked = assets, []

    def __call__(self, name: str) -> bytes:
        self.asked.append(name)
        if self.assets is None:
            raise fp.FetchError("release previews-live not found")
        if name not in self.assets:
            raise fp.FetchError(f"no asset {name}")
        return self.assets[name]


class FetchPreviewsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.site = Path(self.tmp.name) / "site"
        (self.site / "previews").mkdir(parents=True)
        (self.site / "previews/index.html").write_text("<h1>Game Previews</h1>", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def run_fetch(self, games, assets, manifest=None):
        rel = dict(assets)
        rel["manifest.json"] = json.dumps(manifest if manifest is not None else {"schema": 1, "generated": "2026-12-19T03:00:00Z", "games": games}).encode()
        out = io.StringIO()
        with redirect_stdout(out):
            n = fp.fetch(self.site, Release(rel))
        return n, out.getvalue()

    def manifest(self):
        p = self.site / "previews/manifest.json"
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None

    def test_good_asset_unpacked_and_listed_with_whitelisted_keys(self):
        data = tarball(GOOD)
        n, log = self.run_fetch([entry("2026-12-18", "1", data, unpacked_bytes=123, p_home=0.8, final=[1, 2], winner="MIA")],
                                {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 1, log)
        g = self.site / "previews/2026-12-18/1"
        self.assertEqual(sorted(p.name for p in g.iterdir()), ["index.html", "tn_tracks_1_0.js"])
        self.assertEqual((g / "index.html").read_bytes(), PAGE)
        m = self.manifest()
        self.assertEqual(m["schema"], 1)
        self.assertEqual(m["games"], [{"date": "2026-12-18", "id": "1", "away": "LAC", "home": "MIA", "away_name": "Clippers",
                                       "home_name": "Heat", "tip_utc": "2026-12-19T01:00:00Z"}])

    def test_sha_mismatch_skipped(self):
        data = tarball(GOOD)
        e = entry("2026-12-18", "1", data, sha256="0" * 64)
        n, log = self.run_fetch([e], {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 0)
        self.assertIn("sha256", log)
        self.assertFalse((self.site / "previews/2026-12-18").exists())
        self.assertIsNone(self.manifest(), "nothing fetched: no manifest, so the page says unavailable")

    def test_byte_count_mismatch_skipped(self):
        data = tarball(GOOD)
        n, log = self.run_fetch([entry("2026-12-18", "1", data, bytes=len(data) + 1)], {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 0)
        self.assertIn("bytes", log)

    def test_unsafe_members_refused(self):
        cases = {
            "traversal": {"index.html": PAGE, "../evil.js": b"x"},
            "absolute": {"index.html": PAGE, "/tmp/evil.js": b"x"},
            "subdir": {"index.html": PAGE, "a/b.js": b"x"},
            "symlink": {"index.html": PAGE, "link.js": ("symlink", "/etc/passwd")},
            "hardlink": {"index.html": PAGE, "link.js": ("hardlink", "index.html")},
            "directory": {"index.html": PAGE, "d": ("dir", "")},
            "no index": {"tn_tracks_1_0.js": b"x"},
            "dotdot name": {"index.html": PAGE, "..": b"x"},
        }
        for why, members in cases.items():
            data = tarball(members)
            n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
            self.assertEqual(n, 0, why)
            self.assertFalse((self.site / "previews/2026-12-18/1").exists(), why)
            self.assertEqual(list(Path(self.tmp.name).rglob("evil.js")), [], why)

    def test_forbidden_content_refused(self):
        data = tarball({"index.html": b"<p>" + b"/Us" + b"ers/someone/page.html</p>"})   # a local path, split so this file has none
        n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 0)
        self.assertIn("local file path", log)

    def test_bad_manifest_entries_skipped_good_ones_kept(self):
        data = tarball(GOOD)
        bad = [entry("../2026", "1", data), entry("2026-12-18", "1/2", data), entry("2026-12-18", "3", data, asset="evil.tar.gz"),
               entry("2026-12-18", "4", data, away="<b>"), entry("2026-12-18", "5", data, tip_utc="tonight"),
               entry("2026-12-18", "6", data, bytes=10**12), "x", None]
        good = entry("2026-12-18", "7", data)
        n, log = self.run_fetch(bad + [good], {"2026-12-18_7.tar.gz": data, "evil.tar.gz": data})
        self.assertEqual(n, 1, log)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["7"])

    def test_missing_release_is_not_an_error(self):
        out = io.StringIO()
        with redirect_stdout(out):
            n = fp.fetch(self.site, Release(None))
        self.assertEqual(n, 0)
        self.assertIn("not found", out.getvalue())
        self.assertIsNone(self.manifest())

    def test_unreadable_manifest_is_not_an_error(self):
        for bad in (b"not json", b'{"schema": 2, "games": []}', b'{"schema": 1, "games": "x"}', b"[]"):
            out = io.StringIO()
            with redirect_stdout(out):
                n = fp.fetch(self.site, Release({"manifest.json": bad}))
            self.assertEqual(n, 0)
            self.assertIsNone(self.manifest())

    def test_one_failed_download_does_not_stop_the_others(self):
        a, b = tarball(GOOD), tarball(GOOD)
        n, log = self.run_fetch([entry("2026-12-18", "1", a), entry("2026-12-18", "2", b)], {"2026-12-18_2.tar.gz": b})
        self.assertEqual(n, 1)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["2"])

    def test_stale_fetched_content_replaced_index_kept(self):
        (self.site / "previews/2026-12-01/9").mkdir(parents=True)
        (self.site / "previews/manifest.json").write_text("{}", encoding="utf-8")
        with redirect_stdout(io.StringIO()):
            fp.fetch(self.site, Release(None))
        self.assertFalse((self.site / "previews/2026-12-01").exists())
        self.assertIsNone(self.manifest())
        self.assertTrue((self.site / "previews/index.html").exists())

    def test_main_always_exits_zero(self):
        def boom(name):
            raise RuntimeError("unexpected")
        with redirect_stdout(io.StringIO()):
            self.assertEqual(fp.main(["fetch_previews.py", str(self.site)], download=boom), 0)
            self.assertEqual(fp.main(["fetch_previews.py", str(Path(self.tmp.name) / "nope")], download=Release(None)), 0)


if __name__ == "__main__":
    unittest.main()
