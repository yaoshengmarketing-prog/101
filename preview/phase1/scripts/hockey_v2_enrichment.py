#!/usr/bin/env python3
"""NHL 北美冰球完整版數據計算模組（官方 NHL API 為主，無禁用來源）。"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import statistics
from typing import Any, Callable


TAIPEI = timezone(timedelta(hours=8))

TIER_LABELS = {
    "top": "前段強隊（前 1/3）",
    "mid": "中段球隊（中 1/3）",
    "bot": "後段球隊（後 1/3）",
}

REST_LABELS = {
    "b2b": "背靠背（休 0 天）",
    "rest1": "休 1 天",
    "rest2": "休 2 天",
    "rest3plus": "休 3 天以上",
}

POS_ZH = {
    "C": "中鋒",
    "L": "左翼",
    "R": "右翼",
    "LW": "左翼",
    "RW": "右翼",
    "D": "後衛",
    "G": "守門員",
    "F": "前鋒",
}


def _avg(vals: list[float | int | None], digits: int = 2) -> float | None:
    clean = [float(v) for v in vals if v is not None]
    if not clean:
        return None
    return round(sum(clean) / len(clean), digits)


def _median(vals: list[float | int | None], digits: int = 1) -> float | None:
    clean = [float(v) for v in vals if v is not None]
    if not clean:
        return None
    return round(float(statistics.median(clean)), digits)


def _pct(num: int | float, den: int | float, digits: int = 1) -> float | None:
    if not den:
        return None
    return round(100.0 * float(num) / float(den), digits)


def _parse_slash(text: Any) -> tuple[int, int]:
    if not text:
        return (0, 0)
    parts = str(text).split("/")
    if len(parts) != 2:
        return (0, 0)
    try:
        return (int(parts[0]), int(parts[1]))
    except ValueError:
        return (0, 0)


def _parse_toi_sec(text: Any) -> int:
    if not text:
        return 0
    if isinstance(text, (int, float)):
        return int(round(float(text)))
    s = str(text).strip()
    parts = s.split(":")
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + int(parts[1])
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except ValueError:
        return 0
    return 0


def format_toi(sec: int | float | None) -> str:
    if sec is None or sec <= 0:
        return ""
    s = int(round(float(sec)))
    return f"{s // 60}:{s % 60:02d}"


def _parse_utc_offset_hours(text: str | None) -> float | None:
    if not text:
        return None
    s = str(text).strip()
    if len(s) < 3:
        return None
    sign = -1 if s[0] == "-" else 1
    body = s[1:] if s[0] in "+-" else s
    parts = body.split(":")
    try:
        h = int(parts[0])
        m = int(parts[1]) if len(parts) > 1 else 0
        return sign * (h + m / 60.0)
    except ValueError:
        return None


def _time_to_sec(mmss: str | None) -> int | None:
    if not mmss or ":" not in str(mmss):
        return None
    p = str(mmss).split(":")
    try:
        return int(p[0]) * 60 + int(p[1])
    except ValueError:
        return None


def extract_compact_game(landing: dict, rail: dict, boxscore: dict | None, canon_fn: Callable[[str | None], str | None]) -> dict:
    """從 NHL landing + right-rail + boxscore 提取精簡完賽明細（供固定快取重用）。"""
    away = canon_fn((landing.get("awayTeam") or {}).get("abbrev"))
    home = canon_fn((landing.get("homeTeam") or {}).get("abbrev"))
    state = landing.get("gameState") or ""
    is_final = state in ("OFF", "FINAL")

    # Scoring events
    scoring = []
    ot_duration_sec = None
    for period in ((landing.get("summary") or {}).get("scoring") or []):
        pdesc = period.get("periodDescriptor") or {}
        ptype = pdesc.get("periodType") or "REG"
        pnum = int(pdesc.get("number") or 0)
        for g in period.get("goals") or []:
            team = canon_fn((g.get("teamAbbrev") or {}).get("default"))
            t_str = g.get("timeInPeriod") or ""
            t_sec = _time_to_sec(t_str)
            if ptype == "OT" and t_sec is not None:
                ot_duration_sec = t_sec
            assists = []
            for a in g.get("assists") or []:
                aname = f"{(a.get('firstName') or {}).get('default', '')} {(a.get('lastName') or {}).get('default', '')}".strip()
                assists.append({"id": a.get("playerId"), "name": aname})
            sname = f"{(g.get('firstName') or {}).get('default', '')} {(g.get('lastName') or {}).get('default', '')}".strip()
            scoring.append({
                "p": pnum,
                "pt": ptype,
                "t": t_str,
                "sec": t_sec,
                "team": team,
                "str": g.get("strength") or "ev",
                "sit": str(g.get("situationCode") or ""),
                "en": g.get("goalModifier") == "empty-net",
                "sid": g.get("playerId"),
                "sname": sname,
                "assists": assists,
            })
    last_pt = ((landing.get("gameOutcome") or {}).get("lastPeriodType")) or "REG"
    if last_pt == "SO":
        ot_duration_sec = 300  # 打滿 5 分鐘延長後進入射門決勝

    # Penalties from landing.summary.penalties
    pen_count = {"away": 0, "home": 0}
    pen_min = {"away": 0, "home": 0}
    for period in ((landing.get("summary") or {}).get("penalties") or []):
        for p in period.get("penalties") or []:
            t = canon_fn((p.get("teamAbbrev") or {}).get("default"))
            dur = int(p.get("duration") or 0)
            if t == away:
                pen_count["away"] += 1
                pen_min["away"] += dur
            elif t == home:
                pen_count["home"] += 1
                pen_min["home"] += dur

    # Linescore periods
    periods = []
    for item in ((rail.get("linescore") or {}).get("byPeriod") or []):
        desc = item.get("periodDescriptor") or {}
        if desc.get("periodType") == "REG":
            periods.append([int(item.get("away") or 0), int(item.get("home") or 0)])
    if len(periods) != 3:
        periods = None

    # Shots by period
    shots_by_period = {"away": [], "home": []}
    for item in (rail.get("shotsByPeriod") or []):
        desc = item.get("periodDescriptor") or {}
        if desc.get("periodType") == "REG":
            shots_by_period["away"].append(int(item.get("away") or 0))
            shots_by_period["home"].append(int(item.get("home") or 0))
    if len(shots_by_period["away"]) != 3:
        shots_by_period = None

    # Team game stats from right-rail
    tstats: dict[str, Any] = {}
    for item in (rail.get("teamGameStats") or []):
        cat = item.get("category")
        if cat:
            tstats[cat] = [item.get("awayValue"), item.get("homeValue")]

    # Game info: referees & head coaches
    ginfo = rail.get("gameInfo") or {}
    refs = []
    for r in (ginfo.get("referees") or []):
        full = r.get("fullName") or {}
        ref_name = ((full.get("default") if isinstance(full, dict) else str(full)) or r.get("default") or "").strip()
        if ref_name:
            refs.append(ref_name)
    coaches = {
        "away": (((ginfo.get("awayTeam") or {}).get("headCoach") or {}).get("default") or "").strip(),
        "home": (((ginfo.get("homeTeam") or {}).get("headCoach") or {}).get("default") or "").strip(),
    }

    # Boxscore goalies + skater ids played
    goalies_box: dict[str, list[dict]] = {"away": [], "home": []}
    skaters_played: dict[str, list[int]] = {"away": [], "home": []}
    if boxscore:
        pstats = boxscore.get("playerByGameStats") or {}
        for side_key, box_key in (("away", "awayTeam"), ("home", "homeTeam")):
            side_data = pstats.get(box_key) or {}
            for g in side_data.get("goalies") or []:
                toi_sec = _parse_toi_sec(g.get("toi"))
                if toi_sec <= 0 and not g.get("starter"):
                    continue
                ev_sv, ev_sa = _parse_slash(g.get("evenStrengthShotsAgainst"))
                pp_sv, pp_sa = _parse_slash(g.get("powerPlayShotsAgainst"))
                sh_sv, sh_sa = _parse_slash(g.get("shorthandedShotsAgainst"))
                sa = int(g.get("shotsAgainst") or (ev_sa + pp_sa + sh_sa))
                sv = int(g.get("saves") or (ev_sv + pp_sv + sh_sv))
                ga = int(g.get("goalsAgainst") or max(sa - sv, 0))
                goalies_box[side_key].append({
                    "id": g.get("playerId"),
                    "name": ((g.get("name") or {}).get("default") or "").strip(),
                    "starter": bool(g.get("starter")),
                    "toiSec": toi_sec,
                    "sa": sa,
                    "sv": sv,
                    "ga": ga,
                    "evSv": ev_sv, "evSa": ev_sa,
                    "ppSv": pp_sv, "ppSa": pp_sa,
                    "shSv": sh_sv, "shSa": sh_sa,
                    "dec": g.get("decision") or "",
                })
            for group in ("forwards", "defense"):
                for sk in side_data.get(group) or []:
                    pid = sk.get("playerId")
                    if pid is not None and _parse_toi_sec(sk.get("toi")) > 0:
                        skaters_played[side_key].append(int(pid))

    return {
        "v": 3,
        "final": is_final,
        "away": away,
        "home": home,
        "awayScore": (landing.get("awayTeam") or {}).get("score"),
        "homeScore": (landing.get("homeTeam") or {}).get("score"),
        "start": landing.get("startTimeUTC"),
        "zone": landing.get("venueTimezone"),
        "utcOffset": landing.get("venueUTCOffset"),
        "lastPeriodType": last_pt,
        "otDurationSec": ot_duration_sec,
        "periods": periods,
        "shotsByPeriod": shots_by_period,
        "scoring": scoring,
        "penalties": {"count": pen_count, "min": pen_min},
        "tstats": tstats,
        "refs": refs,
        "coaches": coaches,
        "goalies": goalies_box,
        "skatersPlayed": skaters_played,
    }


def wildcard_and_league_stats(standings_payload: dict, canon_fn: Callable[[str | None], str | None]) -> tuple[dict[str, dict], dict]:
    """從 NHL standings/now 計算每隊距外卡/季後賽線積分差 (#8) 與全聯盟平均 (#39)。"""
    rows = standings_payload.get("standings") or []
    by_conf: dict[str, list[dict]] = defaultdict(list)
    total_gp = 0
    total_gf = 0
    total_ga = 0
    team_extra: dict[str, dict] = {}
    for r in rows:
        key = canon_fn((r.get("teamAbbrev") or {}).get("default"))
        if not key:
            continue
        gp = int(r.get("gamesPlayed") or 0)
        gf = int(r.get("goalFor") or 0)
        ga = int(r.get("goalAgainst") or 0)
        pts = int(r.get("points") or 0)
        conf = r.get("conferenceName") or ""
        div_seq = int(r.get("divisionSequence") or 0)
        wc_seq = int(r.get("wildcardSequence") or 0)
        conf_seq = int(r.get("conferenceSequence") or 0)
        total_gp += gp
        total_gf += gf
        total_ga += ga
        item = {
            "key": key,
            "conf": conf,
            "pts": pts,
            "gp": gp,
            "divSeq": div_seq,
            "wcSeq": wc_seq,
            "confSeq": conf_seq,
            "ptPct": float(r.get("pointPctg") or 0.0),
        }
        by_conf[conf].append(item)

    for conf, items in by_conf.items():
        # Wildcard cutoff = points of the 2nd wildcard team (wildcardSequence == 2)
        wc2 = next((x for x in items if x["wcSeq"] == 2), None)
        wc3 = next((x for x in items if x["wcSeq"] == 3), None)
        if not wc2:
            # Fallback: 8th team in conference
            ordered = sorted(items, key=lambda x: (-x["pts"], -x["ptPct"]))
            wc2 = ordered[7] if len(ordered) > 7 else (ordered[-1] if ordered else None)
            wc3 = ordered[8] if len(ordered) > 8 else None
        cutoff_pts = wc2["pts"] if wc2 else 0
        chase_pts = wc3["pts"] if wc3 else cutoff_pts
        for x in items:
            in_playoffs = (x["divSeq"] in (1, 2, 3)) or (x["wcSeq"] in (1, 2))
            if in_playoffs:
                diff = x["pts"] - chase_pts
                label = f"季後賽區內（領先外卡線 +{diff} 分）" if diff > 0 else "季後賽區內（與外卡線同分）"
            else:
                diff = x["pts"] - cutoff_pts
                label = f"落後外卡線 {abs(diff)} 分" if diff < 0 else "與外卡線同分"
            team_extra[x["key"]] = {
                "inPlayoffs": in_playoffs,
                "playoffGap": diff,
                "playoffGapText": label,
                "divSeq": x["divSeq"],
                "wcSeq": x["wcSeq"],
                "confSeq": x["confSeq"],
            }

    league_avg = {
        "avgGoalsFor": round(total_gf / total_gp, 2) if total_gp else None,
        "avgGoalsAgainst": round(total_ga / total_gp, 2) if total_gp else None,
        "avgTotalGoals": round((total_gf + total_ga) / total_gp, 2) if total_gp else None,
        "teamGames": total_gp,
    }
    return team_extra, league_avg


def build_standings_timeline(
    all_sched_games: list[dict],
    canon_fn: Callable[[str | None], str | None],
) -> tuple[dict[tuple[int, str], str], dict[str, str]]:
    """逐場重播本季完賽紀錄，算出每場「開打前」的聯盟排名三分位（前 1/3、中 1/3、後 1/3）。"""
    seen: dict[int, dict] = {}
    for g in all_sched_games:
        if int(g.get("gameType") or 0) != 2:
            continue
        if g.get("gameState") not in ("OFF", "FINAL"):
            continue
        gid = int(g.get("id") or 0)
        if not gid or gid in seen:
            continue
        away = canon_fn((g.get("awayTeam") or {}).get("abbrev"))
        home = canon_fn((g.get("homeTeam") or {}).get("abbrev"))
        ascr = (g.get("awayTeam") or {}).get("score")
        hscr = (g.get("homeTeam") or {}).get("score")
        start = g.get("startTimeUTC")
        if not away or not home or ascr is None or hscr is None or not start:
            continue
        last_pt = ((g.get("gameOutcome") or {}).get("lastPeriodType")) or "REG"
        seen[gid] = {
            "id": gid, "start": start, "away": away, "home": home,
            "ascr": int(ascr), "hscr": int(hscr), "lastPt": last_pt,
        }

    ordered = sorted(seen.values(), key=lambda x: (x["start"], x["id"]))
    pts: dict[str, int] = defaultdict(int)
    gp: dict[str, int] = defaultdict(int)
    gd: dict[str, int] = defaultdict(int)
    teams_all: set[str] = set()
    for g in ordered:
        teams_all.add(g["away"])
        teams_all.add(g["home"])

    def _current_tiers() -> dict[str, str]:
        ranked = sorted(
            teams_all,
            key=lambda t: (-(pts[t] / (gp[t] * 2.0) if gp[t] else 0.5), -pts[t], -gd[t], t),
        )
        n = len(ranked)
        c1 = max(1, round(n / 3))
        c2 = max(c1 + 1, round(2 * n / 3))
        out = {}
        for idx, t in enumerate(ranked):
            if idx < c1:
                out[t] = "top"
            elif idx < c2:
                out[t] = "mid"
            else:
                out[t] = "bot"
        return out

    pre_game_tier: dict[tuple[int, str], str] = {}
    for g in ordered:
        tiers = _current_tiers()
        pre_game_tier[(g["id"], g["away"])] = tiers.get(g["away"], "mid")
        pre_game_tier[(g["id"], g["home"])] = tiers.get(g["home"], "mid")
        # Update standings after this game
        a, h = g["away"], g["home"]
        gp[a] += 1
        gp[h] += 1
        gd[a] += g["ascr"] - g["hscr"]
        gd[h] += g["hscr"] - g["ascr"]
        is_ot = g["lastPt"] in ("OT", "SO")
        if g["ascr"] > g["hscr"]:
            pts[a] += 2
            if is_ot:
                pts[h] += 1
        elif g["hscr"] > g["ascr"]:
            pts[h] += 2
            if is_ot:
                pts[a] += 1

    return pre_game_tier, _current_tiers()


def _eval_row_odds(r: dict, key: str) -> tuple[str | None, str | None, bool | None]:
    """對單場回傳 (spread_res: 過/倒/走, total_res: 大/小/走, is_fav: bool|None)。"""
    intl = (((r.get("lines") or {}).get("international") or {}).get("regulation") or {}).get("markets") or {}
    spread_res = None
    total_res = None
    is_fav = None
    sp = (intl.get("spread") or {}).get("line")
    if sp is not None:
        try:
            home_line = float(sp)
            team_line = home_line if r["home"] else -home_line
            is_fav = team_line < 0
            diff = (r["fgf"] - r["fga"]) + team_line
            if diff > 0:
                spread_res = "過"
            elif diff < 0:
                spread_res = "倒"
            else:
                spread_res = "走"
        except (TypeError, ValueError):
            pass
    tot = (intl.get("total") or {}).get("line")
    if tot is not None:
        try:
            tline = float(tot)
            total_goals = r["fgf"] + r["fga"]
            if total_goals > tline:
                total_res = "大"
            elif total_goals < tline:
                total_res = "小"
            else:
                total_res = "走"
        except (TypeError, ValueError):
            pass
    return spread_res, total_res, is_fav


def _fmt_ats(c: int, l: int, p: int) -> str:
    if c + l + p == 0:
        return ""
    return f"{c} 過 {l} 倒 {p} 走" if p > 0 else f"{c} 過 {l} 倒"


def _fmt_ou(o: int, u: int, p: int) -> str:
    if o + u + p == 0:
        return ""
    return f"{o} 大 {u} 小 {p} 走" if p > 0 else f"{o} 大 {u} 小"


def _bucket_summary(rows: list[dict], key: str) -> dict | None:
    if not rows:
        return None
    n = len(rows)
    rw = sum(1 for r in rows if r["gf"] > r["ga"])
    rt = sum(1 for r in rows if r["gf"] == r["ga"])
    rl = sum(1 for r in rows if r["gf"] < r["ga"])
    fw = sum(1 for r in rows if r["fgf"] > r["fga"])
    fl = sum(1 for r in rows if r["fgf"] < r["fga"])
    sc = sl = sp = to = tu = tp = 0
    for r in rows:
        sres, tres, _ = _eval_row_odds(r, key)
        if sres == "過": sc += 1
        elif sres == "倒": sl += 1
        elif sres == "走": sp += 1
        if tres == "大": to += 1
        elif tres == "小": tu += 1
        elif tres == "走": tp += 1
    return {
        "games": n,
        "record": f"{rw} 勝 {rt} 和 {rl} 敗",
        "finalRecord": f"{fw} 勝 {fl} 敗",
        "avgFor": round(sum(r["gf"] for r in rows) / n, 2),
        "avgAgainst": round(sum(r["ga"] for r in rows) / n, 2),
        "atsRecord": _fmt_ats(sc, sl, sp),
        "atsSample": sc + sl + sp,
        "ouRecord": _fmt_ou(to, tu, tp),
        "ouSample": to + tu + tp,
    }


def compute_extended_pack(rows: list[dict]) -> dict:
    """為任一區間（近5/近10/本季/同主客場）補齊全部進階統計（中位數、分布、分節、情境、射門、犯規、空門）。"""
    n = len(rows)
    if n == 0:
        return {}
    gfs = [r["gf"] for r in rows]
    gas = [r["ga"] for r in rows]
    reg_tots = [r["gf"] + r["ga"] for r in rows]
    fin_tots = [r["fgf"] + r["fga"] for r in rows]

    # Non-empty-net goals (#50, #51)
    non_en_gf = [max(0, r["gf"] - (r.get("enFor") or 0)) for r in rows]
    non_en_ga = [max(0, r["ga"] - (r.get("enAgainst") or 0)) for r in rows]
    en_widened_win = sum(
        1 for i, r in enumerate(rows)
        if (non_en_gf[i] - non_en_ga[i]) == 1 and (r["gf"] - r["ga"]) >= 2 and (r.get("enFor") or 0) > 0
    )
    en_widened_loss = sum(
        1 for i, r in enumerate(rows)
        if (non_en_ga[i] - non_en_gf[i]) == 1 and (r["ga"] - r["gf"]) >= 2 and (r.get("enAgainst") or 0) > 0
    )

    # Distributions (#41, #42, #46, #111)
    tot_dist = {
        "le4": sum(1 for t in fin_tots if t <= 4),
        "g5": sum(1 for t in fin_tots if t == 5),
        "g6": sum(1 for t in fin_tots if t == 6),
        "g7": sum(1 for t in fin_tots if t == 7),
        "ge8": sum(1 for t in fin_tots if t >= 8),
        "ge6": sum(1 for t in fin_tots if t >= 6),
        "ge7": sum(1 for t in fin_tots if t >= 7),
    }
    gf_dist = {
        "g01": sum(1 for g in gfs if g <= 1),
        "g2": sum(1 for g in gfs if g == 2),
        "g3": sum(1 for g in gfs if g == 3),
        "ge4": sum(1 for g in gfs if g >= 4),
    }
    ga_dist = {
        "g01": sum(1 for g in gas if g <= 1),
        "g2": sum(1 for g in gas if g == 2),
        "g3": sum(1 for g in gas if g == 3),
        "ge4": sum(1 for g in gas if g >= 4),
    }
    both_2plus = sum(1 for r in rows if r["gf"] >= 2 and r["ga"] >= 2)
    win_by_2plus = sum(1 for r in rows if (r["fgf"] - r["fga"]) >= 2)
    lose_by_2plus = sum(1 for r in rows if (r["fga"] - r["fgf"]) >= 2)

    # Period W-D-L (#55), both scored (#56), P1 0-0 (#57)
    period_wdl = []
    period_both = []
    for p_idx, (fk, ak) in enumerate((("p1gf", "p1ga"), ("p2gf", "p2ga"), ("p3gf", "p3ga")), 1):
        pw = sum(1 for r in rows if r[fk] > r[ak])
        pd = sum(1 for r in rows if r[fk] == r[ak])
        pl = sum(1 for r in rows if r[fk] < r[ak])
        pb = sum(1 for r in rows if r[fk] > 0 and r[ak] > 0)
        period_wdl.append({"p": p_idx, "w": pw, "d": pd, "l": pl, "text": f"{pw} 勝 {pd} 和 {pl} 敗"})
        period_both.append(pb)
    p1_zero_zero = sum(1 for r in rows if r["p1gf"] == 0 and r["p1ga"] == 0)

    # Scored first & Conceded first (#59)
    sf_rows = [r for r in rows if r.get("scoredFirst") is True]
    scored_first_rec = {
        "games": len(sf_rows),
        "regWins": sum(1 for r in sf_rows if r["gf"] > r["ga"]),
        "regTies": sum(1 for r in sf_rows if r["gf"] == r["ga"]),
        "regLosses": sum(1 for r in sf_rows if r["gf"] < r["ga"]),
        "finalWins": sum(1 for r in sf_rows if r["fgf"] > r["fga"]),
        "finalLosses": sum(1 for r in sf_rows if r["fgf"] < r["fga"]),
    }
    cf_rows = [r for r in rows if r.get("scoredFirst") is False]
    conceded_first_rec = {
        "games": len(cf_rows),
        "regWins": sum(1 for r in cf_rows if r["gf"] > r["ga"]),
        "regTies": sum(1 for r in cf_rows if r["gf"] == r["ga"]),
        "regLosses": sum(1 for r in cf_rows if r["gf"] < r["ga"]),
        "finalWins": sum(1 for r in cf_rows if r["fgf"] > r["fga"]),
        "finalLosses": sum(1 for r in cf_rows if r["fgf"] < r["fga"]),
    }

    # After 2 periods lead/tied/trail (#62)
    a2_lead = [r for r in rows if (r["p1gf"] + r["p2gf"]) > (r["p1ga"] + r["p2ga"])]
    a2_tied = [r for r in rows if (r["p1gf"] + r["p2gf"]) == (r["p1ga"] + r["p2ga"])]
    a2_trail = [r for r in rows if (r["p1gf"] + r["p2gf"]) < (r["p1ga"] + r["p2ga"])]
    def _a2_pack(sub: list[dict]) -> dict:
        return {
            "games": len(sub),
            "finalWins": sum(1 for r in sub if r["fgf"] > r["fga"]),
            "finalLosses": sum(1 for r in sub if r["fgf"] < r["fga"]),
        }

    # Timing & game flow (#60, #61, #63)
    f10_gf = sum(r.get("first10Gf") or 0 for r in rows)
    f10_ga = sum(r.get("first10Ga") or 0 for r in rows)
    f10_scored = sum(1 for r in rows if (r.get("first10Gf") or 0) > 0)
    l5m_gf = sum(r.get("last5MinGf") or 0 for r in rows)
    l5m_ga = sum(r.get("last5MinGa") or 0 for r in rows)
    ever_led = [r for r in rows if r.get("everLed")]
    ever_trailed = [r for r in rows if r.get("everTrailed")]
    held_lead_wins = sum(1 for r in ever_led if r["fgf"] > r["fga"])
    comeback_tie = sum(1 for r in ever_trailed if r.get("tiedAfterTrailing"))
    comeback_win = sum(1 for r in ever_trailed if r["fgf"] > r["fga"])

    # Shots, shooting%, shots by period, SOG dist, hits, blocked, faceoffs (#65–71)
    sog_vals = [r["sogFor"] for r in rows if r.get("sogFor") is not None]
    sa_vals = [r["sogAgainst"] for r in rows if r.get("sogAgainst") is not None]
    tot_sog = sum(sog_vals)
    tot_sa = sum(sa_vals)
    tot_gf_sog = sum(r["gf"] for r in rows if r.get("sogFor") is not None)
    tot_ga_sa = sum(r["ga"] for r in rows if r.get("sogAgainst") is not None)
    sbp_rows = [r for r in rows if r.get("sbpFor") and r.get("sbpAgainst")]
    shots_by_period = None
    if sbp_rows:
        shots_by_period = [
            {
                "p": i + 1,
                "sog": round(sum(r["sbpFor"][i] for r in sbp_rows) / len(sbp_rows), 1),
                "sa": round(sum(r["sbpAgainst"][i] for r in sbp_rows) / len(sbp_rows), 1),
            }
            for i in range(3)
        ]
    sog_dist = {
        "lt25": sum(1 for v in sog_vals if v < 25),
        "b25_29": sum(1 for v in sog_vals if 25 <= v <= 29),
        "b30_34": sum(1 for v in sog_vals if 30 <= v <= 34),
        "ge35": sum(1 for v in sog_vals if v >= 35),
    } if sog_vals else None
    sa_dist = {
        "lt25": sum(1 for v in sa_vals if v < 25),
        "b25_29": sum(1 for v in sa_vals if 25 <= v <= 29),
        "b30_34": sum(1 for v in sa_vals if 30 <= v <= 34),
        "ge35": sum(1 for v in sa_vals if v >= 35),
    } if sa_vals else None

    # 5v5 (#69), SHG/SHGA (#75), penalties (#76, #77), 5v3 (#78)
    ev5_gf = sum(r.get("ev5v5Gf") or 0 for r in rows)
    ev5_ga = sum(r.get("ev5v5Ga") or 0 for r in rows)
    sh_gf = sum(r.get("shGf") or 0 for r in rows)
    sh_ga = sum(r.get("shGa") or 0 for r in rows)
    pp5v3_gf = sum(r.get("pp5v3Gf") or 0 for r in rows)
    pk3v5_ga = sum(r.get("pk3v5Ga") or 0 for r in rows)

    return {
        "medianFor": _median(gfs),
        "medianAgainst": _median(gas),
        "medianTotalReg": _median(reg_tots),
        "medianTotalFinal": _median(fin_tots),
        "nonEnAvgFor": round(sum(non_en_gf) / n, 2),
        "nonEnAvgAgainst": round(sum(non_en_ga) / n, 2),
        "enWidenedWin": en_widened_win,
        "enWidenedLoss": en_widened_loss,
        "totalGoalsDist": tot_dist,
        "gfDist": gf_dist,
        "gaDist": ga_dist,
        "both2Plus": both_2plus,
        "winBy2Plus": win_by_2plus,
        "loseBy2Plus": lose_by_2plus,
        "periodWdl": period_wdl,
        "periodBothScored": period_both,
        "p1ZeroZero": p1_zero_zero,
        "scoredFirstRecord": scored_first_rec,
        "concededFirstRecord": conceded_first_rec,
        "after2": {
            "lead": _a2_pack(a2_lead),
            "tied": _a2_pack(a2_tied),
            "trail": _a2_pack(a2_trail),
        },
        "first10": {
            "gf": f10_gf, "ga": f10_ga,
            "avgFor": round(f10_gf / n, 2), "avgAgainst": round(f10_ga / n, 2),
            "scoredGames": f10_scored,
        },
        "last5Min": {
            "gf": l5m_gf, "ga": l5m_ga,
            "avgFor": round(l5m_gf / n, 2), "avgAgainst": round(l5m_ga / n, 2),
        },
        "flow": {
            "everLed": len(ever_led),
            "heldLeadWins": held_lead_wins,
            "heldLeadPct": _pct(held_lead_wins, len(ever_led)),
            "everTrailed": len(ever_trailed),
            "comebackTie": comeback_tie,
            "comebackWin": comeback_win,
            "comebackTiePct": _pct(comeback_tie, len(ever_trailed)),
            "comebackWinPct": _pct(comeback_win, len(ever_trailed)),
        },
        "shotPct": _pct(tot_gf_sog, tot_sog),
        "oppShotPct": _pct(tot_ga_sa, tot_sa),
        "shotsByPeriod": shots_by_period,
        "sogDist": sog_dist,
        "saDist": sa_dist,
        "faceoffPct": _avg([r.get("faceoffPct") for r in rows], 1),
        "avgHits": _avg([r.get("hits") for r in rows], 1),
        "avgBlocked": _avg([r.get("blocked") for r in rows], 1),
        "ev5v5": {
            "gf": ev5_gf, "ga": ev5_ga,
            "avgFor": round(ev5_gf / n, 2), "avgAgainst": round(ev5_ga / n, 2),
        },
        "shGf": sh_gf,
        "shGa": sh_ga,
        "pp5v3Gf": pp5v3_gf,
        "pk3v5Ga": pk3v5_ga,
        "avgPenTaken": _avg([r.get("penTaken") for r in rows], 2),
        "avgPenDrawn": _avg([r.get("penDrawn") for r in rows], 2),
        "avgPimFor": _avg([r.get("pimFor") for r in rows], 1),
        "avgPimOpp": _avg([r.get("pimOpp") for r in rows], 1),
    }


def _rest_bucket_of(days_between: int | None) -> str:
    if days_between is None:
        return "rest3plus"
    rest = max(days_between - 1, 0)
    if rest == 0:
        return "b2b"
    if rest == 1:
        return "rest1"
    if rest == 2:
        return "rest2"
    return "rest3plus"


def compute_comparisons(
    away: str,
    home: str,
    away_rows: list[dict],
    home_rows: list[dict],
    pre_game_tier: dict[tuple[int, str], str],
    current_tiers: dict[str, str],
    team_name_fn: Callable[[str], str],
    away_rest_today: int,
    home_rest_today: int,
    away_road_streak: int,
    home_home_streak: int,
) -> dict:
    """計算共同對手、同等級對手、主客場＋同等級交叉、同休息條件。"""
    # 1. Common opponents (same season only)
    a_by_opp: dict[str, list[dict]] = defaultdict(list)
    h_by_opp: dict[str, list[dict]] = defaultdict(list)
    for r in away_rows:
        if r["opp"] != home:
            a_by_opp[r["opp"]].append(r)
    for r in home_rows:
        if r["opp"] != away:
            h_by_opp[r["opp"]].append(r)
    common_keys = sorted(
        set(a_by_opp.keys()) & set(h_by_opp.keys()),
        key=lambda k: max(
            max(x["start"] for x in a_by_opp[k]),
            max(x["start"] for x in h_by_opp[k]),
        ),
        reverse=True,
    )
    shown_keys = common_keys[:5] if len(common_keys) >= 5 else common_keys
    finish_short = {"regulation": "正規", "ot": "延長", "so": "射門"}

    def _pack_co_games(sub: list[dict], team_key: str) -> dict:
        games_out = []
        for r in sub:
            sres, tres, _ = _eval_row_odds(r, team_key)
            tname = team_name_fn(team_key)
            oname = team_name_fn(r["opp"])
            win = r["fgf"] > r["fga"]
            games_out.append({
                "date": (r.get("taiwanDate") or r.get("localDate") or "").replace("-", "/")[5:],
                "home": bool(r["home"]),
                "sideLabel": "主" if r["home"] else "客",
                "teamName": tname,
                "oppName": oname,
                "teamScore": r["fgf"],
                "oppScore": r["fga"],
                "win": win,
                "finish": finish_short.get(r["finish"], "正規"),
                "spreadResult": sres or "",
                "totalResult": tres or "",
            })
        fw = sum(1 for r in sub if r["fgf"] > r["fga"])
        fl = sum(1 for r in sub if r["fgf"] < r["fga"])
        return {"record": f"{fw} 勝 {fl} 敗", "games": games_out}

    common_opps = []
    a_co_all, h_co_all = [], []
    for opp_k in shown_keys:
        a_sub = a_by_opp[opp_k]
        h_sub = h_by_opp[opp_k]
        a_co_all.extend(a_sub)
        h_co_all.extend(h_sub)
        common_opps.append({
            "oppName": team_name_fn(opp_k),
            "awayTeam": _pack_co_games(a_sub, away),
            "homeTeam": _pack_co_games(h_sub, home),
        })
    co_summary = None
    if common_opps:
        co_summary = {
            "opponentCount": len(common_opps),
            "totalCommonCount": len(common_keys),
            "away": _bucket_summary(a_co_all, away),
            "home": _bucket_summary(h_co_all, home),
        }

    # 2 & 3. Same-tier & Venue x Tier cross
    def _tier_pack(rows: list[dict], team_key: str, today_opp_key: str, venue_only: bool | None) -> dict:
        sub_all = rows if venue_only is None else [r for r in rows if bool(r["home"]) == venue_only]
        by_tier: dict[str, dict | None] = {}
        for t in ("top", "mid", "bot"):
            t_rows = [r for r in sub_all if pre_game_tier.get((r["id"], r["opp"]), "mid") == t]
            by_tier[t] = _bucket_summary(t_rows, team_key)
        opp_tier = current_tiers.get(today_opp_key, "mid")
        return {
            "todayOppTierLabel": TIER_LABELS[opp_tier],
            "vsTodayTier": by_tier.get(opp_tier),
            "byTier": by_tier,
        }

    # 4. Same rest condition
    def _rest_pack(rows: list[dict], team_key: str, today_rest_days: int) -> dict:
        grouped: dict[str, list[dict]] = defaultdict(list)
        prev_local = None
        for r in rows:
            cur_local = r.get("localDate")
            if prev_local and cur_local:
                try:
                    delta = (datetime.strptime(cur_local, "%Y-%m-%d") - datetime.strptime(prev_local, "%Y-%m-%d")).days
                except ValueError:
                    delta = None
            else:
                delta = None
            b = _rest_bucket_of(delta)
            grouped[b].append(r)
            prev_local = cur_local
        today_b = "b2b" if today_rest_days == 0 else ("rest1" if today_rest_days == 1 else ("rest2" if today_rest_days == 2 else "rest3plus"))
        by_bucket = {b: _bucket_summary(grouped.get(b) or [], team_key) for b in ("b2b", "rest1", "rest2", "rest3plus")}
        return {
            "todayBucketLabel": REST_LABELS[today_b],
            "inTodayBucket": by_bucket.get(today_b),
            "byBucket": by_bucket,
        }

    return {
        "commonOpponents": common_opps,
        "commonOpponentsSummary": co_summary,
        "sameTier": {
            "away": _tier_pack(away_rows, away, home, None),
            "home": _tier_pack(home_rows, home, away, None),
        },
        "venueTierCross": {
            "away": _tier_pack(away_rows, away, home, False),  # away team in away games
            "home": _tier_pack(home_rows, home, away, True),   # home team in home games
        },
        "sameRest": {
            "away": {**_rest_pack(away_rows, away, away_rest_today), "roadStreak": away_road_streak},
            "home": {**_rest_pack(home_rows, home, home_rest_today), "homeStreak": home_home_streak},
        },
    }


def compute_goalie_extras(
    team_key: str,
    opp_key: str,
    team_rows: list[dict],
    compact_by_id: dict[int, dict],
    pre_game_tier: dict[tuple[int, str], str],
    current_tiers: dict[str, str],
    today_local_date: str,
    goalies_packed: list[dict],
    player_log_fn: Callable[[int, str], list[dict]],
    team_name_fn: Callable[[str], str] | None = None,
) -> tuple[list[dict], dict]:
    """補齊守門員 #14–23 與對同等級對手細分，並算出團隊連兩天門將輪換習慣 (#23)。"""
    opp_tier = current_tiers.get(opp_key, "mid")
    today_dt = datetime.strptime(today_local_date, "%Y-%m-%d").date() if today_local_date else None

    # Aggregate boxscore goalie strength splits + tier splits + B2B rotation from team's finished games
    strength_agg: dict[int, dict] = defaultdict(lambda: {"evSv": 0, "evSa": 0, "ppSv": 0, "ppSa": 0, "shSv": 0, "shSa": 0})
    tier_agg: dict[int, dict[str, dict]] = defaultdict(lambda: {
        t: {"games": 0, "w": 0, "l": 0, "ot": 0, "sv": 0, "sa": 0, "ga": 0, "toiSec": 0}
        for t in ("top", "mid", "bot")
    })
    starters_by_game: list[tuple[str | None, int | None]] = []

    for r in team_rows:
        c = compact_by_id.get(r["id"])
        if not c:
            continue
        side = "home" if r["home"] else "away"
        glist = (c.get("goalies") or {}).get(side) or []
        starter_id = None
        opp_t = pre_game_tier.get((r["id"], r["opp"]), "mid")
        for g in glist:
            pid = g.get("id")
            if pid is None:
                continue
            pid = int(pid)
            if g.get("starter"):
                starter_id = pid
            st = strength_agg[pid]
            st["evSv"] += g.get("evSv") or 0
            st["evSa"] += g.get("evSa") or 0
            st["ppSv"] += g.get("ppSv") or 0
            st["ppSa"] += g.get("ppSa") or 0
            st["shSv"] += g.get("shSv") or 0
            st["shSa"] += g.get("shSa") or 0
            if g.get("starter") or (g.get("toiSec") or 0) >= 1800:
                ta = tier_agg[pid][opp_t]
                ta["games"] += 1
                ta["sv"] += g.get("sv") or 0
                ta["sa"] += g.get("sa") or 0
                ta["ga"] += g.get("ga") or 0
                ta["toiSec"] += g.get("toiSec") or 0
                dec = g.get("dec") or ""
                if dec == "W": ta["w"] += 1
                elif dec == "L": ta["l"] += 1
                elif dec in ("O", "OTL", "OT"): ta["ot"] += 1
        starters_by_game.append((r.get("localDate"), starter_id))

    # B2B goalie rotation (#23)
    b2b_total = b2b_split = b2b_same = 0
    for i in range(1, len(starters_by_game)):
        d0, s0 = starters_by_game[i - 1]
        d1, s1 = starters_by_game[i]
        if d0 and d1 and s0 and s1:
            try:
                delta = (datetime.strptime(d1, "%Y-%m-%d") - datetime.strptime(d0, "%Y-%m-%d")).days
            except ValueError:
                delta = 0
            if delta == 1:
                b2b_total += 1
                if s0 == s1:
                    b2b_same += 1
                else:
                    b2b_split += 1
    b2b_pattern = {
        "total": b2b_total,
        "split": b2b_split,
        "same": b2b_same,
        "text": f"本季連兩天共 {b2b_total} 次：換門將 {b2b_split} 次、連守 {b2b_same} 次" if b2b_total else "",
    }

    # Enrich each goalie
    for g in goalies_packed:
        pid = g.get("playerId")
        if not pid:
            continue
        pid = int(pid)
        cur_log = player_log_fn(pid, "20262027")
        prev_log = player_log_fn(pid, "20252026")

        # #14 L10 starts, #15 relief appearances
        g["reliefAppearances"] = max(int(g.get("gp") or 0) - int(g.get("gs") or 0), 0)
        g["last10Starts"] = sum(1 for x in cur_log[:10] if int(x.get("gamesStarted") or 0) == 1)

        # #17 Last appearance & rest days, #18 Last game saves/GA/TOI
        if cur_log:
            last = cur_log[0]
            ld = last.get("gameDate") or ""
            rest_days = None
            if ld and today_dt:
                try:
                    rest_days = max((today_dt - datetime.strptime(ld, "%Y-%m-%d").date()).days - 1, 0)
                except ValueError:
                    rest_days = None
            lsa = int(last.get("shotsAgainst") or 0)
            lga = int(last.get("goalsAgainst") or 0)
            g["lastGame"] = {
                "date": ld.replace("-", "/"),
                "restDays": rest_days,
                "opp": (team_name_fn(last.get("opponentAbbrev") or "") if team_name_fn and last.get("opponentAbbrev") else (last.get("opponentAbbrev") or "")),
                "saves": max(lsa - lga, 0),
                "sa": lsa,
                "ga": lga,
                "toi": last.get("toi") or "",
                "decision": {"W": "勝", "L": "敗", "O": "延長敗", "OTL": "延長敗"}.get(last.get("decision") or "", ""),
            }
        else:
            g["lastGame"] = None

        # #20 Last 3 days TOI & SA
        if today_dt:
            l3_toi = 0
            l3_sa = 0
            l3_games = 0
            for x in cur_log:
                xd = x.get("gameDate") or ""
                try:
                    diff = (today_dt - datetime.strptime(xd, "%Y-%m-%d").date()).days
                except ValueError:
                    continue
                if 1 <= diff <= 3:
                    l3_games += 1
                    l3_toi += _parse_toi_sec(x.get("toi"))
                    l3_sa += int(x.get("shotsAgainst") or 0)
            g["last3Days"] = {"games": l3_games, "toi": format_toi(l3_toi) if l3_toi else "0:00", "sa": l3_sa}

        # #21 Vs today's opponent (current + last season)
        vs_opp_rows = [x for x in (cur_log + prev_log) if (x.get("opponentAbbrev") or "").upper() == opp_key.upper()]
        if vs_opp_rows:
            vsa = sum(int(x.get("shotsAgainst") or 0) for x in vs_opp_rows)
            vga = sum(int(x.get("goalsAgainst") or 0) for x in vs_opp_rows)
            vtoi = sum(_parse_toi_sec(x.get("toi")) for x in vs_opp_rows)
            vw = sum(1 for x in vs_opp_rows if x.get("decision") == "W")
            vl = sum(1 for x in vs_opp_rows if x.get("decision") == "L")
            vo = sum(1 for x in vs_opp_rows if x.get("decision") in ("O", "OTL"))
            g["vsOpp"] = {
                "games": len(vs_opp_rows),
                "record": f"{vw} 勝 {vl} 敗 {vo} 延長敗",
                "sv": round((vsa - vga) / vsa, 3) if vsa else None,
                "gaa": round(vga * 3600.0 / vtoi, 2) if vtoi else None,
                "saves": max(vsa - vga, 0),
                "sa": vsa,
                "ga": vga,
            }
        else:
            g["vsOpp"] = None

        # #22 Strength splits (EV / PK=opponent PP / PP=opponent SH)
        st = strength_agg.get(pid)
        if st and (st["evSa"] + st["ppSa"] + st["shSa"]) > 0:
            g["strengthSplits"] = {
                "ev": {"sv": round(st["evSv"] / st["evSa"], 3) if st["evSa"] else None, "saves": st["evSv"], "sa": st["evSa"]},
                "pk": {"sv": round(st["ppSv"] / st["ppSa"], 3) if st["ppSa"] else None, "saves": st["ppSv"], "sa": st["ppSa"]},
                "pp": {"sv": round(st["shSv"] / st["shSa"], 3) if st["shSa"] else None, "saves": st["shSv"], "sa": st["shSa"]},
            }
        else:
            g["strengthSplits"] = None

        # Goalie vs opponent tiers
        tmap = {}
        for t in ("top", "mid", "bot"):
            ta = tier_agg[pid][t]
            if ta["games"] > 0:
                tmap[t] = {
                    "games": ta["games"],
                    "record": f"{ta['w']} 勝 {ta['l']} 敗 {ta['ot']} 延長敗",
                    "sv": round(ta["sv"] / ta["sa"], 3) if ta["sa"] else None,
                    "gaa": round(ta["ga"] * 3600.0 / ta["toiSec"], 2) if ta["toiSec"] else None,
                    "saves": ta["sv"],
                    "sa": ta["sa"],
                }
            else:
                tmap[t] = None
        g["tierSplits"] = {
            "todayOppTierLabel": TIER_LABELS[opp_tier],
            "vsTodayTier": tmap.get(opp_tier),
            "byTier": tmap,
        }

    return goalies_packed, b2b_pattern


HOCKEY_COACH_NAMES = {
    'Andrew Brunette': '安德魯·布魯內特',
    'André Tourigny': '安德烈·圖里尼',
    'Dan Muse': '丹·繆斯',
    'Gerard Gallant': '傑拉德·蓋倫',
    'Glen Gulutzan': '格倫·古魯贊',
    'Jared Bednar': '賈瑞德·貝德納',
    'Jeff Blashill': '傑夫·布拉希爾',
    'Jim Hiller': '吉姆·希勒',
    'Jim Montgomery': '吉姆·蒙哥馬利',
    'Joel Quenneville': '喬爾·奎內維爾',
    'John Hynes': '約翰·海因斯',
    'Jon Cooper': '喬恩·庫柏',
    'Lane Lambert': '萊恩·蘭伯特',
    'Lindy Ruff': '林迪·魯夫',
    'Manny Malhotra': '曼尼·馬爾霍特拉',
    'Marco Sturm': '馬可·斯圖姆',
    'Martin St. Louis': '馬丁·聖路易',
    'Mike Babcock': '麥克·巴布科克',
    'Mike Sullivan': '麥克·蘇利文',
    'Paul Maurice': '保羅·莫里斯',
    'Peter DeBoer': '彼得·德波爾',
    'Peter Laviolette': '彼得·拉維奧萊特',
    'Rick Bowness': '里克·邦內斯',
    'Rick Tocchet': '里克·托切特',
    "Rod Brind'Amour": '羅德·布蘭達摩',
    'Ryan Craig': '萊恩·克雷格',
    'Ryan Huska': '萊恩·胡斯卡',
    'Ryan Warsofsky': '萊恩·瓦索夫斯基',
    'Scott Arniel': '史考特·阿尼爾',
    'Sheldon Keefe': '謝爾登·基夫',
    'Spencer Carbery': '史賓賽·卡貝里',
    'Todd McLellan': '陶德·麥克萊倫',
    'Travis Green': '崔維斯·格林',
}


def compute_coach_history(team_rows: list[dict], compact_by_id: dict[int, dict], name_fn: Callable[[str], str] | None = None) -> dict:
    """從本季完賽 right-rail headCoach 追蹤總教練名單與換帥前後戰績 (#29)。"""
    segments: list[dict] = []
    for r in team_rows:
        c = compact_by_id.get(r["id"])
        if not c:
            continue
        side = "home" if r["home"] else "away"
        coach = ((c.get("coaches") or {}).get(side) or "").strip()
        if not coach:
            continue
        if not segments or segments[-1]["coach"] != coach:
            segments.append({"coach": coach, "from": r.get("localDate"), "games": 0, "w": 0, "l": 0, "ot": 0})
        seg = segments[-1]
        seg["games"] += 1
        if r["fgf"] > r["fga"]:
            seg["w"] += 1
        elif r["finish"] in ("ot", "so"):
            seg["ot"] += 1
        else:
            seg["l"] += 1
    if not segments:
        return {"current": "", "changed": False, "segments": []}
    return {
        "current": name_fn(segments[-1]["coach"]) if name_fn else segments[-1]["coach"],
        "changed": len(segments) > 1,
        "segments": [
            {**s, "coach": name_fn(s["coach"]) if name_fn else s["coach"], "record": f"{s['w']} 勝 {s['l']} 敗 {s['ot']} 延長敗"}
            for s in segments
        ],
    }


def compute_returning_players(
    team_rows: list[dict],
    compact_by_id: dict[int, dict],
    roster_map: dict[int, dict],
    player_name_fn: Callable[[str], str],
) -> list[dict]:
    """從近 6 場完賽名單找出「先前連缺 2 場以上、上一場已復出」的回歸球員 (#26)。"""
    if len(team_rows) < 4:
        return []
    recent = team_rows[-6:]
    last_r = recent[-1]
    last_c = compact_by_id.get(last_r["id"])
    if not last_c:
        return []
    last_side = "home" if last_r["home"] else "away"
    last_played = set((last_c.get("skatersPlayed") or {}).get(last_side) or [])
    if not last_played:
        return []
    prev_games = recent[:-1]
    returning = []
    for pid in sorted(last_played):
        missed = 0
        played_before = 0
        for pr in prev_games:
            pc = compact_by_id.get(pr["id"])
            if not pc:
                continue
            pside = "home" if pr["home"] else "away"
            pset = set((pc.get("skatersPlayed") or {}).get(pside) or [])
            if not pset:
                continue
            if pid in pset:
                played_before += 1
            else:
                missed += 1
        # Missed at least 3 of previous 5 games (e.g. returning from injury/scratch)
        if missed >= 3:
            info = roster_map.get(pid)
            if info:
                returning.append({
                    "name": player_name_fn(info["english"]),
                    "pos": info["posZh"],
                    "note": f"近 5 場曾缺席 {missed} 場，上一場已復出",
                })
    return returning[:5]


# 只收錄台灣主流媒體使用的中文譯名；沒有譯名時留空，頁面只顯示數據。
HOCKEY_REFEREE_TAIWAN_NAMES: dict[str, str] = {}


def compute_referee_stats(compact_by_id: dict[int, dict], upcoming_refs: list[str], name_fn: Callable[[str], str] | None = None) -> dict:
    """彙整本季所有快取完賽的主裁判平均吹罰次數，並對照本場主裁判 (#79)。"""
    ref_games: dict[str, list[tuple[int, int]]] = defaultdict(list)
    for c in compact_by_id.values():
        if not c.get("final"):
            continue
        refs = c.get("refs") or []
        if not refs:
            continue
        pc = (c.get("penalties") or {}).get("count") or {}
        pm = (c.get("penalties") or {}).get("min") or {}
        tot_pen = int(pc.get("away") or 0) + int(pc.get("home") or 0)
        tot_min = int(pm.get("away") or 0) + int(pm.get("home") or 0)
        for rname in refs:
            ref_games[rname].append((tot_pen, tot_min))

    assigned = []
    for rname in upcoming_refs:
        hist = ref_games.get(rname) or []
        translated = HOCKEY_REFEREE_TAIWAN_NAMES.get(rname, "")
        assigned.append({
            "name": translated,
            "taiwanName": translated,
            "games": len(hist),
            "avgPenalties": round(sum(x[0] for x in hist) / len(hist), 2) if hist else None,
            "avgPim": round(sum(x[1] for x in hist) / len(hist), 1) if hist else None,
        })
    return {
        "status": "已公布" if assigned else "開賽前約 1 小時公布",
        "assigned": assigned,
    }


def compute_skater_assists_map(team_rows: list[dict], compact_by_id: dict[int, dict], team_key: str) -> dict[int, dict[str, int]]:
    """從本季完賽 scoring 拆分每位球員的第一助攻與第二助攻 (#102)。"""
    out: dict[int, dict[str, int]] = defaultdict(lambda: {"primary": 0, "secondary": 0})
    for r in team_rows:
        c = compact_by_id.get(r["id"])
        if not c:
            continue
        for g in c.get("scoring") or []:
            if g.get("team") != team_key:
                continue
            assists = g.get("assists") or []
            if len(assists) >= 1 and assists[0].get("id") is not None:
                out[int(assists[0]["id"])]["primary"] += 1
            if len(assists) >= 2 and assists[1].get("id") is not None:
                out[int(assists[1]["id"])]["secondary"] += 1
    return out
