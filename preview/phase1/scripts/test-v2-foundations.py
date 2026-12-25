#!/usr/bin/env python3
"""Foundation checks for winter-sport v2 pre-rendered HTML."""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGES = [
    "basketball-v2-hub.html",
    "basketball-v2-preview.html",
    "football-v2-hub.html",
    "football-v2-preview.html",
    "hockey-v2-hub.html",
    "hockey-v2-preview.html",
    "tennis-v2-hub.html",
    "tennis-v2-preview.html",
]
HUBS = [name for name in PAGES if name.endswith("-hub.html")]
# Keep the leak check to Simplified markers that should never appear in Traditional copy.
SIMPLIFIED_MARKERS = ("于是", "后面", "主场", "客场", "进球", "让分", "盘口", "伤兵", "对阵", "赛季", "胜负")


def fail(msg: str) -> int:
    print(msg)
    return 1


def main() -> int:
    htmls = {name: (ROOT / name).read_text(encoding="utf-8") for name in PAGES}
    for name, html in htmls.items():
        if "資料載入中" in html:
            return fail(f"{name} 仍是資料載入中空殼")
        if not re.search(r"<h1[\s>]", html):
            return fail(f"{name} 缺少 h1")
        if len(re.findall(r"<h1[\s>]", html)) != 1:
            return fail(f"{name} h1 數量不是 1")
        title = re.search(r"<title>(.*?)</title>", html)
        if not title or "運彩101" not in title.group(1):
            return fail(f"{name} title 缺少運彩101")
        if re.search(r"\bnull\b|\bundefined\b", html):
            return fail(f"{name} 出現 null 或 undefined")
        for marker in SIMPLIFIED_MARKERS:
            if marker in html:
                return fail(f"{name} 出現簡體或禁用字形：{marker}")
        if 'rel="canonical"' not in html:
            return fail(f"{name} 缺少 canonical")
        if "<a " not in html or "href=" not in html:
            return fail(f"{name} 缺少可爬取連結")
        if "index-v2.html" not in html or "analysis-v2.html" not in html:
            return fail(f"{name} 缺少全站導覽")

    for name in HUBS:
        title = re.search(r"<title>(.*?)</title>", htmls[name]).group(1)
        if re.search(r"\d{4}|\d{1,2}/\d{1,2}", title):
            return fail(f"{name} 總覽 title 不應含日期或年份")

    basket_hub = htmls["basketball-v2-hub.html"]
    for label in ("NBA 美國職籃", "NCAA 美國大學籃球", "CBA 中國職籃"):
        if label not in basket_hub:
            return fail("籃球總覽缺少 " + label)
        if label not in htmls["basketball-v2-preview.html"] and label != "NBA 美國職籃":
            pass
    if "NBA 美國職籃" not in htmls["basketball-v2-preview.html"]:
        return fail("籃球單場缺少 NBA 美國職籃")
    if "中職籃" in basket_hub:
        return fail("籃球總覽仍使用中職籃")

    if "NHL 北美冰球" not in htmls["hockey-v2-hub.html"] or "NHL 北美冰球" not in htmls["hockey-v2-preview.html"]:
        return fail("冰球頁缺少 NHL 北美冰球")
    if "北美職冰" in htmls["hockey-v2-hub.html"] or "北美職冰" in htmls["hockey-v2-preview.html"]:
        return fail("冰球頁仍使用北美職冰")

    tennis_hub = htmls["tennis-v2-hub.html"]
    tennis_preview = htmls["tennis-v2-preview.html"]
    if "ATP 男子職網" not in tennis_hub or "WTA 女子職網" not in tennis_hub:
        return fail("網球總覽缺少 ATP／WTA 雙語名稱")
    if "WTA 女子職網" not in tennis_preview:
        return fail("網球單場缺少 WTA 女子職網")
    tennis_blob = tennis_preview + tennis_hub + (ROOT / "assets" / "tennis-v2.js").read_text(encoding="utf-8")
    if "二十一點五" in tennis_blob or "21.5 局" in tennis_blob or "參考線二十一" in tennis_blob:
        return fail("網球仍使用固定 21.5 局大小局寫法")
    if "總局數分布" not in tennis_preview:
        return fail("網球單場缺少總局數分布")

    hockey = htmls["hockey-v2-preview.html"]
    if "本場先發門將" not in hockey or "全季先發守門員" not in hockey:
        return fail("冰球單場未分開本場先發門將與全季先發守門員")
    if "延長賽與射門決勝" not in hockey:
        return fail("冰球單場未標示延長賽與射門決勝範圍")

    football = htmls["football-v2-preview.html"]
    block = football.split("傷停與先發變動摘要", 1)[-1].split("主客場近況", 1)[0]
    if not (block.find("先發") < block.find("目前主帥")):
        return fail("足球傷停摘要未把先發／傷停放在主帥之前")

    mixed = "今日無賽事。暫無此項資料"
    for name, html in htmls.items():
        if mixed in html:
            return fail(f"{name} 把今日無賽事與暫無此項資料寫在同一句")
    for rel in (
        "assets/football-v2.js",
        "assets/hockey-v2.js",
        "assets/tennis-v2.js",
        "basketball-v2-hub.html",
    ):
        text = (ROOT / rel).read_text(encoding="utf-8")
        if "資料載入失敗" not in text and rel.endswith("hub.html"):
            return fail(f"{rel} 載入失敗未改為暫無此項資料")
        if 'innerHTML = "<p>今日無賽事</p>"' in text or "innerHTML = '<p>今日無賽事</p>'" in text:
            return fail(f"{rel} 載入失敗仍顯示今日無賽事")
        if mixed in text:
            return fail(f"{rel} 仍混用今日無賽事與暫無此項資料")

    football_hub = htmls["football-v2-hub.html"]
    hockey_hub = htmls["hockey-v2-hub.html"]
    if "今日無賽事" in football_hub:
        if "英超　最近完賽" not in football_hub and "英超" not in football_hub.split("全部", 1)[-1][:2500]:
            return fail("足球全部備援未標示聯賽")
        if "以下為各聯賽最近完賽與目前排名" not in football_hub:
            return fail("足球全部備援缺少各聯賽說明")
        if "<h3>英超</h3>" in football_hub:
            return fail("足球總覽仍重複英超標題")
    if "今日無賽事" in hockey_hub:
        if "NHL 北美冰球　最近完賽" not in hockey_hub:
            return fail("冰球全部備援未標示 NHL 北美冰球")
        if "<h3>NHL 北美冰球</h3>" in hockey_hub:
            return fail("冰球總覽仍重複 NHL 標題")
    if "以下列出即將開打場次與目前排名" in tennis_hub:
        if "ATP 男子職網　目前排名" not in tennis_hub or "WTA 女子職網　目前排名" not in tennis_hub:
            return fail("網球全部備援未列出目前排名")
        if "第 4 名　謝爾頓第 6 名" in tennis_hub:
            return fail("網球總覽排名姓名仍黏在一起")

    euro = basket_hub.split('data-panel="歐洲籃球聯賽"', 1)[-1].split("</section>", 1)[0]
    times = re.findall(r"(\d{4}/\d{2}/\d{2})　(\d{2}:\d{2})", euro)
    stamps = [f"{d} {t}" for d, t in times]
    if stamps != sorted(stamps):
        return fail("歐洲籃球聯賽分頁未依台灣開賽時間排序")

    canonicals = {
        "football-v2-preview.html": ROOT / "data" / "football-v2" / "games",
        "hockey-v2-preview.html": ROOT / "data" / "hockey-v2" / "games",
        "tennis-v2-preview.html": ROOT / "data" / "tennis-v2" / "games",
    }
    for page, games_dir in canonicals.items():
        href = re.search(r'rel="canonical" href="([^"]+)"', htmls[page]).group(1)
        game = href.split("game=", 1)[-1]
        if not (games_dir / f"{game}.json").exists():
            return fail(f"{page} 的 canonical 場次缺少資料檔 {game}.json")
    basket_href = re.search(r'rel="canonical" href="([^"]+)"', htmls["basketball-v2-preview.html"]).group(1).replace("&amp;", "&")
    league = re.search(r"league=([^&]+)", basket_href).group(1)
    game = re.search(r"game=([^&]+)", basket_href).group(1)
    if not (ROOT / "data" / "basketball-v2" / "games" / f"{league}-{game}.json").exists():
        return fail("籃球 canonical 場次缺少資料檔")

    js_checks = {
        "assets/football-v2.js": "featuredId",
        "assets/hockey-v2.js": "featuredFileId",
        "assets/tennis-v2.js": "featuredFileId",
        "basketball-v2-preview.html": "featured.game.id",
    }
    for rel, needle in js_checks.items():
        if needle not in (ROOT / rel).read_text(encoding="utf-8"):
            return fail(f"{rel} 未先比對精選場次，canonical 可能發出 404")

    print("八頁預先寫入、標題、單一 h1、雙語聯賽、網球總局、冰球門將與足球傷停順序都通過。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
