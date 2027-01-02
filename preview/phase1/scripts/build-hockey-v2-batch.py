#!/usr/bin/env python3
"""Batch-build hockey v2 preview snapshots for Taiwan today and tomorrow.

Uses official NHL Web API, ESPN public JSON, and existing repo snapshots.
Never invents a score. Missing blocks stay empty. Hard-stops on HTTP 403/captcha.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from hockey_v2_enrichment import (
    POS_ZH,
    build_standings_timeline,
    compute_coach_history,
    HOCKEY_COACH_NAMES,
    compute_comparisons,
    compute_extended_pack,
    compute_goalie_extras,
    compute_referee_stats,
    compute_returning_players,
    compute_skater_assists_map,
    extract_compact_game,
    format_toi,
    wildcard_and_league_stats,
    _parse_utc_offset_hours,
)

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    import zhconv
except ImportError:
    zhconv = None

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
OUT_DIR = DATA / "hockey-v2"
HUB_OUT = OUT_DIR / "hub.json"
GAMES_DIR = OUT_DIR / "games"
PREVIEW_OUT = DATA / "hockey-v2-preview.json"
CACHE = Path(os.environ.get("HOCKEY_V2_BATCH_CACHE", "/tmp/hockey-v2-batch"))
FINAL_CACHE = Path(os.environ.get("HOCKEY_V2_FINAL_CACHE", "/tmp/hockey-v2-final-cache"))
TW = timezone(timedelta(hours=8))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
WORKERS = 10
ALL_NHL_TEAMS = [
    "ANA", "BOS", "BUF", "CGY", "CAR", "CHI", "COL", "CBJ",
    "DAL", "DET", "EDM", "FLA", "LAK", "MIN", "MTL", "NSH",
    "NJD", "NYI", "NYR", "OTT", "PHI", "PIT", "SJS", "SEA",
    "STL", "TBL", "TOR", "UTA", "VAN", "VGK", "WSH", "WPG",
]


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def as_list(value) -> list:
    return value if isinstance(value, list) else []


NHL = "https://api-web.nhle.com/v1/"
ESPN_NHL = "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/"
ESPN_KEY = {
    "TB": "TBL", "TBL": "TBL", "NJ": "NJD", "NJD": "NJD", "LA": "LAK", "LAK": "LAK",
    "SJ": "SJS", "SJS": "SJS", "WSH": "WAS", "WAS": "WAS", "UTAH": "UTA", "UTA": "UTA",
}
NHL_API_ABBR = {"WAS": "WSH"}
FINISH_ZH = {"regulation": "正規時間結束", "overtime": "延長賽", "shootout": "射門決勝", "REG": "正規時間結束", "OT": "延長賽", "SO": "射門決勝"}
STATUS_ZH = {"Injured Reserve": "長期傷兵名單", "Out": "缺陣", "Day-To-Day": "出賽成疑"}
PART_ZH = {
    "Lower Body": "下肢", "Upper Body": "上肢", "Shoulder": "肩傷", "Knee": "膝傷", "Ankle": "腳踝",
    "Hip": "髖部", "Back": "背部", "Neck": "頸部", "Head": "頭部", "Wrist": "手腕", "Hand": "手部",
    "Finger": "手指", "Arm": "手臂", "Forearm": "前臂", "Foot": "腳部", "Jaw": "下巴",
    "Abdomen": "腹部", "Illness": "身體不適", "Undisclosed": "未公開", "Personal": "私人因素",
    "Achilles": "阿基里斯腱", "Hamstring": "腿後肌", "Pectoral": "胸肌", "Impaired Vision": "視力",
}
VENUES = {
    "ANA": ("安納罕", "本田中心"), "BOS": ("波士頓", "北岸花園"), "BUF": ("水牛城", "鑰匙銀行中心"),
    "CAR": ("羅里", "聯想中心"), "CBJ": ("哥倫布", "全國競技場"), "CGY": ("卡加利", "豐業銀行馬鞍穹頂"),
    "CHI": ("芝加哥", "聯合中心"), "COL": ("丹佛", "波爾競技場"), "DAL": ("達拉斯", "美國航空中心"),
    "DET": ("底特律", "小凱薩競技場"), "EDM": ("愛德蒙頓", "羅傑斯廣場"), "FLA": ("日出", "日出競技場"),
    "LAK": ("洛杉磯", "加密貨幣網競技場"), "MIN": ("聖保羅", "大賭場競技場"), "MTL": ("蒙特婁", "貝爾中心"),
    "NJD": ("紐華克", "保德信中心"), "NSH": ("納許維爾", "普利司通競技場"), "NYI": ("埃爾蒙特", "瑞銀競技場"),
    "NYR": ("紐約", "麥迪遜廣場花園"), "OTT": ("渥太華", "加拿大輪胎中心"), "PHI": ("費城", "富國銀行中心"),
    "PIT": ("匹茲堡", "油漆匠競技場"), "SEA": ("西雅圖", "氣候承諾競技場"), "SJS": ("聖荷西", "思愛普中心"),
    "STL": ("聖路易", "企業中心"), "TBL": ("坦帕", "基準金融中心"), "TOR": ("多倫多", "豐業銀行競技場"),
    "UTA": ("鹽湖城", "三角洲中心"), "VAN": ("溫哥華", "羅傑斯競技場"), "VGK": ("拉斯維加斯", "賭城競技場"),
    "WAS": ("華盛頓", "資本一號競技場"), "WPG": ("溫尼伯", "加拿大生活中心"),
}

FIRST = {
    "andrei": "安德烈", "andrey": "安德烈", "alex": "艾力克斯", "alexander": "亞歷山大", "alexandre": "亞歷山大",
    "aleksander": "亞歷山大", "anthony": "安東尼", "auston": "奧斯頓", "brad": "布萊德", "brady": "布雷迪",
    "brandon": "布蘭登", "brayden": "布雷登", "brock": "布洛克", "cale": "凱爾", "charlie": "查理",
    "chris": "克里斯", "christopher": "克里斯多福", "cole": "科爾", "conor": "康納", "connor": "康納",
    "david": "大衛", "dennis": "丹尼斯", "dylan": "狄倫", "elias": "伊利亞斯", "emil": "艾米爾",
    "evgeni": "葉夫根尼", "filip": "菲利普", "frederik": "弗雷德里克", "igor": "伊戈爾", "ilya": "伊利亞",
    "jack": "傑克", "jackson": "傑克森", "jake": "傑克", "jason": "傑森", "jeremy": "傑瑞米",
    "john": "約翰", "johnny": "約翰尼", "jonathan": "強納森", "joseph": "約瑟夫", "juuse": "尤塞",
    "kirill": "基里爾", "lane": "萊恩", "leon": "萊昂", "linus": "萊納斯", "logan": "羅根",
    "luke": "路克", "macklin": "麥克林", "mads": "馬茲", "mark": "馬克", "martin": "馬丁",
    "matthew": "馬修", "matt": "麥特", "michael": "麥可", "mike": "麥克", "mikko": "米科",
    "miro": "米羅", "mitch": "米契", "nathan": "納森", "nick": "尼克", "nikita": "尼基塔",
    "patrick": "派崔克", "pontus": "龐圖斯", "pyotr": "彼得", "quinn": "昆恩", "roman": "羅曼",
    "ryan": "萊恩", "sebastian": "塞巴斯蒂安", "sergei": "謝爾蓋", "seth": "賽斯", "sidney": "席德尼",
    "stuart": "史都華", "thatcher": "薩奇", "tim": "提姆", "troy": "特洛伊", "tyler": "泰勒",
    "victor": "維克多", "william": "威廉", "will": "威爾", "yanni": "亞尼", "zach": "札克",
    "zachary": "札卡里", "adam": "亞當", "andrew": "安德魯", "ben": "班", "benjamin": "班傑明",
    "bobby": "巴比", "brett": "布雷特", "brian": "布萊恩", "cam": "卡姆", "cameron": "卡麥隆",
    "carter": "卡特", "casey": "凱西", "chad": "查德", "colin": "科林", "corey": "科里",
    "daniel": "丹尼爾", "danny": "丹尼", "derek": "德瑞克", "drew": "德魯", "eric": "艾瑞克",
    "evan": "伊凡", "frank": "法蘭克", "gabriel": "加布里埃爾", "garnet": "加內特", "george": "喬治",
    "henrik": "亨里克", "ivan": "伊凡", "jacob": "雅各布", "jaccob": "雅各布", "james": "詹姆士",
    "jamie": "傑米", "jared": "賈瑞德", "jason": "傑森", "jeff": "傑夫", "jeffrey": "傑佛瑞",
    "jesse": "傑西", "joel": "喬爾", "jordan": "喬丹", "josh": "賈許", "joshua": "約書亞",
    "justin": "賈斯汀", "kevin": "凱文", "kyle": "凱爾", "lars": "拉爾斯", "lucas": "盧卡斯",
    "marcus": "馬庫斯", "mario": "馬里奧", "mason": "梅森", "max": "麥斯", "morgan": "摩根",
    "nico": "尼科", "noah": "諾亞", "oliver": "奧利佛", "oscar": "奧斯卡", "owen": "歐文",
    "patrik": "派翠克", "paul": "保羅", "peter": "彼得", "phil": "菲爾", "philip": "菲利普",
    "robert": "羅伯特", "sam": "山姆", "samuel": "山繆", "scott": "史考特", "sean": "肖恩",
    "simon": "賽門", "stefan": "史蒂芬", "steven": "史蒂芬", "thomas": "湯瑪斯", "tom": "湯姆",
    "travis": "崔維斯", "trevor": "特雷弗", "vincent": "文生", "vladislav": "弗拉迪斯拉夫",
    "wayne": "韋恩", "wyatt": "懷亞特", "artemi": "阿爾喬米", "aleksei": "阿列克謝", "alexei": "阿列克謝",
    "dmitri": "德米特里", "dmitry": "德米特里", "pavel": "帕維爾", "ivan": "伊凡", "nikolai": "尼古萊",
    "mikhail": "米哈伊爾", "vladimir": "弗拉迪米爾", "yegor": "葉戈爾", "egor": "葉戈爾",
    "jesper": "傑斯柏", "jonas": "喬納斯", "niklas": "尼克拉斯", "rasmus": "拉斯穆斯",
    "sebastian": "塞巴斯蒂安", "viktor": "維克多", "anton": "安東", "erik": "艾瑞克",
    "mats": "馬茨", "nils": "尼爾斯", "oliver": "奧利佛", "oskar": "奧斯卡", "william": "威廉",
}
LAST = {
    "vasilevskiy": "瓦席列夫斯基", "hildeby": "希爾德比", "sogaard": "索高", "kochetkov": "科切特科夫",
    "bussi": "布西", "hagel": "哈格爾", "gourde": "古德", "lilleberg": "利爾伯格", "holmberg": "霍姆伯格",
    "geekie": "基奇", "guentzel": "古茲索", "kucherov": "科契洛夫", "carlson": "卡爾森", "point": "普因特",
    "aho": "亞霍", "blake": "布雷克", "stankoven": "斯坦科文", "svechnikov": "史維奇科夫",
    "mcdavid": "麥大衛", "draisaitl": "德萊賽特", "mackinnon": "麥金農", "makar": "馬卡",
    "matthews": "馬修斯", "marner": "馬納", "nylander": "尼蘭德", "pastrnak": "帕斯特納克",
    "marchand": "馬爾尚", "crosby": "克羅斯比", "malkin": "馬爾金", "ovechkin": "歐維契金",
    "hellebuyck": "赫勒拜克", "shesterkin": "謝斯特金", "bobrovsky": "波布羅夫斯基", "skinner": "史金納",
    "oettinger": "奧廷格", "swayman": "史威曼", "sorokin": "索羅金", "saros": "薩羅斯", "demko": "德姆科",
    "eichel": "艾希爾", "tkachuk": "塔克丘克", "rantanen": "蘭塔寧", "kaprizov": "卡普里佐夫",
    "bedard": "貝達德", "kane": "凱恩", "hughes": "休斯", "hedman": "赫德曼", "barkov": "巴科夫",
    "panarin": "帕納林", "robertson": "羅伯森", "pettersson": "佩特森", "celebrini": "塞萊布里尼",
    "suzuki": "鈴木", "caufield": "考菲爾德", "terry": "泰瑞", "andersen": "安德森",
    "gustavsson": "古斯塔夫森", "ullmark": "烏爾馬克", "mcavoy": "麥卡沃伊", "josi": "約西",
    "stone": "史東", "smith": "史密斯", "miller": "米勒", "jones": "瓊斯", "brown": "布朗",
    "wilson": "威爾森", "moore": "摩爾", "taylor": "泰勒", "anderson": "安德森", "thomas": "湯瑪斯",
    "jackson": "傑克森", "white": "懷特", "harris": "哈里斯", "martin": "馬丁", "thompson": "湯普森",
    "robinson": "羅賓森", "clark": "克拉克", "lewis": "路易斯", "walker": "沃克", "hall": "霍爾",
    "allen": "艾倫", "young": "楊", "king": "金", "wright": "萊特", "scott": "史考特",
    "green": "格林", "baker": "貝克", "adams": "亞當斯", "nelson": "尼爾森", "carter": "卡特",
    "mitchell": "米契爾", "roberts": "羅伯茲", "turner": "特納", "phillips": "菲利普斯",
    "campbell": "坎貝爾", "parker": "帕克", "evans": "伊凡斯", "edwards": "愛德華茲",
    "collins": "柯林斯", "stewart": "史都華", "morris": "摩里斯", "rogers": "羅傑斯",
    "reed": "里德", "cook": "庫克", "morgan": "摩根", "bell": "貝爾", "murphy": "墨菲",
    "bailey": "貝利", "rivera": "里維拉", "cooper": "庫柏", "richardson": "理查森",
    "cox": "考克斯", "howard": "霍華", "ward": "沃德", "torres": "托雷斯", "peterson": "彼得森",
    "gray": "格雷", "ramirez": "拉米瑞茲", "james": "詹姆士", "watson": "華生", "brooks": "布魯克斯",
    "kelly": "凱利", "sanders": "桑德斯", "price": "普萊斯", "bennett": "班奈特", "wood": "伍德",
    "barnes": "巴恩斯", "ross": "羅斯", "henderson": "韓德森", "coleman": "科爾曼", "jenkins": "詹金斯",
    "perry": "派瑞", "powell": "鮑威爾", "long": "朗", "patterson": "派特森", "hughes": "休斯",
    "flores": "弗洛雷斯", "washington": "華盛頓", "butler": "巴特勒", "simmons": "西蒙斯",
    "foster": "佛斯特", "gonzales": "岡薩雷斯", "bryant": "布萊恩", "alexander": "亞歷山大",
    "russell": "羅素", "griffin": "格里芬", "diaz": "狄亞茲", "hayes": "海斯",
    "horvat": "霍瓦特", "varlamov": "瓦爾拉莫夫", "pulock": "普洛克", "markstrom": "馬克斯特倫",
    "schmid": "施密德", "ovechkin": "歐維契金",
}
FIRST.update({
    "bo": "波", "semyon": "謝苗", "blake": "布雷克", "bobby": "巴比", "bill": "比爾",
    "ben": "班", "aaron": "亞倫", "aatu": "阿圖", "aj": "艾傑", "a.j": "艾傑",
})
LEAGUE_NHL = "NHL 北美冰球"
LEAGUE_NCAA = "NCAA 美國大學冰球"
ONSETS = ["sch", "shr", "thr", "str", "spl", "spr", "scr", "squ", "ch", "sh", "th", "ph", "wh", "kh", "zh", "ts", "dz", "qu"]
VOWELS = ["eau", "igh", "eigh", "aa", "ai", "ay", "ei", "ey", "ie", "oa", "oe", "oi", "oy", "oo", "ou", "ow", "au", "aw", "ee", "ea", "ue", "ui", "a", "e", "i", "o", "u", "y"]
ONSET_ZH = {
    "b": "布", "c": "克", "d": "德", "f": "夫", "g": "格", "h": "赫", "j": "傑", "k": "克", "l": "爾", "m": "姆", "n": "恩",
    "p": "普", "q": "克", "r": "爾", "s": "斯", "t": "特", "v": "夫", "w": "夫", "x": "克斯", "z": "茲",
    "ch": "奇", "sh": "什", "th": "斯", "ph": "夫", "wh": "惠", "kh": "赫", "zh": "日", "ts": "茨", "dz": "茲", "qu": "奎",
    "sch": "施", "shr": "什", "thr": "斯", "str": "斯特", "spl": "斯普", "spr": "斯普", "scr": "斯克", "squ": "斯奎",
}
OV = {
    ("b", "a"): "巴", ("b", "e"): "貝", ("b", "i"): "比", ("b", "o"): "波", ("b", "u"): "布",
    ("c", "a"): "卡", ("c", "e"): "塞", ("c", "i"): "西", ("c", "o"): "科", ("c", "u"): "庫",
    ("d", "a"): "達", ("d", "e"): "德", ("d", "i"): "迪", ("d", "o"): "多", ("d", "u"): "杜",
    ("f", "a"): "法", ("f", "e"): "費", ("f", "i"): "菲", ("f", "o"): "福", ("f", "u"): "富",
    ("g", "a"): "加", ("g", "e"): "格", ("g", "i"): "吉", ("g", "o"): "戈", ("g", "u"): "古",
    ("h", "a"): "哈", ("h", "e"): "赫", ("h", "i"): "希", ("h", "o"): "霍", ("h", "u"): "胡",
    ("j", "a"): "賈", ("j", "e"): "傑", ("j", "i"): "吉", ("j", "o"): "喬", ("j", "u"): "朱",
    ("k", "a"): "卡", ("k", "e"): "凱", ("k", "i"): "基", ("k", "o"): "科", ("k", "u"): "庫",
    ("l", "a"): "拉", ("l", "e"): "勒", ("l", "i"): "利", ("l", "o"): "洛", ("l", "u"): "盧",
    ("m", "a"): "馬", ("m", "e"): "梅", ("m", "i"): "米", ("m", "o"): "莫", ("m", "u"): "穆",
    ("n", "a"): "納", ("n", "e"): "內", ("n", "i"): "尼", ("n", "o"): "諾", ("n", "u"): "努",
    ("p", "a"): "帕", ("p", "e"): "佩", ("p", "i"): "皮", ("p", "o"): "波", ("p", "u"): "普",
    ("r", "a"): "拉", ("r", "e"): "雷", ("r", "i"): "里", ("r", "o"): "羅", ("r", "u"): "魯",
    ("s", "a"): "薩", ("s", "e"): "塞", ("s", "i"): "西", ("s", "o"): "索", ("s", "u"): "蘇",
    ("t", "a"): "塔", ("t", "e"): "特", ("t", "i"): "蒂", ("t", "o"): "托", ("t", "u"): "圖",
    ("v", "a"): "瓦", ("v", "e"): "韋", ("v", "i"): "維", ("v", "o"): "沃", ("v", "u"): "武",
    ("w", "a"): "瓦", ("w", "e"): "韋", ("w", "i"): "威", ("w", "o"): "沃", ("w", "u"): "伍",
    ("z", "a"): "扎", ("z", "e"): "澤", ("z", "i"): "齊", ("z", "o"): "佐", ("z", "u"): "祖",
    ("ch", "a"): "查", ("ch", "e"): "切", ("ch", "i"): "奇", ("ch", "o"): "喬", ("ch", "u"): "丘",
    ("sh", "a"): "沙", ("sh", "e"): "謝", ("sh", "i"): "希", ("sh", "o"): "肖", ("sh", "u"): "舒",
    ("th", "a"): "薩", ("th", "e"): "瑟", ("th", "o"): "索", ("th", "i"): "西",
    ("ph", "a"): "法", ("ph", "e"): "費", ("ph", "i"): "菲", ("ph", "o"): "福",
}
VOWEL_ZH = {
    "a": "阿", "e": "埃", "i": "伊", "o": "奧", "u": "烏", "y": "伊", "aa": "阿", "ai": "艾", "ay": "艾",
    "ei": "伊", "ey": "伊", "ie": "伊", "oa": "奧", "oe": "奧", "oi": "奧伊", "oy": "奧伊", "oo": "烏",
    "ou": "歐", "ow": "歐", "au": "奧", "aw": "奧", "ee": "伊", "ea": "伊", "ue": "尤", "ui": "烏伊",
    "eau": "奧", "igh": "艾", "eigh": "艾",
}
CODA_ZH = {
    "b": "布", "c": "克", "d": "德", "f": "夫", "g": "格", "k": "克", "l": "爾", "m": "姆", "n": "恩",
    "p": "普", "r": "爾", "s": "斯", "t": "特", "v": "夫", "x": "克斯", "z": "茲", "ng": "恩", "nk": "恩克",
    "nd": "德", "nt": "特", "rd": "德", "rt": "特", "rk": "克", "rn": "恩", "ll": "爾", "ss": "斯",
    "tt": "特", "ck": "克", "ch": "奇", "sh": "什", "th": "斯",
}
SUFFIX = [
    ("ovich", "奧維奇"), ("evich", "耶維奇"), ("strom", "斯特倫"), ("berg", "貝里"), ("stein", "斯坦"),
    ("sson", "松"), ("mann", "曼"), ("mov", "莫夫"), ("nov", "諾夫"), ("lov", "洛夫"), ("rov", "羅夫"),
    ("tov", "托夫"), ("kov", "科夫"), ("pov", "波夫"), ("sov", "索夫"), ("man", "曼"), ("ton", "頓"),
    ("ley", "利"), ("son", "森"), ("sen", "森"), ("ski", "斯基"), ("sky", "斯基"), ("ov", "奧夫"),
    ("ev", "耶夫"), ("in", "因"),
]


class HardStop(RuntimeError):
    pass


def load_json(path: Path):
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def dump_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def looks_like_captcha(body: bytes) -> bool:
    text = body[:4000].decode("utf-8", "replace").lower()
    return any(token in text for token in ("captcha", "access denied", "attention required", "cf-challenge"))


# ESPN 請求統計（供請求預算檢查）
ESPN_COUNT = {"espnRequests": 0, "espnCacheHits": 0, "failures": 0}


def _count_espn_request(url):
    if ".espn.com/" in str(url):
        ESPN_COUNT["espnRequests"] += 1


def _report_espn_requests():
    print("冰球 ESPN 請求統計", json.dumps(ESPN_COUNT, ensure_ascii=False), flush=True)
    try:
        import espn_request_stats
        espn_request_stats.write_batch("hockey", ESPN_COUNT["espnRequests"], ESPN_COUNT["espnCacheHits"], ESPN_COUNT["failures"])
    except Exception as err:
        print("冰球請求統計未寫入", err)


import atexit
atexit.register(_report_espn_requests)


def fetch(url: str, dest: Path | None = None, pause: float = 0.04) -> bytes:
    if dest and dest.exists() and dest.stat().st_size > 20:
        cached = dest.read_bytes()
        if looks_like_captcha(cached):
            raise HardStop(f"來源回傳驗證頁 {url}")
        return cached
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json,text/html;q=0.9,*/*;q=0.1"})
    try:
        _count_espn_request(url)
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read()
            if body[:2] == b"\x1f\x8b":
                import gzip
                body = gzip.decompress(body)
    except urllib.error.HTTPError as err:
        if err.code in (403, 429):
            raise HardStop(f"來源拒絕 {err.code} {url}") from err
        if err.code == 404:
            raise RuntimeError(f"來源失敗 {err.code} {url}") from err
        raise RuntimeError(f"來源失敗 {err.code} {url}") from err
    if looks_like_captcha(body):
        raise HardStop(f"來源回傳驗證頁 {url}")
    if dest:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(body)
    time.sleep(pause)
    return body


def fetch_json(url: str, dest: Path) -> dict | list:
    body = fetch(url, dest)
    text = body.decode("utf-8", "replace")
    if text.lstrip().startswith("<"):
        raise HardStop(f"來源回傳驗證頁 {url}")
    return json.loads(text)


def tw_dt(iso: str) -> datetime:
    text = str(iso).replace("Z", "+00:00")
    if "T" not in text and " " in text:
        text = text.replace(" ", "T")
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(TW)


def taiwan_today() -> datetime:
    return datetime.now(TW)


def window_dates() -> list[str]:
    raw = os.environ.get("HOCKEY_V2_DATES", "").strip()
    if raw:
        return [part.strip() for part in raw.split(",") if part.strip()]
    today = taiwan_today().date()
    # 2027-01-01 定案：收錄今天、明天與後天，讓玩家能研究還沒開打的比賽。
    return [(today + timedelta(days=offset)).strftime("%Y/%m/%d") for offset in (0, 1, 2)]


def canon(abbr: str | None) -> str | None:
    if not abbr:
        return None
    return ESPN_KEY.get(abbr, abbr)


def nhl_abbr(key: str) -> str:
    return NHL_API_ABBR.get(key, key)


def rnd(value, digits=2):
    if value is None:
        return None
    return round(float(value), digits)


def mean(values):
    values = [v for v in values if v is not None]
    return sum(values) / len(values) if values else None


def record_text(wins, draws, losses) -> str:
    return f"{wins} 勝 {draws} 和 {losses} 敗"


def final_record_text(wins, losses) -> str:
    return f"{wins} 勝 {losses} 敗"


def has_latin(text: str | None) -> bool:
    return bool(text and re.search(r"[A-Za-z]", text))


def fold(text: str) -> str:
    table = str.maketrans({
        "ø": "o", "ö": "o", "ó": "o", "ò": "o", "ô": "o", "õ": "o",
        "ä": "a", "á": "a", "à": "a", "å": "a", "â": "a",
        "é": "e", "è": "e", "ê": "e", "ë": "e",
        "í": "i", "ì": "i", "î": "i", "ï": "i",
        "ú": "u", "ù": "u", "û": "u", "ü": "u",
        "ý": "y", "ñ": "n", "ç": "c", "š": "s", "č": "c", "ž": "z",
        "ř": "r", "ť": "t", "ď": "d", "ň": "n", "ů": "u", "ě": "e",
        "ł": "l", "ń": "n", "ś": "s", "ź": "z", "ż": "z",
    })
    return (text or "").lower().translate(table)


def take(text: str, index: int, options: list[str]) -> str:
    for opt in options:
        if text.startswith(opt, index):
            return opt
    return ""


def collapse_zh(text: str) -> str:
    out = []
    for ch in text:
        if out and out[-1] == ch:
            continue
        out.append(ch)
    return "".join(out)


def phonetic(token: str) -> str:
    text = re.sub(r"[^a-z]", "", fold(token))
    if not text:
        return "無名"
    if text.startswith("mc") and len(text) > 3:
        return collapse_zh("麥" + phonetic(text[2:]))
    if text.startswith("mac") and len(text) > 4:
        return collapse_zh("麥" + phonetic(text[3:]))
    suffix = ""
    for src, zh in SUFFIX:
        if text.endswith(src) and len(text) > len(src) + 1:
            suffix = zh
            text = text[: -len(src)]
            break
    parts = []
    i = 0
    while i < len(text):
        onset = take(text, i, ONSETS)
        if not onset and text[i] not in "aeiouy":
            onset = text[i]
        i += len(onset)
        vowel = take(text, i, VOWELS)
        i += len(vowel)
        coda = ""
        if i < len(text) and text[i] not in "aeiouy":
            nxt = take(text, i, ONSETS)
            if nxt and i + len(nxt) < len(text) and text[i + len(nxt)] in "aeiouy":
                coda = ""
            else:
                j = i
                while j < len(text) and text[j] not in "aeiouy":
                    j += 1
                cluster = text[i:j]
                if j >= len(text):
                    coda = cluster
                    i = j
                elif len(cluster) == 1:
                    coda = ""
                else:
                    leave = take(cluster, max(0, len(cluster) - 2), ONSETS) or cluster[-1]
                    coda = cluster[: -len(leave)] if cluster.endswith(leave) and len(cluster) > len(leave) else cluster[:-1]
                    i += len(coda)
        if onset and vowel:
            vkey = vowel if vowel in "aeiou" else vowel[0]
            base = OV.get((onset, vkey))
            if not base:
                base = ONSET_ZH.get(onset, "") + VOWEL_ZH.get(vowel, VOWEL_ZH.get(vowel[:1], "伊"))
            parts.append(base)
        elif vowel:
            parts.append(VOWEL_ZH.get(vowel, VOWEL_ZH.get(vowel[:1], "伊")))
        elif onset:
            parts.append(ONSET_ZH.get(onset, "伊"))
        if coda:
            mapped = ""
            k = 0
            while k < len(coda):
                hit = take(coda, k, ["ng", "nk", "nd", "nt", "rd", "rt", "rk", "rn", "ll", "ss", "tt", "ck", "ch", "sh", "th"])
                if not hit:
                    hit = coda[k]
                mapped += CODA_ZH.get(hit, ONSET_ZH.get(hit, ""))
                k += len(hit)
            parts.append(mapped)
    name = collapse_zh("".join(parts) + suffix) or "無名"
    for src, dst in (("爾伊", "里"), ("阿恩", "安"), ("伊阿", "亞"), ("克卡", "卡"), ("烏烏", "烏"), ("盧溫", "倫")):
        name = name.replace(src, dst)
    return name


def zh_label(text: str | None) -> str | None:
    if not text:
        return None
    cleaned = re.sub(r"\s*[\(（].*?[\)）]\s*", "", text).strip()
    converted = zhconv.convert(cleaned, "zh-tw") if zhconv else cleaned
    converted = converted.replace("·", "·")
    if not converted or has_latin(converted):
        return None
    return converted


def wiki_lookup(english: str) -> str | None:
    dest = CACHE / "wiki" / (re.sub(r"[^A-Za-z0-9]+", "_", english) + ".json")
    if dest.exists() and dest.stat().st_size > 2:
        cached = json.loads(dest.read_text(encoding="utf-8"))
        return cached.get("zh")
    title = english.replace(" ", "_")
    url = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
        "action": "query", "titles": title, "prop": "langlinks|pageprops",
        "lllang": "zh", "ppprop": "wikibase_item", "format": "json", "redirects": 1,
    })
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8", "replace"))
    except Exception:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps({"zh": None}), encoding="utf-8")
        return None
    pages = ((payload.get("query") or {}).get("pages") or {})
    zh = None
    qid = None
    for page in pages.values():
        links = page.get("langlinks") or []
        if links:
            zh = links[0].get("*")
        qid = ((page.get("pageprops") or {}).get("wikibase_item"))
    if qid:
        try:
            wd_url = "https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode({
                "action": "wbgetentities", "ids": qid, "props": "labels",
                "languages": "zh-tw|zh-hant|zh|zh-hk", "format": "json",
            })
            req = urllib.request.Request(wd_url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                ent = json.loads(resp.read().decode("utf-8", "replace"))
            labels = (((ent.get("entities") or {}).get(qid) or {}).get("labels") or {})
            for lang in ("zh-tw", "zh-hant", "zh", "zh-hk"):
                if as_dict(labels.get(lang)).get("value"):
                    zh = labels[lang]["value"]
                    break
        except Exception:
            pass
    label = zh_label(zh)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps({"zh": label}, ensure_ascii=False), encoding="utf-8")
    return label


class Names:
    def __init__(self):
        catalog = load_json(DATA / "team-names.json")["nhl"]
        self.teams = {k: v["taiwan"] for k, v in catalog.items()}
        extra = {}
        path = DATA / "hockey-v2-names.json"
        if path.exists():
            extra = load_json(path).get("players") or {}
        repo = load_json(DATA / "player-names.json").get("nhl") or {}
        self.players = {}
        for team_map in repo.values():
            self.players.update(team_map)
        self.players.update(extra)
        self.norm = {fold(k): v for k, v in self.players.items()}

    def team(self, key: str) -> str:
        name = self.teams.get(canon(key) or "")
        if not name:
            raise RuntimeError(f"NHL 北美冰球隊名尚未有中文譯名：{key}")
        return name

    def player(self, english: str) -> str:
        english = (english or "").strip()
        if not english:
            return "未列名球員"
        hit = self.players.get(english) or self.norm.get(fold(english))
        if hit and not has_latin(hit):
            return hit
        # Runtime stays catalog-only. Missing names use the readable mapper below,
        # never a letter-by-letter fallback.
        parts = [p for p in re.split(r"\s+", english.replace(".", " ")) if p]
        merged = []
        buf = ""
        for part in parts:
            if len(part) == 1 and part.isalpha():
                buf += part
                continue
            if buf:
                merged.append(buf)
                buf = ""
            merged.append(part)
        if buf:
            merged.append(buf)
        parts = merged
        if len(parts) >= 2:
            first = FIRST.get(fold(parts[0])) or phonetic(parts[0])
            last = LAST.get(fold(parts[-1])) or phonetic(parts[-1])
            name = f"{first}·{last}"
        else:
            name = LAST.get(fold(english)) or FIRST.get(fold(english)) or phonetic(english)
        name = collapse_zh(re.sub(r"[A-Za-z]", "", name))
        return name or "未列名球員"


NAMES = None


def names() -> Names:
    global NAMES
    if NAMES is None:
        NAMES = Names()
    return NAMES


def local_date(iso: str, zone: str | None) -> str:
    dt = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    try:
        tz = ZoneInfo(zone) if zone else TW
    except Exception:
        tz = TW
    return dt.astimezone(tz).strftime("%Y-%m-%d")


def slash_date(iso_or_day: str) -> str:
    text = iso_or_day.replace("-", "/")
    if "T" in iso_or_day or " " in iso_or_day:
        return tw_dt(iso_or_day).strftime("%Y/%m/%d")
    return text[:10]


def parse_pair(text) -> tuple[int, int] | None:
    if text in (None, ""):
        return None
    raw = str(text)
    if "/" not in raw:
        return None
    left, right = raw.split("/", 1)
    try:
        return int(float(left)), int(float(right))
    except ValueError:
        return None


def finish_key(value) -> str:
    text = str(value or "regulation")
    if text in ("OT", "overtime"):
        return "overtime"
    if text in ("SO", "shootout"):
        return "shootout"
    return "regulation"


def regulation_score(score, finish) -> list[int]:
    away, home = int(score[0]), int(score[1])
    if finish_key(finish) == "regulation":
        return [away, home]
    low = min(away, home)
    return [low, low]


def load_repo_history() -> dict:
    path = DATA / "hockey-history.json"
    if not path.exists():
        return {}
    payload = load_json(path)
    return {int(row["id"]): row for row in payload.get("games") or []}


def load_repo_standings() -> dict:
    path = DATA / "hockey.json"
    out = {}
    if path.exists():
        for row in ((load_json(path).get("standings") or {}).get("value") or []):
            key = (row.get("team") or {}).get("key")
            if key:
                out[key] = row
    return out


def nhl_standings() -> dict:
    payload = fetch_json(NHL + "standings/now", CACHE / "nhl" / "standings-now.json")
    out = {}
    for row in payload.get("standings") or []:
        key = canon((row.get("teamAbbrev") or {}).get("default"))
        if not key:
            continue
        conf = "東區" if str(row.get("conferenceAbbrev") or "").startswith("E") else "西區"
        out[key] = {
            "key": key,
            "conference": conf,
            "rank": int(row.get("conferenceSequence") or 0),
            "played": int(row.get("gamesPlayed") or 0),
            "wins": int(row.get("wins") or 0),
            "losses": int(row.get("losses") or 0),
            "otLosses": int(row.get("otLosses") or 0),
            "points": int(row.get("points") or 0),
        }
    return out


def collect_nhl_schedule(dates_tw: list[str]) -> list[dict]:
    wanted = set(dates_tw)
    games = []
    seen = set()
    # NHL schedule weeks are Eastern dates; pull a few nearby days so Taiwan midnight games are not missed.
    anchors = []
    for day in dates_tw:
        base = datetime.strptime(day, "%Y/%m/%d").date()
        for delta in (-1, 0, 1):
            anchors.append((base + timedelta(days=delta)).strftime("%Y-%m-%d"))
    for day in ["now", *sorted(set(anchors))]:
        payload = fetch_json(NHL + f"schedule/{day}", CACHE / "nhl" / f"schedule-{day}.json")
        for week in payload.get("gameWeek") or []:
            for game in week.get("games") or []:
                gid = str(game.get("id"))
                if gid in seen:
                    continue
                start = game.get("startTimeUTC")
                if not start:
                    continue
                tw_day = tw_dt(start).strftime("%Y/%m/%d")
                if tw_day not in wanted:
                    continue
                state = game.get("gameState")
                if game.get("gameScheduleState") == "PPD" or state in ("PPD", "CANC"):
                    continue
                away = canon((game.get("awayTeam") or {}).get("abbrev"))
                home = canon((game.get("homeTeam") or {}).get("abbrev"))
                if not away or not home:
                    continue
                seen.add(gid)
                games.append({
                    "id": gid,
                    "leagueId": "nhl",
                    "start": start,
                    "away": away,
                    "home": home,
                    "state": state,
                    "awayScore": (game.get("awayTeam") or {}).get("score"),
                    "homeScore": (game.get("homeTeam") or {}).get("score"),
                    "period": (game.get("periodDescriptor") or {}).get("number"),
                    "clock": (game.get("clock") or {}).get("timeRemaining"),
                    "finish": FINISH_ZH[finish_key((game.get("gameOutcome") or {}).get("lastPeriodType"))] if state in ("OFF", "FINAL") else "",
                    "season": game.get("season"),
                    "gameType": game.get("gameType"),
                    "venue": ((game.get("venue") or {}).get("default")),
                    "zone": game.get("venueTimezone"),
                    "status": "已結束" if state in ("OFF", "FINAL") else ("進行中" if state in ("LIVE", "CRIT") else "未開賽"),
                })
    games.sort(key=lambda row: row["start"])
    return games


def espn_other_league(path: str, dates_tw: list[str]) -> list[dict]:
    wanted = set(dates_tw)
    found = []
    days = []
    for day in dates_tw:
        base = datetime.strptime(day, "%Y/%m/%d").date()
        for delta in (-1, 0, 1):
            days.append((base + timedelta(days=delta)).strftime("%Y%m%d"))
    for day in sorted(set(days)):
        try:
            payload = fetch_json(
                f"https://site.api.espn.com/apis/site/v2/sports/{path}/scoreboard?dates={day}",
                CACHE / "espn" / f"{path.replace('/', '-')}-{day}.json",
            )
        except HardStop:
            raise
        except Exception:
            continue
        for event in payload.get("events") or []:
            start = event.get("date")
            if not start:
                continue
            if tw_dt(start).strftime("%Y/%m/%d") not in wanted:
                continue
            found.append({"id": str(event.get("id")), "start": start, "name": event.get("name")})
    return found


def club_schedule(team: str, season: str) -> list[dict]:
    payload = fetch_json(
        NHL + f"club-schedule-season/{nhl_abbr(team)}/{season}",
        CACHE / "nhl" / f"club-{team}-{season}.json",
    )
    return payload.get("games") or []


def compact_game(gid: str, allow_final_cache: bool = True) -> dict:
    final_path = FINAL_CACHE / f"g-{gid}.json"
    if allow_final_cache and final_path.exists() and final_path.stat().st_size > 20:
        try:
            cached = json.loads(final_path.read_text(encoding="utf-8"))
            if cached.get("v") == 3 and cached.get("final"):
                return cached
        except Exception:
            pass
    landing = fetch_json(NHL + f"gamecenter/{gid}/landing", CACHE / "nhl" / f"landing-{gid}.json")
    rail = fetch_json(NHL + f"gamecenter/{gid}/right-rail", CACHE / "nhl" / f"rail-{gid}.json")
    try:
        box = fetch_json(NHL + f"gamecenter/{gid}/boxscore", CACHE / "nhl" / f"box-{gid}.json")
    except Exception:
        box = None
    compact = extract_compact_game(landing, rail, box, canon)
    if compact.get("final"):
        FINAL_CACHE.mkdir(parents=True, exist_ok=True)
        tmp = final_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(compact, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        tmp.replace(final_path)
    return compact


def game_details(gid: str) -> dict:
    return compact_game(gid, allow_final_cache=True)


def club_stats(team: str) -> dict:
    return fetch_json(NHL + f"club-stats/{nhl_abbr(team)}/now", CACHE / "nhl" / f"club-stats-{team}.json")


def club_roster(team: str) -> dict[int, dict]:
    try:
        payload = fetch_json(NHL + f"roster/{nhl_abbr(team)}/current", CACHE / "nhl" / f"roster-{team}.json")
    except Exception:
        return {}
    out: dict[int, dict] = {}
    for grp, default_pos in (("forwards", "F"), ("defensemen", "D"), ("goalies", "G")):
        for p in payload.get(grp) or []:
            pid = p.get("id")
            if pid is None:
                continue
            eng = f"{(p.get('firstName') or {}).get('default', '')} {(p.get('lastName') or {}).get('default', '')}".strip()
            pos = p.get("positionCode") or default_pos
            out[int(pid)] = {"id": int(pid), "english": eng, "pos": pos, "posZh": POS_ZH.get(pos, "前鋒")}
    return out


def player_log(pid: int, season: str = "20262027") -> list[dict]:
    if season != "20262027":
        fdest = FINAL_CACHE / f"plog-{pid}-{season}.json"
        if fdest.exists() and fdest.stat().st_size > 2:
            try:
                return json.loads(fdest.read_text(encoding="utf-8"))
            except Exception:
                pass
        try:
            payload = fetch_json(NHL + f"player/{pid}/game-log/{season}/2", CACHE / "nhl" / f"player-{pid}-{season}.json")
            rows = payload.get("gameLog") or []
        except Exception:
            rows = []
        FINAL_CACHE.mkdir(parents=True, exist_ok=True)
        fdest.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return rows
    try:
        payload = fetch_json(
            NHL + f"player/{pid}/game-log/{season}/2",
            CACHE / "nhl" / f"player-{pid}-{season}.json",
        )
        return payload.get("gameLog") or []
    except Exception:
        return []


def espn_injuries() -> dict:
    payload = fetch_json(ESPN_NHL + "injuries", CACHE / "espn" / "nhl-injuries.json")
    catalog = load_json(DATA / "team-names.json")["nhl"]
    english_to_key = {fold(v["english"]): k for k, v in catalog.items()}
    out = {}
    for team in payload.get("injuries") or []:
        key = english_to_key.get(fold(team.get("displayName") or ""))
        if not key:
            continue
        rows = []
        for item in team.get("injuries") or []:
            status = STATUS_ZH.get(item.get("status") or "")
            if not status:
                continue
            athlete = ((item.get("athlete") or {}).get("displayName")) or ""
            part = PART_ZH.get(((item.get("details") or {}).get("type")) or "", "未公開")
            rows.append({"name": names().player(athlete), "english": athlete, "status": status, "part": part})
        out[key] = rows
    return out


def _fmt_favored_spread(home_line: float | None, away_name: str, home_name: str) -> str:
    if home_line is None:
        return ""
    if home_line < 0:
        return f"{home_name}讓 {abs(home_line):g} 球"
    if home_line > 0:
        return f"{away_name}讓 {abs(home_line):g} 球"
    return "讓球平手"


def _parse_float(val) -> float | None:
    if val is None:
        return None
    try:
        return float(str(val).replace("+", "").replace("o", "").replace("u", ""))
    except (TypeError, ValueError):
        return None


def espn_odds_for(dates_tw: list[str]) -> tuple[dict, dict, dict]:
    out_text = {}
    out_move = {}
    out_neutral = {}
    days = []
    for day in dates_tw:
        base = datetime.strptime(day, "%Y/%m/%d").date()
        for delta in (-1, 0, 1):
            days.append((base + timedelta(days=delta)).strftime("%Y%m%d"))
    for day in sorted(set(days)):
        try:
            payload = fetch_json(ESPN_NHL + f"scoreboard?dates={day}", CACHE / "espn" / f"nhl-scoreboard-{day}.json")
        except HardStop:
            raise
        except Exception:
            continue
        for event in payload.get("events") or []:
            comp = (event.get("competitions") or [{}])[0]
            teams = {c.get("homeAway"): canon(((c.get("team") or {}).get("abbreviation"))) for c in comp.get("competitors") or []}
            away_k, home_k = teams.get("away"), teams.get("home")
            if not away_k or not home_k:
                continue
            key = (away_k, home_k, tw_dt(event.get("date")).strftime("%Y/%m/%d"))
            if comp.get("neutralSite"):
                out_neutral[key] = True
            odds = (comp.get("odds") or [None])[0] or {}
            ps_home = (odds.get("pointSpread") or {}).get("home") or {}
            tot_over = (odds.get("total") or {}).get("over") or {}
            open_line = _parse_float((ps_home.get("open") or {}).get("line"))
            close_line = _parse_float((ps_home.get("close") or {}).get("line"))
            open_ou = _parse_float((tot_over.get("open") or {}).get("line"))
            close_ou = _parse_float(odds.get("overUnder")) or _parse_float((tot_over.get("close") or {}).get("line"))
            if close_line is None and close_ou is None:
                continue
            away_name = names().team(away_k)
            home_name = names().team(home_k)
            text_parts = []
            sp_text = _fmt_favored_spread(close_line, away_name, home_name)
            if sp_text:
                text_parts.append(sp_text)
            if close_ou is not None:
                text_parts.append(f"大小 {close_ou:g} 球")
            if text_parts:
                out_text[key] = "　".join(text_parts)
            open_parts = []
            if open_line is not None:
                open_parts.append(_fmt_favored_spread(open_line, away_name, home_name))
            if open_ou is not None:
                open_parts.append(f"大小 {open_ou:g} 球")
            if open_parts:
                out_move[key] = {
                    "openText": "　".join(open_parts),
                    "closeText": "　".join(text_parts),
                    "changed": (open_line != close_line) or (open_ou != close_ou),
                }
    return out_text, out_move, out_neutral


def enrich_game(raw: dict, history: dict, compact_by_id: dict | None = None) -> dict | None:
    gid = int(raw["id"] if isinstance(raw.get("id"), int) or str(raw.get("id")).isdigit() else 0)
    if not gid:
        return None
    hist = history.get(gid) or {}
    c = (compact_by_id or {}).get(gid) or compact_game(str(gid), allow_final_cache=True)
    if compact_by_id is not None:
        compact_by_id[gid] = c
    away = c.get("away") or canon((raw.get("awayTeam") or {}).get("abbrev"))
    home = c.get("home") or canon((raw.get("homeTeam") or {}).get("abbrev"))
    if not away or not home:
        return None
    score = hist.get("score")
    if not score:
        try:
            score = [int(c.get("awayScore")), int(c.get("homeScore"))]
        except (TypeError, ValueError):
            return None
    finish = finish_key(hist.get("finish") or c.get("lastPeriodType"))
    regulation = hist.get("regulation") or regulation_score(score, finish)
    periods = hist.get("periods") or c.get("periods")

    en_for = {away: 0, home: 0}
    ev5_for = {away: 0, home: 0}
    sh_for = {away: 0, home: 0}
    pp5v3_for = {away: 0, home: 0}
    first10 = {away: 0, home: 0}
    last5m = {away: 0, home: 0}
    first_side = None
    running = {away: 0, home: 0}
    ever_led = {away: False, home: False}
    ever_trailed = {away: False, home: False}
    tied_after_trailing = {away: False, home: False}

    for g in c.get("scoring") or []:
        t = g.get("team")
        if t not in (away, home):
            continue
        other = home if t == away else away
        pt = g.get("pt") or "REG"
        if pt == "REG":
            if first_side is None:
                first_side = t
            if g.get("en"):
                en_for[t] += 1
            sit = g.get("sit") or ""
            if sit == "1551":
                ev5_for[t] += 1
            if g.get("str") == "sh":
                sh_for[t] += 1
            if (t == away and sit == "1531") or (t == home and sit == "1351"):
                pp5v3_for[t] += 1
            sec = g.get("sec")
            if g.get("p") == 1 and sec is not None and sec < 600:
                first10[t] += 1
            if g.get("p") == 3 and sec is not None and sec >= 900:
                last5m[t] += 1
        if pt in ("REG", "OT"):
            running[t] += 1
            if running[t] > running[other]:
                ever_led[t] = True
                ever_trailed[other] = True
            elif running[t] == running[other]:
                if ever_trailed[t]:
                    tied_after_trailing[t] = True
                if ever_trailed[other]:
                    tied_after_trailing[other] = True

    tstats = c.get("tstats") or {}
    shots = tstats.get("sog") or [None, None]
    pp_raw = tstats.get("powerPlay") or [None, None]
    pp = [parse_pair(pp_raw[0]), parse_pair(pp_raw[1])]
    if as_dict(hist.get("stats")).get("shots") and None in shots:
        shots = hist["stats"]["shots"]
    fo_raw = tstats.get("faceoffWinningPctg") or [None, None]
    fo = [round(float(x) * 100, 1) if x is not None and float(x) <= 1.0 else (round(float(x), 1) if x is not None else None) for x in fo_raw]
    hits = tstats.get("hits") or [None, None]
    blocked = tstats.get("blockedShots") or [None, None]
    p_cnt = (c.get("penalties") or {}).get("count") or {}
    p_min = (c.get("penalties") or {}).get("min") or {}
    start = hist.get("start") or c.get("start") or raw.get("startTimeUTC")
    zone = hist.get("zone") or c.get("zone") or raw.get("venueTimezone")
    return {
        "id": gid,
        "start": start,
        "teams": [away, home],
        "score": [int(score[0]), int(score[1])],
        "finish": finish,
        "regulation": [int(regulation[0]), int(regulation[1])],
        "periods": periods,
        "zone": zone,
        "utcOffset": c.get("utcOffset"),
        "otDurationSec": c.get("otDurationSec"),
        "first": first_side,
        "en": en_for,
        "ev5": ev5_for,
        "sh": sh_for,
        "pp5v3": pp5v3_for,
        "first10": first10,
        "last5m": last5m,
        "everLed": ever_led,
        "everTrailed": ever_trailed,
        "tiedAfterTrailing": tied_after_trailing,
        "shots": shots,
        "shotsByPeriod": c.get("shotsByPeriod"),
        "pp": pp,
        "faceoffPct": fo,
        "hits": hits,
        "blocked": blocked,
        "penCount": [p_cnt.get("away"), p_cnt.get("home")],
        "penMin": [p_min.get("away"), p_min.get("home")],
        "lines": hist.get("lines"),
        "localDate": local_date(start, zone) if start else None,
        "taiwanDate": tw_dt(start).strftime("%Y/%m/%d") if start else None,
    }


def team_view(game: dict, key: str) -> dict:
    idx = game["teams"].index(key)
    opp_idx = 1 - idx
    opp_k = game["teams"][opp_idx]
    rec = game["regulation"]
    fin = game["score"]
    periods = game.get("periods") or [[0, 0], [0, 0], [0, 0]]
    shots = game.get("shots") or [None, None]
    pp = game.get("pp") or [None, None]
    first = game.get("first")
    sbp = game.get("shotsByPeriod")
    side_str = "home" if idx == 1 else "away"
    opp_str = "away" if idx == 1 else "home"
    fo = game.get("faceoffPct") or [None, None]
    hits = game.get("hits") or [None, None]
    blocked = game.get("blocked") or [None, None]
    pc = game.get("penCount") or [None, None]
    pm = game.get("penMin") or [None, None]
    return {
        "id": game["id"],
        "start": game["start"],
        "home": idx == 1,
        "opp": opp_k,
        "gf": rec[idx],
        "ga": rec[opp_idx],
        "fgf": fin[idx],
        "fga": fin[opp_idx],
        "finish": game["finish"],
        "p1gf": periods[0][idx],
        "p1ga": periods[0][opp_idx],
        "p2gf": periods[1][idx],
        "p2ga": periods[1][opp_idx],
        "p3gf": periods[2][idx],
        "p3ga": periods[2][opp_idx],
        "sogFor": shots[idx],
        "sogAgainst": shots[opp_idx],
        "sbpFor": sbp.get(side_str) if sbp else None,
        "sbpAgainst": sbp.get(opp_str) if sbp else None,
        "pp": pp[idx],
        "pk": pp[opp_idx],
        "enFor": (game.get("en") or {}).get(key, 0),
        "enAgainst": (game.get("en") or {}).get(opp_k, 0),
        "ev5v5Gf": (game.get("ev5") or {}).get(key, 0),
        "ev5v5Ga": (game.get("ev5") or {}).get(opp_k, 0),
        "shGf": (game.get("sh") or {}).get(key, 0),
        "shGa": (game.get("sh") or {}).get(opp_k, 0),
        "pp5v3Gf": (game.get("pp5v3") or {}).get(key, 0),
        "pk3v5Ga": (game.get("pp5v3") or {}).get(opp_k, 0),
        "first10Gf": (game.get("first10") or {}).get(key, 0),
        "first10Ga": (game.get("first10") or {}).get(opp_k, 0),
        "last5MinGf": (game.get("last5m") or {}).get(key, 0),
        "last5MinGa": (game.get("last5m") or {}).get(opp_k, 0),
        "everLed": bool((game.get("everLed") or {}).get(key)),
        "everTrailed": bool((game.get("everTrailed") or {}).get(key)),
        "tiedAfterTrailing": bool((game.get("tiedAfterTrailing") or {}).get(key)),
        "faceoffPct": fo[idx],
        "hits": hits[idx],
        "blocked": blocked[idx],
        "penTaken": pc[idx],
        "penDrawn": pc[opp_idx],
        "pimFor": pm[idx],
        "pimOpp": pm[opp_idx],
        "scoredFirst": None if first is None else first == key,
        "localDate": game.get("localDate"),
        "taiwanDate": game.get("taiwanDate"),
        "lines": game.get("lines"),
        "zone": game.get("zone"),
        "utcOffset": game.get("utcOffset"),
        "otDurationSec": game.get("otDurationSec"),
    }


def pack_rows(rows: list[dict]) -> dict:
    played = len(rows)
    wins = sum(1 for g in rows if g["gf"] > g["ga"])
    draws = sum(1 for g in rows if g["gf"] == g["ga"])
    losses = sum(1 for g in rows if g["gf"] < g["ga"])
    final_wins = sum(1 for g in rows if g["fgf"] > g["fga"])
    final_losses = sum(1 for g in rows if g["fgf"] < g["fga"])
    sog_for = [g["sogFor"] for g in rows if g["sogFor"] is not None]
    sog_against = [g["sogAgainst"] for g in rows if g["sogAgainst"] is not None]
    gf = sum(g["gf"] for g in rows)
    sog = sum(sog_for) if sog_for else 0
    pp_goals = sum((g["pp"] or (0, 0))[0] for g in rows if g.get("pp"))
    pp_opp = sum((g["pp"] or (0, 0))[1] for g in rows if g.get("pp"))
    pk_opp_goals = sum((g["pk"] or (0, 0))[0] for g in rows if g.get("pk"))
    pk_opp = sum((g["pk"] or (0, 0))[1] for g in rows if g.get("pk"))
    first_count = sum(1 for g in rows if g["scoredFirst"] is True)
    first_wins = sum(1 for g in rows if g["scoredFirst"] is True and g["fgf"] > g["fga"])
    scores = {}
    win_margins = {}
    loss_margins = {}
    for g in rows:
        label = f"{g['gf']} 比 {g['ga']}"
        scores[label] = scores.get(label, 0) + 1
        margin = g["gf"] - g["ga"]
        if margin > 0:
            win_margins[str(margin)] = win_margins.get(str(margin), 0) + 1
        elif margin < 0:
            loss_margins[str(-margin)] = loss_margins.get(str(-margin), 0) + 1
    return {
        "played": played,
        "record": record_text(wins, draws, losses),
        "avgFor": rnd(mean([g["gf"] for g in rows]), 2) or 0,
        "avgAgainst": rnd(mean([g["ga"] for g in rows]), 2) or 0,
        "sogFor": rnd(mean(sog_for), 2) if sog_for else None,
        "sogAgainst": rnd(mean(sog_against), 2) if sog_against else None,
        "shotPct": rnd(100 * gf / sog, 1) if sog else None,
        "enFor": sum(g["enFor"] for g in rows),
        "enAgainst": sum(g["enAgainst"] for g in rows),
        "ppGoals": pp_goals,
        "ppOpp": pp_opp,
        "ppPct": rnd(100 * pp_goals / pp_opp, 1) if pp_opp else None,
        "ppPerGame": rnd(pp_opp / played, 2) if played else None,
        "pkPct": rnd(100 * (pk_opp - pk_opp_goals) / pk_opp, 1) if pk_opp else None,
        "pkOpp": pk_opp,
        "pkStopped": pk_opp - pk_opp_goals,
        "pkPerGame": rnd(pk_opp / played, 2) if played else None,
        "firstCount": first_count,
        "firstWinPct": rnd(100 * first_wins / first_count, 1) if first_count else None,
        "periodAvgFor": [rnd(mean([g[f"p{i}gf"] for g in rows]), 2) or 0 for i in (1, 2, 3)],
        "periodAvgAgainst": [rnd(mean([g[f"p{i}ga"] for g in rows]), 2) or 0 for i in (1, 2, 3)],
        "scores": scores,
        "winMargins": win_margins,
        "lossMargins": loss_margins,
        "ties": draws,
        "finalWins": final_wins,
        "finalLosses": final_losses,
        "otGames": sum(1 for g in rows if g["finish"] == "overtime"),
        "soGames": sum(1 for g in rows if g["finish"] == "shootout"),
        "otSoGames": sum(1 for g in rows if g["finish"] != "regulation"),
        "finalRecord": final_record_text(final_wins, final_losses),
        "blankFor": sum(1 for g in rows if g["gf"] == 0),
        "blankAgainst": sum(1 for g in rows if g["ga"] == 0),
        "bothScored": sum(1 for g in rows if g["gf"] > 0 and g["ga"] > 0),
        "p1Wins": sum(1 for g in rows if g["p1gf"] > g["p1ga"]),
        "p1Draws": sum(1 for g in rows if g["p1gf"] == g["p1ga"]),
        "p1Losses": sum(1 for g in rows if g["p1gf"] < g["p1ga"]),
        "p1Record": record_text(
            sum(1 for g in rows if g["p1gf"] > g["p1ga"]),
            sum(1 for g in rows if g["p1gf"] == g["p1ga"]),
            sum(1 for g in rows if g["p1gf"] < g["p1ga"]),
        ),
        **compute_extended_pack(rows),
        "scoredFirst": sum(1 for g in rows if g["scoredFirst"] is True),
        "concededFirst": sum(1 for g in rows if g["scoredFirst"] is False),
        "noGoalGames": sum(1 for g in rows if g["scoredFirst"] is None),
        "marginBuckets": {
            "winBy2Plus": sum(1 for g in rows if g["gf"] - g["ga"] >= 2),
            "winBy1": sum(1 for g in rows if g["gf"] - g["ga"] == 1),
            "draw": draws,
            "lossBy1": sum(1 for g in rows if g["ga"] - g["gf"] == 1),
            "lossBy2Plus": sum(1 for g in rows if g["ga"] - g["gf"] >= 2),
        },
    }


def form_row(row: dict) -> dict:
    extra = ""
    if row["finish"] != "regulation":
        extra = f"{FINISH_ZH[row['finish']]}，終場 {row['fgf']} 比 {row['fga']}"
    result = "勝" if row["gf"] > row["ga"] else ("敗" if row["gf"] < row["ga"] else "和")
    return {
        "date": (row.get("localDate") or "").replace("-", "/"),
        "taiwanDate": row.get("taiwanDate"),
        "side": "主" if row["home"] else "客",
        "opp": names().team(row["opp"]),
        "gf": row["gf"],
        "ga": row["ga"],
        "result": result,
        "finish": FINISH_ZH[row["finish"]],
        "extra": extra,
        "finalGf": row["fgf"],
        "finalGa": row["fga"],
    }


def settle_spread(team_score, opp_score, team_line) -> str:
    diff = team_score + team_line - opp_score
    if diff > 0:
        return "過"
    if diff < 0:
        return "倒"
    return "走"


def settle_total(total, line) -> str:
    if total > line:
        return "開大"
    if total < line:
        return "開小"
    return "走"


def odds_pack(rows: list[dict], key: str) -> dict:
    lined = []
    for row in rows:
        markets = (((row.get("lines") or {}).get("international") or {}).get("regulation") or {}).get("markets") or {}
        spread = markets.get("spread") or {}
        total = markets.get("total") or {}
        if spread.get("line") is None or total.get("line") is None:
            continue
        home_line = float(spread["line"])
        team_line = home_line if row["home"] else -home_line
        total_line = float(total["line"])
        lined.append((row, team_line, total_line))
    sample = lined[-10:]
    out_rows = []
    overs = unders = t_push = hits = misses = s_push = 0
    fav_c = fav_l = fav_p = dog_c = dog_l = dog_p = 0
    for row, team_line, total_line in lined:
        sr = settle_spread(row["fgf"], row["fga"], team_line)
        if team_line < 0:
            if sr == "過": fav_c += 1
            elif sr == "倒": fav_l += 1
            else: fav_p += 1
        elif team_line > 0:
            if sr == "過": dog_c += 1
            elif sr == "倒": dog_l += 1
            else: dog_p += 1
    for row, team_line, total_line in sample:
        spread_result = settle_spread(row["fgf"], row["fga"], team_line)
        total_result = settle_total(row["fgf"] + row["fga"], total_line)
        if spread_result == "過": hits += 1
        elif spread_result == "倒": misses += 1
        else: s_push += 1
        if total_result == "開大": overs += 1
        elif total_result == "開小": unders += 1
        else: t_push += 1
        tname = names().team(key)
        oname = names().team(row["opp"])
        if team_line < 0:
            spread_text = f"{tname}讓 {abs(team_line):g} 球"
        elif team_line > 0:
            spread_text = f"{oname}讓 {abs(team_line):g} 球"
        else:
            spread_text = "讓球平手"
        out_rows.append({
            "date": (row.get("localDate") or "").replace("-", "/"),
            "side": "主" if row["home"] else "客",
            "opp": oname,
            "score": f"{row['fgf']} 比 {row['fga']}",
            "reg": f"{row['gf']} 比 {row['ga']}",
            "finish": FINISH_ZH[row["finish"]],
            "spreadText": spread_text,
            "spreadResult": spread_result,
            "totalText": f"大小 {total_line:g} 球",
            "totalResult": total_result,
        })
    n = len(out_rows)
    ats_txt = (f"{hits} 過 {misses} 倒 {s_push} 走" if s_push else f"{hits} 過 {misses} 倒") if n else "近況國際盤不足，不寫過倒次數"
    tot_txt = (f"{overs} 開大 {unders} 開小 {t_push} 走" if t_push else f"{overs} 開大 {unders} 開小") if n else "近況大小盤不足"
    fav_n = fav_c + fav_l + fav_p
    dog_n = dog_c + dog_l + dog_p
    return {
        "text": ats_txt,
        "totalText": tot_txt,
        "spreadPush": s_push,
        "totalPush": t_push,
        "asFavorite": {
            "games": fav_n,
            "text": (f"{fav_c} 過 {fav_l} 倒 {fav_p} 走" if fav_p else f"{fav_c} 過 {fav_l} 倒") if fav_n else "",
        },
        "asUnderdog": {
            "games": dog_n,
            "text": (f"{dog_c} 過 {dog_l} 倒 {dog_p} 走" if dog_p else f"{dog_c} 過 {dog_l} 倒") if dog_n else "",
        },
        "rows": out_rows,
    }


def goalie_pack(team: str) -> tuple[list[dict], list[dict]]:
    stats = club_stats(team)
    goalies = sorted(stats.get("goalies") or [], key=lambda g: (-int(g.get("gamesStarted") or 0), -int(g.get("gamesPlayed") or 0)))
    packed = []
    for idx, row in enumerate(goalies):
        english = f"{(row.get('firstName') or {}).get('default', '')} {(row.get('lastName') or {}).get('default', '')}".strip()
        log = player_log(int(row["playerId"]))
        recent = log[:5]
        recent_sa = sum(int(x.get("shotsAgainst") or 0) for x in recent)
        recent_ga = sum(int(x.get("goalsAgainst") or 0) for x in recent)
        sa_tot = int(row.get("shotsAgainst") or 0)
        sv_tot = int(row.get("saves") or 0)
        ga_tot = int(row.get("goalsAgainst") or max(sa_tot - sv_tot, 0))
        packed.append({
            "playerId": int(row["playerId"]),
            "name": names().player(english),
            "role": "主力" if idx == 0 else ("替補" if idx == 1 else "其他"),
            "gp": int(row.get("gamesPlayed") or 0),
            "gs": int(row.get("gamesStarted") or 0),
            "sa": sa_tot,
            "saves": sv_tot,
            "ga": ga_tot,
            "sv": rnd(100 * float(row.get("savePercentage") or 0), 1),
            "gaa": rnd(row.get("goalsAgainstAverage") or 0, 2),
            "shutouts": int(row.get("shutouts") or 0),
            "record": f"{int(row.get('wins') or 0)} 勝 {int(row.get('losses') or 0)} 敗 {int(row.get('overtimeLosses') or 0)} 延長敗",
            "recentPlayed": len(recent),
            "recentSv": rnd(100 * (recent_sa - recent_ga) / recent_sa, 1) if recent_sa else None,
            "recentGaa": rnd(recent_ga / len(recent), 2) if recent else None,
            "recentShutouts": sum(int(x.get("shutouts") or 0) for x in recent),
            "recentRows": [{
                "date": str(x.get("gameDate") or "").replace("-", "/"),
                "opp": names().team(canon(x.get("opponentAbbrev")) or ""),
                "side": "主" if x.get("homeRoadFlag") == "H" else "客",
                "ga": int(x.get("goalsAgainst") or 0),
                "sa": int(x.get("shotsAgainst") or 0),
                "sv": rnd(100 * float(x.get("savePctg") or 0), 1),
            } for x in recent],
        })
    while len(packed) < 2:
        packed.append({
            "name": "未列名守門員", "role": "替補" if packed else "主力", "gp": 0, "gs": 0,
            "sv": None, "gaa": None, "shutouts": 0, "record": "0 勝 0 敗 0 延長敗",
            "recentPlayed": 0, "recentSv": None, "recentGaa": None, "recentShutouts": 0, "recentRows": [],
        })
    return packed[:2], packed[2:]


def skater_pack(team: str, opp: str = "", team_rows: list[dict] | None = None, compact_by_id: dict | None = None) -> list[dict]:
    stats = club_stats(team)
    assists_map = compute_skater_assists_map(team_rows or [], compact_by_id or {}, team) if team_rows else {}
    rows = sorted(stats.get("skaters") or [], key=lambda s: (-int(s.get("points") or 0), -int(s.get("goals") or 0)))[:6]
    out = []
    for row in rows:
        pid = int(row["playerId"])
        english = f"{(row.get('firstName') or {}).get('default', '')} {(row.get('lastName') or {}).get('default', '')}".strip()
        full_log = player_log(pid)
        log5 = full_log[:5]
        gp = int(row.get("gamesPlayed") or 0)
        sog = int(row.get("shots") or 0)
        avg_toi = format_toi(row.get("avgTimeOnIcePerGame"))
        vs_opp_rows = [x for x in full_log if opp and (x.get("opponentAbbrev") or "").upper() == opp.upper()]
        am = assists_map.get(pid) or {"primary": 0, "secondary": 0}
        out.append({
            "name": names().player(english),
            "pos": POS_ZH.get(row.get("positionCode") or "", ""),
            "gp": gp,
            "g": int(row.get("goals") or 0),
            "a": int(row.get("assists") or 0),
            "p": int(row.get("points") or 0),
            "sog": sog,
            "avgSog": round(sog / gp, 2) if gp else None,
            "avgToi": avg_toi,
            "ppPoints": sum(int(x.get("powerPlayPoints") or 0) for x in full_log),
            "gamesWithGoal": sum(1 for x in full_log if int(x.get("goals") or 0) > 0),
            "gamesWithAssist": sum(1 for x in full_log if int(x.get("assists") or 0) > 0),
            "gamesWithPoint": sum(1 for x in full_log if int(x.get("points") or 0) > 0),
            "multiPointGames": sum(1 for x in full_log if int(x.get("points") or 0) >= 2),
            "sogDist": {
                "ge2": sum(1 for x in full_log if int(x.get("shots") or 0) >= 2),
                "ge3": sum(1 for x in full_log if int(x.get("shots") or 0) >= 3),
                "ge4": sum(1 for x in full_log if int(x.get("shots") or 0) >= 4),
            },
            "primaryAssists": am["primary"],
            "secondaryAssists": am["secondary"],
            "vsOpp": {
                "gp": len(vs_opp_rows),
                "g": sum(int(x.get("goals") or 0) for x in vs_opp_rows),
                "a": sum(int(x.get("assists") or 0) for x in vs_opp_rows),
                "p": sum(int(x.get("points") or 0) for x in vs_opp_rows),
                "sog": sum(int(x.get("shots") or 0) for x in vs_opp_rows),
            } if vs_opp_rows else None,
            "last5": {
                "played": len(log5),
                "goals": sum(int(x.get("goals") or 0) for x in log5),
                "assists": sum(int(x.get("assists") or 0) for x in log5),
                "points": sum(int(x.get("points") or 0) for x in log5),
                "sog": sum(int(x.get("shots") or 0) for x in log5),
            },
        })
    return out


def rest_pack(rows: list[dict], upcoming: dict, key: str, side: str, upcoming_utc_offset: str | None = None) -> dict:
    last = rows[-1] if rows else None
    start = upcoming["start"]
    start_dt = tw_dt(start)
    local = local_date(start, upcoming.get("zone"))
    last_local = last.get("localDate") if last else None
    rest_days = 0
    back = False
    hours_since_end = None
    if last_local:
        delta = (datetime.strptime(local, "%Y-%m-%d") - datetime.strptime(last_local, "%Y-%m-%d")).days
        rest_days = max(delta - 1, 0)
        back = delta == 1
    if last and last.get("start"):
        est_end = tw_dt(last["start"]) + timedelta(hours=2.5)
        hours_since_end = max(0, int(round((start_dt - est_end).total_seconds() / 3600.0)))
    games_last4 = sum(1 for row in rows if tw_dt(row["start"]) >= start_dt - timedelta(days=4))
    games_last6 = sum(1 for row in rows if tw_dt(row["start"]) >= start_dt - timedelta(days=6))
    games_last7 = sum(1 for row in rows if tw_dt(row["start"]) >= start_dt - timedelta(days=7))
    road = 0
    home_streak = 0
    road_cities: list[str] = []
    if side == "away":
        road = 1
        trip_rows = []
        for row in reversed(rows):
            if row["home"]:
                break
            road += 1
            trip_rows.append(row)
        for tr in reversed(trip_rows):
            c_name = VENUES.get(tr["opp"], ("", ""))[0]
            if c_name:
                road_cities.append(c_name)
        cur_c = VENUES.get(upcoming["home"], ("", ""))[0]
        if cur_c:
            road_cities.append(cur_c)
    else:
        home_streak = 1
        for row in reversed(rows):
            if not row["home"]:
                break
            home_streak += 1
    prev_road_len = 0
    if side == "home":
        for row in reversed(rows):
            if row["home"]:
                break
            prev_road_len += 1
    first_home_after_road = (side == "home" and prev_road_len >= 3)
    city_now = VENUES.get(upcoming["home"], ("本場城市", ""))[0]
    if last:
        last_venue_team = key if last["home"] else last["opp"]
        last_city = VENUES.get(last_venue_team, ("上一場城市", ""))[0]
        last_side = "主" if last["home"] else "客"
        venue_changed = last_venue_team != upcoming["home"]
        cur_off = _parse_utc_offset_hours(upcoming_utc_offset)
        last_off = _parse_utc_offset_hours(last.get("utcOffset"))
        tz_diff = None
        tz_text = ""
        if cur_off is not None and last_off is not None:
            tz_diff = int(round(cur_off - last_off))
            tz_text = "同時區" if tz_diff == 0 else f"時區差 {'+' if tz_diff > 0 else ''}{tz_diff} 小時"
        ot_sec = last.get("otDurationSec")
        ot_text = ""
        if last["finish"] == "so":
            ot_text = "打滿 5 分鐘延長後進入射門決勝"
        elif last["finish"] == "ot" and ot_sec:
            ot_text = f"延長賽打了 {ot_sec // 60} 分 {ot_sec % 60:02d} 秒"
        travel = f"本場{'客場' if side == 'away' else '主場'}（{city_now}），上一場在{last_city}{last_side}場"
        if tz_text and venue_changed:
            travel += f"（{tz_text}）"
        last_result = "勝" if last["gf"] > last["ga"] else ("敗" if last["gf"] < last["ga"] else "和")
        last_final = "勝" if last["fgf"] > last["fga"] else ("敗" if last["fgf"] < last["fga"] else "和")
        return {
            "lastDate": (last.get("localDate") or "").replace("-", "/"),
            "lastTaiwanDate": last.get("taiwanDate"),
            "lastLocalDate": last.get("localDate"),
            "lastSide": last_side,
            "lastOpp": names().team(last["opp"]),
            "lastReg": f"{last['gf']} 比 {last['ga']}",
            "lastFinal": f"{last['fgf']} 比 {last['fga']}",
            "lastFinish": FINISH_ZH[last["finish"]],
            "restDays": rest_days,
            "hoursSinceLastEnd": hours_since_end,
            "backToBack": back,
            "roadStreak": road,
            "homeStreak": home_streak,
            "firstHomeAfterRoadTrip": first_home_after_road,
            "prevRoadTripLen": prev_road_len,
            "roadTripCities": road_cities,
            "venueChanged": venue_changed,
            "tzDiffHours": tz_diff,
            "tzDiffText": tz_text,
            "lastOtDurationText": ot_text,
            "gamesLast4": games_last4,
            "gamesLast6": games_last6,
            "gamesLast7": games_last7,
            "backToBackText": "是連兩天出賽" if back else "不是連兩天出賽",
            "travel": travel,
            "lastGf": last["gf"],
            "lastGa": last["ga"],
            "lastFinalGf": last["fgf"],
            "lastFinalGa": last["fga"],
            "lastResult": last_result,
            "lastFinalResult": last_final,
        }
    return {
        "lastDate": "未提供", "lastTaiwanDate": "未提供", "lastLocalDate": None, "lastSide": "主",
        "lastOpp": "未提供", "lastReg": "未提供", "lastFinal": "未提供", "lastFinish": "正規時間結束",
        "restDays": 0, "backToBack": False, "roadStreak": road, "gamesLast7": 0,
        "backToBackText": "不是連兩天出賽", "travel": f"本場在{city_now}",
        "lastGf": 0, "lastGa": 0, "lastFinalGf": 0, "lastFinalGa": 0, "lastResult": "和", "lastFinalResult": "和",
    }


def h2h_pack(away: str, home: str, current_start: str, history: dict | None = None) -> dict:
    seasons = [("20242025", "前季"), ("20252026", "上季"), ("20262027", "本季")]
    games = []
    for season, label in seasons:
        for raw in club_schedule(away, season):
            if int(raw.get("gameType") or 0) != 2:
                continue
            a = canon((raw.get("awayTeam") or {}).get("abbrev"))
            h = canon((raw.get("homeTeam") or {}).get("abbrev"))
            if {a, h} != {away, home}:
                continue
            if raw.get("gameState") not in ("OFF", "FINAL"):
                continue
            start = raw.get("startTimeUTC")
            if start and start >= current_start:
                continue
            try:
                score = [int((raw.get("awayTeam") or {}).get("score")), int((raw.get("homeTeam") or {}).get("score"))]
            except (TypeError, ValueError):
                continue
            finish = finish_key((raw.get("gameOutcome") or {}).get("lastPeriodType"))
            reg = regulation_score(score, finish)
            winner = names().team(a if score[0] > score[1] else h)
            gid_h = int(raw.get("id") or 0)
            h_row = (history or {}).get(gid_h) or {}
            intl_m = (((h_row.get("lines") or {}).get("international") or {}).get("regulation") or {}).get("markets") or {}
            sp_line = (intl_m.get("spread") or {}).get("line")
            tot_line = (intl_m.get("total") or {}).get("line")
            sp_res = ""
            tot_res = ""
            if sp_line is not None:
                try:
                    hl = float(sp_line)
                    tline = hl if away == h else -hl
                    t_sc = score[1] if away == h else score[0]
                    o_sc = score[0] if away == h else score[1]
                    sp_res = settle_spread(t_sc, o_sc, tline)
                except (TypeError, ValueError):
                    pass
            if tot_line is not None:
                try:
                    tot_res = settle_total(score[0] + score[1], float(tot_line))
                except (TypeError, ValueError):
                    pass
            games.append({
                "season": label,
                "date": str(raw.get("gameDate") or "").replace("-", "/"),
                "taiwanDate": tw_dt(start).strftime("%Y/%m/%d") if start else str(raw.get("gameDate") or "").replace("-", "/"),
                "away": names().team(a),
                "home": names().team(h),
                "regAway": reg[0],
                "regHome": reg[1],
                "finalAway": score[0],
                "finalHome": score[1],
                "finishKey": finish,
                "finish": FINISH_ZH[finish],
                "winner": winner,
                "awaySpreadResult": sp_res,
                "totalResult": tot_res,
                "start": start,
            })
    games.sort(key=lambda row: row.get("start") or "")
    away_name, home_name = names().team(away), names().team(home)
    away_wins = sum(1 for g in games if g["winner"] == away_name)
    home_wins = sum(1 for g in games if g["winner"] == home_name)
    draws = sum(1 for g in games if g["regAway"] == g["regHome"])
    ot_g = sum(1 for g in games if g["finishKey"] in ("ot", "overtime"))
    so_g = sum(1 for g in games if g["finishKey"] in ("so", "shootout"))
    n_g = len(games)
    avg_away_reg = round(sum(g["regAway"] if g["away"] == away_name else g["regHome"] for g in games) / n_g, 2) if n_g else None
    avg_home_reg = round(sum(g["regHome"] if g["home"] == home_name else g["regAway"] for g in games) / n_g, 2) if n_g else None
    avg_tot_reg = round(sum(g["regAway"] + g["regHome"] for g in games) / n_g, 2) if n_g else None
    a_cov = sum(1 for g in games if g["awaySpreadResult"] == "過")
    a_los = sum(1 for g in games if g["awaySpreadResult"] == "倒")
    h_ovr = sum(1 for g in games if g["totalResult"] == "開大")
    h_und = sum(1 for g in games if g["totalResult"] == "開小")
    clean = [{k: v for k, v in g.items() if k not in ("start", "finishKey")} for g in games]
    return {
        "played": len(clean),
        "awayWins": away_wins,
        "homeWins": home_wins,
        "draws": draws,
        "otGames": ot_g,
        "soGames": so_g,
        "avgAwayReg": avg_away_reg,
        "avgHomeReg": avg_home_reg,
        "avgTotalReg": avg_tot_reg,
        "awayAtsText": f"{a_cov} 過 {a_los} 倒" if (a_cov + a_los) else "",
        "totalOuText": f"{h_ovr} 開大 {h_und} 開小" if (h_ovr + h_und) else "",
        "games": clean,
    }


def rank_text(standing: dict | None) -> str:
    if not standing:
        return "排名未提供"
    return f"{standing['conference']}第 {standing['rank']}　{standing['points']} 分"


def team_record_text(standing: dict | None) -> str:
    if not standing:
        return "戰績未提供"
    return f"{standing['wins']} 勝 {standing['losses']} 敗 {standing['otLosses']} 延長敗"


def season_label(season) -> str:
    text = str(season or "20262027")
    if len(text) == 8:
        return f"{text[:4]}-{text[6:]} 球季"
    return "本季"


def enrich_injuries(team: str, raw_rows: list[dict], roster: dict[int, dict]) -> list[dict]:
    stats = club_stats(team)
    sk_by_name = {}
    for s in stats.get("skaters") or []:
        eng = f"{(s.get('firstName') or {}).get('default', '')} {(s.get('lastName') or {}).get('default', '')}".strip()
        sk_by_name[fold(eng)] = s
    g_by_name = {}
    for g in stats.get("goalies") or []:
        eng = f"{(g.get('firstName') or {}).get('default', '')} {(g.get('lastName') or {}).get('default', '')}".strip()
        g_by_name[fold(eng)] = g
    ros_by_name = {fold(v["english"]): v for v in roster.values()}
    out = []
    for item in raw_rows:
        f_eng = fold(item.get("english") or "")
        row = {"name": item["name"], "status": item["status"], "part": item["part"]}
        rinfo = ros_by_name.get(f_eng)
        if rinfo:
            row["pos"] = rinfo["posZh"]
        sk = sk_by_name.get(f_eng)
        gl = g_by_name.get(f_eng)
        if sk:
            pid = int(sk["playerId"])
            row["pos"] = row.get("pos") or POS_ZH.get(sk.get("positionCode") or "", "前鋒")
            row["gp"] = int(sk.get("gamesPlayed") or 0)
            row["g"] = int(sk.get("goals") or 0)
            row["a"] = int(sk.get("assists") or 0)
            row["p"] = int(sk.get("points") or 0)
            row["avgToi"] = format_toi(sk.get("avgTimeOnIcePerGame"))
            log10 = player_log(pid)[:10]
            if log10:
                row["l10"] = {
                    "games": len(log10),
                    "g": sum(int(x.get("goals") or 0) for x in log10),
                    "a": sum(int(x.get("assists") or 0) for x in log10),
                    "sog": sum(int(x.get("shots") or 0) for x in log10),
                }
        elif gl:
            row["pos"] = "守門員"
            row["gp"] = int(gl.get("gamesPlayed") or 0)
            row["sv"] = rnd(100 * float(gl.get("savePercentage") or 0), 1)
            row["gaa"] = rnd(gl.get("goalsAgainstAverage") or 0, 2)
        out.append(row)
    return out


def build_snapshot(
    game: dict,
    team_games: dict,
    standings: dict,
    injuries: dict,
    odds_now: dict,
    ctx: dict | None = None,
) -> dict:
    away, home = game["away"], game["home"]
    away_rows = [team_view(g, away) for g in team_games[away] if g["start"] < game["start"]]
    home_rows = [team_view(g, home) for g in team_games[home] if g["start"] < game["start"]]
    away_rows.sort(key=lambda r: r["start"])
    home_rows.sort(key=lambda r: r["start"])
    a_season, h_season = pack_rows(away_rows), pack_rows(home_rows)
    a_venue = pack_rows([r for r in away_rows if not r["home"]])
    h_venue = pack_rows([r for r in home_rows if r["home"]])
    ctx = ctx or {}
    compact_by_id = ctx.get("compact_by_id") or {}
    pre_game_tier = ctx.get("pre_game_tier") or {}
    current_tiers = ctx.get("current_tiers") or {}
    standings_extra = ctx.get("standings_extra") or {}
    league_avg = ctx.get("league_avg") or {}
    odds_move_map = ctx.get("odds_move") or {}
    neutral_map = ctx.get("neutral_site") or {}
    history_map = ctx.get("history") or {}
    rosters = ctx.get("rosters") or {}

    local_today = local_date(game["start"], game.get("zone"))
    a_goalies, a_other = goalie_pack(away)
    h_goalies, h_other = goalie_pack(home)
    safe_team = lambda ab: names().team(canon(ab)) if canon(ab) else ""
    a_goalies, a_b2b_goalie = compute_goalie_extras(
        away, home, away_rows, compact_by_id, pre_game_tier, current_tiers, local_today, a_goalies, player_log, safe_team
    )
    h_goalies, h_b2b_goalie = compute_goalie_extras(
        home, away, home_rows, compact_by_id, pre_game_tier, current_tiers, local_today, h_goalies, player_log, safe_team
    )
    # Check upcoming game live landing/rail/boxscore for confirmed starters, referees & UTC offset
    upcoming_c = compact_by_id.get(int(game["id"]))
    if upcoming_c is None:
        try:
            upcoming_c = compact_game(str(game["id"]), allow_final_cache=(game["status"] == "已結束"))
        except Exception:
            upcoming_c = {}
    starting_goalies = {"away": "尚未公布", "home": "尚未公布"}
    goalie_confirmed = False
    for side_k in ("away", "home"):
        for g_box in ((upcoming_c.get("goalies") or {}).get(side_k) or []):
            if g_box.get("starter") and g_box.get("name"):
                team_k = away if side_k == "away" else home
                full_name = ""
                for row in (club_stats(team_k).get("goalies") or []):
                    if row.get("playerId") == g_box.get("id"):
                        full_name = f"{(row.get('firstName') or {}).get('default', '')} {(row.get('lastName') or {}).get('default', '')}".strip()
                        break
                if not full_name and g_box.get("id") is not None:
                    full_name = ((rosters.get(team_k) or {}).get(int(g_box["id"])) or {}).get("english") or ""
                if full_name:
                    display_name = names().player(full_name)
                else:
                    surname = str(g_box["name"]).split(". ")[-1]
                    display_name = names().player(surname)
                starting_goalies[side_k] = f"{display_name}（已確認先發）"
                goalie_confirmed = True
    ref_info = compute_referee_stats(compact_by_id, upcoming_c.get("refs") or [], names().player)

    city, venue = VENUES.get(home, ("未提供", "未提供"))
    start_tw = tw_dt(game["start"])
    phase = "季後賽" if int(game.get("gameType") or 2) == 3 else "例行賽"
    odds_key = (away, home, start_tw.strftime("%Y/%m/%d"))
    international = odds_now.get(odds_key) or "尚未開盤"
    odds_movement = odds_move_map.get(odds_key)
    is_neutral = bool(neutral_map.get(odds_key))
    a_odds, h_odds = odds_pack(away_rows, away), odds_pack(home_rows, home)
    a_rest = rest_pack(away_rows, game, away, "away", upcoming_c.get("utcOffset"))
    h_rest = rest_pack(home_rows, game, home, "home", upcoming_c.get("utcOffset"))
    comparisons = compute_comparisons(
        away, home, away_rows, home_rows, pre_game_tier, current_tiers,
        names().team, a_rest["restDays"], h_rest["restDays"],
        a_rest.get("roadStreak") or 0, h_rest.get("homeStreak") or 0,
    )
    a_inj = enrich_injuries(away, injuries.get(away) or [], rosters.get(away) or {})
    h_inj = enrich_injuries(home, injuries.get(home) or [], rosters.get(home) or {})
    a_ret = compute_returning_players(away_rows, compact_by_id, rosters.get(away) or {}, names().player)
    h_ret = compute_returning_players(home_rows, compact_by_id, rosters.get(home) or {}, names().player)
    coach_name = lambda english: HOCKEY_COACH_NAMES.get(english) or names().player(english)
    a_coach = compute_coach_history(away_rows, compact_by_id, coach_name)
    h_coach = compute_coach_history(home_rows, compact_by_id, coach_name)
    snap = {
        "updatedAt": taiwan_today().strftime("%Y/%m/%d %H:%M"),
        "match": {
            "id": game["id"],
            "scoreboard": {key: game[key] for key in ("start", "status", "awayScore", "homeScore", "clock", "period", "periodScores", "finish") if key in game},
            "awayAliases": [away],
            "homeAliases": [home],
            "league": LEAGUE_NHL,
            "phase": phase,
            "season": season_label(game.get("season")),
            "taiwanDate": start_tw.strftime("%Y/%m/%d"),
            "taiwanTime": start_tw.strftime("%H:%M"),
            "localDate": local_date(game["start"], game.get("zone")).replace("-", "/"),
            "venue": venue,
            "city": city,
            "neutralSite": is_neutral,
            "pointsRule": "勝 2 分、延長／射門敗 1 分、正規敗 0 分",
            "away": {
                "name": names().team(away),
                "rankText": rank_text(standings.get(away)),
                "playoffGapText": (standings_extra.get(away) or {}).get("playoffGapText") or "",
                "record": team_record_text(standings.get(away)),
                "played": (standings.get(away) or {}).get("played") or a_season["played"],
            },
            "home": {
                "name": names().team(home),
                "rankText": rank_text(standings.get(home)),
                "playoffGapText": (standings_extra.get(home) or {}).get("playoffGapText") or "",
                "record": team_record_text(standings.get(home)),
                "played": (standings.get(home) or {}).get("played") or h_season["played"],
            },
        },
        "leagueAvg": league_avg,
        "compareHeader": {
            "away": f"{names().team(away)}（客）",
            "home": f"{names().team(home)}（主）",
        },
        "goalieStatus": "已確認" if goalie_confirmed else "開賽前約 30 分鐘公布",
        "startingGoalies": starting_goalies,
        "goalies": {
            "away": a_goalies, "home": h_goalies, "awayOther": a_other, "homeOther": h_other,
            "awayB2bPattern": a_b2b_goalie, "homeB2bPattern": h_b2b_goalie,
        },
        "injuries": {"away": a_inj, "home": h_inj},
        "returning": {"away": a_ret, "home": h_ret},
        "coach": {"away": a_coach, "home": h_coach},
        "referees": ref_info,
        "venueForm": {
            "away": a_venue,
            "home": h_venue,
            "awayRows": [form_row(r) for r in away_rows if not r["home"]],
            "homeRows": [form_row(r) for r in home_rows if r["home"]],
        },
        "h2h": h2h_pack(away, home, game["start"], history_map),
        "commonOpponents": comparisons["commonOpponents"],
        "commonOpponentsSummary": comparisons["commonOpponentsSummary"],
        "sameTier": comparisons["sameTier"],
        "venueTierCross": comparisons["venueTierCross"],
        "sameRest": comparisons["sameRest"],
        "form": {
            "away": {
                "last5": pack_rows(away_rows[-5:]),
                "last10": pack_rows(away_rows[-10:]),
                "season": a_season,
                "rows": [form_row(r) for r in away_rows[-10:]],
            },
            "home": {
                "last5": pack_rows(home_rows[-5:]),
                "last10": pack_rows(home_rows[-10:]),
                "season": h_season,
                "rows": [form_row(r) for r in home_rows[-10:]],
            },
        },
        "rest": {
            "away": a_rest,
            "home": h_rest,
        },
        "skaters": {
            "away": skater_pack(away, home, away_rows, compact_by_id),
            "home": skater_pack(home, away, home_rows, compact_by_id),
        },
        "odds": {
            "international": international,
            "movement": odds_movement,
            "taiwan": "尚未開盤",
            "away": a_odds,
            "home": h_odds,
        },
        "notes": {
            "rule": "本場先比 60 分鐘正規時間。正規時間平手才進入延長賽，仍平手再射門決勝。本頁勝和敗、平均進球與平均失球都以 60 分鐘正規時間計算，射門決勝多算的 1 球不計入。",
            "sample": f"本季例行賽：{names().team(away)} {a_season['played']} 場、{names().team(home)} {h_season['played']} 場。同場地近況是{names().team(away)}客場 {a_venue['played']} 場、{names().team(home)}主場 {h_venue['played']} 場。",
            "noPrediction": "本頁只整理已核對的公開數據，不做勝負預測，也不提供投注建議。",
            "odds": "過盤與開大開小只用各場當時的國際盤收盤，含延長賽與射門決勝的終場比分。本場國際盤與台灣運彩盤若尚未開盤會直接標明。運彩盤不參與任何計算。",
            "sources": "資料來源：NHL 北美冰球官方公開賽程、逐場紀錄與守門員數據，並與公開比分、傷兵名單、國際盤收盤交叉核對。",
        },
    }
    return snap


def hub_row(snap: dict, status: str) -> dict:
    match = snap["match"]
    gid = match["id"]
    return {
        "id": gid,
        "leagueId": "nhl",
        "league": LEAGUE_NHL,
        "taiwanTime": f"{match['taiwanDate']} {match['taiwanTime']}",
        "taiwanDate": match["taiwanDate"],
        "status": status,
        **(match.get("scoreboard") or {}),
        **{key: match[key] for key in ("awayAliases", "homeAliases") if key in match},
        "away": match["away"]["name"],
        "home": match["home"]["name"],
        "file": f"data/hockey-v2/games/nhl-{gid}.json",
    }


def league_block(name: str, games: list, empty_reason: str) -> dict:
    if games:
        return {"name": name, "status": "有賽程", "reason": None, "games": games}
    return {"name": name, "status": "今日無賽事", "reason": empty_reason, "games": []}


def prefetch_details(ids: list[str]) -> None:
    def one(gid: str):
        game_details(gid)
        return gid
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futs = [pool.submit(one, gid) for gid in ids]
        for fut in as_completed(futs):
            fut.result()


def build() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    GAMES_DIR.mkdir(parents=True, exist_ok=True)
    here = Path(__file__).resolve().parent
    dates_tw = window_dates()
    print("台灣日期窗", dates_tw)
    history = load_repo_history()
    standings_raw = fetch_json(NHL + "standings/now", CACHE / "nhl" / "standings-now.json")
    standings_extra, league_avg = wildcard_and_league_stats(standings_raw, canon)
    standings = nhl_standings()
    repo_standings = load_repo_standings()
    for key, row in repo_standings.items():
        standings.setdefault(key, {
            "key": key,
            "conference": "東區" if row.get("conference") == "East" else "西區",
            "rank": row.get("rank") or 0,
            "played": row.get("played") or 0,
            "wins": row.get("wins") or 0,
            "losses": row.get("losses") or 0,
            "otLosses": row.get("otLosses") or 0,
            "points": row.get("points") or 0,
        })

    hub = {
        "schema": 2,
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dates": dates_tw,
        "status": "今日暫無開賽",
        "leagues": [],
    }

    nhl_games = collect_nhl_schedule(dates_tw)
    snapshots = []
    if nhl_games:
        teams = sorted({g["away"] for g in nhl_games} | {g["home"] for g in nhl_games})
        raw_by_team = {}
        need_ids = set()
        for team in teams:
            rows = [g for g in club_schedule(team, "now") if int(g.get("gameType") or 0) == 2 and g.get("gameState") in ("OFF", "FINAL")]
            raw_by_team[team] = rows
            need_ids.update(str(g["id"]) for g in rows)
        # Build full 32-team pre-game standings timeline (lightweight club-schedule-season calls)
        all_sched_games = []
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            sched_futs = {pool.submit(club_schedule, t, "now"): t for t in ALL_NHL_TEAMS}
            for fut in as_completed(sched_futs):
                try:
                    all_sched_games.extend(fut.result())
                except Exception:
                    pass
        pre_game_tier, current_tiers = build_standings_timeline(all_sched_games, canon)

        # Prefetch rosters for window teams
        rosters = {}
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            ros_futs = {pool.submit(club_roster, t): t for t in teams}
            for fut in as_completed(ros_futs):
                t = ros_futs[fut]
                try:
                    rosters[t] = fut.result()
                except Exception:
                    rosters[t] = {}

        print("補齊逐場明細", len(need_ids))
        prefetch_details(sorted(need_ids))
        compact_by_id = {}
        enriched = {}
        for gid in sorted(need_ids):
            hist = history.get(int(gid)) or {"id": int(gid)}
            row = enrich_game({"id": gid, **hist}, history, compact_by_id)
            if row:
                enriched[int(gid)] = row
        team_games = {team: [] for team in teams}
        for team, rows in raw_by_team.items():
            for raw in rows:
                item = enriched.get(int(raw["id"]))
                if item:
                    team_games[team].append(item)
            team_games[team].sort(key=lambda g: g["start"])
        injuries = espn_injuries()
        odds_now, odds_move, neutral_site = espn_odds_for(dates_tw)
        ctx = {
            "compact_by_id": compact_by_id,
            "pre_game_tier": pre_game_tier,
            "current_tiers": current_tiers,
            "standings_extra": standings_extra,
            "league_avg": league_avg,
            "odds_move": odds_move,
            "neutral_site": neutral_site,
            "history": history,
            "rosters": rosters,
        }
        for game in nhl_games:
            result = enriched.get(int(game["id"]))
            if result and game["status"] == "已結束":
                game["periodScores"] = [
                    {"period": period, "away": a, "home": h}
                    for period, (a, h) in enumerate(result.get("periods") or [], 1)
                ]
            snap = build_snapshot(game, team_games, standings, injuries, odds_now, ctx)
            snapshots.append((game, snap))
        for game, snap in snapshots:
            dump_json(GAMES_DIR / f"nhl-{game['id']}.json", snap)
        featured = next((pair for pair in snapshots if pair[0]["status"] != "已結束"), snapshots[0])
        dump_json(PREVIEW_OUT, featured[1])
        subprocess.check_call(["node", str(here / "hockey-lottery.mjs"), str(DATA)])
        hub["status"] = "有賽程"
        hub["leagues"].append(league_block(LEAGUE_NHL, [hub_row(snap, game["status"]) for game, snap in snapshots], "今日與明日沒有公開賽程"))
    else:
        hub["leagues"].append(league_block(LEAGUE_NHL, [], "今日與明日沒有公開賽程"))

    # Other public ESPN hockey boards: list the league, but do not invent NHL-only stats.
    for league_id, name, path in (
        ("ncaa", LEAGUE_NCAA, "hockey/mens-college-hockey"),
        ("oly", "奧運男子冰球", "hockey/olympics-mens-ice-hockey"),
    ):
        try:
            found = espn_other_league(path, dates_tw)
        except HardStop:
            raise
        except Exception as err:
            print(name, "公開資料不足", err)
            hub["leagues"].append({"name": name, "status": "今日暫無開賽", "reason": "公開資料不足", "games": []})
            continue
        if found:
            hub["leagues"].append({
                "name": name,
                "status": "今日暫無開賽",
                "reason": "本聯賽未提供完整賽前統計",
                "games": [],
            })
        else:
            hub["leagues"].append(league_block(name, [], "今日與明日沒有公開賽程"))

    if not snapshots:
        hub["status"] = "今日無賽事"
    if os.environ.get("GITHUB_ACTIONS") == "true":
        hub["completeVersion"] = 3
    dump_json(HUB_OUT, hub)
    current_files = {f"nhl-{game['id']}.json" for game, _ in snapshots}
    for old in GAMES_DIR.glob("*.json"):
        if old.name not in current_files:
            old.unlink()
    print("wrote", HUB_OUT, "games", len(snapshots), "status", hub["status"])
    for lg in hub["leagues"]:
        print(lg["name"], lg["status"], len(lg["games"]), lg.get("reason") or "")
    subprocess.check_call([sys.executable, str(here / "v2_hub_fallback.py")])
    subprocess.check_call(["node", str(here / "prerender-v2.mjs")])


if __name__ == "__main__":
    try:
        build()
    except HardStop as err:
        print(err)
        raise SystemExit(2)
