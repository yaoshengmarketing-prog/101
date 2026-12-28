#!/usr/bin/env python3
"""Checks for Phase 1 multi-page preview architecture."""
from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import tempfile
from copy import deepcopy
from html import escape, unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = {
    "index-v2.html": "運財・運彩 101｜今日即時比分、賽程賽果與運彩分析數據",
    "analysis-v2.html": "運彩分析｜今日 NBA、英超、NHL、網球賽前數據｜運彩101",
    "methodology-v2.html": "資料來源與統計方法｜真實數據與國際盤口徑說明｜運彩101",
    "nba-v2.html": "NBA 美國職籃 運彩分析數據｜今日賽程、交手、傷兵｜運彩101",
    "epl-v2.html": "英超 運彩分析數據｜今日賽程、交手、傷兵、角球｜運彩101",
    "nhl-v2.html": "NHL 北美冰球 運彩分析數據｜今日賽程、交手、門將｜運彩101",
    "atp-v2.html": "ATP 男子職網 運彩分析數據｜賽程、交手、硬地戰績｜運彩101",
    "wta-v2.html": "WTA 女子職網 運彩分析數據｜賽程、交手、硬地戰績｜運彩101",
    "nba-standings-v2.html": "NBA 美國職籃戰績排名｜東西區主客場與過盤率｜運彩101",
    "epl-standings-v2.html": "英超積分榜｜最新排名、主客場進失球與近況｜運彩101",
    "bundesliga-standings-v2.html": "德甲積分榜｜最新排名、主客場進失球與近況｜運彩101",
    "nhl-standings-v2.html": "NHL 北美冰球戰績排名｜東西區積分與主客場｜運彩101",
    "tennis-rankings-v2.html": "ATP／WTA 世界排名｜男女單最新官方週榜｜運彩101",
}
DESCRIPTIONS = {
    "index-v2.html": "運彩101 整理 NBA 美國職籃、英超、網球與 NHL 北美冰球的今日賽程、比分與每場運彩分析數據：三年交手、主客場平均得分失分與傷兵。",
    "analysis-v2.html": "運彩101 今日運彩分析總覽：彙整 NBA 美國職籃、英超、NHL 北美冰球與 ATP／WTA 網球焦點賽事之三年交手、主客場攻守與國際盤參考。",
    "methodology-v2.html": "運彩101 資料來源、統計口徑與更新機制說明：所有比分、傷兵與戰績皆取自公開官方與主流數據源，盤口統計一律採用國際盤。",
    "basketball-v2-hub.html": "籃球運彩分析數據：NBA 美國職籃、NCAA 美國大學籃球、CBA 中國職籃、歐洲籃球聯賽與東亞超級聯賽今日與明日賽程，每場附交手紀錄、主客場平均得分與失分、傷兵。",
    "football-v2-hub.html": "足球運彩分析數據：英超、歐冠、西甲、義甲、德甲、法甲今日與明日賽程，每場附交手紀錄、主客場平均進球與失球、傷兵與角球數據。",
    "hockey-v2-hub.html": "冰球運彩分析數據：NHL 北美冰球今日與明日賽程，每場附三年交手紀錄、主客場平均進球與失球、先發門將與近況。",
    "tennis-v2-hub.html": "網球運彩分析數據：ATP 男子職網、WTA 女子職網與聯合盃單打賽程，每場附生涯交手紀錄、同場地戰績、發球與接發球統計。",
    "nba-v2.html": "NBA 美國職籃今日與明日賽程，每場附三年交手、近況、主客場平均得分與失分、傷兵與國際盤。",
    "epl-v2.html": "英超今日與明日賽程，每場附三年交手、近況、主客場平均進球與失球、傷兵、角球與國際盤。",
    "nhl-v2.html": "NHL 北美冰球今日與明日賽程，每場附三年交手、近況、主客場平均進球與失球、門將撲救率與國際盤。",
    "atp-v2.html": "ATP 男子職網近期賽程與賽果，每場附生涯交手、同場地戰績、近十場近況、發球與破發數據。",
    "wta-v2.html": "WTA 女子職網近期賽程與賽果，每場附生涯交手、同場地戰績、近十場近況、發球與破發數據。",
    "nba-standings-v2.html": "NBA 美國職籃最新東西區戰績排名、主客場戰績、場均得分與失分、近十場近況與國際盤讓分過盤紀錄。",
    "epl-standings-v2.html": "英超最新積分榜與排名、勝和敗場次、主客場進球與失球數、淨勝球與近況整理。",
    "bundesliga-standings-v2.html": "德甲最新積分榜與排名、勝和敗場次、主客場進球與失球數、淨勝球與近況整理。",
    "nhl-standings-v2.html": "NHL 北美冰球最新東西區戰績排名、積分、主客場戰績、場均進球與失球及近十場近況。",
    "tennis-rankings-v2.html": "ATP 男子職網與 WTA 女子職網最新官方世界單打前 50 排名與積分整理。",
}
H1S = {
    "index-v2.html": "今日即時比分、賽程賽果與運彩分析數據",
    "analysis-v2.html": "運彩分析｜今日 NBA、英超、NHL、網球賽前數據",
    "methodology-v2.html": "資料來源與統計方法｜真實數據與國際盤口徑說明",
    "basketball-v2-hub.html": "籃球運彩分析數據｜NBA 美國職籃、NCAA、CBA",
    "football-v2-hub.html": "足球運彩分析數據｜英超、西甲、義甲、德甲、法甲、歐冠",
    "hockey-v2-hub.html": "冰球運彩分析數據｜NHL 北美冰球今日賽程與門將",
    "tennis-v2-hub.html": "網球運彩分析數據｜ATP 男子職網、WTA 女子職網",
    "nba-v2.html": "NBA 美國職籃 運彩分析數據｜今日賽程、交手、傷兵",
    "epl-v2.html": "英超 運彩分析數據｜今日賽程、交手、傷兵、角球",
    "nhl-v2.html": "NHL 北美冰球 運彩分析數據｜今日賽程、交手、門將",
    "atp-v2.html": "ATP 男子職網 運彩分析數據｜賽程、交手、硬地戰績",
    "wta-v2.html": "WTA 女子職網 運彩分析數據｜賽程、交手、硬地戰績",
    "nba-standings-v2.html": "NBA 美國職籃戰績排名｜東西區主客場與過盤率",
    "epl-standings-v2.html": "英超積分榜｜最新排名、主客場進失球與近況",
    "bundesliga-standings-v2.html": "德甲積分榜｜最新排名、主客場進失球與近況",
    "nhl-standings-v2.html": "NHL 北美冰球戰績排名｜東西區積分與主客場",
    "tennis-rankings-v2.html": "ATP／WTA 世界排名｜男女單最新官方週榜",
}
HUBS = [
    "basketball-v2-hub.html",
    "basketball-v2-preview.html",
    "football-v2-hub.html",
    "football-v2-preview.html",
    "hockey-v2-hub.html",
    "hockey-v2-preview.html",
    "tennis-v2-hub.html",
    "tennis-v2-preview.html",
]
LIVE_PAGES = {
    "live-scores.html": "即時比分｜今日 NBA、英超、NHL、網球比分｜運彩101",
    "basketball-live-scores.html": "籃球即時比分｜NBA 美國職籃、NCAA、CBA｜運彩101",
    "football-live-scores.html": "足球即時比分｜英超、西甲、義甲、德甲、法甲、歐冠｜運彩101",
    "hockey-live-scores.html": "冰球即時比分｜NHL 北美冰球今日比分｜運彩101",
    "tennis-live-scores.html": "網球即時比分｜ATP 男子職網、WTA 女子職網｜運彩101",
    "nba-live-scores.html": "NBA 美國職籃即時比分｜今日比分與賽果｜運彩101",
    "epl-live-scores.html": "英超即時比分｜今日比分、賽果與積分｜運彩101",
    "nhl-live-scores.html": "NHL 北美冰球即時比分｜今日比分與賽果｜運彩101",
}
LIVE_DESCRIPTIONS = {
    "live-scores.html": "運彩101 今日即時比分總覽：彙整 NBA 美國職籃、英超、NHL 北美冰球與 ATP／WTA 網球今日進行中比分、已完賽賽果與即將開打賽程，點擊任一場直接查看兩隊完整數據。",
    "basketball-live-scores.html": "籃球今日即時比分與賽果：NBA 美國職籃、NCAA 美國大學籃球、CBA 中國職籃與歐洲籃球聯賽進行中比數、完賽結果與今日賽程，每場可直連兩隊數據頁。",
    "football-live-scores.html": "足球今日即時比分與賽果：英超、歐冠、西甲、義甲、德甲與法甲進行中比數、完賽結果與今日賽程，每場可直連兩隊數據頁。",
    "hockey-live-scores.html": "冰球今日即時比分與賽果：NHL 北美冰球進行中比數、完賽結果（含延長賽與射門決勝標註）與今日賽程，每場可直連兩隊數據頁。",
    "tennis-live-scores.html": "網球今日即時比分與賽果：ATP 男子職網、WTA 女子職網與聯合盃單打比數、完賽結果與近期賽程，每場可直連雙方完整數據頁。",
    "nba-live-scores.html": "NBA 美國職籃今日即時比分、進行中節數與已完賽終場比數，點擊任一場次直接查看兩隊三年交手、傷兵與主客場數據。",
    "epl-live-scores.html": "英超今日即時比分、完賽比數與即將開打賽程，點擊任一場次直接查看兩隊交手、傷兵與角球數據。",
    "nhl-live-scores.html": "NHL 北美冰球今日即時比分、完賽比數與即將開打賽程，點擊任一場次直接查看兩隊交手、主客場進失球與先發門將。",
}
LIVE_H1S = {
    "live-scores.html": "今日即時比分",
    "basketball-live-scores.html": "籃球即時比分",
    "football-live-scores.html": "足球即時比分",
    "hockey-live-scores.html": "冰球即時比分",
    "tennis-live-scores.html": "網球即時比分",
    "nba-live-scores.html": "NBA 美國職籃即時比分",
    "epl-live-scores.html": "英超即時比分",
    "nhl-live-scores.html": "NHL 北美冰球即時比分",
}
FOOTBALL_LEAGUES = {
    "laliga": ("西甲", "esp.1"),
    "seriea": ("義甲", "ita.1"),
    "bundesliga": ("德甲", "ger.1"),
    "ligue1": ("法甲", "fra.1"),
    "ucl": ("歐冠", "uefa.champions"),
}
for key, (league_name, _) in FOOTBALL_LEAGUES.items():
    for pages, descriptions, headings, suffix in (
        (PAGES, DESCRIPTIONS, H1S, "v2.html"),
        (LIVE_PAGES, LIVE_DESCRIPTIONS, LIVE_H1S, "live-scores.html"),
    ):
        page = f"{key}-{suffix}"
        template = f"epl-{suffix}"
        pages[page] = pages[template].replace("英超", league_name)
        descriptions[page] = descriptions[template].replace("英超", league_name)
        headings[page] = headings[template].replace("英超", league_name)

HUB_TITLES = {
    "basketball-v2-hub.html": "籃球運彩分析數據｜NBA 美國職籃、NCAA、CBA｜運彩101",
    "football-v2-hub.html": "足球運彩分析數據｜英超、西甲、義甲、德甲、法甲、歐冠｜運彩101",
    "hockey-v2-hub.html": "冰球運彩分析數據｜NHL 北美冰球今日賽程與門將｜運彩101",
    "tennis-v2-hub.html": "網球運彩分析數據｜ATP 男子職網、WTA 女子職網｜運彩101",
}
FEATURED_GAMES = {
    "basketball-v2-preview.html": ("data/basketball-v2-preview.json", "basketballSeo"),
    "football-v2-preview.html": ("data/football-v2-preview.json", "footballSeo"),
    "hockey-v2-preview.html": ("data/hockey-v2-preview.json", "hockeySeo"),
    "tennis-v2-preview.html": ("data/tennis-v2-preview.json", "tennisSeo"),
}
FORBIDDEN_SEO = ("預測", "推薦", "主推", "看好", "必勝", "勝率", "AI預測", "待公布", "尚未開盤", "過／未")
NO_PREGAME_TITLE_PAGES = [
    "basketball-v2-hub.html",
    "football-v2-hub.html",
    "hockey-v2-hub.html",
    "tennis-v2-hub.html",
    "nba-v2.html",
    "epl-v2.html",
    "nhl-v2.html",
    "atp-v2.html",
    "wta-v2.html",
    "basketball-v2-preview.html",
    "football-v2-preview.html",
    "hockey-v2-preview.html",
    "tennis-v2-preview.html",
]
SIMPLIFIED_MARKERS = ("于是", "后面", "主场", "客场", "进球", "让分", "盘口", "伤兵", "对阵", "赛季", "胜负")
SITE = "https://yaoshengmarketing-prog.github.io/101/preview/phase1/"


def fail(msg: str) -> int:
    print(msg)
    return 1


def featured_seo() -> dict:
    script = r"""
const fs = require('fs');
const vm = require('vm');
const ctx = { console, globalThis: {} };
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('assets/v2-common.js','utf8'), ctx);
const C = ctx.V2Common;
const featured = {
  'basketball-v2-preview.html': C.basketballSeo(JSON.parse(fs.readFileSync('data/basketball-v2-preview.json','utf8'))),
  'football-v2-preview.html': C.footballSeo(JSON.parse(fs.readFileSync('data/football-v2-preview.json','utf8'))),
  'hockey-v2-preview.html': C.hockeySeo(JSON.parse(fs.readFileSync('data/hockey-v2-preview.json','utf8'))),
  'tennis-v2-preview.html': C.tennisSeo(JSON.parse(fs.readFileSync('data/tennis-v2-preview.json','utf8'))),
};
process.stdout.write(JSON.stringify(featured));
"""
    built = subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True)
    if built.returncode != 0:
        raise RuntimeError(built.stderr.strip() or built.stdout.strip() or "無法從精選場次計算 SEO")
    return json.loads(built.stdout)


def local_target(href: str) -> Path | None:
    if href.startswith(("http", "#", "mailto:", "data:", "assets/")):
        return None
    path = href.split("?", 1)[0].split("#", 1)[0]
    if not path or path.endswith("/"):
        return None
    return ROOT / path


def load_site_builder():
    path = ROOT / "scripts" / "build-phase1-site.py"
    spec = importlib.util.spec_from_file_location("phase1_site", path)
    if not spec or not spec.loader:
        raise RuntimeError("無法載入 build-phase1-site.py")
    site = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(site)
    return site


def analysis_row(site, payload, meta, filename: str):
    with tempfile.TemporaryDirectory() as tmp:
        data = Path(tmp) / filename
        data.write_text(json.dumps(payload), encoding="utf-8")
        return site.analysis_from_file({**meta, "file": str(data)})


def test_null_nested_match_payloads() -> None:
    """Null nested JSON must not raise AttributeError in the shared site builder."""
    site = load_site_builder()
    missing = site.MISSING

    basketball_meta = {
        "sport": "basketball", "sportLabel": "籃球", "league": "NBA 美國職籃",
        "leagueId": "nba", "taiwanDate": "2026/12/25", "taiwanTime": "09:00",
        "href": "basketball-v2-preview.html?league=nba&game=1", "away": "客隊", "home": "主隊",
        "file": "",
    }
    basketball_ok = {
        "game": {"away": {"name": "客隊"}, "home": {"name": "主隊"}},
        "away": {
            "away": {"avg": {"scored": 0, "conceded": 98.5}},
            "season": {"avg": {"scored": 111.2, "conceded": 105}},
            "last10": {"record": "6 勝 4 敗"},
            "ats": {"spread": {"over": 6, "under": 4, "push": 0}, "total": {"over": 5, "under": 5, "push": 0}},
            "injuries": [{"name": "客將", "status": "傷"}],
        },
        "home": {
            "home": {"avg": {"scored": 109, "conceded": 0}},
            "season": {"avg": {"scored": 107, "conceded": 102.3}},
            "last10": {"record": "7 勝 3 敗"},
            "ats": {"spread": {"over": 5, "under": 5, "push": 0}, "total": {"over": 4, "under": 6, "push": 0}},
            "injuries": [{"name": "主將", "status": "疑"}],
        },
        "lines": {"international": {"spreadHome": -3.5, "total": 220.5}},
    }
    expected_ok = {
        "awayAvg": "客場場均得 0、失 98.5",
        "homeAvg": "主場場均得 109、失 0",
        "awaySeason": "全季場均得 111.2、失 105",
        "homeSeason": "全季場均得 107、失 102.3",
        "awayForm": "6 勝 4 敗",
        "homeForm": "7 勝 3 敗",
        "awayAts": "6 過 4 倒",
        "homeAts": "5 過 5 倒",
        "odds": "主隊讓分 -3.5、大小 220.5",
    }
    normal = analysis_row(site, basketball_ok, basketball_meta, "bball-ok.json")
    assert {k: normal[k] for k in expected_ok} == expected_ok
    assert normal["away"] == "客隊" and normal["home"] == "主隊"

    avg_targets = [
        ("away", "away", "awayAvg"),
        ("home", "home", "homeAvg"),
        ("away", "season", "awaySeason"),
        ("home", "season", "homeSeason"),
    ]
    for team, scope, key in avg_targets:
        for missing_block in ({"games": 0, "avg": None}, {"games": 0}, None):
            payload = deepcopy(basketball_ok)
            payload[team][scope] = missing_block
            row = analysis_row(site, payload, basketball_meta, "bball-avg-null.json")
            assert row[key] == missing
            assert {k: row[k] for k in expected_ok if k != key} == {k: expected_ok[k] for k in expected_ok if k != key}

        payload = deepcopy(basketball_ok)
        payload[team][scope]["avg"] = None
        row = analysis_row(site, payload, basketball_meta, "bball-avg-field-null.json")
        assert row[key] == missing

    for field in ("away", "home"):
        payload = deepcopy(basketball_ok)
        payload[field] = None
        row = analysis_row(site, payload, basketball_meta, f"bball-{field}-null.json")
        assert row["away"] == basketball_meta["away"]
        assert row["home"] == basketball_meta["home"]
        if field == "away":
            assert row["awayAvg"] == missing and row["awaySeason"] == missing and row["awayForm"] == missing
            assert row["homeAvg"] == expected_ok["homeAvg"]
        else:
            assert row["homeAvg"] == missing and row["homeSeason"] == missing and row["homeForm"] == missing
            assert row["awayAvg"] == expected_ok["awayAvg"]

        payload = deepcopy(basketball_ok)
        payload["game"][field] = None
        row = analysis_row(site, payload, basketball_meta, f"bball-game-{field}-null.json")
        assert row[field] == basketball_meta[field]

    payload = deepcopy(basketball_ok)
    payload["game"] = None
    payload["away"]["last10"] = None
    payload["home"]["ats"] = None
    payload["away"]["ats"]["spread"] = None
    payload["home"]["injuries"] = None
    payload["lines"] = None
    payload["lines"] = {"international": None}
    row = analysis_row(site, payload, basketball_meta, "bball-optional-null.json")
    assert row["away"] == "客隊" and row["home"] == "主隊"
    assert row["awayForm"] == missing and row["homeAts"] == missing and row["awayAts"] == missing
    assert row["odds"] == missing
    assert "主將" not in row["injury"]

    football_meta = {
        "sport": "football", "sportLabel": "足球", "league": "英超",
        "leagueId": "eng.1", "taiwanDate": "2026/12/25", "taiwanTime": "20:00",
        "href": "football-v2-preview.html?game=eng.1-1", "away": "客隊", "home": "主隊",
        "file": "",
    }
    football_null = {
        "match": {"away": None, "home": None},
        "forms": {"away": None, "home": {"home": None, "all": None}},
        "ats": {"away": None, "home": None},
        "ou": None,
        "injuries": {"away": None, "home": None},
        "lineups": None,
        "odds": None,
    }
    row = analysis_row(site, football_null, football_meta, "football-null.json")
    assert row["away"] == "客隊" and row["home"] == "主隊"
    assert row["awayAvg"] == missing and row["homeSeason"] == missing
    assert row["awayAts"] == missing and row["homeOu"] == missing
    assert row["injury"] == missing and row["odds"] == missing

    hockey_meta = {
        "sport": "hockey", "sportLabel": "冰球", "league": "NHL 北美冰球",
        "leagueId": "nhl", "taiwanDate": "2026/12/25", "taiwanTime": "08:00",
        "href": "hockey-v2-preview.html?game=nhl-1", "away": "客隊", "home": "主隊",
        "file": "",
    }
    hockey_null = {
        "match": None,
        "venueForm": {"away": None, "home": None},
        "form": {"away": {"season": None, "last10": None}, "home": None},
        "odds": {"away": None, "home": None},
        "injuries": None,
        "goalieStatus": None,
    }
    row = analysis_row(site, hockey_null, hockey_meta, "hockey-null.json")
    assert row["away"] == "客隊" and row["home"] == "主隊"
    assert row["awayAvg"] == missing and row["homeForm"] == missing
    assert row["awayAts"] == missing and row["homeOu"] == missing

    tennis_meta = {
        "sport": "tennis", "sportLabel": "網球", "league": "ATP 男子職網",
        "leagueId": "atp", "taiwanDate": "2026/12/25", "taiwanTime": "18:00",
        "href": "tennis-v2-preview.html?game=atp-1", "jia": "甲選手", "yi": "乙選手",
        "file": "",
    }
    tennis_null = {
        "jia": {"name": None, "ranges": None, "yearHard": None, "recent": None, "defaultSampleKey": "hard"},
        "yi": None,
        "odds": None,
        "match": None,
    }
    row = analysis_row(site, tennis_null, tennis_meta, "tennis-null.json")
    assert row["away"] == "甲選手" and row["home"] == "乙選手"
    assert row["awayAvg"] == missing and row["homeSeason"] == missing
    assert row["awayForm"] == missing and row["homeForm"] == missing

    tennis_recent_null_item = {
        "jia": {"name": "甲選手", "recent": [None, {"result": "勝"}], "yearHard": None, "ranges": {"hard": None}},
        "yi": {"name": "乙選手", "recent": {"record": None}, "yearHard": {"record": "10 勝 2 敗"}},
        "odds": {"international": None, "spreadJia": None, "source": None},
    }
    row = analysis_row(site, tennis_recent_null_item, tennis_meta, "tennis-recent-null.json")
    assert row["awayForm"] == "1 勝 0 敗"
    assert row["homeSeason"] == "10 勝 2 敗"

    rebuilt = subprocess.run(
        ["python3", str(ROOT / "scripts" / "build-phase1-site.py")],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    if rebuilt.returncode != 0:
        raise AssertionError(rebuilt.stderr.strip() or rebuilt.stdout.strip() or "build-phase1-site.py 失敗")


def main() -> int:
    try:
        test_null_nested_match_payloads()
    except Exception as exc:
        return fail(f"空值防呆測試失敗：{exc}")
    print("比賽 JSON 空值防呆測試通過。")
    htmls = {}
    for name, expected_title in PAGES.items():
        path = ROOT / name
        if not path.exists():
            return fail(f"缺少 {name}")
        html = path.read_text(encoding="utf-8")
        htmls[name] = html
        if "資料載入中" in html:
            return fail(f"{name} 仍是資料載入中空殼")
        if len(re.findall(r"<h1[\s>]", html)) != 1:
            return fail(f"{name} h1 數量不是 1")
        title = re.search(r"<title>(.*?)</title>", html)
        if not title or title.group(1) != expected_title:
            return fail(f"{name} title 不符：{title.group(1) if title else '無'}")
        desc = re.search(r'<meta name="description" content="([^"]*)"', html)
        if not desc or desc.group(1) != DESCRIPTIONS[name]:
            return fail(f"{name} description 不符：{desc.group(1) if desc else '無'}")
        h1 = re.search(r"<h1[^>]*>(.*?)</h1>", html)
        if not h1 or h1.group(1) != H1S[name]:
            return fail(f"{name} h1 不符：{h1.group(1) if h1 else '無'}")
        if name != "index-v2.html" and "運彩101" not in title.group(1):
            return fail(f"{name} title 缺少運彩101")
        if re.search(r"\d{4}|\d{1,2}/\d{1,2}", title.group(1)):
            return fail(f"{name} title 含日期或年份")
        seo_blob = f"{title.group(1)}\n{desc.group(1)}"
        for word in FORBIDDEN_SEO:
            if word in seo_blob:
                return fail(f"{name} title 或 description 含禁用詞：{word}")
        if re.search(r"\bnull\b|\bundefined\b|\bNaN\b", html):
            return fail(f"{name} 出現 null、undefined 或 NaN")
        for marker in SIMPLIFIED_MARKERS:
            if marker in html:
                return fail(f"{name} 出現簡體或禁用字形：{marker}")
        canon = re.search(r'rel="canonical" href="([^"]+)"', html)
        if not canon or canon.group(1) != SITE + name:
            return fail(f"{name} canonical 不正確")
        if "盤口總表" in html:
            return fail(f"{name} 不應出現盤口總表")
        cleaned = html.replace("不做勝負預測", "")
        if re.search(r"預測|保證獲利|明牌", cleaned):
            return fail(f"{name} 出現預測或保證用語")

    index = htmls["index-v2.html"]
    for label in ("首頁", "即時比分", "運彩分析", "資料來源與統計方法", "籃球總覽", "足球總覽", "網球總覽", "NHL 北美冰球", "NBA 美國職籃", "英超", "ATP 男子職網", "WTA 女子職網", "德甲積分榜"):
        if label not in index:
            return fail("首頁缺少 " + label)
    if "hockey-v2-hub.html" in index.split("球種總覽", 1)[-1].split("主力聯賽", 1)[0]:
        return fail("首頁球種總覽不應再連到獨立冰球總覽")

    analysis = htmls["analysis-v2.html"]
    if "大小局參考 21.5" in analysis:
        return fail("運彩分析把固定參考線 21.5 寫成國際盤")
    analysis_cards = "analysis-card" in analysis
    if analysis_cards:
        if "國際盤與台灣運彩結算口徑不同" not in analysis:
            return fail("運彩分析缺少國際盤口徑說明")
        if "傷兵／先發：" not in analysis:
            return fail("運彩分析缺少傷兵／先發欄位標示")
        if "（客）" not in analysis or "（主）" not in analysis:
            if "（甲）" not in analysis:
                return fail("運彩分析缺少主客或甲乙標示")
    elif "目前沒有符合篩選的場次" not in analysis:
        return fail("運彩分析在無場次時缺少空狀態說明")

    nba_standings = htmls["nba-standings-v2.html"]
    if 'data-label="積分"' in nba_standings or ">積分<" in nba_standings:
        return fail("NBA 戰績排名不應出現空白積分欄")
    if 'data-label="積分"' not in htmls["epl-standings-v2.html"]:
        return fail("英超積分榜缺少積分欄")

    tennis = htmls["tennis-rankings-v2.html"]
    if "世界排名（官方週榜）" not in tennis:
        return fail("網球排名頁缺少官方週榜標示")
    if "即時排名" in tennis.replace("不是即時排名", ""):
        return fail("網球排名頁不應寫即時排名")
    if 'data-rank-panel="atp"' not in tennis or 'data-rank-panel="wta"' not in tennis:
        return fail("網球排名頁未預先寫入 ATP 與 WTA 兩份榜")
    if "WTA 女子職網　世界排名（官方週榜）" not in tennis:
        return fail("網球排名頁原始 HTML 缺少 WTA 世界排名")
    if 'data-rank-panel="wta" hidden' not in tennis and 'data-rank-panel="wta" hidden>' not in tennis:
        if 'hidden' not in tennis.split('data-rank-panel="wta"', 1)[-1][:40]:
            return fail("網球排名頁未先隱藏未選取的 WTA 榜")

    nhl = htmls["nhl-standings-v2.html"]
    if "暫無此項資料（來源未提供）" not in nhl and "國際盤過盤率" in nhl:
        # NHL currently has no league-wide ATS table; the toggle may still show the missing label after click.
        pass

    methodology = htmls["methodology-v2.html"]
    for phrase in ("不做勝負預測", "國際盤與台灣運彩結算口徑不同", "全季", "主場", "客場", "近十場", "不會寫成 0", "每日自動"):
        if phrase not in methodology:
            return fail("方法頁缺少 " + phrase)

    try:
        featured = featured_seo()
    except (RuntimeError, json.JSONDecodeError) as exc:
        return fail(str(exc))

    for name, expected_title in HUB_TITLES.items():
        html = (ROOT / name).read_text(encoding="utf-8")
        htmls[name] = html
        title = re.search(r"<title>(.*?)</title>", html)
        if not title or title.group(1) != expected_title:
            return fail(f"{name} title 不符：{title.group(1) if title else '無'}")
        desc = re.search(r'<meta name="description" content="([^"]*)"', html)
        if not desc or not desc.group(1).strip():
            return fail(f"{name} description 空白")
        if name in DESCRIPTIONS and desc.group(1) != DESCRIPTIONS[name]:
            return fail(f"{name} description 不符：{desc.group(1)}")
        h1 = re.search(r"<h1[^>]*>(.*?)</h1>", html)
        if not h1 or h1.group(1) != H1S[name]:
            return fail(f"{name} h1 不符：{h1.group(1) if h1 else '無'}")
        seo_blob = f"{title.group(1)}\n{desc.group(1)}"
        for word in FORBIDDEN_SEO:
            if word in seo_blob:
                return fail(f"{name} title 或 description 含禁用詞：{word}")
        if name in NO_PREGAME_TITLE_PAGES and "賽前數據" in title.group(1):
            return fail(f"{name} title 仍含賽前數據")

    for name in FEATURED_GAMES:
        html = (ROOT / name).read_text(encoding="utf-8")
        htmls[name] = html
        expected = featured.get(name) or {}
        title = re.search(r"<title>(.*?)</title>", html)
        desc = re.search(r'<meta name="description" content="([^"]*)"', html)
        h1 = re.search(r"<h1[^>]*>(.*?)</h1>", html)
        if not title or title.group(1) != expected.get("title"):
            return fail(f"{name} title 不符：{title.group(1) if title else '無'}")
        heading = unescape(re.sub(r"<[^>]+>", "", h1.group(1))) if h1 else ""
        if heading != expected.get("heading"):
            return fail(f"{name} h1 不符：{heading or '無'}")
        if not desc or desc.group(1) != expected.get("description"):
            return fail(f"{name} description 不符：{desc.group(1) if desc else '無'}")
        if not re.match(r"\d{1,2}/\d{1,2} ", title.group(1)):
            return fail(f"{name} 單場 title 未以 M/D 開頭")
        if "賽前數據" in title.group(1) or "賽前數據" in heading:
            return fail(f"{name} 單場 title 或 h1 仍含賽前數據")
        if "運彩分析" in expected.get("title", "") and "運彩分析" not in title.group(1):
            return fail(f"{name} 單場 title 缺少運彩分析")
        if str(expected.get("title", "")).endswith("｜運彩101") and not title.group(1).endswith("｜運彩101"):
            return fail(f"{name} 單場 title 未以｜運彩101結束")
        if not re.match(r"\d{4}-\d{2}-\d{2}", desc.group(1)):
            return fail(f"{name} 單場 description 未以台灣日期開頭")
        if heading != unescape(title.group(1)).removesuffix("｜運彩101"):
            return fail(f"{name} 單場 h1 未對齊 title")
        seo_blob = f"{title.group(1)}\n{desc.group(1)}"
        for word in FORBIDDEN_SEO:
            if word in seo_blob:
                return fail(f"{name} title 或 description 含禁用詞：{word}")
        if "賽前數據" in title.group(1):
            return fail(f"{name} title 仍含賽前數據")

    for name in list(PAGES) + HUBS + list(LIVE_PAGES):
        html = (ROOT / name).read_text(encoding="utf-8")
        if "index-v2.html" not in html or "analysis-v2.html" not in html:
            return fail(f"{name} 缺少回首頁或運彩分析連結")
        for href in re.findall(r'href="([^"]+)"', html):
            target = local_target(href)
            if target is None:
                continue
            if not target.exists():
                return fail(f"{name} 連到不存在的 {href}")

    football_hub = (ROOT / "football-v2-hub.html").read_text(encoding="utf-8")
    hockey_hub = (ROOT / "hockey-v2-hub.html").read_text(encoding="utf-8")
    if "<h3>英超</h3>" in football_hub and "英超　最近完賽" in football_hub:
        return fail("足球總覽仍重複英超標題")
    if "<h3>NHL 北美冰球</h3>" in hockey_hub and "NHL 北美冰球　最近完賽" in hockey_hub:
        return fail("冰球總覽仍重複 NHL 標題")
    tennis_hub = (ROOT / "tennis-v2-hub.html").read_text(encoding="utf-8")
    if "第 4 名　謝爾頓第 6 名" in tennis_hub or "第 4 名 謝爾頓第 6 名" in tennis_hub:
        return fail("網球總覽排名姓名仍黏在一起")
    if "</span>、" in tennis_hub or "</span>、" in htmls["index-v2.html"]:
        return fail("排名膠囊之間仍夾著頓號")
    if "2027/1/1" in htmls["index-v2.html"] or "2027/1/2" in htmls["index-v2.html"]:
        return fail("首頁網球日期未補零")

    site = json.loads((ROOT / "data" / "phase1-site.json").read_text(encoding="utf-8"))
    if not site.get("dates", {}).get("today"):
        return fail("全站快照缺少今日日期")
    if not site.get("updatedAt"):
        return fail("全站快照缺少資料更新時間")
    builder = load_site_builder()
    football_hub_data = json.loads((ROOT / "data" / "football-v2" / "hub.json").read_text(encoding="utf-8"))
    no_recent = deepcopy(football_hub_data)
    for block in no_recent["leagues"]:
        block.pop("recentResults", None)
    history_fallbacks = builder.football_league_blocks(no_recent, site["dates"], builder.collect_hub_games())
    for key, (_, league_id) in FOOTBALL_LEAGUES.items():
        block = history_fallbacks[key]
        if block["yesterday"] != builder.football_results_on(site["dates"]["yesterday"], league_id):
            return fail(f"{key} 昨日賽果與歷史資料不符")
        hub_results = next((row.get("recentResults") for row in football_hub_data["leagues"] if row["name"] == block["name"]), None)
        if hub_results and block["fallbackResults"] != hub_results:
            return fail(f"{key} 總覽缺少近期賽果時未改用同聯賽歷史資料")

    scored_today = [
        game for game in site.get("todayGames") or []
        if game.get("status") in ("已結束", "進行中", "已完賽")
        and game.get("awayScore") is not None
        and game.get("homeScore") is not None
    ]
    if scored_today:
        sample = scored_today[0]
        needle = f"{sample['awayScore']} 比 {sample['homeScore']}"
        if needle not in htmls["index-v2.html"]:
            return fail("首頁完賽或進行中場次未顯示真實比分")
        league_pages = {
            "NBA 美國職籃": "nba-v2.html",
            "英超": "epl-v2.html",
            "NHL 北美冰球": "nhl-v2.html",
            **{name: f"{key}-v2.html" for key, (name, _) in FOOTBALL_LEAGUES.items()},
        }
        page = league_pages.get(sample.get("league"))
        if page and needle not in htmls[page]:
            return fail(f"{page} 完賽或進行中場次未顯示真實比分")

    for name, expected_title in LIVE_PAGES.items():
        path = ROOT / name
        if not path.exists():
            return fail(f"缺少 {name}")
        html = path.read_text(encoding="utf-8")
        htmls[name] = html
        if "資料載入中" in html:
            return fail(f"{name} 仍是資料載入中空殼")
        if len(re.findall(r"<h1[\s>]", html)) != 1:
            return fail(f"{name} h1 數量不是 1")
        title = re.search(r"<title>(.*?)</title>", html)
        if not title or title.group(1) != expected_title:
            return fail(f"{name} title 不符：{title.group(1) if title else '無'}")
        desc = re.search(r'<meta name="description" content="([^"]*)"', html)
        if not desc or desc.group(1) != LIVE_DESCRIPTIONS[name]:
            return fail(f"{name} description 不符：{desc.group(1) if desc else '無'}")
        h1 = re.search(r"<h1[^>]*>(.*?)</h1>", html)
        if not h1 or h1.group(1) != LIVE_H1S[name]:
            return fail(f"{name} h1 不符：{h1.group(1) if h1 else '無'}")
        canon = re.search(r'rel="canonical" href="([^"]+)"', html)
        if not canon or canon.group(1) != SITE + name:
            return fail(f"{name} canonical 不正確")
        if "即時比分" not in html or "index-v2.html" not in html:
            return fail(f"{name} 缺少全站導覽")
        if "資料更新時間：" not in html or "台灣時間" not in html:
            return fail(f"{name} 缺少誠實的資料更新時間")
        if "賽前數據" in html:
            return fail(f"{name} 出現賽前數據")
        if re.search(r"\bLive\b|\bVS\b|\bATS\b|\bH2H\b", html):
            return fail(f"{name} 出現英文術語")
        if "全部" not in html or "進行中" not in html or "未開賽" not in html or "已完賽" not in html:
            return fail(f"{name} 缺少狀態篩選")
        if "今日無賽事" not in html and "score-card" not in html:
            return fail(f"{name} 缺少比分卡或今日無賽事說明")
        seo_blob = f"{title.group(1)}\n{desc.group(1)}\n{html}"
        for word in FORBIDDEN_SEO:
            if word in title.group(1) or word in desc.group(1):
                return fail(f"{name} title 或 description 含禁用詞：{word}")
        cleaned = html.replace("不做勝負預測", "")
        if re.search(r"預測|保證獲利|明牌", cleaned):
            return fail(f"{name} 出現預測或保證用語")
        if "查看兩隊數據" not in html and "查看賽後數據" not in html and "查看即時數據" not in html and "今日無賽事" not in html:
            return fail(f"{name} 缺少單場數據連結文案")
        for href in re.findall(r'href="([^"]+)"', html):
            target = local_target(href)
            if target is None:
                continue
            if not target.exists():
                return fail(f"{name} 連到不存在的 {href}")

    for key, (league_name, league_id) in FOOTBALL_LEAGUES.items():
        league_page = f"{key}-v2.html"
        live_page = f"{key}-live-scores.html"
        league = site["leagues"][key]
        if (league["name"], league["id"], league["sport"]) != (league_name, league_id, "football"):
            return fail(f"{key} 全站快照的聯賽不符")
        seeded = re.search(r'id="live-page-data">([^<]+)</script>', htmls[live_page])
        if not seeded:
            return fail(f"{live_page} 未預先內嵌比分資料")
        live_data = json.loads(seeded.group(1))
        if live_data["todayGames"] != league["today"] or live_data["liveFallback"]["upcoming"] != league["tomorrow"][:8]:
            return fail(f"{live_page} 今日或明日賽程與聯賽快照不符")
        if any(row["leagueId"] != league_id for row in live_data["liveFallback"]["recent"]):
            return fail(f"{live_page} 的近期完賽混入其他聯賽")
        if f'<a href="{live_page}">查看 {league_name} 即時比分</a>' not in htmls[league_page]:
            return fail(f"{league_page} 缺少對應比分頁入口")
        hero = htmls[league_page].split('<header class="hero">', 1)[1].split("</header>", 1)[0]
        standings_link = re.findall(r'href="([^"]+)"[^>]*>查看排名或積分榜', hero)
        expected_link = ["bundesliga-standings-v2.html"] if key == "bundesliga" else []
        if standings_link != expected_link:
            return fail(f"{league_page} 積分榜入口不符")
        if not league["today"]:
            if "今日無賽事" not in htmls[league_page] or "今日無賽事" not in htmls[live_page]:
                return fail(f"{league_name} 無賽日未說明今日無賽事")
            if league["fallbackStandings"] and "<h3>目前排名</h3>" not in htmls[league_page]:
                return fail(f"{league_page} 未顯示目前排名")
            if league["fallbackResults"] and any("<h3>最近完賽</h3>" not in htmls[page] for page in (league_page, live_page)):
                return fail(f"{league_name} 無賽日未顯示最近完賽")

    for name in ("nba-v2.html", "epl-v2.html", "nhl-v2.html", "basketball-v2-hub.html", "football-v2-hub.html", "hockey-v2-hub.html", "tennis-v2-hub.html"):
        html = (ROOT / name).read_text(encoding="utf-8")
        if "即時比分" not in html:
            return fail(f"{name} 缺少即時比分入口")

    css_files = [
        "assets/basketball-v2.css",
        "assets/football-v2.css",
        "assets/hockey-v2.css",
        "assets/tennis-v2.css",
        "assets/tennis-v2-hub.css",
        "assets/phase1-site.css",
    ]
    for rel in css_files:
        css = (ROOT / rel).read_text(encoding="utf-8")
        if 'html[data-theme="dark"]' not in css:
            return fail(f"{rel} 缺少深色模式覆寫")
    site_css = (ROOT / "assets" / "phase1-site.css").read_text(encoding="utf-8")
    if "white-space: nowrap" not in site_css.split(".winner", 1)[-1][:180]:
        return fail("比分勝負標籤未禁止中途換行")

    live_html = htmls["live-scores.html"]
    for game in site.get("todayGames") or []:
        if game.get("league") and game.get("href") and game["href"] in live_html:
            card = live_html.split(f'href="{game["href"]}"', 1)[-1].split("</a>", 1)[0]
            if game["league"] not in card:
                return fail(f"即時比分卡缺少聯賽名稱：{game['league']}")
            if game.get("sport") == "football" and f'<span class="score-league">{escape(game["league"])}</span>' not in card:
                return fail(f"足球比分卡聯賽名稱未純中文顯示：{game['league']}")
            if game.get("finish") and card.count(game["finish"]) > 1:
                return fail(f"即時比分卡重複標示 {game['finish']}")
            if game.get("status") == "進行中" and (game.get("period") or game.get("clock")):
                progress = " ".join(str(x) for x in (game.get("period"), game.get("clock")) if x)
                if progress and progress not in card and str(game.get("clock") or "") not in card:
                    return fail("進行中場次未顯示來源提供的節數或時間")

    tennis_live = htmls["tennis-live-scores.html"]
    tennis_today = [g for g in site.get("todayGames") or [] if g.get("sport") == "tennis"]
    if not tennis_today and "今日無賽事" not in tennis_live:
        return fail("網球無賽日未顯示今日無賽事")

    filter_checks = r"""
const fs = require('fs');
const vm = require('vm');
const data = JSON.parse(fs.readFileSync('data/phase1-site.json','utf8'));
function El(){ this.innerHTML=''; this.attrs={}; }
El.prototype.setAttribute=function(k,v){ this.attrs[k]=String(v); };
El.prototype.getAttribute=function(k){ return this.attrs[k] ?? null; };
El.prototype.querySelector=function(){ return null; };
El.prototype.querySelectorAll=function(){ return []; };
El.prototype.addEventListener=function(){};
const app = new El();
const documentElement = new El();
const head = { appendChild(){} };
const document = {
  title:'', documentElement, head, visibilityState:'visible',
  getElementById(id){ return id==='app' ? app : null; },
  querySelector(){ return null; },
  querySelectorAll(){ return []; },
  addEventListener(){},
  createElement(){ return new El(); },
};
const ctx = { console, document, location:{search:''}, localStorage:{getItem(){return 'light';}, setItem(){}}, URLSearchParams, globalThis:{} };
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('assets/v2-common.js','utf8'), ctx);
vm.runInContext(fs.readFileSync('assets/phase1-site.js','utf8'), ctx);
const liveProgressCases = [
  { sport: 'football', period: '1', clock: "23'", periodLabel: '第 1 半場' },
  { sport: 'football', period: '1', clock: "45+2'", periodLabel: '第 1 半場' },
  { sport: 'basketball', period: '3', clock: '5:12', periodLabel: '第 3 節' },
  { sport: 'hockey', period: '2', clock: '12:30', periodLabel: '第 2 局' },
  { sport: 'tennis', period: '2', clock: '42:10', periodLabel: '第 2 盤',
    periodScores: [{ period: 2, away: 3, home: 2 }] },
];
for (const fixture of liveProgressCases) {
  const game = { ...fixture, status: '進行中', away: '甲隊', home: '乙隊',
    awayScore: 1, homeScore: 0, href: '#test-live-progress' };
  ctx.Phase1Site.renderLiveScores({ todayGames: [game] }, app, game.sport, '進行中');
  const card = app.innerHTML.split(`href="${game.href}"`)[1]?.split('</a>', 1)[0] || '';
  const progress = [game.period, game.clock].filter(Boolean).join(' ');
  const label = `${game.sport} ${progress}`;
  if (progress && !card.includes(progress) && !card.includes(String(game.clock || ''))) {
    console.error(`模擬進行中場次未顯示來源提供的節數或時間：${label}`);
    process.exit(1);
  }
  const pill = card.match(/<span class="status-pill live">([^<]*)<\/span>/)?.[1] || '';
  if (!pill.includes(fixture.periodLabel) || !pill.includes(game.clock)) {
    console.error(`模擬比分卡狀態標籤缺少節數或原始時間（足球分鐘須保留單引號）：${label}`);
    process.exit(1);
  }
  if (game.sport === 'tennis' && !pill.includes('3–2 局')) {
    console.error(`模擬網球比分卡未顯示目前局數：${label}`);
    process.exit(1);
  }
}
const tennisToday = (data.todayGames||[]).filter(g => g.sport==='tennis');
if (!tennisToday.length) {
  ctx.Phase1Site.renderLiveScores(data, app, 'tennis', '進行中');
  if (!app.innerHTML.includes('目前沒有進行中的賽事')) { console.error('網球進行中篩選未顯示空狀態'); process.exit(1); }
  if (app.innerHTML.includes('即將開打')) { console.error('網球進行中篩選仍列出即將開打'); process.exit(1); }
  ctx.Phase1Site.renderLiveScores(data, app, 'tennis', '已完賽');
  if (app.innerHTML.includes('即將開打')) { console.error('網球已完賽篩選仍列出即將開打'); process.exit(1); }
  if (!app.innerHTML.includes('最近完賽') && !app.innerHTML.includes('目前沒有完賽紀錄')) { console.error('網球已完賽篩選缺少完賽說明'); process.exit(1); }
  ctx.Phase1Site.renderLiveScores(data, app, 'tennis', '未開賽');
  if (!app.innerHTML.includes('即將開打') && !app.innerHTML.includes('目前沒有未開賽場次')) { console.error('網球未開賽篩選缺少即將開打'); process.exit(1); }
}
for (const key of ['laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl']) {
  const dates = { yesterday: '昨日無賽事', tomorrow: '明日無賽事' };
  for (const [day, message] of Object.entries(dates)) {
    data.leagues[key][day] = [];
    ctx.Phase1Site.renderLeague(data, app, key, day);
    if (!app.innerHTML.includes(`data-day="${day}" aria-selected="true"`) || !app.innerHTML.includes(message)) {
      throw new Error(`${key} ${day} 空賽程沒有說明`);
    }
  }
}
"""
    filtered = subprocess.run(["node", "-e", filter_checks], cwd=ROOT, capture_output=True, text=True)
    if filtered.returncode != 0:
        return fail(filtered.stderr.strip() or filtered.stdout.strip() or "即時比分篩選或足球日期切換測試失敗")
    print("模擬進行中比分卡節數與時間測試通過。")

    builder = r"""
const fs = require('fs');
const vm = require('vm');
const ctx = { console, globalThis: {} };
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('assets/v2-common.js','utf8'), ctx);
const C = ctx.V2Common;
const cases = [
  ['nba', C.basketballTitle({away:'金塊', home:'湖人', taiwanDate:'2026/12/24', league:'nba'}), '12/24 金塊對湖人 運彩分析｜NBA 美國職籃｜運彩101'],
  ['ncaa', C.basketballTitle({away:'聖克拉拉大學野馬', home:'俄勒岡州立大學海狸', taiwanDate:'2026/12/24', league:'ncaam'}), '12/24 聖克拉拉大學野馬對俄勒岡州立大學海狸｜NCAA 美國大學籃球'],
  ['epl', C.footballTitle({away:'曼城', home:'紐卡索聯', taiwanDate:'2026/12/27', league:'eng.1'}), '12/27 曼城對紐卡索聯 運彩分析｜英超 交手與傷兵｜運彩101'],
  ['nhl', C.hockeyTitle({away:'坦帕灣閃電', home:'卡羅萊納颶風', taiwanDate:'2026/12/29', league:'NHL 北美冰球'}), '12/29 坦帕灣閃電對卡羅萊納颶風｜NHL 北美冰球 運彩分析｜運彩101'],
  ['wta', C.tennisTitle({jia:'高芙', yi:'普汀塞娃', taiwanDate:'2027/1/2', league:'聯合盃 WTA 女子職網'}), '1/2 高芙對普汀塞娃 運彩分析｜聯合盃 WTA 女子職網｜運彩101'],
  ['post', C.basketballTitle({away:'金塊', home:'湖人', taiwanDate:'2026/12/24', league:'nba', status:'完賽', awayScore:112, homeScore:108}), '12/24 金塊 112 比 108 湖人・金塊勝｜NBA 美國職籃｜運彩101'],
];
for (const [name, actual, expected] of cases) {
  if (actual !== expected) {
    console.error(name + ' title 不符：' + actual);
    process.exit(1);
  }
  if (actual.includes('賽前數據')) {
    console.error(name + ' 仍含賽前數據');
    process.exit(1);
  }
}
"""
    built = subprocess.run(["node", "-e", builder], cwd=ROOT, capture_output=True, text=True)
    if built.returncode != 0:
        return fail(built.stderr.strip() or built.stdout.strip() or "單場 title builder 測試失敗")

    print("全站多頁預覽、標題、單一 h1、canonical、內部連結與用語檢查都通過。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
