#!/usr/bin/env python3
"""足球 ESPN 跨次快取、稍後重試與健康檢查。暫存只包含已穩定的歷史資料。"""
from __future__ import annotations

import gzip
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
HEALTH = DATA / "football-v2" / "espn-health.json"
CACHE = Path(os.environ.get("FOOTBALL_V2_BATCH_CACHE", "/tmp/football-v2-batch"))
STOP_MARKER = Path(os.environ.get("FOOTBALL_V2_ESPN_STOP_MARKER", "/tmp/football-v2-espn-stopped"))
SUMMARY_KEYS = (
    "boxscore", "format", "gameInfo", "header", "injuries", "keyEvents",
    "odds", "pickcenter", "rosters", "seasonseries",
)
RETRY_AFTER_FALLBACK = timedelta(minutes=30)
PERSISTENT_FAILURES = 2


def now_utc():
    override = os.environ.get("V2_BATCH_NOW")
    if override:
        value = datetime.fromisoformat(override.replace("Z", "+00:00"))
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc)


def iso(value):
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse(value):
    if not value:
        return None
    try:
        result = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return result if result.tzinfo else result.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {} if default is None else default


def write_json(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def persistent_dir():
    raw = os.environ.get("FOOTBALL_V2_PERSISTENT_CACHE")
    return Path(raw) if raw else None


def eligible(relative, payload, fetched_at, now):
    """只跨次保存開賽 8 小時後才抓、已完賽的明細，以及已結束球季的賽程（最多保存七天）。"""
    parts = Path(relative).parts
    if not isinstance(payload, dict) or len(parts) != 4 or parts[0] != "espn":
        return False
    age = now.timestamp() - fetched_at
    if age < -300:
        return False
    if parts[2] == "summary":
        try:
            comp = payload["header"]["competitions"][0]
            status = comp["status"]["type"]
            start = parse(comp.get("date"))
        except (KeyError, IndexError, TypeError):
            return False
        if not start or not status.get("completed"):
            return False
        # 完賽後約 2 小時內比賽結束，再開賽 8 小時後（結束後 6 小時以上）明細視為穩定，之後不再重抓。
        settled = start + timedelta(hours=8)
        return fetched_at >= settled.timestamp() and age <= 30 * 86400
    if parts[2] == "sched":
        match = re.fullmatch(r"\d+-(\d{4})(?:-fixtures)?\.json", parts[3])
        return bool(match and int(match.group(1)) < 2026 and age <= 7 * 86400)
    return False


def restore(cache=CACHE, store=None, now=None):
    store = store or persistent_dir()
    if not store or not Path(store).exists():
        return 0
    now = now or now_utc()
    count = 0
    for src in Path(store).glob("espn/*/*/*.gz"):
        rel = src.relative_to(store).with_suffix("")
        dest = Path(cache) / rel
        try:
            with gzip.open(src, "rb") as fh:
                body = fh.read()
            payload = json.loads(body)
            fetched_at = src.stat().st_mtime
            if not eligible(rel, payload, fetched_at, now):
                src.unlink(missing_ok=True)
                continue
            if not dest.exists():
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(body)
                os.utime(dest, (fetched_at, fetched_at))
                count += 1
        except (OSError, ValueError, EOFError):
            src.unlink(missing_ok=True)
    return count


def save(cache=CACHE, store=None, now=None):
    store = store or persistent_dir()
    if not store:
        return 0
    now = now or now_utc()
    store = Path(store)
    count = 0
    for kind in ("summary", "sched"):
        for src in (Path(cache) / "espn").glob(f"*/{kind}/*.json"):
            rel = src.relative_to(cache)
            dest = store / (str(rel) + ".gz")
            try:
                fetched_at = src.stat().st_mtime
                if now.timestamp() - fetched_at > 30 * 86400:
                    continue
                if dest.exists() and abs(dest.stat().st_mtime - fetched_at) < 0.01:
                    count += 1
                    continue
                payload = json.loads(src.read_bytes())
                if not eligible(rel, payload, fetched_at, now):
                    continue
                if kind == "summary":
                    payload = {key: payload[key] for key in SUMMARY_KEYS if key in payload}
                body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_suffix(".tmp")
                tmp.write_bytes(gzip.compress(body, compresslevel=1))
                tmp.replace(dest)
                os.utime(dest, (fetched_at, fetched_at))
                count += 1
            except (OSError, ValueError):
                continue
    for src in store.glob("espn/*/*/*.gz"):
        try:
            if now.timestamp() - src.stat().st_mtime > 30 * 86400:
                src.unlink()
        except OSError:
            pass
    return count


def record(success, stats, refreshed=0, error=None, retry_delay=None, path=None, now=None):
    path = Path(path or HEALTH)
    now = now or now_utc()
    previous = read_json(path)
    failures = 0 if success else int(previous.get("consecutiveFailures") or 0) + 1
    delay = max(RETRY_AFTER_FALLBACK, timedelta(seconds=retry_delay or 0))
    payload = {
        "status": "ok" if success else ("persistent_failure" if failures >= PERSISTENT_FAILURES else "degraded"),
        "lastAttemptAt": iso(now),
        "lastSuccessAt": iso(now) if success else previous.get("lastSuccessAt"),
        "consecutiveFailures": failures,
        "refreshedGames": refreshed if success else 0,
        "requests": dict(stats),
        "error": str(error)[:500] if error else None,
        "nextRetryAt": None if success else iso(now + delay),
    }
    write_json(path, payload)
    return payload


def football_retry_due(data=DATA, now=None):
    health = read_json(Path(data) / "football-v2" / "espn-health.json")
    if not health or health.get("status") == "ok":
        return False
    due = parse(health.get("nextRetryAt"))
    return due is None or (now or now_utc()) >= due


def check(data=DATA, now=None):
    now = now or now_utc()
    health = read_json(Path(data) / "football-v2" / "espn-health.json")
    if not health:
        print("::warning::足球 ESPN 健康紀錄尚不存在")
        return 0
    failures = int(health.get("consecutiveFailures") or 0)
    last_success = parse(health.get("lastSuccessAt"))
    message = (
        f"足球 ESPN：{health.get('status')}；連續未更新 {failures} 次；"
        f"本次重新抓取 {health.get('refreshedGames', 0)} 場；"
        f"最近成功 {health.get('lastSuccessAt') or '尚無紀錄'}"
    )
    print(message)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(message + "\n\n")
    if failures >= PERSISTENT_FAILURES or (failures and last_success and now - last_success > timedelta(hours=12)):
        print(f"::error::足球 ESPN 持續無法更新，已保留資料；{health.get('error') or ''}")
        return 1
    if failures:
        print(f"::warning::足球本次僅保留已存資料，{health.get('nextRetryAt')} 後的排程會重新抓取 ESPN")
    return 0


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else "check"
    if command == "restore":
        STOP_MARKER.unlink(missing_ok=True)
        print("還原足球歷史快取", restore())
    elif command == "save":
        print("保存足球歷史快取", save())
    elif command == "check":
        return check()
    else:
        raise SystemExit(f"unknown command {command}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
