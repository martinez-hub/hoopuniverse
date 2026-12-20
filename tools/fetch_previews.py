"""Fetch the Game Previews from the previews-live release into site/previews/ (deploy build job; Python stdlib only).

Reads manifest.json from the release, then for each listed game downloads <date>_<id>.tar.gz, checks its byte count
and sha256, and unpacks it into site/previews/<date>/<id>/. A tarball is refused if it cannot be unpacked, if any
member is not a plain file with a flat, safe name (no absolute path, no "..", no folder, no link) ending in one of
the MEMBER_EXT extensions, if it has no index.html, or if a member of a SCANNED_EXT type carries anything
tools/check_site.py forbids. site/previews/manifest.json then lists only the games that unpacked cleanly, with
display fields only (no outcome can pass through).

A missing release, a network failure or a bad asset is logged and skipped, and each of these (and a run that
fetches fewer games than the manifest lists) is also printed as a GitHub Actions warning annotation. A manifest
that lists no game is not a failure. The whole fetch stops after FETCH_BUDGET_S, skipping the games left. The
script always exits 0, and with nothing fetched there is no manifest, so /previews/ says "unavailable for now".

Usage: python3 tools/fetch_previews.py [site]
Downloads go through `gh release download` (TRIES attempts of at most GH_TIMEOUT_S each; a missing release is not
retried) with the workflow's GH_TOKEN; the repo comes from GITHUB_REPOSITORY.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zlib
from pathlib import Path
from typing import Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_site  # noqa: E402

TAG = "previews-live"
DEFAULT_REPO = "martinez-hub/hoopuniverse"
MAX_ASSET_BYTES = 40_000_000       # per game, compressed (the publisher's limit is on the unpacked files)
MAX_UNPACKED_BYTES = 40_000_000    # per game, unpacked
MAX_MEMBERS = 8
OUT_KEYS = ("date", "id", "away", "home", "away_name", "home_name", "tip_utc")
PATTERNS = {
    "date": re.compile(r"\d{4}-\d{2}-\d{2}"),
    "id": re.compile(r"\d{1,12}"),
    "away": re.compile(r"[A-Z]{2,4}"),
    "home": re.compile(r"[A-Z]{2,4}"),
    "away_name": re.compile(r"[A-Za-z0-9][A-Za-z0-9 .'&-]{0,39}"),
    "home_name": re.compile(r"[A-Za-z0-9][A-Za-z0-9 .'&-]{0,39}"),
    "tip_utc": re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"),
    "sha256": re.compile(r"[0-9a-f]{64}"),
}
SAFE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,100}")
SCANNED_EXT = ("html", "js", "mjs", "json", "css", "svg", "txt", "gltf", "map")   # text: read by content_problems
BINARY_EXT = ("png", "jpg", "jpeg", "webp", "ico", "glb", "bin", "woff", "woff2", "mp4", "webm", "mp3", "ogg", "wav")
MEMBER_EXT = SCANNED_EXT + BINARY_EXT   # lowercase, as the publisher writes them
TRIES = 3            # gh release download attempts per file
RETRY_PAUSE_S = 10
GH_TIMEOUT_S = 180   # per attempt; a game's tarball is at most MAX_ASSET_BYTES
FETCH_BUDGET_S = 900   # the whole fetch; games not started by then are skipped


class FetchError(Exception):
    """A download that did not happen (no release, no asset, network)."""


class NoRelease(FetchError):
    """gh answered that the release does not exist: a definite answer, so it is not retried."""


class BadAsset(Exception):
    """A tarball that must not be published."""


class LocalError(Exception):
    """Unpacking failed on this machine (disk full, permissions): a runner problem, not a problem with the asset."""


def log(msg: str) -> None:
    print(f"previews: {msg}", flush=True)


def warn(msg: str) -> None:
    """log(), plus the same text as a GitHub Actions warning annotation. A workflow command is one line, so %, CR
    and LF are percent-encoded as the runner expects."""
    log(msg)
    text = f"previews: {msg}".replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::warning title=Game Previews::{text}", flush=True)


def gh_downloader(repo: str, tag: str = TAG) -> Callable[[str], bytes]:
    def once(name: str) -> bytes:
        with tempfile.TemporaryDirectory() as tmp:
            try:
                r = subprocess.run(["gh", "release", "download", tag, "-R", repo, "-p", name, "-D", tmp, "--clobber"],
                                   capture_output=True, text=True, timeout=GH_TIMEOUT_S)
            except (OSError, subprocess.SubprocessError) as err:
                raise FetchError(f"gh release download {name}: {err}") from None
            f = Path(tmp) / name
            if r.returncode != 0 and "release not found" in (r.stderr or "").lower():
                raise NoRelease(f"gh release download {name}: release {tag} not found")
            if r.returncode != 0 or not f.is_file():
                raise FetchError(f"gh release download {name}: exit {r.returncode}: {(r.stderr or '').strip()[:200]}")
            return f.read_bytes()

    def download(name: str) -> bytes:
        for attempt in range(1, TRIES):   # the last try's FetchError goes to the caller
            try:
                return once(name)
            except NoRelease:
                raise
            except FetchError as err:
                log(f"{err}; try {attempt + 1} of {TRIES} in {RETRY_PAUSE_S} s")
                time.sleep(RETRY_PAUSE_S)
        return once(name)
    return download


def entry_problem(g) -> str | None:
    if not isinstance(g, dict):
        return "not an object"
    for k, rx in PATTERNS.items():
        if not isinstance(g.get(k), str) or not rx.fullmatch(g[k]):
            return f"bad {k}: {str(g.get(k))[:40]!r}"
    try:
        dt.date.fromisoformat(g["date"])
    except ValueError:
        return f"bad date {g['date']!r}"
    if g.get("asset") != f"{g['date']}_{g['id']}.tar.gz":
        return f"asset {str(g.get('asset'))[:60]!r} is not {g['date']}_{g['id']}.tar.gz"
    if not isinstance(g.get("bytes"), int) or isinstance(g.get("bytes"), bool) or not 0 < g["bytes"] <= MAX_ASSET_BYTES:
        return f"bad bytes {g.get('bytes')!r}"
    return None


def safe_extract(data: bytes, dest: Path) -> list[str]:
    """Unpack a game's tarball into dest (a new folder), by hand and regular files only. Returns the file names.

    A gzip stream is decoded lazily, so a cut or corrupt file can fail at open, while listing or while reading a
    member (tarfile, EOF, zlib or OS errors); every one of these is a BadAsset. The members are read into memory
    (at most MAX_UNPACKED_BYTES) before anything is written, so an error writing dest is a LocalError."""
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
            members = tf.getmembers()
            names = [m.name for m in members]
            if len(members) > MAX_MEMBERS:
                raise BadAsset(f"{len(members)} members")
            for m in members:
                if not m.isreg():
                    raise BadAsset(f"member {m.name!r} is not a regular file")
                if not SAFE_NAME.fullmatch(m.name) or ".." in m.name:
                    raise BadAsset(f"member name {m.name!r} is not a flat, safe file name")
                ext = m.name.rpartition(".")[2] if "." in m.name else ""
                if ext not in MEMBER_EXT:
                    shown = repr("." + ext) if ext else "(none)"
                    raise BadAsset(f"member {m.name!r} has extension {shown}, which is not allowed "
                                   f"(allowed: {', '.join(MEMBER_EXT)})")
            if len(set(names)) != len(names):
                raise BadAsset("duplicate member names")
            if "index.html" not in names:
                raise BadAsset("no index.html")
            if sum(m.size for m in members) > MAX_UNPACKED_BYTES:
                raise BadAsset(f"{sum(m.size for m in members)} bytes unpacked")
            files = {}
            for m in members:
                f = tf.extractfile(m)
                files[m.name] = f.read() if f else b""
    except (tarfile.TarError, EOFError, OSError, zlib.error) as err:
        raise BadAsset(f"could not be unpacked ({type(err).__name__}: {err})") from None
    try:
        dest.mkdir(parents=True)
        for name, body in files.items():
            (dest / name).write_bytes(body)
    except OSError as err:
        raise LocalError(f"could not write the unpacked files on this machine ({type(err).__name__}: {err}); "
                         "not a problem with the asset") from None
    return names


def content_problems(folder: Path) -> list[str]:
    """What tools/check_site.py would refuse in these files (every SCANNED_EXT file is read as text)."""
    found = []
    for f in sorted(folder.iterdir()):
        if f.suffix[1:] in SCANNED_EXT:
            text = f.read_text(encoding="utf-8", errors="replace")
            for rx, what in check_site.FORBIDDEN:
                if rx.search(text):
                    found.append(f"{f.name}: {what}")
    return found


def clear_fetched(previews: Path) -> None:
    """Remove earlier fetched content (date folders and manifest.json); index.html stays."""
    for p in previews.iterdir():
        if p.is_dir() and PATTERNS["date"].fullmatch(p.name):
            shutil.rmtree(p)
    (previews / "manifest.json").unlink(missing_ok=True)


def fetch(site: Path, download: Callable[[str], bytes]) -> int:
    """Fetch every listed game into site/previews/. Returns how many unpacked cleanly."""
    previews = site / "previews"
    stop_at = time.monotonic() + FETCH_BUDGET_S
    if not previews.is_dir():
        warn(f"{previews} is missing; nothing fetched")
        return 0
    clear_fetched(previews)
    try:
        man = json.loads(download("manifest.json").decode("utf-8"))
    except FetchError as err:
        warn(f"no manifest ({err}); the page will say unavailable")
        return 0
    except (UnicodeDecodeError, ValueError) as err:
        warn(f"manifest.json is not JSON ({err})")
        return 0
    if not isinstance(man, dict) or man.get("schema") != 1 or not isinstance(man.get("games"), list):
        warn("manifest.json is not schema 1 with a games list")
        return 0
    ok, seen = [], set()
    for i, g in enumerate(man["games"]):
        if time.monotonic() >= stop_at:
            warn(f"the {FETCH_BUDGET_S} s time budget is spent; skipped the {len(man['games']) - i} remaining listed games")
            break
        why = entry_problem(g)
        if why:
            warn(f"skipped an entry: {why}")
            continue
        key = (g["date"], g["id"])
        if key in seen:
            warn(f"skipped {g['asset']}: listed twice")
            continue
        seen.add(key)
        tmp = previews / f".tmp_{g['date']}_{g['id']}"
        try:
            names, size = fetch_game(previews, g, tmp, download)
        except Exception as err:   # BadAsset, FetchError or anything unexpected: skip this game, keep the others
            why = str(err) if isinstance(err, (BadAsset, FetchError, LocalError)) else f"{type(err).__name__}: {err}"
            warn(f"skipped {g['asset']}: {why}")
            shutil.rmtree(tmp, ignore_errors=True)
            continue
        ok.append({k: g[k] for k in OUT_KEYS})
        log(f"ok {g['date']}/{g['id']} ({len(names)} files, {size:,} bytes)")
    if ok:
        gen = man.get("generated") if isinstance(man.get("generated"), str) and re.fullmatch(r"[0-9TZ:.+-]{10,40}", man["generated"]) else None
        out = {"schema": 1, "generated": gen or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "games": ok}
        (previews / "manifest.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    (warn if len(ok) < len(man["games"]) else log)(f"{len(ok)} of {len(man['games'])} listed games fetched")
    return len(ok)


def fetch_game(previews: Path, g: dict, tmp: Path, download: Callable[[str], bytes]) -> tuple[list[str], int]:
    """Download, check and unpack one listed game into previews/<date>/<id>/, through tmp so a refused game leaves
    nothing behind. Raises FetchError or BadAsset when the game must be skipped. Returns (file names, tarball bytes)."""
    data = download(g["asset"])
    if len(data) != g["bytes"]:
        raise BadAsset(f"{len(data)} bytes, the manifest says {g['bytes']}")
    if hashlib.sha256(data).hexdigest() != g["sha256"]:
        raise BadAsset("sha256 does not match the manifest")
    if tmp.exists():
        shutil.rmtree(tmp)
    names = safe_extract(data, tmp)
    probs = content_problems(tmp)
    if probs:
        raise BadAsset("; ".join(probs[:5]))
    dest = previews / g["date"] / g["id"]
    dest.parent.mkdir(exist_ok=True)
    tmp.rename(dest)
    return names, len(data)


def main(argv: list[str], download: Callable[[str], bytes] | None = None) -> int:
    try:
        site = Path(argv[1] if len(argv) > 1 else "site")
        repo = os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPO
        fetch(site, download or gh_downloader(repo))
    except Exception as err:   # never fail the deploy because of previews
        warn(f"failed ({type(err).__name__}: {err}); deploying without previews")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
