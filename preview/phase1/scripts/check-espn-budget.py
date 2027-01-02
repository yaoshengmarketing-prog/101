#!/usr/bin/env python3
"""ESPN 請求預算檢查。

讀取各批次寫下的請求統計（preview/phase1/data/espn-request-stats.json），
任一批次的 ESPN 請求數超過預算就以非零結束。
預算：籃球 350、足球 350、冰球 60、網球 30；單輪合計 600。
可用環境變數 ESPN_BUDGET_<批次> 或 ESPN_BUDGET_TOTAL 調整。
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
STATS = DATA / "espn-request-stats.json"
DEFAULT_BUDGET = {"basketball": 350, "football": 350, "hockey": 60, "tennis": 30, "nfl": 30}
DEFAULT_TOTAL = 600
# 只在完全沒有跨次球隊賽程、第一次建立快取時放寬；仍有上限。
COLD_BUDGET = {"basketball": 1500, "football": 1500}
DEFAULT_NORMAL_TOTAL = DEFAULT_TOTAL
LABEL = {"basketball": "籃球", "football": "足球", "hockey": "冰球", "tennis": "網球", "nfl": "美式足球"}


def budget_for(batch: str) -> int:
    raw = os.environ.get(f"ESPN_BUDGET_{batch.upper()}")
    return int(raw) if raw else DEFAULT_BUDGET.get(batch, 350)


def check(path: Path = STATS) -> int:
    try:
        stats = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        print("::warning::找不到 ESPN 請求統計，略過預算檢查")
        return 0
    failed = 0
    total = 0
    lines = []
    cold_extra = 0
    for batch, row in sorted((stats.get("batches") or {}).items()):
        requests = int(row.get("espnRequests") or 0)
        total += requests
        limit = budget_for(batch)
        if row.get("coldStart") and batch in COLD_BUDGET and os.environ.get(f"ESPN_BUDGET_{batch.upper()}") is None:
            cold_limit = max(limit, COLD_BUDGET[batch])
            cold_extra += cold_limit - limit
            limit = cold_limit
            print(f"::warning::{LABEL.get(batch, batch)} 首次建立跨次賽程快取，本輪預算放寬為 {limit}；下一輪恢復一般預算")
        hits = int(row.get("cacheHits") or 0)
        failures = int(row.get("failures") or 0)
        line = f"{LABEL.get(batch, batch)}：ESPN 請求 {requests}（預算 {limit}）、快取沿用 {hits}、失敗 {failures}"
        lines.append(line)
        print(line)
        if requests > limit:
            print(f"::error::{LABEL.get(batch, batch)} 批次 ESPN 請求 {requests} 次，超過預算 {limit} 次")
            failed = 1
    total_limit = int(os.environ.get("ESPN_BUDGET_TOTAL") or (DEFAULT_TOTAL + cold_extra))
    print(f"本輪 ESPN 請求合計 {total}（預算 {total_limit}）")
    if total > total_limit:
        print(f"::error::本輪 ESPN 請求合計 {total} 次，超過預算 {total_limit} 次")
        failed = 1
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write("ESPN 請求預算\n\n" + "\n".join(f"- {line}" for line in lines) + f"\n- 合計 {total}\n\n")
    return failed


if __name__ == "__main__":
    raise SystemExit(check(Path(sys.argv[1]) if len(sys.argv) > 1 else STATS))
