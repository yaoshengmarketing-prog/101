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
SIMPLIFIED = "里托于后着么为这国过还没说对开关门问间见长东车马风云电"
# Keep the leak check to characters that should never appear in Traditional copy.
SIMPLIFIED_MARKERS = ("裡", "託", "于是", "后面")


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

    print("八頁預先寫入、標題、單一 h1、雙語聯賽、網球總局、冰球門將與足球傷停順序都通過。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
