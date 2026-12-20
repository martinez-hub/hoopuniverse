"""Pre-publish checks for the Hoop Universe site folder (Python stdlib only).

Fails when a published text file carries local-only content (a local path, a
"local copy only" note, the model library's name), when a required page is
missing, when 404.html has a site link (href, src, srcset, or url(...) in a
style attribute or <style> block) that does not start with PAGES_BASE and,
percent-decoded, name a file inside the site, or when projects.json is not a list of objects or a
project in it links to a page that does not exist or to a path that is not a
relative path inside the site (absolute, with "..", or through a link out).

Usage: python3 tools/check_site.py site
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote

TEXT_EXT = {".html", ".js", ".css", ".json", ".md", ".txt", ".svg", ".csv"}
FORBIDDEN = [
    (re.compile(r"/Volumes/|/Users/|file://"), "local file path"),
    (re.compile(r"local copy only|do not share|no-harm", re.IGNORECASE), "local-only note"),
    (re.compile(r"data_local/|(?<![\w-])research/"), "internal folder name"),
    # Reader-visible spellings only: lowercase JSON keys such as equine_market are allowed.
    (re.compile(r"EQUINE|Equine|mit-ll-responsible-ai/equine"), "model library name"),
]
REQUIRED = ("index.html", "about/index.html", "predictions/index.html", "404.html", "projects.json")
# The URL path GitHub Pages serves site/ under: /<repo>/ for https://<owner>.github.io/<repo>/, or / on a custom
# domain. 404.html is served for a missing path at any depth, so its links must be absolute and use this base.
PAGES_BASE = "/hoopuniverse/"
URL_ATTR = re.compile(r"""\b(?:href|src)\s*=\s*(["'])(.*?)\1""", re.I | re.S)
SRCSET_ATTR = re.compile(r"""\b(?:image)?srcset\s*=\s*(["'])(.*?)\1""", re.I | re.S)
STYLE_ATTR = re.compile(r"""\bstyle\s*=\s*(["'])(.*?)\1""", re.I | re.S)
STYLE_BLOCK = re.compile(r"<style\b[^>]*>(.*?)</style\s*>", re.I | re.S)
CSS_URL = re.compile(r"""url\(\s*(["']?)(.*?)\1\s*\)""", re.I | re.S)
OTHER_ORIGIN = re.compile(r"#|//|[A-Za-z][A-Za-z0-9+.-]*:")   # fragment, protocol-relative, or a scheme (https:, mailto:)


def page_urls(html: str) -> list[str]:
    """Every URL in a page: href and src values, each srcset candidate, and url(...) in style attributes and
    <style> blocks."""
    urls = [m.group(2) for m in URL_ATTR.finditer(html)]
    for m in SRCSET_ATTR.finditer(html):
        urls += [c.split()[0] for c in m.group(2).split(",") if c.split()]
    for css in [m.group(2) for m in STYLE_ATTR.finditer(html)] + STYLE_BLOCK.findall(html):
        urls += [m.group(2) for m in CSS_URL.finditer(css)]
    return urls


def base_problems(page: Path, site: Path, base: str = PAGES_BASE) -> list[str]:
    """Links in page (served from any depth) that do not start with base, that point outside site once
    percent-decoded and resolved, or that name no file in it."""
    found, root = [], site.resolve()
    for url in page_urls(page.read_text(encoding="utf-8", errors="replace")):
        if OTHER_ORIGIN.match(url):
            continue
        path = re.split(r"[?#]", url, 1)[0]
        if not path.startswith(base):
            found.append(f"{page.relative_to(site)}: {url!r} does not start with the Pages base {base}")
            continue
        rel = unquote(path[len(base):])
        target = (site / rel / "index.html" if rel == "" or rel.endswith("/") else site / rel).resolve()
        if root not in target.parents:
            found.append(f"{page.relative_to(site)}: {url!r} points outside the site")
        elif not target.is_file():
            found.append(f"{page.relative_to(site)}: {url!r} names no page or file in the site")
    return found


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
    if (site / "404.html").is_file():
        found += base_problems(site / "404.html", site)
    pj = site / "projects.json"
    if pj.is_file():
        try:
            projects = json.loads(pj.read_text(encoding="utf-8"))
        except json.JSONDecodeError as err:
            return found + [f"projects.json: {err}"]
        if not isinstance(projects, list):
            return found + ["projects.json: not a list"]
        for i, p in enumerate(projects):
            if not isinstance(p, dict):
                found.append(f"projects.json: entry {i} is not an object")
                continue
            href = str(p.get("href", ""))
            target = site / href / "index.html" if href.endswith("/") else site / href
            if Path(href).is_absolute() or ".." in Path(href).parts or site.resolve() not in target.resolve().parents:
                found.append(f"projects.json: {p.get('slug')} href {href!r} is not a relative path inside the site")
                continue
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
