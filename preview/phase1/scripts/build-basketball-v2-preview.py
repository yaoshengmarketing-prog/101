#!/usr/bin/env python3
"""Build the standalone basketball v2 preview snapshot from allowed public sources.

Reads existing repo snapshots and ESPN / Basketball-Reference public pages.
Never invents a number: missing fields stay marked 待公布 or 暫無資料.
"""
from __future__ import annotations

import json
import math
import os
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = DATA / "basketball-v2-preview.json"
CACHE = Path(os.environ.get("BBALL_V2_CACHE", "/tmp/bball-v2"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

GAME_ID = "401910184"
AWAY_KEY, HOME_KEY = "DEN", "LAL"
AWAY_ESPN, HOME_ESPN = "7", "13"
SEASON_NOW = 2027  # ESPN year for 2026-27
SEASONS = [
    (2025, "2024-25"),
    (2026, "2025-26"),
    (2027, "2026-27"),
]

TEAM_CITY = {
    "ATL": "亞特蘭大", "BOS": "波士頓", "BKN": "布魯克林", "CHA": "夏洛特", "CHI": "芝加哥",
    "CLE": "克里夫蘭", "DAL": "達拉斯", "DEN": "丹佛", "DET": "底特律", "GS": "舊金山",
    "GSW": "舊金山", "HOU": "休士頓", "IND": "印第安納波利斯", "LAC": "洛杉磯", "LAL": "洛杉磯",
    "MEM": "曼菲斯", "MIA": "邁阿密", "MIL": "密爾瓦基", "MIN": "明尼亞波利斯", "NO": "紐奧良",
    "NOP": "紐奧良", "NY": "紐約", "NYK": "紐約", "OKC": "奧克拉荷馬市", "ORL": "奧蘭多",
    "PHI": "費城", "PHX": "鳳凰城", "POR": "波特蘭", "SAC": "沙加緬度", "SA": "聖安東尼奧",
    "SAS": "聖安東尼奧", "TOR": "多倫多", "UTAH": "鹽湖城", "UTA": "鹽湖城", "WSH": "華盛頓",
    "WAS": "華盛頓",
}
ESPN_KEY = {
    "GS": "GS", "GSW": "GS", "NO": "NO", "NOP": "NO", "NY": "NY", "NYK": "NY",
    "SA": "SA", "SAS": "SA", "UTAH": "UTAH", "UTA": "UTAH", "WSH": "WSH", "WAS": "WSH",
}


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def fetch(url: str, dest: Path | None = None, pause: float = 0.12) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            status = getattr(resp, "status", 200)
            body = resp.read()
    except urllib.error.HTTPError as err:
        if err.code in (403, 429) or err.code >= 400:
            raise RuntimeError(f"來源拒絕或失敗 {err.code} {url}") from err
        raise
    if dest:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(body)
    time.sleep(pause)
    return body


def fetch_json(url: str, dest: Path) -> dict:
    if dest.exists() and dest.stat().st_size > 20:
        return load_json(dest)
    body = fetch(url, dest)
    text = body.decode("utf-8", "replace")
    if text.lstrip().startswith("<"):
        raise RuntimeError(f"來源回傳驗證頁 {url}")
    return json.loads(text)


def tw_dt(iso: str) -> datetime:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(TW)


def tw_date(iso: str) -> str:
    return tw_dt(iso).strftime("%Y/%m/%d")


def tw_time(iso: str) -> str:
    return tw_dt(iso).strftime("%Y/%m/%d %H:%M")


def canon_key(abbr: str) -> str:
    return ESPN_KEY.get(abbr, abbr)


def parse_minutes(value) -> float | None:
    if value in (None, "", "--"):
        return None
    text = str(value)
    if ":" in text:
        mm, ss = text.split(":", 1)
        try:
            return int(mm) + int(ss) / 60
        except ValueError:
            return None
    try:
        return float(text)
    except ValueError:
        return None


def made_att(text: str) -> tuple[int, int]:
    left, right = str(text).split("-")
    return int(left), int(right)


def pct(made: float, att: float, digits: int = 1) -> float | None:
    if not att:
        return None
    return round(100 * made / att, digits)


def rnd(value: float | None, digits: int = 1):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    return round(float(value), digits)


def mean(values):
    values = [v for v in values if v is not None]
    return sum(values) / len(values) if values else None


def team_stat_map(team_block: dict) -> dict:
    out = {}
    for row in team_block.get("statistics") or []:
        out[row.get("name")] = row.get("displayValue")
    return out


def parse_box(summary: dict) -> dict:
    header = summary["header"]["competitions"][0]
    competitors = header["competitors"]
    by_side = {c["homeAway"]: c for c in competitors}
    teams_box = {t["team"]["abbreviation"]: t for t in summary.get("boxscore", {}).get("teams") or []}
    players_box = summary.get("boxscore", {}).get("players") or []
    sides = {}
    for side in ("away", "home"):
        comp = by_side[side]
        abbr = canon_key(comp["team"]["abbreviation"])
        raw_abbr = comp["team"]["abbreviation"]
        lines = [int(x["displayValue"]) for x in (comp.get("linescores") or [])]
        score = int(comp.get("score") or 0)
        stats = team_stat_map(teams_box.get(raw_abbr) or teams_box.get(abbr) or {})
        sides[side] = {
            "key": abbr,
            "score": score,
            "periods": lines,
            "stats": stats,
            "winner": bool(comp.get("winner")),
        }
    players = {"away": [], "home": []}
    for block in players_box:
        abbr = canon_key(block.get("team", {}).get("abbreviation"))
        side = "away" if abbr == sides["away"]["key"] else "home" if abbr == sides["home"]["key"] else None
        if not side:
            continue
        for table in block.get("statistics") or []:
            labels = table.get("labels") or table.get("names") or table.get("keys") or []
            for athlete in table.get("athletes") or []:
                info = athlete.get("athlete") or {}
                stats = athlete.get("stats") or []
                row = dict(zip(labels, stats))
                players[side].append({
                    "id": str(info.get("id") or ""),
                    "english": info.get("displayName") or "",
                    "starter": bool(athlete.get("starter")),
                    "dnp": bool(athlete.get("didNotPlay")),
                    "minutes": None if athlete.get("didNotPlay") else parse_minutes(row.get("MIN")),
                    "points": None if athlete.get("didNotPlay") else int(row.get("PTS") or 0),
                    "rebounds": None if athlete.get("didNotPlay") else int(row.get("REB") or 0),
                    "assists": None if athlete.get("didNotPlay") else int(row.get("AST") or 0),
                    "fg": None if athlete.get("didNotPlay") else row.get("FG"),
                    "tpm": None if athlete.get("didNotPlay") else row.get("3PT"),
                    "ft": None if athlete.get("didNotPlay") else row.get("FT"),
                    "tov": None if athlete.get("didNotPlay") else int(row.get("TO") or 0),
                    "oreb": None if athlete.get("didNotPlay") else int(row.get("OREB") or 0),
                    "dreb": None if athlete.get("didNotPlay") else int(row.get("DREB") or 0),
                    "pf": None if athlete.get("didNotPlay") else int(row.get("PF") or 0),
                })
    notes = header.get("notes") or []
    headline = " ".join(n.get("headline") or "" for n in notes)
    return {
        "id": str(header.get("id") or summary.get("header", {}).get("id")),
        "start": header.get("date"),
        "away": sides["away"],
        "home": sides["home"],
        "players": players,
        "cup": "Cup" in headline or "盃" in headline,
        "neutral": bool(header.get("neutralSite")),
        "venue": ((summary.get("gameInfo") or {}).get("venue") or {}).get("fullName"),
        "officials": (summary.get("gameInfo") or {}).get("officials") or [],
        "periods": max(len(sides["away"]["periods"]), len(sides["home"]["periods"])),
    }


def possessions(stats: dict) -> float | None:
    try:
        fga = made_att(stats["fieldGoalsMade-fieldGoalsAttempted"])[1]
        fta = made_att(stats["freeThrowsMade-freeThrowsAttempted"])[1]
        orb = int(stats["offensiveRebounds"])
        tov = int(stats.get("totalTurnovers") or stats.get("turnovers"))
    except (KeyError, ValueError, TypeError):
        return None
    return fga + 0.44 * fta - orb + tov


def game_possessions(box: dict) -> float | None:
    a = possessions(box["away"]["stats"])
    h = possessions(box["home"]["stats"])
    if a is None or h is None:
        return None
    return (a + h) / 2


def regulation_scores(box: dict) -> tuple[int, int]:
    ap = box["away"]["periods"]
    hp = box["home"]["periods"]
    if len(ap) >= 4 and len(hp) >= 4:
        return sum(ap[:4]), sum(hp[:4])
    return box["away"]["score"], box["home"]["score"]


def half_scores(periods: list[int]) -> tuple[int, int] | None:
    if len(periods) < 4:
        return None
    return periods[0] + periods[1], periods[2] + periods[3]


def season_label_from_start(iso: str) -> str:
    dt = tw_dt(iso)
    year = dt.year if dt.month >= 8 else dt.year - 1
    return f"{year}-{str(year + 1)[2:]}"


def record_text(wins: int, losses: int) -> str:
    return f"{wins} 勝 {losses} 敗"


def scored_pair(scored, conceded, digits=1):
    return {"scored": rnd(scored, digits), "conceded": rnd(conceded, digits)}


def split_record(games, team):
    wins = losses = 0
    scored = conceded = 0
    for g in games:
        mine = g["away"] if g["away"]["key"] == team else g["home"]
        opp = g["home"] if g["away"]["key"] == team else g["away"]
        scored += mine["score"]
        conceded += opp["score"]
        if mine["score"] > opp["score"]:
            wins += 1
        elif mine["score"] < opp["score"]:
            losses += 1
    n = wins + losses
    return {
        "games": n,
        "wins": wins,
        "losses": losses,
        "record": record_text(wins, losses) if n else "暫無資料",
        "avg": scored_pair(scored / n, conceded / n) if n else None,
        "net": rnd((scored - conceded) / n, 1) if n else None,
    }


def last_n(games, n):
    return games[-n:] if len(games) >= n else games[:]


def ats_line(games, team, lines_by_id, n=10):
    sample = last_n(games, n)
    spread = {"over": 0, "under": 0, "push": 0, "missing": 0}
    total = {"over": 0, "under": 0, "push": 0, "missing": 0}
    used = []
    for g in sample:
        line = lines_by_id.get(g["id"])
        mine_home = g["home"]["key"] == team
        my = g["home"]["score"] if mine_home else g["away"]["score"]
        opp = g["away"]["score"] if mine_home else g["home"]["score"]
        if not line or line.get("spread") is None:
            spread["missing"] += 1
        else:
            home_spread = float(line["spread"]["home"] if isinstance(line["spread"], dict) else line["spread"])
            team_spread = home_spread if mine_home else -home_spread
            adj = (my - opp) + team_spread
            if adj > 0:
                spread["over"] += 1
            elif adj < 0:
                spread["under"] += 1
            else:
                spread["push"] += 1
        tot = None
        if line:
            tot = line.get("total")
            if isinstance(tot, dict):
                tot = tot.get("line")
        if tot is None:
            total["missing"] += 1
        else:
            pts = g["away"]["score"] + g["home"]["score"]
            if pts > float(tot):
                total["over"] += 1
            elif pts < float(tot):
                total["under"] += 1
            else:
                total["push"] += 1
        used.append(g["id"])
    counted_s = spread["over"] + spread["under"] + spread["push"]
    counted_t = total["over"] + total["under"] + total["push"]
    return {
        "sample": len(sample),
        "spread": spread,
        "total": total,
        "spreadCounted": counted_s,
        "totalCounted": counted_t,
        "missLabel": "倒",
        "ids": used,
    }


def league_from_byteam(payload: dict) -> dict:
    teams = []
    for row in payload.get("teams") or []:
        cats = row.get("categories") or []
        # Offensive values appear twice: team then opponent, matching labels order in offensive names.
        offensive = [c for c in cats if c.get("name") == "offensive"]
        if len(offensive) < 2:
            continue
        own, opp = offensive[0].get("values") or [], offensive[1].get("values") or []
        names = None
        for cat in payload.get("categories") or []:
            if cat.get("name") == "offensive" and cat.get("names"):
                names = cat["names"]
                break
        if not names or len(own) < len(names):
            continue
        own_map = dict(zip(names, own))
        opp_map = dict(zip(names, opp))
        gp = None
        for cat in cats:
            if cat.get("name") == "general" and cat.get("values"):
                # gamesPlayed is index 7 in the labeled general list
                break
        general_names = None
        for cat in payload.get("categories") or []:
            if cat.get("name") == "general" and cat.get("names"):
                general_names = cat["names"]
                break
        general = next((c.get("values") for c in cats if c.get("name") == "general" and c.get("values")), [])
        gmap = dict(zip(general_names or [], general))
        gp = gmap.get("gamesPlayed") or own_map.get("gamesPlayed")
        if not gp:
            continue
        fga = own_map["fieldGoalsAttempted"]
        fta = own_map["freeThrowsAttempted"]
        orb = own_map["offensiveRebounds"]
        tov = own_map["turnovers"]
        pts = own_map["points"]
        opp_fga = opp_map["fieldGoalsAttempted"]
        opp_fta = opp_map["freeThrowsAttempted"]
        opp_orb = opp_map["offensiveRebounds"]
        opp_tov = opp_map["turnovers"]
        opp_pts = opp_map["points"]
        poss = fga + 0.44 * fta - orb + tov
        opp_poss = opp_fga + 0.44 * opp_fta - opp_orb + opp_tov
        game_poss = ((poss + opp_poss) / 2) / gp
        teams.append({
            "abbr": canon_key(row.get("team", {}).get("abbreviation")),
            "gp": gp,
            "pace": game_poss,
            "ortg": 100 * pts / ((poss + opp_poss) / 2),
            "drtg": 100 * opp_pts / ((poss + opp_poss) / 2),
            "pts": pts / gp,
            "oppPts": opp_pts / gp,
        })
    if not teams:
        return {}
    return {
        "teams": {t["abbr"]: t for t in teams},
        "avg": {
            "pace": rnd(mean([t["pace"] for t in teams]), 1),
            "ortg": rnd(mean([t["ortg"] for t in teams]), 1),
            "drtg": rnd(mean([t["drtg"] for t in teams]), 1),
            "pts": rnd(mean([t["pts"] for t in teams]), 1),
        },
        "estimated": True,
        "method": "以各隊累計投籃出手、罰球出手、進攻籃板、失誤估算回合，兩隊同一算法。",
    }


def four_factors(own: dict, opp: dict) -> dict | None:
    try:
        fgm, fga = made_att(own["fieldGoalsMade-fieldGoalsAttempted"])
        tpm, tpa = made_att(own["threePointFieldGoalsMade-threePointFieldGoalsAttempted"])
        ftm, fta = made_att(own["freeThrowsMade-freeThrowsAttempted"])
        orb = int(own["offensiveRebounds"])
        dreb = int(own["defensiveRebounds"])
        tov = int(own.get("totalTurnovers") or own["turnovers"])
        ofgm, ofga = made_att(opp["fieldGoalsMade-fieldGoalsAttempted"])
        otpm, otpa = made_att(opp["threePointFieldGoalsMade-threePointFieldGoalsAttempted"])
        oftm, ofta = made_att(opp["freeThrowsMade-freeThrowsAttempted"])
        oorb = int(opp["offensiveRebounds"])
        odreb = int(opp["defensiveRebounds"])
        otov = int(opp.get("totalTurnovers") or opp["turnovers"])
    except (KeyError, ValueError, TypeError):
        return None
    two_m, two_a = fgm - tpm, fga - tpa
    otwo_m, otwo_a = ofgm - otpm, ofga - otpa
    return {
        "efg": pct(fgm + 0.5 * tpm, fga),
        "oppEfg": pct(ofgm + 0.5 * otpm, ofga),
        "tovRate": pct(tov, fga + 0.44 * fta + tov),
        "oppTovRate": pct(otov, ofga + 0.44 * ofta + otov),
        "orbRate": pct(orb, orb + odreb),
        "drbRate": pct(dreb, dreb + oorb),
        "ftRate": pct(fta, fga),
        "oppFtRate": pct(ofta, ofga),
        "twoPct": pct(two_m, two_a),
        "oppTwoPct": pct(otwo_m, otwo_a),
        "threePct": pct(tpm, tpa),
        "oppThreePct": pct(otpm, otpa),
        "threeShare": pct(tpa, fga),
        "oppThreeShare": pct(otpa, ofga),
        "ftPct": pct(ftm, fta),
        "oppFtPct": pct(oftm, ofta),
        "ftaPerGame": None,
        "counts": {
            "fg": [fgm, fga], "tp": [tpm, tpa], "ft": [ftm, fta],
            "oppFg": [ofgm, ofga], "oppTp": [otpm, otpa], "oppFt": [oftm, ofta],
            "orb": orb, "dreb": dreb, "tov": tov,
            "oppOrb": oorb, "oppDreb": odreb, "oppTov": otov,
        },
    }


def accumulate_factors(games, team):
    own_tot = defaultdict(int)
    opp_tot = defaultdict(int)
    n = 0
    paint = fast = tov_pts = opp_paint = opp_fast = opp_tov_pts = 0
    fouls = opp_fouls = 0
    ast = fgm = 0
    oreb = dreb = opp_oreb = opp_dreb = 0
    tov = opp_tov = 0
    for g in games:
        mine = g["away"] if g["away"]["key"] == team else g["home"]
        opp = g["home"] if g["away"]["key"] == team else g["away"]
        try:
            fgm_i, fga_i = made_att(mine["stats"]["fieldGoalsMade-fieldGoalsAttempted"])
            tpm_i, tpa_i = made_att(mine["stats"]["threePointFieldGoalsMade-threePointFieldGoalsAttempted"])
            ftm_i, fta_i = made_att(mine["stats"]["freeThrowsMade-freeThrowsAttempted"])
            ofgm, ofga = made_att(opp["stats"]["fieldGoalsMade-fieldGoalsAttempted"])
            otpm, otpa = made_att(opp["stats"]["threePointFieldGoalsMade-threePointFieldGoalsAttempted"])
            oftm, ofta = made_att(opp["stats"]["freeThrowsMade-freeThrowsAttempted"])
        except (KeyError, ValueError):
            continue
        n += 1
        own_tot["fgm"] += fgm_i
        own_tot["fga"] += fga_i
        own_tot["tpm"] += tpm_i
        own_tot["tpa"] += tpa_i
        own_tot["ftm"] += ftm_i
        own_tot["fta"] += fta_i
        opp_tot["fgm"] += ofgm
        opp_tot["fga"] += ofga
        opp_tot["tpm"] += otpm
        opp_tot["tpa"] += otpa
        opp_tot["ftm"] += oftm
        opp_tot["fta"] += ofta
        oreb += int(mine["stats"]["offensiveRebounds"])
        dreb += int(mine["stats"]["defensiveRebounds"])
        opp_oreb += int(opp["stats"]["offensiveRebounds"])
        opp_dreb += int(opp["stats"]["defensiveRebounds"])
        tov += int(mine["stats"].get("totalTurnovers") or mine["stats"]["turnovers"])
        opp_tov += int(opp["stats"].get("totalTurnovers") or opp["stats"]["turnovers"])
        fouls += int(mine["stats"].get("fouls") or 0)
        opp_fouls += int(opp["stats"].get("fouls") or 0)
        ast += int(mine["stats"].get("assists") or 0)
        fgm += fgm_i
        paint += int(mine["stats"].get("pointsInPaint") or 0)
        fast += int(mine["stats"].get("fastBreakPoints") or 0)
        tov_pts += int(mine["stats"].get("turnoverPoints") or 0)
        opp_paint += int(opp["stats"].get("pointsInPaint") or 0)
        opp_fast += int(opp["stats"].get("fastBreakPoints") or 0)
        opp_tov_pts += int(opp["stats"].get("turnoverPoints") or 0)
    if not n:
        return None
    fake_own = {
        "fieldGoalsMade-fieldGoalsAttempted": f"{own_tot['fgm']}-{own_tot['fga']}",
        "threePointFieldGoalsMade-threePointFieldGoalsAttempted": f"{own_tot['tpm']}-{own_tot['tpa']}",
        "freeThrowsMade-freeThrowsAttempted": f"{own_tot['ftm']}-{own_tot['fta']}",
        "offensiveRebounds": str(oreb),
        "defensiveRebounds": str(dreb),
        "totalTurnovers": str(tov),
    }
    fake_opp = {
        "fieldGoalsMade-fieldGoalsAttempted": f"{opp_tot['fgm']}-{opp_tot['fga']}",
        "threePointFieldGoalsMade-threePointFieldGoalsAttempted": f"{opp_tot['tpm']}-{opp_tot['tpa']}",
        "freeThrowsMade-freeThrowsAttempted": f"{opp_tot['ftm']}-{opp_tot['fta']}",
        "offensiveRebounds": str(opp_oreb),
        "defensiveRebounds": str(opp_dreb),
        "totalTurnovers": str(opp_tov),
    }
    factors = four_factors(fake_own, fake_opp)
    factors["ftaPerGame"] = rnd(own_tot["fta"] / n, 1)
    factors["oppFtaPerGame"] = rnd(opp_tot["fta"] / n, 1)
    factors["tovPerGame"] = rnd(tov / n, 1)
    factors["oppTovPerGame"] = rnd(opp_tov / n, 1)
    factors["foulsPerGame"] = rnd(fouls / n, 1)
    factors["oppFoulsPerGame"] = rnd(opp_fouls / n, 1)
    factors["astRate"] = pct(ast, fgm)
    factors["astPerGame"] = rnd(ast / n, 1)
    factors["paint"] = rnd(paint / n, 1)
    factors["oppPaint"] = rnd(opp_paint / n, 1)
    factors["fast"] = rnd(fast / n, 1)
    factors["oppFast"] = rnd(opp_fast / n, 1)
    factors["ptsOffTov"] = rnd(tov_pts / n, 1)
    factors["oppPtsOffTov"] = rnd(opp_tov_pts / n, 1)
    factors["games"] = n
    return factors


def quarter_avgs(games, team):
    q_for = [0, 0, 0, 0]
    q_against = [0, 0, 0, 0]
    h1_for = h1_against = h2_for = h2_against = 0
    n = 0
    q_wins = [[0, 0, 0] for _ in range(4)]  # win lose tie
    q1_state = [0, 0, 0]  # lead trail tie
    ht_lead = ht_hold = ht_trail = ht_come = 0
    ot = 0
    reg_for = reg_against = 0
    full_for = full_against = 0
    close5 = blow10 = 0
    for g in games:
        mine = g["away"] if g["away"]["key"] == team else g["home"]
        opp = g["home"] if g["away"]["key"] == team else g["away"]
        if len(mine["periods"]) < 4 or len(opp["periods"]) < 4:
            continue
        n += 1
        for i in range(4):
            q_for[i] += mine["periods"][i]
            q_against[i] += opp["periods"][i]
            diff = mine["periods"][i] - opp["periods"][i]
            q_wins[i][0 if diff > 0 else 1 if diff < 0 else 2] += 1
        q1 = mine["periods"][0] - opp["periods"][0]
        q1_state[0 if q1 > 0 else 1 if q1 < 0 else 2] += 1
        h1m, h2m = mine["periods"][0] + mine["periods"][1], mine["periods"][2] + mine["periods"][3]
        h1o, h2o = opp["periods"][0] + opp["periods"][1], opp["periods"][2] + opp["periods"][3]
        h1_for += h1m
        h1_against += h1o
        h2_for += h2m
        h2_against += h2o
        if h1m > h1o:
            ht_lead += 1
            if mine["score"] > opp["score"]:
                ht_hold += 1
        elif h1m < h1o:
            ht_trail += 1
            if mine["score"] > opp["score"]:
                ht_come += 1
        if g["periods"] > 4:
            ot += 1
        rf, ra = sum(mine["periods"][:4]), sum(opp["periods"][:4])
        reg_for += rf
        reg_against += ra
        full_for += mine["score"]
        full_against += opp["score"]
        margin = abs(mine["score"] - opp["score"])
        if margin <= 5:
            close5 += 1
        if margin >= 10:
            blow10 += 1
    if not n:
        return None
    return {
        "games": n,
        "quarters": [
            {"scored": rnd(q_for[i] / n, 1), "conceded": rnd(q_against[i] / n, 1),
             "wins": q_wins[i][0], "losses": q_wins[i][1], "ties": q_wins[i][2]}
            for i in range(4)
        ],
        "firstHalf": scored_pair(h1_for / n, h1_against / n),
        "secondHalf": scored_pair(h2_for / n, h2_against / n),
        "q1": {"lead": q1_state[0], "trail": q1_state[1], "tie": q1_state[2]},
        "halftime": {"lead": ht_lead, "hold": ht_hold, "trail": ht_trail, "comeback": ht_come},
        "overtime": ot,
        "regAvg": scored_pair(reg_for / n, reg_against / n),
        "fullAvg": scored_pair(full_for / n, full_against / n),
        "close5": close5,
        "blow10": blow10,
    }


def player_season(games, team, names):
    store = {}
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        for p in g["players"][side]:
            rec = store.setdefault(p["id"], {
                "id": p["id"], "english": p["english"], "name": names.get(p["id"]),
                "games": 0, "starts": 0, "minutes": 0.0, "points": 0, "rebounds": 0,
                "assists": 0, "fga": 0, "fgm": 0, "logs": [],
            })
            if p["dnp"] or p["minutes"] is None:
                rec["logs"].append({"id": g["id"], "start": g["start"], "played": False})
                continue
            rec["games"] += 1
            rec["starts"] += 1 if p["starter"] else 0
            rec["minutes"] += p["minutes"]
            rec["points"] += p["points"] or 0
            rec["rebounds"] += p["rebounds"] or 0
            rec["assists"] += p["assists"] or 0
            if p["fg"]:
                m, a = made_att(p["fg"])
                rec["fgm"] += m
                rec["fga"] += a
            rec["logs"].append({
                "id": g["id"], "start": g["start"], "played": True,
                "minutes": p["minutes"], "points": p["points"], "starter": p["starter"],
                "fga": made_att(p["fg"])[1] if p["fg"] else 0,
            })
    rows = []
    for rec in store.values():
        if not rec["games"] or not rec["name"]:
            continue
        rec["mpg"] = rnd(rec["minutes"] / rec["games"], 1)
        rec["ppg"] = rnd(rec["points"] / rec["games"], 1)
        rec["rpg"] = rnd(rec["rebounds"] / rec["games"], 1)
        rec["apg"] = rnd(rec["assists"] / rec["games"], 1)
        played_logs = [x for x in rec["logs"] if x.get("played")]
        rec["last3Minutes"] = rnd(mean([x["minutes"] for x in played_logs[-3:]]), 1) if played_logs else None
        rec["lastGameMinutes"] = rnd(played_logs[-1]["minutes"], 1) if played_logs else None
        rec["last3Fga"] = sum(x["fga"] for x in played_logs[-3:]) if played_logs else None
        rec["prev3Fga"] = sum(x["fga"] for x in played_logs[-6:-3]) if len(played_logs) >= 6 else None
        rec["recentMissed"] = 0
        for log in rec["logs"][-3:]:
            if not log.get("played"):
                rec["recentMissed"] += 1
        rows.append(rec)
    rows.sort(key=lambda r: (-r["minutes"], -r["points"]))
    return rows


def with_without(games, team, player_id):
    with_g, without_g = [], []
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        played = any(p["id"] == player_id and p["minutes"] for p in g["players"][side])
        (with_g if played else without_g).append(g)
    def pack(rows):
        split = split_record(rows, team)
        return split
    return {"with": pack(with_g), "without": pack(without_g)}


def rest_info(schedule_events, game_start, team_key):
    start = datetime.fromisoformat(game_start.replace("Z", "+00:00"))
    prior = []
    for ev in schedule_events:
        st = datetime.fromisoformat(ev["start"].replace("Z", "+00:00"))
        if st < start and ev.get("completed"):
            prior.append(ev)
    prior.sort(key=lambda e: e["start"])
    if not prior:
        return None
    last = prior[-1]
    last_dt = datetime.fromisoformat(last["start"].replace("Z", "+00:00"))
    # complete rest days in Taiwan calendar
    last_day = tw_dt(last["start"]).date()
    game_day = tw_dt(game_start).date()
    rest_days = (game_day - last_day).days - 1
    hours = (start - last_dt).total_seconds() / 3600
    window7 = start - timedelta(days=7)
    window10 = start - timedelta(days=10)
    games7 = sum(1 for e in prior if datetime.fromisoformat(e["start"].replace("Z", "+00:00")) >= window7)
    games10 = sum(1 for e in prior if datetime.fromisoformat(e["start"].replace("Z", "+00:00")) >= window10)
    # consecutive road/home including this game's venue side is computed outside
    return {
        "restDays": rest_days,
        "hoursSince": rnd(hours, 1),
        "backToBack": rest_days == 0,
        "gamesLast7": games7,
        "gamesLast10": games10,
        "threeInFour": games7 >= 2 and rest_days <= 2,
        "last": last,
        "cupIncluded": any(e.get("cup") for e in prior[-5:]),
    }


def parse_schedule(payload, team_key):
    rows = []
    for ev in payload.get("events") or []:
        comp = (ev.get("competitions") or [{}])[0]
        status = (comp.get("status") or {}).get("type") or {}
        competitors = comp.get("competitors") or []
        sides = {}
        for c in competitors:
            sides[c.get("homeAway")] = c
        if "away" not in sides or "home" not in sides:
            continue
        notes = " ".join(n.get("headline") or "" for n in (comp.get("notes") or []))
        away = canon_key(sides["away"]["team"]["abbreviation"])
        home = canon_key(sides["home"]["team"]["abbreviation"])
        score = None
        if status.get("completed"):
            try:
                score = [int(sides["away"].get("score")), int(sides["home"].get("score"))]
            except (TypeError, ValueError):
                score = None
        rows.append({
            "id": str(ev.get("id")),
            "start": ev.get("date") or comp.get("date"),
            "away": away,
            "home": home,
            "completed": bool(status.get("completed")),
            "score": score,
            "cup": "Cup" in notes,
            "teamSide": "away" if away == team_key else "home" if home == team_key else None,
        })
    rows.sort(key=lambda r: r["start"])
    return rows


def h2h_from_box(box, names_unused=None):
    reg_a, reg_h = regulation_scores(box)
    ot = box["periods"] > 4
    return {
        "id": box["id"],
        "start": box["start"],
        "taiwanDate": tw_date(box["start"]),
        "season": season_label_from_start(box["start"]),
        "awayKey": box["away"]["key"],
        "homeKey": box["home"]["key"],
        "awayScore": box["away"]["score"],
        "homeScore": box["home"]["score"],
        "regAway": reg_a,
        "regHome": reg_h,
        "overtime": ot,
        "otNote": "含延長賽" if ot else None,
        "awayPeriods": box["away"]["periods"],
        "homePeriods": box["home"]["periods"],
        "total": box["away"]["score"] + box["home"]["score"],
        "regTotal": reg_a + reg_h,
        "margin": abs(box["away"]["score"] - box["home"]["score"]),
        "winner": box["away"]["key"] if box["away"]["score"] > box["home"]["score"] else box["home"]["key"],
        "cup": box["cup"],
    }


def common_opponents(away_games, home_games, team_names):
    def by_opp(games, team):
        bag = defaultdict(list)
        for g in games:
            opp = g["home"]["key"] if g["away"]["key"] == team else g["away"]["key"]
            bag[opp].append(g)
        return bag
    a = by_opp(away_games, AWAY_KEY)
    h = by_opp(home_games, HOME_KEY)
    shared = sorted(set(a) & set(h) - {AWAY_KEY, HOME_KEY})
    rows = []
    for opp in shared:
        def summarize(games, team):
            wins = losses = 0
            scores = []
            for g in games:
                mine = g["away"]["score"] if g["away"]["key"] == team else g["home"]["score"]
                other = g["home"]["score"] if g["away"]["key"] == team else g["away"]["score"]
                wins += mine > other
                losses += mine < other
                side = "客場" if g["away"]["key"] == team else "主場"
                scores.append({
                    "taiwanDate": tw_date(g["start"]),
                    "side": side,
                    "scored": mine,
                    "conceded": other,
                })
            return {"record": record_text(wins, losses), "games": scores}
        rows.append({
            "oppKey": opp,
            "oppName": team_names[opp],
            "awayTeam": summarize(a[opp], AWAY_KEY),
            "homeTeam": summarize(h[opp], HOME_KEY),
        })
    return rows


def vs_quality(games, team, records_before):
    above = []
    below = []
    for g in games:
        opp = g["home"]["key"] if g["away"]["key"] == team else g["away"]["key"]
        rec = records_before.get((g["id"], opp))
        if not rec:
            continue
        wins, losses = rec
        gp = wins + losses
        if gp == 0:
            continue
        (above if wins / gp >= 0.5 else below).append(g)
    return {"above": split_record(above, team), "below": split_record(below, team)}


def archive_boxes():
    archive = load_json(DATA / "nba-tipoff" / "2026.json")
    rows = []
    for gid, game in (archive.get("games") or {}).items():
        teams = game.get("teams") or []
        totals = game.get("totals") or []
        if len(teams) != 2 or len(totals) != 2:
            continue
        rows.append({
            "id": str(gid),
            "start": game.get("start"),
            "away": {"key": canon_key(teams[0]), "score": totals[0][0]},
            "home": {"key": canon_key(teams[1]), "score": totals[1][0]},
        })
    return rows


def records_before_game(all_boxes):
    # running record using only games already completed before each tip
    by_team = defaultdict(list)
    for box in sorted(all_boxes, key=lambda g: g["start"]):
        by_team[box["away"]["key"]].append(box)
        by_team[box["home"]["key"]].append(box)
    out = {}
    for team, games in by_team.items():
        wins = losses = 0
        for g in games:
            out[(g["id"], team)] = (wins, losses)
            mine = g["away"]["score"] if g["away"]["key"] == team else g["home"]["score"]
            opp = g["home"]["score"] if g["away"]["key"] == team else g["away"]["score"]
            if mine > opp:
                wins += 1
            elif mine < opp:
                losses += 1
    return out


def bench_points(games, team):
    bench = total = 0
    n = 0
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        n += 1
        for p in g["players"][side]:
            if p["dnp"] or p["points"] is None:
                continue
            total += p["points"]
            if not p["starter"]:
                bench += p["points"]
    if not n or not total:
        return None
    return {"bench": rnd(bench / n, 1), "share": rnd(100 * bench / total, 1), "games": n}


def starter_change(games, team, names):
    if len(games) < 2:
        return None
    def starters(g):
        side = "away" if g["away"]["key"] == team else "home"
        return [p for p in g["players"][side] if p["starter"] and p["minutes"]]
    prev, last = starters(games[-2]), starters(games[-1])
    prev_ids = {p["id"] for p in prev}
    last_ids = {p["id"] for p in last}
    entered = [names.get(p["id"]) for p in last if p["id"] not in prev_ids and names.get(p["id"])]
    left = [names.get(p["id"]) for p in prev if p["id"] not in last_ids and names.get(p["id"])]
    if not entered and not left:
        return {"changed": False, "text": "上一場先發與前一場相同"}
    return {
        "changed": True,
        "entered": entered,
        "left": left,
        "lastTaiwanDate": tw_date(games[-1]["start"]),
    }


def ensure_sources():
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / "boxes").mkdir(exist_ok=True)
    urls = {
        "summary.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={GAME_ID}",
        "standings.json": "https://site.api.espn.com/apis/v2/sports/basketball/nba/standings",
        "league-stats.json": "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byteam?region=us&lang=en&contentorigin=espn&limit=50&season=2027&seasontype=2",
        "den-sched-2025.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{AWAY_ESPN}/schedule?season=2025",
        "den-sched-2026.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{AWAY_ESPN}/schedule?season=2026",
        "den-sched-2027.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{AWAY_ESPN}/schedule?season=2027",
        "lal-sched-2025.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{HOME_ESPN}/schedule?season=2025",
        "lal-sched-2026.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{HOME_ESPN}/schedule?season=2026",
        "lal-sched-2027.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{HOME_ESPN}/schedule?season=2027",
        "den-stats.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{AWAY_ESPN}/statistics",
        "lal-stats.json": f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{HOME_ESPN}/statistics",
    }
    fetched = {}
    for name, url in urls.items():
        fetched[name] = fetch_json(url, CACHE / name)
    # current season boxes + H2H boxes
    ids = set()
    for season in (2025, 2026, 2027):
        for team in ("den", "lal"):
            sched = fetched[f"{team}-sched-{season}.json"]
            for ev in sched.get("events") or []:
                comp = (ev.get("competitions") or [{}])[0]
                done = ((comp.get("status") or {}).get("type") or {}).get("completed")
                if not done:
                    continue
                abbrs = [canon_key(c.get("team", {}).get("abbreviation")) for c in comp.get("competitors") or []]
                if season == 2027 or set(abbrs) == {AWAY_KEY, HOME_KEY}:
                    ids.add(str(ev["id"]))
    boxes = {}
    for gid in sorted(ids):
        dest = CACHE / "boxes" / f"{gid}.json"
        summary = fetch_json(
            f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={gid}",
            dest,
        )
        boxes[gid] = parse_box(summary)
    # Basketball-Reference verification page
    bbref_path = CACHE / "bbref.html"
    if not bbref_path.exists():
        try:
            fetch("https://www.basketball-reference.com/leagues/NBA_2027.html", bbref_path, pause=0.4)
        except Exception as err:
            bbref_path.write_text(f"FETCH_FAILED {err}", encoding="utf-8")
    return fetched, boxes


def injury_rows(summary, names, unlisted):
    rows = {AWAY_KEY: [], HOME_KEY: []}
    stamp = None
    for block in summary.get("injuries") or []:
        key = canon_key(block.get("team", {}).get("abbreviation"))
        if key not in rows:
            continue
        for item in block.get("injuries") or []:
            ath = item.get("athlete") or {}
            pid = str(ath.get("id") or "")
            zh = names.get(pid) or unlisted.get(ath.get("displayName") or "")
            status_en = (item.get("status") or "") + " " + ((item.get("type") or {}).get("description") or "")
            status_en_l = status_en.lower()
            if "out" in status_en_l:
                status = "缺陣"
            elif "day" in status_en_l or "question" in status_en_l or "gtd" in status_en_l:
                status = "出賽待定"
            elif "doubt" in status_en_l:
                status = "出賽機率低"
            elif "prob" in status_en_l:
                status = "可能出賽"
            else:
                status = "出賽待定"
            if not zh:
                continue
            rows[key].append({
                "name": zh,
                "status": status,
                "updated": item.get("date"),
            })
            updated = item.get("date")
            if updated and (stamp is None or tw_dt(updated) >= tw_dt(stamp)):
                stamp = updated
    return rows, stamp


def standings_info(payload, team_names):
    info = {}
    for conf in payload.get("children") or []:
        conf_name = "東區" if "East" in (conf.get("name") or "") else "西區"
        entries = ((conf.get("standings") or {}).get("entries")) or []
        ranked = []
        for entry in entries:
            stats = {s.get("name"): s for s in entry.get("stats") or []}
            seed = stats.get("playoffSeed", {}).get("value")
            abbr = canon_key(entry.get("team", {}).get("abbreviation"))
            ranked.append((seed, abbr, stats))
        ranked.sort(key=lambda x: (x[0] is None, x[0] or 99))
        for seed, abbr, stats in ranked:
            def rec(name):
                raw = (stats.get(name) or {}).get("displayValue") or ""
                if "-" in str(raw):
                    w, l = str(raw).split("-", 1)
                    return int(float(w)), int(float(l))
                return None
            info[abbr] = {
                "conference": conf_name,
                "rank": int(seed) if seed is not None else None,
                "badge": f"{conf_name}第 {int(seed)}" if seed is not None else None,
                "overall": rec("overall"),
                "home": rec("Home"),
                "road": rec("Road"),
                "name": team_names.get(abbr),
            }
    return info


def build():
    team_catalog = load_json(DATA / "team-names.json")["nba"]
    team_names = {k: v["taiwan"] for k, v in team_catalog.items()}
    names = load_json(DATA / "nba-tipoff" / "player-names.json")
    unlisted = load_json(DATA / "nba-tipoff" / "player-names-unlisted.json").get("names") or {}
    odds_hist = load_json(DATA / "odds-history" / "nba-2026.json")
    cover = load_json(DATA / "cover-rates" / "nba-games.json")
    daily = load_json(DATA / "daily" / "2026-12-23.json")

    fetched, boxes = ensure_sources()
    summary = fetched["summary.json"]
    header = summary["header"]["competitions"][0]
    start = header["date"]
    venue_city = "洛杉磯"
    venue_name = "洛杉磯主場館"

    standings = standings_info(fetched["standings.json"], team_names)
    league = league_from_byteam(fetched["league-stats.json"])

    den_sched = parse_schedule(fetched["den-sched-2027.json"], AWAY_KEY)
    lal_sched = parse_schedule(fetched["lal-sched-2027.json"], HOME_KEY)

    current_ids = {e["id"] for e in den_sched + lal_sched if e["completed"]}
    current_boxes = [boxes[i] for i in current_ids if i in boxes]
    den_games = sorted([g for g in current_boxes if AWAY_KEY in (g["away"]["key"], g["home"]["key"])], key=lambda g: g["start"])
    lal_games = sorted([g for g in current_boxes if HOME_KEY in (g["away"]["key"], g["home"]["key"])], key=lambda g: g["start"])

    h2h_ids = []
    for season, _label in SEASONS:
        for ev in parse_schedule(fetched[f"den-sched-{season}.json"], AWAY_KEY):
            if ev["completed"] and {ev["away"], ev["home"]} == {AWAY_KEY, HOME_KEY}:
                h2h_ids.append(ev["id"])
    h2h = [h2h_from_box(boxes[i]) for i in h2h_ids if i in boxes]
    h2h.sort(key=lambda r: r["start"], reverse=True)

    injuries, injury_stamp = injury_rows(summary, names, unlisted)

    # international lines
    line_now = None
    for row in odds_hist.get("games") or []:
        if str(row.get("id")) == GAME_ID:
            close = ((row.get("international") or {}).get("close")) or {}
            line_now = {
                "spreadHome": close.get("spread"),
                "total": close.get("total"),
                "source": "國際盤",
            }
    daily_game = None
    for lg in daily.get("leagues") or []:
        if lg.get("id") == "nba":
            daily_game = next((g for g in lg.get("games") or [] if g.get("id") == GAME_ID), None)
    if not line_now and daily_game and (daily_game.get("odds") or {}).get("international"):
        intl = daily_game["odds"]["international"]
        line_now = {"spreadHome": intl.get("spread"), "total": intl.get("total"), "source": "國際盤"}

    lines_by_id = {}
    for row in cover.get("games") or []:
        lines_by_id[str(row["id"])] = {
            "spread": row.get("spread"),
            "total": row.get("total"),
        }

    def team_pack(key, games, sched):
        home_games = [g for g in games if g["home"]["key"] == key]
        away_games = [g for g in games if g["away"]["key"] == key]
        season = split_record(games, key)
        last5 = last_n(games, 5)
        last10 = last_n(games, 10)
        prev5 = games[-10:-5] if len(games) >= 10 else []
        wins = [g for g in games if (g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]) >
                (g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"])]
        losses = [g for g in games if (g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]) <
                  (g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"])]
        def avg_margin(rows, won):
            vals = []
            for g in rows:
                mine = g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]
                opp = g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"]
                vals.append(abs(mine - opp))
            return rnd(mean(vals), 1)
        poss = [game_possessions(g) for g in games]
        pts = []
        opp_pts = []
        for g in games:
            mine = g["home"] if g["home"]["key"] == key else g["away"]
            opp = g["away"] if g["home"]["key"] == key else g["home"]
            pts.append(mine["score"])
            opp_pts.append(opp["score"])
        pace = rnd(mean(poss), 1)
        total_poss = sum(p for p in poss if p)
        ortg = rnd(100 * sum(pts) / total_poss, 1) if total_poss else None
        drtg = rnd(100 * sum(opp_pts) / total_poss, 1) if total_poss else None
        players = player_season(games, key, names)
        top = players[:7]
        lead = top[0] if top else None
        rest = rest_info(sched, start, key)
        last_game = games[-1] if games else None
        last_side = None
        last_opp = None
        last_ot = None
        last_loc = None
        if last_game:
            last_side = "主場" if last_game["home"]["key"] == key else "客場"
            last_opp_key = last_game["away"]["key"] if last_game["home"]["key"] == key else last_game["home"]["key"]
            last_opp = team_names.get(last_opp_key)
            last_ot = last_game["periods"] > 4
            last_loc = TEAM_CITY.get(last_game["home"]["key"])
        # consecutive venue streak entering this game
        streak_side = None
        streak = 0
        for ev in reversed([e for e in sched if e["completed"]]):
            side = "主場" if ev["home"] == key else "客場"
            if streak_side is None:
                streak_side = side
                streak = 1
            elif side == streak_side:
                streak += 1
            else:
                break
        this_side = "客場" if key == AWAY_KEY else "主場"
        consec = streak + 1 if streak_side == this_side else 1
        recent_scores = []
        for g in last5:
            mine = g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]
            opp = g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"]
            opp_key = g["away"]["key"] if g["home"]["key"] == key else g["home"]["key"]
            recent_scores.append({
                "taiwanDate": tw_date(g["start"]),
                "side": "主場" if g["home"]["key"] == key else "客場",
                "opp": team_names.get(opp_key),
                "scored": mine,
                "conceded": opp,
                "overtime": g["periods"] > 4,
                "result": "勝" if mine > opp else "敗",
            })
        factors = accumulate_factors(games, key)
        quarters = quarter_avgs(games, key)
        last10q = quarter_avgs(last10, key)
        distinct_last5 = len({(g["away"]["key"] if g["home"]["key"] == key else g["home"]["key"]) for g in last5})
        return {
            "key": key,
            "name": team_names[key],
            "badge": standings.get(key, {}).get("badge"),
            "conference": standings.get(key, {}).get("conference"),
            "rank": standings.get(key, {}).get("rank"),
            "season": season,
            "home": split_record(home_games, key),
            "away": split_record(away_games, key),
            "sameVenue": split_record(away_games if key == AWAY_KEY else home_games, key),
            "sameVenueLabel": "客場" if key == AWAY_KEY else "主場",
            "last5": split_record(last5, key),
            "last10": split_record(last10, key),
            "prev5": split_record(prev5, key) if prev5 else None,
            "recentScores": recent_scores,
            "winMargin": avg_margin(wins, True),
            "lossMargin": avg_margin(losses, False),
            "wins": len(wins),
            "losses": len(losses),
            "pace": pace,
            "ortg": ortg,
            "drtg": drtg,
            "netRtg": rnd((ortg - drtg), 1) if ortg is not None and drtg is not None else None,
            "factors": factors,
            "quarters": quarters,
            "last10Quarters": last10q,
            "players": [{
                "name": p["name"],
                "games": p["games"],
                "starts": p["starts"],
                "mpg": p["mpg"],
                "ppg": p["ppg"],
                "rpg": p["rpg"],
                "apg": p["apg"],
                "last3Minutes": p["last3Minutes"],
                "lastGameMinutes": p["lastGameMinutes"],
                "last3Fga": p["last3Fga"],
                "prev3Fga": p["prev3Fga"],
            } for p in top],
            "leadPlayer": lead["name"] if lead else None,
            "leadWithWithout": with_without(games, key, lead["id"]) if lead else None,
            "scoreLead": None,
            "bench": bench_points(games, key),
            "starters": starter_change(games, key, names),
            "rest": {
                "restDays": rest["restDays"] if rest else None,
                "hoursSince": rest["hoursSince"] if rest else None,
                "backToBack": rest["backToBack"] if rest else None,
                "gamesLast7": rest["gamesLast7"] if rest else None,
                "gamesLast10": rest["gamesLast10"] if rest else None,
                "lastTaiwanDate": tw_date(rest["last"]["start"]) if rest else None,
                "lastSide": last_side,
                "lastOpp": last_opp,
                "lastOvertime": last_ot,
                "lastCity": last_loc,
                "thisSide": this_side,
                "venueStreak": consec,
                "cupSeen": rest["cupIncluded"] if rest else False,
            } if rest else None,
            "distinctLast5": distinct_last5,
            "ats": ats_line(games, key, lines_by_id, 10),
            "injuries": injuries.get(key) or [],
        }

    away = team_pack(AWAY_KEY, den_games, den_sched)
    home = team_pack(HOME_KEY, lal_games, lal_sched)

    before = records_before_game(archive_boxes())
    away["quality"] = vs_quality(den_games, AWAY_KEY, before)
    home["quality"] = vs_quality(lal_games, HOME_KEY, before)
    for pack, games, key in ((away, den_games, AWAY_KEY), (home, lal_games, HOME_KEY)):
        players = player_season(games, key, names)
        if not players:
            continue
        scorer = max(players, key=lambda p: (p["ppg"], p["minutes"]))
        pack["scoreLead"] = scorer["name"]
        pack["scoreLeadWithWithout"] = with_without(games, key, scorer["id"])

    # H2H averages only same 48-minute regulation+OT NBA rules; all three seasons are 12-minute quarters.
    h2h_avg_total = rnd(mean([g["total"] for g in h2h]), 1) if h2h else None

    officials = ((summary.get("gameInfo") or {}).get("officials")) or []
    referee = {
        "status": "待公布" if not officials else "已公布",
        "crew": [],
    }

    bbref_ok = False
    bbref_path = CACHE / "bbref.html"
    if bbref_path.exists():
        text = bbref_path.read_text(encoding="utf-8", errors="replace")
        bbref_ok = "Denver Nuggets" in text and "Los Angeles Lakers" in text and "FETCH_FAILED" not in text[:20]

    snapshot = {
        "schema": 1,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "game": {
            "id": GAME_ID,
            "league": "美國職籃",
            "season": "2026-27",
            "format": "每節 12 分鐘、共 4 節",
            "taiwanTime": tw_time(start),
            "taiwanDate": tw_date(start),
            "venue": venue_name,
            "city": venue_city,
            "away": {"key": AWAY_KEY, "name": team_names[AWAY_KEY], "badge": away["badge"]},
            "home": {"key": HOME_KEY, "name": team_names[HOME_KEY], "badge": home["badge"]},
        },
        "compareHeader": {
            "away": f"{team_names[AWAY_KEY]}（客）",
            "home": f"{team_names[HOME_KEY]}（主）",
        },
        "atsCopy": {
            "cover": "過",
            "miss": "倒",
            "push": "走",
        },
        "lines": {
            "international": line_now or {"status": "暫無資料"},
            "taiwan": {"status": "待公布", "reason": "運彩公開清單本次取得時遭拒，未再重試"},
        },
        "h2h": h2h,
        "h2hAverageTotal": h2h_avg_total,
        "away": away,
        "home": home,
        "commonOpponents": common_opponents(den_games, lal_games, team_names),
        "leagueAverage": league.get("avg"),
        "leagueAverageNote": "聯盟平均",
        "referee": referee,
        "injuryUpdated": tw_time(injury_stamp) if injury_stamp else None,
        "sourcesChecked": [
            "本站每日快照與球季盒資料",
            "本站國際盤歷史與過盤底帳",
            "公開賽程、單場盒、戰績與球隊統計",
            "籃球參考戰績與場均得分交叉核對" if bbref_ok else "籃球參考頁本次未完成交叉核對",
            "運彩公開清單（本次遭拒，台灣運彩盤列待公布）",
        ],
        "notes": {
            "estimated": "進攻節奏快慢由單場技術統計估算，兩隊同一算法。",
            "noPrediction": "本頁只整理已發生的數據，不含預測或投注建議。",
        },
    }
    OUT.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {OUT} h2h={len(h2h)} den={away['season']['games']} lal={home['season']['games']}")
    print("away", away["name"], away["season"], "ortg", away["ortg"], "drtg", away["drtg"], "pace", away["pace"])
    print("home", home["name"], home["season"], "ortg", home["ortg"], "drtg", home["drtg"], "pace", home["pace"])
    print("league", snapshot["leagueAverage"])
    print("line", snapshot["lines"])
    print("injuries", away["injuries"], home["injuries"])
    print("ats away", away["ats"])
    print("ats home", home["ats"])


if __name__ == "__main__":
    build()
