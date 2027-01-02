#!/usr/bin/env python3
import io
import json
import os
import runpy
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

import football_espn_state as state

SCRIPTS = Path(__file__).resolve().parent
URL = "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=20270102"


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


def refusal(code, retry=None):
    headers = Message()
    if retry is not None:
        headers["Retry-After"] = str(retry)
    return HTTPError(URL, code, "refused", headers, None)


class FootballEspnTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.g = runpy.run_path(str(SCRIPTS / "build-football-v2-batch.py"))["fetch"].__globals__
        self.g["ESPN_REQUEST_INTERVAL"] = 0
        self.sleeps = []
        self.sleep_patch = patch.object(self.g["time"], "sleep", side_effect=self.sleeps.append)
        self.sleep_patch.start()
        self.print_patch = patch("builtins.print")
        self.print_patch.start()

    def tearDown(self):
        self.print_patch.stop()
        self.sleep_patch.stop()
        self.tmp.cleanup()

    def test_403_and_429_back_off_then_retry_same_identity(self):
        for code in (403, 429):
            self.g["ESPN_BACKOFF"].update(active=False, cycles=0, generation=0, laterDelay=0)
            self.g["ESPN_REQUEST_INTERVAL"] = 0
            self.sleeps.clear()
            agents = []
            responses = [refusal(code, 45), Response(b'{"events":[]}')]

            def open_url(req, timeout):
                agents.append(req.get_header("User-agent"))
                value = responses.pop(0)
                if isinstance(value, Exception):
                    raise value
                return value

            with patch.object(self.g["urllib"].request, "urlopen", side_effect=open_url):
                self.assertEqual(self.g["fetch"](URL), b'{"events":[]}')
            self.assertEqual(self.sleeps, [45.0])
            self.assertEqual(agents, [self.g["UA"], self.g["UA"]])
            self.assertFalse(self.g["ESPN_STOPPED"].is_set())

    def test_exhausted_retries_stop_only_current_run_and_next_run_fetches(self):
        with patch.object(self.g["urllib"].request, "urlopen", side_effect=lambda *a, **k: (_ for _ in ()).throw(refusal(403))) as opened:
            with self.assertRaises(RuntimeError):
                self.g["fetch"](URL)
            self.assertEqual(opened.call_count, 3)
        self.assertEqual(self.sleeps, [30.0, 60.0])
        self.assertTrue(self.g["ESPN_STOPPED"].is_set())

        data = self.root / "data"
        health = data / "football-v2" / "espn-health.json"
        now = datetime(2027, 1, 2, tzinfo=timezone.utc)
        state.record(True, {}, refreshed=34, path=health, now=now)
        state.record(False, {}, error="403", path=health, now=now + timedelta(minutes=1))
        self.assertFalse(state.football_retry_due(data, now + timedelta(minutes=30)))
        self.assertTrue(state.football_retry_due(data, now + timedelta(minutes=31)))
        self.assertEqual(state.check(data, now + timedelta(minutes=31)), 0)
        state.record(False, {}, error="403", path=health, now=now + timedelta(minutes=31))
        self.assertEqual(state.check(data, now + timedelta(minutes=32)), 1)

        next_run = runpy.run_path(str(SCRIPTS / "build-football-v2-batch.py"))["fetch"].__globals__
        next_run["ESPN_REQUEST_INTERVAL"] = 0
        calls = []

        def build():
            calls.append(next_run["fetch"](URL))
            next_run["RUN_RESULT"].update(refreshedGames=34, expectedGames=34, complete=True)

        next_run["build"] = build
        original = state.record

        def record(*args, **kwargs):
            kwargs["path"] = health
            return original(*args, **kwargs)

        with patch.object(next_run["urllib"].request, "urlopen", side_effect=lambda *a, **k: Response(b'{"events":[1]}')), \
             patch.object(state, "record", side_effect=record):
            next_run["run"]()
        self.assertEqual(calls, [b'{"events":[1]}'])
        saved = json.loads(health.read_text())
        self.assertEqual(saved["status"], "ok")
        self.assertEqual(saved["consecutiveFailures"], 0)
        self.assertEqual(saved["refreshedGames"], 34)
        self.assertFalse(state.football_retry_due(data, now + timedelta(days=1)))

    def test_long_retry_after_defers_to_later_run(self):
        with patch.object(self.g["urllib"].request, "urlopen", side_effect=refusal(429, 3600)) as opened:
            with self.assertRaises(RuntimeError):
                self.g["fetch"](URL)
            self.assertEqual(opened.call_count, 1)
        self.assertEqual(self.sleeps, [])
        self.assertEqual(self.g["ESPN_BACKOFF"]["laterDelay"], 3600)
        now = datetime(2027, 1, 2, tzinfo=timezone.utc)
        health = state.record(False, {}, path=self.root / "h.json", now=now, retry_delay=3600)
        self.assertEqual(health["nextRetryAt"], state.iso(now + timedelta(hours=1)))

    def test_captcha_is_not_retried_in_same_run(self):
        with patch.object(self.g["urllib"].request, "urlopen", side_effect=lambda *a, **k: Response(b"<html>captcha</html>")) as opened:
            with self.assertRaises(RuntimeError):
                self.g["fetch"](URL)
            self.assertEqual(opened.call_count, 1)
        self.assertTrue(self.g["ESPN_STOPPED"].is_set())

    def test_persistent_cache_only_keeps_settled_history(self):
        cache = self.root / "cache"
        store = self.root / "store"
        now = datetime(2027, 1, 2, tzinfo=timezone.utc)

        def put(rel, payload):
            p = cache / "espn" / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(payload))
            os.utime(p, (now.timestamp(), now.timestamp()))

        def summary(day, completed):
            return {"header": {"competitions": [{"date": day, "status": {"type": {"completed": completed}}}]},
                    "rosters": [{"players": [1]}], "commentary": ["unused"]}

        put("eng.1/summary/1.json", summary("2026-12-01T12:00Z", True))
        put("eng.1/summary/2.json", summary("2027-01-01T12:00Z", True))
        put("eng.1/summary/3.json", summary("2027-01-03T12:00Z", False))
        put("eng.1/sched/1-2026.json", {"events": []})
        put("eng.1/sched/1-2025.json", {"events": []})
        put("scoreboard-eng.1-20270102.json", {"events": []})
        put("standings-eng.1.json", {})
        # 1/1 12:00 開賽的比賽到 1/2 已超過開賽後 8 小時，視為穩定；未完賽的不保存。
        self.assertEqual(state.save(cache, store, now), 3)

        target = self.root / "next"
        self.assertEqual(state.restore(target, store, now + timedelta(hours=6)), 3)
        restored = sorted(str(p.relative_to(target / "espn")) for p in target.rglob("*.json"))
        self.assertEqual(restored, ["eng.1/sched/1-2025.json", "eng.1/summary/1.json", "eng.1/summary/2.json"])
        old = json.loads((target / "eng.1/summary/1.json").read_text() if (target / "eng.1/summary/1.json").exists()
                         else (target / "espn/eng.1/summary/1.json").read_text())
        self.assertEqual(old["rosters"], [{"players": [1]}])
        self.assertEqual(state.save(target, store, now + timedelta(hours=6)), 3)
        self.assertEqual(state.restore(self.root / "later", store, now + timedelta(days=31)), 0)


if __name__ == "__main__":
    unittest.main()
