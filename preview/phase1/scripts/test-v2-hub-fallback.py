#!/usr/bin/env python3
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import v2_hub_fallback as fallback

HERE = Path(__file__).resolve().parent
BATCH_SPEC = importlib.util.spec_from_file_location("tennis_batch", HERE / "build-tennis-v2-batch.py")
batch = importlib.util.module_from_spec(BATCH_SPEC)
BATCH_SPEC.loader.exec_module(batch)


class FallbackTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name)
        patcher = patch.object(fallback, "DATA", self.data)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, path, payload):
        fallback.dump_json(self.data / path, payload)

    def read(self, path):
        return fallback.load_json(self.data / path)

    def test_schedule_advances_with_saved_scores_and_skips_unchanged_files(self):
        source = fallback.load_json(HERE / "fixtures/hockey-preview.sample.json")
        game = next(row for row in source["games"] if row["status"] == "final")
        away, home = game["score"]
        final = {"id": game["id"].removeprefix("nhl-"), "leagueId": "nhl",
                 "status": "已結束", "awayScore": away, "homeScore": home, "finish": "延長賽"}
        nhl = {**game, "status": "live", "score": None}
        nba = {"id": "401910201", "status": "scheduled", "score": None}
        self.write("hockey.json", {"games": [nhl]})
        self.write("today.json", {"leagues": [{"id": "nba", "games": [nba]}]})
        self.write("hockey-v2/hub.json", {"leagues": [{"games": [final]}]})
        self.write("basketball-v2/hub.json", {"upcoming": [
            {"id": nba["id"], "leagueId": "nba", "status": "已結束"},
            {"id": nba["id"], "leagueId": "nba", "status": "進行中"},
        ]})

        fallback.sync_schedule_status()
        self.assertEqual(self.read("hockey.json")["games"], [game])
        self.assertEqual(self.read("today.json")["leagues"][0]["games"], [{**nba, "status": "live"}])
        self.write("hockey-v2/hub.json", {"upcoming": [{**final, "status": "進行中"}]})
        with patch.object(fallback, "dump_json") as dump:
            fallback.sync_schedule_status()
            dump.assert_not_called()

        incomplete = {**nhl, "hockey": {**nhl["hockey"], "score": None}}
        self.write("hockey.json", {"games": [incomplete]})
        self.write("hockey-v2/hub.json", {"upcoming": [final]})
        fallback.sync_schedule_status()
        self.assertEqual(self.read("hockey.json")["games"], [incomplete])

    def test_schedule_sync_updates_daily_archive_and_offline_script(self):
        import json
        import subprocess
        nba = {"id": "401910201", "status": "scheduled", "score": None, "note": "<test>", "value": 1.0}
        today = {"date": "2027-01-02", "leagues": [{"id": "nba", "games": [nba]}]}
        self.write("today.json", today)
        self.write("daily/2027-01-02.json", today)
        script = self.data / "today.js"
        initial = "window.__PHASE1__=" + json.dumps(today, ensure_ascii=False) + ";" + "\n"
        script.write_text(initial, encoding="utf-8")
        self.write("basketball-v2/hub.json", {"upcoming": [
            {"id": nba["id"], "leagueId": "nba", "status": "已結束", "awayScore": 100, "homeScore": 98}
        ]})
        fallback.sync_schedule_status()
        updated = self.read("today.json")
        self.assertEqual(updated["leagues"][0]["games"][0]["status"], "final")
        self.assertEqual(self.read("daily/2027-01-02.json"), updated)
        expected = subprocess.check_output(["node", "-e",
            "const v=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));"
            "process.stdout.write('window.__PHASE1__='+JSON.stringify(v).replaceAll('<',String.fromCharCode(92)+'u003c')+';'+String.fromCharCode(10))",
            str(self.data / "today.json")])
        self.assertEqual(script.read_bytes(), expected)

        self.write("daily/2027-01-02.json", today)
        script.write_text(initial, encoding="utf-8")
        fallback.sync_schedule_status()
        self.assertEqual(self.read("daily/2027-01-02.json"), updated)
        self.assertEqual(script.read_bytes(), expected)

    def test_empty_tennis_games_use_existing_then_weekly_rankings(self):
        saved = fallback.load_json(HERE.parent / "data/tennis-v2/rankings.json")
        (self.data / "tennis-v2/games").mkdir(parents=True)
        self.write("tennis-v2/rankings.json", saved)
        for existing in (True, False):
            with self.subTest(existing=existing):
                tours = [{"id": tour, "games": [], "rankings": saved[tour][8:16] if existing else []}
                         for tour in ("atp", "wta")]
                self.write("tennis-v2/hub.json", {"tours": tours})
                fallback.enrich_tennis()
                for tour in self.read("tennis-v2/hub.json")["tours"]:
                    expected = saved[tour["id"]][8:16] if existing else saved[tour["id"]][:8]
                    self.assertEqual(tour["rankings"], expected)

    def test_featured_tennis_game_does_not_shrink_rankings(self):
        saved = fallback.load_json(HERE.parent / "data/tennis-v2/rankings.json")
        self.write("tennis-v2/rankings.json", saved)
        self.write("tennis-v2-preview.json", {
            "match": {"tourId": "wta", "id": "featured"},
            "jia": {"name": "高芙", "rank": 4},
            "yi": {"name": "普汀塞娃", "rank": 61},
        })

        for existing in (saved["wta"][8:16], []):
            with self.subTest(existing=bool(existing)):
                self.write("tennis-v2/hub.json", {"tours": [
                    {"id": "wta", "games": [], "rankings": existing},
                ]})
                self.assertEqual(fallback.main(), 0)
                self.assertEqual(len(fallback.tennis_rankings()["wta"]), 2)
                tour = self.read("tennis-v2/hub.json")["tours"][0]
                self.assertEqual(tour["rankings"], existing or saved["wta"][:8])

    def test_total_tennis_build_failure_preserves_games_and_upcoming(self):
        out = self.data / "tennis-v2"
        games = out / "games"
        hub = out / "hub.json"
        saved = HERE.parent / "data/tennis-v2-preview.json"
        spec = batch.featured_spec()
        game = games / f"{spec['tour']}-{spec['id']}.json"
        prior_hub = {"upcoming": [batch.hub_row(spec, "即將開打")]}
        self.write("tennis-v2/hub.json", prior_hub)
        games.mkdir()
        contents = saved.read_bytes()
        game.write_bytes(contents)
        previous_hub = hub.read_bytes()
        with patch.multiple(batch, CACHE=self.data / "cache", OUT_DIR=out, GAMES_DIR=games,
                            HUB_OUT=hub, PREVIEW_OUT=self.data / "tennis-v2-preview.json"), \
             patch.object(batch, "discover_espn", return_value=[]), \
             patch.object(batch, "discover_united_cup", return_value=[]), \
             patch.object(batch, "build_one", side_effect=RuntimeError("503")) as build:
            self.assertEqual(batch.main(), 0)
            build.assert_called()
        self.assertEqual(game.read_bytes(), contents)
        self.assertEqual(hub.read_bytes(), previous_hub)


if __name__ == "__main__":
    unittest.main()
