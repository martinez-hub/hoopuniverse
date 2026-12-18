"""Bake the home arena's data from the published project pages (Python stdlib only).

Reads only files already published under <site>/projects/:
  - projects/elo/data/tables.js and meta.js    (window.HIST_TABLES / window.HIST_META)
  - projects/shots/data/meta.js and league.js  (SHOTS.addMeta(...) / SHOTS.addLeague(...))
Writes <site>/assets/arena/arena-data.json:
  - banners: the 8 most recent NBA champions, text only: [{"season": "2025-26", "team": "Knicks"}, ...], newest first;
  - floor: the current season's league regular-season hex bins, the busiest HEX_CAP of them, as
    [x_ft, y_ft, attempts_share, fg_pct], busiest first. Court coordinates as arena-core.js uses them: x along the
    length from the left baseline (0-94), y across (0-50); the left half, basket at (5.25, 25). The shots page's
    x (the NBA's left is negative) runs toward +y, so y = 25 - x/10; its y (from the hoop) gives x = 5.25 + y/10.
    attempts_share is of all the season's attempts, not only the kept hexes;
  - generated: the data-through dates of both sources.

Usage: python3 tools/bake_arena_data.py site
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HEX_CAP = 600
N_BANNERS = 8
RIM_X_FT = 5.25   # ring centre from the baseline (arena-core COURT.rimX)
OUT = "assets/arena/arena-data.json"

SOURCES = {
    "elo_tables": ("projects/elo/data/tables.js", "window.HIST_TABLES ="),
    "elo_meta": ("projects/elo/data/meta.js", "window.HIST_META ="),
    "shots_meta": ("projects/shots/data/meta.js", "SHOTS.addMeta("),
    "shots_league": ("projects/shots/data/league.js", "SHOTS.addLeague("),
}


class BakeError(Exception):
    pass


def read_js_json(site: Path, rel: str, prefix: str):
    """The JSON payload of a data file written as `prefix {...};` or `prefix({...});`."""
    path = site / rel
    if not path.is_file():
        raise BakeError(f"missing source {rel}")
    text = path.read_text(encoding="utf-8").strip()
    if not text.startswith(prefix):
        raise BakeError(f"{rel}: expected the file to start with {prefix!r}")
    body = text[len(prefix):].strip().rstrip(";").rstrip()
    if prefix.endswith("("):
        if not body.endswith(")"):
            raise BakeError(f"{rel}: expected the call to end with ')'")
        body = body[:-1]
    try:
        return json.loads(body)
    except json.JSONDecodeError as err:
        raise BakeError(f"{rel}: not JSON inside {prefix!r} ({err})") from None


def banners(tables: dict, n: int = N_BANNERS) -> list[dict]:
    champs = [c for c in tables.get("champions", []) if c.get("lg") == "NBA"]
    champs.sort(key=lambda c: c["y"], reverse=True)
    return [{"season": c["season"], "team": c["fran"]} for c in champs[:n]]


def hex_centre(idx: int, hx: dict) -> tuple[float, float]:
    """Centre of a hex in the shots page's coordinates (tenths of feet), as its SC.centre()."""
    r, c = divmod(idx, hx["ncol"])
    off = hx["w"] / 2 if (r - hx["row0"]) % 2 == 1 else 0.0
    return (c - hx["col0"]) * hx["w"] + off, (r - hx["row0"]) * hx["dy"]


def floor(meta: dict, league: dict, cap: int = HEX_CAP) -> dict:
    hx = meta["hex"]
    season = meta["seasons"][-1]
    try:
        flat = league[str(season)]["rs"]["h"]
    except KeyError:
        raise BakeError(f"projects/shots/data/league.js: no regular-season hexes for {season}") from None
    att: dict[int, int] = {}
    made: dict[int, int] = {}
    idx = 0
    for i in range(0, len(flat) - 2, 3):   # [delta, attempts, made] triples, as SC.decodeHex()
        idx += flat[i]
        att[idx] = att.get(idx, 0) + flat[i + 1]
        made[idx] = made.get(idx, 0) + flat[i + 2]
    total = sum(att.values())
    busy = sorted((k for k in att if att[k] > 0), key=lambda k: (-att[k], k))
    hexes = []
    for k in busy[:cap]:
        px, py = hex_centre(k, hx)
        hexes.append([round(RIM_X_FT + py / 10, 2), round(25 - px / 10, 2), round(att[k] / total, 6), round(made[k] / att[k], 3)])
    return {"season": meta["labels"][str(season)], "part": "regular season", "basket": [RIM_X_FT, 25.0],
            "hex_ft": hx["w"] / 10, "attempts": total, "hexes_total": len(busy), "hexes": hexes}


def bake(site: Path, cap: int = HEX_CAP) -> dict:
    site = Path(site)
    src = {key: read_js_json(site, rel, prefix) for key, (rel, prefix) in SOURCES.items()}
    return {
        "banners": banners(src["elo_tables"]),
        "floor": floor(src["shots_meta"], src["shots_league"], cap),
        "generated": {"elo_through": src["elo_meta"]["lastGame"], "shots_through": src["shots_meta"]["dataThrough"]},
    }


def main(argv: list[str]) -> int:
    site = Path(argv[1] if len(argv) > 1 else "site")
    try:
        data = bake(site)
    except BakeError as err:
        print(f"bake_arena_data: FAIL {err}")
        return 1
    out = site / OUT
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n"
    out.write_text(text, encoding="utf-8")
    fl, b = data["floor"], data["banners"]
    span = f"{b[0]['season']} to {b[-1]['season']}" if b else "none"
    print(f"{OUT}: {len(text.encode('utf-8'))} bytes; banners {len(b)} ({span})")
    print(f"  floor {fl['season']}: {len(fl['hexes'])} of {fl['hexes_total']} hexes, {fl['attempts']} attempts; "
          f"through elo {data['generated']['elo_through']}, shots {data['generated']['shots_through']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
