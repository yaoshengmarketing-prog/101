#!/usr/bin/env python3
"""Batch-build football v2 preview snapshots for Taiwan today and tomorrow.

Uses only allowed public sources: ESPN public JSON and existing repo snapshots.
Never invents a number. Missing blocks stay empty or 未提供.
Hard-stops on HTTP 403, 429, or captcha pages.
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
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "football-v2"
HUB_OUT = OUT_DIR / "hub.json"
PREVIEW_OUT = DATA / "football-v2-preview.json"
CACHE = Path(os.environ.get("FOOTBALL_V2_BATCH_CACHE", "/tmp/football-v2-batch"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
WORKERS = 6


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
    "AC米蘭": "米蘭",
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
    "London": "倫敦",
    "Brighton": "布萊頓",
    "Leeds": "里茲",
    "Hull": "赫爾",
    "Sunderland": "桑德蘭",
    "Bournemouth": "伯恩茅斯",
    "Ipswich": "伊普斯維奇",
    "Nottingham": "諾丁漢",
    "Wolverhampton": "伍爾弗漢普頓",
    "Coventry": "考文垂",
    "Burnley": "伯恩利",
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


def fetch(url: str, dest: Path | None = None, pause: float = 0.04) -> bytes:
    if dest and dest.exists() and dest.stat().st_size > 20:
        return dest.read_bytes()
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
    return None if has_latin(name) else name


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


def espn_schedule(league: str, team_id: str, season: int):
    dest = CACHE / "espn" / league / "sched" / f"{team_id}-{season}.json"
    return fetch_json(
        f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams/{team_id}/schedule?season={season}",
        dest,
    )


def espn_fixtures(league: str, team_id: str, season: int):
    dest = CACHE / "espn" / league / "sched" / f"{team_id}-{season}-fixtures.json"
    return fetch_json(
        f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league}/teams/{team_id}/schedule?season={season}&fixture=true",
        dest,
    )


_FPL_INJ_CACHE = None
FPL_TO_ESPN = {
    "arsenal": "359", "aston villa": "362", "bournemouth": "349", "brentford": "337",
    "brighton": "331", "burnley": "379", "chelsea": "363", "crystal palace": "384",
    "everton": "368", "fulham": "370", "ipswich": "373", "leeds": "357",
    "leicester": "375", "liverpool": "364", "man city": "382", "man utd": "360",
    "newcastle": "361", "nott'm forest": "393", "southampton": "376", "spurs": "367",
    "sunderland": "366", "west ham": "371", "wolves": "380",
}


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
                "apps": int(el.get("starts") or 0),
                "starts": int(el.get("starts") or 0),
                "goals": int(el.get("goals_scored") or 0),
                "note": str(el.get("news") or "").strip(),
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
        return {"domestic": "未提供", "international": "未提供", "cup": "未提供", "detail": "未提供"}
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
        return f"本季 {n} 場，場均黃牌 {y/n:.2f} 張、紅牌 {r/n:.2f} 張" if n else "未提供"
    dom = fmt(dom_n, dom_y, dom_r)
    intl = fmt(intl_n, intl_y, intl_r)
    return {"domestic": dom, "international": intl, "cup": "未提供", "detail": dom if dom != "未提供" else intl}


def espn_standings(league: str):
    dest = CACHE / "espn" / f"standings-{league}.json"
    return fetch_json(f"https://site.api.espn.com/apis/v2/sports/soccer/{league}/standings", dest)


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
        "winnerSide": next((side for side in ("away", "home") if sides[side].get("winner")), ""),
        "venue": ((comp.get("venue") or {}).get("fullName")),
        "city": (((comp.get("venue") or {}).get("address") or {}).get("city")),
        "season": season or (ev.get("season") or {}).get("year"),
    }


def collect_league_games(league: dict, dates_tw: list[str]) -> list[dict]:
    games = []
    seen = set()
    for date in utc_dates_for_window(dates_tw):
        try:
            payload = espn_scoreboard(league["id"], date)
        except RuntimeError:
            raise
        except Exception as err:
            print("  賽程失敗", league["id"], date, err)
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
    events = summary.get("keyEvents") or []
    goals = []
    red_home = red_away = 0
    own_home = own_away = 0
    for ev in events:
        kind = ((ev.get("type") or {}).get("type") or "")
        team_id = str(((ev.get("team") or {}).get("id") or ""))
        if kind == "goal" or ev.get("scoringPlay"):
            clock = ((ev.get("clock") or {}).get("displayValue"))
            period = ((ev.get("period") or {}).get("number"))
            text = (ev.get("text") or "") + " " + (ev.get("shortText") or "")
            own = "own goal" in text.lower() or "烏龍" in text
            goals.append({"teamId": team_id, "clock": clock, "period": period, "own": own})
            if own:
                if team_id == home_id:
                    own_home += 1
                elif team_id == away_id:
                    own_away += 1
        if "red" in kind:
            if team_id == home_id:
                red_home += 1
            elif team_id == away_id:
                red_away += 1
    first_goal = hist.get("firstGoal")
    if not first_goal and goals:
        first_goal = goals[0]["teamId"]
    players = {"home": [], "away": []}
    starters = {"home": [], "away": []}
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
                "apps": 1 if apps or item.get("starter") or item.get("subbedIn") else 0,
                "goals": int(as_num(stats.get("totalGoals")) or 0),
                "assists": int(as_num(stats.get("goalAssists")) or 0),
                "shots": int(as_num(stats.get("totalShots")) or 0),
                "sot": int(as_num(stats.get("shotsOnTarget")) or 0),
                "yellow": int(as_num(stats.get("yellowCards")) or 0),
                "red": int(as_num(stats.get("redCards")) or 0),
                "own": int(as_num(stats.get("ownGoals")) or 0),
            }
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
        "homeId": home_id,
        "awayId": away_id,
        "homeScore": score_value(home.get("score")) if score_value(home.get("score")) is not None else (hist.get("score") or [None, None])[0],
        "awayScore": score_value(away.get("score")) if score_value(away.get("score")) is not None else (hist.get("score") or [None, None])[1],
        "htHome": ht[0] if ht else None,
        "htAway": ht[1] if ht else None,
        "homeStats": home_stats,
        "awayStats": away_stats,
        "goals": goals,
        "firstGoal": str(first_goal) if first_goal else None,
        "players": players,
        "starters": starters,
        "redHome": red_home or (card_row.get("red") or [None, None])[0],
        "redAway": red_away or (card_row.get("red") or [None, None])[1],
        "ownHome": own_home,
        "ownAway": own_away,
        "cornersHome": (corner_row.get("full") or [None, None])[0],
        "cornersAway": (corner_row.get("full") or [None, None])[1],
        "cornersHtHome": (corner_row.get("half") or [None, None])[0],
        "cornersHtAway": (corner_row.get("half") or [None, None])[1],
        "venue": venue.get("fullName"),
        "city": (venue.get("address") or {}).get("city"),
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
        own_for = box["ownAway"]
    elif box["awayId"] == team_id:
        mine, opp = "away", "home"
        gf, ga = box["awayScore"], box["homeScore"]
        ht_for, ht_against = box["htAway"], box["htHome"]
        stats, opp_stats = box["awayStats"], box["homeStats"]
        corners, corners_against = box["cornersAway"], box["cornersHome"]
        ht_c, ht_c_against = box["cornersHtAway"], box["cornersHtHome"]
        red, red_against = box["redAway"], box["redHome"]
        own_for = box["ownHome"]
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
        "ownFor": own_for,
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
        "record": record_text(wins, draws, losses) if played else "未提供",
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
        "sampleNote": f"全季 {played} 場" if played else "未提供",
        "rows": [{
            "date": r["date"],
            "side": r["side"],
            "gf": r["gf"],
            "ga": r["ga"],
            "result": result_of(r["gf"], r["ga"]),
            "opp": r["opp"],
        } for r in rows],
    }
    return pack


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
    return " ".join(bits) if bits else "未提供"


def ats_ou_for_team(league_rows: list[dict], team_id: str, team_name: str, lines: dict) -> tuple[dict, dict]:
    ats_rows = []
    ou_rows = []
    ats_counts = {"過": 0, "倒": 0, "走": 0, "半過": 0, "半倒": 0}
    ou_counts = {"開大": 0, "開小": 0, "走": 0, "半開大": 0, "半開小": 0}
    sample = league_rows[-10:]
    for row in sample:
        repo = lines.get(row["id"]) or {}
        spread = repo.get("spread")
        total = repo.get("total")
        if spread is None:
            spread = row.get("spreadHome")
        if total is None:
            total = row.get("totalLine")
        if spread is None:
            continue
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
        if total is None:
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
        "text": count_text(ats_counts, ["過", "半過", "走", "半倒", "倒"]) if ats_rows else "未提供",
        "counts": ats_counts,
        "rows": ats_rows,
        "missing": max(0, len(sample) - len(ats_rows)),
        "sample": len(ats_rows),
    }
    ou = {
        "text": count_text(ou_counts, ["開大", "半開大", "走", "半開小", "開小"]) if ou_rows else "未提供",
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
        return "未提供"
    block = ((summary.get("pickcenter") or summary.get("odds") or [None])[0]) or {}
    if not block:
        return "未提供"
    spread = block.get("spread")
    total = block.get("overUnder")
    away_ml = american_to_decimal(((block.get("awayTeamOdds") or {}).get("moneyLine")))
    home_ml = american_to_decimal(((block.get("homeTeamOdds") or {}).get("moneyLine")))
    draw_ml = american_to_decimal(((block.get("drawOdds") or {}).get("moneyLine") or block.get("draw")))
    bits = []
    if spread is not None:
        # ESPN soccer spread is home handicap
        home_line = float(spread)
        if home_line < 0:
            bits.append(handicap_text(home_name, home_line))
        elif home_line > 0:
            bits.append(handicap_text(away_name, -home_line))
        else:
            bits.append("平手")
    if total is not None:
        bits.append(f"大小 {str(total).replace('.0', '')} 球")
    money = []
    if away_ml:
        money.append(f"{away_name} {away_ml:.2f}")
    if draw_ml:
        money.append(f"和局 {draw_ml:.2f}")
    if home_ml:
        money.append(f"{home_name} {home_ml:.2f}")
    text = "、".join(bits) if bits else "未提供"
    if money:
        text += "；獨贏 " + "、".join(money)
    return text if not has_latin(text) else "未提供"


def standings_map(league_id: str) -> dict:
    out = {}
    try:
        payload = espn_standings(league_id)
    except RuntimeError:
        raise
    except Exception as err:
        print("  積分榜失敗", league_id, err)
        return out
    groups = payload.get("children") or [payload]
    for group in groups:
        for entry in ((group.get("standings") or {}).get("entries") or []):
            team = entry.get("team") or {}
            tid = str(team.get("id") or "")
            stats = {s.get("name"): s.get("displayValue") or s.get("value") for s in entry.get("stats") or []}
            try:
                rank = int(float(stats.get("rank")))
            except (TypeError, ValueError):
                rank = None
            try:
                points = int(float(stats.get("points")))
            except (TypeError, ValueError):
                points = None
            if tid:
                out[tid] = {"rank": rank, "points": points}
    return out


def venue_pair(venue: str | None, city: str | None) -> tuple[str, str]:
    if venue and venue in VENUE_ZH:
        return VENUE_ZH[venue]
    city_zh = CITY_ZH.get(city or "")
    venue_zh = venue if venue and not has_latin(venue) else "未提供"
    return venue_zh, city_zh or "未提供"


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
    scored = [0] * 6
    conceded = [0] * 6
    matches = 0
    missing = 0
    for box in boxes:
        view = team_side_view(box, team_id)
        if not view:
            continue
        if not box.get("goals") and (view["gf"] or view["ga"]):
            missing += 1
            continue
        matches += 1
        for goal in box.get("goals") or []:
            bucket = minute_bucket(goal.get("clock"), goal.get("period"))
            if bucket is None:
                continue
            scoring_team = goal.get("teamId")
            if goal.get("own"):
                scoring_team = box["awayId"] if scoring_team == box["homeId"] else box["homeId"]
            if scoring_team == team_id:
                scored[bucket] += 1
            else:
                conceded[bucket] += 1
    return {"for": scored, "against": conceded, "matches": matches, "missing": missing}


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
    }


def last_lineup(boxes: list[dict], team_id: str) -> dict:
    if not boxes:
        return {"date": "未提供", "starters": ["未提供"]}
    last = boxes[-1]
    view = team_side_view(last, team_id)
    starters = (view or {}).get("starters") or []
    return {"date": tw_date(last["start"]), "starters": starters or ["未提供"]}


def rest_pack(all_rows: list[dict], team_name: str, game_start: str) -> dict:
    if not all_rows:
        return {
            "lastDate": "未提供", "lastLeague": "未提供", "lastSide": "未提供", "lastOpp": "未提供",
            "lastScore": "未提供", "restDays": None, "hours": None, "matchesLast14": 0,
            "matchesLast14Note": "未提供", "lastScoreText": "未提供",
        }
    last = all_rows[-1]
    start = tw_dt(game_start)
    last_dt = tw_dt(last["start"])
    rest_days = (start.date() - last_dt.date()).days - 1
    hours = rnd((start - last_dt).total_seconds() / 3600, 0)
    window_start = start - timedelta(days=14)
    last14 = [r for r in all_rows if tw_dt(r["start"]) >= window_start]
    return {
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
            "league": LEAGUE_NAME.get(ev["league"], "未提供"),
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
            "league": LEAGUE_NAME.get(box["league"], "未提供"),
            "home": home_name_m,
            "away": away_name_m,
            "ftHome": int(box["homeScore"]),
            "ftAway": int(box["awayScore"]),
            "ht": f"{ht_home} 比 {ht_away}" if ht_home is not None and ht_away is not None else "未提供",
            "htHome": ht_home if ht_home is not None else 0,
            "htAway": ht_away if ht_away is not None else 0,
            "redHome": int(box.get("redHome") or 0),
            "redAway": int(box.get("redAway") or 0),
            "extra": None,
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
    detail = "、".join(f"{name} {count} 場" for name, count in league_counts.items()) or "沒有交手樣本"
    return {
        "awayWins": away_wins,
        "homeWins": home_wins,
        "cityWins": away_wins,
        "newcastleWins": home_wins,
        "draws": draws,
        "matches": matches,
        "detail": f"這 {len(matches)} 場都在 90 分鐘含補時內結束，沒有延長賽或十二碼。" if matches else "近三年沒有公開交手紀錄。",
        "compNote": f"其中{detail}。每場上半場比分與紅牌已列在上方。" if matches else "沒有交手明細。",
    }


def snapshot_for_game(game, league, boxes_by_id, team_boxes, team_sched, standings, lines, upcoming_summary):
    away_id, home_id = game["awayId"], game["homeId"]
    away_name, home_name = names().team(away_id), names().team(home_id)
    if not away_name or not home_name:
        raise RuntimeError(f"隊名尚未有中文譯名：{away_id} {home_id}")
    start = game["start"]

    current_season = league["espnSeasons"][-1]

    def before_boxes(team_id, league_only=False):
        rows = []
        for box in team_boxes.get(team_id) or []:
            if box["start"] >= start or not box.get("completed"):
                continue
            if league_only and box["league"] != league["id"]:
                continue
            if league_only and box.get("season") not in (None, current_season):
                continue
            rows.append(box)
        rows.sort(key=lambda b: b["start"])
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
                "leagueName": LEAGUE_NAME.get(box["league"], "未提供"),
            })
            rows.append(view)
        return rows

    away_league = league_views(away_id)
    home_league = league_views(home_id)
    away_all = all_views(away_id)
    home_all = all_views(home_id)
    away_home_rows = [r for r in away_league if r["side"] == "客"]
    home_home_rows = [r for r in home_league if r["side"] == "主"]
    venue, city = venue_pair(game.get("venue") or as_dict(as_dict(as_dict(upcoming_summary).get("gameInfo")).get("venue")).get("fullName"), game.get("city"))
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
            "round": game.get("round") or "未提供",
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
            "away": {"name": "未提供", "changed": False, "previous": "未提供"},
            "home": {"name": "未提供", "changed": False, "previous": "未提供"},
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
            "taiwan": "待公布",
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
    return payload


def league_status(name, games, error=None):
    if error:
        return {"name": name, "status": "暫無此項資料", "reason": "來源未提供", "games": []}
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


def build_league(league, games, lines, history, corners, cards):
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
    out = []
    for game in games:
        try:
            summary = espn_summary(league["id"], game["id"])
        except RuntimeError:
            raise
        except Exception as err:
            print("  本場摘要失敗", game["id"], err)
            summary = None
        if summary:
            venue = ((summary.get("gameInfo") or {}).get("venue") or {})
            game["venue"] = venue.get("fullName") or game.get("venue")
            game["city"] = ((venue.get("address") or {}).get("city")) or game.get("city")
        try:
            snap = snapshot_for_game(game, league, boxes, team_boxes, team_sched, standings, lines, summary)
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
    for league in LEAGUES:
        print("收集", league["name"])
        try:
            games = collect_league_games(league, dates_tw)
            snaps = build_league(league, games, lines, history, corners, cards)
            snapshots.extend(snaps)
            hub["leagues"].append(league_status(league["name"], [hub_game_row(s) for s in snaps]))
        except RuntimeError:
            raise
        except Exception as err:
            print(league["name"], "失敗", err)
            hub["leagues"].append(league_status(league["name"], [], err))

    clear_old_games()
    for snap in snapshots:
        file_id = f"{snap['match']['leagueId']}-{snap['match']['id']}"
        dump_json(OUT_DIR / "games" / f"{file_id}.json", snap)

    dump_json(HUB_OUT, hub)
    if snapshots:
        featured = sorted(snapshots, key=lambda s: (s["match"]["taiwanDate"], s["match"]["taiwanTime"]))[0]
        dump_json(PREVIEW_OUT, featured)
        print("featured", featured["match"]["away"]["name"], featured["match"]["home"]["name"])
    else:
        print("窗內沒有場次，保留既有 football-v2-preview.json")
    print("wrote", HUB_OUT, "games", len(snapshots))
    for lg in hub["leagues"]:
        print(lg["name"], lg["status"], len(lg["games"]), lg.get("reason") or "")
    import subprocess
    import sys
    here = Path(__file__).resolve().parent
    subprocess.check_call([sys.executable, str(here / "v2_hub_fallback.py")])
    subprocess.check_call(["node", str(here / "prerender-v2.mjs")])


if __name__ == "__main__":
    build()
