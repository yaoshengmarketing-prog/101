#!/usr/bin/env python3
"""Unit tests for the winter-sports v2 batch freshness gate."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
SCRIPT = Path(__file__).resolve().parent / "v2-batch-freshness.py"
sys.path.insert(0, str(SCRIPT.parent))

import importlib.util

_SPEC = importlib.util.spec_from_file_location("v2_batch_freshness", SCRIPT)
gate = importlib.util.module_from_spec(_SPEC)
assert _SPEC.loader is not None
_SPEC.loader.exec_module(gate)

HUBS = gate.HUB_RELS


def write_hubs(root: Path, built_at: str, skip: str | None = None) -> None:
    for rel in HUBS:
        if rel == skip:
            continue
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"schema": 2, "builtAt": built_at}), encoding="utf-8")


class FreshnessGateTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.now = datetime(2026, 12, 23, 12, 0, tzinfo=timezone.utc)  # 20:00 Asia/Taipei

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_missing_file_runs(self) -> None:
        write_hubs(self.root, "2026-12-23T11:00:00Z", skip="hockey-v2/hub.json")
        decision, reasons = gate.decide(self.root, self.now, force=False)
        self.assertEqual(decision, "run")
        self.assertTrue(any("hockey-v2/hub.json 不存在" in row for row in reasons))

    def test_stale_taiwan_date_runs(self) -> None:
        # 2026-12-22 23:30 Taipei is only 0.5h before 2026-12-23 00:00 Taipei,
        # but the Taiwan calendar date is earlier, so the gate must rebuild.
        now = datetime(2026, 12, 22, 16, 0, tzinfo=timezone.utc)  # 2026-12-23 00:00 Taipei
        write_hubs(self.root, "2026-12-22T15:30:00Z")  # 2026-12-22 23:30 Taipei
        decision, reasons = gate.decide(self.root, now, force=False)
        self.assertEqual(decision, "run")
        self.assertTrue(any("較早的台灣日期" in row for row in reasons))

    def test_fresh_under_six_hours_skips(self) -> None:
        built = (self.now - timedelta(hours=5, minutes=59)).strftime("%Y-%m-%dT%H:%M:%SZ")
        write_hubs(self.root, built)
        decision, reasons = gate.decide(self.root, self.now, force=False)
        self.assertEqual(decision, "skip")
        self.assertEqual(reasons, [])

    def test_fresh_hub_with_overdue_scheduled_or_live_game_runs(self) -> None:
        for rel in HUBS:
            for status in ("scheduled", "live", "未開賽", "進行中"):
                with self.subTest(hub=rel, status=status):
                    write_hubs(self.root, "2026-12-23T11:45:00Z")
                    path = self.root / rel
                    payload = json.loads(path.read_text())
                    row = {"id": "test-game", "status": status, "taiwanDate": "2026/12/23"}
                    if rel.startswith("tennis"):
                        payload["tours"] = [{"games": [{**row, "taiwanTime": "2026/12/23 19:00"}]}]
                    elif rel.startswith("basketball"):
                        payload["leagues"] = [{"name": "CBA 中國職籃", "games": [{**row, "start": "2026-12-23T11:00:00Z"}]}]
                    else:
                        payload["leagues"] = [{"games": [{**row, "taiwanTime": "19:00"}]}]
                    path.write_text(json.dumps(payload), encoding="utf-8")
                    decision, reasons = gate.decide(self.root, self.now, force=False)
                    self.assertEqual(decision, "run")
                    self.assertTrue(any("test-game" in reason for reason in reasons))

    def test_fresh_hub_with_final_and_future_games_skips(self) -> None:
        write_hubs(self.root, "2026-12-23T11:45:00Z")
        path = self.root / HUBS[0]
        payload = json.loads(path.read_text())
        payload["leagues"] = [{"games": [
            {"status": "final", "taiwanDate": "2026/12/23", "taiwanTime": "19:00"},
            {"status": "scheduled", "taiwanDate": "2026/12/23", "taiwanTime": "21:00"},
        ]}]
        path.write_text(json.dumps(payload), encoding="utf-8")
        self.assertEqual(gate.decide(self.root, self.now, force=False), ("skip", []))

    def test_stale_over_six_hours_runs(self) -> None:
        built = (self.now - timedelta(hours=6, minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        write_hubs(self.root, built)
        decision, reasons = gate.decide(self.root, self.now, force=False)
        self.assertEqual(decision, "run")
        self.assertTrue(any("已超過 6 小時" in row for row in reasons))

    def test_force_v2_batch_runs_even_when_fresh(self) -> None:
        built = (self.now - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        write_hubs(self.root, built)
        decision, reasons = gate.decide(self.root, self.now, force=True)
        self.assertEqual(decision, "run")
        self.assertEqual(reasons, ["force_v2_batch=true"])

    def test_cli_skip_exits_zero(self) -> None:
        built = (self.now - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        write_hubs(self.root, built)
        env = os.environ.copy()
        env["PHASE1_DATA_DIR"] = str(self.root)
        env["V2_BATCH_NOW"] = self.now.strftime("%Y-%m-%dT%H:%M:%SZ")
        env["FORCE_V2_BATCH"] = "false"
        result = subprocess.run(
            [sys.executable, str(SCRIPT)],
            check=False,
            capture_output=True,
            text=True,
            env=env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "skip")

    def test_cli_force_runs(self) -> None:
        built = (self.now - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        write_hubs(self.root, built)
        env = os.environ.copy()
        env["PHASE1_DATA_DIR"] = str(self.root)
        env["V2_BATCH_NOW"] = self.now.strftime("%Y-%m-%dT%H:%M:%SZ")
        env["FORCE_V2_BATCH"] = "true"
        result = subprocess.run(
            [sys.executable, str(SCRIPT)],
            check=False,
            capture_output=True,
            text=True,
            env=env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "run")

    def test_full_publish_stages_new_analysis_pages_and_all_live_pages(self) -> None:
        fake_git = self.root / "git"
        fake_git.write_text(
            '#!/usr/bin/env bash\n'
            'case "$1" in\n'
            '  add) shift 2; printf "%s\\n" "$@" ;;\n'
            '  diff) [ "$*" = "diff --cached --quiet" ] ;;\n'
            '  *) exit 1 ;;\n'
            'esac\n',
            encoding="utf-8",
        )
        fake_git.chmod(0o755)
        result = subprocess.run(
            ["bash", str(SCRIPT.with_name("publish-phase1-data.sh"))],
            cwd=SCRIPT.parents[3],
            env={**os.environ, "COMMIT_PLAN": "full", "PATH": f"{self.root}:{os.environ['PATH']}"},
            check=True,
            capture_output=True,
            text=True,
        )
        staged = result.stdout.splitlines()
        new_leagues = ("laliga", "seriea", "bundesliga", "ligue1", "ucl")
        expected = [
            *(f"{key}-v2.html" for key in new_leagues),
            "live-scores.html",
            *(f"{key}-live-scores.html" for key in (
                "basketball", "football", "hockey", "tennis", "nba", "epl", *new_leagues, "nhl"
            )),
        ]
        for page in expected:
            with self.subTest(page=page):
                self.assertEqual(staged.count(f"preview/phase1/{page}"), 1)


if __name__ == "__main__":
    unittest.main()
