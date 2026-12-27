#!/usr/bin/env python3
"""Decide whether the four winter-sports v2 daily batches should run.

Prints ``run`` or ``skip`` and always exits 0 so 15-minute workflow runs stay fast
when the hubs are already fresh.
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

TAIPEI = ZoneInfo("Asia/Taipei")
MAX_AGE = timedelta(hours=6)
HUB_RELS = (
    "basketball-v2/hub.json",
    "football-v2/hub.json",
    "hockey-v2/hub.json",
    "tennis-v2/hub.json",
)


def truthy(value: str | None) -> bool:
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


def default_data_dir() -> Path:
    override = os.environ.get("PHASE1_DATA_DIR")
    if override:
        return Path(override)
    return Path(__file__).resolve().parents[1] / "data"


def parse_now(raw: str | None = None) -> datetime:
    text = raw if raw is not None else os.environ.get("V2_BATCH_NOW")
    if not text:
        return datetime.now(timezone.utc)
    stamp = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp


def parse_built_at(payload) -> datetime | None:
    if not isinstance(payload, dict):
        return None
    raw = payload.get("builtAt")
    if not raw:
        return None
    try:
        stamp = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except ValueError:
        return None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp


def game_kickoff(game: dict) -> datetime | None:
    raw = game.get("start") or game.get("kickoff")
    if raw:
        try:
            stamp = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            return stamp if stamp.tzinfo else stamp.replace(tzinfo=TAIPEI)
        except ValueError:
            pass
    date = re.fullmatch(r"(\d{4})[/-](\d{1,2})[/-](\d{1,2})", str(game.get("taiwanDate") or ""))
    time = re.search(r"(?:^|\s)(\d{1,2}):(\d{2})(?::(\d{2}))?$", str(game.get("taiwanTime") or ""))
    if date and time:
        try:
            return datetime(*(int(part or 0) for part in (*date.groups(), *time.groups())), tzinfo=TAIPEI)
        except ValueError:
            pass
    return None


def overdue_game(payload: dict, now: datetime) -> dict | None:
    groups = [*(payload.get("leagues") or []), *(payload.get("tours") or [])]
    games = [game for group in groups for game in group.get("games") or []]
    games.extend(payload.get("upcoming") or [])
    pending = {"scheduled", "pre", "live", "in", "未開賽", "即將開打", "進行中", "比賽中"}
    for game in games:
        if str(game.get("status") or "").strip().lower() not in pending:
            continue
        start = game_kickoff(game)
        if start and start.astimezone(TAIPEI).date() == now.date() and start <= now:
            return game
    return None


def hub_stale_reason(path: Path, now: datetime) -> str | None:
    if not path.exists():
        return f"{path.as_posix()} 不存在"
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return f"{path.as_posix()} 無法讀取"
    built = parse_built_at(payload)
    if built is None:
        return f"{path.as_posix()} 缺少有效 builtAt"
    now_tw = now.astimezone(TAIPEI)
    built_tw = built.astimezone(TAIPEI)
    if built_tw.date() < now_tw.date():
        return f"{path.as_posix()} 仍是較早的台灣日期 {built_tw.date().isoformat()}"
    game = overdue_game(payload, now_tw)
    if game:
        return f"{path.as_posix()} 場次 {game.get('id', '')} 已到開賽時間，狀態仍為 {game['status']}"
    age = now - built
    if age > MAX_AGE:
        hours = age.total_seconds() / 3600
        return f"{path.as_posix()} 已超過 6 小時（{hours:.1f}h）"
    return None


def decide(
    data_dir: Path | None = None,
    now: datetime | None = None,
    force: bool | None = None,
) -> tuple[str, list[str]]:
    root = data_dir if data_dir is not None else default_data_dir()
    stamp = now if now is not None else parse_now()
    forced = truthy(os.environ.get("FORCE_V2_BATCH")) if force is None else force
    if forced:
        return "run", ["force_v2_batch=true"]
    reasons = []
    for rel in HUB_RELS:
        reason = hub_stale_reason(root / rel, stamp)
        if reason:
            reasons.append(reason)
    return ("run" if reasons else "skip"), reasons


def main() -> int:
    decision, reasons = decide()
    for reason in reasons:
        print(reason, file=sys.stderr)
    if decision == "skip":
        print("冬季運動 v2 批次仍在台灣當日且未滿 6 小時，略過", file=sys.stderr)
    print(decision)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
