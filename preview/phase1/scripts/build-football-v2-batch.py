#!/usr/bin/env python3
"""Batch-build football v2 preview snapshots for Taiwan today through the day after tomorrow.

Uses ESPN public JSON, Wikidata, Open-Meteo and existing repo snapshots.
Never invents a number. Missing fields stay blank.
HTTP 403/429 backs off and retries; after bounded retries only that run keeps saved data.
"""
from __future__ import annotations

import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from threading import Condition, Event, RLock, get_ident
from zoneinfo import ZoneInfo

from football_coaches import coach_display, refresh_coaches
from football_venues import VenueCoordinates, coordinate_pair, venue_city
import football_espn_state as espn_state
from football_espn_state import STOP_MARKER, persistent_dir
import espn_persist

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "football-v2"
HUB_OUT = OUT_DIR / "hub.json"
PREVIEW_OUT = DATA / "football-v2-preview.json"
CACHE = Path(os.environ.get("FOOTBALL_V2_BATCH_CACHE", "/tmp/football-v2-batch"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (compatible; Yuncai101Phase1/1.0)"
ESPN_OFFLINE = os.environ.get("FOOTBALL_V2_ESPN_OFFLINE") == "1"
WORKERS = 4
ESPN_STOPPED = Event()
ESPN_GATE = Condition(RLock())
ESPN_REQUEST_INTERVAL = 0.15  # Global limit: at most about 6.7 new ESPN requests per second.
ESPN_NEXT_REQUEST = 0.0
ESPN_BACKOFF_SECONDS = (30, 60)
ESPN_MAX_RETRY_WAIT = 120
ESPN_BACKOFF = {"active": False, "cycles": 0, "generation": 0, "laterDelay": 0}
FETCH_STATS = {}
RUN_RESULT = {}
PARTIAL_ERRORS = []


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def as_list(value) -> list:
    return value if isinstance(value, list) else []


LATIN = re.compile(r"[A-Za-z]")

LEAGUES = [
    {"id": "eng.1", "name": "英超", "season": "2026-27", "espnSeasons": [2024, 2025, 2026], "cups": ["eng.fa", "eng.league_cup", "uefa.champions", "uefa.europa"]},
    {"id": "esp.1", "name": "西甲", "season": "2026-27", "espnSeasons": [2024, 2025, 2026], "cups": ["esp.copa_del_rey", "uefa.champions", "uefa.europa"]},
    {"id": "ita.1", "name": "義甲", "season": "2026-27", "espnSeasons": [2024, 2025, 2026], "cups": ["ita.coppa_italia", "uefa.champions", "uefa.europa"]},
    {"id": "ger.1", "name": "德甲", "season": "2026-27", "espnSeasons": [2024, 2025, 2026], "cups": ["ger.dfb_pokal", "uefa.champions", "uefa.europa"]},
    {"id": "fra.1", "name": "法甲", "season": "2026-27", "espnSeasons": [2024, 2025, 2026], "cups": ["fra.coupe_de_france", "uefa.champions", "uefa.europa"]},
    {"id": "uefa.champions", "name": "歐冠", "season": "2026-27", "espnSeasons": [2025, 2026], "cups": []},
    {"id": "uefa.europa", "name": "歐霸", "season": "2026-27", "espnSeasons": [2025, 2026], "cups": []},
    {"id": "uefa.europa.conf", "name": "歐協", "season": "2026-27", "espnSeasons": [2025, 2026], "cups": []},
    {"id": "jpn.1", "name": "日本職業聯賽", "season": "2026", "espnSeasons": [2025, 2026], "cups": []},
    {"id": "aus.1", "name": "澳洲職業聯賽", "season": "2026-27", "espnSeasons": [2025, 2026], "cups": []},
]
LEAGUE_NAME = {row["id"]: row["name"] for row in LEAGUES}
LEAGUE_NAME.update({
    "eng.fa": "英格蘭足總盃",
    "eng.league_cup": "英格蘭聯賽盃",
    "esp.copa_del_rey": "國王盃",
    "ita.coppa_italia": "義大利盃",
    "ger.dfb_pokal": "德國盃",
    "fra.coupe_de_france": "法國盃",
})
TEAM_LATIN_FIX = {
    "NEC尼美根": "尼美根",
    "PSV恩荷芬": "恩荷芬",
    "AEK雅典": "雅典",
    "OFI克里特": "克里特",
    "FC東京": "東京足球會",
    "雪梨FC": "雪梨足球會",
    "巴黎FC": "巴黎足球會",
    "RB萊比錫": "萊比錫紅牛",
    "麥克阿瑟FC": "麥克阿瑟",
    "奧克蘭FC": "奧克蘭足球會",
}
VENUE_ZH = {
    "St. James' Park": ("聖詹姆斯公園", "紐卡索"),
    "Etihad Stadium": ("伊蒂哈德球場", "曼徹斯特"),
    "Villa Park": ("維拉公園球場", "伯明罕"),
    "Anfield": ("安菲爾德", "利物浦"),
    "Old Trafford": ("老特拉福德", "曼徹斯特"),
    "Stamford Bridge": ("史丹佛橋", "倫敦"),
    "Emirates Stadium": ("酋長球場", "倫敦"),
    "Tottenham Hotspur Stadium": ("托特納姆熱刺球場", "倫敦"),
    "London Stadium": ("倫敦體育場", "倫敦"),
    "Selhurst Park": ("塞爾赫斯特公園", "倫敦"),
    "Craven Cottage": ("克拉文農場", "倫敦"),
    "Gtech Community Stadium": ("吉科技社區球場", "倫敦"),
    "Vitality Stadium": ("活力球場", "伯恩茅斯"),
    "American Express Stadium": ("美國運通球場", "布萊頓"),
    "Portman Road": ("波特曼路", "伊普斯維奇"),
    "Elland Road": ("艾蘭路", "里茲"),
    "Goodison Park": ("古迪遜公園", "利物浦"),
    "Hill Dickinson Stadium": ("希爾迪金森球場", "利物浦"),
    "Molineux Stadium": ("摩連納斯", "伍爾弗漢普頓"),
    "City Ground": ("城市球場", "諾丁漢"),
    "The City Ground": ("城市球場", "諾丁漢"),
    "King Power Stadium": ("王權球場", "萊斯特"),
    "Turf Moor": ("草坪球場", "伯恩利"),
    "Stadium of Light": ("光明球場", "桑德蘭"),
    "MKM Stadium": ("MKM球場", "赫爾"),
    "Coventry Building Society Arena": ("考文垂建築協會球場", "考文垂"),
}
CITY_ZH = {
    "Newcastle-upon-Tyne": "紐卡索",
    "Newcastle": "紐卡索",
    "Manchester": "曼徹斯特",
    "Birmingham": "伯明罕",
    "Liverpool": "利物浦",
    "Newcastle upon Tyne": "紐卡索",
    "London": "倫敦",
    "Brighton": "布萊頓",
    "Falmer": "法爾默",
    "Brentford": "布倫特福德",
    "Leeds": "里茲",
    "Hull": "赫爾",
    "Sunderland": "桑德蘭",
    "Bournemouth": "伯恩茅斯",
    "Ipswich": "伊普斯維奇",
    "Nottingham": "諾丁漢",
    "Wolverhampton": "伍爾弗漢普頓",
    "Coventry": "考文垂",
    "Burnley": "伯恩利",
    "San Sebastian": "聖塞巴斯提安",
    "Milano": "米蘭",
    "Torino": "都靈",
    "Roma": "羅馬",
}
PERIOD_LABELS = [
    "1 至 15 分",
    "16 至 30 分",
    "31 分至上半場結束",
    "46 至 60 分",
    "61 至 75 分",
    "76 分至全場結束",
]


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def dump_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def retry_after_seconds(headers) -> float | None:
    if not headers:
        return None
    raw = headers.get("Retry-After")
    if not raw:
        return None
    try:
        return max(0.0, float(raw))
    except (TypeError, ValueError):
        try:
            from email.utils import parsedate_to_datetime
            when = parsedate_to_datetime(raw)
            if when.tzinfo is None:
                when = when.replace(tzinfo=timezone.utc)
            return max(0.0, (when - datetime.now(timezone.utc)).total_seconds())
        except (TypeError, ValueError, OverflowError):
            return None


def count_stat(name: str, amount: int = 1):
    with ESPN_GATE:
        FETCH_STATS[name] = FETCH_STATS.get(name, 0) + amount


def stop_espn(reason: str):
    with ESPN_GATE:
        ESPN_STOPPED.set()
        ESPN_GATE.notify_all()
    if persistent_dir():
        try:
            STOP_MARKER.write_text(reason, encoding="utf-8")
        except OSError:
            pass


def wait_espn_turn() -> int:
    global ESPN_NEXT_REQUEST
    with ESPN_GATE:
        while True:
            if ESPN_STOPPED.is_set():
                raise RuntimeError("ESPN 已停止本次網路請求")
            if ESPN_BACKOFF["active"]:
                ESPN_GATE.wait(timeout=1)
                continue
            now = time.monotonic()
            if now >= ESPN_NEXT_REQUEST:
                ESPN_NEXT_REQUEST = now + ESPN_REQUEST_INTERVAL
                FETCH_STATS["espnRequests"] = FETCH_STATS.get("espnRequests", 0) + 1
                return ESPN_BACKOFF["generation"]
            ESPN_GATE.wait(timeout=ESPN_NEXT_REQUEST - now)


def fetch_espn(url: str) -> bytes:
    while True:
        generation = wait_espn_turn()
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json,text/html;q=0.9,*/*;q=0.1"})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                body = resp.read()
        except urllib.error.HTTPError as err:
            if err.code not in (403, 429):
                raise
            requested = retry_after_seconds(err.headers)
            with ESPN_GATE:
                FETCH_STATS[f"http{err.code}"] = FETCH_STATS.get(f"http{err.code}", 0) + 1
                # Another in-flight request may already have started or completed a backoff.
                while ESPN_BACKOFF["active"] and not ESPN_STOPPED.is_set():
                    ESPN_GATE.wait(timeout=1)
                if ESPN_STOPPED.is_set():
                    raise RuntimeError(f"來源拒絕或失敗 {err.code} {url}") from err
                if generation != ESPN_BACKOFF["generation"]:
                    continue
                cycle = ESPN_BACKOFF["cycles"]
                if cycle >= len(ESPN_BACKOFF_SECONDS) or (requested is not None and requested > ESPN_MAX_RETRY_WAIT):
                    if requested is not None:
                        ESPN_BACKOFF["laterDelay"] = max(float(ESPN_BACKOFF["laterDelay"]), requested)
                    print(f"::warning::ESPN HTTP {err.code}，本次退避後仍無法更新；僅本次保留已存資料，稍後排程重新抓取。{url}", flush=True)
                    stop_espn(f"HTTP {err.code}")
                    raise RuntimeError(f"來源拒絕或失敗 {err.code} {url}") from err
                delay = max(float(ESPN_BACKOFF_SECONDS[cycle]), requested or 0.0)
                ESPN_BACKOFF["active"] = True
                ESPN_BACKOFF["cycles"] = cycle + 1
            print(f"::warning::ESPN HTTP {err.code}，等待 {delay:.0f} 秒後以相同請求方式重試（{cycle + 1}/{len(ESPN_BACKOFF_SECONDS)}）。{url}", flush=True)
            try:
                time.sleep(delay)
            finally:
                with ESPN_GATE:
                    # Slow down for the remainder of this run after a refusal.
                    global ESPN_REQUEST_INTERVAL
                    ESPN_REQUEST_INTERVAL = min(max(ESPN_REQUEST_INTERVAL * 2, ESPN_REQUEST_INTERVAL + 0.1), 1.0)
                    ESPN_BACKOFF["active"] = False
                    ESPN_BACKOFF["generation"] += 1
                    ESPN_GATE.notify_all()
            continue
        if body[:2] == b"\x1f\x8b":
            import gzip
            body = gzip.decompress(body)
        text = body[:200].decode("utf-8", "replace").lower()
        if "captcha" in text or "verify you are human" in text or body[:200].decode("utf-8", "replace").lstrip().startswith("<"):
            print(f"::warning::ESPN 回傳驗證頁或非資料內容，本次不重試；僅本次保留已存資料，稍後排程再檢查。{url}", flush=True)
            stop_espn("verification page")
            raise RuntimeError(f"來源回傳驗證頁 {url}")
        count_stat("espnResponses")
        return body


def fetch(url: str, dest: Path | None = None, pause: float = 0.04) -> bytes:
    from urllib.parse import urlsplit
    is_espn = (urlsplit(url).hostname or "").endswith("espn.com")
    if dest and dest.exists() and dest.stat().st_size > 20:
        if is_espn:
            count_stat("espnCacheHits")
        return dest.read_bytes()
    if ESPN_OFFLINE:
        raise FileNotFoundError(dest or url)
    if is_espn:
        body = fetch_espn(url)
        if dest:
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name(dest.name + f".{get_ident()}.tmp")
            tmp.write_bytes(body)
            tmp.replace(dest)
        return body
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json,text/html;q=0.9,*/*;q=0.1"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read()
            if body[:2] == b"\x1f\x8b":
                import gzip
                body = gzip.decompress(body)
    except urllib.error.HTTPError as err:
        if err.code in (403, 429):
            raise RuntimeError(f"來源拒絕或失敗 {err.code} {url}") from err
        raise
    text = body[:200].decode("utf-8", "replace").lower()
    if "captcha" in text or "verify you are human" in text:
        raise RuntimeError(f"來源回傳驗證頁 {url}")
    if dest:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(body)
    time.sleep(pause)
    return body


def fetch_json(url: str, dest: Path) -> dict | list:
    body = fetch(url, dest)
    text = body.decode("utf-8", "replace")
    if text.lstrip().startswith("<"):
        raise RuntimeError(f"來源回傳驗證頁 {url}")
    return json.loads(text)


def tw_dt(iso: str) -> datetime:
    text = str(iso).replace("Z", "+00:00")
    if "T" not in text and " " in text:
        text = text.replace(" ", "T")
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(TW)


def tw_date(iso: str) -> str:
    return tw_dt(iso).strftime("%Y/%m/%d")


def tw_clock(iso: str) -> str:
    return tw_dt(iso).strftime("%H:%M")


def taiwan_today() -> datetime:
    return datetime.now(TW)


def window_dates() -> list[str]:
    override = os.environ.get("FOOTBALL_V2_DATES", "").strip()
    if override:
        return [part.strip() for part in override.split(",") if part.strip()]
    today = taiwan_today().date()
    # 2027-01-01 定案：收錄今天、明天與後天，讓玩家能研究還沒開打的比賽。
    return [(today + timedelta(days=offset)).strftime("%Y/%m/%d") for offset in (0, 1, 2)]


def utc_dates_for_window(dates_tw: list[str]) -> list[str]:
    days = []
    for text in dates_tw:
        day = datetime.strptime(text, "%Y/%m/%d").date()
        for delta in (-1, 0, 1):
            days.append((day + timedelta(days=delta)).strftime("%Y%m%d"))
    return sorted(set(days))


def rnd(value, digits: int = 2):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    return round(float(value), digits)


def mean(values):
    values = [v for v in values if v is not None]
    return sum(values) / len(values) if values else None


def has_latin(text: str | None) -> bool:
    return bool(text and LATIN.search(str(text)))


def zh_name(text: str | None) -> str | None:
    if not text:
        return None
    name = TEAM_LATIN_FIX.get(text, text)
    # 台灣運彩票面保留「AC米蘭」，用以區分國際米蘭。
    if name == "AC米蘭":
        return name
    return None if has_latin(name) else name


SAVED_TEAM_SPELLING = re.compile(r"國際米蘭|AC米蘭|米蘭達|米蘭博|米蘭|蒙札")
SAVED_TEAM_FIELDS = {
    "away", "home", "opp", "oppName", "lastOpp", "teams", "winner", "scoreText",
    "lastScoreText", "firstLeg", "current", "open", "international", "odds", "oddsLine",
}


def update_saved_team_names(data):
    """把已存足球頁的舊隊名改成台灣運彩名稱；地名與球員名不變。"""
    changed = False

    def visit(value, key=None, parent=None):
        nonlocal changed
        if isinstance(value, dict):
            for field, item in value.items():
                value[field] = visit(item, field, value)
            return value
        if isinstance(value, list):
            for index, item in enumerate(value):
                value[index] = visit(item, key, parent)
            return value
        if not isinstance(value, str) or ("米蘭" not in value and "蒙札" not in value):
            return value
        if key == "name":
            team_id = str((parent or {}).get("id") or "")
            if team_id == "103" and value == "米蘭":
                changed = True
                return "AC米蘭"
            if team_id == "4007" and value == "蒙札":
                changed = True
                return "蒙扎"
            return value
        if key not in SAVED_TEAM_FIELDS:
            return value

        def replace(match):
            text = match.group(0)
            start, end = match.span()
            if text not in ("米蘭", "蒙札"):
                return text
            before = value[start - 1] if start else ""
            after = value[end:]
            if before and (before.isalnum() and not before.isdigit()):
                return text
            if after and after[0].isalnum() and not after[0].isdigit() and not after.startswith(("讓", "受讓", "勝")):
                return text
            if key in ("current", "open", "international", "odds", "oddsLine"):
                if not (after.startswith(("讓", "受讓")) or re.match(r"\s+\d", after)):
                    return text
            return "AC米蘭" if text == "米蘭" else "蒙扎"

        result = SAVED_TEAM_SPELLING.sub(replace, value)
        if result != value:
            changed = True
        return result

    visit(data)
    return changed


def record_text(wins: int, draws: int, losses: int) -> str:
    return f"{wins} 勝 {draws} 和 {losses} 敗"


def result_of(gf: int, ga: int) -> str:
    if gf > ga:
        return "勝"
    if gf < ga:
        return "敗"
    return "和"


def score_text(team: str, gf: int, ga: int, opp: str) -> str:
    if gf > ga:
        mark = f"（{team}勝）"
    elif ga > gf:
        mark = f"（{opp}勝）"
    else:
        mark = "（和局）"
    return f"{team} {gf} 比 {ga} {opp}{mark}"


def map_pool(items, fn):
    out = {}
    if not items:
        return out
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futs = {pool.submit(fn, item): idx for idx, item in enumerate(items)}
        for fut in as_completed(futs):
            idx = futs[fut]
            item = items[idx]
            try:
                out[idx] = fut.result()
            except RuntimeError:
                raise
            except Exception as err:
                print("fetch fail", item if not isinstance(item, dict) else item.get("id") or idx, err)
                out[idx] = None
    return out


class Names:
    def __init__(self):
        catalog = load_json(DATA / "team-names.json").get("football") or {}
        extra = load_json(DATA / "football-preview-catalog.json").get("teams") or {}
        self.teams = {}
        for src in (catalog, extra):
            for tid, row in src.items():
                name = zh_name((row or {}).get("taiwan"))
                if name:
                    self.teams[str(tid)] = name
        players = load_json(DATA / "player-names.json").get("football") or {}
        self.players = {str(tid): dict(rows) for tid, rows in players.items() if isinstance(rows, dict)}
        refs = load_json(DATA / "football-referee-names.json")
        self.refs = {}
        for english, row in refs.items():
            zh = (row or {}).get("zh")
            if zh and not has_latin(zh):
                self.refs[english.lower()] = zh
                for alias in (row or {}).get("also") or []:
                    self.refs[str(alias).lower()] = zh

    def team(self, tid: str) -> str | None:
        return self.teams.get(str(tid))

    def player(self, team_id: str, english: str) -> str | None:
        table = self.players.get(str(team_id)) or {}
        if english in table and not has_latin(table[english]):
            return table[english]
        key = re.sub(r"[^a-z0-9]+", " ", (english or "").lower()).strip()
        for src, zh in table.items():
            if re.sub(r"[^a-z0-9]+", " ", src.lower()).strip() == key and not has_latin(zh):
                return zh
        return None

    def referee(self, english: str | None) -> str | None:
        if not english:
            return None
        return self.refs.get(english.lower())


NAMES = None


def names() -> Names:
    global NAMES
    if NAMES is None:
        NAMES = Names()
    return NAMES


def load_repo_maps():
    lines = {}
    path = DATA / "football-lines" / "2026.json"
    if path.exists():
        for row in load_json(path).get("games") or []:
            lines[str(row["id"])] = row
    history = {}
    hpath = DATA / "football-history" / "2026.json"
    if hpath.exists():
        history = load_json(hpath)
    corners = {}
    cpath = DATA / "football-corners" / "2026.json"
    if cpath.exists():
        corners = (load_json(cpath).get("matches") or {})
    cards = {}
    kpath = DATA / "football-cards" / "2026.json"
    if kpath.exists():
        cards = (load_json(kpath).get("matches") or {})
    return lines, history, corners, cards


def espn_scoreboard(league: str, date: str):
    dest = CACHE / "espn" / f"scoreboard-{league}-{date}.json"
    return fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/scoreboard?dates={date}", dest)


def espn_summary(league: str, gid: str):
    dest = CACHE / "espn" / league / "summary" / f"{gid}.json"
    return fetch_json(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/summary?event={gid}", dest)


FOOTBALL_SCHED_MAX_AGE = float(os.environ.get("FOOTBALL_V2_SCHED_MAX_AGE", 3 * 86400))
FOOTBALL_SLOW_MAX_AGE = float(os.environ.get("FOOTBALL_V2_SLOW_MAX_AGE", 6 * 3600))
FOOTBALL_SCOREBOARD_EVENTS: dict[str, dict] = defaultdict(dict)


def remember_football_scoreboard(league: str, payload) -> None:
    for ev in (payload or {}).get("events") or []:
        if isinstance(ev, dict) and ev.get("id"):
            FOOTBALL_SCOREBOARD_EVENTS[league][str(ev["id"])] = ev


def overlay_football_scoreboard(schedule, league: str, fetched_at: float):
    """用本輪記分板更新已保存的本季球隊賽程／未來賽程：同一場以記分板為準，保存後新增的場次補進去。"""
    events = FOOTBALL_SCOREBOARD_EVENTS.get(league) or {}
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


def persisted_schedule(league: str, team_id: str, season: int, fixtures: bool, dest: Path, url: str):
    store = espn_persist.football_dir()
    key = f"sched/{league}/{team_id}-{season}" + ("-fixtures" if fixtures else "")
    current = season >= 2026
    if not dest.exists():
        saved = espn_persist.load_schedule("football", store, key, FOOTBALL_SCHED_MAX_AGE if current else None)
        if saved is not None:
            count_stat("espnCacheHits")
            payload = saved[0]
            if current:
                payload = overlay_football_scoreboard(payload, league, saved[1])
            return payload
    payload = fetch_json(url, dest)
    if isinstance(payload, dict):
        espn_persist.save(store, key, payload)
    return payload


def espn_schedule(league: str, team_id: str, season: int):
    dest = CACHE / "espn" / league / "sched" / f"{team_id}-{season}.json"
    return persisted_schedule(
        league, team_id, season, False, dest,
        f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams/{team_id}/schedule?season={season}",
    )


def espn_fixtures(league: str, team_id: str, season: int):
    dest = CACHE / "espn" / league / "sched" / f"{team_id}-{season}-fixtures.json"
    return persisted_schedule(
        league, team_id, season, True, dest,
        f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams/{team_id}/schedule?season={season}&fixture=true",
    )


_FPL_INJ_CACHE = None
FPL_TO_ESPN = {
    "arsenal": "359", "aston villa": "362", "bournemouth": "349", "brentford": "337",
    "brighton": "331", "burnley": "379", "chelsea": "363", "crystal palace": "384",
    "everton": "368", "fulham": "370", "ipswich": "373", "ipswich town": "373", "leeds": "357",
    "coventry city": "388", "hull city": "306",
    "leicester": "375", "liverpool": "364", "man city": "382", "man utd": "360",
    "newcastle": "361", "nott'm forest": "393", "southampton": "376", "spurs": "367",
    "sunderland": "366", "west ham": "371", "wolves": "380",
}


def translate_injury_news(news):
    news = str(news or "").strip()
    phrases = {
        "Knock": "碰撞受傷", "Illness": "身體不適", "Thigh injury": "大腿受傷",
        "Hamstring injury": "大腿後側受傷", "Calf injury": "小腿受傷", "Hip injury": "髖部受傷",
        "Knee injury": "膝部受傷", "Ankle injury": "腳踝受傷", "Foot injury": "腳部受傷",
        "Muscle injury": "肌肉受傷", "Back injury": "背部受傷", "Head injury": "頭部受傷",
        "Unspecified injury": "受傷", "Concussion": "腦震盪", "Suspended": "停賽",
        "Unknown return date": "復出日期未定",
    }
    def translate(part):
        if part in phrases:
            return phrases[part]
        chance = re.fullmatch(r"(\d+)% chance of playing", part)
        if chance:
            return f"預計上場機會 {chance[1]}%"
        date = re.fullmatch(r"(Expected back|Suspended until) (\d+) ([A-Za-z]{3})", part)
        if date:
            months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
            if date[3] in months:
                label = "預計復出" if date[1] == "Expected back" else "停賽至"
                return f"{label} {months.index(date[3]) + 1} 月 {date[2]} 日"
        return part
    parts = news.split(" - ")
    translated = [translate(part) for part in parts]
    return news if translated == parts else "・".join(translated)


def fpl_injuries_by_espn_id() -> dict[str, list[dict]]:
    global _FPL_INJ_CACHE
    if _FPL_INJ_CACHE is not None:
        return _FPL_INJ_CACHE
    out: dict[str, list[dict]] = defaultdict(list)
    try:
        data = fetch_json("https://fantasy.premierleague.com/api/bootstrap-static/", CACHE / "fpl-bootstrap.json")
        teams = {t["id"]: (t.get("name") or "").strip().lower() for t in (data.get("teams") or [])}
        st_map = {"i": "傷缺", "d": "出賽未定", "s": "停賽"}
        for el in data.get("elements") or []:
            st = st_map.get(el.get("status"))
            if not st:
                continue
            eid = FPL_TO_ESPN.get(teams.get(el.get("team"), ""))
            if not eid:
                continue
            full = f"{el.get('first_name') or ''} {el.get('second_name') or ''}".strip() or (el.get("web_name") or "")
            zh = names().player(eid, full) or names().player(eid, el.get("web_name") or "") or full
            out[eid].append({
                "name": zh,
                "status": st,
                "apps": None,
                "starts": el.get("starts"),
                "goals": el.get("goals_scored"),
                "assists": el.get("assists"),
                "minutes": el.get("minutes"),
                "note": translate_injury_news(el.get("news")),
            })
    except Exception:
        pass
    _FPL_INJ_CACHE = out
    return out


_CARDS_CACHE = None


def football_cards_raw() -> dict:
    global _CARDS_CACHE
    if _CARDS_CACHE is not None:
        return _CARDS_CACHE
    p = DATA / "football-cards" / "2026.json"
    _CARDS_CACHE = load_json(p) if p.exists() else {}
    return _CARDS_CACHE


def referee_season_detail(ref_en: str | None) -> dict:
    if not ref_en:
        return {"domestic": "", "international": "", "cup": "", "detail": ""}
    key = ref_en.strip().lower()
    dom_y = dom_r = dom_n = 0
    intl_y = intl_r = intl_n = 0
    for row in (football_cards_raw().get("matches") or {}).values():
        ref = row.get("referee") or {}
        rkey = str(ref.get("key") or ref.get("name") or "").strip().lower()
        if rkey != key:
            continue
        y = sum(row.get("yellow") or [0, 0])
        r = sum(row.get("red") or [0, 0])
        if str(row.get("league") or "").startswith("uefa."):
            intl_n += 1; intl_y += y; intl_r += r
        else:
            dom_n += 1; dom_y += y; dom_r += r
    def fmt(n, y, r):
        return f"本季 {n} 場，場均黃牌 {y/n:.2f} 張、紅牌 {r/n:.2f} 張" if n else ""
    dom = fmt(dom_n, dom_y, dom_r)
    intl = fmt(intl_n, intl_y, intl_r)
    return {"domestic": dom, "international": intl, "cup": "", "detail": dom or intl}


def espn_standings(league: str):
    dest = CACHE / "espn" / f"standings-{league}.json"
    store = espn_persist.football_dir()
    key = f"standings/{league}"
    if not dest.exists():
        saved = espn_persist.load(store, key, FOOTBALL_SLOW_MAX_AGE)
        if saved is not None:
            count_stat("espnCacheHits")
            return saved[0]
    payload = fetch_json(f"https://site.api.espn.com/apis/v2/sports/soccer/{league}/standings", dest)
    if isinstance(payload, dict):
        espn_persist.save(store, key, payload)
    return payload


def score_value(raw) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, dict):
        raw = raw.get("value", raw.get("displayValue"))
    try:
        return int(float(raw))
    except (TypeError, ValueError):
        return None


def parse_schedule_event(ev: dict, league: str, season: int | None = None) -> dict | None:
    comp = (ev.get("competitions") or [{}])[0]
    sides = {c.get("homeAway"): c for c in comp.get("competitors") or []}
    if "away" not in sides or "home" not in sides:
        return None
    game_status = comp.get("status") or ev.get("status") or {}
    status = game_status.get("type") or {}
    home_id = str((sides["home"].get("team") or {}).get("id") or "")
    away_id = str((sides["away"].get("team") or {}).get("id") or "")
    return {
        "id": str(ev.get("id")),
        "league": league,
        "start": ev.get("date") or comp.get("date"),
        "homeId": home_id,
        "awayId": away_id,
        "homeScore": score_value(sides["home"].get("score")),
        "awayScore": score_value(sides["away"].get("score")),
        "completed": bool(status.get("completed") or status.get("state") == "post" and status.get("completed") is not False),
        "live": status.get("state") == "in",
        "clock": game_status.get("displayClock") or "",
        "period": game_status.get("period"),
        "neutralSite": comp.get("neutralSite"),
        "winnerSide": next((side for side in ("away", "home") if sides[side].get("winner")), ""),
        "venueInfo": comp.get("venue") or {},
        "venue": (comp.get("venue") or {}).get("fullName"),
        "city": venue_city(comp.get("venue") or {}),
        "season": season or (ev.get("season") or {}).get("year"),
    }


def collect_league_games(league: dict, dates_tw: list[str]) -> list[dict]:
    games = []
    seen = set()
    for date in utc_dates_for_window(dates_tw):
        try:
            payload = espn_scoreboard(league["id"], date)
            remember_football_scoreboard(league["id"], payload)
        except RuntimeError:
            raise
        except Exception as err:
            print("  賽程失敗", league["id"], date, err)
            PARTIAL_ERRORS.append(f"{league['id']} {date}: {err}")
            continue
        for ev in payload.get("events") or []:
            parsed = parse_schedule_event(ev, league["id"])
            if not parsed or parsed["id"] in seen:
                continue
            if tw_date(parsed["start"]) not in dates_tw:
                continue
            seen.add(parsed["id"])
            week = ev.get("week") or {}
            parsed["round"] = f"第 {week['number']} 輪" if week.get("number") else None
            games.append(parsed)
    games.sort(key=lambda g: g["start"])
    return games


def stat_map(team_block: dict) -> dict:
    out = {}
    for row in team_block.get("statistics") or []:
        out[row.get("name")] = row.get("value") if row.get("value") is not None else row.get("displayValue")
    return out


def as_num(value):
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def minute_bucket(clock: str | None, period: int | None) -> int | None:
    text = str(clock or "")
    match = re.search(r"(\d+)", text)
    if not match:
        return None
    minute = int(match.group(1))
    if period == 1 or minute <= 45:
        if minute <= 15:
            return 0
        if minute <= 30:
            return 1
        return 2
    if minute <= 60:
        return 3
    if minute <= 75:
        return 4
    return 5


def parse_summary(summary: dict, league: str, history: dict, corners: dict, cards: dict) -> dict | None:
    try:
        header = summary["header"]["competitions"][0]
        competitors = {c["homeAway"]: c for c in header["competitors"]}
    except (KeyError, TypeError, IndexError):
        return None
    gid = str(header.get("id") or as_dict(summary.get("header")).get("id"))
    home = competitors.get("home") or {}
    away = competitors.get("away") or {}
    home_id = str((home.get("team") or {}).get("id") or "")
    away_id = str((away.get("team") or {}).get("id") or "")
    hist = history.get(f"{league}/{gid}") or {}
    ht = hist.get("half")
    if not ht:
        def half_score(side):
            lines = side.get("linescores") or []
            if not lines:
                return None
            return score_value(lines[0])
        hh, ah = half_score(home), half_score(away)
        ht = [hh, ah] if hh is not None and ah is not None else None
    teams_box = {str((t.get("team") or {}).get("id")): t for t in (summary.get("boxscore") or {}).get("teams") or []}
    home_stats = stat_map(teams_box.get(home_id) or {})
    away_stats = stat_map(teams_box.get(away_id) or {})
    for stats in (home_stats, away_stats):
        for key in ("blockedShots", "saves", "foulsCommitted", "penaltyKickShots", "penaltyKickGoals"):
            stats[key] = as_num(stats.get(key))
    events = summary.get("keyEvents") or []
    goals = []
    event_stats = {side: defaultdict(int) for side in ("home", "away")}
    red_events, pen_players = [], defaultdict(int)
    substitutions = {"home": [], "away": []}
    player_times = defaultdict(dict)
    running = {"home": 0, "away": 0}
    for ev in events:
        kind = as_dict(ev.get("type")).get("type") or ""
        tid = str(as_dict(ev.get("team")).get("id") or "")
        side = {home_id: "home", away_id: "away"}.get(tid)
        if not side:
            continue
        clock = as_dict(ev.get("clock")).get("displayValue")
        period = as_dict(ev.get("period")).get("number")
        if period and period > 4:
            continue
        minute = re.match(r"\d+", clock or "")
        athletes = [as_dict(part.get("athlete")) for part in ev.get("participants") or []]
        player = athletes[0] if athletes else {}
        counts = event_stats[side]
        if ev.get("scoringPlay") or kind.startswith("goal") or kind in {"own-goal", "penalty---scored"}:
            running[side] += 1
        if kind == "penalty---scored" and player.get("id"):
            pen_players[str(player["id"])] += 1
        if kind == "yellow-card" and period == 1:
            counts["htYellow"] += 1
        if "red-card" in kind or "second-yellow" in kind:
            second = kind in {"yellow-red-card", "second-yellow-card"} or "second yellow" in (ev.get("text") or "").lower()
            counts["secondYellow" if second else "directRed"] += 1
            if second and period == 1:
                counts["htYellow"] += 1
            red_events.append({
                "side": side, "minute": clock, "scoreAtRed": f"{running['away']} : {running['home']}" if events[0].get("type", {}).get("type") == "kickoff" else None,
                "player": names().player(tid, player.get("displayName") or "") or player.get("displayName"),
            })
        if kind == "substitution" and minute:
            value = int(minute.group())
            substitutions[side].append(value)
            for athlete, key in zip(athletes, ("subInMin", "subOutMin")):
                if athlete.get("id"):
                    player_times[str(athlete["id"])][key] = value
    full_events = any(as_dict(ev.get("type")).get("type") == "end-regular-time" for ev in events)
    end_event = next((ev for ev in reversed(events)
                      if as_dict(ev.get("type")).get("type") in {"end-regular-time", "match-end", "end-extra-time"}
                      and ev.get("wallclock")), {})
    status = as_dict(header.get("status"))
    detail = str(as_dict(status.get("type")).get("detail") or "").upper()
    status_name = str(as_dict(status.get("type")).get("name") or "").upper()
    extra_time = bool(re.search(r"\b(AET|FT-PENS|PEN|PENS)\b|AFTER EXTRA TIME|PENALTY SHOOTOUT", detail)
                      or re.search(r"(?:AET|_ET|EXTRA_TIME|_PEN)", status_name)
                      or (as_num(status.get("period")) or 0) > 2)
    red_home = red_away = 0
    own_home = own_away = 0
    for ev in events:
        kind = ((ev.get("type") or {}).get("type") or "")
        team_id = str(((ev.get("team") or {}).get("id") or ""))
        if kind.startswith("goal") or kind in {"own-goal", "penalty---scored"} or ev.get("scoringPlay"):
            clock = ((ev.get("clock") or {}).get("displayValue"))
            period = ((ev.get("period") or {}).get("number"))
            text = (ev.get("text") or "") + " " + (ev.get("shortText") or "")
            if period and period > 4:
                continue
            own = kind == "own-goal" or "own goal" in text.lower() or "烏龍" in text
            goals.append({"teamId": team_id, "clock": clock, "period": period, "own": own})
            if own:
                if team_id == home_id:
                    own_home += 1
                elif team_id == away_id:
                    own_away += 1
        if "red" in kind or "second-yellow" in kind:
            if team_id == home_id:
                red_home += 1
            elif team_id == away_id:
                red_away += 1
    first_goal = hist.get("firstGoal")
    if not first_goal and goals:
        first_goal = goals[0]["teamId"]
    players = {"home": [], "away": []}
    starters = {"home": [], "away": []}
    rosters = {"home": [], "away": []}
    for block in summary.get("rosters") or []:
        side = block.get("homeAway")
        if side not in players:
            continue
        team_id = str((block.get("team") or {}).get("id") or "")
        for item in block.get("roster") or []:
            ath = item.get("athlete") or {}
            stats = {st.get("name"): st.get("value") for st in item.get("stats") or []}
            apps = as_num(stats.get("appearances")) or 0
            row = {
                "id": str(ath.get("id") or ""),
                "english": ath.get("displayName") or ath.get("fullName") or "",
                "name": names().player(team_id, ath.get("displayName") or ath.get("fullName") or "") or (ath.get("displayName") or ath.get("fullName") or ""),
                "starter": bool(item.get("starter")),
                "active": item.get("active"),
                "subbedIn": bool(item.get("subbedIn")),
                "subbedOut": bool(item.get("subbedOut")),
                "fouls": as_num(stats.get("foulsCommitted")),
                "subInMin": None, "subOutMin": None,
                **player_times.get(str(ath.get("id")), {}),
                "apps": 1 if apps or item.get("starter") or item.get("subbedIn") else 0,
                "goals": int(as_num(stats.get("totalGoals")) or 0),
                "assists": int(as_num(stats.get("goalAssists")) or 0),
                "shots": int(as_num(stats.get("totalShots")) or 0),
                "sot": int(as_num(stats.get("shotsOnTarget")) or 0),
                "yellow": int(as_num(stats.get("yellowCards")) or 0),
                "red": int(as_num(stats.get("redCards")) or 0),
                "own": int(as_num(stats.get("ownGoals")) or 0),
            }
            rosters[side].append(row)
            if row["apps"] or row["starter"]:
                players[side].append(row)
            if row["starter"] and row["name"]:
                starters[side].append(row["name"])
    corner_row = corners.get(f"{league}/{gid}") or {}
    card_row = cards.get(f"{league}/{gid}") or {}
    venue = ((summary.get("gameInfo") or {}).get("venue") or {})
    officials = (summary.get("gameInfo") or {}).get("officials") or []
    referee = None
    if officials:
        referee = officials[0].get("displayName") or officials[0].get("fullName")
    if not referee:
        referee = ((card_row.get("referee") or {}).get("name"))
    odds = ((summary.get("pickcenter") or summary.get("odds") or [None])[0]) or {}
    return {
        "id": gid,
        "league": league,
        "start": header.get("date"),
        "endedAt": header.get("endDate") or end_event.get("wallclock"),
        "homeId": home_id,
        "awayId": away_id,
        "homeScore": score_value(home.get("score")) if score_value(home.get("score")) is not None else (hist.get("score") or [None, None])[0],
        "awayScore": score_value(away.get("score")) if score_value(away.get("score")) is not None else (hist.get("score") or [None, None])[1],
        "htHome": ht[0] if ht else None,
        "htAway": ht[1] if ht else None,
        "homeStats": home_stats,
        "awayStats": away_stats,
        "goals": goals,
        "neutralSite": header.get("neutralSite"),
        "extraTime": extra_time,
        "rosters": rosters,
        "redEvents": red_events,
        "penGoalPlayers": dict(pen_players),
        "eventsComplete": full_events,
        **{f"{key}{side.title()}": event_stats[side][key] if full_events or key in event_stats[side] else None
           for side in event_stats for key in ("htYellow", "directRed", "secondYellow")},
        **{f"subMinutes{side.title()}": values for side, values in substitutions.items()},
        "firstGoal": str(first_goal) if first_goal else None,
        "players": players,
        "starters": starters,
        "redHome": red_home if red_home or full_events else (card_row.get("red") or [None, None])[0],
        "redAway": red_away if red_away or full_events else (card_row.get("red") or [None, None])[1],
        "ownHome": own_home,
        "ownAway": own_away,
        "cornersHome": (corner_row.get("full") or [None, None])[0],
        "cornersAway": (corner_row.get("full") or [None, None])[1],
        "cornersHtHome": (corner_row.get("half") or [None, None])[0],
        "cornersHtAway": (corner_row.get("half") or [None, None])[1],
        "venueInfo": venue,
        "venue": venue.get("fullName"),
        "city": venue_city(venue),
        "referee": referee,
        "completed": bool(((header.get("status") or {}).get("type") or {}).get("completed")),
        "spreadHome": odds.get("spread"),
        "total": odds.get("overUnder"),
        "season": as_dict(as_dict(summary.get("header")).get("season")).get("year"),
    }


def team_side_view(box: dict, team_id: str) -> dict | None:
    if box["homeId"] == team_id:
        mine, opp = "home", "away"
        gf, ga = box["homeScore"], box["awayScore"]
        ht_for, ht_against = box["htHome"], box["htAway"]
        stats, opp_stats = box["homeStats"], box["awayStats"]
        corners, corners_against = box["cornersHome"], box["cornersAway"]
        ht_c, ht_c_against = box["cornersHtHome"], box["cornersHtAway"]
        red, red_against = box["redHome"], box["redAway"]
        own_for = box["ownHome"]
    elif box["awayId"] == team_id:
        mine, opp = "away", "home"
        gf, ga = box["awayScore"], box["homeScore"]
        ht_for, ht_against = box["htAway"], box["htHome"]
        stats, opp_stats = box["awayStats"], box["homeStats"]
        corners, corners_against = box["cornersAway"], box["cornersHome"]
        ht_c, ht_c_against = box["cornersHtAway"], box["cornersHtHome"]
        red, red_against = box["redAway"], box["redHome"]
        own_for = box["ownAway"]
    else:
        return None
    if gf is None or ga is None:
        return None
    shots = as_num(stats.get("totalShots"))
    if corners is None:
        corners = as_num(stats.get("wonCorners"))
        corners_against = as_num(opp_stats.get("wonCorners"))
    return {
        "side": "主" if mine == "home" else "客",
        "gf": int(gf),
        "ga": int(ga),
        "htFor": ht_for,
        "htAgainst": ht_against,
        "shots": shots,
        "shotsAgainst": as_num(opp_stats.get("totalShots")),
        "sot": as_num(stats.get("shotsOnTarget")),
        "sotAgainst": as_num(opp_stats.get("shotsOnTarget")),
        "corners": corners,
        "cornersAgainst": corners_against,
        "cornersHt": ht_c,
        "cornersHtAgainst": ht_c_against,
        "yellow": as_num(stats.get("yellowCards")),
        "yellowAgainst": as_num(opp_stats.get("yellowCards")),
        "red": red if red is not None else as_num(stats.get("redCards")),
        "redAgainst": red_against if red_against is not None else as_num(opp_stats.get("redCards")),
        "penFor": as_num(stats.get("penaltyKickGoals")),
        "penAgainst": as_num(opp_stats.get("penaltyKickGoals")),
        "ownFor": own_for if box.get("eventsComplete") or own_for else None,
        "ownAgainst": box.get(f"own{opp.title()}") if box.get("eventsComplete") or box.get(f"own{opp.title()}") else None,
        "blockedFor": as_num(stats.get("blockedShots")),
        "blockedAgainst": as_num(opp_stats.get("blockedShots")),
        "savesFor": as_num(stats.get("saves")),
        "savesAgainst": as_num(opp_stats.get("saves")),
        "fouls": as_num(stats.get("foulsCommitted")),
        "foulsAgainst": as_num(opp_stats.get("foulsCommitted")),
        "penWon": as_num(stats.get("penaltyKickShots")),
        "penConceded": as_num(opp_stats.get("penaltyKickShots")),
        "directRed": box.get(f"directRed{mine.title()}"),
        "secondYellow": box.get(f"secondYellow{mine.title()}"),
        "htYellowFor": box.get(f"htYellow{mine.title()}"),
        "htYellowAgainst": box.get(f"htYellow{opp.title()}"),
        "extraTime": box.get("extraTime"),
        "players": box["players"][mine],
        "starters": box["starters"][mine],
        "oppId": box["awayId"] if mine == "home" else box["homeId"],
        "firstGoal": box.get("firstGoal") == team_id,
        "firstAgainst": box.get("firstGoal") not in (None, team_id) and box.get("firstGoal") != "",
    }



def first_goal_record(rows: list[dict], scored_first: bool) -> dict | None:
    picked = [r for r in rows if (r.get("firstGoal") if scored_first else r.get("firstAgainst"))]
    if not picked:
        return None
    wins = sum(1 for r in picked if r["gf"] > r["ga"])
    draws = sum(1 for r in picked if r["gf"] == r["ga"])
    losses = sum(1 for r in picked if r["gf"] < r["ga"])
    return {
        "played": len(picked),
        "wins": wins,
        "draws": draws,
        "losses": losses,
        "record": record_text(wins, draws, losses),
    }

def form_pack(rows: list[dict], team_name: str) -> dict:
    played = len(rows)
    wins = sum(1 for r in rows if r["gf"] > r["ga"])
    draws = sum(1 for r in rows if r["gf"] == r["ga"])
    losses = sum(1 for r in rows if r["gf"] < r["ga"])
    ht_rows = [r for r in rows if r.get("htFor") is not None and r.get("htAgainst") is not None]
    def avg_field(key):
        vals = [r.get(key) for r in rows if r.get(key) is not None]
        return rnd(mean(vals), 2) if vals else None
    pack = {
        "played": played,
        "record": record_text(wins, draws, losses) if played else "",
        "wins": wins,
        "draws": draws,
        "losses": losses,
        "avgFor": rnd(mean([r["gf"] for r in rows]), 2) if rows else None,
        "avgAgainst": rnd(mean([r["ga"] for r in rows]), 2) if rows else None,
        "failToScore": sum(1 for r in rows if r["gf"] == 0),
        "cleanSheet": sum(1 for r in rows if r["ga"] == 0),
        "btts": sum(1 for r in rows if r["gf"] > 0 and r["ga"] > 0),
        "htAvgFor": rnd(mean([r["htFor"] for r in ht_rows]), 2) if ht_rows else None,
        "htAvgAgainst": rnd(mean([r["htAgainst"] for r in ht_rows]), 2) if ht_rows else None,
        "shAvgFor": rnd(mean([r["gf"] - r["htFor"] for r in ht_rows]), 2) if ht_rows else None,
        "shAvgAgainst": rnd(mean([r["ga"] - r["htAgainst"] for r in ht_rows]), 2) if ht_rows else None,
        "firstFor": sum(1 for r in rows if r.get("firstGoal")),
        "firstAgainst": sum(1 for r in rows if r.get("firstAgainst")),
        "afterFirstFor": first_goal_record(rows, True),
        "afterFirstAgainst": first_goal_record(rows, False),
        "shots": avg_field("shots"),
        "shotsAgainst": avg_field("shotsAgainst"),
        "sot": avg_field("sot"),
        "sotAgainst": avg_field("sotAgainst"),
        "corners": avg_field("corners"),
        "cornersAgainst": avg_field("cornersAgainst"),
        "yellow": avg_field("yellow"),
        "yellowAgainst": avg_field("yellowAgainst"),
        "red": rnd(sum(r["red"] or 0 for r in rows), 1) if rows else None,
        "redAgainst": rnd(sum(r["redAgainst"] or 0 for r in rows), 1) if rows else None,
        "penFor": int(sum(r["penFor"] or 0 for r in rows)) if rows else None,
        "penAgainst": int(sum(r["penAgainst"] or 0 for r in rows)) if rows else None,
        "sampleNote": f"全季 {played} 場" if played else "",
        "rows": [{
            "date": r["date"],
            "side": r["side"],
            "gf": r["gf"],
            "ga": r["ga"],
            "result": result_of(r["gf"], r["ga"]),
            "opp": r["opp"],
        } for r in rows],
    }
    def total(key):
        values = [r[key] for r in rows if r.get(key) is not None]
        return sum(values) if values else None

    def count_known(key):
        values = [r[key] for r in rows if r.get(key) is not None]
        return sum(v > 0 for v in values) if values else None

    def pct(sot, shots):
        pairs = [(r[sot], r[shots]) for r in rows if r.get(sot) is not None and r.get(shots) is not None]
        attempts = sum(t for _, t in pairs)
        return rnd(100 * sum(on for on, _ in pairs) / attempts, 1) if attempts else None

    halves = [(r["htFor"] + r["htAgainst"], r["gf"] + r["ga"] - r["htFor"] - r["htAgainst"]) for r in ht_rows]
    pen_matches = [r for r in rows if r.get("penWon") is not None and r.get("penConceded") is not None or r.get("penWon") or r.get("penConceded")]
    pack.update({
        **{k: total(k) for k in ("red", "redAgainst", "penFor", "penAgainst")},
        "sotPct": pct("sot", "shots"), "oppSotPct": pct("sotAgainst", "shotsAgainst"),
        **{k: avg_field(k) for k in ("blockedFor", "blockedAgainst", "savesFor", "savesAgainst", "foulsAgainst", "htYellowFor", "htYellowAgainst")},
        "foulsFor": avg_field("fouls"),
        "redGames": count_known("red"), "redAgainstGames": count_known("redAgainst"),
        **{k: total(k) for k in ("directRed", "secondYellow", "penWon", "penConceded", "ownFor", "ownAgainst")},
        "penGames": sum(bool(r.get("penWon") or r.get("penConceded")) for r in pen_matches) if pen_matches else None,
        "totalGoalsDist": bucket_counts([r["gf"] + r["ga"] for r in rows], 4),
        "scoredDist": bucket_counts([r["gf"] for r in rows], 3),
        "concededDist": bucket_counts([r["ga"] for r in rows], 3),
        "htTotalDist": bucket_counts([first for first, _ in halves], 2),
        "htBtts": sum(r["htFor"] > 0 and r["htAgainst"] > 0 for r in ht_rows) if ht_rows else None,
        "moreGoalsHalf": {"first": sum(f > s for f, s in halves), "second": sum(s > f for f, s in halves),
                          "equal": sum(f == s for f, s in halves)} if halves else {},
        "scoredBothHalves": sum(0 < r["htFor"] < r["gf"] for r in ht_rows) if ht_rows else None,
        "concededBothHalves": sum(0 < r["htAgainst"] < r["ga"] for r in ht_rows) if ht_rows else None,
        "matchBreakdown": [{k: r.get(k) for k in ("date", "side", "opp", "gf", "ga", "shots", "sot", "corners", "cornersAgainst", "yellow", "red", "fouls")} for r in rows],
    })
    return pack


def bucket_counts(values, cap):
    return {f"{n} 球" + ("以上" if n == cap else ""): sum(min(value, cap) == n for value in values)
            for n in range(cap + 1)} if values else {}


def dist_pack(rows: list[dict]) -> dict:
    scores = defaultdict(int)
    ht_scores = defaultdict(int)
    win_m = defaultdict(int)
    loss_m = defaultdict(int)
    htft = defaultdict(int)
    for r in rows:
        scores[f"{r['gf']} 比 {r['ga']}"] += 1
        if r.get("htFor") is not None and r.get("htAgainst") is not None:
            ht_scores[f"{r['htFor']} 比 {r['htAgainst']}"] += 1
            htft[f"{result_of(r['htFor'], r['htAgainst'])}／{result_of(r['gf'], r['ga'])}"] += 1
        if r["gf"] > r["ga"]:
            win_m[str(r["gf"] - r["ga"])] += 1
        elif r["gf"] < r["ga"]:
            loss_m[str(r["ga"] - r["gf"])] += 1
    return {
        "scores": dict(scores),
        "htScores": dict(ht_scores),
        "winMargins": dict(win_m),
        "lossMargins": dict(loss_m),
        "htft": dict(htft),
    }


def split_quarter(line: float) -> list[float]:
    units = int(round(float(line) * 4))
    if units % 2 == 0:
        return [units / 4]
    return [(units - 1) / 4, (units + 1) / 4]


def settle_spread(gf: int, ga: int, team_line: float) -> str:
    parts = []
    for half in split_quarter(team_line):
        adj = (gf - ga) + half
        if adj > 1e-9:
            parts.append(1)
        elif adj < -1e-9:
            parts.append(-1)
        else:
            parts.append(0)
    total = sum(parts)
    if len(parts) == 1:
        return "過" if total > 0 else "倒" if total < 0 else "走"
    if total == 2:
        return "過"
    if total == -2:
        return "倒"
    if total == 1:
        return "半過"
    if total == -1:
        return "半倒"
    return "走"


def settle_total(goals: int, line: float) -> str:
    parts = []
    for half in split_quarter(line):
        if goals > half + 1e-9:
            parts.append(1)
        elif goals < half - 1e-9:
            parts.append(-1)
        else:
            parts.append(0)
    total = sum(parts)
    if len(parts) == 1:
        return "開大" if total > 0 else "開小" if total < 0 else "走"
    if total == 2:
        return "開大"
    if total == -2:
        return "開小"
    if total == 1:
        return "半開大"
    if total == -1:
        return "半開小"
    return "走"


def count_text(counts: dict, keys: list[str]) -> str:
    bits = [f"{counts[k]} {k}" for k in keys if counts.get(k)]
    return " ".join(bits) if bits else ""


def ats_ou_for_team(league_rows: list[dict], team_id: str, team_name: str, lines: dict, limit=10) -> tuple[dict, dict]:
    ats_rows = []
    ou_rows = []
    ats_counts = {"過": 0, "倒": 0, "走": 0, "半過": 0, "半倒": 0}
    ou_counts = {"開大": 0, "開小": 0, "走": 0, "半開大": 0, "半開小": 0}
    sample = league_rows[-limit:] if limit else league_rows
    for row in sample:
        repo = lines.get(row["id"]) or {}
        spread = repo.get("spread")
        total = repo.get("total")
        if spread is None:
            spread = row.get("spreadHome")
        if total is None:
            total = row.get("totalLine")
        if as_num(spread) is not None:
            home_spread = float(spread)
            team_line = home_spread if row["homeId"] == team_id else -home_spread
            result = settle_spread(row["gf"], row["ga"], team_line)
            ats_counts[result] = ats_counts.get(result, 0) + 1
            ats_rows.append({
                "date": row["date"],
                "side": row["side"],
                "opp": row["opp"],
                "score": f"{row['gf']} 比 {row['ga']}",
                "line": team_line,
                "result": result,
            })
        if as_num(total) is None:
            continue
        total_line = float(total)
        goals = row["gf"] + row["ga"]
        ou_result = settle_total(goals, total_line)
        ou_counts[ou_result] = ou_counts.get(ou_result, 0) + 1
        ou_rows.append({
            "date": row["date"],
            "side": row["side"],
            "opp": row["opp"],
            "gf": row["gf"],
            "ga": row["ga"],
            "scoreText": f"{team_name} {row['gf']} 比 {row['ga']} {row['opp']}",
            "line": total_line,
            "goals": goals,
            "result": ou_result,
        })
    ats = {
        "text": count_text(ats_counts, ["過", "半過", "走", "半倒", "倒"]) if ats_rows else "",
        "counts": ats_counts,
        "rows": ats_rows,
        "missing": max(0, len(sample) - len(ats_rows)),
        "sample": len(ats_rows),
    }
    ou = {
        "text": count_text(ou_counts, ["開大", "半開大", "走", "半開小", "開小"]) if ou_rows else "",
        "counts": ou_counts,
        "rows": ou_rows,
        "sample": len(ou_rows),
    }
    return ats, ou


def american_to_decimal(value):
    try:
        ml = float(value)
    except (TypeError, ValueError):
        return None
    if ml == 0:
        return None
    if ml > 0:
        return rnd(1 + ml / 100, 2)
    return rnd(1 + 100 / abs(ml), 2)


def handicap_text(team: str, line: float) -> str:
    if abs(line) < 1e-9:
        return "平手"
    shown = str(abs(line)).replace(".0", "")
    mapping = {"0.5": "半球", "1.5": "一球半", "2.5": "兩球半", "0.25": "平半", "0.75": "半一", "1.25": "一球／球半", "1.75": "球半／兩球"}
    label = mapping.get(shown, f"{shown} 球")
    return f"{team}讓{label}" if line < 0 else f"{team}受讓{label}"


def upcoming_odds(summary: dict | None, away_name: str, home_name: str) -> str:
    if not summary:
        return ""
    block = ((summary.get("pickcenter") or summary.get("odds") or [None])[0]) or {}
    if not block:
        return ""
    spread, total = (as_num(block.get(key)) for key in ("spread", "overUnder"))
    away_ml = american_to_decimal(((block.get("awayTeamOdds") or {}).get("moneyLine")))
    home_ml = american_to_decimal(((block.get("homeTeamOdds") or {}).get("moneyLine")))
    draw_ml = american_to_decimal(((block.get("drawOdds") or {}).get("moneyLine", block.get("draw"))))
    bits = []
    if spread is not None:
        # ESPN soccer spread is home handicap
        home_line = spread
        if home_line < 0:
            bits.append(handicap_text(home_name, home_line))
        elif home_line > 0:
            bits.append(handicap_text(away_name, -home_line))
        else:
            bits.append("平手")
    if total is not None:
        bits.append(f"大小 {total:g} 球")
    money = []
    if away_ml:
        money.append(f"{away_name} {away_ml:.2f}")
    if draw_ml:
        money.append(f"和局 {draw_ml:.2f}")
    if home_ml:
        money.append(f"{home_name} {home_ml:.2f}")
    return "；".join(filter(None, ["、".join(bits), "獨贏 " + "、".join(money) if money else ""]))


TABLE_NOTES = {
    "champions league": "歐冠區",
    "champions league qualifying": "歐冠資格賽區",
    "europa league": "歐霸區",
    "europa league qualifying": "歐霸資格賽區",
    "conference league": "歐會區",
    "conference league qualifying": "歐會資格賽區",
    "europa conference league qualifying": "歐會資格賽區",
    "relegation playoff": "升降級附加賽區",
    "relegation play-off": "升降級附加賽區",
    "relegation": "降級區", "relegated": "降級區",
}


def parse_standings(payload):
    groups = payload.get("children") or [payload]
    entries = [entry for group in groups for entry in as_list(as_dict(group.get("standings")).get("entries"))]
    out = {}
    for entry in entries:
        tid = str(as_dict(entry.get("team")).get("id") or "")
        stats = {row.get("name"): row.get("value") if row.get("value") is not None else row.get("displayValue")
                 for row in entry.get("stats") or []}
        if not tid:
            continue
        rank, points = (as_num(stats.get(key)) for key in ("rank", "points"))
        note = str(as_dict(entry.get("note")).get("description") or "").strip().casefold()
        out[tid] = {"rank": int(rank) if rank is not None else None,
                    "points": int(points) if points is not None else None,
                    "played": as_num(stats.get("gamesPlayed")), "zone": TABLE_NOTES.get(note)}
    return out


@lru_cache(maxsize=None)
def standings_map(league_id: str) -> dict:
    try:
        result = parse_standings(espn_standings(league_id))
        if result:
            return result
    except RuntimeError:
        raise
    except Exception as err:
        print("  積分榜失敗", league_id, err)
    today = load_json(DATA / "today.json") if (DATA / "today.json").exists() else {}
    for league in today.get("leagues", []):
        if league.get("id") == league_id:
            return {str(row["team"]["id"]): {key: row.get(key) for key in ("rank", "points", "played")}
                    for row in as_list(as_dict(league.get("standings")).get("value"))
                    if as_dict(row.get("team")).get("id")}
    return {}


@lru_cache(maxsize=1)
def venue_catalog():
    return load_json(DATA / "europe-venues.json")


def venue_pair(venue: str | None, city: str | None, venue_id=None) -> tuple[str, str]:
    known = VENUE_ZH.get(venue) or venue_catalog()["venues"].get(str(venue_id)) or ("", "")
    city_name = CITY_ZH.get(city) or venue_catalog()["cities"].get(city)
    # Catalog corrections and translations use the venue's exact ESPN ID.
    return known[0] or venue or "", city_name or city or known[1] or ""


def player_season(boxes: list[dict], team_id: str) -> dict:
    store = {}
    team_goals = 0
    own_for = 0
    player_goals = 0
    for box in boxes:
        view = team_side_view(box, team_id)
        if not view:
            continue
        team_goals += view["gf"]
        own_for += view.get("ownFor") or 0
        for p in view["players"]:
            if not p.get("name"):
                continue
            rec = store.setdefault(p["id"] or p["name"], {
                "name": p["name"], "apps": 0, "starts": 0, "goals": 0, "yellow": 0, "red": 0,
                "assists": 0, "shots": 0, "sot": 0, "key": False,
            })
            rec["apps"] += 1
            rec["starts"] += 1 if p.get("starter") else 0
            rec["goals"] += p.get("goals") or 0
            rec["assists"] += p.get("assists") or 0
            rec["shots"] += p.get("shots") or 0
            rec["sot"] += p.get("sot") or 0
            rec["yellow"] += p.get("yellow") or 0
            rec["red"] += p.get("red") or 0
            player_goals += p.get("goals") or 0
    rows = sorted(store.values(), key=lambda r: (-r["goals"], -r["assists"], -r["shots"], -r["apps"], r["name"]))
    key = rows[:8]
    for row in key:
        row["key"] = True
    other = rows[8:]
    top2 = rows[:2]
    top2_goals = sum(p["goals"] for p in top2)
    share = rnd(100 * top2_goals / team_goals, 1) if team_goals else None
    note = f"含對手烏龍球 {own_for} 球" if own_for else None
    return {
        "players": rows,
        "teamGoals": team_goals,
        "top2": top2,
        "top2Goals": top2_goals,
        "top2Share": share,
        "playerGoals": player_goals,
        "ownGoalsFor": own_for,
        "ownGoalNote": note,
        "keyPlayers": key,
        "otherPlayers": other,
    }


def periods_pack(boxes: list[dict], team_id: str) -> dict:
    scored, conceded, for_games, against_games, first = ([0] * 6 for _ in range(5))
    stoppage_for, stoppage_against = [0, 0], [0, 0]
    matches = missing = 0
    for box in boxes:
        view = team_side_view(box, team_id)
        if not view:
            continue
        goals = [goal for goal in box.get("goals", []) if goal.get("period") in (None, 1, 2)]
        if not goals and (view["gf"] or view["ga"]):
            missing += 1
            continue
        matches += 1
        hit_for, hit_against = set(), set()
        for i, goal in enumerate(goals):
            bucket = minute_bucket(goal.get("clock"), goal.get("period"))
            if bucket is None:
                continue
            if i == 0:
                first[bucket] += 1
            own = goal.get("teamId") == team_id
            (scored if own else conceded)[bucket] += 1
            (hit_for if own else hit_against).add(bucket)
            if "+" in str(goal.get("clock")):
                (stoppage_for if own else stoppage_against)[int(bucket >= 3)] += 1
        for bucket in hit_for:
            for_games[bucket] += 1
        for bucket in hit_against:
            against_games[bucket] += 1
    note = None
    total = sum(scored)
    peak = max(range(6), key=scored.__getitem__)
    if total and scored[peak] / total >= .4:
        note = f"全季有時間資料的進球，{PERIOD_LABELS[peak]}占 {round(100 * scored[peak] / total)}%。"
    elif total:
        for label, amount in (("上半場", sum(scored[:3])), ("下半場", sum(scored[3:]))):
            if amount / total >= .65:
                note = f"全季有時間資料的進球，{label}占 {round(100 * amount / total)}%。"
    return {"for": scored, "against": conceded, "matches": matches, "missing": missing,
            "forGames": for_games, "againstGames": against_games, "firstGoalPeriodDist": first,
            "stoppageFor": stoppage_for, "stoppageAgainst": stoppage_against, "concentrationNote": note}


def corners_pack(rows: list[dict]) -> dict:
    def avg(key):
        vals = [r.get(key) for r in rows if r.get(key) is not None]
        return rnd(mean(vals), 2) if vals else None
    totals, ht_tot, sh_tot, ht_for, ht_against, sh_for, sh_against = [], [], [], [], [], [], []
    for r in rows:
        if r.get("corners") is None or r.get("cornersAgainst") is None:
            continue
        totals.append(r["corners"] + r["cornersAgainst"])
        if r.get("cornersHt") is not None and r.get("cornersHtAgainst") is not None:
            ht_tot.append(r["cornersHt"] + r["cornersHtAgainst"])
            ht_for.append(r["cornersHt"])
            ht_against.append(r["cornersHtAgainst"])
            sh_for.append(r["corners"] - r["cornersHt"])
            sh_against.append(r["cornersAgainst"] - r["cornersHtAgainst"])
            sh_tot.append((r["corners"] - r["cornersHt"]) + (r["cornersAgainst"] - r["cornersHtAgainst"]))
    return {
        "avgTotal": rnd(mean(totals), 2) if totals else None,
        "avgHtTotal": rnd(mean(ht_tot), 2) if ht_tot else None,
        "avgShTotal": rnd(mean(sh_tot), 2) if sh_tot else None,
        "avgHtFor": rnd(mean(ht_for), 2) if ht_for else None,
        "avgHtAgainst": rnd(mean(ht_against), 2) if ht_against else None,
        "avgShFor": rnd(mean(sh_for), 2) if sh_for else None,
        "avgShAgainst": rnd(mean(sh_against), 2) if sh_against else None,
        "sample": len(totals),
        "totalDist": dict(zip(("8 角以下", "9–10 角", "11–12 角", "13 角以上"),
                              (sum(t <= 8 for t in totals), sum(9 <= t <= 10 for t in totals),
                               sum(11 <= t <= 12 for t in totals), sum(t >= 13 for t in totals)))) if totals else {},
        "moreTieLess": {key: sum(compare(r["corners"], r["cornersAgainst"]) for r in rows
                                  if r.get("corners") is not None and r.get("cornersAgainst") is not None)
                        for key, compare in (("more", lambda a,b: a > b), ("tie", lambda a,b: a == b), ("less", lambda a,b: a < b))} if totals else {},
    }


def last_lineup(boxes: list[dict], team_id: str) -> dict:
    if not boxes:
        return {"date": "", "starters": []}
    last = boxes[-1]
    view = team_side_view(last, team_id)
    starters = (view or {}).get("starters") or []
    return {"date": tw_date(last["start"]), "starters": starters or []}


def rest_pack(all_rows: list[dict], team_name: str, game_start: str) -> dict:
    if not all_rows:
        return {
            "lastExtraTime": None,
            "lastDate": "", "lastLeague": "", "lastSide": "", "lastOpp": "",
            "lastScore": "", "restDays": None, "hours": None, "matchesLast14": None,
            "matchesLast14Note": "", "lastScoreText": "",
        }
    last = all_rows[-1]
    start = tw_dt(game_start)
    last_dt = tw_dt(last["start"])
    rest_days = (start.date() - last_dt.date()).days - 1
    hours = rnd((start - last_dt).total_seconds() / 3600, 0)
    window_start = start - timedelta(days=14)
    last14 = [r for r in all_rows if tw_dt(r["start"]) >= window_start]
    return {
        "lastExtraTime": last.get("extraTime"),
        "lastDate": last["date"],
        "lastLeague": last["leagueName"],
        "lastSide": last["side"],
        "lastOpp": last["opp"],
        "lastScore": f"{last['gf']} 比 {last['ga']}",
        "restDays": rest_days,
        "hours": hours,
        "matchesLast14": len(last14),
        "matchesLast14Note": f"{window_start.strftime('%Y/%m/%d')} 至 {start.strftime('%Y/%m/%d')} 共 {len(last14)} 場",
        "lastScoreText": score_text(team_name, last["gf"], last["ga"], last["opp"]),
    }


def next_games(schedule: list[dict], team_id: str, game_start: str, limit: int = 3) -> list[dict]:
    rows = []
    for ev in schedule:
        if ev["start"] <= game_start or ev.get("completed"):
            continue
        opp_id = ev["awayId"] if ev["homeId"] == team_id else ev["homeId"]
        opp = names().team(opp_id)
        if not opp:
            continue
        rows.append({
            "date": tw_date(ev["start"]),
            "time": tw_clock(ev["start"]),
            "league": LEAGUE_NAME.get(ev["league"], ""),
            "side": "主" if ev["homeId"] == team_id else "客",
            "opp": opp,
        })
        if len(rows) >= limit:
            break
    return rows


def h2h_pack(boxes: list[dict], away_id: str, home_id: str, away_name: str, home_name: str, game_start: str) -> dict:
    cutoff = tw_dt(game_start) - timedelta(days=365 * 3 + 2)
    matches = []
    for box in sorted(boxes, key=lambda b: b["start"], reverse=True):
        if {box["homeId"], box["awayId"]} != {away_id, home_id}:
            continue
        if tw_dt(box["start"]) >= tw_dt(game_start) or tw_dt(box["start"]) < cutoff:
            continue
        if box.get("homeScore") is None or box.get("awayScore") is None:
            continue
        home_name_m = names().team(box["homeId"])
        away_name_m = names().team(box["awayId"])
        if not home_name_m or not away_name_m:
            continue
        ht_home = box.get("htHome")
        ht_away = box.get("htAway")
        matches.append({
            "date": tw_date(box["start"]),
            "year": tw_dt(box["start"]).strftime("%Y"),
            "league": LEAGUE_NAME.get(box["league"], ""),
            "home": home_name_m,
            "away": away_name_m,
            "ftHome": int(box["homeScore"]),
            "ftAway": int(box["awayScore"]),
            "ht": f"{ht_home} 比 {ht_away}" if ht_home is not None and ht_away is not None else "",
            "htHome": ht_home,
            "htAway": ht_away,
            "redHome": box.get("redHome") if box.get("redHome") is not None else as_num(box["homeStats"].get("redCards")),
            "redAway": box.get("redAway") if box.get("redAway") is not None else as_num(box["awayStats"].get("redCards")),
            "extra": "含延長賽" if box.get("extraTime") else None,
            **{key: [as_num(box[f"{side}Stats"].get(stat)) for side in ("away", "home")]
               for key, stat in (("shots", "totalShots"), ("sot", "shotsOnTarget"), ("yellow", "yellowCards"))},
            "corners": [box.get(f"corners{side.title()}") if box.get(f"corners{side.title()}") is not None
                        else as_num(box[f"{side}Stats"].get("wonCorners")) for side in ("away", "home")],
            "redEvents": box.get("redEvents", []),
        })
    away_wins = draws = home_wins = 0
    for m in matches:
        winner = None
        if m["ftHome"] > m["ftAway"]:
            winner = m["home"]
        elif m["ftAway"] > m["ftHome"]:
            winner = m["away"]
        if winner is None:
            draws += 1
        elif winner == away_name:
            away_wins += 1
        elif winner == home_name:
            home_wins += 1
    league_counts = defaultdict(int)
    for m in matches:
        league_counts[m["league"]] += 1
    detail = "、".join(f"{name} {count} 場" for name, count in league_counts.items()) or ""
    return {
        "awayWins": away_wins,
        "homeWins": home_wins,
        "cityWins": away_wins,
        "newcastleWins": home_wins,
        "draws": draws,
        "matches": matches,
        "detail": f"近三年交手 {len(matches)} 場。" if matches else "",
        "compNote": f"其中{detail}。每場上半場比分與紅牌已列在上方。" if matches else "",
    }


SEASON_TOTALS = {"eng.1": 38, "esp.1": 38, "ita.1": 38, "ger.1": 34, "fra.1": 34,
                 "aus.1": 26, "uefa.champions": 8}
TIER_LABELS = {"top": "前段強隊", "mid": "中段球隊", "bot": "後段球隊"}
REST_LABELS = {"short": "短休 0–3 天", "normal": "正常休 4–5 天", "long": "充裕休 6 天以上"}


def comparison_history(league, boxes, standings, lines):
    path = ROOT / "ledger" / f"{league['id']}-2026.json"
    ledger = load_json(path).get("games", []) if path.exists() else []
    games, markets = {}, dict(lines)
    teams = set(standings)
    for entry in ledger:
        gid, away, home = str(entry["id"]), str(entry["away"]), str(entry["home"])
        teams.update((away, home))
        score = entry.get("espn")
        if isinstance(score, list) and len(score) == 2 and all(isinstance(n, int) for n in score):
            games[gid] = (tw_dt(entry["start"]), gid, away, home, *score)
        international = as_dict(entry.get("international"))
        market = {key: as_num(international.get(key)) for key in ("spread", "total")}
        market.update({k: v for k, v in as_dict(lines.get(gid)).items() if v is not None})
        markets[gid] = market
    for gid, box in boxes.items():
        if box.get("league") != league["id"] or box.get("season") != league["espnSeasons"][-1]:
            continue
        away, home = box["awayId"], box["homeId"]
        teams.update((away, home))
        if box.get("completed") and not box.get("extraTime") and None not in (box.get("awayScore"), box.get("homeScore")):
            games[gid] = (tw_dt(box["start"]), gid, away, home, box["awayScore"], box["homeScore"])
    return sorted(games.values()), teams, markets


def comparison_packs(league, boxes, standings, lines, start, away_id, home_id, schedules):
    games, teams, markets = comparison_history(league, boxes, standings, lines)
    card_matches = football_cards_raw().get("matches") or {}
    def known_by(game):
        start, gid = game[:2]
        card = as_dict(card_matches.get(f"{league['id']}/{gid}"))
        finish = as_dict(boxes.get(gid)).get("endedAt") or card.get("endedAt")
        if finish and start < tw_dt(finish):
            return tw_dt(finish)
        # A ledger kickoff with no finish timestamp cannot establish an early
        # same-day result. Make it eligible on the following UTC date.
        return (start.astimezone(timezone.utc) + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    # Points, goal difference, goals scored, wins, draws, losses.
    table = {tid: [0] * 6 for tid in teams}
    rows = {away_id: [], home_id: []}

    def ranks():
        order = sorted(table, key=lambda tid: tuple(-v for v in table[tid][:3]))
        result = {}
        for i, tid in enumerate(order):
            result[tid] = result[order[i - 1]] if i and table[tid][:3] == table[order[i - 1]][:3] else i + 1
        return result

    def tier(rank):
        if rank is None:
            return None
        # Round up each cutoff. Equal points, difference and goals share a rank.
        return "top" if rank <= math.ceil(len(teams) / 3) else "mid" if rank <= math.ceil(len(teams) * 2 / 3) else "bot"

    def rest_context(when, schedule):
        prior = [box for box in schedule if tw_dt(box["start"]) < when]
        days = max(0, (when.date() - tw_dt(prior[-1]["start"]).date()).days - 1) if prior else None
        after_euro = any(box["league"].startswith("uefa.") and tw_dt(box["start"]).astimezone(timezone.utc).weekday() in (1, 2, 3)
                         and when - tw_dt(box["start"]) <= timedelta(days=4) for box in prior)
        return (None if days is None else "short" if days <= 3 else "normal" if days <= 5 else "long"), after_euro

    kickoff = tw_dt(start)
    by_time = defaultdict(list)
    candidates = ((known_by(game), game) for game in games if game[0] < kickoff)
    settled = sorted((finish, game) for finish, game in candidates if finish <= kickoff)
    for _, game in settled:
        by_time[game[0]].append(game)
    timeline = iter(settled)
    pending = next(timeline, None)

    def advance(until):
        nonlocal pending
        while pending and pending[0] <= until:
            _, (_, _, away, home, ag, hg) = pending
            for tid, gf, ga in ((away, ag, hg), (home, hg, ag)):
                wins, draws, losses = int(gf > ga), int(gf == ga), int(gf < ga)
                for j, value in enumerate((3 * wins + draws, gf - ga, gf, wins, draws, losses)):
                    table[tid][j] += value
            pending = next(timeline, None)

    for when, same_time in sorted(by_time.items()):
        advance(when)
        before = ranks() if any(sum(rec[3:]) for rec in table.values()) else {}
        for _, gid, away, home, ag, hg in same_time:
            box = boxes.get(gid) or {}
            for tid, opp, gf, ga, side in ((away, home, ag, hg, "客"), (home, away, hg, ag, "主")):
                if tid not in rows:
                    continue
                bucket, euro = rest_context(when, schedules[tid])
                rows[tid].append({
                    "id": gid, "date": when.strftime("%Y/%m/%d"), "start": when.isoformat(),
                    "side": side, "oppId": opp, "opp": names().team(opp) or "", "gf": gf, "ga": ga,
                    "oppRankBefore": before.get(opp), "oppRecordBefore": record_text(*table[opp][3:]),
                    "tier": tier(before.get(opp)), "bucket": bucket, "euro": euro, "homeId": home,
                    "spreadHome": box.get("spreadHome"), "totalLine": box.get("total"),
                })
    advance(kickoff)

    def summary(sample, tid):
        wins = sum(r["gf"] > r["ga"] for r in sample)
        draws = sum(r["gf"] == r["ga"] for r in sample)
        losses = len(sample) - wins - draws
        ats, ou = ats_ou_for_team(sample, tid, names().team(tid) or "", markets, limit=None)
        ats.pop("rows")
        ou.pop("rows")
        return {"games": len(sample), "wins": wins, "draws": draws, "losses": losses,
                "record": record_text(wins, draws, losses) if sample else None,
                "avgFor": rnd(mean([r["gf"] for r in sample])),
                "avgAgainst": rnd(mean([r["ga"] for r in sample])),
                "net": rnd(mean([r["gf"] - r["ga"] for r in sample])), "ats": ats, "ou": ou}

    today = ranks() if by_time else {}
    same_tier, venue_tier, same_rest = {}, {}, {}
    grouped = {}
    for side, tid, opp, venue in (("away", away_id, home_id, "客"), ("home", home_id, away_id, "主")):
        sample = rows[tid]
        opp_tier = tier(today.get(opp))
        grouped[tid] = defaultdict(list)
        for row in sample:
            if row["oppId"] != opp:
                grouped[tid][row["oppId"]].append(row)
        same_tier[side] = {
            "todayOppTier": opp_tier, "todayOppTierLabel": TIER_LABELS.get(opp_tier),
            "vsTodayTier": summary([r for r in sample if opp_tier and r["tier"] == opp_tier], tid),
            "byTier": {key: summary([r for r in sample if r["tier"] == key], tid) for key in TIER_LABELS},
        }
        venue_tier[side] = summary([r for r in sample if opp_tier and r["tier"] == opp_tier and r["side"] == venue], tid)
        bucket, euro = rest_context(kickoff, schedules[tid])
        buckets = {key: summary([r for r in sample if r["bucket"] == key], tid) for key in REST_LABELS}
        same_rest[side] = {
            "todayBucket": bucket, "todayBucketLabel": REST_LABELS.get(bucket), "todayAfterEuro": euro,
            "inTodayBucket": buckets[bucket] if bucket else summary([], tid), "byBucket": buckets,
            "afterEuroStats": summary([r for r in sample if r["euro"]], tid),
        }
    common = grouped[away_id].keys() & grouped[home_id].keys()
    common = sorted(common, key=lambda opp: (max(grouped[away_id][opp][-1]["start"], grouped[home_id][opp][-1]["start"]), opp), reverse=True)[:5]
    details, totals = [], {"opponentCount": len(common)}
    for opp in common:
        item = {"oppId": opp, "oppName": names().team(opp) or ""}
        for side, tid in (("away", away_id), ("home", home_id)):
            records = grouped[tid][opp]
            matches = []
            for r in records:
                match_ats, match_ou = ats_ou_for_team([r], tid, names().team(tid) or "", markets)
                matches.append({**{k: r[k] for k in ("date", "side", "oppRankBefore", "oppRecordBefore")},
                                "scoreText": f"{names().team(tid)} {r['gf']} : {r['ga']} {item['oppName']}",
                                "winner": names().team(tid) if r["gf"] > r["ga"] else item["oppName"] if r["gf"] < r["ga"] else "和",
                                "net": r["gf"] - r["ga"],
                                "spreadResult": match_ats["rows"][0]["result"] if match_ats["rows"] else None,
                                "totalResult": match_ou["rows"][0]["result"] if match_ou["rows"] else None})
            item[side] = {k: v for k, v in summary(records, tid).items() if k in ("games", "record")}
            item[side]["matches"] = matches
        details.append(item)
    for side, tid in (("away", away_id), ("home", home_id)):
        totals[side] = summary([r for r in rows[tid] if r["oppId"] in common], tid)
    return {"commonOpponents": details, "commonOpponentsSummary": totals, "sameTier": same_tier,
            "venueSameTier": venue_tier, "sameRest": same_rest}


def zone_gaps(standings, team, league):
    by_rank = {row["rank"]: row for row in standings.values() if row.get("rank") and row.get("points") is not None}
    rank, points = team.get("rank"), team.get("points")
    result = dict.fromkeys(("tableZone", "top4Gap", "europeGap", "relegationGap", "playoffGap"))
    if rank is None or points is None:
        return result

    def gap(boundary, name):
        if rank <= boundary and boundary + 1 in by_rank:
            return f"領先第 {boundary + 1} 名 {points - by_rank[boundary + 1]['points']} 分"
        if rank > boundary and boundary in by_rank:
            return f"距{name}差 {by_rank[boundary]['points'] - points} 分"
        return None

    if league == "uefa.champions" and set(by_rank) == set(range(1, 37)):
        result.update(tableZone="直接晉級區" if rank <= 8 else "淘汰賽附加賽區" if rank <= 24 else "淘汰區",
                      top4Gap=gap(8, "前 8"), playoffGap=gap(24, "附加賽區"))
    elif league == "aus.1" and set(by_rank) == set(range(1, 13)):
        result.update(tableZone="直接進四強區" if rank <= 2 else "季後賽區" if rank <= 6 else "季後賽區外",
                      top4Gap=gap(2, "前 2"), playoffGap=gap(6, "季後賽區"))
    elif league in DOMESTIC_LEAGUES and set(by_rank) == set(range(1, SEASON_TOTALS[league] // 2 + 2)):
        zones = {r: row["zone"] for r, row in by_rank.items() if row.get("zone")}
        playoff_rank = next((r for r, zone in zones.items() if zone == "升降級附加賽區"), None)
        relegation_rank = min((r for r, zone in zones.items() if zone == "降級區"), default=len(by_rank) - 2)
        # The French and German leagues use the 16th-place promotion/relegation playoff.
        if league in {"fra.1", "ger.1"}:
            playoff_rank = playoff_rank or 16
            relegation_rank = max(relegation_rank, 17)
        europe = [r for r, zone in zones.items() if zone.startswith("歐")]
        champions = [r for r, zone in zones.items() if zone.startswith("歐冠")]
        result.update(tableZone=zones.get(rank) or ("降級區" if rank >= relegation_rank else
                           "升降級附加賽區" if rank == playoff_rank else
                           "區外" if europe else "前四區" if rank <= 4 else "中段"),
                      top4Gap=gap(max(champions, default=4), "歐冠區" if champions else "前 4"),
                      relegationGap=gap(relegation_rank - 1, "降級線"))
        if europe and max(europe) > max(champions, default=4):
            result["europeGap"] = gap(max(europe), zones[max(europe)])
        if playoff_rank:
            result["playoffGap"] = gap(playoff_rank - 1, "安全區")
    return result


DOMESTIC_LEAGUES = ("eng.1", "esp.1", "ita.1", "ger.1", "fra.1")
CROSS_TIER_LEAGUES = {
    **{league: LEAGUE_NAME[league] for league in DOMESTIC_LEAGUES},
    "por.1": "葡超", "ned.1": "荷甲", "bel.1": "比甲", "sco.1": "蘇超",
    "aut.1": "奧甲", "gre.1": "希超", "tur.1": "土超", "sui.1": "瑞士超",
    "cze.1": "捷甲", "den.1": "丹超", "nor.1": "挪超", "pol.1": "波甲",
    "ukr.1": "烏超", "cro.1": "克甲", "srb.1": "塞超",
}


def domestic_context(team_id, tables):
    matches = [(league, table[team_id]) for league, table in tables.items() if team_id in table]
    if len(matches) != 1:
        return None
    league, team = matches[0]
    return {"league": CROSS_TIER_LEAGUES[league], "rank": team.get("rank")}


# City-centre coordinates for estimating straight-line travel between venues.
CITY_POINTS = {
    "Hull": (53.7457, -0.3367), "Ipswich": (52.0567, 1.1482), "Coventry": (52.4068, -1.5197),
    "Getafe": (40.3083, -3.7324), "Pamplona": (42.8125, -1.6458), "Vigo": (42.2406, -8.7207),
    "Elche": (38.2699, -0.7126), "Vitoria-Gasteiz": (42.8467, -2.6727),
    "Udine": (46.0711, 13.2346), "Lecce": (40.3515, 18.1750), "Como": (45.8081, 9.0852),
    "Parma": (44.8015, 10.3279), "Monza": (45.5845, 9.2744), "Cagliari": (39.2238, 9.1217),
    "Brentford": (51.4880, -0.3090), "Falmer": (50.8640, -0.0770),
    "London": (51.5074, -0.1278), "Manchester": (53.4808, -2.2426), "Liverpool": (53.4084, -2.9916),
    "Newcastle upon Tyne": (54.9783, -1.6178), "Birmingham": (52.4862, -1.8904),
    "Nottingham": (52.9548, -1.1581), "Leeds": (53.8008, -1.5491), "Sunderland": (54.9069, -1.3838),
    "Brighton": (50.8225, -0.1372), "Bournemouth": (50.7192, -1.8808), "Wolverhampton": (52.587, -2.1288),
    "Burnley": (53.7893, -2.2405), "Madrid": (40.4168, -3.7038), "Barcelona": (41.3851, 2.1734),
    "Sevilla": (37.3891, -5.9845), "Valencia": (39.4699, -0.3763), "Bilbao": (43.263, -2.935),
    "Villarreal": (39.9383, -0.1009), "Girona": (41.9794, 2.8214), "San Sebastián": (43.3183, -1.9812),
    "Rome": (41.9028, 12.4964), "Milano": (45.4642, 9.1900), "Turin": (45.0703, 7.6869),
    "Naples": (40.8518, 14.2681), "Florence": (43.7696, 11.2558), "Bergamo": (45.6983, 9.6773),
    "Bologna": (44.4949, 11.3426), "Genoa": (44.4056, 8.9463),
    "Munich": (48.1351, 11.582), "Dortmund": (51.5136, 7.4653), "Berlin": (52.52, 13.405),
    "Leipzig": (51.3397, 12.3731), "Frankfurt": (50.1109, 8.6821), "Leverkusen": (51.0459, 7.0192),
    "Paris": (48.8566, 2.3522), "Marseille": (43.2965, 5.3698), "Lyon": (45.764, 4.8357),
    "Lille": (50.6292, 3.0573), "Nice": (43.7102, 7.262), "Monaco": (43.7384, 7.4246),
    "Sydney": (-33.8688, 151.2093), "Melbourne": (-37.8136, 144.9631), "Perth": (-31.9523, 115.8613),
    "Adelaide": (-34.9285, 138.6007), "Brisbane": (-27.4698, 153.0251), "Newcastle": (-32.9283, 151.7817),
    "Gosford": (-33.4267, 151.3417), "Wellington": (-41.2866, 174.7756), "Auckland": (-36.8509, 174.7645),
}
CITY_ALIASES = {"Newcastle-upon-Tyne": "Newcastle upon Tyne", "San Sebastian": "San Sebastián",
                "Manises": "Valencia", "Genova": "Genoa", "Newcastle, New South Wales": "Newcastle",
                "Leganés, Madrid": "Madrid", "Milan": "Milano", "Torino": "Turin", "Roma": "Rome", "Napoli": "Naples",
                "Munchen": "Munich", "München": "Munich", "Seville": "Sevilla", "Firenze": "Florence",
                "Campbelltown": "Sydney", "Parramatta": "Sydney", "Moore Park": "Sydney"}


def travel_pack(venue, city, prior, coordinates):
    def point(info, city_name):
        location = as_dict(info.get("coordinates")) or as_dict(info.get("location"))
        lat = location.get("latitude", info.get("latitude"))
        lon = location.get("longitude", info.get("longitude"))
        country = as_dict(info.get("address")).get("country")
        if city_name == "Newcastle" and country in {"England", "United Kingdom"}:
            city_name = "Newcastle upon Tyne"
        stored_city = CITY_ALIASES.get(city_name, city_name)
        known = CITY_POINTS.get(stored_city)
        return coordinate_pair(lat, lon) or known or coordinates.geocode(city_name, country)

    distance, origin_city = None, None
    # Last actual venue only. A home stadium is not a substitute for a
    # missing away-trip leg.
    if prior:
        previous = prior[-1]
        previous_venue = as_dict(previous.get("venueInfo"))
        origin = point(previous_venue, venue_city(previous_venue) or previous.get("city"))
        destination = point(venue, city)
        if origin and destination:
            a, b = map(math.radians, origin)
            c, d = map(math.radians, destination)
            hav = math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2
            distance = round(6371 * 2 * math.asin(min(1, math.sqrt(hav))))
            origin_city = venue_pair(previous_venue.get("fullName"), venue_city(previous_venue) or previous.get("city"),
                                     previous_venue.get("id"))[1] or None
    surface = str(venue.get("surface") or venue.get("grass") or "").lower()
    pitch = {"hybrid": "混合草皮", "grass": "天然草皮", "natural grass": "天然草皮", "true": "天然草皮",
             "artificial": "人工草皮", "artificial turf": "人工草皮"}.get(surface)
    elevation = as_num(venue.get("elevationM"))
    return {"awayDistanceKm": distance, "awayOriginCity": origin_city, "elevationM": round(elevation) if elevation is not None else None,
            "pitchType": pitch}


def referee_stats(referee, league, start, boxes, team_ids):
    rows = {}
    for year in (2025, 2026):
        path = DATA / "football-cards" / f"{year}.json"
        if path.exists():
            rows.update(load_json(path).get("matches") or {})
    for box in boxes.values():
        if not box.get("completed"):
            continue
        key = f"{box['league']}/{box['id']}"
        row = rows.setdefault(key, {"league": box["league"], "start": box["start"],
                                   "teams": [box["homeId"], box["awayId"]]})
        if box.get("referee"):
            row = {**row, "referee": {"name": box["referee"]}}
            rows[key] = row
        for field, stat in (("yellow", "yellowCards"), ("red", "redCards"), ("fouls", "foulsCommitted"), ("pen", "penaltyKickShots")):
            pair = [as_num(box[f"{side}Stats"].get(stat)) for side in ("home", "away")]
            if None not in pair:
                row[field] = pair

    def counts(sample):
        def pair_rows(key):
            return [row[key] for row in sample if isinstance(row.get(key), list) and len(row[key]) == 2 and None not in row[key]]
        yellows, reds, fouls = (pair_rows(key) for key in ("yellow", "red", "fouls"))
        return {"games": len(sample), "avgYellow": rnd(mean(list(map(sum, yellows)))),
                "avgRed": rnd(mean(list(map(sum, reds)))), "redGames": sum(sum(p) > 0 for p in reds) if reds else None,
                "homeYellow": rnd(mean([y[0] for y in yellows])), "awayYellow": rnd(mean([y[1] for y in yellows])),
                "avgFouls": rnd(mean(list(map(sum, fouls))))}

    valid = sorted((row for row in rows.values() if row.get("start") and tw_dt(row["start"]) < tw_dt(start)),
                   key=lambda row: tw_dt(row["start"]), reverse=True)
    season_start = datetime(2026, 8, 1, tzinfo=TW)
    personal = [row for row in valid if referee and str(as_dict(row.get("referee")).get("name") or "").casefold() == referee.casefold()]
    def listing(row):
        teams = row.get("teams") or []
        return {"date": tw_date(row["start"]), "league": LEAGUE_NAME.get(row["league"]),
                "teams": [names().team(str(tid)) for tid in teams], "yellow": row.get("yellow"),
                "red": row.get("red"), "fouls": row.get("fouls")}
    penalties = [sum(row["pen"]) for row in personal if row.get("pen")]
    return {
        "domestic": counts([row for row in personal if re.search(r"\.\d+$", row["league"])]),
        "international": counts([row for row in personal if row["league"].startswith("uefa.")]),
        "cup": counts([row for row in personal if not row["league"].startswith("uefa.") and not re.search(r"\.\d+$", row["league"])]),
        "penGames": sum(p > 0 for p in penalties) if penalties else None, "avgPen": rnd(mean(penalties)),
        "recentMatches": [listing(row) for row in personal[:5]],
        "teamMatches": [listing(row) for row in personal if set(map(str, row.get("teams") or [])) & team_ids],
        "leagueAvg": counts([row for row in valid if row["league"] == league and tw_dt(row["start"]) >= season_start]),
    }


def international_move(summary, away, home):
    def first(*values):
        return next((as_num(value) for value in values if as_num(value) is not None), None)

    for odds in as_list(as_dict(summary).get("pickcenter")):
        opening, current = as_dict(odds.get("open")), as_dict(odds.get("current"))
        spread_market = as_dict(as_dict(odds.get("pointSpread")).get("home"))
        total_market = as_dict(as_dict(odds.get("total")).get("over"))
        os = first(odds.get("openSpread"), opening.get("spread"), as_dict(spread_market.get("open")).get("line"))
        cs = first(current.get("spread"), odds.get("spread"), as_dict(spread_market.get("close")).get("line"))
        ot = first(odds.get("openOverUnder"), opening.get("overUnder"), str(as_dict(total_market.get("open")).get("line") or "").lstrip("oO"))
        ct = first(current.get("overUnder"), odds.get("overUnder"), str(as_dict(total_market.get("close")).get("line") or "").lstrip("oO"))
        def favored(line):
            return handicap_text(away, -line) if line > 0 else handicap_text(home, line)
        spread = {"open": favored(os), "current": favored(cs)} if None not in (os, cs) else None
        total = {"open": ot, "current": ct} if None not in (ot, ct) else None
        if spread or total:
            return {"spread": spread, "total": total}
    return None


_FPL_PLAYERS = None
_FPL_FIXTURES = None


def fpl_players(team_id):
    global _FPL_PLAYERS
    if _FPL_PLAYERS is None:
        _FPL_PLAYERS = defaultdict(list)
        try:
            data = fetch_json("https://fantasy.premierleague.com/api/bootstrap-static/", CACHE / "fpl-bootstrap.json")
        except Exception:
            return []
        teams = {row["id"]: FPL_TO_ESPN.get(row["name"].strip().lower()) for row in data.get("teams", [])}
        for row in data.get("elements", []):
            tid = teams.get(row.get("team"))
            if tid:
                full = f"{row.get('first_name') or ''} {row.get('second_name') or ''}".strip()
                _FPL_PLAYERS[tid].append({**row, "name": names().player(tid, full) or names().player(tid, row.get("web_name") or "") or full,
                                          "english": full})
    return _FPL_PLAYERS.get(team_id, [])


def fpl_round(game):
    global _FPL_FIXTURES
    if _FPL_FIXTURES is None:
        try:
            data = fetch_json("https://fantasy.premierleague.com/api/bootstrap-static/", CACHE / "fpl-bootstrap.json")
            teams = {row["id"]: FPL_TO_ESPN.get(row["name"].strip().lower()) for row in data.get("teams", [])}
            fixtures = fetch_json("https://fantasy.premierleague.com/api/fixtures/", CACHE / "fpl-fixtures.json")
            _FPL_FIXTURES = {(teams.get(row.get("team_a")), teams.get(row.get("team_h")), tw_dt(row["kickoff_time"])): row.get("event")
                             for row in fixtures if row.get("kickoff_time")}
        except Exception:
            _FPL_FIXTURES = {}
    return _FPL_FIXTURES.get((game["awayId"], game["homeId"], tw_dt(game["start"])))


def lineup_changes(boxes, tid):
    def side(box):
        return "home" if box["homeId"] == tid else "away"
    last = boxes[-1] if boxes else {}
    prev = boxes[-2] if len(boxes) > 1 else {}
    last_roster = last.get("rosters", {}).get(side(last), []) if last else []
    prev_roster = prev.get("rosters", {}).get(side(prev), []) if prev else []
    last_starters = [p["name"] for p in last_roster if p.get("starter") and p.get("name")]
    prev_starters = [p["name"] for p in prev_roster if p.get("starter") and p.get("name")]
    entered = [name for name in last_starters if name not in prev_starters] if prev_starters else []
    left = [name for name in prev_starters if name not in last_starters] if last_starters else []
    absent = {p["id"] or p["name"] for p in prev_roster if p.get("active") or p.get("apps")}
    returning = [p["name"] for p in last_roster if p.get("apps") and (p["id"] or p["name"]) not in absent] if prev_roster else []
    return {
        "lastStarters": last_starters,
        "changes": {"changed": bool(entered or left) if last_starters and prev_starters else None,
                    "entered": entered, "left": left, "lastDate": tw_date(last["start"]) if last else None,
                    "prevDate": tw_date(prev["start"]) if prev else None},
        "bench": [p["name"] for p in last_roster if not p.get("starter") and (p.get("active") or p.get("subbedIn"))],
    }, returning


def enhance_players(pack, boxes, tid, league):
    stats = defaultdict(list)
    unused = defaultdict(int)
    first_subs, recent_subs = [], []
    totals = defaultdict(int)
    fpl = fpl_players(tid) if league == "eng.1" else []
    fpl_names = {row["name"]: row for row in fpl}
    for box in boxes:
        side = "home" if box["homeId"] == tid else "away"
        end = 120 if box.get("extraTime") else 90
        subs = box.get(f"subMinutes{side.title()}") or []
        if subs:
            first_subs.append(min(subs))
        if subs or box.get("eventsComplete"):
            recent_subs.append({"date": tw_date(box["start"]), "minutes": subs})
        for p in box.get("rosters", {}).get(side, box["players"][side]):
            if not p.get("apps"):
                if p.get("active"):
                    unused[p["name"]] += 1
                continue
            sub_in = 0 if p.get("starter") else p.get("subInMin")
            sub_out = p.get("subOutMin")
            if sub_out is None and p.get("red"):
                reds = [r for r in box.get("redEvents", []) if r["side"] == side and r["player"] == p["name"]]
                clock = re.match(r"\d+", str(reds[0]["minute"])) if reds else None
                sub_out = int(clock.group()) if clock else None
            minutes = None if sub_in is None or sub_out is None and (p.get("subbedOut") or p.get("red")) else max(0, (sub_out if sub_out is not None else end) - sub_in)
            pen = box.get("penGoalPlayers", {}).get(p["id"], 0)
            side_pen = as_num(box[f"{side}Stats"].get("penaltyKickGoals"))
            if not pen and not (side_pen == 0 or p["goals"] == 0 or box.get("eventsComplete")):
                pen = None
            totals[p["name"]] += pen or 0
            stats[p["name"]].append({
                "date": tw_date(box["start"]), "side": "主" if side == "home" else "客",
                "opp": names().team(box["awayId" if side == "home" else "homeId"]),
                "starter": p["starter"], "subOutMin": p.get("subOutMin"), "minutes": minutes, "penGoals": pen,
                **{key: p.get(key) for key in ("goals", "assists", "shots", "sot", "yellow", "red", "fouls")},
            })
    for player in pack["players"]:
        name = player["name"]
        games = stats[name]
        fpl_row = fpl_names.get(name, {})
        exact = fpl_row.get("minutes") if (fpl_row.get("starts"), fpl_row.get("goals_scored")) == (player["starts"], player["goals"]) else None
        minutes = exact if exact is not None else sum(r["minutes"] for r in games) if games and all(r["minutes"] is not None for r in games) else None
        pens = sum(r["penGoals"] for r in games) if games and all(r["penGoals"] is not None for r in games) else None
        def split(starter):
            picked = [r for r in games if r["starter"] == starter]
            return {"apps": len(picked), **{key: sum(r[key] or 0 for r in picked) for key in ("goals", "assists", "shots", "sot")}}
        player.update({
            "subIns": player["apps"] - player["starts"], "unused": unused[name], "minutes": minutes,
            "minutesEstimated": exact is None and minutes is not None,
            "avgSubOffMin": rnd(mean([r["subOutMin"] for r in games])),
            "goalGames": sum(r["goals"] > 0 for r in games), "braceGames": sum(r["goals"] >= 2 for r in games),
            "cardGames": sum(bool(r["yellow"] or r["red"]) for r in games),
            "penGoals": pens, "nonPenGoals": player["goals"] - pens if pens is not None else None,
            "goalShare": rnd(100 * player["goals"] / pack["teamGoals"], 1) if pack["teamGoals"] else None,
            **{out: rnd(90 * player[key] / minutes) if minutes else None
               for out, key in (("per90Goals", "goals"), ("per90Shots", "shots"), ("per90Sot", "sot"))},
            "avgFouls": rnd(mean([r["fouls"] for r in games])),
            "asStarter": split(True), "asSub": split(False), "recentGames": games[-5:][::-1],
        })
    choice = next((row["name"] for row in fpl if row.get("penalties_order") == 1), None)
    scorers = sorted((name for name in totals if totals[name]), key=lambda name: (-totals[name], name))
    pack["penaltyTaker"] = choice or (scorers[0] if scorers and (len(scorers) == 1 or totals[scorers[0]] > totals[scorers[1]]) else None)
    pack["penaltyTakerSource"] = "第一順位" if choice else "本季十二碼進球最多" if pack["penaltyTaker"] else None
    pack["subTiming"] = {"avgFirstMin": rnd(mean(first_subs), 1), "recent": recent_subs[-5:][::-1]}


def injury_appearances(row, tid, season, appearances):
    """Find an injured player's recorded appearances, including translated aliases."""
    exact = appearances.get(row["name"])
    if exact is not None:
        return exact
    from unicodedata import normalize, combining

    def norm(value):
        text = "".join(c for c in normalize("NFKD", str(value or "").casefold()) if not combining(c))
        return " ".join("".join(c if c.isalnum() else " " for c in text).split())

    aliases = {norm(row["name"])} - {""}
    surnames = set()
    fpl = fpl_players(tid)
    for f in fpl:
        if f.get("name") == row["name"]:
            for value in (f.get("english"), f.get("web_name"), f.get("known_name")):
                if norm(value):
                    aliases.add(norm(value))
            if norm(f.get("second_name")):
                surnames.add(norm(f.get("second_name")))
    players = {}
    for box in season:
        view = team_side_view(box, tid)
        for item in (view or {}).get("players") or []:
            key = item.get("id") or item.get("name")
            if key:
                rec = players.setdefault(key, {"names": set(), "apps": 0})
                rec["names"].update({norm(item.get("name")), norm(item.get("english"))} - {""})
                rec["apps"] += 1
    matches = [k for k, v in players.items() if v["names"] & aliases]
    if not matches:
        matches = [k for k, v in players.items()
                   if any(n.split()[-1] in surnames for n in v["names"] if n)]
    if len(matches) == 1:
        return players[matches[0]]["apps"]
    if not matches and row.get("minutes") == 0 and row.get("starts") == 0 and row.get("goals") == 0:
        return 0
    return None


def complete_snapshot(payload, game, league, boxes, standings, summary, prior, referee,
                      coordinates, domestic_tables):
    match = payload["match"]
    away, home = (match[side]["id"] for side in ("away", "home"))
    venue = game.get("venueInfo") or as_dict(as_dict(as_dict(summary).get("gameInfo")).get("venue"))
    header = (as_dict(as_dict(summary).get("header")).get("competitions") or [{}])[0]
    neutral = header.get("neutralSite", game.get("neutralSite"))
    league_id = league["id"]
    domestic = bool(re.search(r"\.\d+$", league_id))
    match["homeAway"] = "中立場" if neutral is True else "主客場"
    match["drawRule"] = "90 分鐘含補時，平手各得 1 分" if domestic else "90 分鐘含補時（盤口以正規時間結算）"
    match["firstLeg"] = None
    if not domestic and not any("league phase" in str(note.get("text", "")).lower() for note in header.get("notes") or []):
        for box in reversed(prior[away]):
            delta = tw_dt(game["start"]) - tw_dt(box["start"])
            if delta > timedelta(days=30):
                break
            if box["league"] == league_id and box.get("season") == league["espnSeasons"][-1] and {box["awayId"], box["homeId"]} == {away, home} and None not in (box["awayScore"], box["homeScore"]):
                match["firstLeg"] = f"{names().team(box['awayId'])} {box['awayScore']} : {box['homeScore']} {names().team(box['homeId'])}"
                break
    match["travel"] = travel_pack(venue, game.get("city"), prior[away], coordinates)
    match["venueRecord"] = {}
    payload["yellowSuspensionRisk"] = {}
    payload["injuries"]["returning"] = {}
    for side, tid in (("away", away), ("home", home)):
        team = match[side]
        played = standings.get(tid, {}).get("played")
        season_total = SEASON_TOTALS.get(league_id)
        team.update(played=int(played) if played is not None else None,
                    remaining=max(0, season_total - int(played)) if season_total and played is not None else None,
                    zoneGaps=zone_gaps(standings, standings.get(tid, {}), league_id),
                    domesticTable=domestic_context(tid, domestic_tables) if league_id == "uefa.champions" else None)
        stadium = game.get("venue") or venue.get("fullName")
        at_venue = [team_side_view(box, tid) for box in prior[tid] if stadium and box.get("venue") == stadium]
        at_venue = [row for row in at_venue if row]
        if at_venue:
            wins = sum(row["gf"] > row["ga"] for row in at_venue)
            draws = sum(row["gf"] == row["ga"] for row in at_venue)
            match["venueRecord"][side] = {"games": len(at_venue), "record": record_text(wins, draws, len(at_venue) - wins - draws)}
        else:
            match["venueRecord"][side] = None
        season = [box for box in prior[tid] if box["league"] == league_id and box.get("season") in (None, league["espnSeasons"][-1])]
        lineup, returning = lineup_changes(prior[tid], tid)
        # Keep the existing league lineup field and also identify the most recent match.
        payload["lineups"][side].update(lineup)
        payload["injuries"]["returning"][side] = sorted(set(returning + [
            row["name"] for row in fpl_players(tid) if row.get("news") and (row.get("chance_of_playing_next_round") or 0) >= 75
        ])) if league_id == "eng.1" else returning
        risk = {"eng.1": 4, "esp.1": 4, "ita.1": 4, "ger.1": 4, "fra.1": 2}.get(league_id)
        players = payload["players"][side]
        payload["yellowSuspensionRisk"][side] = [row["name"] for row in players["players"] if row["yellow"] == risk] if risk else []
        enhance_players(players, season, tid, league_id)
        appearances = {row["name"]: row["apps"] for row in players["players"]}
        payload["injuries"][side] = [
            {**row, "apps": injury_appearances(row, tid, season, appearances)} for row in payload["injuries"][side]
        ]
        no_red = []
        for box in season:
            row = team_side_view(box, tid)
            if row and row["red"] == 0:
                row.update(date=tw_date(box["start"]), opp=names().team(row["oppId"]) or "")
                no_red.append(row)
        payload["forms"][side]["noRed"] = form_pack(no_red, team["name"])
    played = [match[side]["played"] for side in ("away", "home")]
    if not game.get("round") and domestic:
        event = fpl_round(game) if league_id == "eng.1" else None
        if event is None and None not in played:
            # A completed match may already be included in the standings.
            event = max(played) + (0 if game.get("completed") else 1)
        if event is not None:
            match["round"] = f"第 {event} 輪"
    match["dataCompleteness"] = [label for label, present in (
        ("交手", payload["h2h"]["matches"]),
        ("角球", any(payload["corners"][side]["sample"] for side in ("away", "home"))),
        ("黃紅牌", any(payload["forms"][side]["all"]["yellow"] is not None or payload["forms"][side]["all"]["redGames"] is not None for side in ("away", "home"))),
        ("共同對手", payload["commonOpponents"]),
        ("先發", any(payload["lineups"][side]["lastStarters"] for side in ("away", "home"))),
    ) if present]
    payload["referee"]["name"] = names().referee(referee) or referee
    if referee:
        payload["referee"]["status"] = f"本場主裁判 {payload['referee']['name']}"
    payload["referee"]["stats"] = referee_stats(referee, league_id, game["start"], boxes, {away, home})
    payload["odds"]["internationalMove"] = international_move(summary, match["away"]["name"], match["home"]["name"])


COACH_TIMEZONES = {"eng.1": "Europe/London", "esp.1": "Europe/Madrid", "ita.1": "Europe/Rome",
                   "ger.1": "Europe/Berlin", "fra.1": "Europe/Paris", "jpn.1": "Asia/Tokyo",
                   "aus.1": "Australia/Sydney"}


@lru_cache(maxsize=1)
def official_coaches():
    path = OUT_DIR / "coach-official.json"
    return load_json(path) if path.exists() else {}


def coach_pack(team, game, league, team_id, schedule, boxes, official=None):
    result = dict.fromkeys(("name", "startDate", "previous", "changed", "games", "record", "venueGames", "venueRecord", "scope", "source"))
    zone = ZoneInfo(COACH_TIMEZONES.get(league["id"], "UTC"))
    kickoff = tw_dt(game["start"])
    coach = coach_display(team, kickoff.astimezone(zone).date().isoformat(), official)
    if not coach:
        return result
    result.update(name=coach["name"], startDate=coach["startDate"], previous=coach["previous"],
                  changed=True if coach["previous"] else None, source=coach["source"])
    season = league["espnSeasons"][-1]
    rows = {}
    season_seen = False
    for ev in [*schedule, *boxes.values()]:
        if ev["league"] != league["id"] or ev.get("season") != season or team_id not in (ev["awayId"], ev["homeId"]):
            continue
        season_seen = True
        start = tw_dt(ev["start"])
        if (ev.get("completed") and start < kickoff and start.astimezone(zone).date().isoformat() >= coach["countFrom"]
                and None not in (ev.get("awayScore"), ev.get("homeScore"))):
            rows[ev["id"]] = ev
    if season_seen:
        def record(events):
            scores = [(ev["awayScore"], ev["homeScore"]) if team_id == ev["awayId"]
                      else (ev["homeScore"], ev["awayScore"]) for ev in events]
            wins = sum(gf > ga for gf, ga in scores)
            draws = sum(gf == ga for gf, ga in scores)
            return record_text(wins, draws, len(scores) - wins - draws)

        venue_key = "awayId" if team_id == game["awayId"] else "homeId"
        venue_rows = [ev for ev in rows.values() if ev[venue_key] == team_id and not ev.get("neutralSite")]
        result.update(games=len(rows), record=record(rows.values()),
                      venueGames=len(venue_rows), venueRecord=record(venue_rows),
                      scope=f"本季{league['name']}已收錄完賽，開賽前")
    return result


def snapshot_for_game(game, league, boxes_by_id, team_boxes, team_sched, standings, lines, upcoming_summary,
                      coaches, coordinates, domestic_tables):
    away_id, home_id = game["awayId"], game["homeId"]
    away_name, home_name = names().team(away_id), names().team(home_id)
    if not away_name or not home_name:
        raise RuntimeError(f"隊名尚未有中文譯名：{away_id} {home_id}")
    start = game["start"]

    current_season = league["espnSeasons"][-1]

    def before_boxes(team_id, league_only=False):
        rows = []
        for box in team_boxes.get(team_id) or []:
            if not box.get("completed") or tw_dt(box["start"]) >= tw_dt(start):
                continue
            if league_only and box["league"] != league["id"]:
                continue
            if league_only and box.get("season") not in (None, current_season):
                continue
            rows.append(box)
        rows.sort(key=lambda b: tw_dt(b["start"]))
        return rows

    def league_views(team_id):
        rows = []
        for box in before_boxes(team_id, True):
            view = team_side_view(box, team_id)
            if not view:
                continue
            opp = names().team(view["oppId"])
            if not opp:
                continue
            view.update({
                "id": box["id"],
                "start": box["start"],
                "date": tw_date(box["start"]),
                "opp": opp,
                "homeId": box["homeId"],
                "leagueName": LEAGUE_NAME.get(box["league"], league["name"]),
                "spreadHome": box.get("spreadHome"),
                "totalLine": box.get("total"),
            })
            rows.append(view)
        return rows

    def all_views(team_id):
        rows = []
        for box in before_boxes(team_id, False):
            view = team_side_view(box, team_id)
            if not view:
                continue
            opp = names().team(view["oppId"])
            if not opp:
                continue
            view.update({
                "id": box["id"],
                "start": box["start"],
                "date": tw_date(box["start"]),
                "opp": opp,
                "leagueName": LEAGUE_NAME.get(box["league"], ""),
            })
            rows.append(view)
        return rows

    away_league = league_views(away_id)
    home_league = league_views(home_id)
    away_all = all_views(away_id)
    home_all = all_views(home_id)
    away_home_rows = [r for r in away_league if r["side"] == "客"]
    home_home_rows = [r for r in home_league if r["side"] == "主"]
    venue, city = venue_pair(game.get("venue"), game.get("city"), as_dict(game.get("venueInfo")).get("id"))
    stand_a = standings.get(away_id) or {}
    stand_h = standings.get(home_id) or {}
    h2h_boxes = []
    seen = set()
    for team_id in (away_id, home_id):
        for box in team_boxes.get(team_id) or []:
            if box["id"] in seen:
                continue
            seen.add(box["id"])
            h2h_boxes.append(box)
    h2h = h2h_pack(h2h_boxes, away_id, home_id, away_name, home_name, start)
    ats_a, ou_a = ats_ou_for_team(away_league, away_id, away_name, lines)
    ats_h, ou_h = ats_ou_for_team(home_league, home_id, home_name, lines)
    away_players = player_season(before_boxes(away_id, True), away_id)
    home_players = player_season(before_boxes(home_id, True), home_id)
    referee_en = None
    if upcoming_summary:
        officials = ((upcoming_summary.get("gameInfo") or {}).get("officials") or [])
        if officials:
            referee_en = officials[0].get("displayName") or officials[0].get("fullName")
    assignment = as_dict(as_dict(football_cards_raw().get("assignments")).get(f"{league['id']}/{game['id']}"))
    referee_en = referee_en or as_dict(assignment.get("referee")).get("name")
    referee_zh = names().referee(referee_en)
    current_box = boxes_by_id.get(game["id"]) if game.get("completed") else None
    scoreboard = {
        "start": start,
        "status": "已結束" if game.get("completed") else "進行中" if game.get("live") else "未開賽",
    }
    if scoreboard["status"] != "未開賽":
        scoreboard.update({key: game.get(key) for key in ("awayScore", "homeScore", "clock", "period", "winnerSide")})
    if current_box:
        for side in ("away", "home"):
            key = side + "Score"
            if scoreboard[key] is None:
                scoreboard[key] = current_box.get(key)
        a, h = scoreboard["awayScore"], scoreboard["homeScore"]
        ha, hh = current_box["htAway"], current_box["htHome"]
        if all(value is not None for value in (a, h, ha, hh)) and a >= ha and h >= hh and league["id"] in {"eng.1", "esp.1", "ita.1", "ger.1", "fra.1"}:
            scoreboard["periodScores"] = [
                {"period": 1, "away": ha, "home": hh},
                {"period": 2, "away": a - ha, "home": h - hh},
            ]
    payload = {
        "updatedAt": taiwan_today().strftime("%Y/%m/%d %H:%M"),
        "match": {
            "id": game["id"],
            "scoreboard": scoreboard,
            "league": league["name"],
            "leagueId": league["id"],
            "season": league["season"],
            "round": game.get("round") or "",
            "taiwanDate": tw_date(start),
            "taiwanTime": tw_clock(start),
            "venue": venue,
            "city": city,
            "homeAway": "主客場",
            "away": {"id": away_id, "name": away_name, "rank": stand_a.get("rank"), "points": stand_a.get("points")},
            "home": {"id": home_id, "name": home_name, "rank": stand_h.get("rank"), "points": stand_h.get("points")},
        },
        "compareHeader": {"away": f"{away_name}（客）", "home": f"{home_name}（主）"},
        "coaches": {
            side: coach_pack(coaches.get(team_id, {}), game, league, team_id, team_sched.get(team_id, []), boxes_by_id,
                             official_coaches().get(team_id))
            for side, team_id in (("away", away_id), ("home", home_id))
        },
        "forms": {
            "away": {
                "all": form_pack(away_league, away_name),
                "away": form_pack(away_home_rows, away_name),
                "home": form_pack([r for r in away_league if r["side"] == "主"], away_name),
                "last5": form_pack(away_league[-5:], away_name),
                "last10": form_pack(away_league[-10:], away_name),
            },
            "home": {
                "all": form_pack(home_league, home_name),
                "away": form_pack([r for r in home_league if r["side"] == "客"], home_name),
                "home": form_pack(home_home_rows, home_name),
                "last5": form_pack(home_league[-5:], home_name),
                "last10": form_pack(home_league[-10:], home_name),
            },
        },
        "h2h": h2h,
        "periods": {
            "labels": PERIOD_LABELS,
            "away": periods_pack(before_boxes(away_id, True), away_id),
            "home": periods_pack(before_boxes(home_id, True), home_id),
        },
        "recent": {
            "away": [{
                "date": r["date"], "league": r["leagueName"], "side": r["side"], "opp": r["opp"],
                "gf": r["gf"], "ga": r["ga"], "result": result_of(r["gf"], r["ga"]), "extra": None,
            } for r in away_all[-6:][::-1]],
            "home": [{
                "date": r["date"], "league": r["leagueName"], "side": r["side"], "opp": r["opp"],
                "gf": r["gf"], "ga": r["ga"], "result": result_of(r["gf"], r["ga"]), "extra": None,
            } for r in home_all[-6:][::-1]],
        },
        "rest": {
            "away": rest_pack(away_all, away_name, start),
            "home": rest_pack(home_all, home_name, start),
            "window": "本場前 14 天",
        },
        "next": {
            "away": next_games(team_sched.get(away_id) or [], away_id, start),
            "home": next_games(team_sched.get(home_id) or [], home_id, start),
        },
        "lineups": {
            "announced": False,
            "away": last_lineup(before_boxes(away_id, True), away_id),
            "home": last_lineup(before_boxes(home_id, True), home_id),
        },
        "injuries": {
            "away": (fpl_injuries_by_espn_id().get(away_id, []) if league["id"] == "eng.1" else []),
            "home": (fpl_injuries_by_espn_id().get(home_id, []) if league["id"] == "eng.1" else []),
        },
        "players": {"away": away_players, "home": home_players},
        "dist": {"away": dist_pack(away_league), "home": dist_pack(home_league)},
        "ats": {"away": ats_a, "home": ats_h},
        "odds": {
            "international": upcoming_odds(upcoming_summary, away_name, home_name),
            # 寫入檔案後由 v2-lottery.mjs 填入已擷取的台灣運彩盤；僅供顯示。
            "taiwan": "",
        },
        "referee": {
            "status": f"本場主裁判 {referee_zh}" if referee_zh else "本場主裁判尚未公布",
            **referee_season_detail(referee_en),
        },
        "notes": {
            "sample": f"近況、射門、角球、牌數與球員數據都用本季{league['name']}已賽場次，只計 90 分鐘含補時。",
            "noPrediction": "本頁只整理已核對的公開數字，不做勝負預測。",
            "cup": "盃賽與其他賽事只列在最近比賽，不列入上面聯賽近況平均。",
        },
        "corners": {
            "away": corners_pack(away_league),
            "home": corners_pack(home_league),
        },
        "ou": {"away": ou_a, "home": ou_h},
    }
    prior = {tid: before_boxes(tid) for tid in (away_id, home_id)}
    complete_schedule = {}
    for tid in (away_id, home_id):
        events = {row["id"]: row for row in team_sched.get(tid, []) if row.get("completed") and row.get("start")}
        events.update({row["id"]: row for row in prior[tid]})
        complete_schedule[tid] = sorted(events.values(), key=lambda row: tw_dt(row["start"]))
    payload.update(comparison_packs(league, boxes_by_id, standings, lines, start, away_id, home_id, complete_schedule))
    complete_snapshot(payload, game, league, boxes_by_id, standings, upcoming_summary, prior, referee_en, coordinates, domestic_tables)
    return payload


def league_status(name, games, error=None):
    if error:
        return {"name": name, "status": "暫無此項資料", "reason": "", "games": []}
    if not games:
        return {"name": name, "status": "今日無賽事", "reason": "今日與明日沒有公開賽程", "games": []}
    return {"name": name, "status": "有賽程", "reason": None, "games": games}


def hub_game_row(snap):
    g = snap["match"]
    file_id = f"{g['leagueId']}-{g['id']}"
    return {
        "id": g["id"],
        "fileId": file_id,
        "leagueId": g["leagueId"],
        "league": g["league"],
        "taiwanTime": g["taiwanTime"],
        "taiwanDate": g["taiwanDate"],
        "status": "未開賽",
        **(g.get("scoreboard") or {}),
        "away": g["away"]["name"],
        "home": g["home"]["name"],
        "file": f"data/football-v2/games/{file_id}.json",
    }


def refresh_football_month_boards(sched_jobs, league) -> None:
    """本季球隊賽程改為沿用已保存版本時，用每月記分板（每個賽事每月 1 次請求）補上保存後才踢完或改期的場次。

    只在該賽事至少有一份本季賽程來自保存資料時才抓；全部重新抓取時不需要。
    """
    store = espn_persist.football_dir()
    if store is None:
        return
    comps = set()
    for team_id, comp, season in sched_jobs:
        if season < 2026:
            continue
        dest = CACHE / "espn" / comp / "sched" / f"{team_id}-{season}.json"
        if dest.exists():
            continue
        if espn_persist.age_seconds(store, f"sched/{comp}/{team_id}-{season}") is not None:
            comps.add(comp)
    if not comps:
        return
    today = taiwan_today().date()
    months = sorted({today.strftime("%Y%m"), (today.replace(day=1) - timedelta(days=1)).strftime("%Y%m"),
                     (today.replace(day=28) + timedelta(days=4)).strftime("%Y%m")})
    jobs = [(comp, month) for comp in sorted(comps) for month in months]

    def one(job):
        comp, month = job
        try:
            return espn_scoreboard(comp, month)
        except RuntimeError:
            raise
        except Exception as err:
            print("  每月記分板失敗", comp, month, err)
            return None

    for idx, payload in map_pool(jobs, one).items():
        if payload:
            remember_football_scoreboard(jobs[idx][0], payload)



def build_league(league, games, lines, history, corners, cards, coaches, coordinates):
    if not games:
        return []
    involved = {g["awayId"] for g in games} | {g["homeId"] for g in games}
    competitions = [league["id"], *as_list(league.get("cups"))]
    sched_jobs = []
    for team_id in sorted(involved):
        for comp in competitions:
            seasons = league["espnSeasons"] if comp == league["id"] else [league["espnSeasons"][-1], league["espnSeasons"][-1] + 1]
            # ESPN cup season numbering can be year or year+1; try current window years.
            for season in sorted(set(seasons + [2025, 2026, 2027])):
                if comp != league["id"] and season not in (2025, 2026, 2027):
                    continue
                if comp == league["id"] and season not in league["espnSeasons"]:
                    continue
                sched_jobs.append((team_id, comp, season))

    def fetch_sched(job):
        team_id, comp, season = job
        try:
            payload = espn_schedule(comp, team_id, season)
        except RuntimeError:
            raise
        except Exception:
            return []
        rows = []
        for ev in payload.get("events") or []:
            parsed = parse_schedule_event(ev, comp, season)
            if parsed:
                rows.append(parsed)
        if season == league["espnSeasons"][-1]:
            try:
                fix = espn_fixtures(comp, team_id, season)
                for ev in fix.get("events") or []:
                    parsed = parse_schedule_event(ev, comp, season)
                    if parsed:
                        rows.append(parsed)
            except Exception:
                pass
        return rows

    refresh_football_month_boards(sched_jobs, league)
    fetched = map_pool(sched_jobs, fetch_sched)
    team_sched = defaultdict(list)
    need_boxes = {game["id"]: game for game in games if game.get("completed")}
    for idx, rows in fetched.items():
        if not rows:
            continue
        team_id, comp, season = sched_jobs[idx]
        for ev in rows:
            team_sched[team_id].append(ev)
            if ev.get("completed"):
                need_boxes[ev["id"]] = ev
    for key in team_sched:
        uniq = {ev["id"]: ev for ev in team_sched[key]}
        team_sched[key] = sorted(uniq.values(), key=lambda e: e["start"])

    def fetch_box(item):
        gid, ev = item
        summary = espn_summary(ev["league"], gid)
        if persistent_dir():
            try:
                comp = summary["header"]["competitions"][0]
                sides = {c.get("homeAway"): c for c in comp.get("competitors") or []}
                changed = (
                    ev.get("homeScore") is not None and score_value((sides.get("home") or {}).get("score")) != ev.get("homeScore")
                    or ev.get("awayScore") is not None and score_value((sides.get("away") or {}).get("score")) != ev.get("awayScore")
                    or not ((comp.get("status") or {}).get("type") or {}).get("completed")
                )
            except (KeyError, IndexError, TypeError, AttributeError):
                changed = False
            if changed and ev.get("completed"):
                dest = CACHE / "espn" / ev["league"] / "summary" / f"{gid}.json"
                store = persistent_dir()
                saved = store / "espn" / ev["league"] / "summary" / f"{gid}.json.gz"
                if saved.exists() and dest.exists() and abs(saved.stat().st_mtime - dest.stat().st_mtime) < 0.01:
                    saved.unlink(missing_ok=True)
                    dest.unlink(missing_ok=True)
                    summary = espn_summary(ev["league"], gid)
        box = parse_summary(summary, ev["league"], history, corners, cards)
        if box and ev.get("season") and not box.get("season"):
            box["season"] = ev.get("season")
        elif box and ev.get("season"):
            box["season"] = ev.get("season")
        return box

    print(f"  {league['name']} 場次 {len(games)} 盒資料 {len(need_boxes)}")
    box_items = sorted(need_boxes.items())
    boxes = {}
    fetched_boxes = map_pool(box_items, fetch_box)
    for idx, box in fetched_boxes.items():
        if box:
            boxes[box["id"]] = box
    team_boxes = defaultdict(list)
    for box in boxes.values():
        team_boxes[box["awayId"]].append(box)
        team_boxes[box["homeId"]].append(box)
    for key in team_boxes:
        team_boxes[key].sort(key=lambda b: b["start"])

    standings = standings_map(league["id"])
    domestic_tables = {}
    if league["id"] == "uefa.champions":
        domestic_tables = {comp: standings_map(comp) for comp in DOMESTIC_LEAGUES}
        if involved - set().union(*(table.keys() for table in domestic_tables.values())):
            extra = [comp for comp in CROSS_TIER_LEAGUES if comp not in domestic_tables]
            fetched = map_pool(extra, standings_map)
            domestic_tables.update({extra[i]: table for i, table in fetched.items() if table})
    out = []
    for game in games:
        if ESPN_STOPPED.is_set():
            raise RuntimeError("ESPN 已停止本次網路請求")
        try:
            summary = espn_summary(league["id"], game["id"])
        except RuntimeError:
            raise
        except Exception as err:
            print("  本場摘要失敗", game["id"], err)
            summary = None
        if summary:
            venue = ((summary.get("gameInfo") or {}).get("venue") or {})
            if venue:
                game["venueInfo"] = {**game.get("venueInfo", {}), **venue}
                game["venue"] = venue.get("fullName") or game.get("venue")
                game["city"] = venue_city(game["venueInfo"]) or game.get("city")
        try:
            snap = snapshot_for_game(game, league, boxes, team_boxes, team_sched, standings, lines, summary,
                                     coaches, coordinates, domestic_tables)
        except RuntimeError as err:
            print("  略過場次", game["id"], err)
            continue
        out.append(snap)
    return out


def clear_old_games():
    games_dir = OUT_DIR / "games"
    games_dir.mkdir(parents=True, exist_ok=True)
    for path in games_dir.glob("*.json"):
        path.unlink()


def build():
    espn_persist.mark_cold_start("football")
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "games").mkdir(parents=True, exist_ok=True)
    dates_tw = window_dates()
    print("台灣日期窗", dates_tw)
    lines, history, corners, cards = load_repo_maps()
    hub = {
        "schema": 2,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dates": dates_tw,
        "leagues": [],
    }
    snapshots = []
    filter_ids = {value.strip() for value in os.environ.get("FOOTBALL_V2_LEAGUES", "").split(",") if value.strip()}
    league_games = []
    for league in LEAGUES:
        if filter_ids and league["id"] not in filter_ids:
            continue
        print("收集", league["name"])
        try:
            games = collect_league_games(league, dates_tw)
            for game in games:
                saved = history.get(f"{league['id']}/{game['id']}") or {}
                score = saved.get("score")
                if (not game["completed"] and isinstance(score, list) and len(score) == 2
                        and all(isinstance(value, int) for value in score)
                        and saved.get("teams") == [game["homeId"], game["awayId"]]
                        and saved.get("start") and tw_dt(saved["start"]) == tw_dt(game["start"])):
                    # An earlier cached scoreboard can still show this verified final as live.
                    home, away = score
                    winner = "home" if home > away else "away" if away > home else ""
                    game.update(completed=True, live=False, homeScore=home, awayScore=away,
                                winnerSide=winner, clock="", period=None)
            league_games.append((league, games))
        except RuntimeError:
            raise
        except Exception as err:
            print(league["name"], "失敗", err)
            hub["leagues"].append(league_status(league["name"], [], err))

    team_ids = {game[key] for _, games in league_games for game in games for key in ("awayId", "homeId")}
    coaches = refresh_coaches(OUT_DIR / "coaches.json", team_ids)
    coordinates = VenueCoordinates(OUT_DIR / "venue-coordinates.json")
    for league, games in league_games:
        try:
            snaps = build_league(league, games, lines, history, corners, cards, coaches, coordinates)
            snapshots.extend(snaps)
            hub["leagues"].append(league_status(league["name"], [hub_game_row(s) for s in snaps]))
        except RuntimeError:
            raise
        except Exception as err:
            print(league["name"], "失敗", err)
            hub["leagues"].append(league_status(league["name"], [], err))

    if ESPN_STOPPED.is_set():
        raise RuntimeError("ESPN 已停止本次網路請求；不寫入不完整的足球資料")
    coordinates.save()
    if snapshots:
        for snap in snapshots:
            match = snap["match"]
            previous_path = OUT_DIR / "games" / f"{match['leagueId']}-{match['id']}.json"
            if not previous_path.exists():
                continue
            previous = load_json(previous_path)
            previous_start = as_dict(previous.get("match")).get("scoreboard", {}).get("start")
            if previous_start and tw_dt(previous_start) == tw_dt(match["scoreboard"]["start"]) and previous.get("weather"):
                snap["weather"] = previous["weather"]
                match["dataCompleteness"].append("天氣")
            if previous_start and tw_dt(previous_start) == tw_dt(match["scoreboard"]["start"]):
                travel = match.get("travel")
                if isinstance(travel, dict) and travel.get("elevationM") is None:
                    for value in (as_dict(as_dict(previous.get("match")).get("travel")).get("elevationM"),
                                  as_dict(previous.get("weather")).get("elevationM")):
                        if as_num(value) is not None:
                            travel["elevationM"] = round(as_num(value))
                            break
        if filter_ids:
            for old in (OUT_DIR / "games").glob("*.json"):
                if any(old.name.startswith(f"{league_id}-") for league_id in filter_ids):
                    old.unlink()
        else:
            clear_old_games()
    if filter_ids and HUB_OUT.exists():
        updated = {league["league"] if "league" in league else league["name"]: league for league in hub["leagues"]}
        previous = load_json(HUB_OUT).get("leagues", [])
        hub["leagues"] = list({**{row.get("league", row.get("name")): row for row in previous}, **updated}.values())
    for snap in snapshots:
        file_id = f"{snap['match']['leagueId']}-{snap['match']['id']}"
        dump_json(OUT_DIR / "games" / f"{file_id}.json", snap)

    dump_json(HUB_OUT, hub)
    previous_featured = as_dict(load_json(PREVIEW_OUT).get("match")) if PREVIEW_OUT.exists() else {}
    keep_featured = filter_ids and previous_featured.get("leagueId") not in filter_ids and previous_featured.get("leagueId")
    if snapshots and not keep_featured:
        featured = sorted(snapshots, key=lambda s: (s["match"]["taiwanDate"], s["match"]["taiwanTime"]))[0]
        dump_json(PREVIEW_OUT, featured)
        print("featured", featured["match"]["away"]["name"], featured["match"]["home"]["name"])
    elif not snapshots:
        print("窗內沒有場次，保留既有 football-v2-preview.json")
    print("wrote", HUB_OUT, "games", len(snapshots))
    RUN_RESULT["refreshedGames"] = len(snapshots)
    RUN_RESULT["expectedGames"] = sum(len(games) for _, games in league_games)
    RUN_RESULT["complete"] = not any(
        row.get("status") == "暫無此項資料" for row in hub["leagues"]
    ) and len(snapshots) == RUN_RESULT["expectedGames"]
    for lg in hub["leagues"]:
        print(lg["name"], lg["status"], len(lg["games"]), lg.get("reason") or "")
    import subprocess
    import sys
    here = Path(__file__).resolve().parent
    subprocess.check_call(["node", str(here / "v2-lottery.mjs"), str(DATA)])
    subprocess.check_call([sys.executable, str(here / "v2_hub_fallback.py")])
    subprocess.check_call(["node", str(here / "prerender-v2.mjs")])


def refresh_saved_football():
    """ESPN refused access: keep saved games and refresh coaches from allowed sources."""
    print("::warning::ESPN 本次暫時拒絕存取；僅本次保留已存足球資料，稍後排程會重新抓取賽程、賽果、先發、傷兵與統計")
    league_map = {row["id"]: row for row in LEAGUES}
    paths = sorted((OUT_DIR / "games").glob("*.json"))
    if PREVIEW_OUT.exists():
        paths.append(PREVIEW_OUT)
    saved = [(path, load_json(path)) for path in paths]
    team_ids = {str(d["match"][side]["id"]) for _, d in saved for side in ("away", "home")}
    coaches = refresh_coaches(OUT_DIR / "coaches.json", team_ids)
    stamp = datetime.now(TW).strftime("%Y/%m/%d %H:%M")
    changed_count = 0
    ledger_cache = {}
    for path, d in saved:
        update_saved_team_names(d)
        match = d["match"]
        league = league_map.get(match.get("leagueId"))
        start = as_dict(match.get("scoreboard")).get("start")
        weather = as_dict(d.get("weather"))
        travel = match.get("travel")
        if isinstance(travel, dict) and travel.get("elevationM") is None and as_num(weather.get("elevationM")) is not None:
            travel["elevationM"] = round(as_num(weather["elevationM"]))
        if not match.get("venue") or match.get("venue") == "未提供":
            original = weather.get("venue")
            match["venue"] = VENUE_ZH[original][0] if original in VENUE_ZH else (original or "")
        if league and start:
            ledger_path = ROOT / "ledger" / f"{league['id']}-{league['espnSeasons'][-1]}.json"
            if ledger_path not in ledger_cache:
                ledger_cache[ledger_path] = load_json(ledger_path) if ledger_path.exists() else {}
            schedule = []
            ledger_games = ledger_cache[ledger_path].get("games") or []
            entries = ledger_games.items() if isinstance(ledger_games, dict) else enumerate(ledger_games)
            for gid, row in entries:
                score = row.get("internationalScore") or row.get("espn") or row.get("stored") or row.get("second")
                if row.get("excluded") or not isinstance(score, list) or len(score) != 2 or None in score:
                    continue
                schedule.append({"id": str(row.get("id") or gid), "league": league["id"],
                                 "season": league["espnSeasons"][-1], "start": row["start"],
                                 "awayId": str(row["away"]), "homeId": str(row["home"]),
                                 "awayScore": score[0], "homeScore": score[1], "completed": True})
            game = {"start": start, "awayId": str(match["away"]["id"]), "homeId": str(match["home"]["id"])}
            for side in ("away", "home"):
                tid = str(match[side]["id"])
                fresh = coach_pack(coaches.get(tid, {}), game, league, tid, schedule, {}, official_coaches().get(tid))
                old = as_dict(d.get("coaches")).get(side) or {}
                same = bool(fresh.get("name")) and fresh.get("source") == old.get("source") and fresh.get("startDate") == old.get("startDate")
                if not fresh.get("name") or not schedule:
                    continue
                if same and (old.get("games") or 0) > (fresh.get("games") or 0):
                    continue
                if same:
                    for key in ("name", "previous"):
                        if old.get(key):
                            fresh[key] = old[key]
                d.setdefault("coaches", {})[side] = fresh
        d["coachesUpdatedAt"] = stamp
        dump_json(path, d)
        changed_count += 1
    if HUB_OUT.exists():
        hub = load_json(HUB_OUT)
        if update_saved_team_names(hub):
            dump_json(HUB_OUT, hub)
    print("備援更新已存足球檔案", changed_count)
    import subprocess
    import sys
    here = Path(__file__).resolve().parent
    subprocess.check_call(["node", str(here / "v2-lottery.mjs"), str(DATA)])
    subprocess.check_call([sys.executable, str(here / "v2_hub_fallback.py")])
    subprocess.check_call(["node", str(here / "prerender-v2.mjs")])


def run():
    """每次都先嘗試正常抓取 ESPN；上一次的健康紀錄不會停用抓取。"""
    try:
        build()
    except Exception as err:
        espn_state.record(False, FETCH_STATS, error=err, retry_delay=ESPN_BACKOFF["laterDelay"])
        if not isinstance(err, RuntimeError) or not ESPN_STOPPED.is_set() or not any((OUT_DIR / "games").glob("*.json")):
            raise
        refresh_saved_football()
        try:
            import football_fallback
            football_fallback.apply_fallback()
        except Exception as err:
            print("德甲備援未完成", err)
        print("足球 ESPN 請求統計", json.dumps(FETCH_STATS, ensure_ascii=False), "本次全新建立 0 場", flush=True)
        return
    refreshed = int(RUN_RESULT.get("refreshedGames") or 0)
    complete = bool(RUN_RESULT.get("complete"))
    fresh = ESPN_OFFLINE or int(FETCH_STATS.get("espnResponses") or 0) > 0
    success = complete and fresh and not PARTIAL_ERRORS
    if not ESPN_OFFLINE:
        espn_state.record(success, FETCH_STATS, refreshed=refreshed if success else 0,
                          error=None if success else f"足球批次未完整更新：{RUN_RESULT}；{PARTIAL_ERRORS[:3]}")
    try:
        import espn_request_stats
        espn_request_stats.write_batch(
            "football", int(FETCH_STATS.get("espnRequests") or 0),
            int(FETCH_STATS.get("espnCacheHits") or 0) + espn_persist.STATS["persistHits"],
            int(FETCH_STATS.get("http403") or 0) + int(FETCH_STATS.get("http429") or 0),
        )
    except Exception as err:
        print("足球請求統計未寫入", err)
    print("足球 ESPN 請求統計", json.dumps(FETCH_STATS, ensure_ascii=False),
          f"本次建立 {refreshed}/{RUN_RESULT.get('expectedGames', 0)} 場",
          "成功更新" if success else "更新不完整", flush=True)


if __name__ == "__main__":
    run()
