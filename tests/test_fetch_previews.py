from __future__ import annotations

import hashlib
import io
import json
import random
import subprocess
import sys
import tarfile
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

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
WARNING = "::warning title=Game Previews::"


def cut_in_member_data() -> bytes:
    """A gzip tarball cut in half inside an incompressible member, so the cut lands in the member's data."""
    data = tarball({"index.html": random.Random(7).randbytes(200_000), "tn_tracks_1_0.js": b"x"})
    return data[: len(data) // 2]


def bad_deflate_block() -> bytes:
    """A gzip tarball whose first deflate block has the reserved block type 3 (zlib raises zlib.error)."""
    data = bytearray(tarball(GOOD))
    data[10] |= 0b110   # byte 10 starts the deflate stream (no FNAME/FEXTRA): bits 1-2 are BTYPE
    return bytes(data)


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

    def test_truncated_or_corrupt_gzip_is_a_bad_asset(self):
        for why, data in {"cut in member data": cut_in_member_data(), "bad deflate block": bad_deflate_block()}.items():
            with self.subTest(why), tempfile.TemporaryDirectory() as tmp:
                with self.assertRaises(fp.BadAsset):
                    fp.safe_extract(data, Path(tmp) / "out")

    def test_one_truncated_tarball_skips_that_game_only(self):
        good, cut = tarball(GOOD), cut_in_member_data()
        games = [entry("2026-12-18", "1", good), entry("2026-12-18", "2", cut), entry("2026-12-18", "3", good)]
        n, log = self.run_fetch(games, {"2026-12-18_1.tar.gz": good, "2026-12-18_2.tar.gz": cut, "2026-12-18_3.tar.gz": good})
        self.assertEqual(n, 2, log)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["1", "3"])
        self.assertIn("skipped 2026-12-18_2.tar.gz", log)
        self.assertEqual(sorted(p.name for p in (self.site / "previews").iterdir()), ["2026-12-18", "index.html", "manifest.json"])

    def test_unexpected_error_in_one_game_skips_that_game_only(self):
        data = tarball(GOOD)
        games = [entry("2026-12-18", i, data) for i in ("1", "2", "3")]
        assets = {f"2026-12-18_{i}.tar.gz": data for i in ("1", "2", "3")}
        real, calls = fp.content_problems, []

        def flaky(folder):
            calls.append(folder.name)
            if len(calls) == 2:
                raise UnicodeError("simulated read error")
            return real(folder)
        with mock.patch.object(fp, "content_problems", flaky):
            n, log = self.run_fetch(games, assets)
        self.assertEqual(n, 2, log)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["1", "3"])
        self.assertIn("UnicodeError", log)
        self.assertEqual(list((self.site / "previews").glob(".tmp_*")), [])

        def boom_on_2(name):
            if name == "2026-12-18_2.tar.gz":
                raise RuntimeError("unexpected")
            return Release(dict(assets, **{"manifest.json": json.dumps({"schema": 1, "games": games}).encode()}))(name)
        with redirect_stdout(io.StringIO()):
            self.assertEqual(fp.fetch(self.site, boom_on_2), 2)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["1", "3"])

    def test_member_extensions_are_allowlisted(self):
        bad = b"<p>" + b"/Us" + b"ers/someone/page.html</p>"   # a local path, split so this file has none
        for name in ("page.htm", "page.xhtml", "app.cjs", "page.shtml", "README", "x.html.gz", "page.HTML"):
            data = tarball({"index.html": PAGE, name: bad})
            with self.subTest(name):
                n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
                self.assertEqual(n, 0, log)
                self.assertFalse((self.site / "previews/2026-12-18/1").exists())
        allowed = [("index.html", "a.js", "a.json", "a.css", "a.png", "a.jpg"), ("index.html", "a.jpeg", "a.webp", "a.svg", "a.glb", "a.bin", "a.txt")]
        for names in allowed:
            data = tarball({k: (PAGE if k == "index.html" else b"ok") for k in names})
            with self.subTest(names):
                n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
                self.assertEqual(n, 1, log)

    def test_failures_are_reported_as_warning_annotations(self):
        out = io.StringIO()
        with redirect_stdout(out):
            fp.fetch(self.site, Release(None))
        self.assertIn(WARNING, out.getvalue(), "missing release")
        data = tarball(GOOD)
        n, log = self.run_fetch([entry("2026-12-18", "1", data, sha256="0" * 64)], {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 0)
        warnings = [ln for ln in log.splitlines() if ln.startswith(WARNING)]
        self.assertTrue(any("sha256" in ln for ln in warnings), log)
        self.assertTrue(any("0 of 1 listed games fetched" in ln for ln in warnings), log)
        n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 1)
        self.assertNotIn(WARNING, log, "a clean fetch has no warning")
        out = io.StringIO()
        with redirect_stdout(out):
            fp.main(["fetch_previews.py", str(self.site)], download=lambda name: 1 / 0)
        self.assertIn(WARNING, out.getvalue(), "main's catch-all")

    def test_warning_annotation_is_one_line(self):
        def gh_fails(name):
            raise fp.FetchError("exit 1: HTTP 502\nretry later, 100% sure\r")
        out = io.StringIO()
        with redirect_stdout(out):
            fp.fetch(self.site, gh_fails)
        lines = [ln for ln in out.getvalue().splitlines() if ln.startswith(WARNING)]
        self.assertTrue(lines)
        self.assertIn("HTTP 502%0Aretry later, 100%25 sure%0D", lines[0])

    def test_gh_download_is_tried_three_times(self):
        def fake_run(results):
            calls = []

            def run(cmd, **kw):
                calls.append(cmd)
                ok = results[len(calls) - 1]
                if ok:
                    folder, name = cmd[cmd.index("-D") + 1], cmd[cmd.index("-p") + 1]
                    (Path(folder) / name).write_bytes(b"payload")
                return subprocess.CompletedProcess(cmd, 0 if ok else 1, "", "" if ok else "HTTP 502")
            return run, calls
        run, calls = fake_run([False, False, True])
        with mock.patch("subprocess.run", run), mock.patch("time.sleep"), redirect_stdout(io.StringIO()):
            self.assertEqual(fp.gh_downloader("o/r")("manifest.json"), b"payload")
        self.assertEqual(len(calls), 3)
        run, calls = fake_run([False, False, False, True])
        with mock.patch("subprocess.run", run), mock.patch("time.sleep"), redirect_stdout(io.StringIO()):
            with self.assertRaises(fp.FetchError):
                fp.gh_downloader("o/r")("manifest.json")
        self.assertEqual(len(calls), 3)

    def test_missing_release_is_not_retried(self):
        calls = []

        def run(cmd, **kw):
            calls.append(cmd)
            return subprocess.CompletedProcess(cmd, 1, "", "release not found\n")
        out = io.StringIO()
        with mock.patch("subprocess.run", run), mock.patch("time.sleep") as sleep, redirect_stdout(out):
            with self.assertRaises(fp.FetchError):
                fp.gh_downloader("o/r")("manifest.json")
            self.assertEqual(fp.fetch(self.site, fp.gh_downloader("o/r")), 0)
        self.assertEqual(len(calls), 2, "one gh call per download")
        sleep.assert_not_called()
        self.assertIn(WARNING, out.getvalue())
        self.assertIsNone(self.manifest())

    def test_gh_attempt_timeout_is_short(self):
        timeouts = []

        def run(cmd, **kw):
            timeouts.append(kw.get("timeout"))
            raise subprocess.TimeoutExpired(cmd, kw.get("timeout"))
        with mock.patch("subprocess.run", run), mock.patch("time.sleep"), redirect_stdout(io.StringIO()):
            with self.assertRaises(fp.FetchError):
                fp.gh_downloader("o/r")("2026-12-18_1.tar.gz")
        self.assertEqual(len(timeouts), 3, "a hung gh is retried")
        self.assertTrue(all(t is not None and t <= 180 for t in timeouts), timeouts)

    def test_text_like_members_are_content_scanned_and_media_members_allowed(self):
        bad = b"<p>" + b"/Us" + b"ers/someone/page.html</p>"   # a local path, split so this file has none
        for ext in ("html", "js", "mjs", "json", "css", "svg", "txt", "gltf", "map"):
            data = tarball({"index.html": PAGE, f"a.{ext}": bad})
            with self.subTest(ext):
                n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
                self.assertEqual(n, 0, log)
                self.assertIn(f"a.{ext}: local file path", log)
        for names in (("a.woff", "a.woff2", "a.ico", "a.mp4"), ("a.webm", "a.mp3", "a.ogg", "a.wav")):
            data = tarball(dict({"index.html": PAGE}, **{k: b"\x00\x01binary" for k in names}))
            with self.subTest(names):
                n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
                self.assertEqual(n, 1, log)

    def test_refused_member_warning_names_the_member_and_its_extension(self):
        for name, ext in (("page.htm", "'.htm'"), ("README", "(none)"), ("page.HTML", "'.HTML'")):
            data = tarball({"index.html": PAGE, name: b"x"})
            with self.subTest(name):
                n, log = self.run_fetch([entry("2026-12-18", "1", data)], {"2026-12-18_1.tar.gz": data})
                warning = [ln for ln in log.splitlines() if ln.startswith(WARNING) and "skipped" in ln]
                self.assertEqual(len(warning), 1, log)
                self.assertIn(repr(name), warning[0])
                self.assertIn(ext, warning[0])

    def test_local_write_failure_is_not_a_bad_asset(self):
        real = Path.write_bytes

        def disk_full(path, data):
            if ".tmp_2026-12-18_2" in str(path) or path.parent.name == "out":
                raise OSError(28, "No space left on device")
            return real(path, data)
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(Path, "write_bytes", disk_full):
            with self.assertRaises(Exception) as cm:
                fp.safe_extract(tarball(GOOD), Path(tmp) / "out")
        self.assertNotIsInstance(cm.exception, fp.BadAsset)
        self.assertIn("this machine", str(cm.exception))
        data = tarball(GOOD)
        games = [entry("2026-12-18", i, data) for i in ("1", "2", "3")]
        with mock.patch.object(Path, "write_bytes", disk_full):
            n, log = self.run_fetch(games, {f"2026-12-18_{i}.tar.gz": data for i in ("1", "2", "3")})
        self.assertEqual(n, 2, log)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["1", "3"])
        skipped = [ln for ln in log.splitlines() if ln.startswith(WARNING) and "skipped 2026-12-18_2" in ln]
        self.assertEqual(len(skipped), 1, log)
        self.assertIn("this machine", skipped[0])
        self.assertEqual(list((self.site / "previews").glob(".tmp_*")), [])

    def test_fetch_stops_when_its_time_budget_is_spent(self):
        data = tarball(GOOD)
        games = [entry("2026-12-18", i, data) for i in ("1", "2", "3", "4")]
        assets = {f"2026-12-18_{i}.tar.gz": data for i in ("1", "2", "3", "4")}
        assets["manifest.json"] = json.dumps({"schema": 1, "games": games}).encode()
        now = [1000.0]

        def slow(name):   # every download takes 400 s of the fake clock
            now[0] += 400
            return assets[name]
        out = io.StringIO()
        with mock.patch("time.monotonic", lambda: now[0]), redirect_stdout(out):
            n = fp.fetch(self.site, slow)
        log = out.getvalue()
        self.assertEqual(n, 2, log)
        self.assertEqual([g["id"] for g in self.manifest()["games"]], ["1", "2"])
        budget = [ln for ln in log.splitlines() if ln.startswith(WARNING) and "time budget" in ln]
        self.assertEqual(len(budget), 1, log)
        self.assertIn("2 remaining", budget[0])

    def test_off_day_manifest_is_logged_not_warned(self):
        n, log = self.run_fetch([], {})
        self.assertEqual(n, 0)
        self.assertIn("0 of 0 listed games fetched", log)
        self.assertNotIn(WARNING, log)
        data = tarball(GOOD)
        n, log = self.run_fetch([entry("2026-12-18", "1", data), entry("2026-12-18", "2", data)], {"2026-12-18_1.tar.gz": data})
        self.assertEqual(n, 1)
        self.assertTrue(any(ln.startswith(WARNING) and "1 of 2 listed games fetched" in ln for ln in log.splitlines()), log)

    def test_main_always_exits_zero(self):
        def boom(name):
            raise RuntimeError("unexpected")
        with redirect_stdout(io.StringIO()):
            self.assertEqual(fp.main(["fetch_previews.py", str(self.site)], download=boom), 0)
            self.assertEqual(fp.main(["fetch_previews.py", str(Path(self.tmp.name) / "nope")], download=Release(None)), 0)


if __name__ == "__main__":
    unittest.main()
