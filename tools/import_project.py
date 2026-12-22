"""Import a finished project page into the Hoop Universe site (Python stdlib only).

Usage: python3 tools/import_project.py imports/<slug>.json <source_dir> [--site site]

Copies the entry page and the listed files from <source_dir> to
site/projects/<slug>/, applies the exact once-only text replacements from the
config, then adds a slim site bar (a <nav> landmark), a footer, the shared
shell stylesheet, the config's "description" as the page's one meta
description (a config may leave it out only when the page has exactly one
meta description of its own, which is then kept), and the site's theme line, which sets data-theme on <html> from
the visitor's saved choice or the OS preference. A config with "shell_theme"
("dark" or "light") gets that data-theme fixed on <html> and no theme line,
for a page drawn in one theme only. The source folder is only read from the
command line and is never written into the repo. Prints one
"sha256 <hash> <path>" line per copied data file.
Exits 1 on any error, and then leaves site/projects/<slug>/ as it was. The
slug is lowercase letters, digits and hyphens, starting with a letter or
digit, and each "files" entry is a relative path with no ".." part, so
everything is written inside site/projects/<slug>/.
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import sys
import tempfile
from html import escape
from pathlib import Path, PurePosixPath

BAR = ('<nav class="hu-bar" aria-label="Hoop Universe"><a class="hu-bar-home" href="../../"><img src="../../assets/favicon.svg" alt="" '
       'width="20" height="20">Hoop Universe</a><a class="hu-bar-link" href="../../#projects-h">All projects</a></nav>')
FOOT = ('<div class="hu-foot">Hoop Universe · Not affiliated with the NBA or its teams · '
        '<a href="../../about/">About and credits</a></div>')
# The site's theme line, the same as in site/index.html: the visitor's saved choice ("hu-theme"), else the OS
# preference, set as data-theme on <html> before the page is drawn.
THEME_LINE = ("<script>(function(){var t;try{t=localStorage.getItem('hu-theme');}catch(e){}document.documentElement"
              ".setAttribute('data-theme',t||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));})();"
              "</script>")
HEAD_LINKS = ('<link rel="icon" type="image/svg+xml" href="../../assets/favicon.svg">'
              '<link rel="stylesheet" href="../../assets/project-shell.css">')
SHELL_THEMES = ("dark", "light")
OPAQUE = re.compile(r"<script\b.*?</script\s*>|<style\b.*?</style\s*>|<!--.*?-->", re.I | re.S)
SLUG = re.compile(r"[a-z0-9][a-z0-9-]*")
# A whole <meta> tag (a ">" inside a quoted value does not end it) and the attributes that have a value.
META = re.compile(r"""<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>""", re.I)
ATTR = re.compile(r"""([^\s"'>/=]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)""")


class ImportError_(Exception):
    pass


def _mask(html: str) -> str:
    """Blank out script, style and comment text so tag counts ignore code and notes."""
    return OPAQUE.sub(lambda m: " " * len(m.group(0)), html)


def _is_description(tag: str) -> bool:
    """Whether a <meta> tag's name attribute is "description"."""
    return any(key.lower() == "name" and value.strip("\"'/ ").lower() == "description"
               for key, value in ATTR.findall(tag[len("<meta"):]))


def _sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def bad_files_entries(files) -> list[str]:
    """The cfg["files"] entries that are not a relative path inside the folder: absolute, empty, "." or with "..".
    The whole value is returned when it is not a list."""
    if not isinstance(files, list):
        return [repr(files)]
    return [repr(f) for f in files if not isinstance(f, str) or PurePosixPath(f).is_absolute()
            or not PurePosixPath(f).parts or ".." in PurePosixPath(f).parts]


def build(cfg: dict, src: Path, dest: Path) -> list[tuple[str, str]]:
    desc = cfg.get("description")
    if "description" in cfg and (not isinstance(desc, str) or not desc.strip()):
        raise ImportError_("description must be a non-empty string (it becomes the page's meta description)")
    theme = cfg.get("shell_theme")
    if theme is not None and theme not in SHELL_THEMES:
        raise ImportError_(f"shell_theme must be one of {', '.join(SHELL_THEMES)}, got {theme!r}")
    entry = src / cfg["entry"]
    if not entry.is_file():
        raise ImportError_(f"entry missing: {cfg['entry']}")
    html = entry.read_text(encoding="utf-8")
    masked = _mask(html)
    heads = list(re.finditer(r"</head\s*>", masked, re.I))
    bodies = list(re.finditer(r"<body\b[^>]*>", masked, re.I))
    if len(heads) != 1 or len(bodies) != 1:
        raise ImportError_(f"entry needs exactly one </head> and one <body, found {len(heads)} and {len(bodies)}")
    ends = list(re.finditer(r"</body\s*>", masked, re.I))
    if len(ends) != 1:
        raise ImportError_(f"entry needs exactly one </body>, found {len(ends)}")
    for rep in cfg.get("replacements", []):
        if "from" in rep:
            # Span mode: replace from the (unique) start marker through the first end marker after it,
            # so a config can remove text without repeating it (e.g. a local path) in the public repo.
            n = html.count(rep["from"])
            if n != 1:
                raise ImportError_(f"span start must occur exactly once, found {n}: {rep['from'][:60]!r}")
            i = html.index(rep["from"])
            j = html.find(rep["to"], i + len(rep["from"]))
            if j < 0:
                raise ImportError_(f"span end not found after its start: {rep['to'][:60]!r}")
            html = html[:i] + rep["new"] + html[j + len(rep["to"]):]
        else:
            n = html.count(rep["old"])
            if n != 1:
                raise ImportError_(f"replacement must occur exactly once, found {n}: {rep['old'][:60]!r}")
            html = html.replace(rep["old"], rep["new"], 1)
        masked = _mask(html)
    # One meta description. With a config description, the first existing tag is replaced where it stands,
    # any others are dropped, and with none the tag goes into the injected head below. Without one, the
    # page must carry exactly one meta description of its own, which is kept as it is.
    found = [m for m in META.finditer(masked) if _is_description(m.group(0))]
    if desc is None:
        if len(found) != 1:
            raise ImportError_(f"no description in the config and the page has {len(found)} meta descriptions "
                               "(needs exactly one)")
        desc_tag = ""
    else:
        desc_tag = '<meta name="description" content="' + escape(desc, quote=False).replace('"', "&quot;") + '">'
        for m in reversed(found[1:]):
            html = html[:m.start()] + html[m.end():]
        if found:
            html = html[:found[0].start()] + desc_tag + html[found[0].end():]
            masked = _mask(html)
    # Positions are recomputed after the edits above, from the masked text.
    head_m = re.search(r"</head\s*>", masked, re.I)
    body_m = re.search(r"<body\b[^>]*>", masked, re.I)
    end_m = re.search(r"</body\s*>", masked, re.I)
    if not (head_m and body_m and end_m):
        raise ImportError_("a replacement removed the head or body tag")
    title = f"{cfg['title']} · Hoop Universe"
    extra = f"<style>{cfg['extra_css']}</style>" if cfg.get("extra_css") else ""
    # Edit from the end backwards so earlier offsets stay valid.
    html = html[:end_m.start()] + FOOT + html[end_m.start():]
    html = html[:body_m.end()] + BAR + html[body_m.end():]
    # A page with a fixed shell_theme gets no theme line: the line would overwrite data-theme with the
    # visitor's choice.
    head = ("" if theme else THEME_LINE) + HEAD_LINKS + ("" if found else desc_tag) + extra
    html = html[:head_m.start()] + head + html[head_m.start():]
    tm = list(re.finditer(r"<title>.*?</title>", _mask(html), re.I | re.S))
    if len(tm) == 1:
        html = html[:tm[0].start()] + f"<title>{title}</title>" + html[tm[0].end():]
    elif not tm:
        html = html.replace(HEAD_LINKS, f"<title>{title}</title>" + HEAD_LINKS, 1)
    else:
        raise ImportError_("entry has more than one <title>")
    if theme:
        roots = list(re.finditer(r"<html\b[^>]*>", _mask(html), re.I))
        if len(roots) != 1:
            raise ImportError_(f"shell_theme needs exactly one <html> tag, found {len(roots)}")
        if re.search(r"\sdata-theme\s*=", roots[0].group(0), re.I):
            raise ImportError_("shell_theme is set but the entry's <html> tag already has data-theme")
        at = roots[0].end() - 1
        html = html[:at] + f' data-theme="{theme}"' + html[at:]
    dest.mkdir(parents=True)
    (dest / "index.html").write_text(html, encoding="utf-8")
    results: list[tuple[str, str]] = []
    for item in cfg.get("files", []):
        s = src / item
        if not s.exists():
            raise ImportError_(f"listed file missing: {item}")
        if s.is_dir():
            for f in sorted(p for p in s.rglob("*") if p.is_file()):
                rel = f.relative_to(src)
                (dest / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(f, dest / rel)
                results.append((rel.as_posix(), _sha(f)))
        else:
            (dest / item).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(s, dest / item)
            results.append((Path(item).as_posix(), _sha(s)))
    return results


def main(argv: list[str]) -> int:
    args = argv[1:]
    site = Path("site")
    if "--site" in args:
        i = args.index("--site")
        site = Path(args[i + 1])
        del args[i:i + 2]
    if len(args) != 2:
        print("usage: import_project.py <config.json> <source_dir> [--site site]", file=sys.stderr)
        return 2
    cfg = json.loads(Path(args[0]).read_text(encoding="utf-8"))
    slug = cfg.get("slug") if isinstance(cfg, dict) else None
    if not isinstance(slug, str) or not SLUG.fullmatch(slug):
        print(f"FAIL bad slug {slug!r}: use lowercase letters, digits and hyphens, starting with a letter or digit", file=sys.stderr)
        return 1
    bad = bad_files_entries(cfg.get("files", []))
    if bad:
        print(f"FAIL files entries must be relative paths inside the source folder (no '..'): {', '.join(bad)}", file=sys.stderr)
        return 1
    src = Path(args[1])
    final = site / "projects" / slug
    final.parent.mkdir(parents=True, exist_ok=True)
    tmp_root = Path(tempfile.mkdtemp(prefix="hu_import_", dir=final.parent))
    try:
        try:
            results = build(cfg, src, tmp_root / "out")
        except (ImportError_, KeyError, OSError) as err:
            print("FAIL", err, file=sys.stderr)
            return 1
        for rel, sha in results:
            print("sha256", sha, rel)
        if final.exists():
            shutil.rmtree(final)
        (tmp_root / "out").rename(final)
        return 0
    finally:   # any error, expected or not, leaves no hu_import_* folder behind
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
