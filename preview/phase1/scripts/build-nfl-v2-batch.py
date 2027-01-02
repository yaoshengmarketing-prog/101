#!/usr/bin/env python3
"""Build NFL 美式足球 v2 complete data from free nflverse CSVs + Open-Meteo + local odds.

- Zero ESPN requests (0 / 30 budget); uses nflverse GitHub CSVs cached in /tmp/nfl-v2/src.
- Handles late regular season and playoffs (REG / WC / DIV / CON / SB).
- International odds only for all ATS / O/U statistics; Taiwan lottery odds are display only.
- Never writes placeholder strings like 未提供; leaves unavailable fields blank/null.
"""
from __future__ import annotations

import csv
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import espn_request_stats

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "nfl-v2"
GAMES_DIR = OUT_DIR / "games"
CACHE_DIR = Path(os.environ.get("NFL_V2_CACHE_DIR", "/tmp/nfl-v2/src"))
TW = timezone(timedelta(hours=8))

NFLVERSE_URLS = {
    "games.csv": "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv",
    "stats_team_regpost_2026.csv": "https://github.com/nflverse/nflverse-data/releases/download/stats_team/stats_team_regpost_2026.csv",
    "stats_player_regpost_2026.csv": "https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_regpost_2026.csv",
    "injuries_2026.csv": "https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_2026.csv",
    "play_by_play_2026.csv.gz": "https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_2026.csv.gz",
}

NFLVERSE_TO_ESPN = {"WAS": "WSH", "LA": "LAR", "OAK": "LV", "SD": "LAC", "STL": "LAR"}
ESPN_TO_NFLVERSE = {"WSH": "WAS", "LAR": "LA"}

DIVISIONS = {
    "BUF": ("AFC", "AFC 東區"), "MIA": ("AFC", "AFC 東區"), "NE": ("AFC", "AFC 東區"), "NYJ": ("AFC", "AFC 東區"),
    "BAL": ("AFC", "AFC 北區"), "CIN": ("AFC", "AFC 北區"), "CLE": ("AFC", "AFC 北區"), "PIT": ("AFC", "AFC 北區"),
    "HOU": ("AFC", "AFC 南區"), "IND": ("AFC", "AFC 南區"), "JAX": ("AFC", "AFC 南區"), "TEN": ("AFC", "AFC 南區"),
    "DEN": ("AFC", "AFC 西區"), "KC": ("AFC", "AFC 西區"), "LV": ("AFC", "AFC 西區"), "LAC": ("AFC", "AFC 西區"),
    "DAL": ("NFC", "NFC 東區"), "NYG": ("NFC", "NFC 東區"), "PHI": ("NFC", "NFC 東區"), "WAS": ("NFC", "NFC 東區"),
    "CHI": ("NFC", "NFC 北區"), "DET": ("NFC", "NFC 北區"), "GB": ("NFC", "NFC 北區"), "MIN": ("NFC", "NFC 北區"),
    "ATL": ("NFC", "NFC 南區"), "CAR": ("NFC", "NFC 南區"), "NO": ("NFC", "NFC 南區"), "TB": ("NFC", "NFC 南區"),
    "ARI": ("NFC", "NFC 西區"), "LA": ("NFC", "NFC 西區"), "SF": ("NFC", "NFC 西區"), "SEA": ("NFC", "NFC 西區"),
}

# (lat, lon, roof_type, default_surface, elevation_m)
STADIUM_INFO = {
    "ARI": (33.5276, -112.2626, "retractable", "grass", 326),
    "ATL": (33.7554, -84.4009, "retractable", "fieldturf", 316),
    "BAL": (39.2780, -76.6227, "outdoors", "grass", 9),
    "BUF": (42.7738, -78.7870, "outdoors", "a_turf", 243),
    "CAR": (35.2258, -80.8528, "outdoors", "grass", 220),
    "CHI": (41.8623, -87.6167, "outdoors", "grass", 181),
    "CIN": (39.0955, -84.5161, "outdoors", "fieldturf", 150),
    "CLE": (41.5061, -81.6995, "outdoors", "grass", 180),
    "DAL": (32.7473, -97.0945, "retractable", "matrixturf", 184),
    "DEN": (39.7439, -105.0201, "outdoors", "grass", 1609),
    "DET": (42.3400, -83.0456, "dome", "fieldturf", 183),
    "GB": (44.5013, -88.0622, "outdoors", "grass", 195),
    "HOU": (29.6847, -95.4107, "retractable", "astroturf", 15),
    "IND": (39.7601, -86.1639, "retractable", "fieldturf", 218),
    "JAX": (30.3239, -81.6373, "outdoors", "grass", 5),
    "KC": (39.0489, -94.4839, "outdoors", "grass", 268),
    "LA": (33.9535, -118.3390, "dome", "matrixturf", 43),
    "LAC": (33.9535, -118.3390, "dome", "matrixturf", 43),
    "LV": (36.0909, -115.1833, "dome", "grass", 640),
    "MIA": (25.9580, -80.2389, "outdoors", "grass", 3),
    "MIN": (44.9736, -93.2575, "dome", "sportturf", 256),
    "NE": (42.0909, -71.2643, "outdoors", "fieldturf", 80),
    "NO": (29.9511, -90.0812, "dome", "sportturf", 1),
    "NYG": (40.8128, -74.0742, "outdoors", "fieldturf", 2),
    "NYJ": (40.8128, -74.0742, "outdoors", "fieldturf", 2),
    "PHI": (39.9008, -75.1675, "outdoors", "grass", 6),
    "PIT": (40.4468, -80.0158, "outdoors", "grass", 224),
    "SEA": (47.5952, -122.3316, "outdoors", "fieldturf", 6),
    "SF": (37.4032, -121.9698, "outdoors", "grass", 10),
    "TB": (27.9759, -82.5033, "outdoors", "grass", 11),
    "TEN": (36.1665, -86.7713, "outdoors", "grass", 129),
    "WAS": (38.9076, -76.8645, "outdoors", "grass", 61),
}

OL_POSITIONS = {"C", "G", "T", "OT", "OG", "OL", "LS"}
POS_ZH = {
    "QB": "四分衛", "RB": "跑衛", "FB": "全衛", "WR": "外接手", "TE": "近端鋒",
    "C": "中鋒", "G": "護鋒", "OG": "護鋒", "T": "截鋒", "OT": "截鋒", "OL": "進攻線",
    "DE": "防守端鋒", "DT": "防守截鋒", "NT": "鼻鋒", "DL": "防守線",
    "LB": "線衛", "ILB": "內線衛", "OLB": "外線衛", "MLB": "中線衛", "EDGE": "衝傳手",
    "CB": "角衛", "S": "安全衛", "FS": "游衛", "SS": "強衛", "DB": "防守後衛",
    "K": "踢球員", "PK": "踢球員", "P": "棄踢員", "LS": "長開球員",
}
STATUS_ZH = {
    "Out": "缺陣", "Doubtful": "極可能缺陣", "Questionable": "出賽未定",
    "IR": "傷兵名單", "PUP": "無法出賽", "Suspended": "禁賽",
}
INJURY_ZH = {
    "Knee": "膝蓋", "Ankle": "腳踝", "Hamstring": "大腿後側", "Shoulder": "肩膀",
    "Concussion": "腦震盪", "Back": "背部", "Foot": "腳部", "Groin": "鼠蹊部",
    "Calf": "小腿", "Hip": "髖部", "Ribs": "肋骨", "Elbow": "手肘", "Wrist": "手腕",
    "Hand": "手部", "Finger": "手指", "Thumb": "拇指", "Quad": "股四頭肌",
    "Quadriceps": "股四頭肌", "Achilles": "阿基里斯腱", "Neck": "頸部", "Chest": "胸部",
    "Pectoral": "胸肌", "Oblique": "腹斜肌", "Abdomen": "腹部", "Toe": "腳趾",
    "Heel": "腳跟", "Shin": "脛骨", "Illness": "生病", "Rest": "輪休",
    "Not Injury Related": "非傷病", "Personal": "個人因素",
}
PENALTY_ZH = {
    "False Start": "提前移動",
    "Offensive Holding": "進攻拉人",
    "Defensive Pass Interference": "防守干擾傳球",
    "Defensive Holding": "防守拉人",
    "Unnecessary Roughness": "無必要粗暴",
    "Defensive Offside": "防守越位",
    "Neutral Zone Infraction": "侵犯中立區",
    "Delay of Game": "延誤比賽",
    "Illegal Formation": "非法列陣",
    "Illegal Shift": "非法移位",
    "Illegal Motion": "非法移動",
    "Illegal Use of Hands": "非法用手",
    "Roughing the Passer": "粗暴對待傳球手",
    "Unsportsmanlike Conduct": "違反運動精神",
    "Face Mask": "抓面罩",
    "Illegal Contact": "非法接觸",
    "Intentional Grounding": "故意砸地",
    "Ineligible Downfield Pass": "非合格接球員提前進場",
    "Encroachment": "越界接觸",
    "Offensive Pass Interference": "進攻干擾傳球",
    "Taunting": "挑釁犯規",
    "Illegal Block Above the Waist": "腰部以上非法阻擋",
    "Low Block": "低位非法阻擋",
    "Horse Collar Tackle": "拉衣領擒抱",
    "Tripping": "絆人",
}
ROUND_ZH = {
    "REG": "例行賽",
    "WC": "季後賽外卡輪",
    "DIV": "季後賽分區輪",
    "CON": "季後賽聯會冠軍賽",
    "SB": "超級盃",
}
WEEKDAY_ZH = {
    "Monday": "週一夜賽", "Tuesday": "週二賽", "Wednesday": "週三賽",
    "Thursday": "週四夜賽", "Friday": "週五賽", "Saturday": "週六賽", "Sunday": "週日賽",
}


def fnum(val) -> float | None:
    if val is None or val == "" or val == "NA":
        return None
    try:
        x = float(val)
        return None if x != x else x
    except (TypeError, ValueError):
        return None


def inum(val) -> int | None:
    x = fnum(val)
    return int(round(x)) if x is not None else None


def r1(x: float | None) -> float | None:
    return round(x, 1) if x is not None else None


def r2(x: float | None) -> float | None:
    return round(x, 2) if x is not None else None


def r3(x: float | None) -> float | None:
    return round(x, 3) if x is not None else None


def pct(num_v: float, den_v: float, digits: int = 1) -> float | None:
    if not den_v or den_v <= 0:
        return None
    return round(100.0 * num_v / den_v, digits)


def american_to_decimal(ml) -> float | None:
    x = fnum(ml)
    if x is None or x == 0:
        return None
    if x > 0:
        return round(1.0 + x / 100.0, 2)
    return round(1.0 + 100.0 / abs(x), 2)


def norm_team(abbr: str) -> str:
    a = str(abbr or "").strip().upper()
    if a in ("OAK",):
        return "LV"
    if a in ("SD",):
        return "LAC"
    if a in ("STL",):
        return "LA"
    return ESPN_TO_NFLVERSE.get(a, a)


def load_team_names() -> dict[str, dict]:
    raw = json.loads((DATA / "team-names.json").read_text(encoding="utf-8")).get("nfl", {})
    out = {}
    for espn_abbr, info in raw.items():
        nv = norm_team(espn_abbr)
        out[nv] = {
            "abbr": nv,
            "espnAbbr": espn_abbr,
            "espnId": str(info.get("espnId") or ""),
            "name": info.get("taiwan") or espn_abbr,
            "short": info.get("short") or info.get("taiwan") or espn_abbr,
            "english": info.get("english") or espn_abbr,
        }
    return out


def download_if_stale(filename: str, url: str, max_age_hours: float = 4.0) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = CACHE_DIR / filename
    if dest.exists() and dest.stat().st_size > 1000:
        age_h = (time.time() - dest.stat().st_mtime) / 3600.0
        if age_h < max_age_hours:
            return dest
    req = urllib.request.Request(url, headers={"User-Agent": "yc101-nfl-v2/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = resp.read()
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(dest)
    except Exception as exc:
        if dest.exists() and dest.stat().st_size > 1000:
            print(f"[warn] reuse cached {filename} after fetch error: {exc}", file=sys.stderr)
            return dest
        raise
    return dest


def et_to_utc_and_tw(gameday: str, gametime: str) -> tuple[str, str, str]:
    if not gameday:
        return "", "", ""
    t = (gametime or "13:00").strip()
    if len(t) == 4:
        t = "0" + t
    try:
        dt_naive = datetime.strptime(f"{gameday} {t[:5]}", "%Y-%m-%d %H:%M")
    except ValueError:
        return "", gameday.replace("-", "/"), ""
    # US Eastern Time: EDT (UTC-4) roughly Mar-Oct, EST (UTC-5) Nov-Feb
    month = dt_naive.month
    offset_h = -4 if 4 <= month <= 10 else -5
    dt_utc = dt_naive.replace(tzinfo=timezone(timedelta(hours=offset_h))).astimezone(timezone.utc)
    dt_tw = dt_utc.astimezone(TW)
    return dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ"), dt_tw.strftime("%Y/%m/%d"), dt_tw.strftime("%H:%M")


def wind_dir_zh(deg: float | None) -> str:
    if deg is None:
        return ""
    dirs = ["北風", "東北風", "東風", "東南風", "南風", "西南風", "西風", "西北風"]
    return dirs[int((deg + 22.5) // 45) % 8]


def fetch_open_meteo(lat: float, lon: float, utc_iso: str) -> dict | None:
    if not utc_iso:
        return None
    try:
        dt_utc = datetime.strptime(utc_iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    now = datetime.now(timezone.utc)
    diff_days = (dt_utc - now).total_seconds() / 86400.0
    if diff_days < -1 or diff_days > 14:
        return None
    target_hour = dt_utc.strftime("%Y-%m-%dT%H:00")
    url = (
        f"https://api.open-meteo.com/v1/forecast?latitude={lat:.4f}&longitude={lon:.4f}"
        "&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,snowfall,wind_speed_10m,wind_gusts_10m,wind_direction_10m"
        "&timezone=UTC&forecast_days=10"
    )
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "yc101-nfl-v2/1.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        hourly = payload.get("hourly") or {}
        times = hourly.get("time") or []
        if target_hour not in times:
            return None
        idx = times.index(target_hour)
        return {
            "tempC": r1(fnum((hourly.get("temperature_2m") or [None])[idx])),
            "humidityPct": inum((hourly.get("relative_humidity_2m") or [None])[idx]),
            "precipProbPct": inum((hourly.get("precipitation_probability") or [None])[idx]),
            "precipMm": r1(fnum((hourly.get("precipitation") or [None])[idx])),
            "snowCm": r1(fnum((hourly.get("snowfall") or [None])[idx])),
            "windKmh": r1(fnum((hourly.get("wind_speed_10m") or [None])[idx])),
            "gustKmh": r1(fnum((hourly.get("wind_gusts_10m") or [None])[idx])),
            "windDir": wind_dir_zh(fnum((hourly.get("wind_direction_10m") or [None])[idx])),
        }
    except Exception:
        return None


def eval_ats_ou(away_score: int | None, home_score: int | None, spread_line: float | None, total_line: float | None, perspective: str) -> tuple[str, str]:
    """In nflverse games.csv, spread_line > 0 means HOME is favored by spread_line."""
    if away_score is None or home_score is None:
        return "", ""
    ats = ""
    if spread_line is not None:
        margin_home = home_score - away_score
        if margin_home == spread_line:
            ats = "走"
        elif perspective == "home":
            ats = "過" if margin_home > spread_line else "倒"
        else:
            ats = "過" if margin_home < spread_line else "倒"
    ou = ""
    if total_line is not None:
        tot = away_score + home_score
        if tot == total_line:
            ou = "走"
        else:
            ou = "大" if tot > total_line else "小"
    return ats, ou


def favored_spread_text(spread_line: float | None, away_short: str, home_short: str) -> str:
    if spread_line is None:
        return ""
    if spread_line == 0:
        return "平手"
    val = f"{abs(spread_line):g}"
    if spread_line > 0:
        return f"{home_short} -{val}"
    return f"{away_short} -{val}"


def parse_pbp(pbp_path: Path) -> tuple[dict, dict, dict]:
    """Single-pass parse over play_by_play_2026.csv.gz (~1s)."""
    off = defaultdict(lambda: defaultdict(float))
    defn = defaultdict(lambda: defaultdict(float))
    drives_off = defaultdict(dict)   # team -> {(game_id, drive): result}
    drives_def = defaultdict(dict)
    rz_off = defaultdict(dict)       # team -> {(game_id, drive): td_bool}
    rz_def = defaultdict(dict)
    pen_types = defaultdict(Counter)
    game_pen = defaultdict(lambda: {"count": 0, "yards": 0})
    games_seen = defaultdict(set)

    with gzip.open(pbp_path, "rt", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            gid = row.get("game_id") or ""
            pos = norm_team(row.get("posteam") or "")
            deft = norm_team(row.get("defteam") or "")
            if pos:
                games_seen[pos].add(gid)
            if deft:
                games_seen[deft].add(gid)

            ptype = row.get("play_type") or ""
            epa = fnum(row.get("epa"))
            succ = fnum(row.get("success"))
            yds = fnum(row.get("yards_gained")) or 0.0
            pass_att = row.get("pass_attempt") == "1"
            rush_att = row.get("rush_attempt") == "1"
            sack = row.get("sack") == "1"
            qb_hit = row.get("qb_hit") == "1"
            interc = row.get("interception") == "1"
            fumb_lost = row.get("fumble_lost") == "1"
            t3c = row.get("third_down_converted") == "1"
            t3f = row.get("third_down_failed") == "1"
            t4c = row.get("fourth_down_converted") == "1"
            t4f = row.get("fourth_down_failed") == "1"
            yl100 = fnum(row.get("yardline_100"))
            fdrive = row.get("fixed_drive") or ""
            fres = row.get("fixed_drive_result") or ""
            td = row.get("touchdown") == "1"

            if pos and deft:
                if ptype in ("pass", "run"):
                    off[pos]["plays"] += 1
                    defn[deft]["plays"] += 1
                    off[pos]["yards"] += yds
                    defn[deft]["yards"] += yds
                    if epa is not None:
                        off[pos]["epa_sum"] += epa
                        off[pos]["epa_n"] += 1
                        defn[deft]["epa_sum"] += epa
                        defn[deft]["epa_n"] += 1
                    if succ is not None:
                        off[pos]["succ_sum"] += succ
                        off[pos]["succ_n"] += 1
                        defn[deft]["succ_sum"] += succ
                        defn[deft]["succ_n"] += 1
                if ptype == "pass" or pass_att or sack:
                    off[pos]["dropbacks"] += 1
                    defn[deft]["dropbacks"] += 1
                    if ptype == "pass":
                        off[pos]["pass_plays"] += 1
                        defn[deft]["pass_plays"] += 1
                        off[pos]["pass_yards"] += yds
                        defn[deft]["pass_yards"] += yds
                        if epa is not None:
                            off[pos]["pass_epa_sum"] += epa
                            off[pos]["pass_epa_n"] += 1
                            defn[deft]["pass_epa_sum"] += epa
                            defn[deft]["pass_epa_n"] += 1
                        if succ is not None:
                            off[pos]["pass_succ_sum"] += succ
                            off[pos]["pass_succ_n"] += 1
                            defn[deft]["pass_succ_sum"] += succ
                            defn[deft]["pass_succ_n"] += 1
                        if yds >= 20:
                            off[pos]["exp_pass"] += 1
                            defn[deft]["exp_pass"] += 1
                    if sack:
                        off[pos]["sacks_allowed"] += 1
                        defn[deft]["sacks"] += 1
                    if qb_hit:
                        off[pos]["qb_hits_allowed"] += 1
                        defn[deft]["qb_hits"] += 1
                if ptype == "run" or rush_att:
                    off[pos]["rush_plays"] += 1
                    defn[deft]["rush_plays"] += 1
                    off[pos]["rush_yards"] += yds
                    defn[deft]["rush_yards"] += yds
                    if epa is not None:
                        off[pos]["rush_epa_sum"] += epa
                        off[pos]["rush_epa_n"] += 1
                        defn[deft]["rush_epa_sum"] += epa
                        defn[deft]["rush_epa_n"] += 1
                    if succ is not None:
                        off[pos]["rush_succ_sum"] += succ
                        off[pos]["rush_succ_n"] += 1
                        defn[deft]["rush_succ_sum"] += succ
                        defn[deft]["rush_succ_n"] += 1
                    if yds >= 10:
                        off[pos]["exp_rush"] += 1
                        defn[deft]["exp_rush"] += 1

                if t3c:
                    off[pos]["d3_conv"] += 1
                    off[pos]["d3_att"] += 1
                    defn[deft]["d3_conv"] += 1
                    defn[deft]["d3_att"] += 1
                elif t3f:
                    off[pos]["d3_att"] += 1
                    defn[deft]["d3_att"] += 1

                if t4c:
                    off[pos]["d4_conv"] += 1
                    off[pos]["d4_att"] += 1
                    defn[deft]["d4_conv"] += 1
                    defn[deft]["d4_att"] += 1
                elif t4f:
                    off[pos]["d4_att"] += 1
                    defn[deft]["d4_att"] += 1

                if interc:
                    off[pos]["int_thrown"] += 1
                    defn[deft]["int_made"] += 1
                if fumb_lost:
                    off[pos]["fumb_lost"] += 1
                    defn[deft]["fumb_rec"] += 1

                if fdrive and fres and fres != "End of half":
                    dk = (gid, fdrive)
                    drives_off[pos][dk] = fres
                    drives_def[deft][dk] = fres
                    if yl100 is not None and yl100 <= 20:
                        prev_o = rz_off[pos].get(dk, False)
                        rz_off[pos][dk] = prev_o or (fres == "Touchdown")
                        prev_d = rz_def[deft].get(dk, False)
                        rz_def[deft][dk] = prev_d or (fres == "Touchdown")

                if row.get("punt_attempt") == "1" and row.get("punt_blocked") != "1":
                    kd = fnum(row.get("kick_distance"))
                    if kd is not None and kd > 0:
                        off[pos]["punt_yds"] += kd
                        off[pos]["punts"] += 1

            if row.get("penalty") == "1":
                pteam = norm_team(row.get("penalty_team") or "")
                pyds = fnum(row.get("penalty_yards")) or 0.0
                ptype_name = (row.get("penalty_type") or "").strip()
                game_pen[gid]["count"] += 1
                game_pen[gid]["yards"] += pyds
                if pteam:
                    off[pteam]["penalties"] += 1
                    off[pteam]["penalty_yards"] += pyds
                    if ptype_name:
                        pen_types[pteam][ptype_name] += 1

    # Summarize per team
    team_pbp = {}
    for team in sorted(games_seen.keys()):
        g = max(len(games_seen[team]), 1)
        o = off[team]
        d = defn[team]

        def drive_metrics(dmap):
            tot = len(dmap)
            if not tot:
                return None, None, None
            tds = sum(1 for v in dmap.values() if v == "Touchdown")
            fgs = sum(1 for v in dmap.values() if v == "Field goal")
            pts = tds * 6.95 + fgs * 3.0
            return r2(pts / tot), pct(tds + fgs, tot), pct(tds, tot)

        o_ppd, o_score_pct, o_td_pct = drive_metrics(drives_off[team])
        d_ppd, d_score_pct, d_td_pct = drive_metrics(drives_def[team])

        o_rz_tot = len(rz_off[team])
        o_rz_td = sum(1 for v in rz_off[team].values() if v)
        d_rz_tot = len(rz_def[team])
        d_rz_td = sum(1 for v in rz_def[team].values() if v)

        top_pens = [
            {"type": PENALTY_ZH.get(k, k), "count": v}
            for k, v in pen_types[team].most_common(3)
        ]

        to_given = int(o["int_thrown"] + o["fumb_lost"])
        to_taken = int(d["int_made"] + d["fumb_rec"])

        team_pbp[team] = {
            "games": g,
            "off": {
                "yardsPerGame": r1(o["yards"] / g),
                "passYardsPerGame": r1(o["pass_yards"] / g),
                "rushYardsPerGame": r1(o["rush_yards"] / g),
                "yardsPerPass": r2(o["pass_yards"] / o["pass_plays"]) if o["pass_plays"] else None,
                "yardsPerRush": r2(o["rush_yards"] / o["rush_plays"]) if o["rush_plays"] else None,
                "epaPerPlay": r3(o["epa_sum"] / o["epa_n"]) if o["epa_n"] else None,
                "passEpa": r3(o["pass_epa_sum"] / o["pass_epa_n"]) if o["pass_epa_n"] else None,
                "rushEpa": r3(o["rush_epa_sum"] / o["rush_epa_n"]) if o["rush_epa_n"] else None,
                "successPct": pct(o["succ_sum"], o["succ_n"]),
                "passSuccessPct": pct(o["pass_succ_sum"], o["pass_succ_n"]),
                "rushSuccessPct": pct(o["rush_succ_sum"], o["rush_succ_n"]),
                "thirdDownPct": pct(o["d3_conv"], o["d3_att"]),
                "fourthDownPct": pct(o["d4_conv"], o["d4_att"]),
                "redZoneTdPct": pct(o_rz_td, o_rz_tot),
                "pointsPerDrive": o_ppd,
                "scoreDrivePct": o_score_pct,
                "tdDrivePct": o_td_pct,
                "explosivePassPerGame": r1(o["exp_pass"] / g),
                "explosiveRushPerGame": r1(o["exp_rush"] / g),
                "sacksAllowedPerGame": r1(o["sacks_allowed"] / g),
                "qbHitsAllowedPerGame": r1(o["qb_hits_allowed"] / g),
                "pressureAllowedPct": pct(o["sacks_allowed"] + o["qb_hits_allowed"], o["dropbacks"]),
                "giveaways": to_given,
                "intThrown": int(o["int_thrown"]),
                "fumblesLost": int(o["fumb_lost"]),
                "puntAvg": r1(o["punt_yds"] / o["punts"]) if o["punts"] else None,
                "penaltiesPerGame": r1(o["penalties"] / g),
                "penaltyYardsPerGame": r1(o["penalty_yards"] / g),
                "topPenalties": top_pens,
            },
            "def": {
                "yardsAllowedPerGame": r1(d["yards"] / g),
                "passYardsAllowedPerGame": r1(d["pass_yards"] / g),
                "rushYardsAllowedPerGame": r1(d["rush_yards"] / g),
                "yardsPerPassAllowed": r2(d["pass_yards"] / d["pass_plays"]) if d["pass_plays"] else None,
                "yardsPerRushAllowed": r2(d["rush_yards"] / d["rush_plays"]) if d["rush_plays"] else None,
                "epaAllowed": r3(d["epa_sum"] / d["epa_n"]) if d["epa_n"] else None,
                "passEpaAllowed": r3(d["pass_epa_sum"] / d["pass_epa_n"]) if d["pass_epa_n"] else None,
                "rushEpaAllowed": r3(d["rush_epa_sum"] / d["rush_epa_n"]) if d["rush_epa_n"] else None,
                "successAllowedPct": pct(d["succ_sum"], d["succ_n"]),
                "passSuccessAllowedPct": pct(d["pass_succ_sum"], d["pass_succ_n"]),
                "rushSuccessAllowedPct": pct(d["rush_succ_sum"], d["rush_succ_n"]),
                "thirdDownAllowedPct": pct(d["d3_conv"], d["d3_att"]),
                "fourthDownAllowedPct": pct(d["d4_conv"], d["d4_att"]),
                "redZoneTdAllowedPct": pct(d_rz_td, d_rz_tot),
                "pointsPerDriveAllowed": d_ppd,
                "scoreDriveAllowedPct": d_score_pct,
                "explosivePassAllowedPerGame": r1(d["exp_pass"] / g),
                "explosiveRushAllowedPerGame": r1(d["exp_rush"] / g),
                "sacksPerGame": r1(d["sacks"] / g),
                "qbHitsPerGame": r1(d["qb_hits"] / g),
                "pressurePct": pct(d["sacks"] + d["qb_hits"], d["dropbacks"]),
                "takeaways": to_taken,
                "intMade": int(d["int_made"]),
                "fumblesRec": int(d["fumb_rec"]),
            },
            "turnoverMargin": to_taken - to_given,
        }
    return team_pbp, dict(game_pen), {k: len(v) for k, v in games_seen.items()}


def load_team_stats(path: Path) -> dict[str, dict]:
    out = {}
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            t = norm_team(row.get("team") or "")
            if not t:
                continue
            fg_m, fg_a = inum(row.get("fg_made")) or 0, inum(row.get("fg_att")) or 0
            pat_m, pat_a = inum(row.get("pat_made")) or 0, inum(row.get("pat_att")) or 0
            kr, kry = inum(row.get("kickoff_returns")) or 0, fnum(row.get("kickoff_return_yards")) or 0.0
            pr, pry = inum(row.get("punt_returns")) or 0, fnum(row.get("punt_return_yards")) or 0.0
            out[t] = {
                "fgMade": fg_m, "fgAtt": fg_a, "fgPct": pct(fg_m, fg_a),
                "patMade": pat_m, "patAtt": pat_a, "patPct": pct(pat_m, pat_a),
                "kickRetAvg": r1(kry / kr) if kr else None,
                "puntRetAvg": r1(pry / pr) if pr else None,
            }
    return out


def load_player_stats(path: Path) -> dict[str, list[dict]]:
    by_team = defaultdict(list)
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            t = norm_team(row.get("recent_team") or "")
            if not t:
                continue
            by_team[t].append({
                "name": (row.get("player_display_name") or row.get("player_name") or "").strip(),
                "pos": (row.get("position") or "").strip(),
                "games": inum(row.get("games")) or 0,
                "comp": inum(row.get("completions")) or 0,
                "att": inum(row.get("attempts")) or 0,
                "passYds": inum(row.get("passing_yards")) or 0,
                "passTd": inum(row.get("passing_tds")) or 0,
                "passInt": inum(row.get("passing_interceptions")) or 0,
                "passEpa": r1(fnum(row.get("passing_epa"))),
                "carries": inum(row.get("carries")) or 0,
                "rushYds": inum(row.get("rushing_yards")) or 0,
                "rushTd": inum(row.get("rushing_tds")) or 0,
                "targets": inum(row.get("targets")) or 0,
                "rec": inum(row.get("receptions")) or 0,
                "recYds": inum(row.get("receiving_yards")) or 0,
                "recTd": inum(row.get("receiving_tds")) or 0,
            })
    return by_team


def load_injuries(path: Path) -> dict[str, dict]:
    by_team_week = defaultdict(lambda: defaultdict(list))
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            t = norm_team(row.get("team") or "")
            wk = inum(row.get("week"))
            if not t or wk is None:
                continue
            status = (row.get("report_status") or "").strip()
            practice = (row.get("practice_status") or "").strip()
            if not status and practice == "Full Participation in Practice":
                continue
            if not status and not practice:
                continue
            pos = (row.get("position") or "").strip().upper()
            inj_raw = (row.get("report_primary_injury") or row.get("practice_primary_injury") or "").strip()
            st_zh = STATUS_ZH.get(status, "")
            if not st_zh:
                if "Did Not Participate" in practice:
                    st_zh = "未參與訓練"
                elif "Limited" in practice:
                    st_zh = "限制訓練"
                else:
                    continue
            by_team_week[t][wk].append({
                "name": (row.get("full_name") or "").strip(),
                "pos": pos,
                "posZh": POS_ZH.get(pos, pos),
                "isOL": pos in OL_POSITIONS,
                "status": st_zh,
                "injury": INJURY_ZH.get(inj_raw, inj_raw),
            })
    out = {}
    for t, wk_map in by_team_week.items():
        latest_wk = max(wk_map.keys())
        rows = wk_map[latest_wk]
        # Deduplicate by name
        seen = set()
        dedup = []
        for r in rows:
            if r["name"] and r["name"] not in seen:
                seen.add(r["name"])
                dedup.append(r)
        out[t] = {
            "week": latest_wk,
            "ol": [r for r in dedup if r["isOL"]],
            "other": [r for r in dedup if not r["isOL"]],
        }
    return out


def compute_standings(reg_done: list[dict], team_names: dict[str, dict]) -> tuple[dict[str, dict], dict[str, list[dict]]]:
    rec = defaultdict(lambda: {"w": 0, "l": 0, "t": 0, "pf": 0, "pa": 0, "hw": 0, "hl": 0, "ht": 0, "aw": 0, "al": 0, "at": 0,
                               "dw": 0, "dl": 0, "dt": 0, "cw": 0, "cl": 0, "ct": 0})
    for g in reg_done:
        a, h = g["away"], g["home"]
        as_, hs_ = g["awayScore"], g["homeScore"]
        rec[a]["pf"] += as_; rec[a]["pa"] += hs_
        rec[h]["pf"] += hs_; rec[h]["pa"] += as_
        same_div = DIVISIONS.get(a) == DIVISIONS.get(h)
        same_conf = (DIVISIONS.get(a, ("", ""))[0] == DIVISIONS.get(h, ("", ""))[0])
        if as_ > hs_:
            rec[a]["w"] += 1; rec[a]["aw"] += 1; rec[h]["l"] += 1; rec[h]["hl"] += 1
            if same_div: rec[a]["dw"] += 1; rec[h]["dl"] += 1
            if same_conf: rec[a]["cw"] += 1; rec[h]["cl"] += 1
        elif hs_ > as_:
            rec[h]["w"] += 1; rec[h]["hw"] += 1; rec[a]["l"] += 1; rec[a]["al"] += 1
            if same_div: rec[h]["dw"] += 1; rec[a]["dl"] += 1
            if same_conf: rec[h]["cw"] += 1; rec[a]["cl"] += 1
        else:
            rec[a]["t"] += 1; rec[a]["at"] += 1; rec[h]["t"] += 1; rec[h]["ht"] += 1
            if same_div: rec[a]["dt"] += 1; rec[h]["dt"] += 1
            if same_conf: rec[a]["ct"] += 1; rec[h]["ct"] += 1

    def wpct(w, l, t):
        tot = w + l + t
        return (w + 0.5 * t) / tot if tot else 0.0

    rows_by_team = {}
    for team, (conf, div) in DIVISIONS.items():
        r = rec[team]
        g = r["w"] + r["l"] + r["t"]
        wp = wpct(r["w"], r["l"], r["t"])
        tier = "強隊" if wp >= 0.6 else ("中段" if wp >= 0.4 else "弱隊")
        rows_by_team[team] = {
            "team": team,
            "name": team_names.get(team, {}).get("name", team),
            "short": team_names.get(team, {}).get("short", team),
            "conference": conf,
            "division": div,
            "games": g,
            "wins": r["w"], "losses": r["l"], "ties": r["t"],
            "record": f"{r['w']}-{r['l']}" + (f"-{r['t']}" if r["t"] else ""),
            "homeRecord": f"{r['hw']}-{r['hl']}" + (f"-{r['ht']}" if r["ht"] else ""),
            "awayRecord": f"{r['aw']}-{r['al']}" + (f"-{r['at']}" if r["at"] else ""),
            "winPct": round(wp, 3),
            "confWinPct": round(wpct(r["cw"], r["cl"], r["ct"]), 3),
            "divWinPct": round(wpct(r["dw"], r["dl"], r["dt"]), 3),
            "pf": r["pf"], "pa": r["pa"], "diff": r["pf"] - r["pa"],
            "pfAvg": r1(r["pf"] / g) if g else None,
            "paAvg": r1(r["pa"] / g) if g else None,
            "tier": tier,
        }

    # Seed each conference: 4 division winners (#1-#4), then remaining teams (#5-#16)
    conf_tables = {}
    for conf in ("AFC", "NFC"):
        c_teams = [v for v in rows_by_team.values() if v["conference"] == conf]
        divs = defaultdict(list)
        for v in c_teams:
            divs[v["division"]].append(v)
        div_winners = []
        others = []
        for div, dlist in divs.items():
            dlist.sort(key=lambda x: (-x["winPct"], -x["divWinPct"], -x["confWinPct"], -x["diff"]))
            for idx, item in enumerate(dlist, 1):
                item["divRank"] = idx
            div_winners.append(dlist[0])
            others.extend(dlist[1:])
        div_winners.sort(key=lambda x: (-x["winPct"], -x["confWinPct"], -x["diff"]))
        others.sort(key=lambda x: (-x["winPct"], -x["confWinPct"], -x["diff"]))
        seeded = div_winners + others
        seed7 = seeded[6] if len(seeded) >= 7 else seeded[-1]
        seed8 = seeded[7] if len(seeded) >= 8 else seeded[-1]
        s7_score = seed7["wins"] + 0.5 * seed7["ties"]
        s8_score = seed8["wins"] + 0.5 * seed8["ties"]
        for idx, item in enumerate(seeded, 1):
            item["seed"] = idx
            my_score = item["wins"] + 0.5 * item["ties"]
            if idx == 1:
                item["playoffNote"] = "聯會第 1 種子（首輪輪空）"
            elif idx <= 4:
                item["playoffNote"] = f"分區領先（第 {idx} 種子）"
            elif idx <= 7:
                lead = round(my_score - s8_score, 1)
                item["playoffNote"] = f"外卡第 {idx} 種子（領先第 8 名 {lead:g} 勝）" if lead > 0 else f"外卡第 {idx} 種子（與第 8 名同勝場）"
            else:
                gb = round(s7_score - my_score, 1)
                item["playoffNote"] = f"距第 7 種子差 {gb:g} 勝" if gb > 0 else "與第 7 種子同勝場"
        conf_tables[conf] = seeded
    return rows_by_team, conf_tables


def load_local_odds(team_names: dict[str, dict]) -> dict[tuple[str, str, str], dict]:
    """Read today.json and odds-history/nfl-2026.json for live international & Taiwan lottery odds."""
    zh_to_nv = {v["name"]: k for k, v in team_names.items()}
    espn_to_nv = {v["espnAbbr"]: k for k, v in team_names.items()}
    out = {}

    oh_path = DATA / "odds-history" / "nfl-2026.json"
    if oh_path.exists():
        oh = json.loads(oh_path.read_text(encoding="utf-8"))
        for g in oh.get("games") or []:
            a = zh_to_nv.get(g.get("away") or "")
            h = zh_to_nv.get(g.get("home") or "")
            st = (g.get("start") or "")[:10]
            if a and h:
                out[(a, h, st)] = {
                    "taiwan": g.get("taiwan"),
                    "international": g.get("international"),
                    "espnId": None,
                }

    today_path = DATA / "today.json"
    if today_path.exists():
        td = json.loads(today_path.read_text(encoding="utf-8"))
        for lg in td.get("leagues") or []:
            if lg.get("id") != "nfl":
                continue
            for g in lg.get("games") or []:
                a = espn_to_nv.get((g.get("away") or {}).get("abbreviation") or "")
                h = espn_to_nv.get((g.get("home") or {}).get("abbreviation") or "")
                st = (g.get("start") or "")[:10]
                if a and h:
                    out[(a, h, st)] = {
                        "taiwan": (g.get("odds") or {}).get("taiwan"),
                        "international": (g.get("odds") or {}).get("international"),
                        "espnId": str(g.get("id") or ""),
                        "weather": g.get("weather"),
                        "espnInjuries": [
                            ((g.get("pregame") or {}).get("sides") or [{}, {}])[i].get("injuries", {}).get("value") or []
                            for i in (0, 1)
                        ],
                    }
    return out


def summarize_games(games: list[dict], team: str) -> dict:
    w = l = t = 0
    pf = pa = 0
    ats_w = ats_l = ats_p = 0
    ou_o = ou_u = ou_p = 0
    for g in games:
        is_home = g["home"] == team
        my_s = g["homeScore"] if is_home else g["awayScore"]
        op_s = g["awayScore"] if is_home else g["homeScore"]
        if my_s is None or op_s is None:
            continue
        pf += my_s; pa += op_s
        if my_s > op_s: w += 1
        elif my_s < op_s: l += 1
        else: t += 1
        ats, ou = eval_ats_ou(g["awayScore"], g["homeScore"], g["spreadLine"], g["totalLine"], "home" if is_home else "away")
        if ats == "過": ats_w += 1
        elif ats == "倒": ats_l += 1
        elif ats == "走": ats_p += 1
        if ou == "大": ou_o += 1
        elif ou == "小": ou_u += 1
        elif ou == "走": ou_p += 1
    n = w + l + t
    return {
        "games": n,
        "wins": w, "losses": l, "ties": t,
        "record": f"{w}-{l}" + (f"-{t}" if t else "") if n else "",
        "pfAvg": r1(pf / n) if n else None,
        "paAvg": r1(pa / n) if n else None,
        "diffAvg": r1((pf - pa) / n) if n else None,
        "ats": f"{ats_w} 過 {ats_l} 倒" + (f" {ats_p} 走" if ats_p else "") if (ats_w + ats_l + ats_p) else "",
        "ou": f"{ou_o} 大 {ou_u} 小" + (f" {ou_p} 走" if ou_p else "") if (ou_o + ou_u + ou_p) else "",
    }


def main() -> int:
    t0 = time.time()
    team_names = load_team_names()

    paths = {}
    for fname, url in NFLVERSE_URLS.items():
        paths[fname] = download_if_stale(fname, url, max_age_hours=3.0)

    # Parse all games from games.csv
    all_games = []
    with open(paths["games.csv"], newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            season = inum(row.get("season"))
            if season is None or season < 2016:
                continue
            a = norm_team(row.get("away_team") or "")
            h = norm_team(row.get("home_team") or "")
            if a not in DIVISIONS or h not in DIVISIONS:
                continue
            all_games.append({
                "gameId": (row.get("game_id") or "").strip(),
                "season": season,
                "gameType": (row.get("game_type") or "REG").strip(),
                "week": inum(row.get("week")) or 0,
                "gameday": (row.get("gameday") or "").strip(),
                "gametime": (row.get("gametime") or "").strip(),
                "weekday": (row.get("weekday") or "").strip(),
                "away": a,
                "home": h,
                "awayScore": inum(row.get("away_score")),
                "homeScore": inum(row.get("home_score")),
                "overtime": row.get("overtime") == "1",
                "location": (row.get("location") or "Home").strip(),
                "awayRest": inum(row.get("away_rest")),
                "homeRest": inum(row.get("home_rest")),
                "spreadLine": fnum(row.get("spread_line")),
                "totalLine": fnum(row.get("total_line")),
                "awayMl": american_to_decimal(row.get("away_moneyline")),
                "homeMl": american_to_decimal(row.get("home_moneyline")),
                "roof": (row.get("roof") or "").strip().lower(),
                "surface": (row.get("surface") or "").strip().lower(),
                "tempF": fnum(row.get("temp")),
                "windMph": fnum(row.get("wind")),
                "awayQb": (row.get("away_qb_name") or "").strip(),
                "homeQb": (row.get("home_qb_name") or "").strip(),
                "awayCoach": (row.get("away_coach") or "").strip(),
                "homeCoach": (row.get("home_coach") or "").strip(),
                "referee": (row.get("referee") or "").strip(),
                "stadium": (row.get("stadium") or "").strip(),
            })

    cur_season = max(g["season"] for g in all_games)
    s_games = [g for g in all_games if g["season"] == cur_season]
    s_done = [g for g in s_games if g["awayScore"] is not None and g["homeScore"] is not None]
    reg_done = [g for g in s_done if g["gameType"] == "REG"]

    # Parse PBP, team stats, player stats, injuries
    team_pbp, game_pen, _ = parse_pbp(paths["play_by_play_2026.csv.gz"])
    team_extra = load_team_stats(paths["stats_team_regpost_2026.csv"])
    player_stats = load_player_stats(paths["stats_player_regpost_2026.csv"])
    injuries_map = load_injuries(paths["injuries_2026.csv"])
    local_odds = load_local_odds(team_names)
    standings_by_team, conf_tables = compute_standings(reg_done, team_names)

    # Referee season stats (2026)
    ref_stats = defaultdict(lambda: {"games": 0, "homeWins": 0, "overs": 0, "ouGames": 0, "penCount": 0, "penYds": 0.0, "penGames": 0})
    for g in s_done:
        ref = g["referee"]
        if not ref:
            continue
        rs = ref_stats[ref]
        rs["games"] += 1
        if g["homeScore"] > g["awayScore"]:
            rs["homeWins"] += 1
        if g["totalLine"] is not None and (g["awayScore"] + g["homeScore"]) != g["totalLine"]:
            rs["ouGames"] += 1
            if (g["awayScore"] + g["homeScore"]) > g["totalLine"]:
                rs["overs"] += 1
        gp = game_pen.get(g["gameId"])
        if gp and gp["count"] > 0:
            rs["penGames"] += 1
            rs["penCount"] += gp["count"]
            rs["penYds"] += gp["yards"]

    # Determine active week(s)
    unplayed = [g for g in s_games if g["awayScore"] is None or g["homeScore"] is None]
    if unplayed:
        active_week = min(g["week"] for g in unplayed)
    else:
        active_week = max(g["week"] for g in s_games)
    active_games = [g for g in s_games if g["week"] == active_week]
    # If few upcoming games remain in active_week (e.g., MNF or playoffs), also pull upcoming from active_week + 1
    active_upcoming = [g for g in active_games if g["awayScore"] is None]
    if len(active_upcoming) < 4:
        next_wk_games = [g for g in s_games if g["week"] == active_week + 1 and g["awayScore"] is None]
        active_games.extend(next_wk_games[:16])

    # Sort upcoming first by kickoff, then finished most-recent first
    def sort_key(g):
        finished = g["awayScore"] is not None and g["homeScore"] is not None
        utc_iso, _, _ = et_to_utc_and_tw(g["gameday"], g["gametime"])
        return (1 if finished else 0, utc_iso if not finished else "")

    active_games.sort(key=sort_key)

    # Team season game lists & 2025 coaches for change detection
    team_games_2026 = defaultdict(list)
    for g in sorted(s_done, key=lambda x: (x["gameday"], x["gametime"])):
        team_games_2026[g["away"]].append(g)
        team_games_2026[g["home"]].append(g)

    prev_coach = {}
    for g in sorted([x for x in all_games if x["season"] == cur_season - 1], key=lambda x: (x["gameday"], x["gametime"])):
        if g["awayCoach"]: prev_coach[g["away"]] = g["awayCoach"]
        if g["homeCoach"]: prev_coach[g["home"]] = g["homeCoach"]

    def build_key_players(team: str, listed_qb: str) -> dict:
        plist = player_stats.get(team, [])
        qbs = [p for p in plist if p["pos"] == "QB" and p["att"] > 0]
        qbs.sort(key=lambda x: (-x["att"], -x["passYds"]))
        starter = None
        if listed_qb:
            for q in qbs:
                if q["name"].lower() == listed_qb.lower() or listed_qb.lower().split()[-1] in q["name"].lower():
                    starter = q
                    break
        if starter is None and qbs:
            starter = qbs[0]
        qb_out = None
        if starter:
            qb_out = {
                "name": listed_qb or starter["name"],
                "games": starter["games"],
                "comp": starter["comp"], "att": starter["att"],
                "compPct": pct(starter["comp"], starter["att"]),
                "passYds": starter["passYds"],
                "passTd": starter["passTd"],
                "passInt": starter["passInt"],
                "passEpa": starter["passEpa"],
                "rushYds": starter["rushYds"],
                "rushTd": starter["rushTd"],
            }
        elif listed_qb:
            qb_out = {"name": listed_qb}

        rbs = [p for p in plist if p["pos"] in ("RB", "FB") and p["carries"] >= 10]
        rbs.sort(key=lambda x: -x["rushYds"])
        wrs = [p for p in plist if p["pos"] in ("WR", "TE") and p["targets"] >= 15]
        wrs.sort(key=lambda x: -x["recYds"])
        return {
            "qb": qb_out,
            "rushers": [{
                "name": p["name"], "pos": POS_ZH.get(p["pos"], p["pos"]), "games": p["games"],
                "carries": p["carries"], "rushYds": p["rushYds"],
                "ypc": r1(p["rushYds"] / p["carries"]) if p["carries"] else None,
                "rushTd": p["rushTd"], "recYds": p["recYds"],
            } for p in rbs[:2]],
            "receivers": [{
                "name": p["name"], "pos": POS_ZH.get(p["pos"], p["pos"]), "games": p["games"],
                "targets": p["targets"], "rec": p["rec"], "recYds": p["recYds"], "recTd": p["recTd"],
            } for p in wrs[:3]],
        }

    def build_changes(team: str, cur_coach: str, cur_qb: str) -> dict:
        prev_c = prev_coach.get(team, "")
        coach_changed = bool(prev_c and cur_coach and prev_c != cur_coach)
        tgames = team_games_2026[team]
        qb_seq = []
        for g in tgames:
            q = g["homeQb"] if g["home"] == team else g["awayQb"]
            if q:
                qb_seq.append((g, q))
        qb_change = None
        if qb_seq:
            unique_qbs = []
            for _, q in qb_seq:
                if not unique_qbs or unique_qbs[-1] != q:
                    unique_qbs.append(q)
            if len(unique_qbs) >= 2:
                # Split before vs since latest QB took over
                latest_qb = unique_qbs[-1]
                idx = len(qb_seq) - 1
                while idx > 0 and qb_seq[idx - 1][1] == latest_qb:
                    idx -= 1
                before_games = [g for g, _ in qb_seq[:idx]]
                after_games = [g for g, _ in qb_seq[idx:]]
                prev_qb = qb_seq[idx - 1][1] if idx > 0 else ""
                qb_change = {
                    "prevQb": prev_qb,
                    "currentQb": latest_qb,
                    "before": summarize_games(before_games, team),
                    "after": summarize_games(after_games, team),
                }
        return {
            "coach": cur_coach,
            "prevCoach": prev_c if coach_changed else "",
            "coachChanged": coach_changed,
            "qbChange": qb_change,
        }

    def build_recent_rows(team: str) -> list[dict]:
        rows = []
        for g in reversed(team_games_2026[team][-5:]):
            is_home = g["home"] == team
            opp = g["away"] if is_home else g["home"]
            ats, ou = eval_ats_ou(g["awayScore"], g["homeScore"], g["spreadLine"], g["totalLine"], "home" if is_home else "away")
            my_s = g["homeScore"] if is_home else g["awayScore"]
            op_s = g["awayScore"] if is_home else g["homeScore"]
            a_short = team_names.get(g["away"], {}).get("short", g["away"])
            h_short = team_names.get(g["home"], {}).get("short", g["home"])
            winner = "away" if g["awayScore"] > g["homeScore"] else ("home" if g["homeScore"] > g["awayScore"] else "tie")
            rows.append({
                "date": g["gameday"][5:].replace("-", "/"),
                "site": "主" if is_home else "客",
                "opponent": team_names.get(opp, {}).get("short", opp),
                "awayShort": a_short, "homeShort": h_short,
                "awayScore": g["awayScore"], "homeScore": g["homeScore"],
                "winner": winner,
                "result": "勝" if my_s > op_s else ("敗" if my_s < op_s else "和"),
                "margin": my_s - op_s,
                "spreadText": favored_spread_text(g["spreadLine"], a_short, h_short),
                "ats": ats, "ou": ou,
            })
        return rows

    def build_common_opponents(away: str, home: str) -> dict:
        a_by_opp = defaultdict(list)
        h_by_opp = defaultdict(list)
        for g in team_games_2026[away]:
            opp = g["home"] if g["away"] == away else g["away"]
            if opp != home:
                a_by_opp[opp].append(g)
        for g in team_games_2026[home]:
            opp = g["home"] if g["away"] == home else g["away"]
            if opp != away:
                h_by_opp[opp].append(g)
        common = sorted(set(a_by_opp.keys()) & set(h_by_opp.keys()),
                        key=lambda o: max(g["gameday"] for g in a_by_opp[o] + h_by_opp[o]), reverse=True)
        a_all = [g for o in common for g in a_by_opp[o]]
        h_all = [g for o in common for g in h_by_opp[o]]

        def pack_match(g, team):
            is_home = g["home"] == team
            ats, ou = eval_ats_ou(g["awayScore"], g["homeScore"], g["spreadLine"], g["totalLine"], "home" if is_home else "away")
            a_short = team_names.get(g["away"], {}).get("short", g["away"])
            h_short = team_names.get(g["home"], {}).get("short", g["home"])
            winner = "away" if g["awayScore"] > g["homeScore"] else ("home" if g["homeScore"] > g["awayScore"] else "tie")
            return {
                "date": g["gameday"][5:].replace("-", "/"),
                "site": "主" if is_home else "客",
                "awayShort": a_short, "homeShort": h_short,
                "awayScore": g["awayScore"], "homeScore": g["homeScore"],
                "winner": winner,
                "spreadText": favored_spread_text(g["spreadLine"], a_short, h_short),
                "totalLine": g["totalLine"],
                "ats": ats, "ou": ou,
            }

        opps_out = []
        for o in common[:8]:
            opps_out.append({
                "opponent": team_names.get(o, {}).get("short", o),
                "opponentRecord": standings_by_team.get(o, {}).get("record", ""),
                "awayGames": [pack_match(g, away) for g in a_by_opp[o]],
                "homeGames": [pack_match(g, home) for g in h_by_opp[o]],
            })
        return {
            "scope": f"{cur_season} 本季",
            "count": len(common),
            "awaySummary": summarize_games(a_all, away),
            "homeSummary": summarize_games(h_all, home),
            "opponents": opps_out,
        }

    def build_tier_splits(team: str, opp_tier: str, site_filter: str) -> list[dict]:
        out = []
        for tier_name in ("強隊", "中段", "弱隊"):
            all_t = []
            site_t = []
            for g in team_games_2026[team]:
                is_home = g["home"] == team
                opp = g["away"] if is_home else g["home"]
                if standings_by_team.get(opp, {}).get("tier") != tier_name:
                    continue
                all_t.append(g)
                if (site_filter == "home" and is_home) or (site_filter == "away" and not is_home):
                    site_t.append(g)
            out.append({
                "tier": tier_name,
                "isOppTier": tier_name == opp_tier,
                "all": summarize_games(all_t, team),
                "site": summarize_games(site_t, team),
            })
        return out

    def build_h2h(away: str, home: str) -> dict:
        pair = {away, home}
        meetings = [g for g in all_games if {g["away"], g["home"]} == pair and g["awayScore"] is not None]
        recent5 = [g for g in meetings if g["season"] >= cur_season - 4]
        used = recent5 if len(recent5) >= 3 else [g for g in meetings if g["season"] >= cur_season - 9]
        scope = f"近 5 季（{cur_season - 4}–{cur_season}）" if len(recent5) >= 3 else f"近 10 季（{cur_season - 9}–{cur_season}）"
        used.sort(key=lambda x: (x["gameday"], x["gametime"]), reverse=True)
        a_wins = h_wins = ties = 0
        tot_pts = []
        ou_o = ou_u = ou_p = 0
        rows = []
        for g in used[:10]:
            a_s = g["awayScore"] if g["away"] == away else g["homeScore"]
            h_s = g["homeScore"] if g["home"] == home else g["awayScore"]
            if a_s > h_s: a_wins += 1
            elif h_s > a_s: h_wins += 1
            else: ties += 1
            tot_pts.append(g["awayScore"] + g["homeScore"])
            ats_home, ou = eval_ats_ou(g["awayScore"], g["homeScore"], g["spreadLine"], g["totalLine"], "home")
            if ou == "大": ou_o += 1
            elif ou == "小": ou_u += 1
            elif ou == "走": ou_p += 1
            a_short = team_names.get(g["away"], {}).get("short", g["away"])
            h_short = team_names.get(g["home"], {}).get("short", g["home"])
            winner = "away" if g["awayScore"] > g["homeScore"] else ("home" if g["homeScore"] > g["awayScore"] else "tie")
            rows.append({
                "date": g["gameday"].replace("-", "/"),
                "season": g["season"],
                "round": ROUND_ZH.get(g["gameType"], g["gameType"]),
                "awayShort": a_short, "homeShort": h_short,
                "awayScore": g["awayScore"], "homeScore": g["homeScore"],
                "winner": winner, "overtime": g["overtime"],
                "awayQb": g["awayQb"], "homeQb": g["homeQb"],
                "spreadText": favored_spread_text(g["spreadLine"], a_short, h_short),
                "totalLine": g["totalLine"],
                "homeAts": ats_home, "ou": ou,
            })
        return {
            "scope": scope,
            "games": len(used[:10]),
            "awayWins": a_wins, "homeWins": h_wins, "ties": ties,
            "avgTotal": r1(sum(tot_pts) / len(tot_pts)) if tot_pts else None,
            "ou": f"{ou_o} 大 {ou_u} 小" + (f" {ou_p} 走" if ou_p else "") if (ou_o + ou_u + ou_p) else "",
            "rows": rows,
        }

    # Pre-fetch Open-Meteo in parallel for outdoor upcoming games (~1.5s)
    weather_cache = {}
    wx_jobs = []
    for g in active_games:
        if g["awayScore"] is not None:
            continue
        st_lat, st_lon, st_roof_default, _, _ = STADIUM_INFO.get(g["home"], (None, None, "outdoors", "", None))
        if (g["roof"] or st_roof_default) == "outdoors" and st_lat is not None:
            utc_iso, _, _ = et_to_utc_and_tw(g["gameday"], g["gametime"])
            key = (g["home"], utc_iso)
            if key not in weather_cache:
                weather_cache[key] = None
                wx_jobs.append((key, st_lat, st_lon, utc_iso))
    if wx_jobs:
        with ThreadPoolExecutor(max_workers=6) as pool:
            futs = [(k, pool.submit(fetch_open_meteo, lat, lon, u)) for k, lat, lon, u in wx_jobs]
            for k, fut in futs:
                try:
                    weather_cache[k] = fut.result()
                except Exception:
                    weather_cache[k] = None
    GAMES_DIR.mkdir(parents=True, exist_ok=True)
    # Remove stale files in GAMES_DIR before writing current week
    for old_f in GAMES_DIR.glob("*.json"):
        old_f.unlink()

    hub_games = []
    featured_payload = None
    built_at = datetime.now(TW).strftime("%Y/%m/%d %H:%M")

    for g in active_games:
        away, home = g["away"], g["home"]
        a_info = team_names.get(away, {"name": away, "short": away, "espnAbbr": away})
        h_info = team_names.get(home, {"name": home, "short": home, "espnAbbr": home})
        utc_iso, tw_date, tw_time = et_to_utc_and_tw(g["gameday"], g["gametime"])
        is_final = g["awayScore"] is not None and g["homeScore"] is not None

        # Match local odds (today.json / odds-history)
        lo = local_odds.get((away, home, utc_iso[:10])) or local_odds.get((away, home, g["gameday"])) or {}
        if not lo:
            # Fuzzy ±1 day match for UTC date boundary
            for (ka, kh, kd), val in local_odds.items():
                if ka == away and kh == home:
                    lo = val
                    break

        intl_live = lo.get("international") or {}
        if isinstance(intl_live.get("close"), dict):
            intl_live = intl_live["close"]
        tw_live = lo.get("taiwan") or {}
        tw_code = tw_live.get("code") if isinstance(tw_live, dict) else None
        if isinstance(tw_live.get("close"), dict):
            tw_live_use = tw_live["close"]
        else:
            tw_live_use = tw_live

        # International spread_line convention: home spread negative = home favored
        intl_spread_home = fnum(intl_live.get("spread"))
        if intl_spread_home is not None:
            intl_spread_fav = -intl_spread_home  # convert to nflverse convention (+ = home favored)
        else:
            intl_spread_fav = g["spreadLine"]
        intl_total = fnum(intl_live.get("total")) if fnum(intl_live.get("total")) is not None else g["totalLine"]
        intl_ml = intl_live.get("moneyline") if isinstance(intl_live.get("moneyline"), dict) else {}
        intl_ml_away = fnum(intl_ml.get("away")) or g["awayMl"]
        intl_ml_home = fnum(intl_ml.get("home")) or g["homeMl"]

        tw_spread_home = fnum(tw_live_use.get("spread")) if isinstance(tw_live_use, dict) else None
        tw_spread_fav = -tw_spread_home if tw_spread_home is not None else None
        tw_total = fnum(tw_live_use.get("total")) if isinstance(tw_live_use, dict) else None
        tw_ml = tw_live_use.get("moneyline") if isinstance(tw_live_use, dict) and isinstance(tw_live_use.get("moneyline"), dict) else {}

        # Venue, roof, surface, weather
        st_lat, st_lon, st_roof_default, st_surf_default, st_elev = STADIUM_INFO.get(home, (None, None, "outdoors", "", None))
        roof_raw = g["roof"] or st_roof_default
        roof_zh = {"outdoors": "露天球場", "dome": "巨蛋室內", "closed": "開合式屋頂（關閉）", "open": "開合式屋頂（開啟）", "retractable": "開合式屋頂"}.get(roof_raw, "")
        surf_raw = g["surface"] or st_surf_default
        surf_zh = "天然草" if "grass" in surf_raw else ("人工草" if surf_raw else "")

        wx = None
        if roof_raw == "outdoors" and st_lat is not None and not is_final:
            wk_key = (home, utc_iso)
            if wk_key not in weather_cache:
                weather_cache[wk_key] = fetch_open_meteo(st_lat, st_lon, utc_iso)
            wx = weather_cache[wk_key]
        if wx is None and g["tempF"] is not None:
            wx = {
                "tempC": r1((g["tempF"] - 32.0) * 5.0 / 9.0),
                "windKmh": r1(g["windMph"] * 1.60934) if g["windMph"] is not None else None,
            }
        elif wx is None and isinstance(lo.get("weather"), dict) and lo["weather"].get("celsius") is not None:
            wx = {"tempC": fnum(lo["weather"].get("celsius")), "condition": lo["weather"].get("condition") or ""}

        # Rest badges
        def rest_block(team: str, days: int | None) -> dict:
            tags = []
            if days is not None:
                if days >= 12: tags.append("輪休週後")
                elif days <= 6: tags.append("短週作戰")
            short_games = [x for x in team_games_2026[team] if ((x["homeRest"] if x["home"] == team else x["awayRest"]) or 7) <= 6]
            bye_games = [x for x in team_games_2026[team] if ((x["homeRest"] if x["home"] == team else x["awayRest"]) or 7) >= 12]
            return {
                "days": days,
                "tags": tags,
                "shortWeekRecord": summarize_games(short_games, team) if short_games else None,
                "afterByeRecord": summarize_games(bye_games, team) if bye_games else None,
            }

        ref_name = g["referee"]
        ref_obj = None
        if ref_name and ref_name in ref_stats:
            rs = ref_stats[ref_name]
            ref_obj = {
                "name": ref_name,
                "games": rs["games"],
                "homeWinPct": pct(rs["homeWins"], rs["games"]),
                "overPct": pct(rs["overs"], rs["ouGames"]) if rs["ouGames"] else None,
                "penaltiesPerGame": r1(rs["penCount"] / rs["penGames"]) if rs["penGames"] else None,
                "penaltyYardsPerGame": r1(rs["penYds"] / rs["penGames"]) if rs["penGames"] else None,
            }

        a_st = standings_by_team.get(away, {})
        h_st = standings_by_team.get(home, {})
        a_pbp = team_pbp.get(away, {"off": {}, "def": {}, "turnoverMargin": None})
        h_pbp = team_pbp.get(home, {"off": {}, "def": {}, "turnoverMargin": None})
        a_ext = team_extra.get(away, {})
        h_ext = team_extra.get(home, {})

        # Merge injuries (nflverse latest week + ESPN today.json if available)
        def merge_inj(team: str, idx: int) -> dict:
            base = injuries_map.get(team, {"week": None, "ol": [], "other": []})
            ol = list(base["ol"])
            other = list(base["other"])
            seen = {r["name"] for r in ol + other}
            espn_injs = (lo.get("espnInjuries") or [[], []])[idx] if lo.get("espnInjuries") else []
            for r in espn_injs:
                nm = (r.get("name") or "").strip()
                if not nm or nm in seen:
                    continue
                pos = (r.get("position") or "").strip().upper()
                item = {
                    "name": nm, "pos": pos, "posZh": POS_ZH.get(pos, pos),
                    "isOL": pos in OL_POSITIONS,
                    "status": r.get("status") or "",
                    "injury": r.get("bodyPart") or "",
                }
                (ol if item["isOL"] else other).append(item)
                seen.add(nm)
            return {"week": base["week"], "ol": ol[:10], "other": other[:14]}

        round_label = f"{ROUND_ZH.get(g['gameType'], g['gameType'])}" + (f" 第 {g['week']} 週" if g["gameType"] == "REG" else "")
        slug = g["gameId"].lower()

        payload = {
            "schema": "nfl-v2",
            "builtAt": built_at,
            "game": {
                "id": slug,
                "gameId": g["gameId"],
                "espnId": lo.get("espnId") or "",
                "season": cur_season,
                "gameType": g["gameType"],
                "week": g["week"],
                "roundLabel": round_label,
                "weekdayLabel": WEEKDAY_ZH.get(g["weekday"], ""),
                "utc": utc_iso,
                "taiwanDate": tw_date,
                "taiwanTime": tw_time,
                "status": "已完賽" if is_final else "未開賽",
                "state": "post" if is_final else "pre",
                "neutralSite": g["location"] == "Neutral",
                "away": {
                    "abbr": away, "name": a_info["name"], "short": a_info["short"],
                    "score": g["awayScore"],
                    "record": a_st.get("record", ""),
                    "conference": a_st.get("conference", ""), "division": a_st.get("division", ""),
                    "seed": a_st.get("seed"), "playoffNote": a_st.get("playoffNote", ""),
                    "tier": a_st.get("tier", ""),
                },
                "home": {
                    "abbr": home, "name": h_info["name"], "short": h_info["short"],
                    "score": g["homeScore"],
                    "record": h_st.get("record", ""),
                    "conference": h_st.get("conference", ""), "division": h_st.get("division", ""),
                    "seed": h_st.get("seed"), "playoffNote": h_st.get("playoffNote", ""),
                    "tier": h_st.get("tier", ""),
                },
                "overtime": g["overtime"],
                "lotteryCode": str(tw_code) if tw_code else "",
            },
            "venue": {
                "stadium": g["stadium"],
                "roof": roof_zh,
                "surface": surf_zh,
                "elevationM": st_elev,
                "weather": wx,
            },
            "odds": {
                "international": {
                    "spreadText": favored_spread_text(intl_spread_fav, a_info["short"], h_info["short"]),
                    "spreadLine": intl_spread_fav,
                    "totalLine": intl_total,
                    "awayMl": intl_ml_away,
                    "homeMl": intl_ml_home,
                },
                "taiwan": {
                    "code": str(tw_code) if tw_code else "",
                    "spreadText": favored_spread_text(tw_spread_fav, a_info["short"], h_info["short"]),
                    "totalLine": tw_total,
                    "awayMl": fnum(tw_ml.get("away")),
                    "homeMl": fnum(tw_ml.get("home")),
                } if (tw_code or tw_spread_fav is not None or tw_total is not None) else None,
            },
            "form": {
                "away": {
                    "all": summarize_games(team_games_2026[away], away),
                    "away": summarize_games([x for x in team_games_2026[away] if x["away"] == away], away),
                    "home": summarize_games([x for x in team_games_2026[away] if x["home"] == away], away),
                    "last5": summarize_games(team_games_2026[away][-5:], away),
                    "recent": build_recent_rows(away),
                },
                "home": {
                    "all": summarize_games(team_games_2026[home], home),
                    "home": summarize_games([x for x in team_games_2026[home] if x["home"] == home], home),
                    "away": summarize_games([x for x in team_games_2026[home] if x["away"] == home], home),
                    "last5": summarize_games(team_games_2026[home][-5:], home),
                    "recent": build_recent_rows(home),
                },
            },
            "commonOpponents": build_common_opponents(away, home),
            "tierSplits": {
                "away": build_tier_splits(away, h_st.get("tier", ""), "away"),
                "home": build_tier_splits(home, a_st.get("tier", ""), "home"),
            },
            "offDef": {
                "away": {"off": a_pbp["off"], "def": a_pbp["def"], "turnoverMargin": a_pbp["turnoverMargin"]},
                "home": {"off": h_pbp["off"], "def": h_pbp["def"], "turnoverMargin": h_pbp["turnoverMargin"]},
            },
            "special": {
                "away": {**a_ext, "puntAvg": a_pbp["off"].get("puntAvg"), "penaltiesPerGame": a_pbp["off"].get("penaltiesPerGame"),
                         "penaltyYardsPerGame": a_pbp["off"].get("penaltyYardsPerGame"), "topPenalties": a_pbp["off"].get("topPenalties") or []},
                "home": {**h_ext, "puntAvg": h_pbp["off"].get("puntAvg"), "penaltiesPerGame": h_pbp["off"].get("penaltiesPerGame"),
                         "penaltyYardsPerGame": h_pbp["off"].get("penaltyYardsPerGame"), "topPenalties": h_pbp["off"].get("topPenalties") or []},
            },
            "referee": ref_obj,
            "players": {
                "away": build_key_players(away, g["awayQb"]),
                "home": build_key_players(home, g["homeQb"]),
            },
            "injuries": {
                "away": merge_inj(away, 0),
                "home": merge_inj(home, 1),
            },
            "rest": {
                "away": rest_block(away, g["awayRest"]),
                "home": rest_block(home, g["homeRest"]),
                "diff": (g["homeRest"] - g["awayRest"]) if (g["homeRest"] is not None and g["awayRest"] is not None) else None,
            },
            "changes": {
                "away": build_changes(away, g["awayCoach"], g["awayQb"]),
                "home": build_changes(home, g["homeCoach"], g["homeQb"]),
            },
            "h2h": build_h2h(away, home),
        }

        (GAMES_DIR / f"{slug}.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if featured_payload is None and not is_final:
            featured_payload = payload

        hub_games.append({
            "id": slug,
            "gameId": g["gameId"],
            "espnId": lo.get("espnId") or "",
            "roundLabel": round_label,
            "taiwanDate": tw_date,
            "taiwanTime": tw_time,
            "status": payload["game"]["status"],
            "state": payload["game"]["state"],
            "away": a_info["name"],
            "awayShort": a_info["short"],
            "awayRecord": a_st.get("record", ""),
            "awayScore": g["awayScore"],
            "home": h_info["name"],
            "homeShort": h_info["short"],
            "homeRecord": h_st.get("record", ""),
            "homeScore": g["homeScore"],
            "spreadText": payload["odds"]["international"]["spreadText"],
            "totalLine": payload["odds"]["international"]["totalLine"],
            "taiwanSpreadText": (payload["odds"]["taiwan"] or {}).get("spreadText", ""),
            "taiwanTotalLine": (payload["odds"]["taiwan"] or {}).get("totalLine"),
            "lotteryCode": payload["game"]["lotteryCode"],
            "file": f"data/nfl-v2/games/{slug}.json",
        })

    if featured_payload is None and hub_games:
        featured_payload = json.loads((GAMES_DIR / f"{hub_games[0]['id']}.json").read_text(encoding="utf-8"))

    hub_payload = {
        "schema": "nfl-v2-hub",
        "workflowVersion": 2,
        "generatedBy": {"workflow": os.environ.get("GITHUB_WORKFLOW", ""), "runId": os.environ.get("GITHUB_RUN_ID", ""), "event": os.environ.get("GITHUB_EVENT_NAME", "")},
        "builtAt": built_at,
        "season": cur_season,
        "activeWeek": active_week,
        "games": hub_games,
        "standings": conf_tables,
    }
    (OUT_DIR / "hub.json").write_text(json.dumps(hub_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if featured_payload:
        (DATA / "nfl-v2-preview.json").write_text(json.dumps(featured_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Log 0 ESPN requests for NFL batch
    espn_request_stats.write_batch("nfl", espn_requests=0, cache_hits=0, failures=0, by_kind={"nflverse": len(NFLVERSE_URLS), "openMeteo": len(weather_cache)})
    elapsed = time.time() - t0
    print(f"NFL v2 batch built {len(hub_games)} games (week {active_week}) in {elapsed:.2f}s; ESPN requests=0, Open-Meteo={len(weather_cache)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
