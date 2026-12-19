"""Fetch the Game Previews from the previews-live release into site/previews/ (deploy build job; Python stdlib only).

Reads manifest.json from the release, then for each listed game downloads <date>_<id>.tar.gz, checks its byte count
and sha256, and unpacks it into site/previews/<date>/<id>/. A tarball is refused if any member is not a plain file
with a flat, safe name (no absolute path, no "..", no folder, no link), if it has no index.html, or if a page or
script carries anything tools/check_site.py forbids. site/previews/manifest.json then lists only the games that
unpacked cleanly, with display fields only (no outcome can pass through).

A missing release, a network failure or a bad asset is logged and skipped; the script always exits 0, and with
nothing fetched there is no manifest, so /previews/ says "unavailable for now".

Usage: python3 tools/fetch_previews.py [site]
Downloads go through `gh release download` with the workflow's GH_TOKEN; the repo comes from GITHUB_REPOSITORY.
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
MEMBER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,100}")


class FetchError(Exception):
    """A download that did not happen (no release, no asset, network)."""


class BadAsset(Exception):
    """A tarball that must not be published."""


def log(msg: str) -> None:
    print(f"previews: {msg}", flush=True)


def gh_downloader(repo: str, tag: str = TAG) -> Callable[[str], bytes]:
    def download(name: str) -> bytes:
        with tempfile.TemporaryDirectory() as tmp:
            try:
                r = subprocess.run(["gh", "release", "download", tag, "-R", repo, "-p", name, "-D", tmp, "--clobber"],
                                   capture_output=True, text=True, timeout=600)
            except (OSError, subprocess.SubprocessError) as err:
                raise FetchError(f"gh release download {name}: {err}") from None
            f = Path(tmp) / name
            if r.returncode != 0 or not f.is_file():
                raise FetchError(f"gh release download {name}: exit {r.returncode}: {(r.stderr or '').strip()[:200]}")
            return f.read_bytes()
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
    """Unpack a game's tarball into dest (a new folder), by hand and regular files only. Returns the file names."""
    try:
        tf = tarfile.open(fileobj=io.BytesIO(data), mode="r:gz")
    except (tarfile.TarError, OSError, EOFError) as err:
        raise BadAsset(f"not a gzip tarball ({err})") from None
    with tf:
        members = tf.getmembers()
        names = [m.name for m in members]
        if len(members) > MAX_MEMBERS:
            raise BadAsset(f"{len(members)} members")
        for m in members:
            if not m.isreg():
                raise BadAsset(f"member {m.name!r} is not a regular file")
            if not MEMBER.fullmatch(m.name) or ".." in m.name:
                raise BadAsset(f"member name {m.name!r} is not a flat, safe file name")
        if len(set(names)) != len(names):
            raise BadAsset("duplicate member names")
        if "index.html" not in names:
            raise BadAsset("no index.html")
        if sum(m.size for m in members) > MAX_UNPACKED_BYTES:
            raise BadAsset(f"{sum(m.size for m in members)} bytes unpacked")
        dest.mkdir(parents=True)
        for m in members:
            f = tf.extractfile(m)
            (dest / m.name).write_bytes(f.read() if f else b"")
    return names


def content_problems(folder: Path) -> list[str]:
    """What tools/check_site.py would refuse in these files."""
    found = []
    for f in sorted(folder.iterdir()):
        if f.suffix.lower() in check_site.TEXT_EXT:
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
    for name in ("manifest.json",):
        if (previews / name).exists():
            (previews / name).unlink()


def fetch(site: Path, download: Callable[[str], bytes]) -> int:
    """Fetch every listed game into site/previews/. Returns how many unpacked cleanly."""
    previews = site / "previews"
    if not previews.is_dir():
        log(f"{previews} is missing; nothing fetched")
        return 0
    clear_fetched(previews)
    try:
        man = json.loads(download("manifest.json").decode("utf-8"))
    except FetchError as err:
        log(f"no manifest ({err}); the page will say unavailable")
        return 0
    except (UnicodeDecodeError, ValueError) as err:
        log(f"manifest.json is not JSON ({err})")
        return 0
    if not isinstance(man, dict) or man.get("schema") != 1 or not isinstance(man.get("games"), list):
        log("manifest.json is not schema 1 with a games list")
        return 0
    ok, seen = [], set()
    for g in man["games"]:
        why = entry_problem(g)
        if why:
            log(f"skipped an entry: {why}")
            continue
        key = (g["date"], g["id"])
        if key in seen:
            log(f"skipped {g['asset']}: listed twice")
            continue
        seen.add(key)
        try:
            data = download(g["asset"])
        except FetchError as err:
            log(f"skipped {g['asset']}: {err}")
            continue
        if len(data) != g["bytes"]:
            log(f"skipped {g['asset']}: {len(data)} bytes, the manifest says {g['bytes']}")
            continue
        if hashlib.sha256(data).hexdigest() != g["sha256"]:
            log(f"skipped {g['asset']}: sha256 does not match the manifest")
            continue
        tmp = previews / f".tmp_{g['date']}_{g['id']}"
        if tmp.exists():
            shutil.rmtree(tmp)
        try:
            names = safe_extract(data, tmp)
            probs = content_problems(tmp)
            if probs:
                raise BadAsset("; ".join(probs[:5]))
        except BadAsset as err:
            log(f"skipped {g['asset']}: {err}")
            shutil.rmtree(tmp, ignore_errors=True)
            continue
        dest = previews / g["date"] / g["id"]
        dest.parent.mkdir(exist_ok=True)
        tmp.rename(dest)
        ok.append({k: g[k] for k in OUT_KEYS})
        log(f"ok {g['date']}/{g['id']} ({len(names)} files, {len(data):,} bytes)")
    if ok:
        gen = man.get("generated") if isinstance(man.get("generated"), str) and re.fullmatch(r"[0-9TZ:.+-]{10,40}", man["generated"]) else None
        out = {"schema": 1, "generated": gen or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "games": ok}
        (previews / "manifest.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    log(f"{len(ok)} of {len(man['games'])} listed games fetched")
    return len(ok)


def main(argv: list[str], download: Callable[[str], bytes] | None = None) -> int:
    try:
        site = Path(argv[1] if len(argv) > 1 else "site")
        repo = os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPO
        fetch(site, download or gh_downloader(repo))
    except Exception as err:   # never fail the deploy because of previews
        log(f"failed ({type(err).__name__}: {err}); deploying without previews")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
