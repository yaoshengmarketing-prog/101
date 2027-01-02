#!/usr/bin/env python3
"""把各批次的 ESPN 請求統計寫進同一個檔案，供預算檢查讀取。"""
from __future__ import annotations

import json
import os
import espn_persist
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
STATS = DATA / "espn-request-stats.json"


def write_batch(batch: str, espn_requests: int, cache_hits: int = 0, failures: int = 0, by_kind: dict | None = None,
                path: Path | None = None) -> None:
    path = Path(path or STATS)
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        payload = {}
    batches = payload.setdefault("batches", {})
    batches[batch] = {
        "coldStart": bool(espn_persist.COLD_START.get(batch, False)),
        "espnRequests": int(espn_requests),
        "cacheHits": int(cache_hits),
        "failures": int(failures),
        "byKind": dict(by_kind or {}),
        "recordedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "runId": os.environ.get("GITHUB_RUN_ID"),
    }
    payload["updatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)
