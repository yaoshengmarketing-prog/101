#!/usr/bin/env python3
"""跨次保存慢變資料、記分板更新與 ESPN 請求預算的離線測試。"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import espn_persist  # noqa: E402


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


check_espn_budget = load_module("check_espn_budget", "check-espn-budget.py")


class PersistTests(unittest.TestCase):
    def test_roundtrip_and_expiry(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            espn_persist.save(store, "a/sched-1-2027", {"events": [1]})
            self.assertEqual(espn_persist.load(store, "a/sched-1-2027", None)[0], {"events": [1]})
            self.assertIsNone(espn_persist.load(store, "a/sched-1-2027", 10, now=time.time() + 60))
            self.assertIsNone(espn_persist.load(store, "missing", None))
            self.assertIsNone(espn_persist.load(None, "a", None))

    def test_basketball_overlay_updates_finished_game(self):
        bb = load_module("bb_batch_t117", "build-basketball-v2-batch.py")
        schedule = {"team": {"id": "5"}, "events": [
            {"id": "1", "date": "2027-01-01T00:00Z", "competitions": [{"status": {"type": {"completed": False}},
             "competitors": [{"team": {"id": "5"}}, {"team": {"id": "6"}}]}]},
        ]}
        events = {
            "1": {"id": "1", "date": "2027-01-01T00:00Z", "competitions": [{"status": {"type": {"completed": True}},
                   "competitors": [{"team": {"id": "5"}}, {"team": {"id": "6"}}]}]},
            "2": {"id": "2", "date": "2027-01-02T00:00Z", "competitions": [{"competitors": [
                   {"team": {"id": "5"}}, {"team": {"id": "7"}}]}]},
            "3": {"id": "3", "date": "2027-01-02T00:00Z", "competitions": [{"competitors": [
                   {"team": {"id": "8"}}, {"team": {"id": "7"}}]}]},
        }
        out = bb.overlay_scoreboard(schedule, events, time.time())
        ids = [e["id"] for e in out["events"]]
        self.assertEqual(sorted(ids), ["1", "2"])
        first = next(e for e in out["events"] if e["id"] == "1")
        self.assertTrue(first["competitions"][0]["status"]["type"]["completed"])

    def test_basketball_persists_overlay_and_finds_missed_dates(self):
        bb = load_module("bb_batch_t117_gap", "build-basketball-v2-batch.py")
        from datetime import datetime, timezone
        fetched = datetime(2027, 1, 1, 0, 0, tzinfo=timezone.utc).timestamp()
        pending = {"id": "1", "date": "2027-01-02T01:00Z", "competitions": [
            {"status": {"type": {"completed": False, "name": "STATUS_SCHEDULED"}}, "competitors": []}]}
        final = {"id": "1", "date": "2027-01-02T01:00Z", "competitions": [
            {"status": {"type": {"completed": True, "name": "STATUS_FINAL"}}, "competitors": []}]}
        postponed = {"id": "2", "date": "2027-01-02T01:00Z", "competitions": [
            {"status": {"type": {"completed": False, "name": "STATUS_POSTPONED"}}, "competitors": []}]}
        schedule = {"team": {"id": "5"}, "events": [pending, postponed]}
        later = fetched + 2 * 86400
        self.assertEqual(bb.unresolved_scoreboard_dates(schedule, {}, fetched, now=later), {"20270101"})
        updated = bb.overlay_scoreboard(schedule, {"1": final}, fetched)
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            espn_persist.save(store, "sched", schedule, fetched_at=fetched)
            espn_persist.save(store, "sched", updated, fetched_at=fetched)
            saved, stamp = espn_persist.load(store, "sched", 3 * 86400, now=later)
            self.assertEqual(stamp, fetched)
            self.assertTrue(saved["events"][0]["competitions"][0]["status"]["type"]["completed"])
            self.assertEqual(bb.unresolved_scoreboard_dates(saved, {}, fetched, now=later), set())

    def test_football_overlay_ignores_other_teams(self):
        fb = load_module("fb_batch_t117", "build-football-v2-batch.py")
        fb.FOOTBALL_SCOREBOARD_EVENTS.clear()
        fb.remember_football_scoreboard("eng.1", {"events": [
            {"id": "9", "date": "2027-01-02T15:00Z", "competitions": [{"competitors": [
                {"team": {"id": "1"}}, {"team": {"id": "2"}}]}]},
        ]})
        schedule = {"team": {"id": "3"}, "events": []}
        self.assertEqual(fb.overlay_football_scoreboard(schedule, "eng.1", time.time()), schedule)


class BudgetTests(unittest.TestCase):
    def write(self, tmp, batches):
        path = Path(tmp) / "stats.json"
        path.write_text(json.dumps({"batches": batches}), encoding="utf-8")
        return path

    def test_within_budget_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self.write(tmp, {"basketball": {"espnRequests": 40}, "football": {"espnRequests": 150}})
            self.assertEqual(check_espn_budget.check(path), 0)

    def test_cold_start_is_bounded_and_warm_run_is_strict(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self.write(tmp, {"basketball": {"espnRequests": 981, "coldStart": True},
                                    "football": {"espnRequests": 1011, "coldStart": True}})
            self.assertEqual(check_espn_budget.check(path), 0)
            path = self.write(tmp, {"basketball": {"espnRequests": 981, "coldStart": False}})
            self.assertEqual(check_espn_budget.check(path), 1)
            path = self.write(tmp, {"basketball": {"espnRequests": 1501, "coldStart": True}})
            self.assertEqual(check_espn_budget.check(path), 1)

    def test_expired_schedules_refresh_in_small_groups(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            espn_persist._REFRESH_USED.clear()
            old = time.time() - 4 * 86400
            for i in range(5):
                espn_persist.save(store, f"s{i}", {"events": [i]}, fetched_at=old)
            previous = espn_persist.REFRESH_LIMIT
            espn_persist.REFRESH_LIMIT = 2
            try:
                rows = [espn_persist.load_schedule("test", store, f"s{i}", 3 * 86400) for i in range(5)]
            finally:
                espn_persist.REFRESH_LIMIT = previous
                espn_persist._REFRESH_USED.clear()
            self.assertEqual(sum(row is None for row in rows), 2)
            self.assertEqual(sum(row is not None for row in rows), 3)

    def test_over_budget_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self.write(tmp, {"basketball": {"espnRequests": 981}})
            self.assertEqual(check_espn_budget.check(path), 1)


class FallbackTests(unittest.TestCase):
    def test_openliga_mapping_and_score(self):
        fb = load_module("fb_fallback_t117", "football_fallback.py")
        rows = fb.index_matches([{
            "team1": {"teamName": "FC Bayern München"}, "team2": {"teamName": "Borussia Dortmund"},
            "matchDateTimeUTC": "2027-01-02T17:30:00Z", "matchIsFinished": True,
            "matchResults": [{"resultTypeID": 2, "resultOrderID": 2, "pointsTeam1": 2, "pointsTeam2": 1}],
        }])
        self.assertEqual(rows[0]["home"], "132")
        self.assertEqual(rows[0]["away"], "124")
        self.assertEqual(rows[0]["score"], (2, 1))


if __name__ == "__main__":
    unittest.main()
