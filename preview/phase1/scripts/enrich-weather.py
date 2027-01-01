#!/usr/bin/env python3
"""補室外場開賽時的氣溫、降雨、風速。只用 Open-Meteo 與 ESPN 場館資料。抓不到就留空。"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from functools import lru_cache
from datetime import datetime, timezone
from pathlib import Path

from football_venues import venue_city

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
UA = {"User-Agent": "Uncai101-Preview/1.0 (public venue and weather batch)"}
BLOCKED_HOSTS = set()


def get_json(url: str):
    host = urllib.parse.urlsplit(url).hostname
    if host in BLOCKED_HOSTS:
        raise RuntimeError(f"本次已停止請求 {host}")
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as err:
        if err.code in (403, 429):
            BLOCKED_HOSTS.add(host)
        raise


@lru_cache(maxsize=128)
def geocode(city: str, country: str | None = None):
    if not city:
        return None
    query = urllib.parse.urlencode({"name": city, "count": 5, "language": "en", "format": "json"})
    try:
        payload = get_json("https://geocoding-api.open-meteo.com/v1/search?" + query)
    except Exception as err:
        print("定位失敗", city, err)
        return None
    rows = payload.get("results") or []
    if country:
        want = country.lower()
        matched = [r for r in rows if want in str(r.get("country") or "").lower() or want in str(r.get("country_code") or "").lower()]
        if matched:
            rows = matched
    if not rows:
        return None
    return float(rows[0]["latitude"]), float(rows[0]["longitude"])


def forecast(lat: float, lon: float, start_iso: str):
    if not start_iso:
        return None
    start = datetime.fromisoformat(start_iso.replace("Z", "+00:00")).astimezone(timezone.utc)
    day = start.strftime("%Y-%m-%d")
    query = urllib.parse.urlencode({
        "latitude": f"{lat:.4f}",
        "longitude": f"{lon:.4f}",
        "hourly": "temperature_2m,precipitation,wind_speed_10m,relative_humidity_2m,wind_direction_10m",
        "timezone": "UTC",
        "start_date": day,
        "end_date": day,
        "wind_speed_unit": "kmh",
    })
    try:
        payload = get_json("https://api.open-meteo.com/v1/forecast?" + query)
    except Exception as err:
        print("天氣失敗", err)
        return None
    hours = (payload.get("hourly") or {}).get("time") or []
    target = start.strftime("%Y-%m-%dT%H:00")
    if target not in hours:
        # nearest hour
        if not hours:
            return None
        target = min(hours, key=lambda h: abs(datetime.fromisoformat(h).replace(tzinfo=timezone.utc) - start))
    idx = hours.index(target)
    def pick(key):
        vals = (payload.get("hourly") or {}).get(key) or []
        return vals[idx] if idx < len(vals) else None
    temp = pick("temperature_2m")
    rain = pick("precipitation")
    wind = pick("wind_speed_10m")
    humidity = pick("relative_humidity_2m")
    direction = pick("wind_direction_10m")
    if all(value is None for value in (temp, rain, wind, humidity, direction)):
        return None
    return {
        "indoor": False,
        "tempC": None if temp is None else round(float(temp), 1),
        "rainMm": None if rain is None else round(float(rain), 1),
        "windKmh": None if wind is None else round(float(wind), 1),
        "elevationM": payload.get("elevation"),
        "humidityPct": None if humidity is None else round(float(humidity)),
        "windDirDeg": None if direction is None else round(float(direction)),
        "hourUtc": target,
        "source": "Open-Meteo",
    }


CITY_ZH = {
    "雪梨": ("Sydney", "Australia"),
    "珀斯": ("Perth", "Australia"),
    "倫敦": ("London", "United Kingdom"),
    "利物浦": ("Liverpool", "United Kingdom"),
    "布萊頓": ("Brighton", "United Kingdom"),
    "桑德蘭": ("Sunderland", "United Kingdom"),
    "里茲": ("Leeds", "United Kingdom"),
    "伯恩茅斯": ("Bournemouth", "United Kingdom"),
    "諾丁漢": ("Nottingham", "United Kingdom"),
}


def espn_venue(sport_path: str, event_id: str, cached: Path | None = None):
    url = f"https://site.api.espn.com/apis/site/v2/sports/{sport_path}" if not event_id else f"https://site.api.espn.com/apis/site/v2/sports/{sport_path}/{event_id}"
    try:
        payload = json.loads(cached.read_text()) if cached and cached.exists() else get_json(url)
    except Exception as err:
        print("場館失敗", event_id, err)
        return None
    venue = ((payload.get("gameInfo") or {}).get("venue")) or {}
    address = venue.get("address") or {}
    return {
        "name": venue.get("fullName"),
        "city": venue_city(venue),
        "country": address.get("country"),
        "indoor": venue.get("indoor") is True,
    }


FOOTBALL_PATH = {
    "eng.1": "soccer/eng.1",
    "esp.1": "soccer/esp.1",
    "ita.1": "soccer/ita.1",
    "ger.1": "soccer/ger.1",
    "fra.1": "soccer/fra.1",
    "aus.1": "soccer/aus.1",
    "uefa.champions": "soccer/uefa.champions",
}


def weather_for(city, country, start, indoor=False):
    if indoor:
        return {"indoor": True}
    if city in CITY_ZH:
        city, country = CITY_ZH[city]
    point = geocode(city, country)
    if not point:
        return None
    return forecast(point[0], point[1], start)


def enrich_football():
    folder = DATA / "football-v2" / "games"
    for path in sorted(folder.glob("*.json")):
        doc = json.loads(path.read_text())
        match = doc.get("match") or {}
        league = match.get("leagueId") or ""
        sport = FOOTBALL_PATH.get(league)
        venue = None
        if sport and match.get("id"):
            event = match["id"]
            cache = Path(os.environ.get("FOOTBALL_V2_BATCH_CACHE", "/tmp/football-v2-batch"))
            venue = espn_venue(f"{sport}/summary?event={event}", "", cache / "espn" / league / "summary" / f"{event}.json")
        city = (venue or {}).get("city")
        country = (venue or {}).get("country")
        if not city and match.get("city") not in (None, "", "未提供"):
            city = match.get("city")
        start = (match.get("scoreboard") or {}).get("start")
        weather = weather_for(city, country, start, bool((venue or {}).get("indoor")))
        if weather:
            previous = doc.get("weather") if isinstance(doc.get("weather"), dict) else {}
            weather = dict(weather)
            if venue and venue.get("name"):
                weather["venue"] = venue["name"]
            elif previous.get("venue") and previous.get("hourUtc") == weather.get("hourUtc"):
                weather["venue"] = previous["venue"]
            if weather.get("elevationM") is None and previous.get("hourUtc") == weather.get("hourUtc") and previous.get("elevationM") is not None:
                weather["elevationM"] = previous["elevationM"]
            doc["weather"] = weather
            if isinstance(match.get("travel"), dict) and match["travel"].get("elevationM") is None and weather.get("elevationM") is not None:
                match["travel"]["elevationM"] = round(weather["elevationM"])
            if "dataCompleteness" in match and "天氣" not in match["dataCompleteness"]:
                match["dataCompleteness"].append("天氣")
            path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
            print("足球天氣", path.name, weather.get("indoor"), weather.get("tempC"))
        else:
            previous = doc.get("weather") if isinstance(doc.get("weather"), dict) else {}
            travel = match.get("travel")
            if isinstance(travel, dict) and travel.get("elevationM") is None and previous.get("elevationM") is not None:
                travel["elevationM"] = round(previous["elevationM"])
                path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
            print("足球天氣留空", path.name, city)


def enrich_tennis():
    folder = DATA / "tennis-v2" / "games"
    for path in sorted(folder.glob("*.json")):
        doc = json.loads(path.read_text())
        match = doc.get("match") or {}
        surface = str(match.get("surface") or "") + str(match.get("roof") or "")
        indoor = "室內" in surface
        start = (match.get("scoreboard") or {}).get("start") or match.get("start")
        if not start:
            # taiwan time is local UTC+8
            stamp = str(match.get("taiwanTime") or "")
            try:
                parts = stamp.replace("/", " ").replace(":", " ").split()
                local = datetime(int(parts[0]), int(parts[1]), int(parts[2]), int(parts[3]), int(parts[4]))
                start = local.replace(tzinfo=timezone.utc).timestamp()
                start = datetime.fromtimestamp(start - 8 * 3600, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            except ValueError:
                start = None
        weather = weather_for(match.get("city"), None, start, indoor)
        if weather:
            doc["weather"] = weather
            path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
            print("網球天氣", path.name, weather)
        else:
            print("網球天氣留空", path.name, match.get("city"), start)


def sync_has_nfl_weather(today):
    for league in today.get("leagues") or []:
        if league.get("sport") == "nfl":
            for game in league.get("games") or []:
                weather = game.get("weather") or {}
                if isinstance(weather, dict) and (weather.get("source") == "Open-Meteo" or weather.get("indoor") is True):
                    return True
    return False


def today_synced(today):
    import subprocess
    daily = DATA / "daily" / (str(today["date"]) + ".json")
    js = DATA / "today.js"
    try:
        if json.loads(daily.read_text(encoding="utf-8")) != today:
            return False
        script = r"""
const fs = require('fs');
const value = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const escaped = String.fromCharCode(92) + 'u003c';
const text = JSON.stringify(value).replaceAll('<', escaped);
process.stdout.write('window.__PHASE1__=' + text + ';' + String.fromCharCode(10));
"""
        expected = subprocess.check_output(["node", "-e", script, str(DATA / "today.json")])
        return js.read_bytes() == expected
    except (OSError, ValueError):
        return False


def sync_today(today):
    """今日資料、每日封存與離線 JS 必須保持一致。"""
    import subprocess
    data = DATA / "today.json"
    data.write_text(json.dumps(today, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    daily = DATA / "daily" / (str(today["date"]) + ".json")
    daily.parent.mkdir(parents=True, exist_ok=True)
    daily.write_bytes(data.read_bytes())
    script = r"""
const fs = require('fs');
const value = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const escaped = String.fromCharCode(92) + 'u003c';
const text = JSON.stringify(value).replaceAll('<', escaped);
fs.writeFileSync(process.argv[2], 'window.__PHASE1__=' + text + ';' + String.fromCharCode(10));
"""
    subprocess.run(["node", "-e", script, str(data), str(DATA / "today.js")], check=True)


def enrich_nfl():
    paths = [DATA / "today.json", DATA / "phase1-site.json"]
    site = json.loads((DATA / "phase1-site.json").read_text())
    later = site.get("nflDayAfter") or []
    changed = False
    for game in later:
        venue = espn_venue("football/nfl/summary?event=" + str(game.get("id")), "")
        weather = weather_for((venue or {}).get("city"), (venue or {}).get("country"), game.get("start"), bool((venue or {}).get("indoor")))
        if weather:
            game["weather"] = weather
            changed = True
            print("美式足球天氣", game.get("id"), weather)
    if changed:
        site["nflDayAfter"] = later
        (DATA / "phase1-site.json").write_text(json.dumps(site, ensure_ascii=False, indent=2) + "\n")
    today = json.loads((DATA / "today.json").read_text())
    dirty = False
    for league in today.get("leagues") or []:
        if league.get("sport") != "nfl":
            continue
        for game in league.get("games") or []:
            if game.get("weather"):
                continue
            venue = espn_venue("football/nfl/summary?event=" + str(game.get("id")), "")
            weather = weather_for((venue or {}).get("city"), (venue or {}).get("country"), game.get("start"), bool((venue or {}).get("indoor")))
            if weather:
                game["weather"] = weather
                dirty = True
                print("美式足球今日天氣", game.get("id"), weather)
    if dirty or (sync_has_nfl_weather(today) and not today_synced(today)):
        sync_today(today)

def sync_preview():
    pairs = [
        (DATA / "football-v2-preview.json", DATA / "football-v2" / "games", "match"),
        (DATA / "tennis-v2-preview.json", DATA / "tennis-v2" / "games", "match"),
    ]
    for preview_path, folder, key in pairs:
        preview = json.loads(preview_path.read_text())
        match = preview.get(key) or {}
        gid = str(match.get("id") or "")
        if not gid:
            continue
        for path in folder.glob("*.json"):
            doc = json.loads(path.read_text())
            if str((doc.get(key) or {}).get("id") or "") == gid and doc.get("weather"):
                preview["weather"] = doc["weather"]
                if key == "match" and "dataCompleteness" in (doc.get(key) or {}):
                    preview[key]["dataCompleteness"] = doc[key]["dataCompleteness"]
                    if "travel" in doc[key]:
                        preview[key]["travel"] = doc[key]["travel"]
                preview_path.write_text(json.dumps(preview, ensure_ascii=False, indent=2) + "\n")
                print("預覽檔天氣", preview_path.name, doc["weather"])
                break


if __name__ == "__main__":
    enrich_football()
    enrich_tennis()
    enrich_nfl()
    sync_preview()
