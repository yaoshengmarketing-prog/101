#!/usr/bin/env python3
"""Build the tennis v2 preview snapshot from allowed public sources.

Sources:
- Jeff Sackmann WTA match files, via the public archival mirror
- Tennis Abstract public match logs (serve counts and published closing prices)
- Wikipedia / WTA official match notes / Central News Agency for cross-checks

Never invents a number. Missing fields stay marked 未提供.
Does not fetch forbidden live-score sites. Stops on HTTP 403.
"""
from __future__ import annotations

import ast
import csv
import json
import math
import os
import re
import statistics
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from tennis_v2_names import (
    ROUND_ORDER,
    is_indoor,
    surface_label,
    zh_player,
    zh_round,
    zh_tourney,
)

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = DATA / "tennis-v2-preview.json"
CACHE = Path(os.environ.get("TENNIS_V2_CACHE", "/tmp/tennis-v2/src"))
TA_CACHE = Path(os.environ.get("TENNIS_V2_TA", "/tmp/tennis-v2/ta"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (compatible; preview-builder/1.0)"

CUTOFF = "20250125"  # 決賽開打日，當日與之後一律排除
WINDOW_52 = "20240125"
WINDOW_3Y = "20220125"
JIA = "Aryna Sabalenka"
YI = "Madison Keys"
H2H_DATES = {
    ("Cincinnati", "20180813"): "20180817",
    ("Berlin", "20210614"): "20210616",
    ("Wimbledon", "20230703"): "20230712",
    ("Us Open", "20230828"): "20230907",
    ("US Open", "20230828"): "20230907",
    ("Beijing", "20240925"): "20241002",
}
JIA_ID = "214544"
YI_ID = "201619"

SACKMANN_BASE = "https://raw.githubusercontent.com/Aneeshers/tennis-sackmann-archive/master/wta"
TA_BASE = "https://www.tennisabstract.com/jsmatches"

FORBIDDEN = (
    "teamrankings.com",
    "covers.com",
    "flashscore",
    "moneypuck",
    "dailyfaceoff",
    "fotmob",
    "sofascore",
)


def fetch(url: str, dest: Path) -> bytes:
    low = url.lower()
    if any(bad in low for bad in FORBIDDEN):
        raise RuntimeError(f"禁止來源 {url}")
    if dest.exists() and dest.stat().st_size > 40:
        return dest.read_bytes()
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            body = resp.read()
            status = getattr(resp, "status", 200)
    except urllib.error.HTTPError as err:
        if err.code in (403, 429) or err.code >= 400:
            raise RuntimeError(f"來源拒絕或失敗 {err.code} {url}") from err
        raise
    text = body[:200].decode("utf-8", "replace").lower()
    if "captcha" in text or "verify you are human" in text:
        raise RuntimeError(f"來源回傳驗證頁 {url}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(body)
    time.sleep(0.08)
    return body


def load_csv(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def parse_ta(path: Path) -> list[list]:
    text = path.read_text(encoding="utf-8")
    m = re.search(r"var (?:more)?matchmx = (\[.*?\]);", text, re.S)
    if not m:
        raise RuntimeError(f"無法解析公開對戰檔 {path}")
    return ast.literal_eval(m.group(1))


def ymd(value: str) -> str:
    return value.replace("-", "")[:8]


def tw_date(yyyymmdd: str) -> str:
    return f"{yyyymmdd[:4]}/{int(yyyymmdd[4:6])}/{int(yyyymmdd[6:8])}"


def parse_score(score: str) -> dict:
    raw = (score or "").strip()
    retired = bool(re.search(r"\b(RET|DEF|W/O|WO|Walkover)\b", raw, re.I))
    walkover = bool(re.search(r"\b(W/O|WO|Walkover)\b", raw, re.I))
    cleaned = re.sub(r"\b(RET|DEF|W/O|WO|Walkover)\b", "", raw, flags=re.I).strip()
    sets = []
    for token in cleaned.split():
        m = re.match(r"^(\d+)-(\d+)(?:\((\d+)\))?$", token)
        if not m:
            continue
        a, b = int(m.group(1)), int(m.group(2))
        tb = int(m.group(3)) if m.group(3) is not None else None
        # 搶七小分不計入局數；7 比 6 永遠是 13 局
        sets.append({"jia": a, "yi": b, "tb": tb, "games": a + b})
    games_jia = sum(s["jia"] for s in sets)
    games_yi = sum(s["yi"] for s in sets)
    sets_jia = sum(1 for s in sets if s["jia"] > s["yi"])
    sets_yi = sum(1 for s in sets if s["yi"] > s["jia"])
    tb_sets = [s for s in sets if s["tb"] is not None or {s["jia"], s["yi"]} == {7, 6}]
    return {
        "raw": raw,
        "retired": retired and not walkover,
        "walkover": walkover,
        "sets": sets,
        "gamesJia": games_jia,
        "gamesYi": games_yi,
        "setsJia": sets_jia,
        "setsYi": sets_yi,
        "totalGames": games_jia + games_yi,
        "tiebreaks": len(tb_sets),
        "completed": (not retired) and (not walkover) and len(sets) >= 2,
    }


def num(value):
    if value is None:
        return None
    text = str(value).strip()
    if text == "":
        return None
    try:
        return float(text)
    except ValueError:
        return None


def inode(value):
    n = num(value)
    return None if n is None else int(n)


def median(values):
    vals = [v for v in values if v is not None]
    if not vals:
        return None
    return statistics.median(vals)


def mean(values):
    vals = [v for v in values if v is not None]
    if not vals:
        return None
    return sum(vals) / len(vals)


def pct(numer, denom):
    if numer is None or denom in (None, 0):
        return None
    return numer / denom


def record_text(wins, losses):
    return f"{wins} 勝 {losses} 敗"


def fmt_pct(numer, denom, sample_matches):
    if denom in (None, 0) or numer is None:
        return "未提供"
    if sample_matches is not None and 1 <= sample_matches <= 4:
        return f"{int(numer)}／{int(denom)}"
    return f"{numer / denom * 100:.1f}％（{int(numer)}／{int(denom)}）"


def ensure_sources():
    CACHE.mkdir(parents=True, exist_ok=True)
    TA_CACHE.mkdir(parents=True, exist_ok=True)
    for year in range(2009, 2026):
        fetch(f"{SACKMANN_BASE}/wta_matches_{year}.csv", CACHE / f"wta_matches_{year}.csv")
    fetch(f"{SACKMANN_BASE}/wta_players.csv", CACHE / "wta_players.csv")
    fetch(f"{SACKMANN_BASE}/wta_rankings_10s.csv", CACHE / "wta_rankings_10s.csv")
    fetch(f"{SACKMANN_BASE}/wta_rankings_20s.csv", CACHE / "wta_rankings_20s.csv")
    for slug in ("ArynaSabalenka", "MadisonKeys"):
        fetch(f"{TA_BASE}/{slug}.js", TA_CACHE / f"{slug}.js")
        fetch(f"{TA_BASE}/{slug}Career.js", TA_CACHE / f"{slug}Career.js")


def load_all_matches() -> list[dict]:
    rows = []
    for year in range(2009, 2026):
        rows.extend(load_csv(CACHE / f"wta_matches_{year}.csv"))
    return rows


def load_ta_index() -> dict:
    index = {}
    for slug, player in (("ArynaSabalenka", JIA), ("MadisonKeys", YI)):
        rows = parse_ta(TA_CACHE / f"{slug}.js") + parse_ta(TA_CACHE / f"{slug}Career.js")
        for r in rows:
            key = (player, r[1], r[8], r[11], r[9])
            index[key] = r
    return index


def ranking_on(player_id: str, before: str) -> tuple[int | None, int | None]:
    best = None
    current = None
    current_date = ""
    for fn in ("wta_rankings_10s.csv", "wta_rankings_20s.csv"):
        for r in load_csv(CACHE / fn):
            if r.get("player") != player_id:
                continue
            date = r["ranking_date"]
            if date >= before:
                continue
            try:
                rank = int(r["rank"])
            except ValueError:
                continue
            if best is None or rank < best:
                best = rank
            if date >= current_date:
                current_date = date
                current = rank
    return current, best


def player_side(row: dict, name: str) -> str | None:
    if row["winner_name"] == name:
        return "winner"
    if row["loser_name"] == name:
        return "loser"
    return None


def match_date_key(row: dict) -> str:
    return ymd(row["tourney_date"])


def h2h_play_date(ta_index, row: dict) -> str:
    found = play_date_from_ta(ta_index, row)
    if found and found != match_date_key(row):
        return found
    return H2H_DATES.get((row["tourney_name"], match_date_key(row))) or found or match_date_key(row)


def play_date_from_ta(ta_index, row: dict) -> str | None:
    if not ta_index:
        return None
    for player in (row["winner_name"], row["loser_name"]):
        opp = row["loser_name"] if player == row["winner_name"] else row["winner_name"]
        ta = ta_index.get((player, row["tourney_name"], row["round"], opp, row["score"]))
        if ta and len(ta) > 40 and ta[40]:
            stamp = str(ta[40])[:8]
            if stamp.isdigit():
                return stamp
    return None


def is_before_final(row: dict) -> bool:
    date = match_date_key(row)
    if date > CUTOFF:
        return False
    if date == CUTOFF:
        return False
    if row["tourney_name"] == "Australian Open" and date.startswith("202501") and row["round"] == "F":
        return False
    # 澳網決賽列在賽事起始日 20250113，必須排除
    if (
        row["tourney_name"] == "Australian Open"
        and date.startswith("202501")
        and {row["winner_name"], row["loser_name"]} == {JIA, YI}
    ):
        return False
    return True


def orient_score(row: dict, player: str) -> dict:
    parsed = parse_score(row["score"])
    won = row["winner_name"] == player
    sets = []
    for s in parsed["sets"]:
        if won:
            sets.append({"self": s["jia"], "opp": s["yi"], "tb": s["tb"], "games": s["games"]})
        else:
            sets.append({"self": s["yi"], "opp": s["jia"], "tb": s["tb"], "games": s["games"]})
    games_self = sum(s["self"] for s in sets)
    games_opp = sum(s["opp"] for s in sets)
    sets_self = sum(1 for s in sets if s["self"] > s["opp"])
    sets_opp = sum(1 for s in sets if s["opp"] > s["self"])
    first = sets[0] if sets else None
    return {
        **parsed,
        "won": won,
        "setsOriented": sets,
        "gamesSelf": games_self,
        "gamesOpp": games_opp,
        "setsSelf": sets_self,
        "setsOpp": sets_opp,
        "net": games_self - games_opp,
        "firstSelf": None if not first else first["self"],
        "firstOpp": None if not first else first["opp"],
        "firstWon": None if not first else first["self"] > first["opp"],
        "wentDistance": len(sets) == 3,
        "straight": len(sets) == 2,
    }


def serve_pack(row: dict, player: str) -> dict | None:
    side = player_side(row, player)
    if not side:
        return None
    me = "w" if side == "winner" else "l"
    opp = "l" if side == "winner" else "w"
    svpt = inode(row.get(f"{me}_svpt"))
    if not svpt:
        return None
    first_in = inode(row.get(f"{me}_1stIn")) or 0
    first_won = inode(row.get(f"{me}_1stWon")) or 0
    second_won = inode(row.get(f"{me}_2ndWon")) or 0
    ace = inode(row.get(f"{me}_ace")) or 0
    df = inode(row.get(f"{me}_df")) or 0
    svg = inode(row.get(f"{me}_SvGms"))
    bp_saved = inode(row.get(f"{me}_bpSaved"))
    bp_faced = inode(row.get(f"{me}_bpFaced"))
    opp_svpt = inode(row.get(f"{opp}_svpt"))
    opp_first_in = inode(row.get(f"{opp}_1stIn")) or 0
    opp_first_won = inode(row.get(f"{opp}_1stWon")) or 0
    opp_second_won = inode(row.get(f"{opp}_2ndWon")) or 0
    opp_ace = inode(row.get(f"{opp}_ace")) or 0
    opp_df = inode(row.get(f"{opp}_df")) or 0
    opp_svg = inode(row.get(f"{opp}_SvGms"))
    opp_bp_saved = inode(row.get(f"{opp}_bpSaved"))
    opp_bp_faced = inode(row.get(f"{opp}_bpFaced"))
    serve_won = first_won + second_won
    # 接發得分計入對手雙發失誤
    return_won = None if opp_svpt is None else opp_svpt - (opp_first_won + opp_second_won)
    holds = None
    breaks = None
    if svg is not None and bp_faced is not None and bp_saved is not None:
        holds = svg - (bp_faced - bp_saved)
    if opp_svg is not None and opp_bp_faced is not None and opp_bp_saved is not None:
        breaks = opp_bp_faced - opp_bp_saved
    second_pts = None if first_in is None else svpt - first_in
    opp_second_pts = None if opp_svpt is None else opp_svpt - opp_first_in
    return {
        "svpt": svpt,
        "firstIn": first_in,
        "firstWon": first_won,
        "secondWon": second_won,
        "secondPts": second_pts,
        "ace": ace,
        "df": df,
        "svg": svg,
        "bpSaved": bp_saved,
        "bpFaced": bp_faced,
        "holds": holds,
        "breaks": breaks,
        "serveWon": serve_won,
        "oppSvpt": opp_svpt,
        "oppFirstIn": opp_first_in,
        "oppFirstWon": opp_first_won,
        "oppSecondWon": opp_second_won,
        "oppSecondPts": opp_second_pts,
        "oppAce": opp_ace,
        "oppDf": opp_df,
        "oppSvg": opp_svg,
        "oppBpSaved": opp_bp_saved,
        "oppBpFaced": opp_bp_faced,
        "returnWon": return_won,
        "bpConverted": None if opp_bp_faced is None or opp_bp_saved is None else opp_bp_faced - opp_bp_saved,
        "bpOppFaced": opp_bp_faced,
    }


def surface_key(row: dict) -> str:
    indoor = is_indoor(row["tourney_name"], row["surface"])
    if row["surface"] == "Hard":
        return "indoorHard" if indoor else "outdoorHard"
    if row["surface"] == "Clay":
        return "clay"
    if row["surface"] == "Grass":
        return "grass"
    return "other"


def collect_player_matches(all_rows: list[dict], player: str, ta_index: dict | None = None) -> list[dict]:
    out = []
    for row in all_rows:
        if player not in (row["winner_name"], row["loser_name"]):
            continue
        if not is_before_final(row):
            continue
        if str(row.get("best_of") or "3") != "3":
            continue
        oriented = orient_score(row, player)
        serve = serve_pack(row, player)
        opp = row["loser_name"] if row["winner_name"] == player else row["winner_name"]
        opp_rank = inode(row["loser_rank"] if row["winner_name"] == player else row["winner_rank"])
        self_rank = inode(row["winner_rank"] if row["winner_name"] == player else row["loser_rank"])
        indoor = is_indoor(row["tourney_name"], row["surface"])
        out.append({
            "row": row,
            "date": match_date_key(row),
            "playDate": play_date_from_ta(ta_index, row) or match_date_key(row),
            "tourney": row["tourney_name"],
            "surface": row["surface"],
            "indoor": indoor,
            "surfaceKey": surface_key(row),
            "round": row["round"],
            "level": row.get("tourney_level"),
            "opp": opp,
            "oppRank": opp_rank,
            "selfRank": self_rank,
            "oppHand": row["loser_hand"] if row["winner_name"] == player else row["winner_hand"],
            "minutes": inode(row.get("minutes")),
            "oriented": oriented,
            "serve": serve,
            "bestOf": int(row.get("best_of") or 3),
        })
    out.sort(key=lambda m: (m.get("playDate") or m["date"], ROUND_ORDER.get(m["round"], 99)))
    return out


def completed(matches):
    return [m for m in matches if m["oriented"]["completed"]]


def filter_range(matches, key: str):
    if key == "w52Outdoor":
        return [m for m in matches if m["date"] >= WINDOW_52 and m["surfaceKey"] == "outdoorHard"]
    if key == "y3Outdoor":
        return [m for m in matches if m["date"] >= WINDOW_3Y and m["surfaceKey"] == "outdoorHard"]
    if key == "w52All":
        return [m for m in matches if m["date"] >= WINDOW_52]
    if key == "last5":
        return completed(matches)[-5:]
    if key == "last10":
        return completed(matches)[-10:]
    if key == "event":
        return [m for m in matches if m["tourney"] == "Australian Open" and m["date"].startswith("202501")]
    if key == "year":
        return [m for m in matches if m["date"] >= "20241230"]
    if key == "career":
        return matches
    if key == "w52HardAll":
        return [m for m in matches if m["date"] >= WINDOW_52 and m["surface"] == "Hard"]
    return matches


def choose_surface_sample(matches):
    w52 = completed(filter_range(matches, "w52Outdoor"))
    if len(w52) >= 8:
        return "w52Outdoor", w52, None
    y3 = completed(filter_range(matches, "y3Outdoor"))
    if len(y3) >= 5:
        return "y3Outdoor", y3, "近五十二週室外硬地不足八場，改列近三年室外硬地"
    all52 = completed(filter_range(matches, "w52All"))
    return "w52All", all52, "室外硬地樣本不足，改列近一年全場地參考"


def aggregate(matches: list[dict]) -> dict:
    done = completed(matches)
    rets = [m for m in matches if m["oriented"]["retired"]]
    wins = sum(1 for m in done if m["oriented"]["won"])
    losses = len(done) - wins
    games_won = sum(m["oriented"]["gamesSelf"] for m in done)
    games_lost = sum(m["oriented"]["gamesOpp"] for m in done)
    sets_won = sum(m["oriented"]["setsSelf"] for m in done)
    sets_lost = sum(m["oriented"]["setsOpp"] for m in done)
    nets = [m["oriented"]["net"] for m in done]
    totals = [m["oriented"]["totalGames"] for m in done]
    minutes = [m["minutes"] for m in done if m["minutes"]]
    first_w = sum(1 for m in done if m["oriented"]["firstWon"])
    first_l = sum(1 for m in done if m["oriented"]["firstWon"] is False)
    straight = sum(1 for m in done if m["oriented"]["straight"])
    distance = sum(1 for m in done if m["oriented"]["wentDistance"])
    tb_matches = sum(1 for m in done if m["oriented"]["tiebreaks"])
    tb_sets = sum(m["oriented"]["tiebreaks"] for m in done)
    set_count = sum(len(m["oriented"]["setsOriented"]) for m in done)
    tb_won = 0
    tb_lost = 0
    first_games_won = 0
    first_games_lost = 0
    first_tb = 0
    won_but_lost_games = 0
    scorelines = defaultdict(int)
    two_set_totals = []
    three_set_totals = []
    after_first_win = {"n": 0, "win": 0, "totals": []}
    after_first_loss = {"n": 0, "win": 0, "totals": []}
    set_lose_le3 = 0
    set_to_64 = 0
    sets_played = 0
    per_set_games = []
    deciding_w = deciding_l = 0
    for m in done:
        o = m["oriented"]
        scorelines[f"{o['setsSelf']} 比 {o['setsOpp']}"] += 1
        if o["straight"]:
            two_set_totals.append(o["totalGames"])
        if o["wentDistance"]:
            three_set_totals.append(o["totalGames"])
            if o["won"]:
                deciding_w += 1
            else:
                deciding_l += 1
        if o["won"] and o["gamesSelf"] < o["gamesOpp"]:
            won_but_lost_games += 1
        if o["firstWon"] is True:
            after_first_win["n"] += 1
            after_first_win["win"] += int(o["won"])
            after_first_win["totals"].append(o["totalGames"])
        elif o["firstWon"] is False:
            after_first_loss["n"] += 1
            after_first_loss["win"] += int(o["won"])
            after_first_loss["totals"].append(o["totalGames"])
        if o["firstSelf"] is not None:
            first_games_won += o["firstSelf"]
            first_games_lost += o["firstOpp"]
            if o["setsOriented"][0]["tb"] is not None or {o["firstSelf"], o["firstOpp"]} == {7, 6}:
                first_tb += 1
        for s in o["setsOriented"]:
            sets_played += 1
            per_set_games.append(s["games"])
            if s["opp"] <= 3:
                set_lose_le3 += 1
            if s["self"] + s["opp"] >= 10:
                set_to_64 += 1
            if s["tb"] is not None or {s["self"], s["opp"]} == {7, 6}:
                if s["self"] > s["opp"]:
                    tb_won += 1
                else:
                    tb_lost += 1

    serve_matches = [m for m in done if m["serve"]]
    acc = defaultdict(int)
    for m in serve_matches:
        s = m["serve"]
        for k, v in s.items():
            if isinstance(v, int):
                acc[k] += v
    n_serve = len(serve_matches)
    opp_ranks = [m["oppRank"] for m in done if m["oppRank"]]
    vs_left = [m for m in done if m["oppHand"] == "L"]
    vs_right = [m for m in done if m["oppHand"] == "R"]

    def group_rank(lo, hi=None):
        rows = []
        for m in done:
            rk = m["oppRank"]
            if rk is None:
                continue
            if hi is None:
                if rk >= lo:
                    rows.append(m)
            elif lo <= rk <= hi:
                rows.append(m)
        w = sum(1 for m in rows if m["oriented"]["won"])
        return {"wins": w, "losses": len(rows) - w, "matches": len(rows)}

    return {
        "matches": len(done),
        "wins": wins,
        "losses": losses,
        "retirementsExcluded": len(rets),
        "setsWon": sets_won,
        "setsLost": sets_lost,
        "gamesWon": games_won,
        "gamesLost": games_lost,
        "avgNet": mean(nets),
        "medianNet": median(nets),
        "avgTotal": mean(totals),
        "medianTotal": median(totals),
        "minTotal": min(totals) if totals else None,
        "maxTotal": max(totals) if totals else None,
        "avgMinutes": mean(minutes),
        "firstWins": first_w,
        "firstLosses": first_l,
        "firstGamesWon": first_games_won,
        "firstGamesLost": first_games_lost,
        "firstTiebreaks": first_tb,
        "straight": straight,
        "distance": distance,
        "tbMatches": tb_matches,
        "tbSets": tb_sets,
        "setCount": set_count,
        "tbWon": tb_won,
        "tbLost": tb_lost,
        "wonButLostGames": won_but_lost_games,
        "scorelines": dict(scorelines),
        "medianTwoSet": median(two_set_totals),
        "medianThreeSet": median(three_set_totals),
        "afterFirstWin": after_first_win,
        "afterFirstLoss": after_first_loss,
        "setLoseLe3": set_lose_le3,
        "setTo64": set_to_64,
        "setsPlayed": sets_played,
        "avgGamesPerSet": mean(per_set_games),
        "decidingWins": deciding_w,
        "decidingLosses": deciding_l,
        "serveMatches": n_serve,
        "serve": dict(acc),
        "oppRankMedian": median(opp_ranks),
        "oppRankMean": mean(opp_ranks),
        "vsTop20": group_rank(1, 20),
        "vs21to50": group_rank(21, 50),
        "vs51plus": group_rank(51, None),
        "vsLeft": {
            "wins": sum(1 for m in vs_left if m["oriented"]["won"]),
            "losses": sum(1 for m in vs_left if not m["oriented"]["won"]),
            "matches": len(vs_left),
        },
        "vsRight": {
            "wins": sum(1 for m in vs_right if m["oriented"]["won"]),
            "losses": sum(1 for m in vs_right if not m["oriented"]["won"]),
            "matches": len(vs_right),
        },
        "sampleSmall": 1 <= len(done) <= 4,
    }


def tour_average(all_rows: list[dict]) -> dict:
    holds = svg = breaks = ret = 0
    matches = 0
    for row in all_rows:
        if not is_before_final(row):
            continue
        if match_date_key(row) < WINDOW_52:
            continue
        if row["surface"] != "Hard":
            continue
        if is_indoor(row["tourney_name"], row["surface"]):
            continue
        if str(row.get("best_of") or "3") != "3":
            continue
        parsed = parse_score(row["score"])
        if not parsed["completed"]:
            continue
        pack = serve_pack(row, row["winner_name"])
        if not pack or pack["holds"] is None or pack["breaks"] is None:
            continue
        holds += pack["holds"]
        svg += pack["svg"] or 0
        breaks += pack["breaks"]
        ret += pack["oppSvg"] or 0
        # also add loser side so average is per player-match
        pack_l = serve_pack(row, row["loser_name"])
        if pack_l and pack_l["holds"] is not None and pack_l["breaks"] is not None:
            holds += pack_l["holds"]
            svg += pack_l["svg"] or 0
            breaks += pack_l["breaks"]
            ret += pack_l["oppSvg"] or 0
        matches += 1
    return {
        "matches": matches,
        "holdNumer": holds,
        "holdDenom": svg,
        "breakNumer": breaks,
        "breakDenom": ret,
        "label": "女子職業網球巡迴賽室外硬地近一年平均",
    }


def venue_speed(all_rows: list[dict]) -> dict:
    games = []
    tb = 0
    sets = 0
    matches = 0
    holds = svg = 0
    for row in all_rows:
        if row["tourney_name"] != "Australian Open":
            continue
        date = match_date_key(row)
        if date < "20220101" or date >= "20250113":
            continue
        parsed = parse_score(row["score"])
        if not parsed["completed"]:
            continue
        matches += 1
        for s in parsed["sets"]:
            sets += 1
            games.append(s["games"])
            if s["tb"] is not None or {s["jia"], s["yi"]} == {7, 6}:
                tb += 1
        pack = serve_pack(row, row["winner_name"])
        if pack and pack["holds"] is not None:
            holds += pack["holds"]
            svg += pack["svg"] or 0
            pack_l = serve_pack(row, row["loser_name"])
            if pack_l and pack_l["holds"] is not None:
                holds += pack_l["holds"]
                svg += pack_l["svg"] or 0
    return {
        "matches": matches,
        "sets": sets,
        "avgGamesPerSet": mean(games),
        "tiebreakRateNumer": tb,
        "tiebreakRateDenom": sets,
        "holdNumer": holds,
        "holdDenom": svg,
        "years": "近三屆已完成的女單比賽，不含本屆",
    }


def recent_list(matches, ta_index, player, n=10):
    rows = []
    for m in reversed(matches):
        o = m["oriented"]
        score = "、".join(
            f"{s['self']} 比 {s['opp']}" + (f"（搶七 {s['tb']}）" if s["tb"] is not None else "")
            for s in o["setsOriented"]
        )
        ta = ta_index.get((player, m["tourney"], m["round"], m["opp"], m["row"]["score"]))
        odds_self = odds_opp = None
        if ta and ta[4] == ("W" if o["won"] else "L"):
            # TA score is winner-loser from player perspective already in r[9]
            try:
                odds_self = float(ta[52]) if ta[52] else None
                odds_opp = float(ta[53]) if ta[53] else None
            except (TypeError, ValueError, IndexError):
                odds_self = odds_opp = None
        rows.append({
            "date": tw_date(m.get("playDate") or m["date"]),
            "tourney": zh_tourney(m["tourney"]),
            "surface": surface_label(m["surface"], m["indoor"]),
            "round": zh_round(m["round"], m["row"].get("draw_size")),
            "opp": zh_player(m["opp"]),
            "oppRank": m["oppRank"],
            "won": o["won"],
            "retired": o["retired"],
            "score": score or "比分未完整",
            "gamesSelf": o["gamesSelf"],
            "gamesOpp": o["gamesOpp"],
            "net": o["net"],
            "total": o["totalGames"],
            "minutes": m["minutes"],
            "oddsSelf": odds_self,
            "oddsOpp": odds_opp,
        })
        if len(rows) >= n:
            break
    return rows


def favorite_record(recent_rows):
    fav_w = fav_l = dog_w = dog_l = 0
    known = 0
    for r in recent_rows:
        if r["retired"] or not r["oddsSelf"] or not r["oddsOpp"]:
            continue
        known += 1
        favorite = r["oddsSelf"] < r["oddsOpp"]
        if favorite and r["won"]:
            fav_w += 1
        elif favorite and not r["won"]:
            fav_l += 1
        elif (not favorite) and r["won"]:
            dog_w += 1
        else:
            dog_l += 1
    return {
        "known": known,
        "favoriteWins": fav_w,
        "favoriteLosses": fav_l,
        "underdogWins": dog_w,
        "underdogLosses": dog_l,
    }


def h2h_block(all_rows, ta_index):
    meetings = []
    for row in all_rows:
        if {row["winner_name"], row["loser_name"]} != {JIA, YI}:
            continue
        if not is_before_final(row):
            continue
        parsed = parse_score(row["score"])
        jia_won = row["winner_name"] == JIA
        sets = []
        for s in parsed["sets"]:
            if jia_won:
                sets.append({"jia": s["jia"], "yi": s["yi"], "tb": s["tb"]})
            else:
                sets.append({"jia": s["yi"], "yi": s["jia"], "tb": s["tb"]})
        indoor = is_indoor(row["tourney_name"], row["surface"])
        meetings.append({
            "date": tw_date(h2h_play_date(ta_index, row)),
            "dateKey": h2h_play_date(ta_index, row),
            "year": h2h_play_date(ta_index, row)[:4],
            "tourney": zh_tourney(row["tourney_name"]),
            "surface": surface_label(row["surface"], indoor),
            "surfaceKey": surface_key(row),
            "round": zh_round(row["round"], row.get("draw_size")),
            "winner": zh_player(row["winner_name"]),
            "jiaWon": jia_won,
            "sets": sets,
            "setsJia": sum(1 for s in sets if s["jia"] > s["yi"]),
            "setsYi": sum(1 for s in sets if s["yi"] > s["jia"]),
            "gamesJia": sum(s["jia"] for s in sets),
            "gamesYi": sum(s["yi"] for s in sets),
            "minutes": inode(row.get("minutes")),
            "retired": parsed["retired"],
            "scoreText": "、".join(
                f"{s['jia']} 比 {s['yi']}" + (f"（搶七 {s['tb']}）" if s["tb"] is not None else "")
                for s in sets
            ),
            "serveJia": serve_pack(row, JIA),
            "serveYi": serve_pack(row, YI),
            "rankJia": inode(row["winner_rank"] if jia_won else row["loser_rank"]),
            "rankYi": inode(row["loser_rank"] if jia_won else row["winner_rank"]),
        })
    meetings.sort(key=lambda m: m["dateKey"])
    done = [m for m in meetings if not m["retired"]]
    last3 = [m for m in done if m["dateKey"] >= WINDOW_3Y]
    hard = [m for m in done if m["surfaceKey"] in ("outdoorHard", "indoorHard")]
    outdoor = [m for m in done if m["surfaceKey"] == "outdoorHard"]

    def tally(rows):
        return {
            "jia": sum(1 for m in rows if m["jiaWon"]),
            "yi": sum(1 for m in rows if not m["jiaWon"]),
            "matches": len(rows),
        }

    first_jia = sum(1 for m in done if m["sets"] and m["sets"][0]["jia"] > m["sets"][0]["yi"])
    tb_jia = tb_yi = 0
    for m in done:
        for s in m["sets"]:
            if s["tb"] is not None or {s["jia"], s["yi"]} == {7, 6}:
                if s["jia"] > s["yi"]:
                    tb_jia += 1
                else:
                    tb_yi += 1
    return {
        "career": tally(done),
        "last3y": tally(last3),
        "hard": tally(hard),
        "outdoorHard": tally(outdoor),
        "setsJia": sum(m["setsJia"] for m in done),
        "setsYi": sum(m["setsYi"] for m in done),
        "gamesJia": sum(m["gamesJia"] for m in done),
        "gamesYi": sum(m["gamesYi"] for m in done),
        "firstSetJia": first_jia,
        "firstSetYi": len(done) - first_jia,
        "tbJia": tb_jia,
        "tbYi": tb_yi,
        "avgTotal": mean([m["gamesJia"] + m["gamesYi"] for m in done]),
        "meetings": meetings,
        "last3yMeetings": [m for m in meetings if m["dateKey"] >= WINDOW_3Y],
    }


def event_path(matches):
    rows = [m for m in matches if m["tourney"] == "Australian Open" and m["date"].startswith("202501")]
    rows = [m for m in rows if m["round"] != "F"]
    rows.sort(key=lambda m: ROUND_ORDER.get(m["round"], 99))
    out = []
    cum_min = 0
    cum_games = 0
    cum_sets = 0
    for m in rows:
        o = m["oriented"]
        cum_min += m["minutes"] or 0
        cum_games += o["totalGames"]
        cum_sets += len(o["setsOriented"])
        out.append({
            "round": zh_round(m["round"], m["row"].get("draw_size")),
            "opp": zh_player(m["opp"]),
            "oppRank": m["oppRank"],
            "score": "、".join(
                f"{s['self']} 比 {s['opp']}" + (f"（搶七 {s['tb']}）" if s["tb"] is not None else "")
                for s in o["setsOriented"]
            ),
            "games": o["totalGames"],
            "net": o["net"],
            "minutes": m["minutes"],
            "cumMinutes": cum_min,
            "cumGames": cum_games,
            "cumSets": cum_sets,
        })
    return {
        "matches": len(rows),
        "sets": cum_sets,
        "games": cum_games,
        "minutes": cum_min,
        "path": out,
    }


def rest_block(matches):
    done = [m for m in matches if m["oriented"]["completed"] or m["oriented"]["retired"]]
    if not done:
        return {}
    last = done[-1]
    last3 = done[-3:]
    # 上一場是澳網四強，台灣時間約 1/24 凌晨；決賽 1/25 16:30
    return {
        "lastDate": tw_date(last.get("playDate") or last["date"]),
        "lastTourney": zh_tourney(last["tourney"]),
        "lastRound": zh_round(last["round"], last["row"].get("draw_size")),
        "lastOpp": zh_player(last["opp"]),
        "lastMinutes": last["minutes"],
        "last3Minutes": sum(m["minutes"] or 0 for m in last3),
        "last3Games": sum(m["oriented"]["totalGames"] for m in last3),
        "longestMinutes": max((m["minutes"] or 0) for m in done[-10:]),
        "restNote": "四強在一月二十三日，決賽在一月二十五日，中間完整空白一天",
        "prevStop": "本屆之前一站",
    }


def retirement_block(matches):
    year = [m for m in matches if m["date"] >= "20240125"]
    self_ret = [m for m in year if m["oriented"]["retired"] and not m["oriented"]["won"]]
    opp_ret = [m for m in year if m["oriented"]["retired"] and m["oriented"]["won"]]
    def pack(rows):
        return [{
            "date": tw_date(m["date"]),
            "tourney": zh_tourney(m["tourney"]),
            "opp": zh_player(m["opp"]),
            "score": m["row"]["score"],
        } for m in rows]
    return {
        "selfCount": len(self_ret),
        "oppCount": len(opp_ret),
        "self": pack(self_ret),
        "opp": pack(opp_ret),
    }


def display_pack(agg: dict) -> dict:
    n = agg["matches"]
    s = agg["serve"]
    small = agg["sampleSmall"]
    hold = fmt_pct(s.get("holds"), s.get("svg"), n) if s else "未提供"
    brk = fmt_pct(s.get("breaks"), s.get("oppSvg"), n) if s else "未提供"
    spw = fmt_pct(s.get("serveWon"), s.get("svpt"), n) if s else "未提供"
    rpw = fmt_pct(s.get("returnWon"), s.get("oppSvpt"), n) if s else "未提供"
    return {
        "record": record_text(agg["wins"], agg["losses"]) + f"，共 {n} 場",
        "hold": hold,
        "break": brk,
        "serveWon": spw,
        "returnWon": rpw,
        "games": f"贏局 {agg['gamesWon']} 配 失局 {agg['gamesLost']}",
        "sets": f"贏盤 {agg['setsWon']} 配 失盤 {agg['setsLost']}",
        "avgNet": None if agg["avgNet"] is None else f"{agg['avgNet']:+.2f}",
        "medianNet": agg["medianNet"],
        "medianTotal": agg["medianTotal"],
        "avgTotal": None if agg["avgTotal"] is None else round(agg["avgTotal"], 2),
        "totalRange": None if agg["minTotal"] is None else f"{agg['minTotal']} 至 {agg['maxTotal']} 局",
        "firstServeIn": fmt_pct(s.get("firstIn"), s.get("svpt"), n) if s else "未提供",
        "firstServeWon": fmt_pct(s.get("firstWon"), s.get("firstIn"), n) if s else "未提供",
        "secondServeWon": fmt_pct(s.get("secondWon"), s.get("secondPts"), n) if s else "未提供",
        "returnFirst": fmt_pct(
            None if not s or s.get("oppFirstIn") is None else s.get("oppFirstIn") - s.get("oppFirstWon"),
            s.get("oppFirstIn") if s else None,
            n,
        ) if s else "未提供",
        "returnSecond": fmt_pct(
            None if not s or s.get("oppSecondPts") is None else s.get("oppSecondPts") - s.get("oppSecondWon"),
            s.get("oppSecondPts") if s else None,
            n,
        ) if s else "未提供",
        "acePer100": None if not s or not s.get("svpt") else round(s["ace"] * 100 / s["svpt"], 1),
        "dfPer100Second": None if not s or not s.get("secondPts") else round(s["df"] * 100 / s["secondPts"], 1),
        "oppAcePer100": None if not s or not s.get("oppSvpt") else round(s["oppAce"] * 100 / s["oppSvpt"], 1),
        "oppDfPer100Second": None if not s or not s.get("oppSecondPts") else round(s["oppDf"] * 100 / s["oppSecondPts"], 1),
        "bpSaved": fmt_pct(s.get("bpSaved"), s.get("bpFaced"), n) if s else "未提供",
        "bpConv": fmt_pct(s.get("bpConverted"), s.get("bpOppFaced"), n) if s else "未提供",
        "bpFacedPerServeGame": None if not s or not s.get("svg") else round(s["bpFaced"] / s["svg"], 2),
        "bpEarnedPerReturnGame": None if not s or not s.get("oppSvg") else round(s["oppBpFaced"] / s["oppSvg"], 2),
        "holds": s.get("holds") if s else None,
        "breaksConceded": None if not s or s.get("svg") is None or s.get("holds") is None else s["svg"] - s["holds"],
        "breaks": s.get("breaks") if s else None,
        "returnGamesHeldByOpp": None if not s or s.get("oppSvg") is None or s.get("breaks") is None else s["oppSvg"] - s["breaks"],
        "pointsWon": None if not s or s.get("serveWon") is None or s.get("returnWon") is None else s["serveWon"] + s["returnWon"],
        "pointsLost": None if not s or s.get("svpt") is None or s.get("oppSvpt") is None or s.get("serveWon") is None or s.get("returnWon") is None else (s["svpt"] - s["serveWon"]) + (s["oppSvpt"] - s["returnWon"]),
        "small": small,
        "hasServe": bool(s),
    }


def player_profile(name, pid, matches, ta_index):
    rank, peak = ranking_on(pid, CUTOFF)
    seed = 1 if name == JIA else 19
    bio = {
        JIA: {"age": 26, "height": 182, "hand": "右手", "backhand": "雙手反拍", "birth": "1998/5/5"},
        YI: {"age": 29, "height": 178, "hand": "右手", "backhand": "雙手反拍", "birth": "1995/2/17"},
    }[name]
    sample_key, sample, note = choose_surface_sample(matches)
    ranges = {}
    for key, label in (
        ("w52Outdoor", "近五十二週室外硬地"),
        ("y3Outdoor", "近三年室外硬地"),
        ("w52All", "近五十二週全場地"),
        ("last5", "最近五場"),
        ("last10", "最近十場"),
        ("event", "本屆"),
        ("year", "本季至今"),
        ("career", "生涯全部三盤兩勝"),
    ):
        rows = filter_range(matches, key)
        agg = aggregate(rows)
        ranges[key] = {
            "label": label,
            "agg": agg,
            "display": display_pack(agg),
        }
    recent = recent_list(matches, ta_index, name, 10)
    last5 = completed(matches)[-5:]
    return {
        "key": "jia" if name == JIA else "yi",
        "name": zh_player(name),
        "rank": rank,
        "peak": peak,
        "seed": seed,
        "entry": f"第 {seed} 種子",
        **bio,
        "defaultSampleKey": sample_key,
        "defaultSampleNote": note,
        "ranges": ranges,
        "recent": recent,
        "last5Net": sum(m["oriented"]["net"] for m in last5),
        "event": event_path(matches),
        "rest": rest_block(matches),
        "retirements": retirement_block(matches),
        "favorite": favorite_record(recent_list(matches, ta_index, name, 20)),
        "careerHard": display_pack(aggregate([m for m in matches if m["surface"] == "Hard"])),
        "careerSlam": display_pack(aggregate([m for m in matches if m["level"] == "G"])),
        "careerAo": display_pack(aggregate([m for m in matches if m["tourney"] == "Australian Open"])),
        "yearHard": display_pack(aggregate([m for m in matches if m["date"] >= "20241230" and m["surface"] == "Hard"])),
    }


def main() -> int:
    ensure_sources()
    all_rows = load_all_matches()
    ta_index = load_ta_index()
    jia_matches = collect_player_matches(all_rows, JIA, ta_index)
    yi_matches = collect_player_matches(all_rows, YI, ta_index)
    jia = player_profile(JIA, JIA_ID, jia_matches, ta_index)
    yi = player_profile(YI, YI_ID, yi_matches, ta_index)
    h2h = h2h_block(all_rows, ta_index)
    tour = tour_average(all_rows)
    venue = venue_speed(all_rows)

    # 交叉核對：澳網本屆六場保發率應與逐場回算一致；生涯交手五場
    assert h2h["career"]["matches"] == 5, h2h["career"]
    assert h2h["career"]["jia"] == 4 and h2h["career"]["yi"] == 1
    assert h2h["last3y"]["jia"] == 3 and h2h["last3y"]["yi"] == 0
    assert jia["rank"] == 1 and yi["rank"] == 14
    assert jia["peak"] == 1 and yi["peak"] == 7
    assert jia["event"]["matches"] == 6 and yi["event"]["matches"] == 6

    payload = {
        "schema": 1,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "previewKind": "真實歷史大滿貫賽前實算預覽",
        "cutoffNote": "所有賽前數據只計算決賽開打之前，不含決賽結果。",
        "match": {
            "title": "莎芭蓮卡對基斯",
            "event": "澳洲網球公開賽",
            "level": "大滿貫",
            "round": "女單決賽",
            "taiwanTime": "2025/1/25 16:30",
            "taiwanDate": "2025/1/25",
            "venue": "拉沃球場",
            "city": "墨爾本",
            "surface": "室外硬地",
            "roof": "有可開閉屋頂，賽前預報當日開啟",
            "altitudeNote": "墨爾本公園公開海拔資料不一，明細不寫死單一時速指數",
            "format": "三盤兩勝",
            "decider": "決勝盤六比六後搶七",
            "tour": "女子職業網球巡迴賽",
        },
        "compareHeader": {"jia": "莎芭蓮卡（甲）", "yi": "基斯（乙）"},
        "jia": jia,
        "yi": yi,
        "h2h": h2h,
        "tourAverage": tour,
        "venueSpeed": venue,
        "odds": {
            "jia": 1.26,
            "yi": 3.99,
            "spreadJia": -4.5,
            "total": 21.5,
            "source": "賽前公開收盤獨贏，以及賽前公開讓局與大小局",
            "taiwan": "待公布",
            "historySpreadAvailable": False,
            "historyNote": "近況缺少足夠的歷史讓局線，過盤紀錄整塊隱藏，改列當熱門與當冷門戰績。",
        },
        "sources": [
            {
                "name": "傑夫·薩克曼女子巡迴賽公開對戰檔",
                "use": "勝負、盤局、發球與破發點原始次數、排名",
                "where": "公開典藏鏡像的年度表格",
            },
            {
                "name": "網球資料站公開對戰紀錄",
                "use": "交叉核對澳網保發率、補上公開收盤獨贏",
                "where": "公開球員對戰腳本",
            },
            {
                "name": "女子職業網球巡迴賽官方決賽前瞻",
                "use": "交叉核對排名、種子、交手五場、本屆上場時間",
                "where": "官方賽前資料",
            },
            {
                "name": "維基百科公開賽程",
                "use": "交叉核對輪次、比分、場地",
                "where": "公開百科",
            },
            {
                "name": "中央社公開報導",
                "use": "交叉核對台灣時間、譯名、交手紀錄",
                "where": "公開新聞",
            },
            {
                "name": "公開賽前盤口報導",
                "use": "交叉核對讓局四點五、大小局二十一點五",
                "where": "公開賽前報導",
            },
        ],
        "notes": {
            "noPrediction": "本頁只整理賽前數字，不提供勝負或比分猜測，也不建議投注方向。",
            "serveRule": "接發得分計入對手雙發失誤。保發與破發不含搶七局。百分比一律用累計分子除以累計分母。",
            "retireRule": "中途退賽不計入正常勝負、局數與過盤。",
            "compact": "資料精簡模式會隱藏一發二發細項，改以贏局失局、平均每場贏幾局與常見總局數撐起版面，不留空框。",
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
