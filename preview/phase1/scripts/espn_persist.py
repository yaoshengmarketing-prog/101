#!/usr/bin/env python3
"""跨次保存 ESPN 慢變資料（球隊賽程、積分榜、排名、球隊清單）。

- 已結束球季的球隊賽程：內容不再變動，保存後直接沿用。
- 本季球隊賽程：沿用已保存版本，再用本輪已抓到的記分板（今天前後幾天）更新比分與完賽狀態；
  超過最長保存時間才重新抓一次。
- 積分榜、排名、球隊清單：保存時間內直接沿用，一天最多重新抓幾次。
保存位置是 GitHub Actions 快取目錄，不進版本庫。
"""
from __future__ import annotations

import gzip
import json
import os
import time
import zlib
from threading import Lock
from pathlib import Path

STATS = {"persistHits": 0, "persistSaved": 0}


def _dir(env_name: str, default: str | None) -> Path | None:
    raw = os.environ.get(env_name) or default
    return Path(raw) if raw else None


def basketball_dir() -> Path | None:
    # 與籃球完賽盒資料共用同一個 Actions 快取目錄，排程結束時一起保存。
    base = os.environ.get("BBALL_V2_FINAL_BOX_CACHE", "/tmp/bball-v2-final-boxes")
    if os.environ.get("BBALL_V2_PERSIST_DISABLE") == "1":
        return None
    return Path(base) / "slow"


def football_dir() -> Path | None:
    raw = os.environ.get("FOOTBALL_V2_PERSISTENT_CACHE")
    if not raw or os.environ.get("FOOTBALL_V2_PERSIST_DISABLE") == "1":
        return None
    return Path(raw) / "slow"


def _path(store: Path, key: str) -> Path:
    safe = key.strip("/").replace("..", "_")
    return store / (safe + ".json.gz")


def load(store: Path | None, key: str, max_age: float | None, now: float | None = None):
    """Return (payload, fetched_at) if a saved copy exists and is younger than max_age seconds."""
    if store is None:
        return None
    path = _path(store, key)
    try:
        fetched_at = path.stat().st_mtime
        payload = json.loads(gzip.decompress(path.read_bytes()))
    except FileNotFoundError:
        return None
    except (OSError, EOFError, ValueError):
        path.unlink(missing_ok=True)
        return None
    now = time.time() if now is None else now
    if max_age is not None and now - fetched_at > max_age:
        return None
    if fetched_at - now > 300:
        return None
    STATS["persistHits"] += 1
    return payload, fetched_at


def save(store: Path | None, key: str, payload, fetched_at: float | None = None) -> None:
    if store is None or payload is None:
        return
    path = _path(store, key)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        body = gzip.compress(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 1)
        tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
        tmp.write_bytes(body)
        tmp.replace(path)
        if fetched_at is not None:
            os.utime(path, (fetched_at, fetched_at))
        STATS["persistSaved"] += 1
    except OSError:
        pass


def age_seconds(store: Path | None, key: str, now: float | None = None) -> float | None:
    if store is None:
        return None
    try:
        return (time.time() if now is None else now) - _path(store, key).stat().st_mtime
    except OSError:
        return None


COLD_START = {}
_REFRESH_LOCK = Lock()
_REFRESH_USED = {}
REFRESH_LIMIT = int(os.environ.get("ESPN_SCHEDULE_REFRESH_LIMIT", "100"))


def mark_cold_start(batch: str) -> None:
    store = basketball_dir() if batch == "basketball" else football_dir()
    if store is None:
        return
    pattern = "*/sched-*.json.gz" if batch == "basketball" else "sched/**/*.json.gz"
    COLD_START[batch] = not (store.exists() and next(store.glob(pattern), None) is not None)


def load_schedule(batch: str, store: Path | None, key: str, max_age: float | None):
    """分散重抓本季賽程：到期後每輪最多重新抓固定份數，其餘沿用保存資料並由記分板更新。"""
    if store is None or max_age is None:
        return load(store, key, max_age)
    age = age_seconds(store, key)
    if age is None:
        return None
    fraction = (zlib.crc32(key.encode("utf-8")) % 1000) / 999
    effective = max_age * (0.5 + 0.5 * fraction)
    if os.environ.get("ESPN_SCHEDULE_STAGGER_DISABLE") == "1":
        effective = max_age
    if age <= effective:
        return load(store, key, max_age)
    with _REFRESH_LOCK:
        used = _REFRESH_USED.get(batch, 0)
        if used < REFRESH_LIMIT:
            _REFRESH_USED[batch] = used + 1
            return None
    # 延後重抓時，保存資料仍會由本輪記分板補上新賽果。
    return load(store, key, None)
