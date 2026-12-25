#!/usr/bin/env python3
"""Build the compact Phase 1 multi-page snapshot from existing local data.

Reads only files already stored under preview/phase1/data. Never invents scores,
ranks, odds, or 過／倒 records.
"""
from __future__ import annotations

import csv
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
TW = timezone(timedelta(hours=8))
MISSING = "暫無此項資料（來源未提供）"
NO_GAME = "今日無賽事"
ODDS_NOTE = "國際盤與台灣運彩結算口徑不同"

BASKETBALL_LABELS = {
    "美國職籃": "NBA 美國職籃",
    "NBA 美國職籃": "NBA 美國職籃",
    "美國大學男籃": "NCAA 美國大學籃球",
    "NCAA 美國大學籃球": "NCAA 美國大學籃球",
    "中職籃": "CBA 中國職籃",
    "CBA 中國職籃": "CBA 中國職籃",
}
FOOTBALL_IDS = {
    "英超": "eng.1",
    "西甲": "esp.1",
    "義甲": "ita.1",
    "德甲": "ger.1",
    "法甲": "fra.1",
}


def load_json(path: Path):
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def dump_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def as_dict(value) -> dict:
    """JSON null / missing / non-object values must not be treated as mappings."""
    return value if isinstance(value, dict) else {}


def as_list(value) -> list:
    """JSON null / missing / non-array values must not be treated as sequences."""
    return value if isinstance(value, list) else []


def taiwan_parts(iso_text: str) -> tuple[str, str]:
    raw = str(iso_text or "").replace("Z", "+00:00")
    try:
        stamp = datetime.fromisoformat(raw)
    except ValueError:
        return "", ""
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    local = stamp.astimezone(TW)
    return local.strftime("%Y/%m/%d"), local.strftime("%H:%M")


def slash_date(value: str) -> str:
    text = str(value or "").replace("-", "/")
    parts = text.split("/")
    if len(parts) != 3:
        return text
    return f"{int(parts[0]):04d}/{int(parts[1]):02d}/{int(parts[2]):02d}"


def dash_date(value: str) -> str:
    text = slash_date(value)
    return text.replace("/", "-")


def shift_date(value: str, days: int) -> str:
    stamp = datetime.strptime(dash_date(value), "%Y-%m-%d")
    return (stamp + timedelta(days=days)).strftime("%Y/%m/%d")


def clock_of(game: dict) -> str:
    text = str(game.get("taiwanTime") or "")
    if " " in text:
        text = text.split(" ")[-1]
    if len(text) >= 5:
        return text[:5]
    return text


def kickoff_key(row: dict) -> str:
    return f"{slash_date(row.get('taiwanDate') or '')} {clock_of(row) or '99:99'}"


def num(value):
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:  # NaN
        return None
    return number


def avg_text(scored, conceded, scope: str) -> str:
    left, right = num(scored), num(conceded)
    if left is None or right is None:
        return MISSING
    return f"{scope}場均得 {round(left, 1):g}、失 {round(right, 1):g}"


def record_text(wins, losses, draws=None, ot=None) -> str:
    if wins is None or losses is None:
        return MISSING
    if ot is not None:
        return f"{wins} 勝 {losses} 敗 {ot} 延長敗"
    if draws is not None:
        return f"{wins} 勝 {draws} 和 {losses} 敗"
    return f"{wins} 勝 {losses} 敗"


def ats_text(wins, losses, pushes=None) -> str:
    if wins is None or losses is None:
        return MISSING
    extra = f" {pushes} 走" if pushes else ""
    return f"{wins} 過 {losses} 倒{extra}"


def ou_text(overs, unders, pushes=None) -> str:
    if overs is None or unders is None:
        return MISSING
    extra = f" {pushes} 走" if pushes else ""
    return f"{overs} 開大 {unders} 開小{extra}"


def winner_of(away, home, away_score, home_score) -> str:
    if away_score is None or home_score is None:
        return ""
    if away_score > home_score:
        return away
    if home_score > away_score:
        return home
    return ""


def result_row(taiwan_date, taiwan_time, away, home, away_score, home_score, finish="") -> dict:
    return {
        "taiwanDate": slash_date(taiwan_date),
        "taiwanTime": taiwan_time,
        "away": away,
        "home": home,
        "awayScore": away_score,
        "homeScore": home_score,
        "winner": winner_of(away, home, away_score, home_score),
        "finish": finish or "",
        "kind": "result",
    }


def preview_href(sport: str, game: dict) -> str:
    if sport == "basketball":
        return f"basketball-v2-preview.html?league={game.get('leagueId')}&game={game.get('id')}"
    if sport == "football":
        file_id = game.get("fileId") or game.get("id")
        return f"football-v2-preview.html?game={file_id}"
    if sport == "hockey":
        file_id = game.get("fileId") or f"{game.get('leagueId') or 'nhl'}-{game.get('id')}"
        return f"hockey-v2-preview.html?game={file_id}"
    file_id = game.get("game") or game.get("fileId") or game.get("id")
    return f"tennis-v2-preview.html?game={file_id}"


def today_dates() -> dict:
    today = load_json(DATA / "today.json") or {}
    current = slash_date(today.get("date") or "")
    tomorrow = slash_date(today.get("tomorrow") or "")
    if not current:
        hub = load_json(DATA / "basketball-v2" / "hub.json") or {}
        dates = hub.get("dates") or []
        current = slash_date(dates[0]) if dates else datetime.now(TW).strftime("%Y/%m/%d")
        tomorrow = slash_date(dates[1]) if len(dates) > 1 else shift_date(current, 1)
    yesterday = shift_date(current, -1)
    return {"yesterday": yesterday, "today": current, "tomorrow": tomorrow}


def nba_names() -> dict[str, str]:
    names = {}
    today = load_json(DATA / "today.json") or {}
    nba = next((row for row in today.get("leagues") or [] if row.get("id") == "nba"), None)
    for row in ((nba or {}).get("standings") or {}).get("value") or []:
        team = row.get("team") or {}
        if team.get("key") and team.get("name"):
            names[team["key"]] = team["name"]
        if team.get("abbreviation") and team.get("name"):
            names[team["abbreviation"]] = team["name"]
    return names


def football_names() -> dict[str, str]:
    names = {}
    today = load_json(DATA / "today.json") or {}
    for league in today.get("leagues") or []:
        for row in ((league.get("standings") or {}).get("value") or []):
            team = row.get("team") or {}
            if team.get("id") and team.get("name"):
                names[str(team["id"])] = team["name"]
    return names


def hockey_names() -> dict[str, str]:
    names = {}
    hockey = load_json(DATA / "hockey.json") or {}
    for row in ((hockey.get("standings") or {}).get("value") or []):
        team = row.get("team") or {}
        if team.get("key") and team.get("name"):
            names[team["key"]] = team["name"]
    return names


def collect_hub_games() -> list[dict]:
    rows = []
    basketball = load_json(DATA / "basketball-v2" / "hub.json") or {}
    for league in basketball.get("leagues") or []:
        label = BASKETBALL_LABELS.get(league.get("name"), league.get("name"))
        for game in league.get("games") or []:
            rows.append({
                "sport": "basketball",
                "sportLabel": "籃球",
                "league": BASKETBALL_LABELS.get(game.get("league"), label),
                "leagueId": game.get("leagueId"),
                "id": game.get("id"),
                "taiwanDate": slash_date(game.get("taiwanDate")),
                "taiwanTime": clock_of(game),
                "status": game.get("status") or "",
                "away": game.get("away"),
                "home": game.get("home"),
                "href": preview_href("basketball", game),
                "file": game.get("file") or f"data/basketball-v2/games/{game.get('leagueId')}-{game.get('id')}.json",
            })
    football = load_json(DATA / "football-v2" / "hub.json") or {}
    for league in football.get("leagues") or []:
        for game in league.get("games") or []:
            file_id = game.get("fileId") or game.get("id")
            rows.append({
                "sport": "football",
                "sportLabel": "足球",
                "league": league.get("name"),
                "leagueId": FOOTBALL_IDS.get(league.get("name"), game.get("leagueId")),
                "id": game.get("id"),
                "fileId": file_id,
                "taiwanDate": slash_date(game.get("taiwanDate")),
                "taiwanTime": clock_of(game),
                "status": game.get("status") or "",
                "away": game.get("away"),
                "home": game.get("home"),
                "href": preview_href("football", {**game, "fileId": file_id}),
                "file": game.get("file") or f"data/football-v2/games/{file_id}.json",
            })
    hockey = load_json(DATA / "hockey-v2" / "hub.json") or {}
    for league in hockey.get("leagues") or []:
        for game in league.get("games") or []:
            file_id = f"{game.get('leagueId') or 'nhl'}-{game.get('id')}"
            rows.append({
                "sport": "hockey",
                "sportLabel": "冰球",
                "league": league.get("name"),
                "leagueId": game.get("leagueId") or "nhl",
                "id": game.get("id"),
                "fileId": file_id,
                "taiwanDate": slash_date(game.get("taiwanDate")),
                "taiwanTime": clock_of(game),
                "status": game.get("status") or "",
                "away": game.get("away"),
                "home": game.get("home"),
                "href": preview_href("hockey", {**game, "fileId": file_id}),
                "file": f"data/hockey-v2/games/{file_id}.json",
            })
    tennis = load_json(DATA / "tennis-v2" / "hub.json") or {}
    seen = set()
    for tour in tennis.get("tours") or []:
        for game in list(tour.get("games") or []) + list(tennis.get("upcoming") or []):
            key = game.get("game") or game.get("id")
            if not key or key in seen:
                continue
            if tour.get("id") and game.get("tourId") and game.get("tourId") != tour.get("id") and game in (tour.get("games") or []):
                continue
            seen.add(key)
            rows.append({
                "sport": "tennis",
                "sportLabel": "網球",
                "league": game.get("tour") or tour.get("name"),
                "leagueId": game.get("tourId") or tour.get("id"),
                "id": game.get("id"),
                "fileId": key,
                "taiwanDate": slash_date(game.get("taiwanDate")),
                "taiwanTime": clock_of(game),
                "status": game.get("status") or "",
                "away": game.get("jia"),
                "home": game.get("yi"),
                "jia": game.get("jia"),
                "yi": game.get("yi"),
                "event": game.get("event") or "",
                "href": preview_href("tennis", game),
                "file": game.get("file") or f"data/tennis-v2/games/{key}.json",
            })
    rows.sort(key=kickoff_key)
    return rows


def basketball_results_on(day: str) -> list[dict]:
    names = nba_names()
    rows = []
    payload = load_json(DATA / "cover-rates" / "nba-games.json") or {}
    for game in payload.get("games") or []:
        date, time = taiwan_parts(game.get("start"))
        if date != day:
            continue
        score = game.get("score") or []
        if len(score) != 2:
            continue
        away = names.get(game.get("away"), game.get("away"))
        home = names.get(game.get("home"), game.get("home"))
        rows.append(result_row(date, time, away, home, score[0], score[1]))
    if rows:
        rows.sort(key=kickoff_key)
        return rows
    daily = load_json(DATA / "daily" / f"{dash_date(day)}.json") or {}
    nba = next((row for row in daily.get("leagues") or [] if row.get("id") == "nba"), None)
    for game in (nba or {}).get("games") or []:
        score = game.get("score")
        if not score or len(score) != 2:
            continue
        date, time = taiwan_parts(game.get("start"))
        rows.append(result_row(date or day, time, game["away"]["name"], game["home"]["name"], score[0], score[1]))
    rows.sort(key=kickoff_key)
    return rows


def football_results_on(day: str, league_id: str) -> list[dict]:
    names = football_names()
    history = load_json(DATA / "football-history" / "2026.json") or {}
    rows = []
    for key, game in history.items():
        if not str(key).startswith(league_id + "/"):
            continue
        date, time = taiwan_parts(game.get("start"))
        if date != day:
            continue
        teams = game.get("teams") or []
        score = game.get("score") or []
        if len(teams) != 2 or len(score) != 2:
            continue
        home = names.get(str(teams[0]))
        away = names.get(str(teams[1]))
        if not home or not away:
            continue
        rows.append(result_row(date, time, away, home, score[1], score[0]))
    rows.sort(key=kickoff_key)
    return rows


def hockey_results_on(day: str) -> list[dict]:
    names = hockey_names()
    history = (load_json(DATA / "hockey-history.json") or {}).get("games") or []
    rows = []
    finish_map = {"overtime": "延長賽", "shootout": "射門決勝"}
    for game in history:
        date, time = taiwan_parts(game.get("start"))
        if date != day:
            continue
        teams = game.get("teams") or []
        score = game.get("score") or []
        if len(teams) != 2 or len(score) != 2:
            continue
        home = names.get(teams[0])
        away = names.get(teams[1])
        if not home or not away:
            continue
        rows.append(result_row(date, time, away, home, score[1], score[0], finish_map.get(game.get("finish"), "")))
    rows.sort(key=kickoff_key)
    return rows


def football_home_away(league_id: str) -> dict[str, dict]:
    names = football_names()
    history = load_json(DATA / "football-history" / "2026.json") or {}
    table: dict[str, dict] = {}

    def bump(team_id, side, gf, ga):
        row = table.setdefault(str(team_id), {
            "homePlayed": 0, "homeWins": 0, "homeDraws": 0, "homeLosses": 0, "homeFor": 0, "homeAgainst": 0,
            "awayPlayed": 0, "awayWins": 0, "awayDraws": 0, "awayLosses": 0, "awayFor": 0, "awayAgainst": 0,
        })
        prefix = "home" if side == "home" else "away"
        row[f"{prefix}Played"] += 1
        row[f"{prefix}For"] += gf
        row[f"{prefix}Against"] += ga
        if gf > ga:
            row[f"{prefix}Wins"] += 1
        elif gf < ga:
            row[f"{prefix}Losses"] += 1
        else:
            row[f"{prefix}Draws"] += 1

    for key, game in history.items():
        if not str(key).startswith(league_id + "/"):
            continue
        teams = game.get("teams") or []
        score = game.get("score") or []
        if len(teams) != 2 or len(score) != 2:
            continue
        if str(teams[0]) not in names or str(teams[1]) not in names:
            continue
        bump(teams[0], "home", score[0], score[1])
        bump(teams[1], "away", score[1], score[0])
    return table


def hockey_home_away() -> dict[str, dict]:
    history = (load_json(DATA / "hockey-history.json") or {}).get("games") or []
    table: dict[str, dict] = {}

    def bump(team, side, gf, ga, finish):
        row = table.setdefault(team, {
            "homePlayed": 0, "homeWins": 0, "homeLosses": 0, "homeOt": 0, "homeFor": 0, "homeAgainst": 0,
            "awayPlayed": 0, "awayWins": 0, "awayLosses": 0, "awayOt": 0, "awayFor": 0, "awayAgainst": 0,
        })
        prefix = "home" if side == "home" else "away"
        row[f"{prefix}Played"] += 1
        row[f"{prefix}For"] += gf
        row[f"{prefix}Against"] += ga
        if gf > ga:
            row[f"{prefix}Wins"] += 1
        elif finish in ("overtime", "shootout"):
            row[f"{prefix}Ot"] += 1
        else:
            row[f"{prefix}Losses"] += 1

    for game in history:
        teams = game.get("teams") or []
        score = game.get("score") or []
        if len(teams) != 2 or len(score) != 2:
            continue
        bump(teams[0], "home", score[0], score[1], game.get("finish"))
        bump(teams[1], "away", score[1], score[0], game.get("finish"))
    return table


def nba_score_avgs() -> dict[str, dict]:
    payload = load_json(DATA / "cover-rates" / "nba-games.json") or {}
    table: dict[str, dict] = {}

    def bump(team, side, scored, conceded):
        row = table.setdefault(team, {
            "played": 0, "scored": 0, "conceded": 0,
            "homePlayed": 0, "homeScored": 0, "homeConceded": 0,
            "awayPlayed": 0, "awayScored": 0, "awayConceded": 0,
        })
        row["played"] += 1
        row["scored"] += scored
        row["conceded"] += conceded
        row[f"{side}Played"] += 1
        row[f"{side}Scored"] += scored
        row[f"{side}Conceded"] += conceded

    for game in payload.get("games") or []:
        score = game.get("score") or []
        if len(score) != 2:
            continue
        bump(game.get("away"), "away", score[0], score[1])
        bump(game.get("home"), "home", score[1], score[0])
    out = {}
    for key, row in table.items():
        item = {}
        if row["played"]:
            item["avgFor"] = round(row["scored"] / row["played"], 1)
            item["avgAgainst"] = round(row["conceded"] / row["played"], 1)
        if row["homePlayed"]:
            item["homeAvgFor"] = round(row["homeScored"] / row["homePlayed"], 1)
            item["homeAvgAgainst"] = round(row["homeConceded"] / row["homePlayed"], 1)
        if row["awayPlayed"]:
            item["awayAvgFor"] = round(row["awayScored"] / row["awayPlayed"], 1)
            item["awayAvgAgainst"] = round(row["awayConceded"] / row["awayPlayed"], 1)
        out[key] = item
    return out


def cover_nba() -> dict:
    return (load_json(DATA / "cover-rates" / "nba.json") or {}).get("teams") or {}


def cover_football(league_id: str) -> dict:
    leagues = (load_json(DATA / "cover-rates" / "football.json") or {}).get("leagues") or {}
    return ((leagues.get(league_id) or {}).get("teams") or {})


def injury_names(rows) -> list[str]:
    names = []
    for row in as_list(rows)[:2]:
        item = as_dict(row)
        if item.get("name"):
            names.append(f"{item.get('name')}（{item.get('status')}）")
    return names


def injury_headline(payload: dict, sport: str) -> str:
    payload = as_dict(payload)
    if sport == "basketball":
        bits = []
        for side, label in (("away", "客隊"), ("home", "主隊")):
            names = injury_names(as_dict(payload.get(side)).get("injuries"))
            if names:
                bits.append(f"{label}{'、'.join(names)}")
        return "；".join(bits) if bits else MISSING
    if sport == "football":
        injuries = as_dict(payload.get("injuries"))
        bits = []
        for side, label in (("away", "客隊"), ("home", "主隊")):
            names = injury_names(injuries.get(side))
            if names:
                bits.append(f"{label}{'、'.join(names)}")
        lineups = as_dict(payload.get("lineups"))
        if lineups.get("announced") is False:
            bits.append("先發尚未公布")
        return "；".join(bits) if bits else MISSING
    if sport == "hockey":
        bits = []
        status = payload.get("goalieStatus")
        if status:
            bits.append(f"本場先發門將：{status}")
        injuries = as_dict(payload.get("injuries"))
        for side, label in (("away", "客隊"), ("home", "主隊")):
            names = injury_names(injuries.get(side))
            if names:
                bits.append(f"{label}{'、'.join(names)}")
        return "；".join(bits) if bits else MISSING
    return MISSING


def odds_line(payload: dict, sport: str) -> str:
    payload = as_dict(payload)
    if sport == "basketball":
        lines = as_dict(as_dict(payload.get("lines")).get("international"))
        spread = lines.get("spreadHome")
        total = lines.get("total")
        bits = []
        if spread is not None:
            bits.append(f"主隊讓分 {spread}")
        if total is not None:
            bits.append(f"大小 {total}")
        return "、".join(bits) if bits else MISSING
    odds = as_dict(payload.get("odds"))
    text = odds.get("international")
    if isinstance(text, str) and text and text not in ("尚未開盤",):
        return text
    if sport == "tennis":
        bits = []
        if odds.get("spreadJia") is not None:
            bits.append(f"讓局 {odds.get('spreadJia')}")
        source = str(odds.get("source") or "")
        unpublished = (not source) or ("尚未" in source) or ("未公布" in source) or ("未提供" in source)
        if bits and not unpublished:
            return "、".join(bits)
        return "尚未公布"
    return MISSING


def analysis_from_file(meta: dict) -> dict | None:
    path = ROOT / meta["file"]
    payload = load_json(path)
    if not payload:
        return None
    sport = meta["sport"]
    payload = as_dict(payload)
    row = {
        "sport": sport,
        "sportLabel": meta["sportLabel"],
        "league": meta["league"],
        "leagueId": meta.get("leagueId"),
        "taiwanDate": meta["taiwanDate"],
        "taiwanTime": meta["taiwanTime"],
        "href": meta["href"],
        "oddsNote": ODDS_NOTE,
        "injury": injury_headline(payload, sport),
        "injuryLabel": "傷兵／先發",
        "odds": odds_line(payload, sport),
    }
    if sport == "basketball":
        away, home = as_dict(payload.get("away")), as_dict(payload.get("home"))
        game = as_dict(payload.get("game"))
        row["away"] = as_dict(game.get("away")).get("name") or meta["away"]
        row["home"] = as_dict(game.get("home")).get("name") or meta["home"]
        away_split = as_dict(away.get("away"))
        home_split = as_dict(home.get("home"))
        away_season = as_dict(away.get("season"))
        home_season = as_dict(home.get("season"))
        # Zero-game samples store avg: null; keep real zero averages.
        row["awayAvg"] = avg_text(as_dict(away_split.get("avg")).get("scored"), as_dict(away_split.get("avg")).get("conceded"), "客場")
        row["homeAvg"] = avg_text(as_dict(home_split.get("avg")).get("scored"), as_dict(home_split.get("avg")).get("conceded"), "主場")
        row["awaySeason"] = avg_text(as_dict(away_season.get("avg")).get("scored"), as_dict(away_season.get("avg")).get("conceded"), "全季")
        row["homeSeason"] = avg_text(as_dict(home_season.get("avg")).get("scored"), as_dict(home_season.get("avg")).get("conceded"), "全季")
        row["awayForm"] = as_dict(away.get("last10")).get("record") or MISSING
        row["homeForm"] = as_dict(home.get("last10")).get("record") or MISSING
        spread_a = as_dict(as_dict(away.get("ats")).get("spread"))
        spread_h = as_dict(as_dict(home.get("ats")).get("spread"))
        total_a = as_dict(as_dict(away.get("ats")).get("total"))
        total_h = as_dict(as_dict(home.get("ats")).get("total"))
        row["awayAts"] = ats_text(spread_a.get("over"), spread_a.get("under"), spread_a.get("push")) if spread_a else MISSING
        row["homeAts"] = ats_text(spread_h.get("over"), spread_h.get("under"), spread_h.get("push")) if spread_h else MISSING
        row["awayOu"] = ou_text(total_a.get("over"), total_a.get("under"), total_a.get("push")) if total_a else MISSING
        row["homeOu"] = ou_text(total_h.get("over"), total_h.get("under"), total_h.get("push")) if total_h else MISSING
        return row
    if sport == "football":
        match = as_dict(payload.get("match"))
        forms = as_dict(payload.get("forms"))
        away_form = as_dict(as_dict(forms.get("away")).get("away"))
        home_form = as_dict(as_dict(forms.get("home")).get("home"))
        away_all = as_dict(as_dict(forms.get("away")).get("all"))
        home_all = as_dict(as_dict(forms.get("home")).get("all"))
        row["away"] = as_dict(match.get("away")).get("name") or meta["away"]
        row["home"] = as_dict(match.get("home")).get("name") or meta["home"]
        row["awayAvg"] = avg_text(away_form.get("avgFor"), away_form.get("avgAgainst"), "客場")
        row["homeAvg"] = avg_text(home_form.get("avgFor"), home_form.get("avgAgainst"), "主場")
        row["awaySeason"] = avg_text(away_all.get("avgFor"), away_all.get("avgAgainst"), "全季")
        row["homeSeason"] = avg_text(home_all.get("avgFor"), home_all.get("avgAgainst"), "全季")
        row["awayForm"] = away_all.get("record") or MISSING
        row["homeForm"] = home_all.get("record") or MISSING
        ats = as_dict(payload.get("ats"))
        ou = as_dict(payload.get("ou"))
        row["awayAts"] = as_dict(ats.get("away")).get("text") or MISSING
        row["homeAts"] = as_dict(ats.get("home")).get("text") or MISSING
        row["awayOu"] = as_dict(ou.get("away")).get("text") or MISSING
        row["homeOu"] = as_dict(ou.get("home")).get("text") or MISSING
        return row
    if sport == "hockey":
        match = as_dict(payload.get("match"))
        venue = as_dict(payload.get("venueForm"))
        form = as_dict(payload.get("form"))
        away_form = as_dict(form.get("away"))
        home_form = as_dict(form.get("home"))
        row["away"] = as_dict(match.get("away")).get("name") or meta["away"]
        row["home"] = as_dict(match.get("home")).get("name") or meta["home"]
        row["awayAvg"] = avg_text(as_dict(venue.get("away")).get("avgFor"), as_dict(venue.get("away")).get("avgAgainst"), "客場")
        row["homeAvg"] = avg_text(as_dict(venue.get("home")).get("avgFor"), as_dict(venue.get("home")).get("avgAgainst"), "主場")
        row["awaySeason"] = avg_text(as_dict(away_form.get("season")).get("avgFor"), as_dict(away_form.get("season")).get("avgAgainst"), "全季")
        row["homeSeason"] = avg_text(as_dict(home_form.get("season")).get("avgFor"), as_dict(home_form.get("season")).get("avgAgainst"), "全季")
        row["awayForm"] = as_dict(away_form.get("last10")).get("record") or MISSING
        row["homeForm"] = as_dict(home_form.get("last10")).get("record") or MISSING
        odds = as_dict(payload.get("odds"))
        row["awayAts"] = as_dict(odds.get("away")).get("text") or MISSING
        row["homeAts"] = as_dict(odds.get("home")).get("text") or MISSING
        row["awayOu"] = as_dict(odds.get("away")).get("totalText") or MISSING
        row["homeOu"] = as_dict(odds.get("home")).get("totalText") or MISSING
        return row
    jia, yi = as_dict(payload.get("jia")), as_dict(payload.get("yi"))
    row["away"] = jia.get("name") or meta.get("jia")
    row["home"] = yi.get("name") or meta.get("yi")
    row["awayLabel"] = "甲"
    row["homeLabel"] = "乙"
    jia_range = as_dict(as_dict(as_dict(jia.get("ranges")).get(jia.get("defaultSampleKey") or "")).get("agg"))
    yi_range = as_dict(as_dict(as_dict(yi.get("ranges")).get(yi.get("defaultSampleKey") or "")).get("agg"))
    row["awayAvg"] = avg_text(jia_range.get("avgGamesWon"), jia_range.get("avgGamesLost"), "同場地")
    row["homeAvg"] = avg_text(yi_range.get("avgGamesWon"), yi_range.get("avgGamesLost"), "同場地")
    row["awaySeason"] = jia_range.get("record") or as_dict(jia.get("yearHard")).get("record") or MISSING
    row["homeSeason"] = yi_range.get("record") or as_dict(yi.get("yearHard")).get("record") or MISSING
    def tennis_form(player):
        recent = player.get("recent")
        if isinstance(recent, dict) and recent.get("record"):
            return recent.get("record")
        if isinstance(recent, list) and recent:
            wins = sum(1 for item in recent if "勝" in str(as_dict(item).get("result") or ""))
            losses = sum(1 for item in recent if "敗" in str(as_dict(item).get("result") or ""))
            if wins or losses:
                return f"{wins} 勝 {losses} 敗"
        return as_dict(player.get("yearHard")).get("record") or MISSING
    row["awayForm"] = tennis_form(jia)
    row["homeForm"] = tennis_form(yi)
    row["awayAts"] = MISSING
    row["homeAts"] = MISSING
    last_over = jia.get("last10Over")
    last_under = jia.get("last10Under")
    row["awayOu"] = f"近十場開大 {last_over}、開小 {last_under}" if last_over is not None and last_under is not None else MISSING
    last_over = yi.get("last10Over")
    last_under = yi.get("last10Under")
    row["homeOu"] = f"近十場開大 {last_over}、開小 {last_under}" if last_over is not None and last_under is not None else MISSING
    row["injury"] = MISSING
    return row


def league_block(league_id: str, name: str, sport: str, dates: dict, games: list[dict], results_fn, fallback_results, fallback_standings, standings_href: str) -> dict:
    today_games = [g for g in games if g.get("taiwanDate") == dates["today"]]
    tomorrow_games = [g for g in games if g.get("taiwanDate") == dates["tomorrow"]]
    yesterday = results_fn(dates["yesterday"])
    return {
        "id": league_id,
        "name": name,
        "sport": sport,
        "standingsHref": standings_href,
        "yesterday": yesterday,
        "today": today_games,
        "tomorrow": tomorrow_games,
        "fallbackResults": fallback_results,
        "fallbackStandings": fallback_standings,
        "todayStatus": "有賽程" if today_games else NO_GAME,
        "tomorrowStatus": "有賽程" if tomorrow_games else "明日無賽事",
        "yesterdayStatus": "有賽果" if yesterday else NO_GAME,
    }


def nba_standings_rows() -> list[dict]:
    today = load_json(DATA / "today.json") or {}
    nba = next((row for row in today.get("leagues") or [] if row.get("id") == "nba"), None)
    covers = cover_nba()
    avgs = nba_score_avgs()
    rows = []
    for row in ((nba or {}).get("standings") or {}).get("value") or []:
        team = row.get("team") or {}
        key = team.get("key")
        cover = covers.get(key) or {}
        spread = (cover.get("spread") or {}).get("all") or {}
        total = (cover.get("total") or {}).get("all") or {}
        avg = avgs.get(key) or {}
        home_rec = str(row.get("home") or "")
        away_rec = str(row.get("away") or "")
        item = {
            "name": team.get("name"),
            "key": key,
            "rank": row.get("rank"),
            "conference": "東區" if row.get("conference") == "east" else "西區" if row.get("conference") == "west" else "",
            "played": (row.get("wins") or 0) + (row.get("losses") or 0) if row.get("wins") is not None else None,
            "record": record_text(row.get("wins"), row.get("losses")),
            "homeRecord": home_rec.replace("-", " 勝 ") + " 敗" if "-" in home_rec else MISSING,
            "awayRecord": away_rec.replace("-", " 勝 ") + " 敗" if "-" in away_rec else MISSING,
            "avgFor": avg.get("avgFor"),
            "avgAgainst": avg.get("avgAgainst"),
            "homeAvgFor": avg.get("homeAvgFor"),
            "homeAvgAgainst": avg.get("homeAvgAgainst"),
            "awayAvgFor": avg.get("awayAvgFor"),
            "awayAvgAgainst": avg.get("awayAvgAgainst"),
            "ats": ats_text(spread.get("wins"), spread.get("losses"), spread.get("pushes")) if spread else MISSING,
            "atsPercent": spread.get("percent") if spread and spread.get("percent") is not None else None,
            "ou": ou_text(total.get("wins"), total.get("losses"), total.get("pushes")) if total else MISSING,
            "ouPercent": total.get("percent") if total and total.get("percent") is not None else None,
            "atsHome": ats_text(((cover.get("spread") or {}).get("home") or {}).get("wins"), ((cover.get("spread") or {}).get("home") or {}).get("losses"), ((cover.get("spread") or {}).get("home") or {}).get("pushes")) if cover else MISSING,
            "atsAway": ats_text(((cover.get("spread") or {}).get("away") or {}).get("wins"), ((cover.get("spread") or {}).get("away") or {}).get("losses"), ((cover.get("spread") or {}).get("away") or {}).get("pushes")) if cover else MISSING,
        }
        rows.append(item)
    rows.sort(key=lambda r: (r.get("conference") or "", r.get("rank") is None, r.get("rank") or 99))
    return rows


def football_standings_rows(league_id: str) -> list[dict]:
    today = load_json(DATA / "today.json") or {}
    league = next((row for row in today.get("leagues") or [] if row.get("id") == league_id), None)
    covers = cover_football(league_id)
    splits = football_home_away(league_id)
    rows = []
    for row in ((league or {}).get("standings") or {}).get("value") or []:
        team = row.get("team") or {}
        team_id = str(team.get("id") or "")
        cover = covers.get(team_id) or {}
        spread = (cover.get("spread") or {}).get("all") or {}
        split = splits.get(team_id) or {}
        played = row.get("played")
        item = {
            "name": team.get("name"),
            "id": team_id,
            "rank": row.get("rank"),
            "played": played,
            "points": row.get("points"),
            "record": record_text(row.get("wins"), row.get("losses"), row.get("draws")),
            "goalsFor": row.get("goalsFor"),
            "goalsAgainst": row.get("goalsAgainst"),
            "avgFor": round(row["goalsFor"] / played, 2) if played and row.get("goalsFor") is not None else None,
            "avgAgainst": round(row["goalsAgainst"] / played, 2) if played and row.get("goalsAgainst") is not None else None,
            "homeRecord": record_text(split.get("homeWins"), split.get("homeLosses"), split.get("homeDraws")) if split else MISSING,
            "awayRecord": record_text(split.get("awayWins"), split.get("awayLosses"), split.get("awayDraws")) if split else MISSING,
            "homeAvgFor": round(split["homeFor"] / split["homePlayed"], 2) if split.get("homePlayed") else None,
            "homeAvgAgainst": round(split["homeAgainst"] / split["homePlayed"], 2) if split.get("homePlayed") else None,
            "awayAvgFor": round(split["awayFor"] / split["awayPlayed"], 2) if split.get("awayPlayed") else None,
            "awayAvgAgainst": round(split["awayAgainst"] / split["awayPlayed"], 2) if split.get("awayPlayed") else None,
            "ats": ats_text(spread.get("wins"), spread.get("losses"), spread.get("pushes")) if spread else MISSING,
            "atsPercent": spread.get("percent") if spread and spread.get("percent") is not None else None,
            "ou": MISSING,
            "atsHome": ats_text(((cover.get("spread") or {}).get("home") or {}).get("wins"), ((cover.get("spread") or {}).get("home") or {}).get("losses"), ((cover.get("spread") or {}).get("home") or {}).get("pushes")) if cover else MISSING,
            "atsAway": ats_text(((cover.get("spread") or {}).get("away") or {}).get("wins"), ((cover.get("spread") or {}).get("away") or {}).get("losses"), ((cover.get("spread") or {}).get("away") or {}).get("pushes")) if cover else MISSING,
        }
        rows.append(item)
    rows.sort(key=lambda r: (r.get("rank") is None, r.get("rank") or 99))
    return rows


def nhl_standings_rows() -> list[dict]:
    hockey = load_json(DATA / "hockey.json") or {}
    splits = hockey_home_away()
    rows = []
    for row in ((hockey.get("standings") or {}).get("value") or []):
        team = row.get("team") or {}
        key = team.get("key")
        split = splits.get(key) or {}
        played = row.get("played")
        item = {
            "name": team.get("name"),
            "key": key,
            "rank": row.get("rank"),
            "conference": "東區" if row.get("conference") == "East" else "西區" if row.get("conference") == "West" else "",
            "played": played,
            "points": row.get("points"),
            "record": record_text(row.get("wins"), row.get("losses"), ot=row.get("otLosses")),
            "homeRecord": record_text(split.get("homeWins"), split.get("homeLosses"), ot=split.get("homeOt")) if split else MISSING,
            "awayRecord": record_text(split.get("awayWins"), split.get("awayLosses"), ot=split.get("awayOt")) if split else MISSING,
            "avgFor": round(split["homeFor"] + split["awayFor"], 2) / played if played and split else None,
            "avgAgainst": round(split["homeAgainst"] + split["awayAgainst"], 2) / played if played and split else None,
            "homeAvgFor": round(split["homeFor"] / split["homePlayed"], 2) if split.get("homePlayed") else None,
            "homeAvgAgainst": round(split["homeAgainst"] / split["homePlayed"], 2) if split.get("homePlayed") else None,
            "awayAvgFor": round(split["awayFor"] / split["awayPlayed"], 2) if split.get("awayPlayed") else None,
            "awayAvgAgainst": round(split["awayAgainst"] / split["awayPlayed"], 2) if split.get("awayPlayed") else None,
            "ats": MISSING,
            "ou": MISSING,
        }
        if item["avgFor"] is not None:
            item["avgFor"] = round((split["homeFor"] + split["awayFor"]) / played, 2)
            item["avgAgainst"] = round((split["homeAgainst"] + split["awayAgainst"]) / played, 2)
        rows.append(item)
    rows.sort(key=lambda r: (r.get("conference") or "", r.get("rank") is None, r.get("rank") or 99))
    return rows


def fetch_rank_js(tour: str, cache: Path) -> Path | None:
    dest = cache / f"curr_rank_{tour}.js"
    if dest.exists() and dest.stat().st_size > 100:
        return dest
    url = {
        "atp": "https://www.tennisabstract.com/jsplayers/curr_rank_atp.js",
        "wta": "https://www.tennisabstract.com/jsplayers/curr_rank_wta.js",
    }[tour]
    try:
        import urllib.request
        cache.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; preview-builder/1.0)"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            dest.write_bytes(resp.read())
        return dest if dest.exists() else None
    except Exception:
        return dest if dest.exists() else None


def parse_rank_js(path: Path) -> tuple[str, list[tuple[int, str]]]:
    import ast
    import re
    text = path.read_text(encoding="utf-8")
    date_match = re.search(r'crdate\s*=\s*"(\d+)"', text)
    blob_match = re.search(r"currRank\s*=\s*(\{.*\})", text, re.S)
    if not date_match or not blob_match:
        return "", []
    data = ast.literal_eval(blob_match.group(1))
    rows = []
    for name, rank in data.items():
        try:
            rows.append((int(rank), str(name)))
        except (TypeError, ValueError):
            continue
    rows.sort(key=lambda item: item[0])
    return date_match.group(1), rows


def tennis_rankings() -> dict:
    try:
        from tennis_v2_names import zh_player
    except Exception:
        zh_player = None
    cache = Path(os.environ.get("TENNIS_V2_CACHE", "/tmp/tennis-v2/src"))
    out = {"atp": [], "wta": [], "source": "game-files", "dates": {}}
    for tour, prefix in (("atp", "atp"), ("wta", "wta")):
        rank_js = fetch_rank_js(tour, cache) if zh_player else None
        if rank_js and zh_player:
            date, rows = parse_rank_js(rank_js)
            ranked = []
            for rank, english in rows:
                try:
                    ranked.append({"name": zh_player(english), "rank": rank})
                except KeyError:
                    continue
                if len(ranked) >= 50:
                    break
            if ranked:
                out[tour] = ranked
                out["source"] = "official-weekly"
                if date:
                    out["dates"][tour] = f"{date[:4]}/{int(date[4:6])}/{int(date[6:8])}"
                continue
        current = cache / f"{prefix}_rankings_current.csv"
        players = cache / f"{prefix}_players.csv"
        if current.exists() and players.exists() and zh_player:
            id_to_name = {}
            with players.open(encoding="utf-8") as handle:
                for row in csv.DictReader(handle):
                    pid = row.get("player_id") or row.get("id")
                    first = row.get("name_first") or row.get("first_name") or ""
                    last = row.get("name_last") or row.get("last_name") or ""
                    full = f"{first} {last}".strip() or row.get("name") or ""
                    if pid and full:
                        id_to_name[str(pid)] = full
            latest = {}
            with current.open(encoding="utf-8") as handle:
                for row in csv.DictReader(handle):
                    date = row.get("ranking_date") or ""
                    pid = str(row.get("player") or row.get("player_id") or "")
                    rank = row.get("rank") or row.get("ranking")
                    if not pid or not rank:
                        continue
                    prev = latest.get(pid)
                    if not prev or date >= prev[0]:
                        latest[pid] = (date, int(rank))
            ranked = []
            for pid, (_date, rank) in latest.items():
                english = id_to_name.get(pid)
                if not english:
                    continue
                try:
                    ranked.append({"name": zh_player(english), "rank": rank})
                except KeyError:
                    continue
            ranked.sort(key=lambda r: r["rank"])
            if ranked:
                out[tour] = ranked[:50]
                out["source"] = "official-weekly"
                continue
        seen = {}
        games_dir = DATA / "tennis-v2" / "games"
        if games_dir.exists():
            for path in games_dir.glob(f"{tour}-*.json"):
                payload = load_json(path) or {}
                for side in ("jia", "yi"):
                    player = payload.get(side) or {}
                    if player.get("name") and player.get("rank") is not None:
                        seen[player["name"]] = player["rank"]
        out[tour] = [{"name": name, "rank": rank} for name, rank in sorted(seen.items(), key=lambda item: item[1])]
    return out


def sport_fallback(sport: str, dates: dict) -> dict:
    if sport == "basketball":
        hub = load_json(DATA / "basketball-v2" / "hub.json") or {}
        nba = next((lg for lg in hub.get("leagues") or [] if "NBA" in str(lg.get("name"))), {})
        return {
            "status": NO_GAME,
            "results": basketball_results_on(dates["yesterday"]) or (nba.get("recentResults") or []),
            "standings": nba.get("standings") or [],
            "href": "nba-v2.html",
        }
    if sport == "football":
        hub = load_json(DATA / "football-v2" / "hub.json") or {}
        epl = next((lg for lg in hub.get("leagues") or [] if lg.get("name") == "英超"), {})
        return {
            "status": NO_GAME,
            "results": epl.get("recentResults") or football_results_on(dates["yesterday"], "eng.1"),
            "standings": epl.get("standings") or [],
            "href": "epl-v2.html",
        }
    if sport == "hockey":
        hub = load_json(DATA / "hockey-v2" / "hub.json") or {}
        nhl = next((lg for lg in hub.get("leagues") or [] if lg.get("name") == "NHL 北美冰球"), {})
        return {
            "status": NO_GAME,
            "results": nhl.get("recentResults") or hockey_results_on(dates["yesterday"]),
            "standings": (nhl.get("standings") or [])[:8],
            "href": "nhl-v2.html",
        }
    hub = load_json(DATA / "tennis-v2" / "hub.json") or {}
    ranks = tennis_rankings()
    standings = []
    for tour, label in (("atp", "ATP"), ("wta", "WTA")):
        for row in (ranks.get(tour) or [])[:4]:
            standings.append({"name": f"{label} {row['name']}", "rank": row["rank"]})
    upcoming = []
    for game in hub.get("upcoming") or []:
        item = dict(game)
        item["taiwanDate"] = slash_date(game.get("taiwanDate"))
        upcoming.append(item)
    return {
        "status": NO_GAME,
        "upcoming": upcoming,
        "standings": standings,
        "rankings": {"atp": ranks.get("atp") or [], "wta": ranks.get("wta") or []},
        "href": "tennis-rankings-v2.html",
    }


def main() -> int:
    dates = today_dates()
    games = collect_hub_games()
    today_games = [g for g in games if g.get("taiwanDate") == dates["today"]]
    basketball_games = [g for g in games if g["sport"] == "basketball" and g.get("league") == "NBA 美國職籃"]
    football_hub = load_json(DATA / "football-v2" / "hub.json") or {}
    hockey_hub = load_json(DATA / "hockey-v2" / "hub.json") or {}
    tennis_hub = load_json(DATA / "tennis-v2" / "hub.json") or {}
    epl = next((lg for lg in football_hub.get("leagues") or [] if lg.get("name") == "英超"), {})
    nhl = next((lg for lg in hockey_hub.get("leagues") or [] if lg.get("name") == "NHL 北美冰球"), {})
    atp_games = [g for g in games if g["sport"] == "tennis" and g.get("leagueId") == "atp"]
    wta_games = [g for g in games if g["sport"] == "tennis" and g.get("leagueId") == "wta"]

    analysis = []
    analysis_sources = [g for g in games if g.get("file") and (ROOT / g["file"]).exists()]
    # Keep analysis focused on stored single-game files, including upcoming featured matches.
    featured = [
        ("football", DATA / "football-v2-preview.json", "data/football-v2-preview.json"),
        ("hockey", DATA / "hockey-v2-preview.json", "data/hockey-v2-preview.json"),
        ("tennis", DATA / "tennis-v2-preview.json", "data/tennis-v2-preview.json"),
        ("basketball", DATA / "basketball-v2-preview.json", "data/basketball-v2-preview.json"),
    ]
    seen_href = set()
    for meta in analysis_sources:
        row = analysis_from_file(meta)
        if row and row["href"] not in seen_href:
            analysis.append(row)
            seen_href.add(row["href"])
    for sport, path, rel in featured:
        payload = load_json(path)
        if not payload:
            continue
        payload = as_dict(payload)
        if sport == "basketball":
            game = as_dict(payload.get("game"))
            meta = {
                "sport": "basketball",
                "sportLabel": "籃球",
                "league": BASKETBALL_LABELS.get(game.get("league"), "NBA 美國職籃"),
                "leagueId": game.get("leagueId"),
                "taiwanDate": slash_date(game.get("taiwanDate")),
                "taiwanTime": clock_of(game),
                "away": as_dict(game.get("away")).get("name"),
                "home": as_dict(game.get("home")).get("name"),
                "href": preview_href("basketball", game),
                "file": rel,
            }
        elif sport == "football":
            match = as_dict(payload.get("match"))
            file_id = f"{match.get('leagueId') or 'eng.1'}-{match.get('id')}"
            meta = {
                "sport": "football",
                "sportLabel": "足球",
                "league": match.get("league") or "英超",
                "leagueId": match.get("leagueId") or "eng.1",
                "taiwanDate": slash_date(match.get("taiwanDate")),
                "taiwanTime": clock_of(match),
                "away": as_dict(match.get("away")).get("name"),
                "home": as_dict(match.get("home")).get("name"),
                "href": f"football-v2-preview.html?game={file_id}",
                "file": rel,
            }
        elif sport == "hockey":
            match = as_dict(payload.get("match"))
            file_id = f"nhl-{match.get('id')}"
            meta = {
                "sport": "hockey",
                "sportLabel": "冰球",
                "league": "NHL 北美冰球",
                "leagueId": "nhl",
                "taiwanDate": slash_date(match.get("taiwanDate")),
                "taiwanTime": clock_of(match),
                "away": as_dict(match.get("away")).get("name"),
                "home": as_dict(match.get("home")).get("name"),
                "href": f"hockey-v2-preview.html?game={file_id}",
                "file": rel,
            }
        else:
            match = as_dict(payload.get("match"))
            file_id = f"{match.get('tourId')}-{match.get('id')}"
            meta = {
                "sport": "tennis",
                "sportLabel": "網球",
                "league": match.get("tour"),
                "leagueId": match.get("tourId"),
                "taiwanDate": slash_date(match.get("taiwanDate")),
                "taiwanTime": clock_of(match),
                "jia": as_dict(payload.get("jia")).get("name"),
                "yi": as_dict(payload.get("yi")).get("name"),
                "href": f"tennis-v2-preview.html?game={file_id}",
                "file": rel,
            }
        if meta["href"] not in seen_href:
            row = analysis_from_file(meta)
            if row:
                analysis.append(row)
                seen_href.add(row["href"])
    analysis.sort(key=kickoff_key)

    tennis_ranks = tennis_rankings()
    dump_json(DATA / "tennis-v2" / "rankings.json", tennis_ranks)

    snapshot = {
        "schema": 1,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dates": dates,
        "oddsNote": ODDS_NOTE,
        "todayGames": today_games,
        "sportFallbacks": {
            "basketball": sport_fallback("basketball", dates),
            "football": sport_fallback("football", dates),
            "hockey": sport_fallback("hockey", dates),
            "tennis": sport_fallback("tennis", dates),
        },
        "analysis": analysis,
        "leagues": {
            "nba": league_block("nba", "NBA 美國職籃", "basketball", dates, basketball_games, basketball_results_on, basketball_results_on(dates["yesterday"]), nba_standings_rows()[:8], "nba-standings-v2.html"),
            "epl": league_block("eng.1", "英超", "football", dates, [g for g in games if g.get("league") == "英超"], lambda day: football_results_on(day, "eng.1"), epl.get("recentResults") or [], (epl.get("standings") or [])[:8], "epl-standings-v2.html"),
            "nhl": league_block("nhl", "NHL 北美冰球", "hockey", dates, [g for g in games if g.get("league") == "NHL 北美冰球"], hockey_results_on, nhl.get("recentResults") or [], (nhl.get("standings") or [])[:8], "nhl-standings-v2.html"),
            "atp": league_block("atp", "ATP 男子職網", "tennis", dates, atp_games, lambda day: [], [], tennis_ranks.get("atp") or [], "tennis-rankings-v2.html"),
            "wta": league_block("wta", "WTA 女子職網", "tennis", dates, wta_games, lambda day: [], [], tennis_ranks.get("wta") or [], "tennis-rankings-v2.html"),
        },
        "standings": {
            "nba": nba_standings_rows(),
            "epl": football_standings_rows("eng.1"),
            "bundesliga": football_standings_rows("ger.1"),
            "nhl": nhl_standings_rows(),
        },
        "tennisRankings": tennis_ranks,
    }
    # Tennis league pages should fall back to upcoming matches when today/tomorrow are empty.
    for key, tour_id in (("atp", "atp"), ("wta", "wta")):
        block = snapshot["leagues"][key]
        if not block["today"] and not block["tomorrow"]:
            upcoming = [g for g in (atp_games if tour_id == "atp" else wta_games)]
            block["upcoming"] = upcoming
            block["todayStatus"] = NO_GAME
    dump_json(DATA / "phase1-site.json", snapshot)
    print("已寫入全站預覽快照")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
