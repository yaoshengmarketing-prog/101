#!/usr/bin/env python3
"""Offline checks for the football comparison and weather source contracts."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import football_coaches as coaches
from football_venues import VenueCoordinates, venue_city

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

    def test_original_place_and_odds_text_survive_missing_translation(self):
        self.assertEqual(BATCH["venue_pair"]("Stade Francis-Le Blé", "Brest"), ("Stade Francis-Le Blé", "Brest"))
        self.assertEqual(BATCH["venue_pair"]("San Siro", "Milano", "26"), ("聖西羅球場", "米蘭"))
        self.assertEqual(BATCH["venue_pair"](None, None), ("", ""))
        summary = {"pickcenter": [{"spread": 0, "overUnder": 2.05, "awayTeamOdds": {"moneyLine": 125}}]}
        self.assertEqual(BATCH["upcoming_odds"](summary, "Club A", "主隊"), "平手、大小 2.05 球；獨贏 Club A 2.25")

    def test_qualification_zones_and_domestic_rank_from_stored_tables(self):
        snapshot = json.loads((SCRIPTS.parent / "data" / "today.json").read_text(encoding="utf-8"))
        def table(league_id):
            return {row["team"]["id"]: row for league in snapshot["leagues"] if league["id"] == league_id
                    for row in league["standings"]["value"]}

        bundesliga = table("ger.1")
        # Stored points and ranks. These source annotations model the German
        # table's published zone bands without fetching a new standings edition.
        bands = {1: "Champions League", 2: "Champions League", 3: "Champions League",
                 4: "Champions League", 5: "Europa League", 6: "Conference League qualifying",
                 16: "Relegation playoff", 17: "Relegation", 18: "Relegation"}
        entries = [{"team": row["team"], "note": {"description": bands.get(row["rank"], "")},
                    "stats": [{"name": key, "value": row[key]} for key in ("rank", "points")]}
                   for row in bundesliga.values()]
        parsed = BATCH["parse_standings"]({"children": [{"standings": {"entries": entries}}]})
        by_rank = {row["rank"]: row for row in parsed.values()}
        for rank, zone in [(1, "歐冠區"), (5, "歐霸區"), (6, "歐會資格賽區"), (16, "升降級附加賽區"), (17, "降級區")]:
            self.assertEqual(BATCH["zone_gaps"](parsed, by_rank[rank], "ger.1")["tableZone"], zone)
        self.assertIsNotNone(BATCH["zone_gaps"](parsed, by_rank[16], "ger.1")["playoffGap"])

        ucl = table("uefa.champions")
        self.assertEqual(len(ucl), 36)
        for rank, zone in [(8, "直接晉級區"), (24, "淘汰賽附加賽區"), (25, "淘汰區")]:
            row = next(value for value in ucl.values() if value["rank"] == rank)
            gaps = BATCH["zone_gaps"](ucl, row, "uefa.champions")
            self.assertEqual(gaps["tableZone"], zone)
            self.assertIsNotNone(gaps["playoffGap"])
            self.assertIsNone(gaps["relegationGap"])
        leagues = {"eng.1": table("eng.1"), "ger.1": bundesliga}
        self.assertIn("132", ucl)
        self.assertEqual(BATCH["domestic_context"]("132", leagues),
                         {"league": "德甲", "rank": bundesliga["132"]["rank"]})
        self.assertIsNone(BATCH["domestic_context"]("unmatched", leagues))
        australian = table("aus.1")
        fifth = next(row for row in australian.values() if row["rank"] == 5)
        australian_gaps = BATCH["zone_gaps"](australian, fifth, "aus.1")
        self.assertEqual(australian_gaps["tableZone"], "季後賽區")
        self.assertIsNotNone(australian_gaps["playoffGap"])

    def test_dated_coach_record_only_counts_completed_current_league_before_kickoff(self):
        def row(person, start, end=None, rank="normal"):
            def snak(day):
                return {"snaktype": "value", "datavalue": {"value": {"time": f"+{day}T00:00:00Z", "precision": 11}}}
            return {"rank": rank, "mainsnak": {"datavalue": {"value": {"id": person}}},
                    "qualifiers": {"P580": [snak(start)], **({"P582": [snak(end)]} if end else {})}}

        statements = [row("Qold", "2025-08-01"), row("Qold", "2025-08-01", "2026-12-12"),
                      row("Qcoach", "2026-12-12", rank="preferred"), row("Qcoach", "2026-12-12"),
                      row("Qignored", "2026-12-26", rank="deprecated"), row("Qfuture", "2027-02-01")]
        names = {"Qold": "Old Coach", "Qcoach": "Current Coach", "Qfuture": "Future Coach"}
        tenures = [dict(tenure, name=names[tenure["id"]]) for tenure in coaches.parse_tenures({"claims": {"P286": statements}})]
        team = {"club": "Qclub", "tenures": tenures}
        def match(id, date, *, completed=True, season=2026, league="eng.1", home="360", score=(0, 0)):
            return dict(id=id, start=date + "T12:00:00Z", awayId="359", homeId=home, completed=completed,
                        season=season, league=league, awayScore=score[0], homeScore=score[1])
        fixture = match("now", "2027-01-02", completed=False)
        draw = match("draw", "2026-12-13")
        rows = [match("prior", "2026-12-10"), draw, match("future", "2027-01-03"),
                match("cup", "2026-12-29", league="eng.fa"), match("past-season", "2026-12-29", season=2025), fixture]
        result = BATCH["coach_pack"](team, fixture, {"id": "eng.1", "name": "英超", "espnSeasons": [2026]},
                                    "359", rows, {"draw": draw})
        self.assertEqual((result["name"], result["startDate"], result["previous"]),
                         ("Current Coach", "2026-12-12", "Old Coach"))
        self.assertEqual((result["games"], result["record"], result["venueGames"]), (1, "0 勝 1 和 0 敗", 1))
        self.assertIn("開賽前", result["scope"])

    def test_stale_previous_and_subsequent_tenure(self):
        current = {"id": "Q2", "name": "Current", "start": "2026-12-12", "end": None, "preferred": True}
        stale = {"id": "Q1", "name": "Stale", "start": "2024-10-01", "end": "2025-05-01", "preferred": False}
        team = {"club": "Qclub", "tenures": [stale, current]}
        self.assertEqual(coaches.coach_at(team, "2026-12-15"), (current, None))
        official = {"name": "Official", "previous": None, "startDate": "2026-11-28", "countFrom": "2026-11-28",
                    "verifiedOn": "2026-12-01", "source": "https://example.test/announcement"}
        self.assertEqual(coaches.coach_display(team, "2026-12-15", official)["name"], "Current")
        self.assertEqual(coaches.coach_display(team, "2026-12-02", official)["name"], "Official")

    def test_coach_source_failure_keeps_saved_data_and_stops_fetching(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "coaches.json"
            expected = {"359": {"checkedAt": "2025-01-01T00:00:00+00:00", "tenures": []}}
            path.write_text(json.dumps(expected))
            before = path.read_bytes()
            with patch.object(coaches, "entity_data", side_effect=HTTPError("test", 403, "denied", {}, None)) as fetch:
                self.assertEqual(coaches.refresh_coaches(path, {"359", "360"}), expected)
            self.assertEqual(fetch.call_count, 1)
            self.assertEqual(path.read_bytes(), before)

    def test_geocoding_uses_previous_venue_and_preserves_zero(self):
        origin = {"id": "10681", "address": {"city": "Paris", "country": "France"}}
        self.assertEqual(venue_city(origin), "Troyes")
        prior = [{"venueInfo": origin, "city": "Paris"}]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "coordinates.json"
            path.write_text(json.dumps({"FR/troyes": {"point": [48.3, 4.08]}}))
            resolver = VenueCoordinates(path, offline=True)
            self.assertEqual(BATCH["travel_pack"](origin, "Troyes", prior, resolver)["awayDistanceKm"], 0)
            self.assertIsNone(BATCH["travel_pack"](origin, "Troyes", [], resolver)["awayDistanceKm"])
            previous = BATCH["travel_pack"](origin, "Troyes", prior, resolver)["awayOriginCity"]
            self.assertEqual(previous, "Troyes")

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


    def test_weather_refresh_preserves_elevation_and_original_venue(self):
        enrich = WEATHER["enrich_football"]
        start = "2027-01-01T12:00Z"
        for fresh in (None, {"indoor": False, "tempC": 10, "elevationM": None, "hourUtc": "2027-01-01T12:00"}):
            with self.subTest(fresh=fresh), tempfile.TemporaryDirectory() as tmp:
                data = Path(tmp)
                folder = data / "football-v2" / "games"
                folder.mkdir(parents=True)
                path = folder / "eng.1-1.json"
                doc = {
                    "match": {"id": "1", "leagueId": "eng.1", "city": "London",
                              "scoreboard": {"start": start}, "travel": {"awayDistanceKm": 0, "elevationM": None}},
                    "weather": {"indoor": False, "tempC": 9, "elevationM": 0,
                                "hourUtc": "2027-01-01T12:00", "venue": "Original Stadium"},
                }
                path.write_text(json.dumps(doc))
                with patch.dict(enrich.__globals__, DATA=data, espn_venue=lambda *a: None,
                                weather_for=lambda *a: fresh), patch("builtins.print"):
                    enrich()
                result = json.loads(path.read_text())
                self.assertEqual(result["match"]["travel"]["elevationM"], 0)
                self.assertEqual(result["weather"]["venue"], "Original Stadium")
                self.assertEqual(result["weather"]["elevationM"], 0)

if __name__ == "__main__":
    unittest.main()
