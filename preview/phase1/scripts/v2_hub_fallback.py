#!/usr/bin/env python3
"""Attach off-season fallback results and standings to winter-sport v2 hubs.

Reads existing repo snapshots only. Never invents scores or ranks.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TW = timezone(timedelta(hours=8))

BASKETBALL_NAMES = {
    "美國職籃": "NBA 美國職籃",
    "美國大學男籃": "NCAA 美國大學籃球",
    "中職籃": "CBA 中國職籃",
}
FOOTBALL_IDS = {
    "英超": "eng.1",
    "西甲": "esp.1",
    "義甲": "ita.1",
    "德甲": "ger.1",
    "法甲": "fra.1",
    "歐冠": "uefa.champions",
    "歐霸": "uefa.europa",
    "歐協": "uefa.europa.conf",
    "日本職業聯賽": "jpn.1",
    "澳洲職業聯賽": "aus.1",
}


def load_json(path: Path):
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def atomic_write(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False) as fh:
            temp = Path(fh.name)
            fh.write(body)
        temp.replace(path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def dump_json(path: Path, payload) -> None:
    atomic_write(path, (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def taiwan_stamp(iso_text: str) -> tuple[str, str]:
    raw = str(iso_text or "").replace("Z", "+00:00")
    try:
        stamp = datetime.fromisoformat(raw)
    except ValueError:
        return "", ""
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    local = stamp.astimezone(TW)
    return local.strftime("%Y/%m/%d"), local.strftime("%H:%M")


def football_name_map(today: dict) -> dict[str, str]:
    names = {}
    for league in today.get("leagues") or []:
        for row in ((league.get("standings") or {}).get("value") or []):
            team = row.get("team") or {}
            if team.get("id") and team.get("name"):
                names[str(team["id"])] = team["name"]
        nxt = league.get("next") or {}
        for side in ("away", "home"):
            team = nxt.get(side) or {}
            if team.get("id") and team.get("name"):
                names[str(team["id"])] = team["name"]
    return names


def football_standings(today: dict, league_id: str) -> list[dict]:
    league = next((row for row in today.get("leagues") or [] if row.get("id") == league_id), None)
    rows = []
    for row in ((league or {}).get("standings") or {}).get("value") or []:
        team = (row.get("team") or {}).get("name")
        if not team:
            continue
        item = {"name": team, "rank": row.get("rank"), "points": row.get("points"), "played": row.get("played")}
        if row.get("wins") is not None and row.get("draws") is not None and row.get("losses") is not None:
            item["record"] = f"{row['wins']} 勝 {row['draws']} 和 {row['losses']} 敗"
        rows.append(item)
    rows.sort(key=lambda r: (r.get("rank") is None, r.get("rank") or 99))
    return rows[:8]


def football_recent(history: dict, names: dict[str, str], league_id: str, limit: int = 8) -> list[dict]:
    rows = []
    for key, game in (history or {}).items():
        if not str(key).startswith(league_id + "/"):
            continue
        teams = game.get("teams") or []
        score = game.get("score") or []
        if len(teams) != 2 or len(score) != 2:
            continue
        home_name = names.get(str(teams[0]))
        away_name = names.get(str(teams[1]))
        if not home_name or not away_name:
            continue
        date, time = taiwan_stamp(game.get("start"))
        home_score, away_score = score[0], score[1]
        winner = home_name if home_score > away_score else away_name if away_score > home_score else ""
        rows.append({
            "taiwanDate": date,
            "taiwanTime": time,
            "home": home_name,
            "away": away_name,
            "homeScore": home_score,
            "awayScore": away_score,
            "winner": winner,
        })
    rows.sort(key=lambda r: (r["taiwanDate"], r["taiwanTime"]), reverse=True)
    return rows[:limit]


def hockey_names(hockey: dict) -> dict[str, str]:
    names = {}
    for row in ((hockey or {}).get("standings") or {}).get("value") or []:
        team = row.get("team") or {}
        if team.get("key") and team.get("name"):
            names[team["key"]] = team["name"]
    return names


def hockey_recent(history: dict, names: dict[str, str], limit: int = 8) -> list[dict]:
    rows = []
    for game in history or []:
        teams = game.get("teams") or []
        score = game.get("score") or []
        if len(teams) != 2 or len(score) != 2:
            continue
        home = names.get(teams[0])
        away = names.get(teams[1])
        if not home or not away:
            continue
        date, time = taiwan_stamp(game.get("start"))
        home_score, away_score = score[0], score[1]
        winner = home if home_score > away_score else away if away_score > home_score else ""
        finish = {"overtime": "延長賽", "shootout": "射門決勝"}.get(game.get("finish"), "")
        rows.append({
            "taiwanDate": date,
            "taiwanTime": time,
            "home": home,
            "away": away,
            "homeScore": home_score,
            "awayScore": away_score,
            "winner": winner,
            "finish": finish,
        })
    rows.sort(key=lambda r: (r["taiwanDate"], r["taiwanTime"]), reverse=True)
    return rows[:limit]


def hockey_standings(hockey: dict) -> list[dict]:
    rows = []
    for row in ((hockey or {}).get("standings") or {}).get("value") or []:
        name = (row.get("team") or {}).get("name")
        if not name:
            continue
        conf = "東區" if row.get("conference") == "East" else "西區" if row.get("conference") == "West" else ""
        rows.append({
            "name": name,
            "rank": row.get("rank"),
            "points": row.get("points"),
            "played": row.get("played"),
            "record": f"{row.get('wins')} 勝 {row.get('losses')} 敗 {row.get('otLosses')} 延長敗",
            "conference": conf,
        })
    rows.sort(key=lambda r: (r.get("conference") or "", r.get("rank") is None, r.get("rank") or 99))
    return rows


def basketball_standings() -> list[dict]:
    payload = load_json(DATA / "basketball-v2" / "standings.json") or {}
    names = {}
    today = load_json(DATA / "today.json") or {}
    nba = next((row for row in today.get("leagues") or [] if row.get("id") == "nba"), None)
    for row in ((nba or {}).get("standings") or {}).get("value") or []:
        team = row.get("team") or {}
        if team.get("key") and team.get("name"):
            names[team["key"]] = team["name"]
        if team.get("abbreviation") and team.get("name"):
            names[team["abbreviation"]] = team["name"]
    ranked = []
    for row in ((nba or {}).get("standings") or {}).get("value") or []:
        name = (row.get("team") or {}).get("name")
        if not name:
            continue
        wins, losses = row.get("wins"), row.get("losses")
        item = {"name": name, "rank": row.get("rank"), "played": None}
        if wins is not None and losses is not None:
            item["record"] = f"{wins} 勝 {losses} 敗"
            item["wins"] = wins
            item["losses"] = losses
        ranked.append(item)
    if ranked:
        ranked.sort(key=lambda r: (r.get("rank") is None, r.get("rank") or 99, -(r.get("wins") or 0), r.get("losses") or 99))
        return ranked[:8]
    rows = []
    for key, row in (payload.get("teams") or {}).items():
        name = names.get(key)
        if not name:
            continue
        wins, losses = row.get("wins"), row.get("losses")
        item = {"name": name, "played": row.get("games"), "wins": wins, "losses": losses}
        if wins is not None and losses is not None:
            item["record"] = f"{wins} 勝 {losses} 敗"
        rows.append(item)
    rows.sort(key=lambda r: (-(r.get("wins") or 0), r.get("losses") if r.get("losses") is not None else 99))
    return rows[:8]


def tennis_rankings() -> dict[str, list[dict]]:
    out = {"atp": [], "wta": []}
    games_dir = DATA / "tennis-v2" / "games"
    seen = {"atp": set(), "wta": set()}
    if not games_dir.exists():
        return out
    for path in games_dir.glob("*.json"):
        tour = "atp" if path.name.startswith("atp-") else "wta" if path.name.startswith("wta-") else None
        if not tour:
            continue
        payload = load_json(path) or {}
        for side in ("jia", "yi"):
            player = payload.get(side) or {}
            name, rank = player.get("name"), player.get("rank")
            if not name or rank is None or name in seen[tour]:
                continue
            seen[tour].add(name)
            out[tour].append({"name": name, "rank": rank})
    for tour in out:
        out[tour].sort(key=lambda r: r["rank"])
        out[tour] = out[tour][:8]
    return out


def mark_empty(block: dict) -> None:
    if block.get("games"):
        block["status"] = "有賽程"
        return
    reason = block.get("reason") or ""
    if "資料不足" in reason or "未提供" in reason:
        block["status"] = "暫無此項資料"
        block["reason"] = "來源未提供"
    else:
        block["status"] = "今日無賽事"
        block["reason"] = "今日與明日沒有公開賽程"


def enrich_football() -> None:
    path = DATA / "football-v2" / "hub.json"
    hub = load_json(path)
    if not hub:
        return
    today = load_json(DATA / "today.json") or {}
    history = load_json(DATA / "football-history" / "2026.json") or {}
    names = football_name_map(today)
    for league in hub.get("leagues") or []:
        league_id = FOOTBALL_IDS.get(league.get("name"))
        mark_empty(league)
        if league.get("games"):
            continue
        if not league_id:
            continue
        league["recentResults"] = football_recent(history, names, league_id)
        league["standings"] = football_standings(today, league_id)
        if not league["recentResults"] and not league["standings"]:
            league["fallbackNote"] = "暫無此項資料"
    dump_json(path, hub)


def enrich_hockey() -> None:
    path = DATA / "hockey-v2" / "hub.json"
    hub = load_json(path)
    if not hub:
        return
    hockey = load_json(DATA / "hockey.json") or {}
    history = (load_json(DATA / "hockey-history.json") or {}).get("games") or []
    names = hockey_names(hockey)
    any_games = False
    for league in hub.get("leagues") or []:
        mark_empty(league)
        if league.get("games"):
            any_games = True
            continue
        if league.get("name") == "NHL 北美冰球":
            league["recentResults"] = hockey_recent(history, names)
            league["standings"] = hockey_standings(hockey)[:8]
        elif not league.get("recentResults") and not league.get("standings"):
            league["fallbackNote"] = "暫無此項資料"
    hub["status"] = "有賽程" if any_games else "今日無賽事"
    dump_json(path, hub)


def enrich_basketball() -> None:
    path = DATA / "basketball-v2" / "hub.json"
    hub = load_json(path)
    if not hub:
        return
    nba_table = basketball_standings()
    for league in hub.get("leagues") or []:
        league["name"] = BASKETBALL_NAMES.get(league.get("name"), league.get("name"))
        for game in league.get("games") or []:
            game["league"] = BASKETBALL_NAMES.get(game.get("league"), game.get("league") or league["name"])
        mark_empty(league)
        if league.get("games"):
            continue
        if league["name"] == "NBA 美國職籃":
            league["standings"] = nba_table
        if not league.get("recentResults") and not league.get("standings"):
            league["fallbackNote"] = "暫無此項資料"
    dump_json(path, hub)

    preview_path = DATA / "basketball-v2-preview.json"
    preview = load_json(preview_path)
    if preview and preview.get("game"):
        lid = preview["game"].get("leagueId")
        labels = {"nba": "NBA 美國職籃", "ncaam": "NCAA 美國大學籃球", "cba": "CBA 中國職籃"}
        if lid in labels:
            preview["game"]["league"] = labels[lid]
            dump_json(preview_path, preview)


def enrich_tennis() -> None:
    path = DATA / "tennis-v2" / "hub.json"
    hub = load_json(path)
    if not hub:
        return
    ranks = tennis_rankings()
    weekly = load_json(DATA / "tennis-v2" / "rankings.json") or {}
    any_games = False
    for tour in hub.get("tours") or []:
        mark_empty(tour)
        if tour.get("games"):
            any_games = True
        tour_id = tour.get("id")
        derived = ranks.get(tour_id) or []
        existing = tour.get("rankings") or []
        if existing:
            ranking = derived if len(derived) >= len(existing) else existing
        elif len(derived) >= 8:
            ranking = derived
        else:
            ranking = (weekly.get(tour_id) or [])[:8] or derived
        if ranking:
            tour["rankings"] = ranking
            if tour.get("fallbackNote") == "暫無此項資料":
                tour.pop("fallbackNote")
        elif not tour.get("games"):
            tour["fallbackNote"] = "暫無此項資料"
    hub["status"] = "有賽程" if any_games else "今日無賽事"
    dump_json(path, hub)


def sync_schedule_status() -> None:
    states = {"live": "live", "in": "live", "進行中": "live", "比賽中": "live",
              "final": "final", "finished": "final", "post": "final",
              "已結束": "final", "已完賽": "final", "完賽": "final"}
    order = {"scheduled": 0, "live": 1, "final": 2}

    def key(league, game_id):
        game_id = str(game_id)
        return league, game_id.removeprefix("nhl-") if league == "nhl" else game_id

    updates = {}
    for sport in ("basketball", "football", "hockey", "tennis"):
        hub = load_json(DATA / f"{sport}-v2" / "hub.json") or {}
        blocks = (hub.get("leagues") or []) + (hub.get("tours") or [])
        for block in [*blocks, {"games": hub.get("upcoming")}]:
            for row in block.get("games") or []:
                league = row.get("leagueId") or row.get("tourId") or block.get("id")
                status = states.get(row.get("status"))
                if not league or row.get("id") is None or not status:
                    continue
                score = []
                for side in ("awayScore", "homeScore"):
                    value = row.get(side)
                    if isinstance(value, str) and value.strip().isdecimal():
                        value = int(value)
                    if type(value) is int and value >= 0:
                        score.append(value)
                score = score if len(score) == 2 else None
                if status == "final" and score is None:
                    continue
                match = key(league, row["id"])
                previous = updates.get(match)
                if not previous or (order[status], score is not None) > (order[previous[0]], previous[1] is not None):
                    updates[match] = status, score, row.get("finish")

    for filename in ("hockey.json", "today.json"):
        path = DATA / filename
        snapshot = load_json(path)
        if not snapshot:
            continue
        blocks = [{"id": "nhl", "games": snapshot.get("games")}] if filename == "hockey.json" else snapshot.get("leagues") or []
        changed = False
        for block in blocks:
            for game in block.get("games") or []:
                update = updates.get(key(block.get("id"), game.get("id")))
                current = game.get("status")
                if not update or current not in order or order[update[0]] <= order[current]:
                    continue
                status, score, finish = update
                if filename == "hockey.json" and status == "final":
                    extra_time = {"延長賽": "overtime", "射門決勝": "shootout",
                                  "overtime": "overtime", "shootout": "shootout"}.get(finish)
                    details = (game.get("hockey") or {}).get("score") or {}
                    # The results page settles on the 60-minute score.
                    if extra_time and (details.get("finish") != extra_time or not details.get("regulation")):
                        continue
                game["status"] = status
                if score is not None:
                    game["score"] = score
                changed = True
        if changed:
            dump_json(path, snapshot)
        if filename == "today.json":
            daily = DATA / "daily" / (str(snapshot.get("date")) + ".json") if snapshot.get("date") else None
            js = DATA / "today.js"
            if daily is not None and daily.exists() and (changed or load_json(daily) != snapshot):
                dump_json(daily, snapshot)
            if js.exists():
                existing = js.read_text(encoding="utf-8")
                need_js = changed
                if not need_js:
                    prefix = "window.__PHASE1__="
                    try:
                        need_js = (not existing.startswith(prefix) or
                                   json.loads(existing[len(prefix):].strip().removesuffix(";")) != snapshot)
                    except ValueError:
                        need_js = True
                if need_js:
                    import subprocess
                    script = (
                        "const fs=require('fs');"
                        "const value=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));"
                        "const text=JSON.stringify(value).replaceAll('<',String.fromCharCode(92)+'u003c');"
                        "process.stdout.write('window.__PHASE1__='+text+';'+String.fromCharCode(10));"
                    )
                    body = subprocess.check_output(["node", "-e", script, str(path)])
                    atomic_write(js, body)


def enrich_preview_ids() -> None:
    football = load_json(DATA / "football-v2-preview.json")
    if football and football.get("match") and not football["match"].get("leagueId"):
        football["match"]["leagueId"] = FOOTBALL_IDS.get(football["match"].get("league"), "eng.1")
        dump_json(DATA / "football-v2-preview.json", football)
    hockey = load_json(DATA / "hockey-v2-preview.json")
    if hockey and hockey.get("match") and not hockey["match"].get("id"):
        hockey["match"]["id"] = "2026020623"
        dump_json(DATA / "hockey-v2-preview.json", hockey)


def write_featured_game_files() -> None:
    football = load_json(DATA / "football-v2-preview.json")
    if football and football.get("match"):
        league_id = football["match"].get("leagueId") or FOOTBALL_IDS.get(football["match"].get("league"), "eng.1")
        file_id = f"{league_id}-{football['match']['id']}"
        dump_json(DATA / "football-v2" / "games" / f"{file_id}.json", football)
    hockey = load_json(DATA / "hockey-v2-preview.json")
    if hockey and hockey.get("match") and hockey["match"].get("id"):
        dump_json(DATA / "hockey-v2" / "games" / f"nhl-{hockey['match']['id']}.json", hockey)
    basketball = load_json(DATA / "basketball-v2-preview.json")
    if basketball and basketball.get("game"):
        game = basketball["game"]
        dump_json(DATA / "basketball-v2" / "games" / f"{game['leagueId']}-{game['id']}.json", basketball)
    tennis = load_json(DATA / "tennis-v2-preview.json")
    if tennis and tennis.get("match"):
        file_id = f"{tennis['match'].get('tourId')}-{tennis['match'].get('id')}"
        dump_json(DATA / "tennis-v2" / "games" / f"{file_id}.json", tennis)


def main() -> int:
    enrich_preview_ids()
    write_featured_game_files()
    enrich_basketball()
    enrich_football()
    enrich_hockey()
    enrich_tennis()
    sync_schedule_status()
    print("已補上休賽／無賽日的近期賽果與排名資料")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
