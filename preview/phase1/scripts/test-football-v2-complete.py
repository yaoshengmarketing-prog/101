#!/usr/bin/env python3
"""Offline checks for the football comparison and weather source contracts."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

SCRIPTS = Path(__file__).resolve().parent
BATCH = runpy.run_path(str(SCRIPTS / "build-football-v2-batch.py"))
WEATHER = runpy.run_path(str(SCRIPTS / "enrich-weather.py"))


class CompleteFootballTests(unittest.TestCase):
    def test_comparisons_use_prekickoff_table_and_totals_without_spread(self):
        compare = BATCH["comparison_packs"]
        league = {"id": "eng.1", "espnSeasons": [2026]}
        fixtures = [
            ("one", "2026-12-01T12:00Z", "359", "361", [1, 0]),
            ("unconfirmed-finish", "2026-12-04T11:30Z", "361", "362", [10, 0]),
            ("two", "2026-12-04T12:00Z", "360", "361", [0, 0]),
            ("three", "2026-12-04T12:00Z", "362", "359", [10, 0]),
            ("late", "2026-12-10T12:00Z", "360", "361", [9, 0]),
        ]
        rows = [dict(id=gid, start=start, away=away, home=home, espn=score)
                for gid, start, away, home, score in fixtures]
        with tempfile.TemporaryDirectory() as tmp:
            ledger = Path(tmp) / "ledger"
            ledger.mkdir()
            (ledger / "eng.1-2026.json").write_text(json.dumps({"games": rows}))
            with patch.dict(compare.__globals__, ROOT=Path(tmp)):
                data = compare(league, {}, {"361": {"rank": 1}}, {"two": {"total": 2.5}},
                               "2026-12-10T12:00Z", "359", "360", {"359": [], "360": []})
        self.assertEqual(data["commonOpponentsSummary"]["opponentCount"], 1)
        opponent = data["commonOpponents"][0]
        self.assertEqual(opponent["oppId"], "361")
        away, home = opponent["away"]["matches"][0], opponent["home"]["matches"][0]
        self.assertIsNone(away["oppRankBefore"])
        self.assertEqual(home["oppRankBefore"], 4)
        self.assertEqual(home["oppRecordBefore"], "0 勝 0 和 1 敗")
        self.assertEqual(home["winner"], "和")
        self.assertEqual(home["totalResult"], "開小")
        self.assertIsNone(home["spreadResult"])
        self.assertEqual(opponent["home"]["games"], 1)

    def test_international_opening_and_current_lines(self):
        odds = {"pickcenter": [{
            "pointSpread": {"home": {"open": {"line": "+0.5"}, "close": {"line": "-0.75"}}},
            "total": {"over": {"open": {"line": "o2.5"}, "close": {"line": "o3.0"}}},
        }]}
        move = BATCH["international_move"](odds, "客隊", "主隊")
        self.assertEqual(move["spread"], {"open": "客隊讓半球", "current": "主隊讓半一"})
        self.assertEqual(move["total"], {"open": 2.5, "current": 3.0})
        self.assertIsNone(BATCH["international_move"]({"pickcenter": [{"spread": -0.5}]}, "客隊", "主隊"))

    def test_weather_keeps_existing_fields_and_rounds_new_values(self):
        forecast = WEATHER["forecast"]

        def response(url):
            hourly = parse_qs(urlsplit(url).query)["hourly"][0].split(",")
            self.assertIn("relative_humidity_2m", hourly)
            self.assertIn("wind_direction_10m", hourly)
            return {"hourly": {"time": ["2027-01-01T12:00"], "temperature_2m": [12.15],
                               "precipitation": [0], "wind_speed_10m": [18],
                               "relative_humidity_2m": [83.7], "wind_direction_10m": [301.4]}}

        with patch.dict(forecast.__globals__, get_json=response):
            weather = forecast(51.5, -0.1, "2027-01-01T12:00Z")
        self.assertEqual(weather["humidityPct"], 84)
        self.assertEqual(weather["windDirDeg"], 301)
        self.assertEqual(weather["rainMm"], 0.0)
        self.assertEqual(weather["windKmh"], 18.0)
        self.assertEqual(weather["hourUtc"], "2027-01-01T12:00")


if __name__ == "__main__":
    unittest.main()
