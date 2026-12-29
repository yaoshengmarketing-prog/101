#!/usr/bin/env python3
"""Offline regression checks for basketball batch retention and caching."""

import json
import runpy
import unittest
import urllib.error
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

batch = runpy.run_path(str(Path(__file__).with_name("build-basketball-v2-batch.py")))
scope = batch["build"].__globals__


class ResilienceTests(unittest.TestCase):
    def setUp(self):
        network = patch("urllib.request.urlopen", side_effect=AssertionError("Unexpected network request"))
        self.network = network.start()
        self.addCleanup(network.stop)

    def tearDown(self):
        self.network.assert_not_called()

    def test_unmapped_team_names_keep_source_spelling(self):
        names = batch["Names"]()
        self.assertEqual(names.ncaa_team({"id": "2920", "displayName": "Mobile Rams",
                                         "location": "Mobile", "name": "Rams"}), "Mobile Rams")
        self.assertEqual(names.euro_team("UNKNOWN", "Original Club"), "Original Club")
        self.assertEqual(names.easl_team("Original Club"), "Original Club")
        self.assertEqual(names.easl_team("Ryukyu Golden Kings"), "琉球黃金國王")

    def test_source_blocks_are_not_retried(self):
        for code in (403, 429):
            with self.subTest(code=code), patch("urllib.request.urlopen", side_effect=
                    urllib.error.HTTPError("https://example.test", code, "blocked", {}, None)) as request:
                with self.assertRaises(batch["SourceBlocked"]):
                    batch["fetch"]("https://example.test")
                request.assert_called_once()

    def test_challenge_response_never_enters_cache(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.headers = {}
        response.read.return_value = b"<html><title>Just a moment</title></html>"
        with TemporaryDirectory() as directory, patch("urllib.request.urlopen", return_value=response) as request:
            dest = Path(directory) / "summary.json"
            with self.assertRaises(batch["SourceBlocked"]):
                batch["fetch_json"]("https://example.test", dest)
            request.assert_called_once()
            self.assertFalse(dest.exists())

    def test_source_block_stops_queued_requests(self):
        request = MagicMock(side_effect=batch["SourceBlocked"]("blocked"))
        with self.assertRaises(batch["SourceBlocked"]):
            batch["map_pool"](list(range(8)), request, workers=1)
        request.assert_called_once_with(0)

    def test_failed_league_keeps_prior_hub_rows_and_files(self):
        league = batch["LEAGUES"][3]["name"]
        stamp = "2026-12-28T13:39:00Z"
        with TemporaryDirectory() as directory:
            out = Path(directory)
            hub = out / "hub.json"
            game = out / "games" / "cba-saved.json"
            row = {"id": "saved", "file": f"data/basketball-v2/games/{game.name}"}
            saved = {"builtAt": stamp, "leagues": [batch["league_status"](league, [row])]}
            batch["dump_json"](hub, saved)
            batch["dump_json"](game, {"existing": True})
            backup = game.read_bytes()

            def fail(_dates):
                raise TimeoutError("temporary failure")

            overrides = {
                "REPO_ROOT": out, "DATA": out, "OUT_DIR": out, "HUB_OUT": hub, "CACHE": out / "cache",
                "collect_nba": lambda dates: [],
                "nba_standings": lambda: ({}, {}, {}),
                "nba_cover_lines": dict, "daily_nba_lines": dict,
                "collect_ncaa": lambda dates: ([], {}),
                "fetch_json": lambda *args: {},
                "build_euroleague": lambda dates: [],
                "build_cba": fail,
                "build_easl": lambda dates: [],
                "publish_preview_pages": lambda: None,
            }
            with patch.dict(scope, overrides):
                batch["build"]()
            saved_again = next(group for group in json.loads(hub.read_bytes())["leagues"] if group["name"] == league)
            self.assertTrue(saved_again["refreshFailed"])
            self.assertEqual(saved_again["games"], [{**row, "updatedAt": stamp}])
            self.assertEqual(game.read_bytes(), backup)

            def blocked(_dates):
                raise batch["SourceBlocked"]("blocked")

            with patch.dict(scope, {**overrides, "build_cba": blocked}):
                batch["build"]()
            saved_again = next(group for group in batch["load_json"](hub)["leagues"] if group["name"] == league)
            self.assertEqual(saved_again["builtAt"], stamp)
            self.assertEqual(saved_again["games"], [{**row, "updatedAt": stamp}])
            self.assertEqual(game.read_bytes(), backup)

    def test_euroleague_block_does_not_stop_nba_or_ncaa(self):
        nba, ncaa, euro, *_ = batch["LEAGUES"]
        stamp = "2026-12-28T13:39:00Z"
        challenge = "來源回傳驗證頁 https://api-live.euroleague.net/"
        with TemporaryDirectory() as directory:
            out = Path(directory)
            hub = out / "hub.json"
            games = out / "games"
            euro_files = [games / "euroleague-saved.json", games / "euroleague-older.json"]
            euro_rows = [{"id": "saved", "file": f"data/basketball-v2/games/{euro_files[0].name}"}]
            old_league = batch["league_status"](euro["name"], euro_rows)
            batch["dump_json"](hub, {"builtAt": stamp, "leagues": [old_league]})
            for path in euro_files:
                batch["dump_json"](path, {"existing": path.name})
            old_files = {path: path.read_bytes() for path in euro_files}
            fresh = {
                league["id"]: [{"game": {
                    "leagueId": league["id"], "league": league["name"], "id": f"new-{league['id']}",
                    "taiwanDate": "2026/12/29", "taiwanTime": "2026/12/29 09:00",
                    "away": {"name": "Away"}, "home": {"name": "Home"},
                }}]
                for league in (nba, ncaa)
            }
            blocked = MagicMock(side_effect=batch["SourceBlocked"](challenge))
            output = StringIO()
            with patch.dict(scope, {
                "REPO_ROOT": out, "DATA": out, "OUT_DIR": out, "HUB_OUT": hub, "CACHE": out / "cache",
                "collect_nba": lambda dates: fresh["nba"],
                "nba_standings": lambda: ({}, {}, {}),
                "nba_cover_lines": dict, "daily_nba_lines": dict,
                "collect_ncaa": lambda dates: (fresh[ncaa["id"]], {}),
                "fetch_json": lambda *args: {},
                "build_espn_league": lambda league, games, **kwargs: games,
                "build_euroleague": blocked,
                "build_cba": lambda dates: [],
                "build_easl": lambda dates: [],
                "publish_preview_pages": lambda: None,
            }), redirect_stdout(output):
                batch["build"]()

            blocked.assert_called_once()
            leagues = {group["name"]: group for group in batch["load_json"](hub)["leagues"]}
            for league in (nba, ncaa):
                snaps = fresh[league["id"]]
                rows = [batch["hub_game_row"](snap) for snap in snaps]
                self.assertEqual(leagues[league["name"]]["games"], rows)
                for row, snap in zip(rows, snaps):
                    self.assertEqual(batch["load_json"](games / Path(row["file"]).name), snap)
            self.assertEqual(leagues[euro["name"]], {
                **old_league, "games": [{**row, "updatedAt": stamp} for row in euro_rows],
                "builtAt": stamp, "refreshFailed": True,
            })
            for path, content in old_files.items():
                self.assertEqual(path.read_bytes(), content)
            self.assertIn(f"{euro['name']} 更新失敗，沿用已保存資料（資料時間：{stamp}）：{challenge}", output.getvalue())

    def test_all_leagues_blocked_keeps_hub_unchanged(self):
        with TemporaryDirectory() as directory:
            out = Path(directory)
            hub = out / "hub.json"
            saved = {
                "builtAt": "2026-12-28T13:39:00Z",
                "leagues": [batch["league_status"](league["name"], []) for league in batch["LEAGUES"]],
            }
            batch["dump_json"](hub, saved)
            before = hub.read_bytes()
            blocked = MagicMock(side_effect=batch["SourceBlocked"]("blocked"))
            publish = MagicMock()
            output = StringIO()
            with patch.dict(scope, {
                "REPO_ROOT": out, "DATA": out, "OUT_DIR": out, "HUB_OUT": hub, "CACHE": out / "cache",
                "collect_nba": blocked,
                "collect_ncaa": lambda dates: ([], {}),
                "fetch_json": blocked,
                "build_euroleague": blocked,
                "build_cba": blocked,
                "build_easl": blocked,
                "publish_preview_pages": publish,
            }), redirect_stdout(output), self.assertRaisesRegex(RuntimeError, "所有籃球聯賽更新失敗"):
                batch["build"]()

            self.assertEqual(blocked.call_count, len(batch["LEAGUES"]))
            for league in batch["LEAGUES"]:
                self.assertIn(f"{league['name']} 更新失敗，沿用已保存資料（資料時間：{saved['builtAt']}）：blocked",
                              output.getvalue())
            self.assertEqual(hub.read_bytes(), before)
            publish.assert_not_called()

    def test_successful_refresh_keeps_referenced_games_and_retires_orphans(self):
        with TemporaryDirectory() as directory:
            repo = Path(directory)
            site = repo / "preview" / "phase1"
            data = site / "data"
            out = data / "basketball-v2"
            hub = out / "hub.json"
            games = out / "games"
            featured = {"leagueId": "nba", "id": "featured"}
            batch["dump_json"](data / "basketball-v2-preview.json", {"game": featured})
            (site / "basketball-v2-preview.html").write_text(
                '<link rel="canonical" href="basketball-v2-preview.html?league=nba&amp;game=401910184">',
                encoding="utf-8",
            )
            batch["dump_json"](repo / "shared.json", {
                "file": "/preview/phase1/data/basketball-v2/games/nba-shared.json",
                "href": "basketball-v2-preview.html?game=query&tab=box&league=nba#score",
            })
            retained = ["nba-featured.json", "nba-401910184.json", "nba-shared.json", "nba-query.json"]
            for filename in [*retained, "nba-orphan.json"]:
                batch["dump_json"](games / filename, {"existing": filename})

            league = batch["LEAGUES"][0]
            today = {"game": {
                "leagueId": "nba", "league": league["name"], "id": "today",
                "taiwanDate": "2026/12/29", "taiwanTime": "2026/12/29 09:00",
                "away": {"name": "Away"}, "home": {"name": "Home"},
            }}
            with patch.dict(scope, {
                "REPO_ROOT": repo, "DATA": data, "OUT_DIR": out, "HUB_OUT": hub, "CACHE": repo / "cache",
                "collect_nba": lambda dates: [today],
                "nba_standings": lambda: ({}, {}, {}),
                "nba_cover_lines": dict, "daily_nba_lines": dict,
                "collect_ncaa": lambda dates: ([], {}),
                "fetch_json": lambda *args: {},
                "build_espn_league": lambda league, games, **kwargs: games,
                "build_euroleague": lambda dates: [],
                "build_cba": lambda dates: [],
                "build_easl": lambda dates: [],
                "publish_preview_pages": lambda: None,
            }):
                batch["build"]()

            nba = batch["load_json"](hub)["leagues"][0]
            self.assertEqual(nba["status"], "有賽程")
            self.assertEqual([row["id"] for row in nba["games"]], ["today"])
            for filename in retained:
                self.assertEqual(batch["load_json"](games / filename), {"existing": filename})
            self.assertFalse((games / "nba-orphan.json").exists())

    def test_easl_reuses_only_complete_final_details(self):
        start = "2026-12-29T11:00Z"
        items = [{"id": gid, "start": start} for gid in ("final", "partial", "live", "scheduled")]
        competitors = [
            {"teamId": team, "isHome": team == "B", "score": "80"}
            for team in ("A", "B")
        ]
        fixtures = {
            "final": {"status": "CONFIRMED", "competitors": competitors},
            "partial": {"status": "CONFIRMED", "competitors": competitors},
            "live": {"status": "IN_PROGRESS", "competitors": competitors},
            "scheduled": {"status": "SCHEDULED", "competitors": [
                {**team, "score": None} for team in competitors
            ]},
        }
        period = [{"teamId": team, **{f"period_{i}": {"points": 20} for i in range(1, 5)}}
                  for team in ("A", "B")]
        teamstats = [{"entityId": team, "statistics": {"assists": 12}} for team in ("A", "B")]
        players = [{"entityId": team, "isPlayer": True, "personId": f"player-{team}",
                    "statistics": {"points": 80, "minutes": "22:00"}} for team in ("A", "B")]
        details = {"teamstats/by/period": period, "teamstats": teamstats, "boxscore": {"boxScore": players}}

        def response(path, dest):
            _, gid, *parts = path.split("/")
            if not parts:
                return fixtures[gid]
            part = "/".join(parts)
            if gid == "partial" and part == "boxscore":
                partial = {**players[1], "statistics": {"points": 50, "minutes": "22:00"}}
                return {"boxScore": [players[0], partial]}
            return details[part]

        with TemporaryDirectory() as directory:
            cache = Path(directory) / "final"
            api = MagicMock(side_effect=response)
            with patch.dict(scope, {"FINAL_BOX_CACHE": cache, "easl_api": api,
                                    "parse_easl_schedule": lambda: (items, "")}):
                cold = batch["build_easl"](["2026/12/29"])
                expected = {f"matches/{gid}/{part}" for gid in ("final", "partial", "live") for part in details}
                self.assertEqual({call.args[0] for call in api.call_args_list if call.args[0].count("/") > 1}, expected)
                self.assertEqual({path.name for path in (cache / "easl").glob("*.gz")}, {"final.json.gz"})
                api.reset_mock()
                warm = batch["build_easl"](["2026/12/29"])

        requested = {call.args[0] for call in api.call_args_list}
        self.assertEqual(requested, {f"matches/{item['id']}" for item in items}
                         | {f"matches/{gid}/{part}" for gid in ("partial", "live") for part in details})
        self.assertEqual(cold[0]["game"]["scoreboard"]["awayScore"], 80)
        self.assertEqual(cold[0]["game"]["scoreboard"]["periodScores"], [
            {"period": i, "away": 20, "home": 20} for i in range(1, 5)
        ])
        self.assertEqual([{**snap, "builtAt": None} for snap in cold], [{**snap, "builtAt": None} for snap in warm])

    def test_euroleague_uses_schedule_scores_for_older_seasons(self):
        def row(season, code, start):
            return {"played": True, "gameCode": code, "season": {"code": season}, "utcDate": start,
                    **{side: {"club": {"code": key, "name": key}, "score": 80,
                              "partials": {f"partials{i}": 20 for i in range(1, 5)}}
                       for side, key in (("road", "A"), ("local", "B"))}}

        start = "2026-12-29T11:00Z"
        seasons = {"E2025": [row("E2025", 1, "2025-12-28T11:00Z")],
                   "E2026": [row("E2026", 1, "2026-12-28T11:00Z"), row("E2026", 2, start)]}
        game = {"id": "E2026-2", "start": start, "awayKey": "A", "homeKey": "B",
                "awayName": "A", "homeName": "B", "status": "已結束"}
        complete = {side: {"total": {"fieldGoalsMadeTotal": 28, "fieldGoalsAttemptedTotal": 60},
                           "players": [{"stats": {"timePlayed": 1200, "points": 80}}]} for side in ("road", "local")}

        with TemporaryDirectory() as directory:
            api = MagicMock(side_effect=lambda url, dest: complete if dest.stem == "E2026-1" else {})
            cache = Path(directory) / "final"
            with patch.dict(scope, {"FINAL_BOX_CACHE": cache, "fetch_json": api,
                                    "collect_euroleague": lambda _: ([game], seasons)}):
                cold, = batch["build_euroleague"](["2026/12/29"])
                self.assertEqual({call.args[1].stem for call in api.call_args_list}, {"E2026-1", "E2026-2"})
                self.assertEqual({path.name for path in (cache / "euroleague").glob("*.gz")}, {"E2026-1.json.gz"})
                api.reset_mock()
                warm, = batch["build_euroleague"](["2026/12/29"])

        self.assertEqual([call.args[1].stem for call in api.call_args_list], ["E2026-2"])
        self.assertEqual([game["id"] for game in cold["h2h"]], ["E2026-1", "E2025-1"])
        self.assertEqual(cold["h2h"][1]["awayPeriods"], [20, 20, 20, 20])
        self.assertEqual({**cold, "builtAt": None}, {**warm, "builtAt": None})


if __name__ == "__main__":
    unittest.main()
