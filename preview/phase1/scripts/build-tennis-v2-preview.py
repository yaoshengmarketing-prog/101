#!/usr/bin/env python3
"""Build the tennis v2 preview snapshot from allowed public sources.

Sources:
- Jeff Sackmann WTA match files, via the public archival mirror
- Tennis Abstract public match logs (2026 tour-level results and serve counts)
- Hugging Face weekly Sackmann-format 2026 file, used only for tour averages
- WTA / United Cup official pages for fixture, ranking, and head-to-head checks

Never invents a number. Missing fields stay blank.
Does not fetch forbidden live-score sites. Stops on HTTP 403.
"""
from __future__ import annotations

import ast
import csv
import json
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
from tennis_v2_enrichment import (
    compute_common_opponents,
    compute_odds_splits,
    compute_player_bio,
    compute_surface_splits,
    compute_tier_splits,
    compute_venue_speed_3y,
    enrich_agg_and_display,
    enrich_h2h_meetings,
    enrich_match_hands,
    enrich_rest_and_same_rest,
    load_csv_cached,
    load_hf_odds_index,
    load_latest_rank_points,
    load_players_map,
)

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT = DATA / "tennis-v2-preview.json"
CACHE = Path(os.environ.get("TENNIS_V2_CACHE", "/tmp/tennis-v2/src"))
TA_CACHE = Path(os.environ.get("TENNIS_V2_TA", "/tmp/tennis-v2/ta"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (compatible; preview-builder/1.0)"

CUTOFF = "20270102"  # 聯合盃開打日，當日與之後一律排除
WINDOW_52 = "20260102"
WINDOW_3Y = "20240102"
WINDOW_7 = "20261226"
WINDOW_14 = "20261219"
YEAR_START = "20260101"
JIA = "Coco Gauff"
YI = "Yulia Putintseva"
JIA_ID = "221103"
YI_ID = "201709"
JIA_TA = "CocoGauff"
YI_TA = "YuliaPutintseva"
OFFICIAL_RANK = {JIA: 4, YI: 61}
OFFICIAL_PEAK = {JIA: 2, YI: 20}
# 公開賽果頁核對過的實際比賽日；只補資料站沒寫比賽日的近況與退賽場次。
MATCH_DATES = {
    ("Coco Gauff", "Beijing", "R64", "Camila Osorio"): "20261003",
    ("Coco Gauff", "Beijing", "R32", "Xinran Sun"): "20261005",
    ("Coco Gauff", "Beijing", "R16", "Elise Mertens"): "20261007",
    ("Coco Gauff", "US Open", "R64", "Paula Badosa"): "20260903",
    ("Coco Gauff", "US Open", "SF", "Elena Rybakina"): "20260911",
    ("Coco Gauff", "Indian Wells", "R32", "Alexandra Eala"): "20260309",
    ("Coco Gauff", "BJK Cup Relegation", "RR", "Dalma Galfi"): "20261121",
    ("Yulia Putintseva", "Tokyo", "R16", "Elena Rybakina"): "20261029",
    ("Yulia Putintseva", "Tokyo", "R32", "Maria Sakkari"): "20261027",
    ("Yulia Putintseva", "Ningbo", "R32", "Diana Shnaider"): "20261020",
    ("Yulia Putintseva", "Wuhan", "R32", "Diana Shnaider"): "20261014",
    ("Yulia Putintseva", "Wuhan", "R64", "Zeynep Sonmez"): "20261013",
    ("Yulia Putintseva", "US Open", "R128", "Belinda Bencic"): "20260901",
    ("Yulia Putintseva", "Cincinnati", "R128", "Liudmila Samsonova"): "20260814",
    ("Yulia Putintseva", "Toronto", "R128", "Shuai Zhang"): "20260803",
    ("Yulia Putintseva", "BJK Cup Finals", "RR", "Cristina Bucsa"): "20260923",
}
H2H_DATES = {
    ("Rome", "20210510"): "20210510",
    ("Madrid", "20220428"): "20220430",
    ("Rome", "20230508"): "20230511",
    ("Cincinnati", "20240812"): "20240815",
}
OU_LINE = 21.5

SACKMANN_ROOT = "https://raw.githubusercontent.com/Aneeshers/tennis-sackmann-archive/master"
SACKMANN_BASE = f"{SACKMANN_ROOT}/wta"
TA_BASE = "https://www.tennisabstract.com/jsmatches"
TA_CLASSIC = "https://www.tennisabstract.com/cgi-bin/player-classic.cgi"
HF_ROOT = "https://huggingface.co/datasets/minmaxxxer/atp-wta-matches-with-odds/resolve/main"
HF_2026 = f"{HF_ROOT}/wta_matches_2026.csv"
RANK_JS = {
    "wta": "https://www.tennisabstract.com/jsplayers/curr_rank_wta.js",
    "atp": "https://www.tennisabstract.com/jsplayers/curr_rank_atp.js",
}
TOUR = "wta"
EVENT_KEY = "United Cup"
EVENT_YEAR = "202701"
SURFACE_PREF = "outdoorHard"
BEST_OF = 3
JIA_ENTRY = "美國隊女單"
YI_ENTRY = "哈薩克隊女單"
TA_SLUGS = {JIA: JIA_TA, YI: YI_TA}
PLAYER_IDS = {JIA: JIA_ID, YI: YI_ID}
INCLUDE_SACKMANN_2026 = False

FORBIDDEN = (
    "teamrankings.com",
    "covers.com",
    "flashscore",
    "moneypuck",
    "dailyfaceoff",
    "fotmob",
    "sofascore",
)

TA_LEVEL_OK = {"G", "PM", "P", "I", "F", "D", "A"}


def fetch(url: str, dest: Path) -> bytes:
    low = url.lower()
    if any(bad in low for bad in FORBIDDEN):
        raise RuntimeError(f"禁止來源 {url}")
    if dest.exists() and dest.stat().st_size > 40:
        return dest.read_bytes()
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read()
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
    return load_csv_cached(path)


def parse_ta(path: Path) -> list[list]:
    text = path.read_text(encoding="utf-8")
    rows = []
    for pat in (r"var matchmx = (\[.*?\]);", r"var morematchmx = (\[.*?\]);"):
        m = re.search(pat, text, re.S)
        if m:
            rows.extend(ast.literal_eval(m.group(1)))
    if not rows:
        raise RuntimeError(f"無法解析公開對戰檔 {path}")
    return rows


def ymd(value: str) -> str:
    return value.replace("-", "")[:8]


def tw_date(yyyymmdd: str) -> str:
    return f"{yyyymmdd[:4]}/{int(yyyymmdd[4:6])}/{int(yyyymmdd[6:8])}"


def parse_score(score: str) -> dict:
    raw = (score or "").strip()
    walkover = bool(re.search(r"\b(W/O|WO|Walkover)\b", raw, re.I))
    retired = bool(re.search(r"\b(RET|DEF)\b", raw, re.I)) and not walkover
    cleaned = re.sub(r"\b(RET|DEF|W/O|WO|Walkover)\b", "", raw, flags=re.I).strip()
    sets = []
    for token in cleaned.split():
        m = re.match(r"^(\d+)-(\d+)(?:\((\d+)\))?$", token)
        if not m:
            continue
        a, b = int(m.group(1)), int(m.group(2))
        if a == 0 and b == 0:
            continue
        tb = int(m.group(3)) if m.group(3) is not None else None
        sets.append({"jia": a, "yi": b, "tb": tb, "games": a + b})
    games_jia = sum(s["jia"] for s in sets)
    games_yi = sum(s["yi"] for s in sets)
    sets_jia = sum(1 for s in sets if s["jia"] > s["yi"])
    sets_yi = sum(1 for s in sets if s["yi"] > s["jia"])
    tb_sets = [s for s in sets if s["tb"] is not None or {s["jia"], s["yi"]} == {7, 6}]
    return {
        "raw": raw,
        "retired": retired,
        "walkover": walkover,
        "sets": sets,
        "gamesJia": games_jia,
        "gamesYi": games_yi,
        "setsJia": sets_jia,
        "setsYi": sets_yi,
        "totalGames": games_jia + games_yi,
        "tiebreaks": len(tb_sets),
        "completed": (not retired) and (not walkover) and max(sets_jia, sets_yi) >= 2 and sets_jia != sets_yi,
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


def record_text(wins, losses):
    return f"{wins} 勝 {losses} 敗"


def fmt_pct(numer, denom, sample_matches):
    if denom in (None, 0) or numer is None:
        return ""
    if sample_matches is not None and 1 <= sample_matches <= 4:
        return f"{int(numer)}／{int(denom)}"
    return f"{numer / denom * 100:.1f}％（{int(numer)}／{int(denom)}）"


def tour_prefix() -> str:
    return "wta" if TOUR == "wta" else "atp"


def ta_slug_for(player: str) -> str:
    if player in TA_SLUGS:
        return TA_SLUGS[player]
    return "".join(ch for ch in player.replace("-", " ") if ch.isalnum() or ch.isspace()).replace(" ", "")


def fetch_ta_player(player: str) -> None:
    slug = ta_slug_for(player)
    TA_SLUGS[player] = slug
    dest = TA_CACHE / f"{slug}.js"
    career = TA_CACHE / f"{slug}Career.js"
    try:
        fetch(f"{TA_BASE}/{slug}.js", dest)
        try:
            fetch(f"{TA_BASE}/{slug}Career.js", career)
        except RuntimeError:
            pass
        return
    except RuntimeError:
        pass
    classic = TA_CACHE / f"{slug}-classic.html"
    try:
        fetch(f"{TA_CLASSIC}?p={slug}", classic)
    except RuntimeError:
        pass


def ensure_sources():
    CACHE.mkdir(parents=True, exist_ok=True)
    TA_CACHE.mkdir(parents=True, exist_ok=True)
    prefix = tour_prefix()
    base = f"{SACKMANN_ROOT}/{prefix}"
    for year in range(2009, 2026):
        fetch(f"{base}/{prefix}_matches_{year}.csv", CACHE / f"{prefix}_matches_{year}.csv")
    fetch(f"{base}/{prefix}_matches_2026.csv", CACHE / f"{prefix}_matches_2026.csv")
    fetch(f"{base}/{prefix}_players.csv", CACHE / f"{prefix}_players.csv")
    fetch(f"{base}/{prefix}_rankings_10s.csv", CACHE / f"{prefix}_rankings_10s.csv")
    fetch(f"{base}/{prefix}_rankings_20s.csv", CACHE / f"{prefix}_rankings_20s.csv")
    try:
        fetch(f"{base}/{prefix}_rankings_current.csv", CACHE / f"{prefix}_rankings_current.csv")
    except RuntimeError:
        pass
    for hf_year in (2025, 2026):
        try:
            fetch(f"{HF_ROOT}/{prefix}_matches_{hf_year}.csv", CACHE / f"hf_{prefix}_matches_{hf_year}.csv")
        except RuntimeError:
            pass
    try:
        fetch(RANK_JS[prefix], CACHE / f"curr_rank_{prefix}.js")
    except RuntimeError:
        pass
    for player in (JIA, YI):
        fetch_ta_player(player)


def load_all_matches() -> list[dict]:
    rows = []
    prefix = tour_prefix()
    last_year = 2027 if INCLUDE_SACKMANN_2026 else 2026
    for year in range(2009, last_year):
        path = CACHE / f"{prefix}_matches_{year}.csv"
        if path.exists():
            rows.extend(load_csv(path))
    return rows


def parse_ta_file(path: Path) -> list[list]:
    if not path.exists() or path.stat().st_size < 20:
        return []
    try:
        return parse_ta(path)
    except RuntimeError:
        text = path.read_text(encoding="utf-8", errors="replace")
        rows = []
        for pat in (r"var matchmx = (\[.*?\]);", r"var morematchmx = (\[.*?\]);"):
            m = re.search(pat, text, re.S)
            if m:
                rows.extend(ast.literal_eval(m.group(1)))
        return rows


def ta_rows_for(player: str) -> list[list]:
    slug = ta_slug_for(player)
    rows = parse_ta_file(TA_CACHE / f"{slug}.js") + parse_ta_file(TA_CACHE / f"{slug}Career.js")
    if not rows:
        rows = parse_ta_file(TA_CACHE / f"{slug}-classic.html")
    seen = set()
    out = []
    for r in rows:
        key = (str(r[0]), str(r[1]).strip(), str(r[8]), str(r[11]).strip(), str(r[9]))
        if key in seen:
            continue
        seen.add(key)
        out.append(r)
    return out


def load_ta_index() -> dict:
    index = {}
    for player in (JIA, YI):
        for r in ta_rows_for(player):
            key = (player, str(r[1]).strip(), str(r[8]), str(r[11]).strip(), str(r[9]))
            index[key] = r
    return index


def ranking_files() -> list[str]:
    prefix = tour_prefix()
    files = [f"{prefix}_rankings_10s.csv", f"{prefix}_rankings_20s.csv"]
    if (CACHE / f"{prefix}_rankings_current.csv").exists():
        files.append(f"{prefix}_rankings_current.csv")
    return files


def current_rank_from_js(player: str) -> int | None:
    path = CACHE / f"curr_rank_{tour_prefix()}.js"
    if not path.exists():
        return None
    text = path.read_text(encoding="utf-8", errors="replace")
    m = re.search(r"var currRank = (\{.*?\});", text, re.S)
    if not m:
        return None
    try:
        ranks = ast.literal_eval(m.group(1))
    except (SyntaxError, ValueError):
        return None
    raw = ranks.get(player) or ranks.get(player.replace("-", " "))
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def lookup_player_id(name: str) -> str:
    if name in PLAYER_IDS and PLAYER_IDS[name]:
        return PLAYER_IDS[name]
    path = CACHE / f"{tour_prefix()}_players.csv"
    if not path.exists():
        return ""
    target = name.replace("-", " ").lower()
    for row in load_csv(path):
        full = f"{row.get('name_first', '')} {row.get('name_last', '')}".strip()
        if full.replace("-", " ").lower() == target:
            pid = str(row.get("player_id") or "")
            PLAYER_IDS[name] = pid
            return pid
    return ""


def ranking_on(player_id: str, before: str) -> tuple[int | None, int | None]:
    best = None
    current = None
    current_date = ""
    for fn in ranking_files():
        path = CACHE / fn
        if not path.exists():
            continue
        for r in load_csv(path):
            pid = r.get("player") or r.get("player_id")
            if pid != player_id:
                continue
            date = r.get("ranking_date") or ""
            if date >= before:
                continue
            try:
                rank = int(r.get("rank") or r.get("ranking"))
            except (TypeError, ValueError):
                continue
            if best is None or rank < best:
                best = rank
            if date >= current_date:
                current_date = date
                current = rank
    return current, best


def player_side(row: dict, name: str) -> str | None:
    if names_match(row["winner_name"], name):
        return "winner"
    if names_match(row["loser_name"], name):
        return "loser"
    return None


def match_date_key(row: dict) -> str:
    return ymd(row["tourney_date"])


def play_date_from_ta(ta_index, row: dict) -> str | None:
    if not ta_index:
        return None
    for player in (row["winner_name"], row["loser_name"]):
        opp = row["loser_name"] if player == row["winner_name"] else row["winner_name"]
        ta = ta_index.get((player, row["tourney_name"].strip(), row["round"], opp, row["score"]))
        if ta:
            if len(ta) > 40 and ta[40]:
                stamp = str(ta[40])[:8]
                if stamp.isdigit():
                    return stamp
            stamp = str(ta[0])[:8]
            if stamp.isdigit():
                return stamp
    return None


def h2h_play_date(ta_index, row: dict) -> str:
    found = play_date_from_ta(ta_index, row)
    if found and found != match_date_key(row):
        return found
    return H2H_DATES.get((row["tourney_name"], match_date_key(row))) or found or match_date_key(row)


def is_before_cutoff(row: dict) -> bool:
    return match_date_key(row) < CUTOFF


def orient_score(row: dict, player: str) -> dict:
    parsed = parse_score(row["score"])
    won = names_match(row["winner_name"], player)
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
        "countsInRecord": (not parsed["walkover"]) and (parsed["completed"] or parsed["retired"]),
        "countsInGames": parsed["completed"],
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
    indoor = is_indoor(row["tourney_name"].strip(), row["surface"]) or row["surface"] in ("IHard", "Indoor Hard")
    surface = "Hard" if row["surface"] in ("Hard", "IHard", "Indoor Hard") else row["surface"]
    if surface == "Hard":
        return "indoorHard" if indoor else "outdoorHard"
    if surface == "Clay":
        return "clay"
    if surface == "Grass":
        return "grass"
    return "other"


def ta_to_row(player: str, r: list) -> dict | None:
    week = str(r[0])[:8]
    match_date = None
    if len(r) > 40 and r[40]:
        stamp = str(r[40])[:8]
        if stamp.isdigit():
            match_date = stamp
    date = match_date or week
    if not date.isdigit() or date >= CUTOFF:
        return None
    level = str(r[3] or "")
    rnd = str(r[8] or "")
    tourney = str(r[1] or "").strip()
    if rnd in ("Q1", "Q2", "Q3"):
        return None
    if level not in TA_LEVEL_OK:
        return None
    allowed = {"3", "5"} if TOUR == "atp" else {str(BEST_OF)}
    if str(r[10] or "3") not in allowed:
        return None
    won = str(r[4]) == "W"
    opp = str(r[11]).strip()
    score = str(r[9] or "").strip()
    surface = str(r[2] or "")
    minutes = inode(r[20]) if len(r) > 20 else None
    self_rank = inode(r[5])
    opp_rank = inode(r[12]) if len(r) > 12 else None
    self_hand = "R"
    opp_hand = str(r[15]).strip() if len(r) > 15 and r[15] else ""
    row = {
        "tourney_name": tourney,
        "surface": "Hard" if surface in ("Hard", "IHard") else surface,
        "draw_size": "",
        "tourney_level": level,
        "tourney_date": date,
        "_date_exact": bool(match_date),
        "_tourney_week": week,
        "winner_name": player if won else opp,
        "loser_name": opp if won else player,
        "winner_hand": self_hand if won else opp_hand,
        "loser_hand": opp_hand if won else self_hand,
        "score": score,
        "best_of": str(BEST_OF),
        "round": rnd,
        "minutes": "" if minutes is None else str(minutes),
        "winner_rank": self_rank if won else opp_rank,
        "loser_rank": opp_rank if won else self_rank,
        "winner_id": lookup_player_id(player if won else opp),
        "loser_id": lookup_player_id(opp if won else player),
    }
    # Tennis Abstract serve columns: 21-29 self, 30-38 opponent
    def put(prefix, start):
        keys = ("ace", "df", "svpt", "1stIn", "1stWon", "2ndWon", "SvGms", "bpSaved", "bpFaced")
        for i, key in enumerate(keys):
            idx = start + i
            row[f"{prefix}_{key}"] = "" if len(r) <= idx or r[idx] in ("", None) else r[idx]
    if won:
        put("w", 21)
        put("l", 30)
    else:
        put("l", 21)
        put("w", 30)
    if surface == "IHard":
        row["_force_indoor"] = True
    return row


def names_match(left: str, right: str) -> bool:
    return (left or "").replace("-", " ").strip().lower() == (right or "").replace("-", " ").strip().lower()


def row_has_player(row: dict, player: str) -> bool:
    return names_match(row.get("winner_name"), player) or names_match(row.get("loser_name"), player)


def collect_player_matches(all_rows: list[dict], player: str, ta_index: dict | None = None) -> list[dict]:
    out = []
    source_rows = [row for row in all_rows if row_has_player(row, player)]
    ta_rows = ta_rows_for(player)
    for raw in ta_rows:
        converted = ta_to_row(player, raw)
        week = (converted or {}).get("_tourney_week") or (converted or {}).get("tourney_date") or ""
        if converted and week >= "20260101":
            source_rows.append(converted)
    if INCLUDE_SACKMANN_2026 or not ta_rows:
        y2026 = CACHE / f"{tour_prefix()}_matches_2026.csv"
        if y2026.exists():
            for row in load_csv(y2026):
                if row_has_player(row, player):
                    source_rows.append(row)
    seen = set()
    for row in source_rows:
        if not row_has_player(row, player):
            continue
        if not is_before_cutoff(row):
            continue
        allowed = {"3", "5"} if TOUR == "atp" else {str(BEST_OF)}
        if str(row.get("best_of") or "3") not in allowed:
            continue
        ta_play = play_date_from_ta(ta_index, row)
        play = ta_play or match_date_key(row)
        date_exact = bool(row.get("_date_exact"))
        if not date_exact and ta_play:
            week = row.get("_tourney_week") or match_date_key(row)
            date_exact = ta_play != week
        override = MATCH_DATES.get((player, row["tourney_name"].strip(), row["round"], row["loser_name"] if row["winner_name"] == player else row["winner_name"]))
        if override:
            play = override
            date_exact = True
        key = (play, row["tourney_name"].strip(), row["round"], row["winner_name"], row["loser_name"], row["score"])
        if key in seen:
            continue
        seen.add(key)
        oriented = orient_score(row, player)
        serve = serve_pack(row, player)
        opp = row["loser_name"] if names_match(row["winner_name"], player) else row["winner_name"]
        opp_rank = inode(row["loser_rank"] if names_match(row["winner_name"], player) else row["winner_rank"])
        self_rank = inode(row["winner_rank"] if names_match(row["winner_name"], player) else row["loser_rank"])
        tourney_name = row["tourney_name"].strip()
        raw_surface = row["surface"] or ("Hard" if tourney_name in ("BJK Cup Relegation", "BJK Cup Finals", "BJK Cup Qualifiers", "United Cup", "Indian Wells Finals") else "")
        indoor = bool(row.get("_force_indoor")) or is_indoor(tourney_name, raw_surface or "Hard")
        surface = "Hard" if raw_surface in ("Hard", "IHard", "") else raw_surface
        out.append({
            "row": row,
            "date": match_date_key(row),
            "playDate": play,
            "dateExact": date_exact,
            "tourney": tourney_name,
            "surface": surface,
            "indoor": indoor,
            "surfaceKey": "indoorHard" if indoor and surface == "Hard" else surface_key({**row, "surface": surface or row["surface"], "tourney_name": tourney_name}),
            "round": row["round"],
            "level": row.get("tourney_level"),
            "opp": opp,
            "oppRank": opp_rank,
            "selfRank": self_rank,
            "oppHand": row["loser_hand"] if names_match(row["winner_name"], player) else row["winner_hand"],
            "minutes": inode(row.get("minutes")),
            "oriented": oriented,
            "serve": serve,
            "bestOf": int(row.get("best_of") or 3),
        })
    out.sort(key=lambda m: (m.get("playDate") or m["date"], ROUND_ORDER.get(m["round"], 99)))
    return out


def recorded(matches):
    return [m for m in matches if m["oriented"]["countsInRecord"]]


def completed(matches):
    return [m for m in matches if m["oriented"]["countsInGames"]]


def filter_range(matches, key: str):
    if key == "w52Indoor":
        return [m for m in matches if (m.get("playDate") or m["date"]) >= WINDOW_52 and m["surfaceKey"] == "indoorHard"]
    if key == "w52Outdoor":
        return [m for m in matches if (m.get("playDate") or m["date"]) >= WINDOW_52 and m["surfaceKey"] == "outdoorHard"]
    if key == "y3Indoor":
        return [m for m in matches if (m.get("playDate") or m["date"]) >= WINDOW_3Y and m["surfaceKey"] == "indoorHard"]
    if key == "y3Outdoor":
        return [m for m in matches if (m.get("playDate") or m["date"]) >= WINDOW_3Y and m["surfaceKey"] == "outdoorHard"]
    if key == "w52All":
        return [m for m in matches if (m.get("playDate") or m["date"]) >= WINDOW_52]
    if key == "last5":
        return recorded(matches)[-5:]
    if key == "last10":
        return recorded(matches)[-10:]
    if key == "event":
        return [m for m in matches if m["tourney"] == EVENT_KEY and (m.get("playDate") or m["date"]).startswith(EVENT_YEAR)]
    if key == "year":
        return [m for m in matches if (m.get("playDate") or m["date"]) >= YEAR_START]
    if key == "career":
        return matches
    return matches


def choose_surface_sample(matches):
    if SURFACE_PREF == "indoorHard":
        keys = ("w52Indoor", "y3Indoor")
    elif SURFACE_PREF == "clay":
        keys = ("w52All", "w52All")
    elif SURFACE_PREF == "grass":
        keys = ("w52All", "w52All")
    else:
        keys = ("w52Outdoor", "y3Outdoor")
    w52 = recorded(filter_range(matches, keys[0]))
    if len(w52) >= 8:
        return keys[0], w52, None
    y3 = recorded(filter_range(matches, keys[1]))
    if len(y3) >= 5:
        return keys[1], y3, None
    all52 = recorded(filter_range(matches, "w52All"))
    return "w52All", all52, None


RANGE_LABELS = {
    "w52Outdoor": "近五十二週室外硬地",
    "y3Outdoor": "近三年室外硬地",
    "w52Indoor": "近五十二週室內硬地",
    "y3Indoor": "近三年室內硬地",
    "w52All": "近五十二週全場地",
    "last5": "最近五場",
    "last10": "最近十場",
    "event": "本屆",
    "year": "本季至今",
    "career": "生涯",
}

RECORD_HEADINGS = {
    "w52Outdoor": "同場地（室外硬地）戰績",
    "y3Outdoor": "近三年同場地（室外硬地）戰績",
    "w52Indoor": "同場地（室內硬地）戰績",
    "y3Indoor": "近三年同場地（室內硬地）戰績",
    "w52All": "近五十二週全場地戰績",
    "last5": "最近五場戰績",
    "last10": "最近十場戰績",
    "event": "本屆戰績",
    "year": "本季至今戰績",
    "career": "生涯戰績",
}


def aggregate(matches: list[dict]) -> dict:
    done = completed(matches)
    rec = recorded(matches)
    rets = [m for m in matches if m["oriented"]["retired"]]
    wins = sum(1 for m in rec if m["oriented"]["won"])
    losses = len(rec) - wins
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
    first_totals = []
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
    over = under = 0
    for m in done:
        o = m["oriented"]
        if max(o["setsSelf"], o["setsOpp"]) >= 2 and o["setsSelf"] != o["setsOpp"]:
            scorelines[f"{o['setsSelf']} 比 {o['setsOpp']}"] += 1
        if o["totalGames"] > OU_LINE:
            over += 1
        elif o["totalGames"] < OU_LINE:
            under += 1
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
            first_totals.append(o["firstSelf"] + o["firstOpp"])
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
    opp_ranks = [m["oppRank"] for m in rec if m["oppRank"]]

    def group_rank(lo, hi=None):
        rows = []
        for m in rec:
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

    n_done = len(done)
    return {
        "matches": len(rec),
        "completedMatches": n_done,
        "wins": wins,
        "losses": losses,
        "retirementsCounted": len(rets),
        "setsWon": sets_won,
        "setsLost": sets_lost,
        "gamesWon": games_won,
        "gamesLost": games_lost,
        "avgGamesWon": None if not n_done else games_won / n_done,
        "avgGamesLost": None if not n_done else games_lost / n_done,
        "avgNet": mean(nets),
        "medianNet": median(nets),
        "avgTotal": mean(totals),
        "medianTotal": median(totals),
        "minTotal": min(totals) if totals else None,
        "maxTotal": max(totals) if totals else None,
        "totalDist": {str(total): totals.count(total) for total in sorted(set(totals))},
        "avgMinutes": mean(minutes),
        "firstWins": first_w,
        "firstLosses": first_l,
        "firstGamesWon": first_games_won,
        "firstGamesLost": first_games_lost,
        "avgFirstSetTotal": mean(first_totals),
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
        "over": over,
        "under": under,
        "ouLine": OU_LINE,
        "serveMatches": n_serve,
        "serve": dict(acc),
        "oppRankMedian": median(opp_ranks),
        "oppRankMean": mean(opp_ranks),
        "vsTop20": group_rank(1, 20),
        "vs21to50": group_rank(21, 50),
        "vs51plus": group_rank(51, None),
        "sampleSmall": 1 <= len(rec) <= 4,
    }


def tour_average(all_rows: list[dict]) -> dict:
    holds = svg = breaks = ret = 0
    matches = 0
    rows = list(all_rows)
    hf = CACHE / f"hf_{tour_prefix()}_matches_2026.csv"
    if hf.exists():
        rows.extend(load_csv(hf))
    for row in rows:
        date = match_date_key(row)
        if date >= CUTOFF or date < WINDOW_52:
            continue
        surface = row.get("surface") or ""
        if surface not in ("Hard", "IHard"):
            continue
        name = (row.get("tourney_name") or "").strip()
        indoor = is_indoor(name, "Hard") or surface == "IHard"
        if SURFACE_PREF == "indoorHard":
            if not indoor:
                continue
        elif indoor:
            continue
        allowed = {"3", "5"} if TOUR == "atp" else {str(BEST_OF)}
        if str(row.get("best_of") or "3") not in allowed:
            continue
        parsed = parse_score(row.get("score") or "")
        if not parsed["completed"]:
            continue
        winner = row.get("winner_name") or "winner"
        loser = row.get("loser_name") or "loser"
        # HF uses abbreviated names; serve_pack only needs winner/loser side fields.
        fake = dict(row)
        fake["winner_name"] = winner
        fake["loser_name"] = loser
        pack = serve_pack(fake, winner)
        if not pack or pack["holds"] is None or pack["breaks"] is None:
            continue
        holds += pack["holds"]
        svg += pack["svg"] or 0
        breaks += pack["breaks"]
        ret += pack["oppSvg"] or 0
        pack_l = serve_pack(fake, loser)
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
        "label": ("男子" if TOUR == "atp" else "女子") + "巡迴賽" + ("室內" if SURFACE_PREF == "indoorHard" else "室外") + "硬地近五十二週平均",
    }


def venue_speed(all_rows: list[dict]) -> dict:
    games = []
    tb = 0
    sets = 0
    matches = 0
    uc_rows = []
    y2026 = CACHE / f"{tour_prefix()}_matches_2026.csv"
    if y2026.exists():
        uc_rows.extend([r for r in load_csv(y2026) if r.get("tourney_name") == EVENT_KEY])
    if not uc_rows:
        for player in (JIA, YI):
            for r in ta_rows_for(player):
                if str(r[1]).strip() == EVENT_KEY and str(r[0]).startswith("2026") and str(r[8]) not in ("Q1", "Q2", "Q3"):
                    converted = ta_to_row(player, r)
                    if converted:
                        uc_rows.append(converted)
    seen = set()
    for row in uc_rows:
        key = (row.get("winner_name"), row.get("loser_name"), row.get("score"), row.get("round"))
        if key in seen:
            continue
        seen.add(key)
        parsed = parse_score(row.get("score") or "")
        if not parsed["completed"]:
            continue
        matches += 1
        for s in parsed["sets"]:
            sets += 1
            games.append(s["games"])
            if s["tb"] is not None or {s["jia"], s["yi"]} == {7, 6}:
                tb += 1
    return {
        "matches": matches,
        "sets": sets,
        "avgGamesPerSet": mean(games),
        "tiebreakRateNumer": tb,
        "tiebreakRateDenom": sets,
        "years": "最近一屆已完成的本項賽事單打，不含本屆",
    }


def result_label(oriented: dict) -> str:
    if oriented["walkover"]:
        return "棄權・勝" if oriented["won"] else "棄權・敗"
    if oriented["retired"]:
        return "對手退賽・勝" if oriented["won"] else "退賽・敗"
    return "勝" if oriented["won"] else "敗"


def score_text_oriented(oriented: dict) -> str:
    if oriented["walkover"]:
        return "棄權"
    text = "、".join(
        f"{s['self']} 比 {s['opp']}" + (f"（搶七 {s['tb']}）" if s["tb"] is not None else "")
        for s in oriented["setsOriented"]
        if not (s["self"] == 0 and s["opp"] == 0)
    )
    return text or "比分未完整"


def draw_size_for(match: dict):
    raw = match["row"].get("draw_size")
    if raw not in (None, ""):
        return raw
    tourney = match.get("tourney") or ""
    if tourney in ("Wuhan", "Doha", "Dubai"):
        return 56
    if tourney in ("Indian Wells", "Miami", "Beijing", "Madrid", "Rome", "Toronto", "Montreal", "Cincinnati"):
        return 96
    level = str(match.get("level") or "")
    if level == "G":
        return 128
    if tourney == "Ningbo":
        return 28
    if level in ("P", "I", "F", "D"):
        return 32
    if level == "PM":
        return 96
    return None


def recent_list(matches, ta_index, player, n=10):
    rows = []
    for m in reversed(recorded(matches) + [x for x in matches if x["oriented"]["walkover"]]):
        # recorded already excludes walkovers; add walkovers separately if needed
        pass
    pool = []
    seen = set()
    for m in reversed(matches):
        if not (m["oriented"]["countsInRecord"] or m["oriented"]["walkover"]):
            continue
        key = (m["playDate"], m["opp"], m["row"]["score"])
        if key in seen:
            continue
        seen.add(key)
        pool.append(m)
        if len(pool) >= n:
            break
    for m in pool:
        o = m["oriented"]
        rows.append({
            "date": (tw_date(m.get("playDate") or m["date"]) + ("" if m.get("dateExact") else " 賽事週")),
            "dateExact": bool(m.get("dateExact")),
            "tourney": zh_tourney(m["tourney"]),
            "surface": surface_label(m["surface"] or "Hard", m["indoor"]),
            "round": zh_round(m["round"], draw_size_for(m)),
            "opp": zh_player(m["opp"]),
            "oppRank": m["oppRank"],
            "won": o["won"],
            "retired": o["retired"],
            "walkover": o["walkover"],
            "result": result_label(o),
            "score": score_text_oriented(o),
            "gamesSelf": o["gamesSelf"],
            "gamesOpp": o["gamesOpp"],
            "net": o["net"],
            "total": o["totalGames"] if o["countsInGames"] else None,
            "minutes": m["minutes"],
            "player": zh_player(player),
        })
    return rows


def h2h_block(all_rows, ta_index):
    meetings = []
    for row in all_rows:
        pair = {row["winner_name"].replace("-", " "), row["loser_name"].replace("-", " ")}
        want = {JIA.replace("-", " "), YI.replace("-", " ")}
        if pair != want:
            continue
        if not is_before_cutoff(row):
            continue
        parsed = parse_score(row["score"])
        jia_won = names_match(row["winner_name"], JIA)
        sets = []
        for s in parsed["sets"]:
            if s["jia"] == 0 and s["yi"] == 0:
                continue
            if jia_won:
                sets.append({"jia": s["jia"], "yi": s["yi"], "tb": s["tb"]})
            else:
                sets.append({"jia": s["yi"], "yi": s["jia"], "tb": s["tb"]})
        indoor = is_indoor(row["tourney_name"], row["surface"])
        play = h2h_play_date(ta_index, row)
        meetings.append({
            "date": tw_date(play),
            "dateKey": play,
            "year": play[:4],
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
            ) or ("退賽" if parsed["retired"] else "比分未完整"),
            "rankJia": inode(row["winner_rank"] if jia_won else row["loser_rank"]),
            "rankYi": inode(row["loser_rank"] if jia_won else row["winner_rank"]),
        })
    meetings.sort(key=lambda m: m["dateKey"])
    recorded_h2h = [m for m in meetings if not m.get("walkover")]
    done = [m for m in meetings if not m["retired"]]
    last3 = [m for m in recorded_h2h if m["dateKey"] >= WINDOW_3Y]
    hard = [m for m in recorded_h2h if m["surfaceKey"] in ("outdoorHard", "indoorHard")]
    indoor = [m for m in recorded_h2h if m["surfaceKey"] == "indoorHard"]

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
        "career": tally(recorded_h2h),
        "last3y": tally(last3),
        "hard": tally(hard),
        "indoorHard": tally(indoor),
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
    rows = [m for m in matches if m["tourney"] == EVENT_KEY and (m.get("playDate") or m["date"]).startswith(EVENT_YEAR)]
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
            "round": zh_round(m["round"], draw_size_for(m)),
            "opp": zh_player(m["opp"]),
            "oppRank": m["oppRank"],
            "score": score_text_oriented(o),
            "games": o["totalGames"],
            "net": o["net"],
            "minutes": m["minutes"],
            "cumMinutes": cum_min,
            "cumGames": cum_games,
            "cumSets": cum_sets,
        })
    return {
        "matches": len(rows),
        "distinctOpponents": len({m["opp"] for m in rows}),
        "sets": cum_sets,
        "games": cum_games,
        "minutes": cum_min,
        "path": out,
        "started": False,
    }


def load_window(matches, start: str) -> dict:
    rows = [m for m in matches if (m.get("playDate") or m["date"]) >= start and (m["oriented"]["countsInRecord"] or m["oriented"]["walkover"])]
    minutes = [m["minutes"] for m in rows if m["minutes"] is not None]
    return {
        "matches": len(rows),
        "minutes": sum(minutes) if minutes else 0,
        "minutesKnown": len(minutes),
    }


def rest_block(matches):
    done = [m for m in matches if m["oriented"]["countsInRecord"] or m["oriented"]["walkover"]]
    if not done:
        return {}
    last = done[-1]
    last3 = done[-3:]
    last_play = last.get("playDate") or last["date"]
    rest_days = (
        datetime.strptime(CUTOFF, "%Y%m%d") - datetime.strptime(last_play, "%Y%m%d")
    ).days
    return {
        "lastDate": tw_date(last_play),
        "lastTourney": zh_tourney(last["tourney"]),
        "lastRound": zh_round(last["round"], draw_size_for(last)),
        "lastOpp": zh_player(last["opp"]),
        "lastMinutes": last["minutes"],
        "last3Minutes": sum(m["minutes"] or 0 for m in last3),
        "last3Games": sum(m["oriented"]["totalGames"] for m in last3 if m["oriented"]["countsInGames"]),
        "restDays": rest_days,
        "restNote": f"距本場開打 {rest_days} 天",
        "last7": load_window(matches, WINDOW_7),
        "last14": load_window(matches, WINDOW_14),
    }


def retirement_block(matches, player):
    year = [m for m in matches if (m.get("playDate") or m["date"]) >= WINDOW_52]
    self_ret = [m for m in year if m["oriented"]["retired"] and not m["oriented"]["won"]]
    opp_ret = [m for m in year if m["oriented"]["retired"] and m["oriented"]["won"]]
    pname = zh_player(player)

    def pack(rows):
        out = []
        for m in rows:
            result = result_label(m["oriented"])
            if result == "退賽・敗":
                tagged = f"{pname}退賽・敗"
            elif result == "對手退賽・勝":
                tagged = f"{pname}勝・對手退賽"
            else:
                tagged = result
            out.append({
                "date": (tw_date(m.get("playDate") or m["date"]) + ("" if m.get("dateExact") else " 賽事週")),
                "tourney": zh_tourney(m["tourney"]),
                "player": pname,
                "opp": zh_player(m["opp"]),
                "score": score_text_oriented(m["oriented"]),
                "result": tagged,
            })
        return out

    return {
        "selfCount": len(self_ret),
        "oppCount": len(opp_ret),
        "self": pack(self_ret),
        "opp": pack(opp_ret),
    }


def display_pack(agg: dict) -> dict:
    n = agg["matches"]
    s = agg["serve"]
    hold = fmt_pct(s.get("holds"), s.get("svg"), n) if s else ""
    brk = fmt_pct(s.get("breaks"), s.get("oppSvg"), n) if s else ""
    spw = fmt_pct(s.get("serveWon"), s.get("svpt"), n) if s else ""
    rpw = fmt_pct(s.get("returnWon"), s.get("oppSvpt"), n) if s else ""
    return {
        "record": record_text(agg["wins"], agg["losses"]) + f"，共 {n} 場",
        "hold": hold,
        "break": brk,
        "serveWon": spw,
        "returnWon": rpw,
        "games": f"贏局 {agg['gamesWon']} 配 失局 {agg['gamesLost']}",
        "sets": f"贏盤 {agg['setsWon']} 配 失盤 {agg['setsLost']}",
        "avgNet": None if agg["avgNet"] is None else f"{agg['avgNet']:+.2f}",
        "avgGamesWon": None if agg["avgGamesWon"] is None else round(agg["avgGamesWon"], 2),
        "avgGamesLost": None if agg["avgGamesLost"] is None else round(agg["avgGamesLost"], 2),
        "avgFirstSetTotal": None if agg["avgFirstSetTotal"] is None else round(agg["avgFirstSetTotal"], 2),
        "medianNet": agg["medianNet"],
        "medianTotal": agg["medianTotal"],
        "avgTotal": None if agg["avgTotal"] is None else round(agg["avgTotal"], 2),
        "totalRange": None if agg["minTotal"] is None else f"{agg['minTotal']} 至 {agg['maxTotal']} 局",
        "overUnder": f"過 {agg['over']} 場、倒 {agg['under']} 場",
        "firstServeIn": fmt_pct(s.get("firstIn"), s.get("svpt"), n) if s else "",
        "acePer100": None if not s or not s.get("svpt") else round(s["ace"] * 100 / s["svpt"], 1),
        "dfPer100Second": None if not s or not s.get("secondPts") else round(s["df"] * 100 / s["secondPts"], 1),
        "oppAcePer100": None if not s or not s.get("oppSvpt") else round(s["oppAce"] * 100 / s["oppSvpt"], 1),
        "bpSaved": fmt_pct(s.get("bpSaved"), s.get("bpFaced"), n) if s else "",
        "bpConv": fmt_pct(s.get("bpConverted"), s.get("bpOppFaced"), n) if s else "",
        "small": agg["sampleSmall"],
        "hasServe": bool(s),
    }


def player_profile(name, pid, matches, ta_index):
    current_calc, peak_calc = ranking_on(pid, CUTOFF)
    rank = OFFICIAL_RANK.get(name) or current_rank_from_js(name) or current_calc
    peak = OFFICIAL_PEAK.get(name) or peak_calc or rank
    if peak_calc is not None and peak is not None:
        peak = min(peak, peak_calc)
    if rank is None:
        rank = 0
    if peak is None:
        peak = rank
    sample_key, sample, note = choose_surface_sample(matches)
    ranges = {}
    for key, label in RANGE_LABELS.items():
        rows = filter_range(matches, key)
        agg = aggregate(rows)
        disp = display_pack(agg)
        enrich_agg_and_display(rows, agg, disp)
        ranges[key] = {
            "label": label,
            "recordHeading": RECORD_HEADINGS[key],
            "agg": agg,
            "display": disp,
        }
    recent = recent_list(matches, ta_index, name, 10)
    last10 = recorded(matches)[-10:]
    last10_done = [m for m in last10 if m["oriented"]["countsInGames"]]
    return {
        "key": "jia" if name == JIA else "yi",
        "name": zh_player(name),
        "rank": rank,
        "peak": peak,
        "seed": None,
        "entry": JIA_ENTRY if name == JIA else YI_ENTRY,
        "defaultSampleKey": sample_key,
        "defaultSampleNote": note,
        "ranges": ranges,
        "recent": recent,
        "last5Net": sum(m["oriented"]["net"] for m in completed(matches)[-5:]),
        "last10Over": sum(1 for m in last10_done if m["oriented"]["totalGames"] > OU_LINE),
        "last10Under": sum(1 for m in last10_done if m["oriented"]["totalGames"] < OU_LINE),
        "event": event_path(matches),
        "rest": rest_block(matches),
        "retirements": retirement_block(matches, name),
        "yearHard": display_pack(aggregate([m for m in matches if (m.get("playDate") or m["date"]) >= YEAR_START and m["surface"] == "Hard"])),
    }


def configure_fixture(spec: dict) -> None:
    global CUTOFF, WINDOW_52, WINDOW_3Y, WINDOW_7, WINDOW_14, YEAR_START
    global JIA, YI, JIA_ID, YI_ID, JIA_TA, YI_TA, TOUR, EVENT_KEY, EVENT_YEAR
    global SURFACE_PREF, BEST_OF, JIA_ENTRY, YI_ENTRY, INCLUDE_SACKMANN_2026
    global SACKMANN_BASE, HF_2026, OFFICIAL_RANK, OFFICIAL_PEAK
    JIA = spec["jia"]
    YI = spec["yi"]
    TOUR = spec.get("tour") or "wta"
    CUTOFF = spec["cutoff"]
    day = datetime.strptime(CUTOFF, "%Y%m%d")
    WINDOW_52 = (day - timedelta(days=365)).strftime("%Y%m%d")
    WINDOW_3Y = (day - timedelta(days=365 * 3)).strftime("%Y%m%d")
    WINDOW_7 = (day - timedelta(days=7)).strftime("%Y%m%d")
    WINDOW_14 = (day - timedelta(days=14)).strftime("%Y%m%d")
    YEAR_START = f"{CUTOFF[:4]}0101" if CUTOFF[:4] != "2027" else "20260101"
    EVENT_KEY = spec.get("eventKey") or "United Cup"
    EVENT_YEAR = spec.get("eventYear") or CUTOFF[:6]
    SURFACE_PREF = spec.get("surfacePref") or "outdoorHard"
    BEST_OF = int(spec.get("bestOf") or 3)
    JIA_ENTRY = spec.get("jiaEntry") or "直接參賽"
    YI_ENTRY = spec.get("yiEntry") or "直接參賽"
    INCLUDE_SACKMANN_2026 = bool(spec.get("includeSackmann2026"))
    JIA_ID = spec.get("jiaId") or lookup_player_id(JIA)
    YI_ID = spec.get("yiId") or lookup_player_id(YI)
    JIA_TA = spec.get("jiaTa") or ta_slug_for(JIA)
    YI_TA = spec.get("yiTa") or ta_slug_for(YI)
    TA_SLUGS[JIA] = JIA_TA
    TA_SLUGS[YI] = YI_TA
    PLAYER_IDS[JIA] = JIA_ID
    PLAYER_IDS[YI] = YI_ID
    prefix = tour_prefix()
    SACKMANN_BASE = f"{SACKMANN_ROOT}/{prefix}"
    HF_2026 = f"{HF_ROOT}/{prefix}_matches_2026.csv"
    if spec.get("jiaRank") is not None:
        OFFICIAL_RANK[JIA] = spec["jiaRank"]
    if spec.get("yiRank") is not None:
        OFFICIAL_RANK[YI] = spec["yiRank"]
    if spec.get("jiaPeak") is not None:
        OFFICIAL_PEAK[JIA] = spec["jiaPeak"]
    if spec.get("yiPeak") is not None:
        OFFICIAL_PEAK[YI] = spec["yiPeak"]


def build_snapshot(spec: dict | None = None) -> dict:
    if spec:
        configure_fixture(spec)
    ensure_sources()
    all_rows = load_all_matches()
    ta_index = load_ta_index()
    jia_id = JIA_ID or lookup_player_id(JIA)
    yi_id = YI_ID or lookup_player_id(YI)
    prefix = tour_prefix()
    players_map = load_players_map(CACHE, prefix)
    rank_pts_map = load_latest_rank_points(CACHE, prefix, CUTOFF)
    hf_index = load_hf_odds_index(CACHE, prefix)
    jia_matches = collect_player_matches(all_rows, JIA, ta_index)
    yi_matches = collect_player_matches(all_rows, YI, ta_index)
    enrich_match_hands(jia_matches, players_map)
    enrich_match_hands(yi_matches, players_map)
    jia = player_profile(JIA, jia_id, jia_matches, ta_index)
    yi = player_profile(YI, yi_id, yi_matches, ta_index)
    cutoff_year = int(CUTOFF[:4])
    jia["bio"] = compute_player_bio(JIA, jia_id, CUTOFF, players_map, rank_pts_map, hf_index, jia_matches)
    yi["bio"] = compute_player_bio(YI, yi_id, CUTOFF, players_map, rank_pts_map, hf_index, yi_matches)
    jia["surfaceSplits"] = compute_surface_splits(jia_matches, WINDOW_52, EVENT_KEY, cutoff_year, zh_round)
    yi["surfaceSplits"] = compute_surface_splits(yi_matches, WINDOW_52, EVENT_KEY, cutoff_year, zh_round)
    jia["tierSplits"] = compute_tier_splits(jia_matches, yi.get("rank"), WINDOW_52)
    yi["tierSplits"] = compute_tier_splits(yi_matches, jia.get("rank"), WINDOW_52)
    jia["sameRest"] = enrich_rest_and_same_rest(jia_matches, jia["rest"], jia["retirements"], CUTOFF, WINDOW_52, SURFACE_PREF, surface_label, zh_player, tw_date)
    yi["sameRest"] = enrich_rest_and_same_rest(yi_matches, yi["rest"], yi["retirements"], CUTOFF, WINDOW_52, SURFACE_PREF, surface_label, zh_player, tw_date)
    jia["oddsSplits"] = compute_odds_splits(jia_matches, JIA, hf_index, WINDOW_52)
    yi["oddsSplits"] = compute_odds_splits(yi_matches, YI, hf_index, WINDOW_52)
    common_opponents = compute_common_opponents(
        jia_matches, yi_matches, JIA, YI, CUTOFF, WINDOW_52, hf_index,
        zh_player, zh_tourney, zh_round, surface_label, score_text_oriented,
    )
    h2h = h2h_block(all_rows, ta_index)
    enrich_h2h_meetings(h2h, all_rows, JIA, YI, hf_index, serve_pack, names_match)
    tour = tour_average(all_rows)
    venue3 = compute_venue_speed_3y(all_rows, CACHE, prefix, EVENT_KEY, cutoff_year, parse_score)
    venue = venue3 if venue3.get("matches") else venue_speed(all_rows)
    jia_zh = zh_player(JIA)
    yi_zh = zh_player(YI)
    meta = spec or {}
    payload = {
        "schema": 2,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "previewKind": meta.get("previewKind") or ("聯合盃男單賽前數據" if TOUR == "atp" else "聯合盃女單賽前數據"),
        "cutoffNote": meta.get("cutoffNote") or "本屆尚未開打，以下只列開打前的公開數據。",
        "match": {
            "id": meta.get("id") or "",
            "title": meta.get("title") or f"{jia_zh}對{yi_zh}",
            "event": meta.get("event") or zh_tourney(EVENT_KEY),
            "level": meta.get("level") or "巡迴賽",
            "round": meta.get("round") or "主戰表",
            "taiwanTime": meta.get("taiwanTime") or "",
            "taiwanDate": meta.get("taiwanDate") or "",
            "venue": meta.get("venue") or "",
            "city": meta.get("city") or "",
            "surface": meta.get("surface") or ("室內硬地" if SURFACE_PREF == "indoorHard" else "室外硬地"),
            "roof": meta.get("roof") or meta.get("surface") or "室外硬地",
            "format": "五盤三勝" if BEST_OF == 5 else "三盤兩勝",
            "decider": "決勝盤六比六後搶七",
            "tour": "ATP 男子職網" if TOUR == "atp" else "WTA 女子職網",
            "sessionNote": meta.get("sessionNote") or "",
            "tourId": TOUR,
        },
        "compareHeader": {"jia": f"{jia_zh}（甲）", "yi": f"{yi_zh}（乙）"},
        "jia": jia,
        "yi": yi,
        "h2h": h2h,
        "commonOpponents": common_opponents,
        "tourAverage": tour,
        "venueSpeed": venue,
        "odds": {
            "jia": None,
            "yi": None,
            "spreadJia": None,
            "total": OU_LINE,
            "source": "本場公開賽前盤口尚未穩定公布",
            "taiwan": "",
            "historySpreadAvailable": False,
            "historyNote": "近況缺少足夠的歷史讓局線，過盤紀錄整塊隱藏。",
        },
        "sources": [
            {
                "name": "官方賽程與交手紀錄",
                "use": "核對開賽日期、對戰組合與場館",
                "where": "官方賽程頁",
            },
            {
                "name": "職業網球巡迴賽公開排名",
                "use": "核對目前排名與生涯最高排名",
                "where": "公開排名資料",
            },
            {
                "name": "傑夫·薩克曼巡迴賽公開對戰檔",
                "use": "勝負、盤局、發球與破發點原始次數",
                "where": "公開典藏鏡像的年度表格",
            },
            {
                "name": "網球資料站公開對戰紀錄",
                "use": "補上近期主戰表比分、耗時與發球次數",
                "where": "公開球員對戰腳本",
            },
        ],
        "notes": {
            "noPrediction": "本頁只整理賽前數字，不提供勝負或比分猜測，也不建議投注方向。",
            "serveRule": "接發得分計入對手雙發失誤。自己發球局守住比例與破掉對手發球局比例不含搶七局。百分比一律用累計分子除以累計分母。",
            "retireRule": "中途退賽計入勝負，但不計入局數、盤數與發球統計。棄權計入勝負，不計入局數。近況表會標示對手退賽・勝或退賽・敗。",
            "scopeRule": "上方範圍按鈕會同步更改戰績標題。同場地指本場場地；近五十二週全場地、最近十場與生涯皆不分場地。",
        },
        "rangeHeadings": RECORD_HEADINGS,
        "rangeKeys": [
            ["w52Outdoor", "近五十二週室外硬地"],
            ["y3Outdoor", "近三年室外硬地"],
            ["w52All", "近五十二週全場地"],
            ["last5", "最近五場"],
            ["last10", "最近十場"],
            ["year", "本季至今"],
            ["career", "生涯"],
        ],
    }
    return payload


def main() -> int:
    payload = build_snapshot()
    jia = payload["jia"]
    yi = payload["yi"]
    h2h = payload["h2h"]
    tour = payload["tourAverage"]

    assert h2h["career"]["matches"] == 4, h2h["career"]
    assert h2h["career"]["jia"] == 3 and h2h["career"]["yi"] == 1
    assert jia["rank"] == 4 and yi["rank"] == 61
    assert jia["peak"] == 2 and yi["peak"] == 20
    assert jia["recent"], "甲近況不可空白"
    assert yi["recent"], "乙近況不可空白"

    payload["previewKind"] = "聯合盃女單賽前數據"
    payload["cutoffNote"] = "本屆尚未開打，以下只列開打前的公開數據。"
    payload["match"].update({
        "title": "高芙對普汀塞娃",
        "event": "聯合盃",
        "level": "國家隊團體賽",
        "round": "珀斯站甲組循環賽",
        "taiwanTime": "2027/1/2 17:00",
        "taiwanDate": "2027/1/2",
        "venue": "珀斯賽場",
        "city": "珀斯",
        "surface": "室外硬地",
        "roof": "室外硬地",
        "format": "三盤兩勝",
        "decider": "決勝盤六比六後搶七",
        "tour": "WTA 女子職網",
        "sessionNote": "",
    })
    payload["compareHeader"] = {"jia": "高芙（甲）", "yi": "普汀塞娃（乙）"}
    payload["sources"] = [
        {
            "name": "聯合盃官方賽程與交手紀錄",
            "use": "核對開賽日期、對戰組合、場館與生涯交手四場",
            "where": "官方賽程頁",
        },
        {
            "name": "女子職業網球巡迴賽官方排名與球員頁",
            "use": "核對目前排名、生涯最高排名與公開年終勝負",
            "where": "官方排名與球員資料",
        },
        {
            "name": "傑夫·薩克曼女子巡迴賽公開對戰檔",
            "use": "二〇二五年以前的勝負、盤局、發球與破發點原始次數",
            "where": "公開典藏鏡像的年度表格",
        },
        {
            "name": "網球資料站公開對戰紀錄",
            "use": "補上二〇二六年巡迴賽主戰表比分、耗時與發球次數",
            "where": "公開球員對戰腳本",
        },
        {
            "name": "公開百科與公開新聞",
            "use": "交叉核對譯名、輪次與台灣時間",
            "where": "公開百科與新聞",
        },
    ]
    payload["notes"]["scopeRule"] = "上方範圍按鈕會同步更改戰績標題。同場地指室外硬地；近五十二週全場地、最近十場與生涯皆不分場地。"
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {OUT}")
    print("jia last", jia["recent"][0]["date"], jia["recent"][0]["opp"], jia["recent"][0]["result"], jia["ranges"]["year"]["display"]["record"])
    print("yi last", yi["recent"][0]["date"], yi["recent"][0]["opp"], yi["recent"][0]["result"], yi["ranges"]["year"]["display"]["record"])
    print("h2h", h2h["career"])
    print("sample", jia["defaultSampleKey"], yi["defaultSampleKey"], "tour matches", tour["matches"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
