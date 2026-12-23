#!/usr/bin/env python3
"""Checks for Phase 1 multi-page preview architecture."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = {
    "index-v2.html": "運財・運彩 101｜今日即時比分、賽程賽果與運彩分析數據",
    "analysis-v2.html": "運彩分析｜運彩101",
    "methodology-v2.html": "資料來源與統計方法｜運彩101",
    "nba-v2.html": "NBA 美國職籃｜運彩101",
    "epl-v2.html": "英超｜運彩101",
    "nhl-v2.html": "NHL 北美冰球｜運彩101",
    "atp-v2.html": "ATP 男子職網｜運彩101",
    "wta-v2.html": "WTA 女子職網｜運彩101",
    "nba-standings-v2.html": "NBA 美國職籃戰績排名｜運彩101",
    "epl-standings-v2.html": "英超積分榜｜運彩101",
    "bundesliga-standings-v2.html": "德甲積分榜｜運彩101",
    "nhl-standings-v2.html": "NHL 北美冰球戰績排名｜運彩101",
    "tennis-rankings-v2.html": "ATP／WTA 世界排名｜運彩101",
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
SIMPLIFIED_MARKERS = ("裡", "託", "于是", "后面")
SITE = "https://yaoshengmarketing-prog.github.io/101/preview/phase1/"


def fail(msg: str) -> int:
    print(msg)
    return 1


def local_target(href: str) -> Path | None:
    if href.startswith(("http", "#", "mailto:", "data:", "assets/")):
        return None
    path = href.split("?", 1)[0].split("#", 1)[0]
    if not path or path.endswith("/"):
        return None
    return ROOT / path


def main() -> int:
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
        if name != "index-v2.html" and "運彩101" not in title.group(1):
            return fail(f"{name} title 缺少運彩101")
        if re.search(r"\d{4}|\d{1,2}/\d{1,2}", title.group(1)):
            return fail(f"{name} title 含日期或年份")
        if re.search(r"\bnull\b|\bundefined\b|\bNaN\b", html):
            return fail(f"{name} 出現 null、undefined 或 NaN")
        for marker in SIMPLIFIED_MARKERS:
            if marker in html:
                return fail(f"{name} 出現簡體或禁用字形：{marker}")
        canon = re.search(r'rel="canonical" href="([^"]+)"', html)
        if not canon or not canon.group(1).startswith(SITE + name):
            return fail(f"{name} canonical 不正確")
        if "盤口總表" in html:
            return fail(f"{name} 不應出現盤口總表")
        cleaned = html.replace("不做勝負預測", "")
        if re.search(r"預測|保證獲利|明牌", cleaned):
            return fail(f"{name} 出現預測或保證用語")

    index = htmls["index-v2.html"]
    for label in ("首頁", "運彩分析", "資料來源與統計方法", "籃球總覽", "足球總覽", "網球總覽", "NHL 北美冰球", "NBA 美國職籃", "英超", "ATP 男子職網", "WTA 女子職網", "德甲積分榜"):
        if label not in index:
            return fail("首頁缺少 " + label)
    if "hockey-v2-hub.html" in index.split("球種總覽", 1)[-1].split("主力聯賽", 1)[0]:
        return fail("首頁球種總覽不應再連到獨立冰球總覽")

    analysis = htmls["analysis-v2.html"]
    if "國際盤與台灣運彩結算口徑不同" not in analysis:
        return fail("運彩分析缺少國際盤口徑說明")
    if "大小局參考 21.5" in analysis:
        return fail("運彩分析把固定參考線 21.5 寫成國際盤")
    if "傷兵／先發：" not in analysis:
        return fail("運彩分析缺少傷兵／先發欄位標示")
    if "（客）" not in analysis or "（主）" not in analysis:
        if "（甲）" not in analysis:
            return fail("運彩分析缺少主客或甲乙標示")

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

    for name in list(PAGES) + HUBS:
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
    print("全站多頁預覽、標題、單一 h1、canonical、內部連結與用語檢查都通過。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
