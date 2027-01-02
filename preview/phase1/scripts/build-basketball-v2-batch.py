#!/usr/bin/env python3
"""Batch-build basketball v2 preview snapshots for today's and tomorrow's games.

Uses only allowed public sources: ESPN public JSON, official league JSON/HTML,
and existing repo snapshots. Never invents a number. Missing blocks stay empty.
"""
from __future__ import annotations

import gzip
import json
import math
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from html import unescape
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Condition, Event, RLock
from urllib.parse import parse_qs

from v2_hub_fallback import atomic_write
import espn_persist

try:
    import zhconv
except ImportError:
    zhconv = None

ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "basketball-v2"
HUB_OUT = OUT_DIR / "hub.json"
CACHE = Path(os.environ.get("BBALL_V2_BATCH_CACHE", "/tmp/bball-v2-batch"))
FINAL_BOX_CACHE = Path(os.environ.get("BBALL_V2_FINAL_BOX_CACHE", "/tmp/bball-v2-final-boxes"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
CBA_KEY = b"uVayqL4ONKjFbVzQ"
WORKERS = 6
EASL_DETAIL_WORKERS = 4


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def as_list(value) -> list:
    return value if isinstance(value, list) else []

NBA_CITY = {
    "ATL": "亞特蘭大", "BOS": "波士頓", "BKN": "布魯克林", "CHA": "夏洛特", "CHI": "芝加哥",
    "CLE": "克里夫蘭", "DAL": "達拉斯", "DEN": "丹佛", "DET": "底特律", "GS": "舊金山",
    "HOU": "休士頓", "IND": "印第安納波利斯", "LAC": "洛杉磯", "LAL": "洛杉磯",
    "MEM": "曼菲斯", "MIA": "邁阿密", "MIL": "密爾瓦基", "MIN": "明尼亞波利斯", "NO": "紐奧良",
    "NY": "紐約", "OKC": "奧克拉荷馬市", "ORL": "奧蘭多", "PHI": "費城", "PHX": "鳳凰城",
    "POR": "波特蘭", "SAC": "沙加緬度", "SA": "聖安東尼奧", "TOR": "多倫多", "UTAH": "鹽湖城",
    "WSH": "華盛頓",
}
# NBA 30 支球隊主場座標（緯度, 經度, 海拔公尺, 冬季標準時區 UTC 偏移小時）
NBA_ARENA_META = {
    "ATL": (33.7573, -84.3963, 320, -5),
    "BOS": (42.3662, -71.0621, 6, -5),
    "BKN": (40.6826, -73.9754, 18, -5),
    "CHA": (35.2251, -80.8392, 229, -5),
    "CHI": (41.8807, -87.6742, 182, -6),
    "CLE": (41.4965, -81.6882, 199, -5),
    "DAL": (32.7905, -96.8103, 131, -6),
    "DEN": (39.7487, -105.0077, 1609, -7),
    "DET": (42.3410, -83.0553, 183, -5),
    "GS": (37.7680, -122.3877, 5, -8),
    "HOU": (29.7508, -95.3621, 15, -6),
    "IND": (39.7639, -86.1555, 218, -5),
    "LAC": (33.9449, -118.3426, 36, -8),
    "LAL": (34.0430, -118.2673, 87, -8),
    "MEM": (35.1382, -90.0506, 82, -6),
    "MIA": (25.7814, -80.1870, 3, -5),
    "MIL": (43.0451, -87.9172, 188, -6),
    "MIN": (44.9795, -93.2760, 256, -6),
    "NO": (29.9490, -90.0821, 2, -6),
    "NY": (40.7505, -73.9934, 15, -5),
    "OKC": (35.4634, -97.5151, 366, -6),
    "ORL": (28.5392, -81.3839, 32, -5),
    "PHI": (39.9012, -75.1720, 12, -5),
    "PHX": (33.4457, -112.0712, 331, -7),
    "POR": (45.5316, -122.6668, 15, -8),
    "SAC": (38.5802, -121.4997, 9, -8),
    "SA": (29.4270, -98.4375, 198, -6),
    "TOR": (43.6435, -79.3791, 79, -5),
    "UTAH": (40.7683, -111.9011, 1288, -7),
    "WSH": (38.8981, -77.0209, 12, -5),
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> int:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return int(round(2 * r * math.asin(min(1.0, math.sqrt(a)))))


def nba_travel_meta(last_home_key: str | None, this_home_key: str | None) -> dict:
    out = {}
    cur = NBA_ARENA_META.get(this_home_key or "")
    if cur:
        out["venueElevationM"] = cur[2]
        out["highAltitude"] = cur[2] >= 1000
    prev = NBA_ARENA_META.get(last_home_key or "")
    if cur and prev:
        out["travelKm"] = haversine_km(prev[0], prev[1], cur[0], cur[1])
        out["tzShiftHours"] = cur[3] - prev[3]
    return out


def parse_clock_sec(display_val) -> float | None:
    if display_val is None:
        return None
    s = str(display_val).strip()
    if not s:
        return None
    try:
        if ":" in s:
            m, sec = s.split(":", 1)
            return int(m) * 60.0 + float(sec)
        return float(s)
    except ValueError:
        return None
ESPN_KEY = {
    "GS": "GS", "GSW": "GS", "NO": "NO", "NOP": "NO", "NY": "NY", "NYK": "NY",
    "SA": "SA", "SAS": "SA", "UTAH": "UTAH", "UTA": "UTAH", "WSH": "WSH", "WAS": "WSH",
}
LEAGUES = [
    {"id": "nba", "name": "NBA 美國職籃", "format": "每節 12 分鐘、共 4 節", "quarterMinutes": 12},
    {"id": "ncaam", "name": "NCAA 美國大學籃球", "format": "每節 20 分鐘、共 2 節", "quarterMinutes": 20},
    {"id": "euroleague", "name": "歐洲籃球聯賽", "format": "每節 10 分鐘、共 4 節", "quarterMinutes": 10},
    {"id": "cba", "name": "CBA 中國職籃", "format": "每節 12 分鐘、共 4 節", "quarterMinutes": 12},
    {"id": "easl", "name": "東亞超級聯賽", "format": "每節 10 分鐘、共 4 節", "quarterMinutes": 10},
]


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


class SourceBlocked(RuntimeError):
    """Stop the batch when a source refuses access."""


def dump_json(path: Path, payload) -> None:
    atomic_write(path, json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8"))


FETCH_STATS = {"espnRequests": 0, "espnCacheHits": 0, "espnFailures": 0, "http403": 0, "http429": 0}
FETCH_BY_KIND = defaultdict(int)
ESPN_GATE = Condition(RLock())
ESPN_STOPPED = Event()
ESPN_REQUEST_INTERVAL = 0.12  # 全批次合計每秒最多約 8 次新的 ESPN 請求
ESPN_NEXT_REQUEST = 0.0
ESPN_BACKOFF_SECONDS = (20, 45)
ESPN_BACKOFF = {"active": False, "cycles": 0, "generation": 0}


def espn_kind(url: str) -> str:
    path = url.split("?", 1)[0]
    if "/summary" in path:
        return "summary"
    if "/schedule" in path:
        return "team-schedule"
    if "/scoreboard" in path:
        return "scoreboard"
    if "standings" in path:
        return "standings"
    if "rankings" in path:
        return "rankings"
    if "/teams" in path:
        return "teams"
    return "other"


def is_espn(url: str) -> bool:
    return ".espn.com/" in url


def wait_espn_turn() -> int:
    global ESPN_NEXT_REQUEST
    with ESPN_GATE:
        while True:
            if ESPN_STOPPED.is_set():
                raise SourceBlocked("ESPN 已停止本次網路請求")
            if ESPN_BACKOFF["active"]:
                ESPN_GATE.wait(timeout=1)
                continue
            now = time.monotonic()
            if now >= ESPN_NEXT_REQUEST:
                ESPN_NEXT_REQUEST = now + ESPN_REQUEST_INTERVAL
                return ESPN_BACKOFF["generation"]
            ESPN_GATE.wait(timeout=max(0.0, ESPN_NEXT_REQUEST - now))


def fetch(url: str, dest: Path | None = None, pause: float = 0.05, headers: dict | None = None) -> bytes:
    if dest and dest.exists() and dest.stat().st_size > 20:
        if is_espn(url):
            FETCH_STATS["espnCacheHits"] += 1
        return dest.read_bytes()
    hdrs = {"User-Agent": UA, "Accept": "application/json,text/html;q=0.9,*/*;q=0.1"}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    espn = is_espn(url)
    body = b""
    attempt = 0
    while True:
        generation = wait_espn_turn() if espn else 0
        if espn:
            FETCH_STATS["espnRequests"] += 1
            FETCH_BY_KIND[espn_kind(url)] += 1
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                if resp.headers.get("cf-mitigated") == "challenge":
                    raise SourceBlocked(f"來源回傳驗證頁 {url}")
                body = resp.read()
                if body[:2] == b"\x1f\x8b":
                    body = gzip.decompress(body)
            break
        except urllib.error.HTTPError as err:
            if err.code in (403, 429):
                if espn:
                    FETCH_STATS[f"http{err.code}"] += 1
                    # 指數退避：全部執行緒一起等待，不再連續敲；退避用完就停止本次 ESPN 請求並沿用已存資料。
                    with ESPN_GATE:
                        while ESPN_BACKOFF["active"] and not ESPN_STOPPED.is_set():
                            ESPN_GATE.wait(timeout=1)
                        if ESPN_STOPPED.is_set():
                            raise SourceBlocked(f"來源拒絕 {err.code} {url}") from err
                        if generation != ESPN_BACKOFF["generation"]:
                            continue
                        cycle = ESPN_BACKOFF["cycles"]
                        if cycle >= len(ESPN_BACKOFF_SECONDS):
                            ESPN_STOPPED.set()
                            ESPN_GATE.notify_all()
                            raise SourceBlocked(f"來源拒絕 {err.code} {url}") from err
                        ESPN_BACKOFF["active"] = True
                        ESPN_BACKOFF["cycles"] = cycle + 1
                    delay = ESPN_BACKOFF_SECONDS[cycle]
                    print(f"::warning::ESPN HTTP {err.code}，等待 {delay} 秒後重試（{cycle + 1}/{len(ESPN_BACKOFF_SECONDS)}）", flush=True)
                    try:
                        time.sleep(delay)
                    finally:
                        with ESPN_GATE:
                            ESPN_BACKOFF["active"] = False
                            ESPN_BACKOFF["generation"] += 1
                            ESPN_GATE.notify_all()
                    continue
                raise SourceBlocked(f"來源拒絕 {err.code} {url}") from err
            if err.code < 500 or attempt:
                if espn:
                    FETCH_STATS["espnFailures"] += 1
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt:
                if espn:
                    FETCH_STATS["espnFailures"] += 1
                raise
        attempt += 1
        time.sleep(1)
    if dest:
        atomic_write(dest, body)
    if not espn:
        time.sleep(pause)
    return body


def fetch_json(url: str, dest: Path, headers: dict | None = None) -> dict | list:
    # Validate before caching so a challenge page or invalid response is never reused.
    cached = dest.exists() and dest.stat().st_size > 20
    body = fetch(url, dest if cached else None, headers=headers)
    if body.removeprefix(b"\xef\xbb\xbf").lstrip().startswith(b"<"):
        raise SourceBlocked(f"來源回傳驗證頁 {url}")
    payload = json.loads(body)
    if not cached:
        atomic_write(dest, body)
    return payload


def read_final_box(path: Path) -> dict | None:
    try:
        payload = json.loads(gzip.decompress(path.read_bytes()))
    except FileNotFoundError:
        return None
    except (OSError, EOFError, ValueError, zlib.error):
        path.unlink(missing_ok=True)
        return None
    return payload if isinstance(payload, dict) else None


def write_final_box(path: Path, payload: dict) -> None:
    body = json.dumps(payload, separators=(",", ":")).encode()
    atomic_write(path, gzip.compress(body, compresslevel=1))


def box_has_team_and_player_totals(box: dict) -> bool:
    for side in ("away", "home"):
        played = [player for player in box["players"][side] if not player["dnp"]]
        if not box[side]["stats"] or not played or sum(p["points"] for p in played) != box[side]["score"]:
            return False
    return True


def tw_dt(iso: str) -> datetime:
    text = iso.replace("Z", "+00:00")
    if "T" not in text and " " in text:
        text = text.replace(" ", "T")
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=TW)
    return dt.astimezone(TW)


def tw_date(iso: str) -> str:
    return tw_dt(iso).strftime("%Y/%m/%d")


def tw_time(iso: str) -> str:
    return tw_dt(iso).strftime("%Y/%m/%d %H:%M")


def taiwan_today() -> datetime:
    return datetime.now(TW)


def window_dates() -> list[str]:
    today = taiwan_today().date()
    # 2027-01-01 定案：收錄今天、明天與後天，讓玩家能研究還沒開打的比賽。
    return [(today + timedelta(days=offset)).strftime("%Y/%m/%d") for offset in (0, 1, 2)]


def canon_nba(abbr: str) -> str:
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


def rnd(value, digits: int = 1):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    return round(float(value), digits)


def mean(values):
    values = [v for v in values if v is not None]
    return sum(values) / len(values) if values else None


def record_text(wins: int, losses: int) -> str:
    return f"{wins} 勝 {losses} 敗"


def scored_pair(scored, conceded, digits=1):
    return {"scored": rnd(scored, digits), "conceded": rnd(conceded, digits)}


def zh_tw(text: str | None) -> str | None:
    if not text:
        return None
    if zhconv is None:
        return str(text)
    return zhconv.convert(str(text), "zh-tw")


def has_latin(text: str | None) -> bool:
    return bool(text and re.search(r"[A-Za-z]", text))


NAME_DOT_OVERRIDES = {
    "瑪穆克雷斯維里": "瑪穆克·雷斯維里",
}


def readable_player_name(name: str | None) -> str | None:
    if not name:
        return name
    if has_latin(str(name)):
        return str(name)
    text = str(name).replace("・", "·").replace("．", "·")
    if text in NAME_DOT_OVERRIDES:
        return NAME_DOT_OVERRIDES[text]
    if "·" in text or len(text) < 6:
        return text
    cut = 3 if len(text) <= 7 else 4
    return f"{text[:cut]}·{text[cut:]}"


def parse_made(text) -> int:
    if text in (None, "", "--"):
        return 0
    raw = str(text)
    if "-" in raw:
        try:
            made, _att = made_att(raw)
            return made
        except ValueError:
            return 0
    try:
        return int(float(raw))
    except ValueError:
        return 0


def scoreboard_dates(dates_tw: list[str]) -> list[str]:
    out = []
    for day in dates_tw:
        dt = datetime.strptime(day, "%Y/%m/%d").date()
        out.append((dt - timedelta(days=1)).strftime("%Y%m%d"))
        out.append(dt.strftime("%Y%m%d"))
    return sorted(set(out))


def norm_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


class Names:
    def __init__(self):
        catalog = load_json(DATA / "team-names.json")["nba"]
        self.nba = {k: v["taiwan"] for k, v in catalog.items()}
        extra = load_json(DATA / "basketball-v2-names.json")
        self.ncaa_wiki = extra.get("ncaaWiki") or {}
        self.ncaa_alias = extra.get("ncaaAlias") or {}
        self.ncaa_norm = {norm_key(k): v for k, v in self.ncaa_wiki.items()}
        self.euro = extra.get("euroleague") or {}
        self.easl = extra.get("easl") or {}
        self.players = load_json(DATA / "nba-tipoff" / "player-names.json")
        self.unlisted = load_json(DATA / "nba-tipoff" / "player-names-unlisted.json").get("names") or {}

    def nba_team(self, key: str) -> str:
        return self.nba[canon_nba(key)]

    def ncaa_team(self, team: dict) -> str:
        display = team.get("displayName") or ""
        if display in self.ncaa_alias:
            return self.ncaa_alias[display]
        for key, value in self.ncaa_alias.items():
            if key.lower() == display.lower():
                return value
        for cand in (display, team.get("shortDisplayName"), f"{team.get('location') or ''}{team.get('name') or ''}", team.get("location")):
            hit = self.ncaa_norm.get(norm_key(cand or ""))
            if hit:
                return hit
        loc = norm_key(team.get("location") or "")
        cands = [v for k, v in self.ncaa_norm.items() if loc and k.startswith(loc)]
        if len(cands) == 1:
            return cands[0]
        return display or team.get("shortDisplayName") or team.get("location") or str(team.get("id") or "")

    def euro_team(self, code: str, english: str) -> str:
        if code in self.euro:
            return self.euro[code]
        return english or code

    def easl_team(self, english: str) -> str:
        return self.easl.get(english, english)

    def player(self, pid: str, english: str = "") -> str | None:
        return readable_player_name(self.players.get(str(pid)) or self.unlisted.get(english))


NAMES = None


def names() -> Names:
    global NAMES
    if NAMES is None:
        NAMES = Names()
    return NAMES


def team_stat_map(team_block: dict) -> dict:
    out = {}
    for row in team_block.get("statistics") or []:
        out[row.get("name")] = row.get("displayValue")
    return out


def extract_q4_last2(plays: list) -> dict | None:
    if not plays:
        return None
    q4 = []
    for p in plays:
        if not isinstance(p, dict):
            continue
        per = (p.get("period") or {}).get("number")
        if per != 4:
            continue
        sec = parse_clock_sec((p.get("clock") or {}).get("displayValue"))
        if sec is None:
            continue
        a = p.get("awayScore")
        h = p.get("homeScore")
        if a is None or h is None:
            continue
        try:
            q4.append((sec, int(a), int(h)))
        except (TypeError, ValueError):
            continue
    if not q4:
        return None
    at_2min = None
    for sec, a, h in q4:
        if sec >= 120.0:
            at_2min = (a, h)
    end_a, end_h = q4[-1][1], q4[-1][2]
    if at_2min is None:
        return None
    da, dh = end_a - at_2min[0], end_h - at_2min[1]
    if da < 0 or dh < 0:
        return None
    return {"away": da, "home": dh}


def parse_espn_box(summary: dict, key_fn) -> dict | None:
    try:
        header = summary["header"]["competitions"][0]
        competitors = header["competitors"]
        by_side = {c["homeAway"]: c for c in competitors}
        teams_box = {t["team"].get("id") or t["team"].get("abbreviation"): t for t in as_list(as_dict(summary.get("boxscore")).get("teams"))}
        players_box = as_list(as_dict(summary.get("boxscore")).get("players"))
    except (KeyError, TypeError, IndexError):
        return None
    sides = {}
    for side in ("away", "home"):
        comp = by_side.get(side)
        if not comp:
            return None
        team = comp.get("team") or {}
        key = key_fn(team)
        raw_id = team.get("id") or team.get("abbreviation")
        lines = []
        for item in comp.get("linescores") or []:
            try:
                lines.append(int(float(item.get("displayValue") or item.get("value") or 0)))
            except (TypeError, ValueError):
                pass
        try:
            score = int(comp.get("score") or 0)
        except (TypeError, ValueError):
            score = 0
        stats = team_stat_map(teams_box.get(raw_id) or teams_box.get(team.get("abbreviation")) or {})
        sides[side] = {"key": key, "score": score, "periods": lines, "stats": stats,
                       "winner": bool(comp.get("winner")), "team": team}
    players = {"away": [], "home": []}
    id_to_side = {}
    for side in ("away", "home"):
        team = by_side[side]["team"]
        id_to_side[str(team.get("id"))] = side
        id_to_side[team.get("abbreviation")] = side
    for block in players_box:
        team = block.get("team") or {}
        side = id_to_side.get(str(team.get("id"))) or id_to_side.get(team.get("abbreviation"))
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
                    "points": None if athlete.get("didNotPlay") else int(float(row.get("PTS") or 0)),
                    "rebounds": None if athlete.get("didNotPlay") else int(float(row.get("REB") or 0)),
                    "assists": None if athlete.get("didNotPlay") else int(float(row.get("AST") or 0)),
                    "fg": None if athlete.get("didNotPlay") else row.get("FG"),
                    "tpm": None if athlete.get("didNotPlay") else row.get("3PT"),
                    "ft": None if athlete.get("didNotPlay") else row.get("FT"),
                })
    notes = header.get("notes") or []
    headline = " ".join(n.get("headline") or "" for n in notes)
    game_note = str(as_dict(summary.get("header")).get("gameNote") or "")
    comp_type = ((header.get("competitions") or [{}])[0].get("type") or {})
    cup_final = (
        (comp_type.get("abbreviation") == "CC")
        or (comp_type.get("slug") == "commissioners-cup")
        or ("Championship" in headline and "Cup" in headline)
        or ("Championship" in game_note and "Cup" in game_note)
    )
    return {
        "id": str(header.get("id") or as_dict(summary.get("header")).get("id")),
        "start": header.get("date"),
        "away": sides["away"],
        "home": sides["home"],
        "players": players,
        "cup": "Cup" in headline or "盃" in headline,
        "cupFinal": cup_final,
        "periods": max(len(sides["away"]["periods"]), len(sides["home"]["periods"])),
        "venue": ((summary.get("gameInfo") or {}).get("venue") or {}).get("fullName"),
        "city": (((summary.get("gameInfo") or {}).get("venue") or {}).get("address") or {}).get("city"),
        "officials": (summary.get("gameInfo") or {}).get("officials") or [],
        "injuries": summary.get("injuries") or [],
        "q4Last2": extract_q4_last2(summary.get("plays") or []),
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


def game_pace(box: dict, regulation_minutes: int = 48) -> float | None:
    """單場節奏：兩隊平均持球回合。有延長時換算回正規時間，避免把延長回合算進聯盟平均。"""
    poss = game_possessions(box)
    if poss is None:
        return None
    periods = (box.get("away") or {}).get("periods") or []
    extra = max(0, len(periods) - 4)
    minutes = regulation_minutes + extra * 5
    if minutes <= 0:
        return poss
    return poss * regulation_minutes / minutes


def game_possessions(box: dict) -> float | None:
    a = possessions(box["away"].get("stats") or {})
    h = possessions(box["home"].get("stats") or {})
    if a is None or h is None:
        return None
    return (a + h) / 2


def regulation_scores(box: dict, regulation_periods: int) -> tuple[int, int]:
    ap = box["away"]["periods"]
    hp = box["home"]["periods"]
    if len(ap) >= regulation_periods and len(hp) >= regulation_periods:
        return sum(ap[:regulation_periods]), sum(hp[:regulation_periods])
    return box["away"]["score"], box["home"]["score"]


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
        "record": record_text(wins, losses) if n else None,
        "avg": scored_pair(scored / n, conceded / n) if n else None,
        "net": rnd((scored - conceded) / n, 1) if n else None,
    }


def last_n(games, n):
    return games[-n:] if len(games) >= n else games[:]


def ats_line(games, team, lines_by_id, n=10):
    sample = last_n(games, n)
    spread = {"over": 0, "under": 0, "push": 0, "missing": 0}
    total = {"over": 0, "under": 0, "push": 0, "missing": 0}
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
    counted_s = spread["over"] + spread["under"] + spread["push"]
    counted_t = total["over"] + total["under"] + total["push"]
    if not counted_s and not counted_t:
        return None
    return {
        "sample": len(sample),
        "spread": spread,
        "total": total,
        "spreadCounted": counted_s,
        "totalCounted": counted_t,
        "missLabel": "倒",
    }


def accumulate_factors(games, team):
    own_tot = defaultdict(int)
    opp_tot = defaultdict(int)
    n = 0
    paint = fast = tov_pts = opp_paint = opp_fast = opp_tov_pts = 0
    fouls = opp_fouls = ast = opp_ast = fgm = opp_fgm = 0
    oreb = dreb = opp_oreb = opp_dreb = 0
    tov = opp_tov = 0
    paint_ok = fast_ok = tov_pts_ok = False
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
        except (KeyError, ValueError, TypeError):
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
        oreb += int(mine["stats"].get("offensiveRebounds") or 0)
        dreb += int(mine["stats"].get("defensiveRebounds") or 0)
        opp_oreb += int(opp["stats"].get("offensiveRebounds") or 0)
        opp_dreb += int(opp["stats"].get("defensiveRebounds") or 0)
        tov += int(mine["stats"].get("totalTurnovers") or mine["stats"].get("turnovers") or 0)
        opp_tov += int(opp["stats"].get("totalTurnovers") or opp["stats"].get("turnovers") or 0)
        fouls += int(mine["stats"].get("fouls") or 0)
        opp_fouls += int(opp["stats"].get("fouls") or 0)
        ast += int(mine["stats"].get("assists") or 0)
        opp_ast += int(opp["stats"].get("assists") or 0)
        fgm += fgm_i
        opp_fgm += ofgm
        if mine["stats"].get("pointsInPaint") not in (None, ""):
            paint_ok = True
            paint += int(mine["stats"].get("pointsInPaint") or 0)
            opp_paint += int(opp["stats"].get("pointsInPaint") or 0)
        if mine["stats"].get("fastBreakPoints") not in (None, ""):
            fast_ok = True
            fast += int(mine["stats"].get("fastBreakPoints") or 0)
            opp_fast += int(opp["stats"].get("fastBreakPoints") or 0)
        if mine["stats"].get("turnoverPoints") not in (None, ""):
            tov_pts_ok = True
            tov_pts += int(mine["stats"].get("turnoverPoints") or 0)
            opp_tov_pts += int(opp["stats"].get("turnoverPoints") or 0)
    if not n:
        return None
    two_m, two_a = own_tot["fgm"] - own_tot["tpm"], own_tot["fga"] - own_tot["tpa"]
    opp_two_m, opp_two_a = opp_tot["fgm"] - opp_tot["tpm"], opp_tot["fga"] - opp_tot["tpa"]
    return {
        "efg": pct(own_tot["fgm"] + 0.5 * own_tot["tpm"], own_tot["fga"]),
        "oppEfg": pct(opp_tot["fgm"] + 0.5 * opp_tot["tpm"], opp_tot["fga"]),
        "twoPct": pct(two_m, two_a),
        "oppTwoPct": pct(opp_two_m, opp_two_a),
        "threePct": pct(own_tot["tpm"], own_tot["tpa"]),
        "oppThreePct": pct(opp_tot["tpm"], opp_tot["tpa"]),
        "threeShare": pct(own_tot["tpa"], own_tot["fga"]),
        "oppThreeShare": pct(opp_tot["tpa"], opp_tot["fga"]),
        "ftPct": pct(own_tot["ftm"], own_tot["fta"]),
        "oppFtPct": pct(opp_tot["ftm"], opp_tot["fta"]),
        "ftaPerGame": rnd(own_tot["fta"] / n, 1),
        "oppFtaPerGame": rnd(opp_tot["fta"] / n, 1),
        "ftRate": rnd(100 * own_tot["fta"] / own_tot["fga"], 1) if own_tot["fga"] else None,
        "oppFtRate": rnd(100 * opp_tot["fta"] / opp_tot["fga"], 1) if opp_tot["fga"] else None,
        "orbRate": pct(oreb, oreb + opp_dreb),
        "drbRate": pct(dreb, dreb + opp_oreb),
        "tovPerGame": rnd(tov / n, 1),
        "oppTovPerGame": rnd(opp_tov / n, 1),
        "foulsPerGame": rnd(fouls / n, 1) if fouls else None,
        "oppFoulsPerGame": rnd(opp_fouls / n, 1) if opp_fouls else None,
        "astRate": pct(ast, fgm),
        "oppAstRate": pct(opp_ast, opp_fgm) if opp_ast else None,
        "paint": rnd(paint / n, 1) if paint_ok else None,
        "oppPaint": rnd(opp_paint / n, 1) if paint_ok else None,
        "fast": rnd(fast / n, 1) if fast_ok else None,
        "oppFast": rnd(opp_fast / n, 1) if fast_ok else None,
        "ptsOffTov": rnd(tov_pts / n, 1) if tov_pts_ok else None,
        "oppPtsOffTov": rnd(opp_tov_pts / n, 1) if tov_pts_ok else None,
        "games": n,
        "estimated": True,
    }


def quarter_avgs(games, team, regulation_periods: int):
    slots = 4 if regulation_periods >= 4 else 2
    q_for = [0] * slots
    q_against = [0] * slots
    n = 0
    q_wins = [[0, 0, 0] for _ in range(slots)]
    q1_state = [0, 0, 0]
    ht_lead = ht_hold = ht_trail = ht_come = ht_tie = 0
    q3_margins = []
    q3_lead = q3_hold = q3_trail = q3_come = 0
    l2_for = l2_against = l2_n = 0
    ot = 0
    reg_for = reg_against = 0
    full_for = full_against = 0
    close5 = blow10 = 0
    h1_for = h1_against = h2_for = h2_against = 0
    for g in games:
        mine = g["away"] if g["away"]["key"] == team else g["home"]
        opp = g["home"] if g["away"]["key"] == team else g["away"]
        need = 4 if regulation_periods >= 4 else 2
        if len(mine["periods"]) < need or len(opp["periods"]) < need:
            continue
        n += 1
        for i in range(slots):
            q_for[i] += mine["periods"][i]
            q_against[i] += opp["periods"][i]
            diff = mine["periods"][i] - opp["periods"][i]
            q_wins[i][0 if diff > 0 else 1 if diff < 0 else 2] += 1
        q1 = mine["periods"][0] - opp["periods"][0]
        q1_state[0 if q1 > 0 else 1 if q1 < 0 else 2] += 1
        if regulation_periods >= 4:
            h1m, h2m = mine["periods"][0] + mine["periods"][1], mine["periods"][2] + mine["periods"][3]
            h1o, h2o = opp["periods"][0] + opp["periods"][1], opp["periods"][2] + opp["periods"][3]
        else:
            h1m, h2m = mine["periods"][0], mine["periods"][1]
            h1o, h2o = opp["periods"][0], opp["periods"][1]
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
        else:
            ht_tie += 1
        if regulation_periods >= 4 and len(mine["periods"]) >= 3 and len(opp["periods"]) >= 3:
            q3m = sum(mine["periods"][:3]) - sum(opp["periods"][:3])
            q3_margins.append(q3m)
            if q3m > 0:
                q3_lead += 1
                if mine["score"] > opp["score"]:
                    q3_hold += 1
            elif q3m < 0:
                q3_trail += 1
                if mine["score"] > opp["score"]:
                    q3_come += 1
        l2 = g.get("q4Last2")
        if isinstance(l2, dict) and l2.get("away") is not None and l2.get("home") is not None:
            l2_n += 1
            if g["away"]["key"] == team:
                l2_for += l2["away"]
                l2_against += l2["home"]
            else:
                l2_for += l2["home"]
                l2_against += l2["away"]
        if g["periods"] > regulation_periods:
            ot += 1
        rf, ra = sum(mine["periods"][:need]), sum(opp["periods"][:need])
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
            for i in range(slots)
        ],
        "firstHalf": scored_pair(h1_for / n, h1_against / n),
        "secondHalf": scored_pair(h2_for / n, h2_against / n),
        "q1": {"lead": q1_state[0], "trail": q1_state[1], "tie": q1_state[2]},
        "firstHalfRecord": {"wins": ht_lead, "losses": ht_trail, "ties": ht_tie},
        "halftime": {"lead": ht_lead, "hold": ht_hold, "trail": ht_trail, "comeback": ht_come},
        "q3End": {
            "games": len(q3_margins),
            "avgMargin": rnd(mean(q3_margins), 1),
            "lead": q3_lead,
            "hold": q3_hold,
            "trail": q3_trail,
            "comeback": q3_come,
        } if q3_margins else None,
        "last2Min": {
            "games": l2_n,
            "scored": rnd(l2_for / l2_n, 1),
            "conceded": rnd(l2_against / l2_n, 1),
            "net": rnd((l2_for - l2_against) / l2_n, 1),
        } if l2_n else None,
        "overtime": ot,
        "regAvg": scored_pair(reg_for / n, reg_against / n),
        "fullAvg": scored_pair(full_for / n, full_against / n),
        "close5": close5,
        "blow10": blow10,
        "slots": slots,
    }


def player_season(games, team, name_fn):
    store = {}
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        for p in g["players"][side]:
            raw_name = name_fn(p) or p.get("name")
            kept_english = bool(raw_name) and has_latin(str(raw_name))
            rec = store.setdefault(p["id"], {
                "id": p["id"], "english": p["english"],
                "name": str(raw_name).strip() if kept_english else readable_player_name(raw_name),
                "games": 0, "starts": 0, "minutes": 0.0, "points": 0, "rebounds": 0,
                "assists": 0, "tpm": 0, "fga": 0, "logs": [],
            })
            if p["dnp"] or p["minutes"] is None:
                rec["logs"].append({"id": g["id"], "played": False})
                continue
            rec["games"] += 1
            rec["starts"] += 1 if p["starter"] else 0
            rec["minutes"] += p["minutes"]
            rec["points"] += p["points"] or 0
            rec["rebounds"] += p["rebounds"] or 0
            rec["assists"] += p["assists"] or 0
            rec["tpm"] += parse_made(p.get("tpm"))
            if p.get("fg"):
                try:
                    m, a = made_att(p["fg"])
                    rec["fga"] += a
                except ValueError:
                    pass
            rec["logs"].append({
                "played": True, "minutes": p["minutes"], "points": p["points"],
                "starter": p["starter"],
                "fga": made_att(p["fg"])[1] if p.get("fg") and "-" in str(p.get("fg")) else 0,
            })
    rows = []
    for rec in store.values():
        if not rec["games"] or not rec["name"]:
            continue
        if has_latin(rec["name"]) and not rec.get("english"):
            continue
        rec["mpg"] = rnd(rec["minutes"] / rec["games"], 1)
        rec["ppg"] = rnd(rec["points"] / rec["games"], 1)
        rec["rpg"] = rnd(rec["rebounds"] / rec["games"], 1)
        rec["apg"] = rnd(rec["assists"] / rec["games"], 1)
        rec["tpmAvg"] = rnd(rec["tpm"] / rec["games"], 1)
        played_logs = [x for x in rec["logs"] if x.get("played")]
        rec["last3Minutes"] = rnd(mean([x["minutes"] for x in played_logs[-3:]]), 1) if played_logs else None
        rec["lastGameMinutes"] = rnd(played_logs[-1]["minutes"], 1) if played_logs else None
        rec["last3Fga"] = sum(x["fga"] for x in played_logs[-3:]) if played_logs else None
        rec["prev3Fga"] = sum(x["fga"] for x in played_logs[-6:-3]) if len(played_logs) >= 6 else None
        rows.append(rec)
    rows.sort(key=lambda r: (-r["minutes"], -r["points"]))
    return rows


def with_without(games, team, player_id):
    with_g, without_g = [], []
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        played = any(p["id"] == player_id and p["minutes"] for p in g["players"][side])
        (with_g if played else without_g).append(g)
    return {"with": split_record(with_g, team), "without": split_record(without_g, team)}


def rest_info(schedule_events, game_start, team_key):
    start = datetime.fromisoformat(game_start.replace("Z", "+00:00")) if "T" in game_start else tw_dt(game_start)
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    prior = []
    for ev in schedule_events:
        st = datetime.fromisoformat(str(ev["start"]).replace("Z", "+00:00")) if "T" in str(ev["start"]) else tw_dt(ev["start"])
        if st.tzinfo is None:
            st = st.replace(tzinfo=TW)
        if st < start and ev.get("completed"):
            prior.append(ev)
    prior.sort(key=lambda e: e["start"])
    if not prior:
        return None
    last = prior[-1]
    last_dt = datetime.fromisoformat(str(last["start"]).replace("Z", "+00:00")) if "T" in str(last["start"]) else tw_dt(last["start"])
    if last_dt.tzinfo is None:
        last_dt = last_dt.replace(tzinfo=TW)
    last_day = tw_dt(last["start"] if "T" in str(last["start"]) or "Z" in str(last["start"]) else last["start"]).date()
    game_day = tw_dt(game_start).date()
    rest_days = (game_day - last_day).days - 1
    hours = (start - last_dt).total_seconds() / 3600
    window7 = start - timedelta(days=7)
    window10 = start - timedelta(days=10)
    def ev_dt(e):
        d = datetime.fromisoformat(str(e["start"]).replace("Z", "+00:00")) if "T" in str(e["start"]) else tw_dt(e["start"])
        return d if d.tzinfo else d.replace(tzinfo=TW)
    def ev_tw_day(e):
        return tw_dt(e["start"]).date()
    games7 = sum(1 for e in prior if ev_dt(e) >= window7)
    games10 = sum(1 for e in prior if ev_dt(e) >= window10)
    # 五天三戰（含今日共 5 天內打第 3 場 -> 前 4 天已有 >= 2 場）
    prior_4d = sum(1 for e in prior if 1 <= (game_day - ev_tw_day(e)).days <= 4)
    # 七天四戰（含今日共 7 天內打第 4 場 -> 前 6 天已有 >= 3 場）
    prior_6d = sum(1 for e in prior if 1 <= (game_day - ev_tw_day(e)).days <= 6)
    cup_count = sum(1 for e in prior if e.get("cup"))
    return {
        "restDays": rest_days,
        "hoursSince": rnd(hours, 1),
        "backToBack": rest_days == 0,
        "gamesLast7": games7,
        "gamesLast10": games10,
        "threeInFive": prior_4d >= 2,
        "fourInSeven": prior_6d >= 3,
        "last": last,
        "cupIncluded": any(e.get("cup") for e in prior[-5:]),
        "cupCount": cup_count,
    }


def h2h_from_box(box, regulation_periods, season_fn):
    reg_a, reg_h = regulation_scores(box, regulation_periods)
    ot = box["periods"] > regulation_periods
    return {
        "id": box["id"],
        "start": box["start"],
        "taiwanDate": tw_date(box["start"]),
        "season": season_fn(box["start"]),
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
        "cup": box.get("cup") or False,
        "oldFormat": box.get("oldFormat") or False,
    }


def game_ats_outcome(g, team, lines_by_id):
    line = (lines_by_id or {}).get(str(g["id"]))
    if not line:
        return {"spreadResult": None, "totalResult": None}
    is_home = g["home"]["key"] == team
    mine = g["home"]["score"] if is_home else g["away"]["score"]
    opp = g["away"]["score"] if is_home else g["home"]["score"]
    sp_res = None
    sp = line.get("spread")
    if isinstance(sp, dict) and sp.get("home") is not None:
        team_sp = sp["home"] if is_home else -sp["home"]
        diff = mine + team_sp - opp
        sp_res = "過" if diff > 0 else "倒" if diff < 0 else "走"
    tot_res = None
    tot = line.get("total")
    if isinstance(tot, dict) and tot.get("line") is not None:
        total_pts = mine + opp
        tot_res = "大" if total_pts > tot["line"] else "小" if total_pts < tot["line"] else "走"
    return {"spreadResult": sp_res, "totalResult": tot_res}


def summarize_games_with_ats(games, team, lines_by_id):
    base = split_record(games, team)
    sp_over = sp_under = sp_push = 0
    t_over = t_under = t_push = 0
    for g in games:
        ats = game_ats_outcome(g, team, lines_by_id)
        if ats["spreadResult"] == "過":
            sp_over += 1
        elif ats["spreadResult"] == "倒":
            sp_under += 1
        elif ats["spreadResult"] == "走":
            sp_push += 1
        if ats["totalResult"] == "大":
            t_over += 1
        elif ats["totalResult"] == "小":
            t_under += 1
        elif ats["totalResult"] == "走":
            t_push += 1
    sp_n = sp_over + sp_under + sp_push
    t_n = t_over + t_under + t_push
    return {
        **base,
        "ats": {
            "spreadOver": sp_over,
            "spreadUnder": sp_under,
            "spreadPush": sp_push,
            "spreadCounted": sp_n,
            "totalOver": t_over,
            "totalUnder": t_under,
            "totalPush": t_push,
            "totalCounted": t_n,
        },
    }


def common_opponents(away_games, home_games, away_key, home_key, team_names, lines_by_id=None, before_rec=None):
    def by_opp(games, team):
        bag = defaultdict(list)
        for g in games:
            opp = g["home"]["key"] if g["away"]["key"] == team else g["away"]["key"]
            bag[opp].append(g)
        return bag
    a = by_opp(away_games, away_key)
    h = by_opp(home_games, home_key)
    shared = [opp for opp in (set(a) & set(h) - {away_key, home_key}) if opp in team_names]
    def latest_meeting(opp):
        dates = [g["start"] for g in (a.get(opp) or []) + (h.get(opp) or [])]
        return max(dates) if dates else ""
    shared.sort(key=latest_meeting, reverse=True)
    shared = shared[:5]
    rows = []
    all_away_shared = []
    all_home_shared = []
    for opp in shared:
        all_away_shared.extend(a[opp])
        all_home_shared.extend(h[opp])
        def summarize(games, team):
            wins = losses = 0
            scores = []
            ordered = sorted(games, key=lambda g: g["start"], reverse=True)
            for g in ordered:
                mine = g["away"]["score"] if g["away"]["key"] == team else g["home"]["score"]
                other = g["home"]["score"] if g["away"]["key"] == team else g["away"]["score"]
                wins += mine > other
                losses += mine < other
                ats = game_ats_outcome(g, team, lines_by_id)
                rec = (before_rec or {}).get((g["id"], opp))
                opp_rec_str = record_text(rec[0], rec[1]) if rec and (rec[0] + rec[1]) > 0 else None
                scores.append({
                    "taiwanDate": tw_date(g["start"]),
                    "side": "客場" if g["away"]["key"] == team else "主場",
                    "scored": mine,
                    "conceded": other,
                    "margin": mine - other,
                    "team": team_names.get(team),
                    "opp": team_names.get(opp),
                    "oppRecordBefore": opp_rec_str,
                    "result": "勝" if mine > other else "敗" if mine < other else "和",
                    "spreadResult": ats["spreadResult"],
                    "totalResult": ats["totalResult"],
                })
            return {"record": record_text(wins, losses), "games": scores}
        rows.append({
            "oppKey": opp,
            "oppName": team_names[opp],
            "awayTeam": summarize(a[opp], away_key),
            "homeTeam": summarize(h[opp], home_key),
        })
    summary = {
        "opponentCount": len(rows),
        "away": summarize_games_with_ats(all_away_shared, away_key, lines_by_id),
        "home": summarize_games_with_ats(all_home_shared, home_key, lines_by_id),
    }
    return rows, summary


def records_before_game(all_boxes):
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


def vs_quality(games, team, records_before):
    above, below = [], []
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


TIER_LABELS = {"top": "前段強隊", "mid": "中段球隊", "bot": "後段球隊"}


def tiers_before_game(all_boxes):
    """依每場開打前的全聯盟勝率排名分三級（前1/3、中1/3、後1/3），避免拿今天排名回填。"""
    ordered = sorted(all_boxes, key=lambda g: g["start"])
    wins = defaultdict(int)
    losses = defaultdict(int)
    net = defaultdict(int)
    out = {}

    def snapshot_tiers():
        ranked = []
        for t in set(wins) | set(losses):
            gp = wins[t] + losses[t]
            if gp >= 3:
                ranked.append((wins[t] / gp, net[t] / gp, t))
        if len(ranked) < 6:
            return {}
        ranked.sort(key=lambda x: (x[0], x[1]), reverse=True)
        n = len(ranked)
        c1 = n // 3
        c2 = (2 * n) // 3
        tiers = {}
        for i, (_, _, t) in enumerate(ranked):
            tiers[t] = "top" if i < c1 else "mid" if i < c2 else "bot"
        return tiers

    for g in ordered:
        cur = snapshot_tiers()
        ak, hk = g["away"]["key"], g["home"]["key"]
        if ak in cur:
            out[(g["id"], ak)] = cur[ak]
        if hk in cur:
            out[(g["id"], hk)] = cur[hk]
        asc, hsc = g["away"]["score"], g["home"]["score"]
        net[ak] += asc - hsc
        net[hk] += hsc - asc
        if asc > hsc:
            wins[ak] += 1
            losses[hk] += 1
        elif hsc > asc:
            wins[hk] += 1
            losses[ak] += 1
    current_tiers = snapshot_tiers()
    return out, current_tiers


def same_tier_opponents(games, team, opp_current_tier, tiers_before, lines_by_id, side_filter=None):
    buckets = {"top": [], "mid": [], "bot": []}
    for g in games:
        if side_filter == "主場" and g["home"]["key"] != team:
            continue
        if side_filter == "客場" and g["away"]["key"] != team:
            continue
        opp = g["home"]["key"] if g["away"]["key"] == team else g["away"]["key"]
        tier = tiers_before.get((g["id"], opp))
        if tier in buckets:
            buckets[tier].append(g)
    by_tier = {k: summarize_games_with_ats(v, team, lines_by_id) for k, v in buckets.items()}
    return {
        "side": side_filter,
        "todayOppTier": opp_current_tier,
        "todayOppTierLabel": TIER_LABELS.get(opp_current_tier) if opp_current_tier else None,
        "vsTodayTier": by_tier.get(opp_current_tier) if opp_current_tier else None,
        "byTier": by_tier,
    }


REST_BUCKET_LABELS = {
    "b2b": "背靠背（休 0 天）",
    "rest1": "休 1 天",
    "rest2": "休 2 天",
    "rest3plus": "休 3 天以上",
}


def rest_bucket_for_days(days):
    if days is None:
        return None
    if days <= 0:
        return "b2b"
    if days == 1:
        return "rest1"
    if days == 2:
        return "rest2"
    return "rest3plus"


def same_rest_profile(games, sched, team, today_rest_days, today_side, today_streak, lines_by_id):
    ordered = sorted(games, key=lambda g: g["start"])
    buckets = {"b2b": [], "rest1": [], "rest2": [], "rest3plus": []}
    road_streak_games = []
    prev_day = None
    cur_road_streak = 0
    for g in ordered:
        day = tw_dt(g["start"]).date()
        is_away = g["away"]["key"] == team
        if is_away:
            cur_road_streak += 1
        else:
            cur_road_streak = 0
        if prev_day is not None:
            rd = (day - prev_day).days - 1
            b = rest_bucket_for_days(rd)
            if b in buckets:
                buckets[b].append(g)
        if is_away and cur_road_streak >= 2:
            road_streak_games.append(g)
        prev_day = day
    by_bucket = {k: summarize_games_with_ats(v, team, lines_by_id) for k, v in buckets.items()}
    today_b = rest_bucket_for_days(today_rest_days)
    return {
        "todayBucket": today_b,
        "todayBucketLabel": REST_BUCKET_LABELS.get(today_b) if today_b else None,
        "inTodayBucket": by_bucket.get(today_b) if today_b else None,
        "byBucket": by_bucket,
        "todayRoadStreak": today_streak if today_side == "客場" and today_streak and today_streak >= 2 else None,
        "roadStreakStats": summarize_games_with_ats(road_streak_games, team, lines_by_id) if road_streak_games else None,
    }


def referee_season_stats(season_boxes):
    by_ref = defaultdict(lambda: {"games": 0, "fouls": 0, "fta": 0})
    tot_games = tot_fouls = tot_fta = 0
    for g in season_boxes:
        if g.get("cupFinal"):
            continue
        try:
            fa = int(g["away"]["stats"].get("fouls") or 0)
            fh = int(g["home"]["stats"].get("fouls") or 0)
            _, fta_a = made_att(g["away"]["stats"].get("freeThrowsMade-freeThrowsAttempted") or "0-0")
            _, fta_h = made_att(g["home"]["stats"].get("freeThrowsMade-freeThrowsAttempted") or "0-0")
        except (ValueError, TypeError):
            continue
        if fa + fh == 0 and fta_a + fta_h == 0:
            continue
        tot_games += 1
        tot_fouls += fa + fh
        tot_fta += fta_a + fta_h
        for o in g.get("officials") or []:
            if not isinstance(o, dict):
                continue
            name = str(o.get("displayName") or o.get("fullName") or "").strip()
            if not name:
                continue
            by_ref[name]["games"] += 1
            by_ref[name]["fouls"] += fa + fh
            by_ref[name]["fta"] += fta_a + fta_h
    refs = {
        name: {
            "name": name,
            "games": d["games"],
            "avgTotalFouls": rnd(d["fouls"] / d["games"], 1),
            "avgTotalFta": rnd(d["fta"] / d["games"], 1),
        }
        for name, d in by_ref.items() if d["games"] > 0
    }
    league_ref = {
        "games": tot_games,
        "avgTotalFouls": rnd(tot_fouls / tot_games, 1) if tot_games else None,
        "avgTotalFta": rnd(tot_fta / tot_games, 1) if tot_games else None,
    }
    return refs, league_ref


def bench_points(games, team):
    bench = total = 0
    n = 0
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        if not g["players"][side]:
            continue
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


def starter_change(games, team, name_fn):
    if len(games) < 2:
        return None
    def starters(g):
        side = "away" if g["away"]["key"] == team else "home"
        return [p for p in g["players"][side] if p["starter"] and p["minutes"]]
    prev, last = starters(games[-2]), starters(games[-1])
    prev_ids = {p["id"] for p in prev}
    last_ids = {p["id"] for p in last}
    last_names = [n for n in (name_fn(p) for p in last) if n]
    entered = [n for n in (name_fn(p) for p in last if p["id"] not in prev_ids) if n]
    left = [n for n in (name_fn(p) for p in prev if p["id"] not in last_ids) if n]
    if not entered and not left:
        return {
            "changed": False,
            "text": "上一場先發與前一場相同",
            "lastStarters": last_names,
            "lastTaiwanDate": tw_date(games[-1]["start"]),
        }
    return {
        "changed": True,
        "entered": entered,
        "left": left,
        "lastStarters": last_names,
        "lastTaiwanDate": tw_date(games[-1]["start"]),
    }


def starter_replacements(games, team, name_fn):
    """主力先發缺陣時，誰接手先發、接手場數與平均上場時間。"""
    if len(games) < 5:
        return []
    start_counts = defaultdict(int)
    id_to_player = {}
    for g in games:
        side = "away" if g["away"]["key"] == team else "home"
        for p in g["players"][side]:
            if p.get("starter") and p.get("minutes"):
                start_counts[p["id"]] += 1
                id_to_player[p["id"]] = p
    if len(start_counts) < 5:
        return []
    regulars = [pid for pid, cnt in sorted(start_counts.items(), key=lambda x: x[1], reverse=True)[:5] if cnt >= 4]
    reg_set = set(regulars)
    out = []
    for pid in regulars:
        fill_stats = defaultdict(lambda: {"games": 0, "mins": 0.0, "pts": 0, "player": None})
        missed_games = 0
        for g in games:
            side = "away" if g["away"]["key"] == team else "home"
            roster = g["players"][side]
            if not roster:
                continue
            played = any(p["id"] == pid and not p.get("dnp") and p.get("minutes") for p in roster)
            if played:
                continue
            missed_games += 1
            for p in roster:
                if p.get("starter") and p.get("minutes") and p["id"] not in reg_set:
                    st = fill_stats[p["id"]]
                    st["games"] += 1
                    st["mins"] += float(p["minutes"] or 0)
                    st["pts"] += int(p.get("points") or 0)
                    st["player"] = p
        if not missed_games or not fill_stats:
            continue
        top_fill = sorted(fill_stats.values(), key=lambda x: (x["games"], x["mins"]), reverse=True)[:2]
        reg_name = readable_player_name(name_fn(id_to_player[pid]))
        if not reg_name:
            continue
        reps = []
        for f in top_fill:
            rn = readable_player_name(name_fn(f["player"]))
            if not rn:
                continue
            reps.append({
                "name": rn,
                "games": f["games"],
                "mpg": rnd(f["mins"] / f["games"], 1),
                "ppg": rnd(f["pts"] / f["games"], 1),
            })
        if reps:
            out.append({
                "absent": reg_name,
                "missedGames": missed_games,
                "replacements": reps,
            })
    out.sort(key=lambda x: x["missedGames"], reverse=True)
    return out[:3]


def season_label_nba(iso: str) -> str:
    dt = tw_dt(iso)
    year = dt.year if dt.month >= 8 else dt.year - 1
    return f"{year}-{str(year + 1)[2:]}"


def season_label_generic(iso: str) -> str:
    dt = tw_dt(iso)
    year = dt.year if dt.month >= 8 else dt.year - 1
    return f"{year}-{str(year + 1)[2:]}"


def injury_rows_espn(summary, team_keys, name_fn):
    rows = {k: [] for k in team_keys}
    stamp = None
    for block in summary.get("injuries") or []:
        team = block.get("team") or {}
        key = canon_nba(team.get("abbreviation") or "") or str(team.get("id") or "")
        if key not in rows:
            # try id
            key = str(team.get("id") or "")
        if key not in rows:
            continue
        for item in block.get("injuries") or []:
            ath = item.get("athlete") or {}
            zh = name_fn(str(ath.get("id") or ""), ath.get("displayName") or "")
            if not zh or has_latin(zh):
                continue
            status_en = ((item.get("status") or "") + " " + ((item.get("type") or {}).get("description") or "")).lower()
            if "out" in status_en:
                status = "缺陣"
            elif "day" in status_en or "question" in status_en or "gtd" in status_en:
                status = "出賽待定"
            elif "doubt" in status_en:
                status = "出賽機率低"
            elif "prob" in status_en:
                status = "可能出賽"
            else:
                status = "出賽待定"
            rows[key].append({"name": readable_player_name(zh), "status": status, "updated": item.get("date")})
            updated = item.get("date")
            if updated and (stamp is None or tw_dt(updated) >= tw_dt(stamp)):
                stamp = updated
    return rows, stamp


def margin_distribution(games, key):
    buckets = {
        "win1to5": 0, "win6to10": 0, "win11plus": 0,
        "loss1to5": 0, "loss6to10": 0, "loss11plus": 0,
    }
    for g in games:
        mine = g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]
        opp = g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"]
        diff = abs(mine - opp)
        if mine == opp:
            continue
        side = "win" if mine > opp else "loss"
        if diff <= 5:
            buckets[f"{side}1to5"] += 1
        elif diff <= 10:
            buckets[f"{side}6to10"] += 1
        else:
            buckets[f"{side}11plus"] += 1
    return buckets


def current_season_games(games, start):
    season = season_label_generic(start)
    return [g for g in games if season_label_generic(g["start"]) == season and not g.get("cupFinal")]


def pack_team(key, games, sched, start, this_side, team_name, badge, name_fn, lines_by_id, regulation_periods, team_names):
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

    def avg_margin(rows):
        vals = []
        for g in rows:
            mine = g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]
            opp = g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"]
            vals.append(abs(mine - opp))
        return rnd(mean(vals), 1)

    poss = [game_possessions(g) for g in games]
    pts, opp_pts = [], []
    for g in games:
        mine = g["home"] if g["home"]["key"] == key else g["away"]
        opp = g["away"] if g["home"]["key"] == key else g["home"]
        pts.append(mine["score"])
        opp_pts.append(opp["score"])
    pace = rnd(mean(poss), 1)
    total_poss = sum(p for p in poss if p)
    ortg = rnd(100 * sum(pts) / total_poss, 1) if total_poss else None
    drtg = rnd(100 * sum(opp_pts) / total_poss, 1) if total_poss else None
    players = player_season(games, key, name_fn)
    top = players[:7]
    rest = rest_info(sched, start, key)
    last_game = games[-1] if games else None
    last_side = last_opp = last_ot = last_loc = None
    if last_game:
        last_side = "主場" if last_game["home"]["key"] == key else "客場"
        last_opp_key = last_game["away"]["key"] if last_game["home"]["key"] == key else last_game["home"]["key"]
        last_opp = team_names.get(last_opp_key)
        last_ot = last_game["periods"] > regulation_periods
        raw_city = last_game.get("city")
        last_loc = NBA_CITY.get(last_game["home"]["key"]) or raw_city
    streak_side = None
    streak = 0
    for ev in reversed([e for e in sched if e.get("completed")]):
        side = "主場" if ev["home"] == key else "客場"
        if streak_side is None:
            streak_side = side
            streak = 1
        elif side == streak_side:
            streak += 1
        else:
            break
    consec = streak + 1 if streak_side == this_side else 1
    recent_scores = []
    for g in last5:
        mine = g["home"]["score"] if g["home"]["key"] == key else g["away"]["score"]
        opp = g["away"]["score"] if g["home"]["key"] == key else g["home"]["score"]
        opp_key = g["away"]["key"] if g["home"]["key"] == key else g["home"]["key"]
        recent_scores.append({
            "id": g["id"],
            "oppKey": opp_key,
            "taiwanDate": tw_date(g["start"]),
            "side": "主場" if g["home"]["key"] == key else "客場",
            "opp": team_names.get(opp_key),
            "scored": mine,
            "conceded": opp,
            "overtime": g["periods"] > regulation_periods,
            "result": "勝" if mine > opp else "敗",
        })
    recent_missed = []
    for p in players:
        missed = 0
        for log in as_list(p.get("logs"))[-3:]:
            if not log.get("played"):
                missed += 1
        if missed and p["games"] >= 5:
            recent_missed.append(p["name"])
    return {
        "key": key,
        "name": team_name,
        "badge": badge,
        "season": season,
        "home": split_record(home_games, key),
        "away": split_record(away_games, key),
        "sameVenue": split_record(away_games if this_side == "客場" else home_games, key),
        "sameVenueLabel": this_side,
        "last5": split_record(last5, key),
        "last10": split_record(last10, key),
        "prev5": split_record(prev5, key) if prev5 else None,
        "recentScores": recent_scores,
        "winMargin": avg_margin(wins),
        "lossMargin": avg_margin(losses),
        "marginDist": margin_distribution(games, key),
        "pace": pace,
        "ortg": ortg,
        "drtg": drtg,
        "netRtg": rnd((ortg - drtg), 1) if ortg is not None and drtg is not None else None,
        "factors": accumulate_factors(games, key),
        "quarters": quarter_avgs(games, key, regulation_periods),
        "last10Quarters": quarter_avgs(last10, key, regulation_periods),
        "players": [{
            "name": readable_player_name(p["name"]), "games": p["games"], "starts": p["starts"],
            "mpg": p["mpg"], "ppg": p["ppg"], "rpg": p["rpg"], "apg": p["apg"],
            "tpm": p.get("tpmAvg"),
            "last3Minutes": p["last3Minutes"], "lastGameMinutes": p["lastGameMinutes"],
            "last3Fga": p["last3Fga"], "prev3Fga": p["prev3Fga"],
        } for p in top],
        "recentMissed": [readable_player_name(n) for n in recent_missed[:5]],
        "bench": bench_points(games, key),
        "starters": starter_change(games, key, name_fn),
        "rest": {
            "restDays": rest["restDays"] if rest else None,
            "hoursSince": rest["hoursSince"] if rest else None,
            "backToBack": rest["backToBack"] if rest else None,
            "gamesLast7": rest["gamesLast7"] if rest else None,
            "gamesLast10": rest["gamesLast10"] if rest else None,
            "threeInFive": rest.get("threeInFive", False) if rest else False,
            "fourInSeven": rest.get("fourInSeven", False) if rest else False,
            "lastTaiwanDate": tw_date(rest["last"]["start"]) if rest else None,
            "lastSide": last_side,
            "lastOpp": last_opp,
            "lastOvertime": last_ot,
            "lastCity": last_loc,
            "lastHomeKey": last_game["home"]["key"] if last_game else None,
            "thisSide": this_side,
            "venueStreak": consec,
            "cupSeen": rest["cupIncluded"] if rest else False,
            "cupCount": rest.get("cupCount", 0) if rest else 0,
        } if rest else None,
        "distinctLast5": len({(g["away"]["key"] if g["home"]["key"] == key else g["home"]["key"]) for g in last5}),
        "ats": ats_line(games, key, lines_by_id, 10) if lines_by_id else None,
        "injuries": [],
        "playersAvailable": bool(top),
        "scheduleSeasonGames": sum(
            1 for e in sched
            if e.get("completed") and str(e.get("start")) < str(start) and not e.get("cupFinal")
        ),
    }


def snapshot_for_game(meta, boxes_by_id, team_games, team_sched, team_names, lines_by_id, line_now, league_avg, injuries, injury_stamp, name_fn, extra_notes):
    start = meta["start"]
    away_key, home_key = meta["awayKey"], meta["homeKey"]
    regulation = 2 if meta["leagueId"] == "ncaam" else 4
    before = lambda rows: [g for g in rows if g["start"] < start]
    season_only = lambda rows: current_season_games(before(rows), start)
    away_games = season_only(team_games.get(away_key) or [])
    home_games = season_only(team_games.get(home_key) or [])
    h2h_pool = list(team_games.get(away_key) or []) + list(meta.get("h2hBoxes") or [])
    h2h_boxes = [g for g in h2h_pool if {g["away"]["key"], g["home"]["key"]} == {away_key, home_key} and g["start"] < start]
    seen = set()
    uniq = []
    for g in h2h_boxes:
        if g["id"] in seen:
            continue
        seen.add(g["id"])
        uniq.append(g)
    h2h_boxes = sorted(uniq, key=lambda g: g["start"], reverse=True)
    h2h = [h2h_from_box(g, regulation, season_label_generic) for g in h2h_boxes]
    away_sched = current_season_games(team_sched.get(away_key) or [], start)
    home_sched = current_season_games(team_sched.get(home_key) or [], start)
    away = pack_team(away_key, away_games, away_sched, start, "客場", team_names[away_key], meta.get("awayBadge"), name_fn, lines_by_id, regulation, team_names)
    home = pack_team(home_key, home_games, home_sched, start, "主場", team_names[home_key], meta.get("homeBadge"), name_fn, lines_by_id, regulation, team_names)
    season_boxes = [g for g in boxes_by_id.values() if season_label_generic(g["start"]) == season_label_generic(start)]
    before_rec = records_before_game(season_boxes)
    tiers_before, current_tiers = tiers_before_game([g for g in season_boxes if g["start"] < start])
    away["quality"] = vs_quality(away_games, away_key, before_rec)
    home["quality"] = vs_quality(home_games, home_key, before_rec)
    away["sameTier"] = same_tier_opponents(away_games, away_key, current_tiers.get(home_key), tiers_before, lines_by_id)
    home["sameTier"] = same_tier_opponents(home_games, home_key, current_tiers.get(away_key), tiers_before, lines_by_id)
    away["venueTierCross"] = same_tier_opponents(away_games, away_key, current_tiers.get(home_key), tiers_before, lines_by_id, side_filter="客場")
    home["venueTierCross"] = same_tier_opponents(home_games, home_key, current_tiers.get(away_key), tiers_before, lines_by_id, side_filter="主場")
    away["sameRest"] = same_rest_profile(
        away_games, away_sched, away_key,
        away["rest"]["restDays"] if away.get("rest") else None,
        "客場", away["rest"]["venueStreak"] if away.get("rest") else None, lines_by_id,
    )
    home["sameRest"] = same_rest_profile(
        home_games, home_sched, home_key,
        home["rest"]["restDays"] if home.get("rest") else None,
        "主場", home["rest"]["venueStreak"] if home.get("rest") else None, lines_by_id,
    )
    away["starterReplacements"] = starter_replacements(away_games, away_key, name_fn)
    home["starterReplacements"] = starter_replacements(home_games, home_key, name_fn)
    for pack in (away, home):
        for r in pack.get("recentScores") or []:
            rec = before_rec.get((r.get("id"), r.get("oppKey")))
            if rec and (rec[0] + rec[1]) > 0:
                r["oppRecordBefore"] = record_text(rec[0], rec[1])
            r.pop("id", None)
            r.pop("oppKey", None)
        if meta["leagueId"] == "nba" and pack.get("rest"):
            tm = nba_travel_meta(pack["rest"].pop("lastHomeKey", None), home_key)
            pack["rest"].update(tm)
        elif pack.get("rest"):
            pack["rest"].pop("lastHomeKey", None)
    common_rows, common_summary = common_opponents(away_games, home_games, away_key, home_key, team_names, lines_by_id=lines_by_id, before_rec=before_rec)
    ref_obj = dict(meta.get("referee") or {"status": "待公布", "crew": []})
    if meta["leagueId"] == "nba":
        ref_map, league_ref = referee_season_stats([g for g in season_boxes if g["start"] < start])
        ref_obj["leagueAvgFouls"] = league_ref.get("avgTotalFouls")
        ref_obj["leagueAvgFta"] = league_ref.get("avgTotalFta")
        ref_obj["leagueGames"] = league_ref.get("games")
        ref_obj["crewStats"] = [ref_map[c] for c in (ref_obj.get("crew") or []) if c in ref_map]
    for pack, games, key in ((away, away_games, away_key), (home, home_games, home_key)):
        players = player_season(games, key, name_fn)
        if players:
            scorer = max(players, key=lambda p: (p["ppg"], p["minutes"]))
            pack["scoreLead"] = readable_player_name(scorer["name"])
            pack["scoreLeadWithWithout"] = with_without(games, key, scorer["id"])
        pack["injuries"] = [
            {**row, "name": readable_player_name(row.get("name"))}
            for row in (injuries.get(key) or [])
        ]
        official = (meta.get("officialSeasonGames") or {}).get(key)
        pack["officialSeasonGames"] = official
        pack["priorSeasonH2hGames"] = sum(
            1 for g in h2h_boxes
            if season_label_generic(g["start"]) != season_label_generic(start)
            and key in (g["away"]["key"], g["home"]["key"])
        )
    h2h_same = [g for g in h2h if not g.get("oldFormat")]
    scoreboard = {key: meta[key] for key in ("start", "status", "awayScore", "homeScore", "period", "clock") if key in meta}
    box = boxes_by_id.get(meta["id"]) if meta.get("status") == "已結束" else None
    if box:
        for side in ("away", "home"):
            scoreboard[side + "Score"] = box[side]["score"]
        away_periods, home_periods = box["away"]["periods"], box["home"]["periods"]
        scoreboard["periodScores"] = [
            {"period": period, "away": a, "home": h}
            for period, (a, h) in enumerate(zip(away_periods, home_periods), 1)
        ]
    payload = {
        "schema": 2,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "game": {
            "id": meta["id"],
            "leagueId": meta["leagueId"],
            "league": meta["league"],
            "season": meta.get("season") or season_label_generic(start),
            "format": meta["format"],
            "taiwanTime": tw_time(start),
            "taiwanDate": tw_date(start),
            "venue": meta.get("venue"),
            "city": meta.get("city"),
            "status": meta.get("status"),
            "scoreboard": scoreboard,
            "away": {"key": away_key, "name": team_names[away_key], "badge": away.get("badge")},
            "home": {"key": home_key, "name": team_names[home_key], "badge": home.get("badge")},
        },
        "compareHeader": {
            "away": f"{team_names[away_key]}（客）",
            "home": f"{team_names[home_key]}（主）",
        },
        "atsCopy": {"cover": "過", "miss": "倒", "push": "走"},
        "lines": {
            "international": line_now or {"status": "暫無資料"},
            "taiwan": {"status": "待公布"},
        },
        "h2h": h2h,
        "h2hAverageTotal": rnd(mean([g["total"] for g in h2h_same]), 1) if h2h_same else None,
        "h2hAverageCount": len(h2h_same),
        "away": away,
        "home": home,
        "commonOpponents": common_rows,
        "commonOpponentsSummary": common_summary,
        "leagueAverage": league_avg,
        "leagueAverageNote": "聯盟平均",
        "referee": ref_obj,
        "injuryUpdated": tw_time(injury_stamp) if injury_stamp else None,
        "missingNotes": extra_notes,
        "notes": {
            "estimated": "進攻節奏快慢由單場技術統計估算，兩隊同一算法。",
            "noPrediction": "本頁只整理已發生的數據，不含預測或投注建議。",
        },
    }
    return payload


def map_pool(items, fn, workers=WORKERS):
    out = {}
    if not items:
        return out
    blocked = Event()

    def run(item):
        if blocked.is_set():
            return None
        try:
            return fn(item)
        except SourceBlocked:
            blocked.set()
            raise

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = {pool.submit(run, item): idx for idx, item in enumerate(items)}
        for fut in as_completed(futs):
            idx = futs[fut]
            try:
                out[idx] = fut.result()
            except Exception:
                for pending in futs:
                    pending.cancel()
                # Await requests already in flight; a block takes precedence over a transient failure.
                for pending in futs:
                    if not pending.cancelled() and isinstance(pending.exception(), SourceBlocked):
                        raise pending.exception()
                raise
    return out


def espn_scoreboard(path, date, extra=""):
    dest = CACHE / "espn" / f"{path.replace('/', '-')}-{date}{extra.replace('&', '_')}.json"
    return fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/{path}/scoreboard?dates={date}{extra}", dest)


def espn_score_fields(event, comp, sides):
    game_status = comp.get("status") or event.get("status") or {}
    status = game_status.get("type") or {}
    state = "已結束" if status.get("completed") else "進行中" if status.get("state") == "in" else "未開賽"
    result = {"status": state}
    if state != "未開賽":
        result.update({
            "awayScore": sides["away"].get("score"),
            "homeScore": sides["home"].get("score"),
            "period": game_status.get("period"),
            "clock": game_status.get("displayClock") or "",
        })
    return result


def collect_nba(dates_tw):
    print("收集美國職籃")
    games = []
    for us_date in scoreboard_dates(dates_tw):
        payload = espn_scoreboard("basketball/nba", us_date)
        remember_scoreboard("basketball/nba", payload)
        for ev in payload.get("events") or []:
            start = ev.get("date")
            if tw_date(start) not in dates_tw:
                continue
            comp = (ev.get("competitions") or [{}])[0]
            sides = {c.get("homeAway"): c for c in comp.get("competitors") or []}
            if "away" not in sides or "home" not in sides:
                continue
            games.append({
                "id": str(ev["id"]),
                "start": start,
                "awayKey": canon_nba(sides["away"]["team"]["abbreviation"]),
                "homeKey": canon_nba(sides["home"]["team"]["abbreviation"]),
                "awayEspn": str(sides["away"]["team"]["id"]),
                "homeEspn": str(sides["home"]["team"]["id"]),
                **espn_score_fields(ev, comp, sides),
                "venue": ((comp.get("venue") or {}).get("fullName")),
                "city": NBA_CITY.get(canon_nba(sides["home"]["team"]["abbreviation"])),
            })
    return games


def collect_ncaa(dates_tw):
    print("收集美國大學男籃")
    games = []
    teams = {}
    for us_date in scoreboard_dates(dates_tw):
        payload = espn_scoreboard("basketball/mens-college-basketball", us_date, "&groups=50&limit=300")
        remember_scoreboard("basketball/mens-college-basketball", payload)
        for ev in payload.get("events") or []:
            start = ev.get("date")
            if tw_date(start) not in dates_tw:
                continue
            comp = (ev.get("competitions") or [{}])[0]
            sides = {c.get("homeAway"): c for c in comp.get("competitors") or []}
            if "away" not in sides or "home" not in sides:
                continue
            away_t, home_t = sides["away"]["team"], sides["home"]["team"]
            teams[str(away_t["id"])] = away_t
            teams[str(home_t["id"])] = home_t
            games.append({
                "id": str(ev["id"]),
                "start": start,
                "awayKey": str(away_t["id"]),
                "homeKey": str(home_t["id"]),
                **espn_score_fields(ev, comp, sides),
                "venue": ((comp.get("venue") or {}).get("fullName")),
                "city": ((comp.get("venue") or {}).get("address") or {}).get("city"),
            })
    return games, teams


def parse_espn_schedule(payload, team_key, key_fn):
    rows = []
    for ev in payload.get("events") or []:
        comp = (ev.get("competitions") or [{}])[0]
        status = (comp.get("status") or {}).get("type") or {}
        sides = {c.get("homeAway"): c for c in comp.get("competitors") or []}
        if "away" not in sides or "home" not in sides:
            continue
        away = key_fn(sides["away"]["team"])
        home = key_fn(sides["home"]["team"])
        notes = comp.get("notes") or ev.get("notes") or []
        headline = " ".join(n.get("headline") or "" for n in notes)
        comp_type = comp.get("type") or {}
        cup_final = (
            (comp_type.get("abbreviation") == "CC")
            or (comp_type.get("slug") == "commissioners-cup")
            or ("Championship" in headline and "Cup" in headline)
        )
        rows.append({
            "id": str(ev.get("id")),
            "start": ev.get("date") or comp.get("date"),
            "away": away,
            "home": home,
            "completed": bool(status.get("completed")),
            "teamSide": "away" if away == team_key else "home" if home == team_key else None,
            "cupFinal": cup_final,
        })
    rows.sort(key=lambda r: r["start"])
    return rows



def ncaa_poll_badges() -> dict:
    """ESPN 教練票選前 25。抓不到就留空，不寫成沒有排名。"""
    try:
        payload = slow_fetch_json(
            "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/rankings",
            CACHE / "espn" / "ncaa-rankings.json",
            "ncaa-rankings",
        )
    except Exception as err:
        print("  NCAA 排名失敗", err)
        return {}
    badges = {}
    for poll in payload.get("rankings") or []:
        name = str(poll.get("name") or "")
        if "Coach" not in name and "教練" not in name:
            continue
        for row in poll.get("ranks") or []:
            team_id = str((row.get("team") or {}).get("id") or "")
            rank = row.get("current")
            if team_id and isinstance(rank, int):
                badges[team_id] = f"教練票選第 {rank}"
        if badges:
            break
    return badges

CURRENT_SCHED_MAX_AGE = float(os.environ.get("BBALL_V2_SCHED_MAX_AGE", 3 * 86400))
SLOW_MAX_AGE = float(os.environ.get("BBALL_V2_SLOW_MAX_AGE", 6 * 3600))
scoreboard_events: dict[str, dict] = defaultdict(dict)


def remember_scoreboard(path: str, payload) -> None:
    for ev in (payload or {}).get("events") or []:
        if isinstance(ev, dict) and ev.get("id"):
            scoreboard_events[path][str(ev["id"])] = ev


def overlay_scoreboard(schedule, events: dict, fetched_at: float):
    """用本輪記分板更新已保存的本季球隊賽程：同一場以記分板為準，保存後才出現的新場次補進去。"""
    if not isinstance(schedule, dict) or not events:
        return schedule
    rows = list(schedule.get("events") or [])
    index = {str(ev.get("id")): i for i, ev in enumerate(rows) if isinstance(ev, dict)}
    team_id = str(as_dict(schedule.get("team")).get("id") or "")
    changed = False
    for gid, ev in events.items():
        comp = (ev.get("competitions") or [{}])[0]
        ids = {str(as_dict(c.get("team")).get("id") or c.get("id") or "") for c in comp.get("competitors") or []}
        if gid in index:
            rows[index[gid]] = ev
            changed = True
        elif team_id and team_id in ids:
            start = ev.get("date") or comp.get("date")
            try:
                stamp = datetime.fromisoformat(str(start).replace("Z", "+00:00")).timestamp()
            except ValueError:
                continue
            if stamp >= fetched_at - 86400:
                rows.append(ev)
                changed = True
    if not changed:
        return schedule
    return {**schedule, "events": rows}


def unresolved_scoreboard_dates(schedule, events: dict, fetched_at: float, now: float = None) -> set[str]:
    """保存時尚未結束、後來離開記分板視窗的比賽：回傳需要補抓的美國日期。"""
    out = set()
    if not isinstance(schedule, dict):
        return out
    now = time.time() if now is None else now
    for ev in schedule.get("events") or []:
        if not isinstance(ev, dict) or str(ev.get("id")) in events:
            continue
        comp = (ev.get("competitions") or [{}])[0]
        st = ((comp.get("status") or ev.get("status") or {}).get("type") or {})
        if st.get("completed") or st.get("name") in (
            "STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_CANCELLED", "STATUS_ABANDONED"
        ):
            continue
        try:
            start = datetime.fromisoformat(str(ev.get("date") or comp.get("date")).replace("Z", "+00:00"))
            stamp = start.timestamp()
        except (ValueError, TypeError):
            continue
        # 只處理保存前不久或保存後才開打的比賽。
        if fetched_at - 86400 <= stamp and stamp + 4 * 3600 <= now:
            from zoneinfo import ZoneInfo
            out.add(start.astimezone(ZoneInfo("America/New_York")).strftime("%Y%m%d"))
    return out


def slow_fetch_json(url: str, dest: Path, key: str, max_age: float = None):
    """積分榜、排名、球隊清單等慢變資料：保存時間內沿用，不重新抓。"""
    store = espn_persist.basketball_dir()
    if not dest.exists():
        saved = espn_persist.load(store, key, SLOW_MAX_AGE if max_age is None else max_age)
        if saved is not None:
            FETCH_STATS["espnCacheHits"] += 1
            return saved[0]
    payload = fetch_json(url, dest)
    espn_persist.save(store, key, payload)
    return payload


def build_espn_league(league, games, key_fn, team_namer, espn_path, seasons, player_namer, lines_by_id, daily_lines, standings_badges, league_avg, standings_games=None, team_details=None):
    standings_games = standings_games or {}
    if not games:
        return []
    team_ids = {}
    # schedules
    sched_jobs = []
    for g in games:
        team_ids[g["awayKey"]] = g.get("awayEspn") or g["awayKey"]
        team_ids[g["homeKey"]] = g.get("homeEspn") or g["homeKey"]
    for key, espn_id in team_ids.items():
        for season in seasons:
            sched_jobs.append((key, espn_id, season))

    current_season = seasons[-1]
    # 補抓已離開今天前後視窗的比賽日期；每個聯賽、每個日期只抓一次記分板。
    store0 = espn_persist.basketball_dir()
    if store0 is not None:
        missing_dates = set()
        known = scoreboard_events.get(espn_path) or {}
        for _, espn_id, season in sched_jobs:
            if season != current_season:
                continue
            dest = CACHE / "espn" / espn_path.replace("/", "-") / f"sched-{espn_id}-{season}.json"
            if dest.exists():
                continue
            pkey = f"{espn_path.replace('/', '-')}/sched-{espn_id}-{season}"
            before_hits = espn_persist.STATS["persistHits"]
            saved = espn_persist.load(store0, pkey, None)
            espn_persist.STATS["persistHits"] = before_hits
            if saved is not None:
                missing_dates.update(unresolved_scoreboard_dates(saved[0], known, saved[1]))
        extra = "&groups=50&limit=300" if espn_path.endswith("mens-college-basketball") else ""
        for day in sorted(missing_dates):
            try:
                remember_scoreboard(espn_path, espn_scoreboard(espn_path, day, extra))
            except Exception as err:
                print(f"  {league['name']} 補抓 {day} 記分板失敗", err, flush=True)

    def fetch_sched(job):
        key, espn_id, season = job
        dest = CACHE / "espn" / espn_path.replace("/", "-") / f"sched-{espn_id}-{season}.json"
        url = f"https://site.api.espn.com/apis/site/v2/sports/{espn_path}/teams/{espn_id}/schedule?season={season}"
        store = espn_persist.basketball_dir()
        pkey = f"{espn_path.replace('/', '-')}/sched-{espn_id}-{season}"
        # 已結束球季的賽程不再變動；本季賽程保存一段時間，期間用本輪記分板更新完賽狀態。
        max_age = None if season < current_season else CURRENT_SCHED_MAX_AGE
        saved = None if dest.exists() else espn_persist.load_schedule("basketball", store, pkey, max_age)
        if saved is not None:
            payload = saved[0]
            if season == current_season:
                updated = overlay_scoreboard(payload, scoreboard_events.get(espn_path) or {}, saved[1])
                if updated is not payload and updated != payload:
                    # 累積保存新賽果，離開顯示日期窗後仍保留；不延長原本的到期時間。
                    espn_persist.save(store, pkey, updated, fetched_at=saved[1])
                payload = updated
        else:
            payload = fetch_json(url, dest)
            espn_persist.save(store, pkey, payload)
        return parse_espn_schedule(payload, key, key_fn)

    sched_map = defaultdict(list)
    started = time.monotonic()
    fetched = map_pool(sched_jobs, fetch_sched)
    print(f"  {league['name']} 球隊賽程 {len(sched_jobs)} 份，耗時 {time.monotonic() - started:.1f} 秒")
    need_boxes = set()
    current_ids = set()
    cup_final_ids = set()
    h2h_ids = defaultdict(set)
    wanted_pairs = {frozenset((g["awayKey"], g["homeKey"])) for g in games}
    for idx, rows in fetched.items():
        if not rows:
            continue
        key, espn_id, season = sched_jobs[idx]
        if season == current_season:
            sched_map[key].extend(rows)
        for ev in rows:
            if ev.get("cupFinal"):
                cup_final_ids.add(ev["id"])
            if not ev["completed"]:
                continue
            if season == current_season:
                need_boxes.add(ev["id"])
                current_ids.add(ev["id"])
            if frozenset((ev["away"], ev["home"])) in wanted_pairs:
                need_boxes.add(ev["id"])
                h2h_ids[frozenset((ev["away"], ev["home"]))].add(ev["id"])

    def fetch_summary(gid, completed=False):
        folder = espn_path.replace("/", "-")
        final = FINAL_BOX_CACHE / folder / f"{gid}.json.gz"
        cached = read_final_box(final) if completed else None
        if cached is not None:
            return cached
        dest = CACHE / "espn" / folder / "boxes" / f"{gid}.json"
        summary = fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/{espn_path}/summary?event={gid}", dest)
        header = (summary.get("header", {}).get("competitions") or [{}])[0]
        boxscore = as_dict(summary.get("boxscore"))
        box_teams = as_list(boxscore.get("teams"))
        box_players = as_list(boxscore.get("players"))
        if (completed and header.get("status", {}).get("type", {}).get("completed")
                and len(box_teams) == len(box_players) == 2
                and all(row.get("statistics") for row in [*box_teams, *box_players])):
            write_final_box(final, summary)
        return summary

    print(f"  {league['name']} 場次 {len(games)} 盒資料 {len(need_boxes)}")
    started = time.monotonic()
    box_ids = sorted(need_boxes)
    boxes = {box_ids[idx]: box for idx, box in map_pool(
        box_ids, lambda gid: parse_espn_box(fetch_summary(gid, completed=True), key_fn)
    ).items() if box}
    print(f"  {league['name']} 已讀取盒資料 {len(boxes)}，耗時 {time.monotonic() - started:.1f} 秒")
    for gid, box in boxes.items():
        if gid in cup_final_ids:
            box["cupFinal"] = True
    team_games = defaultdict(list)
    for box in boxes.values():
        if box["id"] not in current_ids:
            continue
        if box.get("cupFinal"):
            continue
        team_games[box["away"]["key"]].append(box)
        team_games[box["home"]["key"]].append(box)
    for key in team_games:
        team_games[key].sort(key=lambda g: g["start"])

    team_names = {}
    for g in games:
        team_names[g["awayKey"]] = team_namer(g["awayKey"])
        team_names[g["homeKey"]] = team_namer(g["homeKey"])
    # names for opponents
    for box in boxes.values():
        for side in ("away", "home"):
            key = box[side]["key"]
            if key not in team_names:
                team = box[side]["team"]
                if team_details is not None and team.get("displayName"):
                    team_details.setdefault(key, team)
                team_names[key] = team_namer(key)

    started = time.monotonic()
    summaries = map_pool(games, lambda game: fetch_summary(game["id"], completed=game.get("status") == "已結束"))
    print(f"  {league['name']} 今日明日盒資料 {len(summaries)} 份，耗時 {time.monotonic() - started:.1f} 秒")
    out = []
    for idx, g in enumerate(games):
        summary = summaries[idx]
        injuries, stamp = ({}, None)
        if summary and league["id"] == "nba":
            injuries, stamp = injury_rows_espn(summary, [g["awayKey"], g["homeKey"]], lambda pid, eng: names().player(pid, eng))
        line_now = daily_lines.get(g["id"])
        h2h_boxes = [boxes[i] for i in h2h_ids[frozenset((g["awayKey"], g["homeKey"]))] if i in boxes]
        meta = {
            **g,
            "leagueId": league["id"],
            "league": league["name"],
            "format": league["format"],
            "awayBadge": standings_badges.get(g["awayKey"]),
            "homeBadge": standings_badges.get(g["homeKey"]),
            "h2hBoxes": h2h_boxes,
            "officialSeasonGames": standings_games,
            "referee": {
                "status": "已公布" if summary and ((summary.get("gameInfo") or {}).get("officials")) else "待公布",
                "crew": [
                    str(o.get("displayName") or o.get("fullName") or "").strip()
                    for o in ((summary.get("gameInfo") or {}).get("officials") or [])
                    if isinstance(o, dict) and str(o.get("displayName") or o.get("fullName") or "").strip()
                ] if summary else [],
            },
        }
        notes = []
        if league["id"] == "ncaam":
            notes.append("本聯賽主力球員保留英文原名。")
            notes.append("本聯賽未提供該項公開統計：國際盤過盤底帳。")
        elif league["id"] != "nba":
            notes.append("本聯賽未提供完整中文球員譯名，主力球員區不列英文姓名。")
            notes.append("本聯賽未提供該項公開統計：國際盤過盤底帳。")
        computed_avg = league_avg
        if computed_avg is None and league["id"] == "nba":
            pace_vals = [
                p for b in boxes.values()
                if not b.get("cupFinal") and b.get("start") and b["start"] < g["start"]
                for p in (game_pace(b, 48),)
                if p is not None
            ]
            if pace_vals:
                computed_avg = {"pace": rnd(mean(pace_vals), 1)}
        snap = snapshot_for_game(
            meta, boxes, team_games, sched_map, team_names, lines_by_id, line_now,
            computed_avg, injuries, stamp, player_namer, notes,
        )
        out.append(snap)
    return out


def nba_standings():
    dest = CACHE / "espn" / "nba-standings.json"
    payload = slow_fetch_json("https://site.api.espn.com/apis/v2/sports/basketball/nba/standings", dest, "nba-standings")
    badges = {}
    games_played = {}
    records = {}
    for conf in payload.get("children") or []:
        conf_name = "東區" if "East" in (conf.get("name") or "") else "西區"
        entries = ((conf.get("standings") or {}).get("entries")) or []
        ranked = []
        for entry in entries:
            stats = {s.get("name"): s for s in entry.get("stats") or []}
            seed = as_dict(stats.get("playoffSeed")).get("value")
            abbr = canon_nba(as_dict(entry.get("team")).get("abbreviation"))
            wins = as_dict(stats.get("wins")).get("value")
            losses = as_dict(stats.get("losses")).get("value")
            if wins is not None and losses is not None:
                gp = int(float(wins)) + int(float(losses))
                games_played[abbr] = gp
                records[abbr] = {
                    "wins": int(float(wins)),
                    "losses": int(float(losses)),
                    "games": gp,
                    "record": f"{int(float(wins))}-{int(float(losses))}",
                }
            ranked.append((seed, abbr))
        ranked.sort(key=lambda x: (x[0] is None, x[0] or 99))
        for seed, abbr in ranked:
            if seed is not None:
                badges[abbr] = f"{conf_name}第 {int(seed)}"
    snapshot = {
        "source": "公開戰績表",
        "league": "美國職籃",
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "teams": records,
    }
    return badges, games_played, snapshot


def daily_nba_lines():
    lines = {}
    for day in window_dates():
        daily_path = DATA / "daily" / f"{day.replace('/', '-')}.json"
        if not daily_path.exists():
            continue
        daily = load_json(daily_path)
        for lg in daily.get("leagues") or []:
            if lg.get("id") != "nba":
                continue
            for g in lg.get("games") or []:
                intl = ((g.get("odds") or {}).get("international")) or {}
                if intl.get("spread") is not None or intl.get("total") is not None:
                    lines[str(g["id"])] = {"spreadHome": intl.get("spread"), "total": intl.get("total"), "source": "國際盤"}
    odds_hist = DATA / "odds-history" / "nba-2026.json"
    if odds_hist.exists():
        for row in load_json(odds_hist).get("games") or []:
            close = ((row.get("international") or {}).get("close")) or {}
            if close:
                lines[str(row["id"])] = {"spreadHome": close.get("spread"), "total": close.get("total"), "source": "國際盤"}
    return lines


def nba_cover_lines():
    path = DATA / "cover-rates" / "nba-games.json"
    out = {}
    if not path.exists():
        return out
    for row in load_json(path).get("games") or []:
        out[str(row["id"])] = {"spread": row.get("spread"), "total": row.get("total")}
    return out


def collect_euroleague(dates_tw):
    print("收集歐洲籃球聯賽")
    games = []
    seasons = {}
    for season in ("E2024", "E2025", "E2026"):
        dest = CACHE / "euroleague" / f"games-{season}.json"
        payload = fetch_json(f"https://api-live.euroleague.net/v2/competitions/E/seasons/{season}/games", dest)
        seasons[season] = payload.get("data") or []
    for row in seasons["E2026"]:
        start = row.get("utcDate") or row.get("date")
        if not start or tw_date(start) not in dates_tw:
            continue
        local = ((row.get("local") or {}).get("club") or {})
        road = ((row.get("road") or {}).get("club") or {})
        games.append({
            "id": f"E2026-{row.get('gameCode')}",
            "gameCode": row.get("gameCode"),
            "seasonCode": "E2026",
            "start": start,
            "awayKey": road.get("code"),
            "homeKey": local.get("code"),
            "awayName": road.get("name"),
            "homeName": local.get("name"),
            "status": "已結束" if row.get("played") else "未開賽",
            "venue": None,
            "city": None,
            "raw": row,
        })
    return games, seasons


def euro_box(row, stats=None):
    local = row.get("local") or {}
    road = row.get("road") or {}
    def periods(side):
        p = side.get("partials") or {}
        vals = [p.get(f"partials{i}") for i in range(1, 5)]
        extra = p.get("extraPeriods") or {}
        if extra:
            vals.extend(extra.values() if isinstance(extra, dict) else extra)
        out = []
        for v in vals:
            if v is None:
                continue
            try:
                out.append(int(float(v)))
            except (TypeError, ValueError):
                continue
        return out
    stats = stats or {}
    def stats_map(block):
        total = (block or {}).get("total") or {}
        if not total:
            return {}
        def as_int(value):
            try:
                return int(float(value or 0))
            except (TypeError, ValueError):
                return 0
        fg_m = as_int(total.get("fieldGoalsMadeTotal"))
        fg_a = as_int(total.get("fieldGoalsAttemptedTotal"))
        tp_m = as_int(total.get("fieldGoalsMade3"))
        tp_a = as_int(total.get("fieldGoalsAttempted3"))
        ft_m = as_int(total.get("freeThrowsMade"))
        ft_a = as_int(total.get("freeThrowsAttempted"))
        return {
            "fieldGoalsMade-fieldGoalsAttempted": f"{fg_m}-{fg_a}",
            "threePointFieldGoalsMade-threePointFieldGoalsAttempted": f"{tp_m}-{tp_a}",
            "freeThrowsMade-freeThrowsAttempted": f"{ft_m}-{ft_a}",
            "offensiveRebounds": str(as_int(total.get("offensiveRebounds"))),
            "defensiveRebounds": str(as_int(total.get("defensiveRebounds"))),
            "totalTurnovers": str(as_int(total.get("turnovers"))),
            "assists": str(as_int(total.get("assistances"))),
            "fouls": str(as_int(total.get("foulsCommited"))),
        }
    def players(block):
        rows = []
        for item in (block or {}).get("players") or []:
            person = ((item.get("player") or {}).get("person") or {})
            st = item.get("stats") or {}
            dnp = not st or st.get("timePlayed") in (None, 0, "0")
            rows.append({
                "id": str(person.get("code") or ""),
                "english": person.get("name") or "",
                "starter": bool(item.get("starter")),
                "dnp": dnp,
                "minutes": None if dnp else rnd((st.get("timePlayed") or 0) / 60, 1) if (st.get("timePlayed") or 0) > 60 else st.get("timePlayed"),
                "points": None if dnp else int(float(st.get("points") or 0)),
                "rebounds": None if dnp else int(float(st.get("totalRebounds") or 0)),
                "assists": None if dnp else int(float(st.get("assistances") or 0)),
                "fg": None,
            })
        return rows
    return {
        "id": f"{(row.get('season') or {}).get('code') or 'E'}-{row.get('gameCode')}",
        "start": row.get("utcDate") or row.get("date"),
        "away": {"key": (road.get("club") or {}).get("code"), "score": int(float(road.get("score") or 0)), "periods": periods(road), "stats": stats_map(stats.get("road"))},
        "home": {"key": (local.get("club") or {}).get("code"), "score": int(float(local.get("score") or 0)), "periods": periods(local), "stats": stats_map(stats.get("local"))},
        "players": {"away": players(stats.get("road")), "home": players(stats.get("local"))},
        "cup": False,
        "periods": max(len(periods(road)), len(periods(local)), 4),
        "oldFormat": False,
    }


def build_euroleague(dates_tw):
    games, seasons = collect_euroleague(dates_tw)
    if not games:
        return []
    team_names = {}
    for season_rows in seasons.values():
        for row in season_rows:
            for side in ("local", "road"):
                club = ((row.get(side) or {}).get("club") or {})
                if club.get("code"):
                    team_names[club["code"]] = names().euro_team(club["code"], club.get("name") or "")
    involved = {g["awayKey"] for g in games} | {g["homeKey"] for g in games}
    played_rows = []
    for season, rows in seasons.items():
        for row in rows:
            if not row.get("played"):
                continue
            local = ((row.get("local") or {}).get("club") or {}).get("code")
            road = ((row.get("road") or {}).get("club") or {}).get("code")
            if local in involved or road in involved:
                played_rows.append((season, row))

    def fetch_box(item):
        season, row = item
        game_key = f"{season}-{row['gameCode']}"
        final = FINAL_BOX_CACHE / "euroleague" / f"{game_key}.json.gz"
        cached = read_final_box(final)
        if cached is not None:
            return euro_box(row, cached)
        dest = CACHE / "euroleague" / "stats" / f"{game_key}.json"
        payload = fetch_json(
            f"https://api-live.euroleague.net/v2/competitions/E/seasons/{season}/games/{row['gameCode']}/stats",
            dest,
        )
        box = euro_box(row, payload)
        if box_has_team_and_player_totals(box):
            write_final_box(final, payload)
        return box

    # Older seasons supply head-to-head scores and periods from the league schedule.
    # Only the current season feeds player and team aggregates.
    stats_rows = [(season, row) for season, row in played_rows if season == "E2026"]
    started = time.monotonic()
    current_boxes = {stats_rows[idx][1]["gameCode"]: box
                     for idx, box in map_pool(stats_rows, fetch_box).items()}
    print(f"  歐洲籃球聯賽 場次 {len(games)} 已賽 {len(played_rows)}，球隊與球員統計 {len(stats_rows)} 份，耗時 {time.monotonic() - started:.1f} 秒")
    boxes = {}
    team_games = defaultdict(list)
    team_sched = defaultdict(list)
    for season, rows in seasons.items():
        for row in rows:
            local = ((row.get("local") or {}).get("club") or {}).get("code")
            road = ((row.get("road") or {}).get("club") or {}).get("code")
            start = row.get("utcDate") or row.get("date")
            for key in (local, road):
                if key in involved and season == "E2026":
                    team_sched[key].append({
                        "id": f"{season}-{row.get('gameCode')}",
                        "start": start,
                        "away": road,
                        "home": local,
                        "completed": bool(row.get("played")),
                    })
    for season, row in played_rows:
        box = current_boxes[row["gameCode"]] if season == "E2026" else euro_box(row)
        boxes[box["id"]] = box
        if season == "E2026":
            team_games[box["home"]["key"]].append(box)
            team_games[box["away"]["key"]].append(box)
    for key in team_games:
        team_games[key].sort(key=lambda g: g["start"])
        team_sched[key].sort(key=lambda g: g["start"])

    # fill names for any remaining involved clubs from current games
    for g in games:
        team_names[g["awayKey"]] = names().euro_team(g["awayKey"], g["awayName"])
        team_names[g["homeKey"]] = names().euro_team(g["homeKey"], g["homeName"])

    out = []
    league = next(x for x in LEAGUES if x["id"] == "euroleague")
    for g in games:
        pair = frozenset((g["awayKey"], g["homeKey"]))
        h2h_boxes = [b for b in boxes.values() if frozenset((b["away"]["key"], b["home"]["key"])) == pair]
        meta = {
            **g,
            "leagueId": "euroleague",
            "league": league["name"],
            "format": league["format"],
            "h2hBoxes": h2h_boxes,
        }
        notes = [
            "本聯賽未提供完整中文球員譯名，主力球員區不列英文姓名。",
            "本聯賽未提供該項公開統計：國際盤過盤底帳。",
            "本聯賽未提供該項公開統計：公開傷兵名單。",
        ]
        snap = snapshot_for_game(
            meta, boxes, team_games, team_sched, team_names, {}, None, None, {}, None,
            lambda p: None, notes,
        )
        out.append(snap)
    return out


def cba_decrypt(raw: bytes):
    text = raw.decode("utf-8", "replace").strip()
    if text.startswith("<"):
        raise RuntimeError("中職籃來源回傳驗證頁")
    if text.startswith('"'):
        text = json.loads(text)
    import base64
    data = base64.b64decode(text)
    proc = subprocess.run(["openssl", "enc", "-aes-128-ecb", "-d", "-K", CBA_KEY.hex()], input=data, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError("中職籃公開資料無法讀取")
    return json.loads(proc.stdout.decode("utf-8"))


def cba_get(path: str, dest: Path):
    if dest.exists() and dest.stat().st_size > 20:
        return load_json(dest)
    body = fetch("https://data-server.cbaleague.com" + path, dest=None, headers={"Referer": "https://cbaleague.com/data/"})
    if body.removeprefix(b"\xef\xbb\xbf").lstrip().startswith(b"<"):
        raise SourceBlocked("中職籃來源回傳驗證頁")
    payload = cba_decrypt(body)
    dump_json(dest, payload)
    time.sleep(0.08)
    return payload


def collect_cba(dates_tw):
    print("收集中職籃")
    games = []
    for day in dates_tw:
        iso = day.replace("/", "-")
        dest = CACHE / "cba" / f"day-{iso}.json"
        rows = cba_get(f"/api/schedules/day?auto=0&day={iso}", dest)
        for row in rows or []:
            start_local = row.get("scheduleTime")
            # China local time equals Taiwan UTC+8
            start = start_local.replace(" ", "T") + "+08:00"
            games.append({
                "id": str(row.get("scheduleId")),
                "start": start,
                "awayKey": str(row.get("visitingTeamId")),
                "homeKey": str(row.get("homeTeamId")),
                "awayName": zh_tw(row.get("visitingTeamName")),
                "homeName": zh_tw(row.get("homeTeamName")),
                "status": "已結束" if row.get("status") == 4 else "未開賽",
                **({"awayScore": row.get("visitingTeamScore"), "homeScore": row.get("homeTeamScore")} if row.get("status") == 4 else {}),
                "raw": row,
            })
    return games


def cba_box_from_game(game, players_payload, quarters):
    raw = game["raw"]
    qh = (quarters or {}).get("home") or {}
    qv = (quarters or {}).get("visiting") or {}
    home_periods = [qh.get(k) for k in ("oneScore", "twoScore", "threeScore", "fourScore", "fiveScore") if qh.get(k) is not None]
    away_periods = [qv.get(k) for k in ("oneScore", "twoScore", "threeScore", "fourScore", "fiveScore") if qv.get(k) is not None]
    def plist(rows):
        out = []
        for p in rows or []:
            name = zh_tw(p.get("cnAlias") or p.get("cnAliasShow") or p.get("playerName") or "")
            seconds = p.get("upTime")
            minutes = (float(seconds) / 60) if seconds not in (None, "") else parse_minutes(p.get("minutes") or p.get("playTime"))
            dnp = minutes in (None, 0) and not p.get("points")
            fgm = p.get("fieldGoals")
            fga = p.get("fieldGoalsAttempted")
            out.append({
                "id": str(p.get("playerId") or p.get("id") or name),
                "english": "",
                "name": readable_player_name(name),
                "starter": bool(p.get("gameStart") or p.get("isStart") or p.get("starter")),
                "dnp": dnp,
                "minutes": None if dnp else minutes,
                "points": None if dnp else int(p.get("points") or 0),
                "rebounds": None if dnp else int(p.get("rebounds") or p.get("totalRebound") or 0),
                "assists": None if dnp else int(p.get("assists") or 0),
                "fg": None if fgm is None or fga is None else f"{int(fgm)}-{int(fga)}",
                "tpm": None if p.get("threePointGoals") is None and p.get("threePoints") is None else f"{int(p.get('threePointGoals') or p.get('threePoints') or 0)}-{int(p.get('threePointGoalsAttempted') or p.get('threePointAttempted') or 0)}",
            })
        return out
    host = (players_payload or {}).get("hostPlayers") or []
    guest = (players_payload or {}).get("guestPlayers") or []
    # team shooting if present on first player aggregate? skip, compute later if stats exist
    def team_stats(rows):
        if not rows:
            return {}
        fgm = fga = tpm = tpa = ftm = fta = orb = drb = tov = ast = fouls = 0
        any_shot = False
        for p in rows:
            if p.get("fieldGoal") or p.get("fgm") is not None or p.get("fieldGoals") is not None or p.get("fieldGoalsAttempted") is not None:
                any_shot = True
            fgm += int(p.get("fgm") or p.get("fieldGoalsMade") or p.get("fieldGoals") or 0)
            fga += int(p.get("fga") or p.get("fieldGoalsAttempted") or 0)
            tpm += int(p.get("tpm") or p.get("threePointGoals") or 0)
            tpa += int(p.get("tpa") or p.get("threePointAttempted") or 0)
            ftm += int(p.get("ftm") or p.get("freeThrows") or 0)
            fta += int(p.get("fta") or p.get("freeThrowsAttempted") or 0)
            orb += int(p.get("offensiveRebound") or p.get("reboundsOffensive") or p.get("orb") or 0)
            drb += int(p.get("defensiveRebound") or p.get("reboundsDefensive") or p.get("drb") or 0)
            tov += int(p.get("turnovers") or p.get("to") or 0)
            ast += int(p.get("assists") or 0)
            fouls += int(p.get("fouls") or 0)
        if not any_shot and not fga:
            return {}
        return {
            "fieldGoalsMade-fieldGoalsAttempted": f"{fgm}-{fga}",
            "threePointFieldGoalsMade-threePointFieldGoalsAttempted": f"{tpm}-{tpa}",
            "freeThrowsMade-freeThrowsAttempted": f"{ftm}-{fta}",
            "offensiveRebounds": str(orb),
            "defensiveRebounds": str(drb),
            "totalTurnovers": str(tov),
            "assists": str(ast),
            "fouls": str(fouls),
        }
    return {
        "id": game["id"],
        "start": game["start"],
        "away": {"key": game["awayKey"], "score": int(raw.get("visitingTeamScore") or 0), "periods": [int(x) for x in away_periods], "stats": team_stats(guest)},
        "home": {"key": game["homeKey"], "score": int(raw.get("homeTeamScore") or 0), "periods": [int(x) for x in home_periods], "stats": team_stats(host)},
        "players": {"away": plist(guest), "home": plist(host)},
        "cup": False,
        "periods": max(len(home_periods), len(away_periods), 4),
        "oldFormat": False,
    }


def build_cba(dates_tw):
    games = collect_cba(dates_tw)
    if not games:
        return []
    team_names = {}
    for g in games:
        team_names[g["awayKey"]] = g["awayName"]
        team_names[g["homeKey"]] = g["homeName"]
    # standings
    badges = {}
    standing = cba_get("/api/HeadTeamSort?season=2026", CACHE / "cba" / "standings-2026.json")
    for i, row in enumerate(standing or [], 1):
        badges[str(row.get("teamId"))] = f"聯賽第 {i}"
        if row.get("teamId"):
            team_names[str(row["teamId"])] = zh_tw(row.get("teamName"))

    involved = set(team_names)
    # current season schedule via month days
    team_sched = defaultdict(list)
    day_games = []
    for month in (10, 11, 12):
        month_rows = cba_get(f"/api/schedules/month?year=2026&month={month}", CACHE / "cba" / f"month-2026-{month}.json")
        for row in month_rows or []:
            if not row.get("scheduleNum"):
                continue
            day = str(row.get("scheduleTime") or "")[:10]
            games_day = cba_get(f"/api/schedules/day?auto=0&day={day}", CACHE / "cba" / f"day-{day}.json")
            for item in games_day or []:
                start = str(item.get("scheduleTime")).replace(" ", "T") + "+08:00"
                rec = {
                    "id": str(item.get("scheduleId")),
                    "start": start,
                    "away": str(item.get("visitingTeamId")),
                    "home": str(item.get("homeTeamId")),
                    "completed": item.get("status") == 4,
                    "raw": item,
                    "awayName": zh_tw(item.get("visitingTeamName")),
                    "homeName": zh_tw(item.get("homeTeamName")),
                }
                day_games.append(rec)
                team_names.setdefault(rec["away"], rec["awayName"])
                team_names.setdefault(rec["home"], rec["homeName"])
                if rec["away"] in involved or rec["home"] in involved:
                    team_sched[rec["away"]].append(rec)
                    team_sched[rec["home"]].append(rec)

    need = [g for g in day_games if g["completed"] and (g["away"] in involved or g["home"] in involved)]
    print(f"  中職籃 今日明日 {len(games)} 需盒資料 {len(need)}")

    def fetch_detail(item):
        sid = item["id"]
        counts = cba_get(f"/api/player-match-datas/data-count?scheduleId={sid}", CACHE / "cba" / "counts" / f"{sid}.json")
        quarters = cba_get(f"/api/schedule-quarters/getQuarterInfo?scheduleId={sid}", CACHE / "cba" / "quarters" / f"{sid}.json")
        players = {
            "hostPlayers": (counts or {}).get("homeCounts") or [],
            "guestPlayers": (counts or {}).get("visitingCounts") or [],
        }
        fake = {"id": sid, "start": item["start"], "awayKey": item["away"], "homeKey": item["home"], "raw": item["raw"]}
        return cba_box_from_game(fake, players, quarters)

    boxes = {item["id"]: box for item, box in zip(need, [None] * len(need))}
    fetched = map_pool(need, fetch_detail)
    boxes = {need[idx]["id"]: box for idx, box in fetched.items() if box}
    team_games = defaultdict(list)
    for box in boxes.values():
        team_games[box["away"]["key"]].append(box)
        team_games[box["home"]["key"]].append(box)
    for key in list(team_games) + list(team_sched):
        team_games[key].sort(key=lambda g: g["start"])
        team_sched[key].sort(key=lambda g: g["start"])

    def player_name(p):
        return p.get("name") if p.get("name") and not has_latin(p.get("name")) else None

    out = []
    league = next(x for x in LEAGUES if x["id"] == "cba")
    for g in games:
        pair = frozenset((g["awayKey"], g["homeKey"]))
        h2h_boxes = [b for b in boxes.values() if frozenset((b["away"]["key"], b["home"]["key"])) == pair]
        meta = {
            **g,
            "leagueId": "cba",
            "league": league["name"],
            "format": "每節 12 分鐘、共 4 節",
            "awayBadge": badges.get(g["awayKey"]),
            "homeBadge": badges.get(g["homeKey"]),
            "h2hBoxes": h2h_boxes,
            "season": "2026-27",
        }
        notes = [
            "本季中職籃每節十二分鐘。若交手含舊季每節十分鐘賽制，會另標舊賽制。",
            "本聯賽未提供該項公開統計：國際盤過盤底帳。",
            "本聯賽未提供該項公開統計：公開傷兵名單。沒有傷兵報告時，改列近三場突然沒上場的主力。",
        ]
        snap = snapshot_for_game(
            meta, boxes, team_games, team_sched, team_names, {}, None, None, {}, None,
            player_name, notes,
        )
        out.append(snap)
    return out


def parse_easl_schedule():
    dest = CACHE / "easl" / "schedule.html"
    cached = dest.exists() and dest.stat().st_size > 20
    body = fetch("https://www.easl.basketball/schedule-results", dest if cached else None, pause=0.2)
    html = body.decode("utf-8", "replace")
    if re.search(r"/cdn-cgi/challenge-platform/|<title>\s*(?:Just a moment|Access Denied|Verify you are human)", html, re.I):
        raise SourceBlocked("東亞超級聯賽來源回傳驗證頁")
    if not cached:
        atomic_write(dest, body)
    items = []
    for m in re.finditer(r'data-id="([^"]+)" data-date="([^"]+)"[^>]*class="sched-item[\s\S]*?href="(/schedules/[^"]+)"', html):
        chunk = m.group(0)
        teams = re.findall(r'class="heading regular-size">([^<]+)<', chunk)
        if len(teams) < 2:
            teams = re.findall(r'class="schedule-team-name[^"]*">([^<]+)<', chunk)
        items.append({
            "id": m.group(1),
            "start": m.group(2) + ("Z" if "Z" not in m.group(2) and "+" not in m.group(2) else ""),
            "href": m.group(3),
            "homeName": teams[0] if teams else None,
            "awayName": teams[1] if len(teams) > 1 else None,
        })
    return items, html


def easl_api(path, dest):
    return fetch_json("https://easl.joshricha.com/api/v1/" + path, dest, headers={"Referer": "https://www.easl.basketball/"})


def easl_box(rec, away, home, details):
    period, tstats, boxp = details["period"], details["teamstats"], details["box"]
    def side_periods(team_id):
        row = next((x for x in period or [] if x.get("entityId") == team_id or x.get("teamId") == team_id or ((x.get("team") or {}).get("teamId") == team_id)), None)
        if not row:
            return []
        vals = []
        for i in range(1, 8):
            block = row.get(f"period_{i}") or {}
            if "points" in block:
                vals.append(int(block.get("points") or 0))
        return vals
    def side_stats(team_id):
        row = next((x for x in tstats or [] if x.get("entityId") == team_id or ((x.get("team") or {}).get("teamId") == team_id)), None)
        st = (row or {}).get("statistics") or {}
        if not st:
            return {}
        return {
            "fieldGoalsMade-fieldGoalsAttempted": f"{int(st.get('fieldGoalsMade') or 0)}-{int(st.get('fieldGoalsAttempted') or 0)}",
            "threePointFieldGoalsMade-threePointFieldGoalsAttempted": f"{int(st.get('threePointersMade') or st.get('threePointsMade') or 0)}-{int(st.get('threePointersAttempted') or st.get('threePointsAttempted') or 0)}",
            "freeThrowsMade-freeThrowsAttempted": f"{int(st.get('freeThrowsMade') or 0)}-{int(st.get('freeThrowsAttempted') or 0)}",
            "offensiveRebounds": str(int(st.get("reboundsOffensive") or st.get("offensiveRebounds") or 0)),
            "defensiveRebounds": str(int(st.get("reboundsDefensive") or st.get("defensiveRebounds") or 0)),
            "totalTurnovers": str(int(st.get("turnovers") or 0)),
            "assists": str(int(st.get("assists") or 0)),
            "fouls": str(int(st.get("foulsTotal") or st.get("fouls") or 0)),
            "pointsInPaint": st.get("pointsInThePaint"),
            "fastBreakPoints": st.get("pointsFastBreak"),
        }
    def side_players(team_id):
        rows = []
        for p in (boxp or {}).get("boxScore") or []:
            if p.get("entityId") != team_id or not p.get("isPlayer"):
                continue
            st = p.get("statistics") or {}
            dnp = bool(p.get("didNotPlayReason")) or not st
            rows.append({
                "id": str(p.get("personId") or ""),
                "english": ((p.get("person") or {}).get("nameFullLatin") if isinstance(p.get("person"), dict) else "") or "",
                "starter": bool(p.get("starter")),
                "dnp": dnp,
                "minutes": None if dnp else parse_minutes(st.get("minutes")),
                "points": None if dnp else int(st.get("points") or 0),
                "rebounds": None if dnp else int(st.get("reboundsTotal") or st.get("rebounds") or 0),
                "assists": None if dnp else int(st.get("assists") or 0),
                "fg": None,
            })
        return rows
    return {
        "id": rec["id"],
        "start": rec["start"],
        "away": {"key": away["teamId"], "score": int(away.get("score") or 0), "periods": side_periods(away["teamId"]), "stats": side_stats(away["teamId"])},
        "home": {"key": home["teamId"], "score": int(home.get("score") or 0), "periods": side_periods(home["teamId"]), "stats": side_stats(home["teamId"])},
        "players": {"away": side_players(away["teamId"]), "home": side_players(home["teamId"])},
        "cup": False,
        "periods": max(len(side_periods(away["teamId"])), len(side_periods(home["teamId"])), 4),
    }


def build_easl(dates_tw):
    print("收集東亞超級聯賽")
    items, _html = parse_easl_schedule()
    games = []
    for item in items:
        if not item.get("start"):
            continue
        try:
            if tw_date(item["start"]) not in dates_tw:
                continue
        except Exception:
            continue
        games.append(item)
    if not games:
        return []

    def fetch_match(item):
        dest = CACHE / "easl" / "match" / f"{item['id']}.json"
        return easl_api(f"matches/{item['id']}", dest)

    # The fixture list stays fresh, including scores and status changes.
    started = time.monotonic()
    fetched_matches = map_pool(items, fetch_match)
    matches = {items[idx]["id"]: match for idx, match in fetched_matches.items()}
    print(f"  東亞超級聯賽 賽程列 {len(items)} 今日明日 {len(games)}，耗時 {time.monotonic() - started:.1f} 秒")

    boxes = {}
    team_games = defaultdict(list)
    team_sched = defaultdict(list)
    team_names = {}
    completed_games = {}
    current_season = season_label_generic(games[0]["start"])
    for item in items:
        match = matches.get(item["id"])
        if not match:
            continue
        comps = match.get("competitors") or []
        home = next((c for c in comps if c.get("isHome")), comps[0] if comps else None)
        away = next((c for c in comps if not c.get("isHome")), comps[1] if len(comps) > 1 else None)
        if not home or not away:
            continue
        home_en = home.get("nameFullLatin") or home.get("nameFullLocal") or item.get("homeName") or str(home["teamId"])
        away_en = away.get("nameFullLatin") or away.get("nameFullLocal") or item.get("awayName") or str(away["teamId"])
        team_names[home["teamId"]] = names().easl_team(home_en)
        team_names[away["teamId"]] = names().easl_team(away_en)
        start = match.get("startTimeUTC") or item["start"]
        status = str(match.get("status") or "").lower()
        has_scores = all(side.get("score") not in (None, "") for side in (home, away))
        final = status in {"complete", "completed", "finished", "official", "closed", "confirmed", "final"} and has_scores
        completed = status in {"complete", "completed", "finished", "official", "closed"} or (
            has_scores and status not in {"scheduled", "pre", ""}
        )
        rec = {
            "id": item["id"],
            "start": start if "Z" in str(start) or "+" in str(start) else str(start) + "Z",
            "away": away["teamId"],
            "home": home["teamId"],
            "completed": completed,
        }
        in_current = season_label_generic(rec["start"]) == current_season
        if in_current:
            team_sched[away["teamId"]].append(rec)
            team_sched[home["teamId"]].append(rec)
        if completed:
            completed_games[item["id"]] = (rec, away, home, final, in_current)

    started = time.monotonic()
    detail_paths = {"period": "teamstats/by/period", "teamstats": "teamstats", "box": "boxscore"}
    details_by_game = {}
    jobs = []
    for gid, (_, _, _, final, _) in completed_games.items():
        cached = read_final_box(FINAL_BOX_CACHE / "easl" / f"{gid}.json.gz") if final else None
        details_by_game[gid] = cached or {}
        if not cached:
            jobs.extend((gid, part) for part in detail_paths)

    def fetch_detail(job):
        gid, part = job
        return easl_api(f"matches/{gid}/{detail_paths[part]}", CACHE / "easl" / part / f"{gid}.json")

    for idx, payload in map_pool(jobs, fetch_detail, workers=EASL_DETAIL_WORKERS).items():
        gid, part = jobs[idx]
        details_by_game[gid][part] = payload
    fetched_ids = {gid for gid, _ in jobs}
    print(f"  東亞超級聯賽 已賽盒 {len(completed_games)}，本輪需讀取明細 {len(jobs)} 份，耗時 {time.monotonic() - started:.1f} 秒")

    for gid, (rec, away, home, final, in_current) in completed_games.items():
        details = details_by_game[gid]
        box = easl_box(rec, away, home, details)
        if final and gid in fetched_ids and box_has_team_and_player_totals(box) and all(
            len(box[side]["periods"]) >= 4 and sum(box[side]["periods"]) == box[side]["score"]
            for side in ("away", "home")
        ):
            write_final_box(FINAL_BOX_CACHE / "easl" / f"{gid}.json.gz", details)
        boxes[box["id"]] = box
        if in_current:
            team_games[away["teamId"]].append(box)
            team_games[home["teamId"]].append(box)

    for key in team_games:
        team_games[key].sort(key=lambda g: g["start"])
        team_sched[key].sort(key=lambda g: g["start"])

    out = []
    league = next(x for x in LEAGUES if x["id"] == "easl")
    for item in games:
        match = matches.get(item["id"])
        if not match:
            continue
        comps = match.get("competitors") or []
        home = next((c for c in comps if c.get("isHome")), None)
        away = next((c for c in comps if not c.get("isHome")), None)
        if not home or not away:
            continue
        if home.get("teamId") not in team_names or away.get("teamId") not in team_names:
            continue
        start = match.get("startTimeUTC") or item["start"]
        if "Z" not in str(start) and "+" not in str(start):
            start = str(start) + "Z"
        meta = {
            "id": item["id"],
            "start": start,
            "awayKey": away["teamId"],
            "homeKey": home["teamId"],
            "status": "已結束" if item["id"] in boxes else "未開賽",
            "leagueId": "easl",
            "league": league["name"],
            "format": league["format"],
            "venue": (match.get("venue") or {}).get("name") if isinstance(match.get("venue"), dict) else match.get("venue"),
            "h2hBoxes": [b for b in boxes.values() if {b["away"]["key"], b["home"]["key"]} == {away["teamId"], home["teamId"]}],
        }
        notes = [
            "本聯賽未提供完整中文球員譯名，主力球員區不列英文姓名。",
            "本聯賽未提供該項公開統計：國際盤過盤底帳。",
            "本聯賽未提供該項公開統計：公開傷兵名單。",
        ]
        snap = snapshot_for_game(
            meta, boxes, team_games, team_sched, team_names, {}, None, None, {}, None,
            lambda p: None, notes,
        )
        out.append(snap)
    return out


def league_status(name, games, error=None):
    if error:
        return {"name": name, "status": "暫無此項資料", "reason": "來源未提供", "games": []}
    if not games:
        return {"name": name, "status": "今日無賽事", "reason": "今日與明日沒有公開賽程", "games": []}
    return {"name": name, "status": "有賽程", "reason": None, "games": games}


def hub_game_row(snap):
    g = snap["game"]
    return {
        "id": g["id"],
        "leagueId": g["leagueId"],
        "league": g["league"],
        "taiwanTime": g["taiwanTime"],
        "taiwanDate": g["taiwanDate"],
        "status": g.get("status"),
        **(g.get("scoreboard") or {}),
        "away": g["away"]["name"],
        "home": g["home"]["name"],
        "file": f"data/basketball-v2/games/{g['leagueId']}-{g['id']}.json",
    }


def referenced_basketball_games() -> set[str]:
    files = set()
    leagues = {league["id"] for league in LEAGUES}
    file_ref = re.compile(r"basketball-v2/games/([\w.-]+\.json)\b", re.ASCII)
    query_ref = re.compile(r"\?([^\s#\"'<>`\\()]+)")
    for directory, folders, filenames in os.walk(REPO_ROOT):
        folders[:] = [name for name in folders if not name.startswith(".") and name not in {"node_modules", "lottery-raw"}]
        for filename in filenames:
            if not filename.endswith((".html", ".json")):
                continue
            path = Path(directory) / filename
            source = path.read_text(encoding="utf-8", errors="replace")
            if path.suffix == ".json":
                source = source.replace(r"\/", "/").replace(r"\u0026", "&")
            source = unescape(source)
            files.update(file_ref.findall(source))
            if "league=" not in source or "game=" not in source:
                continue
            for query in query_ref.findall(source):
                params = parse_qs(query)
                league = params.get("league", [""])[0]
                game = params.get("game", [""])[0]
                if league in leagues and re.fullmatch(r"[\w.-]+", game, re.ASCII):
                    files.add(f"{league}-{game}.json")
    return files


def build():
    espn_persist.mark_cold_start("basketball")
    started = time.monotonic()
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    games_dir = OUT_DIR / "games"
    games_dir.mkdir(parents=True, exist_ok=True)
    previous = load_json(HUB_OUT) if HUB_OUT.exists() else {}
    previous_leagues = {row["name"]: row for row in previous.get("leagues", [])}
    refreshed = set()
    failures = []
    dates_tw = window_dates()
    print("台灣日期窗", dates_tw)
    hub = {
        "schema": 2,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dates": dates_tw,
        "leagues": [],
    }

    snapshots = []
    standings_snapshot = None

    def save_result(league, snaps):
        rows = [hub_game_row(snap) for snap in snaps]
        hub["leagues"].append(league_status(league["name"], rows))
        snapshots.extend(snaps)
        refreshed.add(league["id"])

    def preserve_result(league, err):
        name = league["name"]
        saved = previous_leagues.get(name)
        built_at = saved.get("builtAt", previous.get("builtAt")) if saved else None
        if saved is None:
            saved = league_status(name, [], err)
        saved_rows = [
            {**row, "updatedAt": row.get("updatedAt") or built_at}
            if built_at else row for row in saved.get("games", [])
        ]
        hub["leagues"].append({
            **saved, "games": saved_rows, "builtAt": built_at, "refreshFailed": True,
        })
        failures.append((name, built_at, err))

    only_leagues = {x.strip().lower() for x in os.environ.get("BBALL_V2_LEAGUES", "").split(",") if x.strip()}

    # NBA
    try:
        if only_leagues and "nba" not in only_leagues:
            raise RuntimeError("略過（僅更新指定聯賽）")
        nba_games = collect_nba(dates_tw)
        badges, standings_games, new_standings = nba_standings()
        snaps = build_espn_league(
            LEAGUES[0], nba_games,
            key_fn=lambda team: canon_nba(team.get("abbreviation")),
            team_namer=lambda key: names().nba_team(key),
            espn_path="basketball/nba",
            seasons=[2025, 2026, 2027],
            player_namer=lambda p: names().player(p["id"], p.get("english") or ""),
            lines_by_id=nba_cover_lines(),
            daily_lines=daily_nba_lines(),
            standings_badges=badges,
            league_avg=None,
            standings_games=standings_games,
        )
        save_result(LEAGUES[0], snaps)
        standings_snapshot = new_standings
    except Exception as err:
        preserve_result(LEAGUES[0], err)

    # NCAA
    try:
        if only_leagues and "ncaam" not in only_leagues:
            raise RuntimeError("略過（僅更新指定聯賽）")
        ncaa_games, ncaa_teams = collect_ncaa(dates_tw)
        try:
            listing = slow_fetch_json(
                "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams?limit=500",
                CACHE / "espn" / "ncaa-teams.json",
                "ncaa-teams",
                24 * 3600,
            )
            for row in (((listing.get("sports") or [{}])[0].get("leagues") or [{}])[0].get("teams") or []):
                team = row.get("team") or row
                if team.get("id"):
                    ncaa_teams[str(team["id"])] = team
        except SourceBlocked:
            raise
        except Exception as err:
            print("  大學隊名清單未完整取得", err)
        def ncaa_key(team):
            return str(team.get("id"))
        def ncaa_namer(key):
            team = ncaa_teams.get(str(key))
            if not team:
                dest = CACHE / "espn" / "ncaa-team" / f"{key}.json"
                payload = fetch_json(
                    f"https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams/{key}",
                    dest,
                )
                team = payload.get("team") or payload
                ncaa_teams[str(key)] = team
            return names().ncaa_team(team)
        # enrich ncaa_teams from schedules later inside builder via key ids; names for opponents filled if present
        # Preload names for involved teams only; opponent names resolved in builder via ncaa_teams, so fetch team info if missing.
        snaps = build_espn_league(
            LEAGUES[1], ncaa_games,
            key_fn=ncaa_key,
            team_namer=ncaa_namer,
            espn_path="basketball/mens-college-basketball",
            seasons=[2026, 2027],
            player_namer=lambda p: (p.get("english") or "").strip() or None,
            lines_by_id={},
            daily_lines={},
            standings_badges=ncaa_poll_badges(),
            league_avg=None,
            team_details=ncaa_teams,
        )
        save_result(LEAGUES[1], snaps)
    except Exception as err:
        preserve_result(LEAGUES[1], err)

    # EuroLeague
    try:
        if only_leagues and "euroleague" not in only_leagues:
            raise RuntimeError("略過（僅更新指定聯賽）")
        snaps = build_euroleague(dates_tw)
        save_result(LEAGUES[2], snaps)
    except Exception as err:
        preserve_result(LEAGUES[2], err)

    # CBA
    try:
        if only_leagues and "cba" not in only_leagues:
            raise RuntimeError("略過（僅更新指定聯賽）")
        snaps = build_cba(dates_tw)
        save_result(LEAGUES[3], snaps)
    except Exception as err:
        preserve_result(LEAGUES[3], err)

    # EASL
    try:
        if only_leagues and "easl" not in only_leagues:
            raise RuntimeError("略過（僅更新指定聯賽）")
        snaps = build_easl(dates_tw)
        save_result(LEAGUES[4], snaps)
    except Exception as err:
        preserve_result(LEAGUES[4], err)

    for name, built_at, err in failures:
        if name in previous_leagues:
            print(f"{name} 更新失敗，沿用已保存資料（資料時間：{built_at or '未知'}）：{err}")
        else:
            print(f"{name} 更新失敗，無已保存資料（資料時間：無）：{err}")
    if not refreshed:
        raise RuntimeError("所有籃球聯賽更新失敗")

    preview_path = DATA / "basketball-v2-preview.json"
    featured = as_dict(load_json(preview_path).get("game")) if preview_path.exists() else {}
    featured_id = featured.get("leagueId"), str(featured.get("id") or "")
    featured_written = False
    for snap in snapshots:
        gid = snap["game"]["id"]
        lid = snap["game"]["leagueId"]
        dump_json(OUT_DIR / "games" / f"{lid}-{gid}.json", snap)
        if (lid, str(gid)) == featured_id:
            dump_json(preview_path, snap)
            featured_written = True
    if not featured_written:
        nba_snaps = [s for s in snapshots if s["game"]["leagueId"] == "nba"]
        pick = next((s for s in nba_snaps if s["game"].get("status") == "未開賽"), nba_snaps[0] if nba_snaps else None)
        if pick:
            dump_json(preview_path, pick)

    if standings_snapshot is not None:
        dump_json(OUT_DIR / "standings.json", standings_snapshot)
    dump_json(HUB_OUT, hub)
    print("wrote", HUB_OUT, "games", len(snapshots))
    for lg in hub["leagues"]:
        print(lg["name"], lg["status"], len(lg["games"]), lg.get("reason") or "")
    publish_preview_pages()
    # Read references after prerendering and keep files from leagues that could not refresh.
    current_files = {Path(row["file"]).name for group in hub["leagues"] for row in group["games"]}
    current_files.update(referenced_basketball_games())
    if all(featured_id):
        current_files.add(f"{featured_id[0]}-{featured_id[1]}.json")
    for old in games_dir.glob("*.json"):
        if old.name.split("-", 1)[0] in refreshed and old.name not in current_files:
            old.unlink()
    print(f"籃球 v2 批次耗時 {time.monotonic() - started:.1f} 秒")
    print("籃球 ESPN 請求統計", json.dumps({**FETCH_STATS, "byKind": dict(FETCH_BY_KIND),
          "persistHits": espn_persist.STATS["persistHits"]}, ensure_ascii=False), flush=True)
    try:
        import espn_request_stats
        espn_request_stats.write_batch(
            "basketball", FETCH_STATS["espnRequests"],
            FETCH_STATS["espnCacheHits"] + espn_persist.STATS["persistHits"],
            FETCH_STATS["espnFailures"] + FETCH_STATS["http403"] + FETCH_STATS["http429"],
            dict(FETCH_BY_KIND),
        )
    except Exception as err:
        print("籃球請求統計未寫入", err)


def publish_preview_pages():
    import subprocess
    import sys
    here = Path(__file__).resolve().parent
    subprocess.check_call([sys.executable, str(here / "v2_hub_fallback.py")])
    subprocess.check_call(["node", str(here / "prerender-v2.mjs")])


if __name__ == "__main__":
    if "BBALL_V2_BATCH_CACHE" in os.environ:
        build()
    else:
        with TemporaryDirectory(prefix="bball-v2-batch-") as scratch:
            CACHE = Path(scratch)
            build()
