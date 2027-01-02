"""Tennis v2 complete-version enrichment helpers.

Computes real statistics from existing Jeff Sackmann, Tennis Abstract, and
Hugging Face (atp-wta-matches-with-odds) public datasets.
Never invents numbers; unavailable fields stay None or empty.
"""
from __future__ import annotations

import csv
import re
import statistics
from collections import defaultdict
from datetime import datetime
from pathlib import Path

# Tournament -> city (Traditional Chinese) for #74 上一站城市
TOURNEY_CITIES: dict[str, str] = {
    "United Cup": "珀斯／雪梨",
    "Australian Open": "墨爾本",
    "Roland Garros": "巴黎",
    "Wimbledon": "倫敦",
    "US Open": "紐約",
    "Indian Wells": "印地安泉",
    "Indian Wells Finals": "印地安泉",
    "Miami": "邁阿密",
    "Monte Carlo": "蒙地卡羅",
    "Madrid": "馬德里",
    "Rome": "羅馬",
    "Canada": "蒙特婁／多倫多",
    "Toronto": "多倫多",
    "Montreal": "蒙特婁",
    "Cincinnati": "辛辛那提",
    "Shanghai": "上海",
    "Paris": "巴黎",
    "Beijing": "北京",
    "Wuhan": "武漢",
    "Tokyo": "東京",
    "Doha": "杜哈",
    "Dubai": "杜拜",
    "Brisbane": "布里斯本",
    "Auckland": "奧克蘭",
    "Adelaide": "阿得雷德",
    "Hobart": "荷巴特",
    "Sydney": "雪梨",
    "Perth": "珀斯",
    "Hong Kong": "香港",
    "Rotterdam": "鹿特丹",
    "Marseille": "馬賽",
    "Acapulco": "阿卡普科",
    "Rio de Janeiro": "里約熱內盧",
    "Buenos Aires": "布宜諾斯艾利斯",
    "Santiago": "聖地牙哥",
    "Barcelona": "巴塞隆納",
    "Munich": "慕尼黑",
    "Stuttgart": "斯圖加特",
    "Charleston": "查爾斯頓",
    "Strasbourg": "史特拉斯堡",
    "Halle": "哈雷",
    "Queen's Club": "倫敦",
    "Eastbourne": "伊斯特本",
    "Berlin": "柏林",
    "Bad Homburg": "巴特洪堡",
    "Washington": "華盛頓",
    "Ningbo": "寧波",
    "Seoul": "首爾",
    "Osaka": "大阪",
    "Vienna": "維也納",
    "Basel": "巴塞爾",
    "Metz": "梅斯",
    "Stockholm": "斯德哥爾摩",
    "Antwerp": "安特衛普",
    "ATP Finals": "杜林",
    "WTA Finals": "利雅德",
    "Tour Finals": "年終賽",
    "NextGen Finals": "吉達",
    "BJK Cup Finals": "深圳",
    "BJK Cup Relegation": "巡迴賽主客場",
    "Davis Cup Finals": "馬拉加",
    "Olympics": "巴黎",
}

TIER_DEFS = (
    ("top20", "前 20 名", 1, 20),
    ("r21_50", "第 21–50 名", 21, 50),
    ("r51_100", "第 51–100 名", 51, 100),
    ("r101p", "第 101 名以後", 101, 99999),
)

REST_BUCKETS = (
    ("b2b", "連日出賽（休 0–1 天）", 0, 1),
    ("short", "短休（休 2–3 天）", 2, 3),
    ("normal", "正常休息（休 4–7 天）", 4, 7),
    ("long", "長休復出（休 8 天以上）", 8, 99999),
)

SURFACE_DEFS = (
    ("outdoorHard", "室外硬地"),
    ("indoorHard", "室內硬地"),
    ("clay", "紅土"),
    ("grass", "草地"),
)

_CSV_MEMO: dict[str, list[dict]] = {}
_PLAYERS_MEMO: dict[str, dict] = {}
_HF_MEMO: dict[str, dict] = {}
_RANK_PTS_MEMO: dict[str, dict[str, int]] = {}


def load_csv_cached(path: Path) -> list[dict]:
    key = str(path)
    if key in _CSV_MEMO:
        return _CSV_MEMO[key]
    if not path.exists():
        return []
    with path.open(encoding="utf-8", errors="replace", newline="") as f:
        rows = list(csv.DictReader(f))
    _CSV_MEMO[key] = rows
    return rows


def _norm_name(name: str) -> str:
    return re.sub(r"[^a-z]", "", (name or "").lower())


def _last_name_key(name: str) -> str:
    cleaned = re.sub(r"\.", " ", (name or "").strip())
    parts = [p for p in re.split(r"[\s-]+", cleaned) if p]
    if not parts:
        return ""
    # Handle "Baez S." (HF format) vs "Sebastian Baez" (Sackmann format)
    if len(parts[-1]) == 1 and len(parts) >= 2:
        return re.sub(r"[^a-z]", "", parts[0].lower())
    return re.sub(r"[^a-z]", "", parts[-1].lower())


def _first_initial(name: str) -> str:
    cleaned = re.sub(r"\.", " ", (name or "").strip())
    parts = [p for p in re.split(r"[\s-]+", cleaned) if p]
    if not parts:
        return ""
    if len(parts[-1]) == 1 and len(parts) >= 2:
        return parts[-1].lower()
    return parts[0][0].lower()


def _player_short_sig(name: str) -> str:
    return f"{_last_name_key(name)}:{_first_initial(name)}"


def _float(val) -> float | None:
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def _int(val) -> int | None:
    f = _float(val)
    return int(round(f)) if f is not None else None


def _mean(vals: list[float]) -> float | None:
    return sum(vals) / len(vals) if vals else None


def _median(vals: list[float]) -> float | None:
    return statistics.median(vals) if vals else None


def _fmt_pct(numer: int | None, denom: int | None, sample_matches: int) -> str:
    if not denom or numer is None:
        return ""
    if sample_matches <= 4:
        return f"{numer}／{denom}"
    return f"{numer * 100 / denom:.1f}％（{numer}／{denom}）"


def _hand_label(code: str | None) -> str:
    c = (code or "").strip().upper()
    if c == "R":
        return "右手"
    if c == "L":
        return "左手"
    return ""


def load_players_map(cache_dir: Path, prefix: str) -> dict:
    key = f"{cache_dir}:{prefix}"
    if key in _PLAYERS_MEMO:
        return _PLAYERS_MEMO[key]
    by_id: dict[str, dict] = {}
    by_name: dict[str, dict] = {}
    path = cache_dir / f"{prefix}_players.csv"
    for row in load_csv_cached(path):
        pid = (row.get("player_id") or "").strip()
        first = (row.get("name_first") or "").strip()
        last = (row.get("name_last") or "").strip()
        full = f"{first} {last}".strip()
        info = {
            "id": pid,
            "name": full,
            "hand": (row.get("hand") or "").strip().upper(),
            "dob": (row.get("dob") or "").strip(),
            "ioc": (row.get("ioc") or "").strip(),
            "height": _int(row.get("height")),
        }
        if pid:
            by_id[pid] = info
        if full:
            by_name[_norm_name(full)] = info
    out = {"by_id": by_id, "by_name": by_name}
    _PLAYERS_MEMO[key] = out
    return out


def load_latest_rank_points(cache_dir: Path, prefix: str, cutoff: str) -> dict[str, int]:
    key = f"{cache_dir}:{prefix}:{cutoff}"
    if key in _RANK_PTS_MEMO:
        return _RANK_PTS_MEMO[key]
    best_date: dict[str, str] = {}
    pts: dict[str, int] = {}
    for fname in (f"{prefix}_rankings_20s.csv", f"{prefix}_rankings_current.csv"):
        path = cache_dir / fname
        for row in load_csv_cached(path):
            d = (row.get("ranking_date") or "").strip()
            pid = (row.get("player") or "").strip()
            p = _int(row.get("points"))
            if not d or not pid or p is None or d >= cutoff:
                continue
            if d >= best_date.get(pid, ""):
                best_date[pid] = d
                pts[pid] = p
    _RANK_PTS_MEMO[key] = pts
    return pts


def load_hf_odds_index(cache_dir: Path, prefix: str) -> dict:
    key = f"{cache_dir}:{prefix}"
    if key in _HF_MEMO:
        return _HF_MEMO[key]
    by_match: dict[tuple, dict] = {}
    by_player_latest: dict[str, dict] = {}
    for year in (2025, 2026):
        path = cache_dir / f"hf_{prefix}_matches_{year}.csv"
        for row in load_csv_cached(path):
            w_name = (row.get("winner_name") or "").strip()
            l_name = (row.get("loser_name") or "").strip()
            tdate = (row.get("tourney_date") or "").strip()
            rnd = (row.get("round") or "").strip()
            if not w_name or not l_name or not tdate:
                continue
            w_sig = _player_short_sig(w_name)
            l_sig = _player_short_sig(l_name)
            pair = tuple(sorted((w_sig, l_sig)))
            entry = {
                "date": tdate,
                "tourney": (row.get("tourney_name") or "").strip(),
                "round": rnd,
                "wSig": w_sig,
                "lSig": l_sig,
                "wOpenProb": _float(row.get("winner_open_prob")),
                "wCloseProb": _float(row.get("winner_close_prob")),
                "wFairOdds": _float(row.get("winner_close_fair_odds")),
                "lFairOdds": _float(row.get("loser_close_fair_odds")),
                "wSeed": _int(row.get("winner_seed")),
                "lSeed": _int(row.get("loser_seed")),
                "wPts": _int(row.get("winner_rank_points")),
                "lPts": _int(row.get("loser_rank_points")),
                "wHand": (row.get("winner_hand") or "").strip().upper(),
                "lHand": (row.get("loser_hand") or "").strip().upper(),
                "wHt": _int(row.get("winner_ht")),
                "lHt": _int(row.get("loser_ht")),
                "wAge": _float(row.get("winner_age")),
                "lAge": _float(row.get("loser_age")),
            }
            # Index by (year, round, pair) and (year, pair) for robust matching
            by_match[(tdate[:4], rnd, pair)] = entry
            by_match[(tdate[:4], "", pair)] = entry
            for sig, pts, ht, hand, age in (
                (w_sig, entry["wPts"], entry["wHt"], entry["wHand"], entry["wAge"]),
                (l_sig, entry["lPts"], entry["lHt"], entry["lHand"], entry["lAge"]),
            ):
                prev = by_player_latest.get(sig)
                if not prev or tdate >= prev["date"]:
                    by_player_latest[sig] = {
                        "date": tdate,
                        "pts": pts if pts is not None else (prev["pts"] if prev else None),
                        "ht": ht if ht is not None else (prev["ht"] if prev else None),
                        "hand": hand or (prev["hand"] if prev else ""),
                        "age": age if age is not None else (prev["age"] if prev else None),
                    }
    out = {"by_match": by_match, "by_player": by_player_latest}
    _HF_MEMO[key] = out
    return out


def match_hf_entry(hf_index: dict, date_key: str, rnd: str, player_a: str, player_b: str) -> dict | None:
    if not hf_index or not date_key:
        return None
    pair = tuple(sorted((_player_short_sig(player_a), _player_short_sig(player_b))))
    yr = date_key[:4]
    return (
        hf_index["by_match"].get((yr, rnd, pair))
        or hf_index["by_match"].get((yr, "", pair))
    )


def compute_player_bio(
    name: str,
    pid: str,
    cutoff: str,
    players_map: dict,
    rank_pts_map: dict[str, int],
    hf_index: dict,
    matches: list[dict],
) -> dict:
    info = players_map["by_id"].get(pid) or players_map["by_name"].get(_norm_name(name)) or {}
    hf_p = hf_index["by_player"].get(_player_short_sig(name)) or {}
    hand = info.get("hand") or hf_p.get("hand") or ""
    height = info.get("height") or hf_p.get("ht")
    dob = info.get("dob") or ""
    age = None
    if len(dob) == 8 and dob.isdigit():
        try:
            b = datetime.strptime(dob, "%Y%m%d")
            c = datetime.strptime(cutoff, "%Y%m%d")
            age = c.year - b.year - ((c.month, c.day) < (b.month, b.day))
        except ValueError:
            age = None
    elif hf_p.get("age") is not None:
        age = int(hf_p["age"])
    pts = rank_pts_map.get(pid) or hf_p.get("pts")
    # Fallback from player's latest match row
    if not hand or not height or pts is None:
        for m in reversed(matches):
            row = m.get("row") or {}
            won = m["oriented"]["won"]
            side = "winner" if won else "loser"
            if not hand:
                hand = (row.get(f"{side}_hand") or "").strip().upper()
            if not height:
                height = _int(row.get(f"{side}_ht"))
            if pts is None:
                pts = _int(row.get(f"{side}_rank_points"))
            if hand and height and pts is not None:
                break
    return {
        "age": age,
        "heightCm": height,
        "hand": _hand_label(hand),
        "handCode": hand,
        "rankPoints": pts,
    }


def enrich_match_hands(matches: list[dict], players_map: dict) -> None:
    by_name = players_map["by_name"]
    for m in matches:
        if not m.get("oppHand"):
            info = by_name.get(_norm_name(m.get("opp") or ""))
            if info and info.get("hand"):
                m["oppHand"] = info["hand"]


def compute_tb_and_super_tb(matches: list[dict]) -> dict:
    tb_pts_won = 0
    tb_pts_lost = 0
    tb_sets_with_pts = 0
    super_tb_played = 0
    super_tb_won = 0
    for m in matches:
        if not m["oriented"]["countsInGames"]:
            continue
        sets = m["oriented"]["setsOriented"]
        for idx, s in enumerate(sets):
            a, b, tb = s["self"], s["opp"], s["tb"]
            # Super tiebreak in deciding set (e.g. 10-8 or 12-10)
            if idx == len(sets) - 1 and max(a, b) >= 10 and abs(a - b) >= 2:
                super_tb_played += 1
                if a > b:
                    super_tb_won += 1
                continue
            if tb is not None and {a, b} == {7, 6}:
                tb_sets_with_pts += 1
                win_pts = max(7, tb + 2)
                if a > b:
                    tb_pts_won += win_pts
                    tb_pts_lost += tb
                else:
                    tb_pts_won += tb
                    tb_pts_lost += win_pts
    return {
        "tbPointsWon": tb_pts_won,
        "tbPointsLost": tb_pts_lost,
        "tbSetsWithPoints": tb_sets_with_pts,
        "superTbPlayed": super_tb_played,
        "superTbWon": super_tb_won,
    }


def _mini_split_stats(rows: list[dict]) -> dict:
    rec = [m for m in rows if m["oriented"]["countsInRecord"]]
    done = [m for m in rows if m["oriented"]["countsInGames"]]
    n = len(rec)
    wins = sum(1 for m in rec if m["oriented"]["won"])
    losses = n - wins
    gw = sum(m["oriented"]["gamesSelf"] for m in done)
    gl = sum(m["oriented"]["gamesOpp"] for m in done)
    games_pct = _fmt_pct(gw, gw + gl, n) if (gw + gl) else ""
    holds = svg = breaks = opp_svg = 0
    has_serve = False
    for m in rows:
        sv = m.get("serve")
        if sv and sv.get("svg"):
            has_serve = True
            holds += sv["holds"]
            svg += sv["svg"]
            breaks += sv["breaks"]
            opp_svg += sv["oppSvg"]
    return {
        "matches": n,
        "wins": wins,
        "losses": losses,
        "record": f"{wins} 勝 {losses} 敗" if n else "",
        "gamesWonPct": games_pct,
        "hold": _fmt_pct(holds, svg, n) if has_serve else "",
        "break": _fmt_pct(breaks, opp_svg, n) if has_serve else "",
        "avgNet": round(_mean([m["oriented"]["net"] for m in done]), 2) if done else None,
        "avgTotal": round(_mean([m["oriented"]["totalGames"] for m in done]), 2) if done else None,
    }


def enrich_agg_and_display(matches: list[dict], agg: dict, disp: dict) -> None:
    n = agg["matches"]
    done_n = agg["completedMatches"]
    s = agg.get("serve") or {}
    # #42 一發得分率配接一發得分率
    opp_first_in = s.get("oppFirstIn") or 0
    opp_first_won = s.get("oppFirstWon") or 0
    ret_first_won = opp_first_in - opp_first_won if opp_first_in else 0
    # #43 二發得分率配接二發得分率
    opp_second_pts = s.get("oppSecondPts") or 0
    opp_second_won = s.get("oppSecondWon") or 0
    ret_second_won = opp_second_pts - opp_second_won if opp_second_pts else 0
    # #45 全場總得分配總失分、總得分率
    tot_won = (s.get("serveWon") or 0) + (s.get("returnWon") or 0)
    tot_pts = (s.get("svpt") or 0) + (s.get("oppSvpt") or 0)
    tot_lost = tot_pts - tot_won if tot_pts else 0

    disp["firstServeWon"] = _fmt_pct(s.get("firstWon"), s.get("firstIn"), n) if s else ""
    disp["returnFirstWon"] = _fmt_pct(ret_first_won, opp_first_in, n) if opp_first_in else ""
    disp["secondServeWon"] = _fmt_pct(s.get("secondWon"), s.get("secondPts"), n) if s else ""
    disp["returnSecondWon"] = _fmt_pct(ret_second_won, opp_second_pts, n) if opp_second_pts else ""
    disp["oppDfPer100Second"] = round(s["oppDf"] * 100 / opp_second_pts, 1) if opp_second_pts else None
    disp["totalPtsWon"] = tot_won if tot_pts else None
    disp["totalPtsLost"] = tot_lost if tot_pts else None
    disp["totalPtsWonPct"] = _fmt_pct(tot_won, tot_pts, n) if tot_pts else ""
    disp["bpFacedPerSvg"] = round(s["bpFaced"] / s["svg"], 2) if s.get("svg") else None
    disp["bpOppPerReturnSvg"] = round(s["bpOppFaced"] / s["oppSvg"], 2) if s.get("oppSvg") else None

    # #63 單盤只失 3 局以下 / 打到 6 比 4 以上
    sp = agg.get("setsPlayed") or 0
    disp["setLoseLe3Pct"] = _fmt_pct(agg.get("setLoseLe3"), sp, n) if sp else ""
    disp["setTo64Pct"] = _fmt_pct(agg.get("setTo64"), sp, n) if sp else ""

    # #65 第一盤平均淨局
    fgw = agg.get("firstGamesWon") or 0
    fgl = agg.get("firstGamesLost") or 0
    agg["avgFirstSetNet"] = (fgw - fgl) / done_n if done_n else None
    disp["avgFirstSetNet"] = None if agg["avgFirstSetNet"] is None else f"{agg['avgFirstSetNet']:+.2f}"

    # #67 先贏／先輸第一盤後的總局中位數
    afw = agg.get("afterFirstWin", {}).get("totals") or []
    afl = agg.get("afterFirstLoss", {}).get("totals") or []
    agg["afterFirstWinMedian"] = _median(afw)
    agg["afterFirstLossMedian"] = _median(afl)

    # #69 搶七小分與決勝盤搶十
    tb_extra = compute_tb_and_super_tb(matches)
    agg.update(tb_extra)

    # #35 對右手／對左手戰績
    agg["vsRight"] = _mini_split_stats([m for m in matches if m.get("oppHand") == "R"])
    agg["vsLeft"] = _mini_split_stats([m for m in matches if m.get("oppHand") == "L"])


def compute_surface_splits(matches: list[dict], window_52: str, event_key: str, cutoff_year: int, zh_round_fn) -> dict:
    w52_rows = [m for m in matches if (m.get("playDate") or m["date"]) >= window_52]
    w52 = []
    career = []
    for skey, label in SURFACE_DEFS:
        w52.append({"key": skey, "label": label, **_mini_split_stats([m for m in w52_rows if m["surfaceKey"] == skey])})
        career.append({"key": skey, "label": label, **_mini_split_stats([m for m in matches if m["surfaceKey"] == skey])})

    gs_rows = [m for m in matches if m.get("level") == "G"]
    ev_rows = [m for m in matches if m.get("tourney") == event_key]
    last_yr = str(cutoff_year - 1)
    last_yr_ev = [m for m in ev_rows if (m.get("playDate") or m["date"]).startswith(last_yr)]
    last_year_round = ""
    if last_yr_ev:
        last_m = last_yr_ev[-1]
        r_label = zh_round_fn(last_m["round"], None)
        last_year_round = f"{r_label}（{'冠軍' if last_m['round'] == 'F' and last_m['oriented']['won'] else ('勝' if last_m['oriented']['won'] else '止步')}）"

    return {
        "w52": w52,
        "career": career,
        "careerGrandSlam": _mini_split_stats(gs_rows),
        "eventHistory": {
            **_mini_split_stats(ev_rows),
            "lastYear": last_yr,
            "lastYearRound": last_year_round,
        },
    }


def tier_key_for_rank(rank: int | None) -> str | None:
    if not rank or rank <= 0:
        return None
    for key, _, lo, hi in TIER_DEFS:
        if lo <= rank <= hi:
            return key
    return None


def compute_tier_splits(matches: list[dict], opp_rank: int | None, window_52: str) -> dict:
    w52 = [m for m in matches if (m.get("playDate") or m["date"]) >= window_52]
    tiers = []
    opp_tier = tier_key_for_rank(opp_rank)
    for key, label, lo, hi in TIER_DEFS:
        sub = [m for m in w52 if m.get("oppRank") and lo <= m["oppRank"] <= hi]
        tiers.append({
            "key": key,
            "label": label,
            "isOppTier": key == opp_tier,
            **_mini_split_stats(sub),
        })
    return {
        "oppTierKey": opp_tier,
        "oppTierLabel": next((t["label"] for t in tiers if t["key"] == opp_tier), ""),
        "tiers": tiers,
    }


def _rest_bucket_key(days: int | None) -> str | None:
    if days is None or days < 0:
        return None
    for key, _, lo, hi in REST_BUCKETS:
        if lo <= days <= hi:
            return key
    return None


def enrich_rest_and_same_rest(
    matches: list[dict],
    rest: dict,
    ret: dict,
    cutoff: str,
    window_52: str,
    current_surface_key: str,
    surface_label_fn,
    zh_player_fn,
    tw_date_fn,
) -> dict:
    done_all = [m for m in matches if m["oriented"]["countsInRecord"] or m["oriented"]["walkover"]]
    # #71 最長一場 (近 52 週)
    w52_mins = [m for m in matches if (m.get("playDate") or m["date"]) >= window_52 and m.get("minutes")]
    if w52_mins:
        longest = max(w52_mins, key=lambda m: m["minutes"])
        rest["longestMinutes"] = longest["minutes"]
        try:
            rest["longestOpp"] = zh_player_fn(longest["opp"])
        except KeyError:
            rest["longestOpp"] = ""
        rest["longestDate"] = tw_date_fn(longest.get("playDate") or longest["date"])
    # #72 連續出賽天數 & #74 上一站場地與城市
    if done_all:
        last = done_all[-1]
        rest["lastSurface"] = surface_label_fn(last["surface"], last["indoor"])
        rest["lastCity"] = TOURNEY_CITIES.get(last["tourney"], "")
        rest["surfaceChanged"] = last["surfaceKey"] != current_surface_key
        # Count consecutive match dates ending at last match
        dates = sorted({m.get("playDate") or m["date"] for m in done_all if m.get("dateExact") or True})
        streak = 1
        for i in range(len(dates) - 2, -1, -1):
            try:
                d1 = datetime.strptime(dates[i + 1], "%Y%m%d")
                d0 = datetime.strptime(dates[i], "%Y%m%d")
                if (d1 - d0).days == 1:
                    streak += 1
                else:
                    break
            except ValueError:
                break
        rest["consecutiveDays"] = streak

    # #75 賽前棄權獨立次數 (近 12 個月)
    w52_all = [m for m in matches if (m.get("playDate") or m["date"]) >= window_52]
    ret["selfWalkoverCount"] = sum(1 for m in w52_all if m["oriented"]["walkover"] and not m["oriented"]["won"])
    ret["oppWalkoverCount"] = sum(1 for m in w52_all if m["oriented"]["walkover"] and m["oriented"]["won"])

    # Dual-AI 同休息條件對照 (近 52 週)
    bucket_rows: dict[str, list[dict]] = defaultdict(list)
    prev_date = None
    for m in done_all:
        cur_date = m.get("playDate") or m["date"]
        if prev_date and cur_date >= window_52:
            try:
                diff = (datetime.strptime(cur_date, "%Y%m%d") - datetime.strptime(prev_date, "%Y%m%d")).days
                bkey = _rest_bucket_key(diff)
                if bkey:
                    bucket_rows[bkey].append(m)
            except ValueError:
                pass
        prev_date = cur_date
    today_bkey = _rest_bucket_key(rest.get("restDays"))
    buckets = []
    for key, label, _, _ in REST_BUCKETS:
        buckets.append({
            "key": key,
            "label": label,
            "isToday": key == today_bkey,
            **_mini_split_stats(bucket_rows.get(key, [])),
        })
    return {
        "todayBucketKey": today_bkey,
        "todayBucketLabel": next((b["label"] for b in buckets if b["key"] == today_bkey), ""),
        "buckets": buckets,
    }


def compute_odds_splits(matches: list[dict], player: str, hf_index: dict, window_52: str) -> dict:
    w52 = [m for m in matches if (m.get("playDate") or m["date"]) >= window_52 and m["oriented"]["countsInRecord"]]
    psig = _player_short_sig(player)
    fav_w = fav_l = dog_w = dog_l = matched = 0
    for m in w52:
        entry = match_hf_entry(hf_index, m.get("playDate") or m["date"], m["round"], player, m["opp"])
        if not entry or entry.get("wCloseProb") is None:
            continue
        matched += 1
        won = m["oriented"]["won"]
        p_prob = entry["wCloseProb"] if entry["wSig"] == psig else (1.0 - entry["wCloseProb"])
        if p_prob > 0.5:
            if won:
                fav_w += 1
            else:
                fav_l += 1
        elif p_prob < 0.5:
            if won:
                dog_w += 1
            else:
                dog_l += 1
    return {
        "matchedMatches": matched,
        "asFavorite": {
            "matches": fav_w + fav_l,
            "wins": fav_w,
            "losses": fav_l,
            "record": f"{fav_w} 勝 {fav_l} 敗" if (fav_w + fav_l) else "",
        },
        "asUnderdog": {
            "matches": dog_w + dog_l,
            "wins": dog_w,
            "losses": dog_l,
            "record": f"{dog_w} 勝 {dog_l} 敗" if (dog_w + dog_l) else "",
        },
    }


def compute_common_opponents(
    jia_matches: list[dict],
    yi_matches: list[dict],
    jia_name: str,
    yi_name: str,
    cutoff: str,
    window_52: str,
    hf_index: dict,
    zh_player_fn,
    zh_tourney_fn,
    zh_round_fn,
    surface_label_fn,
    score_text_fn,
) -> dict:
    year_start = f"{cutoff[:4]}0101"

    def find_common(start_key: str):
        jm = [m for m in jia_matches if (m.get("playDate") or m["date"]) >= start_key and m["oriented"]["countsInRecord"]]
        ym = [m for m in yi_matches if (m.get("playDate") or m["date"]) >= start_key and m["oriented"]["countsInRecord"]]
        j_by_opp = defaultdict(list)
        y_by_opp = defaultdict(list)
        for m in jm:
            j_by_opp[_norm_name(m["opp"])].append(m)
        for m in ym:
            y_by_opp[_norm_name(m["opp"])].append(m)
        shared = set(j_by_opp) & set(y_by_opp)
        return shared, j_by_opp, y_by_opp

    shared, j_by_opp, y_by_opp = find_common(year_start)
    window_label = "本季"
    if not shared:
        shared, j_by_opp, y_by_opp = find_common(window_52)
        window_label = "近 12 個月（新球季剛開打）"

    def latest_date(opp_key: str) -> str:
        dates = [m.get("playDate") or m["date"] for m in j_by_opp[opp_key] + y_by_opp[opp_key]]
        return max(dates) if dates else ""

    ordered = sorted(shared, key=latest_date, reverse=True)
    selected = ordered[:5]

    def pack_game(m: dict, player_en: str, player_zh: str) -> dict:
        entry = match_hf_entry(hf_index, m.get("playDate") or m["date"], m["round"], player_en, m["opp"])
        odds_role = ""
        if entry and entry.get("wCloseProb") is not None:
            psig = _player_short_sig(player_en)
            p_prob = entry["wCloseProb"] if entry["wSig"] == psig else (1.0 - entry["wCloseProb"])
            if p_prob > 0.5:
                odds_role = f"熱門（{p_prob * 100:.0f}％）"
            elif p_prob < 0.5:
                odds_role = f"冷門（{p_prob * 100:.0f}％）"
        d = m.get("playDate") or m["date"]
        return {
            "date": f"{int(d[4:6])}/{int(d[6:8])}" if len(d) == 8 else d,
            "fullDate": f"{d[:4]}/{int(d[4:6])}/{int(d[6:8])}" if len(d) == 8 else d,
            "tourney": zh_tourney_fn(m["tourney"]),
            "surface": surface_label_fn(m["surface"], m["indoor"]),
            "round": zh_round_fn(m["round"], None),
            "playerName": player_zh,
            "oppName": zh_player_fn(m["opp"]),
            "won": m["oriented"]["won"],
            "score": score_text_fn(m["oriented"]),
            "setsSelf": m["oriented"]["setsSelf"],
            "setsOpp": m["oriented"]["setsOpp"],
            "gamesSelf": m["oriented"]["gamesSelf"],
            "gamesOpp": m["oriented"]["gamesOpp"],
            "net": m["oriented"]["net"] if m["oriented"]["countsInGames"] else None,
            "total": m["oriented"]["totalGames"] if m["oriented"]["countsInGames"] else None,
            "oddsRole": odds_role,
        }

    jia_zh = zh_player_fn(jia_name)
    yi_zh = zh_player_fn(yi_name)
    rows = []
    jia_all_sel = []
    yi_all_sel = []
    for opp_key in ordered:
        if len(rows) >= 5:
            break
        jr = j_by_opp[opp_key]
        yr = y_by_opp[opp_key]
        opp_en = jr[-1]["opp"]
        try:
            opp_zh = zh_player_fn(opp_en)
            j_packed = [pack_game(m, jia_name, jia_zh) for m in reversed(jr)]
            y_packed = [pack_game(m, yi_name, yi_zh) for m in reversed(yr)]
        except KeyError:
            continue
        jia_all_sel.extend(jr)
        yi_all_sel.extend(yr)
        rows.append({
            "oppName": opp_zh,
            "jiaRecord": f"{sum(1 for m in jr if m['oriented']['won'])} 勝 {sum(1 for m in jr if not m['oriented']['won'])} 敗",
            "yiRecord": f"{sum(1 for m in yr if m['oriented']['won'])} 勝 {sum(1 for m in yr if not m['oriented']['won'])} 敗",
            "jiaGames": j_packed,
            "yiGames": y_packed,
        })

    return {
        "windowLabel": window_label,
        "totalCommonOpponents": len(ordered),
        "shownCount": len(rows),
        "jiaSummary": _mini_split_stats(jia_all_sel),
        "yiSummary": _mini_split_stats(yi_all_sel),
        "opponents": rows,
    }


def enrich_h2h_meetings(
    h2h: dict,
    all_rows: list[dict],
    jia_en: str,
    yi_en: str,
    hf_index: dict,
    serve_pack_fn,
    names_match_fn,
) -> None:
    # Build lookup from (dateKey_or_year, round) to raw Sackmann row
    raw_by_key: dict[tuple, dict] = {}
    want = {jia_en.replace("-", " "), yi_en.replace("-", " ")}
    for row in all_rows:
        pair = {row["winner_name"].replace("-", " "), row["loser_name"].replace("-", " ")}
        if pair != want:
            continue
        tdate = (row.get("tourney_date") or "").strip()
        raw_by_key[(tdate[:4], (row.get("round") or "").strip())] = row

    for m in h2h.get("meetings") or []:
        row = raw_by_key.get((m.get("year") or "", ""))
        # Find matching raw row by year and score/games
        for (yr, rnd), cand in raw_by_key.items():
            if yr == m.get("year"):
                row = cand
                break
        if row:
            sj = serve_pack_fn(row, jia_en)
            sy = serve_pack_fn(row, yi_en)
            if sj and sy:
                def _side_stats(sv):
                    return {
                        "firstIn": f"{sv['firstIn']}/{sv['svpt']}（{sv['firstIn'] * 100 / sv['svpt']:.0f}％）" if sv.get("svpt") else "",
                        "firstWon": f"{sv['firstWon']}/{sv['firstIn']}（{sv['firstWon'] * 100 / sv['firstIn']:.0f}％）" if sv.get("firstIn") else "",
                        "secondWon": f"{sv['secondWon']}/{sv['secondPts']}（{sv['secondWon'] * 100 / sv['secondPts']:.0f}％）" if sv.get("secondPts") else "",
                        "ace": sv.get("ace"),
                        "df": sv.get("df"),
                        "bpSaved": f"{sv['bpSaved']}/{sv['bpFaced']}" if sv.get("bpFaced") is not None else "",
                    }
                m["stats"] = {"jia": _side_stats(sj), "yi": _side_stats(sy)}
            entry = match_hf_entry(hf_index, m.get("dateKey") or "", row.get("round") or "", jia_en, yi_en)
            if entry and entry.get("wCloseProb") is not None:
                jsig = _player_short_sig(jia_en)
                jia_is_w = entry["wSig"] == jsig
                open_j = entry["wOpenProb"] if jia_is_w else (1.0 - entry["wOpenProb"] if entry["wOpenProb"] is not None else None)
                close_j = entry["wCloseProb"] if jia_is_w else (1.0 - entry["wCloseProb"])
                fair_j = entry["wFairOdds"] if jia_is_w else entry["lFairOdds"]
                fair_y = entry["lFairOdds"] if jia_is_w else entry["wFairOdds"]
                m["odds"] = {
                    "openJiaPct": round(open_j * 100, 1) if open_j is not None else None,
                    "closeJiaPct": round(close_j * 100, 1),
                    "fairJiaOdds": round(fair_j, 2) if fair_j is not None else None,
                    "fairYiOdds": round(fair_y, 2) if fair_y is not None else None,
                }


def compute_venue_speed_3y(all_rows: list[dict], cache_dir: Path, prefix: str, event_key: str, cutoff_year: int, parse_score_fn) -> dict:
    target_years = [str(cutoff_year - 3), str(cutoff_year - 2), str(cutoff_year - 1)]
    rows = [r for r in all_rows if (r.get("tourney_name") or "").strip() == event_key]
    y2026 = cache_dir / f"{prefix}_matches_2026.csv"
    if y2026.exists():
        rows.extend([r for r in load_csv_cached(y2026) if (r.get("tourney_name") or "").strip() == event_key])

    by_year_data: dict[str, dict] = {}
    all_games = []
    all_tb = 0
    all_sets = 0
    all_matches = 0
    seen = set()

    for row in rows:
        yr = ((row.get("tourney_date") or "").strip())[:4]
        if yr not in target_years:
            continue
        key = (yr, row.get("winner_name"), row.get("loser_name"), row.get("score"), row.get("round"))
        if key in seen:
            continue
        seen.add(key)
        parsed = parse_score_fn(row.get("score") or "")
        if not parsed["completed"]:
            continue
        bucket = by_year_data.setdefault(yr, {"year": yr, "matches": 0, "sets": 0, "tb": 0, "games": []})
        bucket["matches"] += 1
        all_matches += 1
        for s in parsed["sets"]:
            bucket["sets"] += 1
            bucket["games"].append(s["games"])
            all_sets += 1
            all_games.append(s["games"])
            if s["tb"] is not None or {s["jia"], s["yi"]} == {7, 6}:
                bucket["tb"] += 1
                all_tb += 1

    by_year = []
    for yr in sorted(by_year_data.keys(), reverse=True):
        b = by_year_data[yr]
        by_year.append({
            "year": yr,
            "matches": b["matches"],
            "sets": b["sets"],
            "avgGamesPerSet": round(_mean(b["games"]), 2) if b["games"] else None,
            "tiebreakRateNumer": b["tb"],
            "tiebreakRateDenom": b["sets"],
        })

    years_str = "、".join(b["year"] for b in by_year)
    return {
        "matches": all_matches,
        "sets": all_sets,
        "avgGamesPerSet": _mean(all_games),
        "tiebreakRateNumer": all_tb,
        "tiebreakRateDenom": all_sets,
        "byYear": by_year,
        "years": f"近三年已完成之本項賽事單打（{years_str}），不含本屆" if by_year else "最近一屆已完成的本項賽事單打，不含本屆",
    }
