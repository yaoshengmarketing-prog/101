#!/usr/bin/env python3
"""Batch-build tennis v2 preview snapshots for today's and tomorrow's matches.

Discovers ATP and WTA singles from ESPN public JSON and official United Cup
schedules. Uses the existing Sackmann / Tennis Abstract calculation engine.
Never invents a number. Missing fields stay marked 未提供.
Hard-stops on HTTP 403 or captcha. Does not fetch forbidden live-score sites.
"""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

import importlib.util

from tennis_v2_names import zh_player, zh_tourney

_ENGINE_PATH = Path(__file__).resolve().parent / "build-tennis-v2-preview.py"
_SPEC = importlib.util.spec_from_file_location("build_tennis_v2_preview", _ENGINE_PATH)
engine = importlib.util.module_from_spec(_SPEC)
assert _SPEC.loader is not None
_SPEC.loader.exec_module(engine)

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "tennis-v2"
GAMES_DIR = OUT_DIR / "games"
HUB_OUT = OUT_DIR / "hub.json"
PREVIEW_OUT = DATA / "tennis-v2-preview.json"
CACHE = Path(engine.os.environ.get("TENNIS_V2_BATCH_CACHE", "/tmp/tennis-v2/batch"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

FORBIDDEN = engine.FORBIDDEN
ESPN = {
    "atp": "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard",
    "wta": "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard",
}
UNITED_CUP_DAYS = range(1, 7)
COUNTRY_ZH = {
    "USA": "美國", "KAZ": "哈薩克", "CRO": "克羅埃西亞", "POL": "波蘭", "SUI": "瑞士",
    "ITA": "義大利", "DEN": "丹麥", "FRA": "法國", "GBR": "英國", "CZE": "捷克",
    "GRE": "希臘", "BEL": "比利時", "ARG": "阿根廷", "AUS": "澳洲", "GER": "德國",
    "CAN": "加拿大", "ESP": "西班牙", "HUN": "匈牙利",
}
CITY_ZH = {"Perth": "珀斯", "Sydney": "雪梨"}
VENUE_ZH = {"RAC Arena": "珀斯賽場", "Ken Rosewall Arena": "雪梨賽場"}
FEATURED_PAIR = {"Coco Gauff", "Yulia Putintseva"}


def fetch(url: str, dest: Path | None = None) -> bytes:
    low = url.lower()
    if any(bad in low for bad in FORBIDDEN):
        raise RuntimeError(f"禁止來源 {url}")
    if dest and dest.exists() and dest.stat().st_size > 40:
        return dest.read_bytes()
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            body = resp.read()
    except urllib.error.HTTPError as err:
        if err.code in (403, 429) or err.code >= 400:
            raise RuntimeError(f"來源拒絕或失敗 {err.code} {url}") from err
        raise
    text = body[:240].decode("utf-8", "replace").lower()
    if "captcha" in text or "verify you are human" in text:
        raise RuntimeError(f"來源回傳驗證頁 {url}")
    if dest:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(body)
    return body


def fetch_json(url: str, dest: Path) -> dict:
    return json.loads(fetch(url, dest).decode("utf-8"))


def taiwan_today() -> date:
    raw = (os.environ.get("TENNIS_V2_TODAY") or "").strip()
    if raw:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    return datetime.now(TW).date()


def taiwan_now() -> datetime:
    today = taiwan_today()
    now = datetime.now(TW)
    return datetime(today.year, today.month, today.day, now.hour, now.minute, now.second, tzinfo=TW)


def parse_tw_date(value: str | date) -> date:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    text = str(value or "").strip().replace("-", "/")
    parts = [int(p) for p in text.split("/")[:3]]
    return date(parts[0], parts[1], parts[2])


def display_tw_date(value: str | date) -> str:
    day = parse_tw_date(value)
    return f"{day.year}/{day.month}/{day.day}"


def tw_dates(days: int = 2) -> list[date]:
    start = taiwan_today()
    return [start + timedelta(days=i) for i in range(days)]


def ymd_compact(day: str | date) -> str:
    parsed = parse_tw_date(day)
    return parsed.strftime("%Y%m%d")


def parse_iso_tw(value: str) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(TW)
    except ValueError:
        return None


def slug_id(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").lower())


def named_player(name: str) -> bool:
    text = (name or "").strip()
    return bool(text) and text.upper() not in {"TBD", "BYE", "QUALIFIER"} and "/" not in text


class UnitedCupParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        text = " ".join((data or "").split())
        if text:
            self.parts.append(text)


NAME_ALIASES = {
    "Aleksandr Shevchenko": "Alexander Shevchenko",
    "Felix Auger Aliassime": "Felix Auger-Aliassime",
}


def canon_player(name: str) -> str:
    text = " ".join((name or "").split())
    return NAME_ALIASES.get(text, text)


STOP_TOKENS = {
    "H2H", "RR", "VS", "MIX", "Day", "Print Schedule", "Followed By",
    "Schedule", "Use Local Time Zone",
}


def read_name(parts: list[str], start: int, step: int) -> tuple[str, int]:
    tokens = []
    i = start
    while 0 <= i < len(parts):
        tok = parts[i]
        if tok in STOP_TOKENS or tok.startswith("Followed By") or re.fullmatch(r"[A-Z]{3}", tok) or tok in VENUE_ZH:
            break
        if re.fullmatch(r"\d+\s*-\s*\d+", tok) or "Group" in tok or "Starts at" in tok or tok.startswith("Not Before"):
            break
        tokens.append(tok)
        i += step
        if len(tokens) >= 4:
            break
    if step < 0:
        tokens.reverse()
    return canon_player(" ".join(tokens)), i


def parse_united_cup_day(html: str, year: int = 2027) -> list[dict]:
    parser = UnitedCupParser()
    parser.feed(html)
    parts = parser.parts
    text = "\n".join(parts)
    date_m = re.search(
        r"(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+January\s+(\d{1,2}),\s+2027",
        text,
    )
    if not date_m:
        return []
    day = int(date_m.group(2))
    date_key = f"{year}01{day:02d}"
    matches = []
    home = away = city = venue = None
    session = None
    kickoff_kind = "unknown"
    session_order = 0
    i = 0
    while i < len(parts):
        tok = parts[i]
        # Group headers have country, team score, city/group, then opponent.
        # The score is not necessarily 0–0 once the tie has begun.
        if (tok in COUNTRY_ZH and i + 3 < len(parts)
                and re.fullmatch(r"\d+\s*-\s*\d+", parts[i + 1])
                and re.fullmatch(r"(?:Perth|Sydney) - Group [A-F]", parts[i + 2])
                and parts[i + 3] in COUNTRY_ZH):
            home, away = tok, parts[i + 3]
            session, kickoff_kind, session_order = None, "unknown", 0
            venue = None
        if "Perth" in tok or "Sydney" in tok:
            city = "Perth" if "Perth" in tok else "Sydney"
        if tok in VENUE_ZH:
            venue = tok
        if "Starts at" in tok or tok.startswith("Not Before"):
            tm = re.search(r"(\d{1,2}:\d{2})\s*(am|pm)", tok, re.I)
            if tm:
                hh, mm = tm.group(1).split(":")
                hour = int(hh)
                if tm.group(2).lower() == "pm" and hour != 12:
                    hour += 12
                if tm.group(2).lower() == "am" and hour == 12:
                    hour = 0
                session = f"{hour:02d}:{mm}"
                kickoff_kind = "not_before" if tok.startswith("Not Before") else "fixed"
                session_order = 0
        elif tok.startswith("Followed By"):
            kickoff_kind = "followed_by"
            session_order += 1
        if tok == "VS" and city and home and away:
            left, _ = read_name(parts, i - 1, -1)
            right, _ = read_name(parts, i + 1, 1)
            if named_player(left) and named_player(right) and "MIX" not in (left, right):
                # Later singles inherit the session start for ordering only, not a promised match kickoff.
                tw = None
                if session:
                    hour, minute = [int(x) for x in session.split(":")]
                    local_tz = timezone(timedelta(hours=11)) if city == "Sydney" else TW
                    tw = datetime(year, 1, day, hour, minute, tzinfo=local_tz).astimezone(TW)
                tw_date = f"{tw.year}/{tw.month}/{tw.day}" if tw else f"{year}/1/{day}"
                tour = "wta" if _looks_wta(left, right) else "atp"
                matches.append({
                    "id": f"uc{date_key}-{slug_id(left)}-{slug_id(right)}",
                    "tour": tour,
                    "jia": left,
                    "yi": right,
                    "eventKey": "United Cup",
                    "event": "聯合盃",
                    "eventYear": "202701",
                    "level": "國家隊團體賽",
                    "round": f"{CITY_ZH[city]}站循環賽",
                    "cutoff": date_key,
                    "taiwanDate": tw_date,
                    "taiwanTime": f"{tw_date} {tw.strftime('%H:%M')}" if tw else "",
                    "kickoffKind": kickoff_kind if tw else "unknown",
                    "sessionOrder": session_order,
                    "venue": VENUE_ZH.get(venue or "", "未提供"),
                    "city": CITY_ZH[city],
                    "surface": "室外硬地",
                    "surfacePref": "outdoorHard",
                    "bestOf": 3,
                    "jiaEntry": f"{COUNTRY_ZH.get(home, '未提供')}隊{'女' if tour == 'wta' else '男'}單",
                    "yiEntry": f"{COUNTRY_ZH.get(away, '未提供')}隊{'女' if tour == 'wta' else '男'}單",
                    "previewKind": "聯合盃女單賽前數據" if tour == "wta" else "聯合盃男單賽前數據",
                    "includeSackmann2026": not (left == "Coco Gauff" and right == "Yulia Putintseva"),
                    "source": "unitedcup",
                })
        i += 1
    return matches


def _looks_wta(left: str, right: str) -> bool:
    wta_names = {
        "Coco Gauff", "Yulia Putintseva", "Donna Vekic", "Maja Chwalinska", "Belinda Bencic",
        "Elisabetta Cocciaretto", "Clara Tauson", "Diane Parry", "Emma Raducanu", "Linda Noskova",
        "Maria Sakkari", "Elise Mertens", "Solana Sierra", "Talia Gibson", "Tamara Korpatsch",
        "Victoria Mboko", "Paula Badosa", "Anna Bondar",
    }
    return left in wta_names or right in wta_names


def discover_united_cup() -> list[dict]:
    found = []
    seen = set()
    for day in UNITED_CUP_DAYS:
        url = f"https://www.unitedcup.com/en/scores/schedule?day={day}"
        dest = CACHE / "unitedcup" / f"day-{day}.html"
        try:
            html = fetch(url, dest).decode("utf-8", "replace")
        except RuntimeError as err:
            print("聯合盃賽程未取得", day, err)
            continue
        for row in parse_united_cup_day(html):
            key = (row["tour"], row["id"])
            if key in seen:
                continue
            seen.add(key)
            found.append(row)
    return found


def discover_espn(dates: list[str]) -> list[dict]:
    if not dates:
        return []
    start = ymd_compact(dates[0])
    end = ymd_compact(dates[-1])
    found = []
    seen = set()
    for tour, base in ESPN.items():
        url = f"{base}?dates={start}-{end}"
        dest = CACHE / "espn" / f"{tour}-{start}-{end}.json"
        payload = fetch_json(url, dest)
        for ev in payload.get("events") or []:
            event_name = ev.get("name") or ""
            venue = ((ev.get("venue") or {}).get("displayName") or "")
            city = venue.split(",")[0].strip() if venue else "未提供"
            want = "Men's Singles" if tour == "atp" else "Women's Singles"
            for grouping in ev.get("groupings") or []:
                gname = ((grouping.get("grouping") or {}).get("displayName") or "")
                if gname != want:
                    continue
                for comp in grouping.get("competitions") or []:
                    status = ((comp.get("status") or {}).get("type") or {})
                    if status.get("completed"):
                        continue
                    names = []
                    for athlete in comp.get("competitors") or []:
                        names.append(((athlete.get("athlete") or {}).get("displayName") or "").strip())
                    if len(names) < 2 or not all(named_player(n) for n in names[:2]):
                        continue
                    tw = parse_iso_tw(comp.get("date") or comp.get("startDate") or "")
                    if not tw:
                        continue
                    taiwan_date = f"{tw.year}/{tw.month}/{tw.day}"
                    if parse_tw_date(taiwan_date) not in {parse_tw_date(d) for d in dates}:
                        continue
                    jia, yi = names[0], names[1]
                    mid = str(comp.get("id") or f"{slug_id(jia)}-{slug_id(yi)}")
                    key = (tour, mid)
                    if key in seen:
                        continue
                    seen.add(key)
                    rnd = ((comp.get("round") or {}).get("displayName") or "主戰表")
                    found.append({
                        "id": mid,
                        "tour": tour,
                        "jia": jia,
                        "yi": yi,
                        "eventKey": event_name,
                        "event": event_name,
                        "eventYear": tw.strftime("%Y%m"),
                        "level": "巡迴賽",
                        "round": rnd,
                        "cutoff": tw.strftime("%Y%m%d"),
                        "taiwanDate": taiwan_date,
                        "taiwanTime": f"{taiwan_date} {tw.strftime('%H:%M')}",
                        "venue": "未提供",
                        "city": city if not re.search(r"[A-Za-z]", city) else "未提供",
                        "surface": "室外硬地",
                        "surfacePref": "outdoorHard",
                        "bestOf": 3,
                        "jiaEntry": "直接參賽",
                        "yiEntry": "直接參賽",
                        "previewKind": "男單賽前數據" if tour == "atp" else "女單賽前數據",
                        "source": "espn",
                    })
    return found


def next_window_dates(max_ahead: int = 16) -> list[date]:
    start = taiwan_today() + timedelta(days=2)
    found = []
    for i in range(max_ahead):
        day = start + timedelta(days=i)
        espn = discover_espn([day])
        if espn:
            found.append(day)
            if len(found) >= 2:
                break
    return found


def featured_spec() -> dict:
    return {
        "id": "uc20270102-cocogauff-yuliaputintseva",
        "tour": "wta",
        "jia": "Coco Gauff",
        "yi": "Yulia Putintseva",
        "jiaId": "221103",
        "yiId": "201709",
        "jiaTa": "CocoGauff",
        "yiTa": "YuliaPutintseva",
        "jiaRank": 4,
        "yiRank": 61,
        "jiaPeak": 2,
        "yiPeak": 20,
        "eventKey": "United Cup",
        "event": "聯合盃",
        "eventYear": "202701",
        "level": "國家隊團體賽",
        "round": "珀斯站甲組循環賽",
        "cutoff": "20270102",
        "taiwanDate": "2027/1/2",
        "taiwanTime": "2027/1/2 17:00",
        "kickoffKind": "not_before",
        "sessionOrder": 0,
        "venue": "珀斯賽場",
        "city": "珀斯",
        "surface": "室外硬地",
        "surfacePref": "outdoorHard",
        "bestOf": 3,
        "jiaEntry": "美國隊女單",
        "yiEntry": "哈薩克隊女單",
        "previewKind": "聯合盃女單賽前數據",
        "includeSackmann2026": False,
        "source": "unitedcup",
    }


def timing_fields(spec: dict) -> dict:
    # taiwanTime is the session sort clock for followed_by; consumers must use kickoffKind for display.
    return {"kickoffKind": spec["kickoffKind"], "sessionOrder": spec.get("sessionOrder", 0)} if "kickoffKind" in spec else {}


def featured_with_timing(spec: dict) -> dict:
    featured = featured_spec()
    for field in ("taiwanDate", "taiwanTime", "kickoffKind", "sessionOrder"):
        if field in spec:
            featured[field] = spec[field]
    return featured


def set_match_timing(payload: dict, spec: dict) -> None:
    match = payload["match"]
    match.update({"taiwanTime": spec["taiwanTime"], "taiwanDate": spec["taiwanDate"], **timing_fields(spec)})


def match_sort_key(row: dict) -> tuple:
    return (parse_tw_date(row["taiwanDate"]), row.get("taiwanTime") or "99:99", row.get("sessionOrder", 0), row.get("jia") or "")


def hub_row(spec: dict, status: str) -> dict:
    file_id = f"{spec['tour']}-{spec['id']}"
    return {
        "id": spec["id"],
        "tourId": spec["tour"],
        "tour": "ATP 男子職網" if spec["tour"] == "atp" else "WTA 女子職網",
        "taiwanTime": spec["taiwanTime"],
        "taiwanDate": spec["taiwanDate"],
        **timing_fields(spec),
        "status": status,
        "event": spec.get("event") if not re.search(r"[A-Za-z]", spec.get("event") or "") else zh_tourney(spec.get("eventKey") or spec.get("event") or "United Cup"),
        "jia": zh_player(spec["jia"]),
        "yi": zh_player(spec["yi"]),
        "file": f"data/tennis-v2/games/{file_id}.json",
        "game": file_id,
    }


def build_one(spec: dict) -> dict:
    engine.configure_fixture(spec)
    payload = engine.build_snapshot(spec)
    payload["match"]["id"] = spec["id"]
    payload["match"]["title"] = f"{zh_player(spec['jia'])}對{zh_player(spec['yi'])}"
    payload["match"]["event"] = spec.get("event") if spec.get("event") and not re.search(r"[A-Za-z]", spec.get("event")) else zh_tourney(spec.get("eventKey") or "United Cup")
    payload["match"]["level"] = spec.get("level") or payload["match"]["level"]
    payload["match"]["round"] = spec.get("round") or payload["match"]["round"]
    set_match_timing(payload, spec)
    payload["match"]["venue"] = spec.get("venue") or "未提供"
    payload["match"]["city"] = spec.get("city") or "未提供"
    payload["previewKind"] = spec.get("previewKind") or payload["previewKind"]
    if spec.get("jia") == "Coco Gauff" and spec.get("yi") == "Yulia Putintseva":
        payload["notes"]["scopeRule"] = "上方範圍按鈕會同步更改戰績標題。同場地指室外硬地；近五十二週全場地、最近十場與生涯皆不分場地。"
        payload["sources"] = [
            {"name": "聯合盃官方賽程與交手紀錄", "use": "核對開賽日期、對戰組合、場館與生涯交手四場", "where": "官方賽程頁"},
            {"name": "女子職業網球巡迴賽官方排名與球員頁", "use": "核對目前排名、生涯最高排名與公開年終勝負", "where": "官方排名與球員資料"},
            {"name": "傑夫·薩克曼女子巡迴賽公開對戰檔", "use": "二〇二五年以前的勝負、盤局、發球與破發點原始次數", "where": "公開典藏鏡像的年度表格"},
            {"name": "網球資料站公開對戰紀錄", "use": "補上二〇二六年巡迴賽主戰表比分、耗時與發球次數", "where": "公開球員對戰腳本"},
            {"name": "公開百科與公開新聞", "use": "交叉核對譯名、輪次與台灣時間", "where": "公開百科與新聞"},
        ]
    return payload


def dump(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> int:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    GAMES_DIR.mkdir(parents=True, exist_ok=True)
    reuse_games = os.environ.get("TENNIS_V2_REUSE_GAMES") == "1"
    if not reuse_games:
        for old in GAMES_DIR.glob("*.json"):
            old.unlink()

    today_tomorrow = tw_dates(2)
    window_set = set(today_tomorrow)
    today = today_tomorrow[0]
    print("台灣日期窗", [display_tw_date(d) for d in today_tomorrow])
    window_matches = discover_espn(today_tomorrow)
    united = discover_united_cup()
    for row in united:
        if parse_tw_date(row["taiwanDate"]) in window_set:
            window_matches.append(row)

    zero_today = len(window_matches) == 0
    upcoming = []
    if zero_today:
        upcoming = [
            row for row in united
            if parse_tw_date(row["taiwanDate"]) >= today and parse_tw_date(row["taiwanDate"]) not in window_set
        ]
        if not upcoming:
            ahead = next_window_dates()
            print("下一個賽事窗", [display_tw_date(d) for d in ahead])
            upcoming = discover_espn(ahead)
        upcoming = [
            row for row in upcoming
            if parse_tw_date(row["taiwanDate"]) >= today
        ]
        # Always keep the known featured United Cup match available.
        if not any({row["jia"], row["yi"]} == FEATURED_PAIR for row in upcoming):
            featured_day = parse_tw_date(featured_spec()["taiwanDate"])
            if featured_day >= today:
                upcoming.insert(0, featured_spec())
    else:
        upcoming = [
            row for row in united
            if parse_tw_date(row["taiwanDate"]) > today_tomorrow[-1]
        ]

    featured = None
    for row in window_matches + upcoming:
        if {row["jia"], row["yi"]} == FEATURED_PAIR:
            featured = featured_with_timing(row)
            break
    if featured is None:
        featured = featured_spec() if PREVIEW_OUT.exists() else (window_matches or upcoming or [featured_spec()])[0]

    built = []
    errors = []
    targets = window_matches + upcoming
    # Build featured first so preview.json stays intact even if later matches fail.
    ordered = [featured] + [row for row in targets if {row["jia"], row["yi"]} != FEATURED_PAIR]
    seen = set()
    for spec in ordered:
        key = (spec["tour"], spec["id"])
        if key in seen:
            continue
        seen.add(key)
        try:
            if {spec["jia"], spec["yi"]} == FEATURED_PAIR:
                spec = featured_with_timing(spec)
            file_id = f"{spec['tour']}-{spec['id']}"
            game_path = GAMES_DIR / f"{file_id}.json"
            if reuse_games and game_path.exists():
                payload = json.loads(game_path.read_text(encoding="utf-8"))
                set_match_timing(payload, spec)
            else:
                payload = build_one(spec)
            dump(game_path, payload)
            built.append((spec, payload))
            print("wrote", file_id, payload["jia"]["name"], payload["yi"]["name"])
        except Exception as err:
            errors.append(f"{spec.get('jia')} / {spec.get('yi')}: {err}")
            print("略過場次", spec.get("jia"), spec.get("yi"), err)

    featured_payload = None
    for spec, payload in built:
        if {spec["jia"], spec["yi"]} == FEATURED_PAIR:
            featured_payload = payload
            break
    if featured_payload is None and PREVIEW_OUT.exists():
        featured_payload = json.loads(PREVIEW_OUT.read_text(encoding="utf-8"))
        print("保留既有精選預覽")
    if featured_payload is None:
        raise RuntimeError("沒有可寫入的精選場次")
    dump(PREVIEW_OUT, featured_payload)

    tours = []
    for tour, name in (("atp", "ATP 男子職網"), ("wta", "WTA 女子職網")):
        games = [
            hub_row(spec, "未開賽")
            for spec, _ in built
            if spec["tour"] == tour and parse_tw_date(spec["taiwanDate"]) in window_set
        ]
        games.sort(key=match_sort_key)
        if games:
            tours.append({"id": tour, "name": name, "status": "有賽程", "reason": None, "games": games})
        else:
            tours.append({
                "id": tour,
                "name": name,
                "status": "今日暫無開賽",
                "reason": "今日與明日沒有公開賽程",
                "games": [],
            })

    upcoming_rows = []
    for spec, _ in built:
        match_day = parse_tw_date(spec["taiwanDate"])
        if match_day < today or match_day in window_set:
            continue
        upcoming_rows.append(hub_row(spec, "即將開打"))
    upcoming_rows.sort(key=match_sort_key)

    hub = {
        "schema": 2,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dates": [display_tw_date(d) for d in today_tomorrow],
        "status": "今日暫無開賽" if zero_today else "有賽程",
        "reason": "今日與明日沒有公開賽程" if zero_today else None,
        "tours": tours,
        "upcoming": upcoming_rows,
        "featured": hub_row(featured_spec(), "即將開打" if zero_today else "未開賽"),
        "errors": errors,
    }
    dump(HUB_OUT, hub)
    print("wrote", HUB_OUT, "games", len(built), "status", hub["status"])
    import subprocess
    import sys
    here = Path(__file__).resolve().parent
    subprocess.check_call([sys.executable, str(here / "v2_hub_fallback.py")])
    subprocess.check_call(["node", str(here / "prerender-v2.mjs")])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
