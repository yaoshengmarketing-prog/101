#!/usr/bin/env python3
"""ESPN 拒絕存取時，用免金鑰的 OpenLigaDB 更新已存德甲場次的比分與完賽狀態。

只更新已保存在預覽資料裡的德甲場次，不新增場次、不改其他資料。
對不到球隊或開賽時間相差超過 3 小時就不更新。
"""
from __future__ import annotations

import json
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "football-v2"
UA = "Mozilla/5.0 (compatible; Yuncai101Phase1/1.0)"

# OpenLigaDB 隊名 -> ESPN 球隊 ID（對照 data/team-names.json 的德甲球隊）
OPENLIGA_TO_ESPN = {
    "1. FC Köln": "122",
    "Borussia Dortmund": "124",
    "Eintracht Frankfurt": "125",
    "SC Freiburg": "126",
    "Hamburger SV": "127",
    "Bayer 04 Leverkusen": "131",
    "FC Bayern München": "132",
    "FC Schalke 04": "133",
    "VfB Stuttgart": "134",
    "SV Werder Bremen": "137",
    "Borussia Mönchengladbach": "268",
    "1. FC Union Berlin": "598",
    "1. FSV Mainz 05": "2950",
    "SC Paderborn 07": "3307",
    "FC Augsburg": "3841",
    "TSG Hoffenheim": "7911",
    "SV 07 Elversberg": "10388",
    "RB Leipzig": "11420",
}


def fetch_openliga(season: int = 2026) -> list:
    url = f"https://api.openligadb.de/getmatchdata/bl1/{season}"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_utc(value) -> datetime | None:
    try:
        stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def final_score(match: dict) -> tuple[int, int] | None:
    """回傳 (主隊, 客隊) 90 分鐘或終場比分。OpenLigaDB team1 為主隊。"""
    results = match.get("matchResults") or []
    chosen = None
    for row in results:
        if row.get("resultTypeID") == 2:
            chosen = row
    if chosen is None and results:
        chosen = max(results, key=lambda r: r.get("resultOrderID") or 0)
    if not chosen:
        return None
    try:
        return int(chosen["pointsTeam1"]), int(chosen["pointsTeam2"])
    except (KeyError, TypeError, ValueError):
        return None


def index_matches(matches: list) -> list[dict]:
    rows = []
    for m in matches or []:
        home = OPENLIGA_TO_ESPN.get(((m.get("team1") or {}).get("teamName") or "").strip())
        away = OPENLIGA_TO_ESPN.get(((m.get("team2") or {}).get("teamName") or "").strip())
        start = parse_utc(m.get("matchDateTimeUTC"))
        if not home or not away or not start:
            continue
        rows.append({"home": home, "away": away, "start": start, "finished": bool(m.get("matchIsFinished")),
                     "score": final_score(m)})
    return rows


def find_match(rows: list[dict], home_id: str, away_id: str, start: datetime) -> dict | None:
    for row in rows:
        if row["home"] == str(home_id) and row["away"] == str(away_id) and abs(row["start"] - start) <= timedelta(hours=3):
            return row
    return None


def apply_fallback(matches: list | None = None, out_dir: Path = OUT_DIR) -> int:
    paths = sorted((out_dir / "games").glob("ger.1-*.json"))
    if not paths:
        print("德甲備援：目前沒有已存的德甲場次")
        return 0
    if matches is None:
        try:
            matches = fetch_openliga()
        except Exception as err:
            print("德甲備援：OpenLigaDB 讀取失敗", err)
            return 0
    rows = index_matches(matches)
    changed = 0
    hub_updates = {}
    for path in paths:
        data = json.loads(path.read_text(encoding="utf-8"))
        match = data.get("match") or {}
        board = match.get("scoreboard") or {}
        start = parse_utc(board.get("start"))
        home_id = str((match.get("home") or {}).get("id") or "")
        away_id = str((match.get("away") or {}).get("id") or "")
        if not start or not home_id or not away_id:
            continue
        found = find_match(rows, home_id, away_id, start)
        if not found or not found["finished"] or not found["score"]:
            continue
        home_score, away_score = found["score"]
        if board.get("status") == "已結束" and board.get("homeScore") == home_score and board.get("awayScore") == away_score:
            continue
        winner = "home" if home_score > away_score else "away" if away_score > home_score else ""
        board.update(status="已結束", homeScore=home_score, awayScore=away_score, winnerSide=winner)
        match["scoreboard"] = board
        data["fallbackSource"] = "OpenLigaDB"
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        hub_updates[str(match.get("id") or path.stem.split("-", 1)[1])] = (home_score, away_score, winner)
        changed += 1
    hub_path = out_dir / "hub.json"
    if hub_updates and hub_path.exists():
        hub = json.loads(hub_path.read_text(encoding="utf-8"))
        for league in hub.get("leagues") or []:
            for row in league.get("games") or []:
                update = hub_updates.get(str(row.get("id")))
                if update and row.get("leagueId", "ger.1") == "ger.1":
                    row.update(status="已結束", homeScore=update[0], awayScore=update[1], winnerSide=update[2])
        hub_path.write_text(json.dumps(hub, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("德甲備援：OpenLigaDB 更新", changed, "場")
    return changed


if __name__ == "__main__":
    apply_fallback()
