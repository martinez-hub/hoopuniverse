"""Pre-publish checks for the Hoop Universe site folder (Python stdlib only).

Fails when a published text file carries local-only content (a local path, a
"local copy only" note, the model library's name), when a required page is
missing, or when a project in projects.json links to a page that does not exist.

Usage: python3 tools/check_site.py site
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

TEXT_EXT = {".html", ".js", ".css", ".json", ".md", ".txt", ".svg", ".csv"}
FORBIDDEN = [
    (re.compile(r"/Volumes/|/Users/|file://"), "local file path"),
    (re.compile(r"local copy only|do not share|no-harm", re.IGNORECASE), "local-only note"),
    (re.compile(r"data_local/|(?<![\w-])research/"), "internal folder name"),
    # Reader-visible spellings only: lowercase JSON keys such as equine_market are allowed.
    (re.compile(r"EQUINE|Equine|mit-ll-responsible-ai/equine"), "model library name"),
]
REQUIRED = ("index.html", "about/index.html", "predictions/index.html", "404.html", "projects.json")


def problems(site: Path) -> list[str]:
    found: list[str] = []
    for f in sorted(site.rglob("*")):
        if f.is_file() and f.suffix.lower() in TEXT_EXT:
            text = f.read_text(encoding="utf-8", errors="replace")
            for rx, what in FORBIDDEN:
                m = rx.search(text)
                if m:
                    found.append(f"{f.relative_to(site)}: {what} ({m.group(0)!r})")
    for rel in REQUIRED:
        if not (site / rel).is_file():
            found.append(f"missing {rel}")
    pj = site / "projects.json"
    if pj.is_file():
        try:
            projects = json.loads(pj.read_text(encoding="utf-8"))
        except json.JSONDecodeError as err:
            return found + [f"projects.json: {err}"]
        for p in projects if isinstance(projects, list) else []:
            href = str(p.get("href", ""))
            target = site / href / "index.html" if href.endswith("/") else site / href
            if not target.is_file():
                found.append(f"projects.json: {p.get('slug')} href {href!r} has no page")
    return found


def main(argv: list[str]) -> int:
    site = Path(argv[1] if len(argv) > 1 else "site")
    found = problems(site)
    for line in found:
        print("FAIL", line)
    print("check_site:", "FAIL" if found else "ok", f"({len(found)} problems)")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
