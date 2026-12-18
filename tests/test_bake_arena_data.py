import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import bake_arena_data as bake  # noqa: E402

# The shots page's hex grid (tenths of feet, hoop at the origin, page x across the court, page y from the hoop
# toward half court). Index = row * ncol + col; odd rows (counted from row0) are shifted half a hex.
HEX = {"w": 15.0, "r": 8.660254037844387, "dy": 12.99038105676658, "row0": 5, "col0": 17, "nrow": 38, "ncol": 35}


def champ(y, fran, lg="NBA"):
    return {"y": y, "season": f"{y - 1}-{str(y)[2:]}", "lg": lg, "fran": fran, "code": fran[:3].upper(), "runner": "XXX",
            "date": f"{y}-06-10", "day": 0, "elo": 1700.0, "source": "derived"}


def write_sources(site: Path, league: dict, champions: list) -> None:
    elo, shots = site / "projects/elo/data", site / "projects/shots/data"
    elo.mkdir(parents=True)
    shots.mkdir(parents=True)
    (elo / "tables.js").write_text("window.HIST_TABLES = " + json.dumps({"topPeak": [], "champions": champions}) + ";\n", encoding="utf-8")
    (elo / "meta.js").write_text('window.HIST_META = {"firstGame":"1946-11-01","lastGame":"2026-12-05","nGames":3};', encoding="utf-8")
    meta = {"hex": HEX, "seasons": [2026, 2027], "labels": {"2026": "2025-26", "2027": "2026-27"}, "dataThrough": "2026-12-04"}
    (shots / "meta.js").write_text("SHOTS.addMeta(" + json.dumps(meta) + ");\n", encoding="utf-8")
    (shots / "league.js").write_text("SHOTS.addLeague(" + json.dumps(league) + ");\n", encoding="utf-8")


# Current season (2027), regular season: [delta, attempts, made] triples, deltas accumulate into the hex index.
#   index 182 = row 5, col 7:  page (-150, 0)     -> the NBA's left corner side; court (5.25, 40.0)
#   index 192 = row 5, col 17: page (0, 0), the rim -> court (5.25, 25.0); delta 0 adds a second record to it
#   index 227 = row 6, col 17: page (7.5, 12.99)  -> court (6.55, 24.25)
LEAGUE = {
    "2026": {"rs": {"h": [192, 99, 50], "z": []}, "po": {"h": [192, 5, 2], "z": []}},
    "2027": {"rs": {"h": [182, 2, 1, 10, 6, 4, 0, 4, 2, 35, 8, 4], "z": []}},
}
CHAMPIONS = [champ(y, f"Team{y}") for y in range(2015, 2027)] + [champ(2026, "Pacers", lg="ABA")]
CHAMPIONS = CHAMPIONS[::-1][:5] + CHAMPIONS[::-1][5:][::-1]   # out of order on purpose

EXPECTED = {
    "banners": [{"season": f"{y - 1}-{str(y)[2:]}", "team": f"Team{y}"} for y in range(2026, 2018, -1)],
    "floor": {
        "season": "2026-27", "part": "regular season", "basket": [5.25, 25.0], "hex_ft": 1.5, "attempts": 20, "hexes_total": 3,
        "hexes": [[5.25, 25.0, 0.5, 0.6], [6.55, 24.25, 0.4, 0.5], [5.25, 40.0, 0.1, 0.5]],
    },
    "generated": {"elo_through": "2026-12-05", "shots_through": "2026-12-04"},
}


class BakeArenaDataTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.site = Path(self.tmp.name) / "site"
        write_sources(self.site, LEAGUE, CHAMPIONS)

    def tearDown(self):
        self.tmp.cleanup()

    def test_fixture_gives_expected_output(self):
        self.assertEqual(bake.bake(self.site), EXPECTED)

    def test_court_mapping_is_left_half_with_nba_left_toward_plus_z(self):
        hexes = bake.bake(self.site)["floor"]["hexes"]
        corner = [h for h in hexes if h[1] != 25.0 and h[1] != 24.25]
        self.assertEqual(corner, [[5.25, 40.0, 0.1, 0.5]])   # page x -150 -> court y 25 + 15
        self.assertTrue(all(0 <= h[0] <= 47 and 0 <= h[1] <= 50 for h in hexes))

    def test_main_writes_the_json_next_to_the_arena_assets(self):
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(bake.main(["bake_arena_data.py", str(self.site)]), 0)
        written = json.loads((self.site / "assets/arena/arena-data.json").read_text(encoding="utf-8"))
        self.assertEqual(written, EXPECTED)
        self.assertIn("arena-data.json", out.getvalue())

    def test_hex_cap_is_respected_keeping_the_busiest(self):
        n = 700   # hexes 0..699, attempts 1..700 in a scrambled order
        atts = [(i * 337) % n + 1 for i in range(n)]
        h = []
        for i, a in enumerate(atts):
            h += [0 if i == 0 else 1, a, a // 2]
        self.tmp.cleanup()
        self.tmp = tempfile.TemporaryDirectory()
        self.site = Path(self.tmp.name) / "site"
        write_sources(self.site, {"2027": {"rs": {"h": h, "z": []}}}, CHAMPIONS)
        floor = bake.bake(self.site)["floor"]
        self.assertEqual(len(floor["hexes"]), bake.HEX_CAP)
        self.assertEqual(bake.HEX_CAP, 600)
        self.assertEqual(floor["hexes_total"], n)
        total = n * (n + 1) // 2
        self.assertEqual(floor["attempts"], total)
        kept = sorted(round(x[2] * total) for x in floor["hexes"])
        self.assertEqual(kept, list(range(n - 599, n + 1)))   # the 600 busiest
        self.assertEqual(len(bake.bake(self.site, cap=2)["floor"]["hexes"]), 2)

    def test_missing_source_gives_a_clear_error(self):
        (self.site / "projects/elo/data/tables.js").unlink()
        with self.assertRaises(bake.BakeError) as ctx:
            bake.bake(self.site)
        self.assertIn("missing source projects/elo/data/tables.js", str(ctx.exception))
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(bake.main(["bake_arena_data.py", str(self.site)]), 1)
        self.assertIn("FAIL missing source projects/elo/data/tables.js", out.getvalue())
        self.assertFalse((self.site / "assets/arena/arena-data.json").exists())

    def test_unexpected_source_format_gives_a_clear_error(self):
        (self.site / "projects/shots/data/league.js").write_text("var LEAGUE = {};", encoding="utf-8")
        with self.assertRaises(bake.BakeError) as ctx:
            bake.bake(self.site)
        self.assertIn("projects/shots/data/league.js", str(ctx.exception))
        self.assertIn("SHOTS.addLeague(", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
