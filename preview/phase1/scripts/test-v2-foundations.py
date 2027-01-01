#!/usr/bin/env python3
"""Foundation checks for winter-sport v2 pre-rendered HTML."""
from __future__ import annotations

import json
import re
import runpy
import subprocess
import tempfile
from copy import deepcopy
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
ALL_LEAGUE_FALLBACK = "以下為各聯賽最近完賽與目前排名"
FOOTBALL_FALLBACK_LEAGUES = ("英超", "歐冠", "西甲", "義甲", "德甲", "法甲", "歐霸")
FOOTBALL_LEAGUE_PAGES = {"laliga": "西甲", "seriea": "義甲", "bundesliga": "德甲", "ligue1": "法甲", "ucl": "歐冠"}
HOCKEY_FALLBACK_LEAGUES = ("NHL 北美冰球",)


def fail(msg: str) -> int:
    print(msg)
    return 1


def hub_panel(html: str, panel: str) -> str:
    match = re.search(
        rf'<section class="hub-card"[^>]*data-panel="{re.escape(panel)}"[^>]*>(.*?)</section>',
        html,
        re.S,
    )
    return match.group(1) if match else ""


def all_panel_lists_games(html: str, preview_page: str) -> bool:
    return f"{preview_page}?game=" in hub_panel(html, "all")


def panel_has_league_fallback(panel: str, labels: tuple[str, ...]) -> bool:
    return any(
        f"{label}　最近完賽" in panel or f"{label}　目前排名" in panel
        for label in labels
    )


def check_football_all_fallback(html: str) -> str | None:
    """Require all-league fallback copy only when the 全部 panel itself has no games."""
    panel = hub_panel(html, "all")
    if not panel:
        return "足球總覽缺少全部面板"
    if all_panel_lists_games(html, "football-v2-preview.html"):
        if ALL_LEAGUE_FALLBACK in panel:
            return "足球全部已有賽程卻仍寫各聯賽備援說明"
        return None
    if "今日無賽事" not in panel:
        return "足球全部無賽程時未標今日無賽事"
    has_rows = "最近完賽" in panel or "目前排名" in panel
    if not has_rows:
        return None
    if not panel_has_league_fallback(panel, FOOTBALL_FALLBACK_LEAGUES):
        return "足球全部備援未標示聯賽"
    if ALL_LEAGUE_FALLBACK not in panel:
        return "足球全部備援缺少各聯賽說明"
    if "<h3>英超</h3>" in html:
        return "足球總覽仍重複英超標題"
    return None


def check_hockey_all_fallback(html: str) -> str | None:
    """Require NHL all-league fallback copy only when the 全部 panel itself has no games."""
    panel = hub_panel(html, "all")
    if not panel:
        return "冰球總覽缺少全部面板"
    if all_panel_lists_games(html, "hockey-v2-preview.html"):
        if ALL_LEAGUE_FALLBACK in panel:
            return "冰球全部已有賽程卻仍寫各聯賽備援說明"
        return None
    if "今日無賽事" not in panel:
        return "冰球全部無賽程時未標今日無賽事"
    has_rows = "最近完賽" in panel or "目前排名" in panel
    if not has_rows:
        return None
    if not panel_has_league_fallback(panel, HOCKEY_FALLBACK_LEAGUES):
        return "冰球全部備援未標示 NHL 北美冰球"
    if "<h3>NHL 北美冰球</h3>" in html:
        return "冰球總覽仍重複 NHL 標題"
    return None


def render_hub(js_files: list[str], export_name: str, hub: dict, method: str = "renderHub") -> str:
    script = r"""
const fs = require('fs');
const vm = require('vm');
const hub = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const files = process.argv[2].split(',');
const exportName = process.argv[3];
class El {
  constructor() { this.innerHTML = ''; this.hidden = false; this.attrs = {}; this.children = []; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return this; }
  appendChild(child) { this.children.push(child); return child; }
}
const app = new El();
const metas = [];
const links = [];
const document = {
  title: '',
  head: new El(),
  body: app,
  getElementById(id) { return id === 'app' ? app : null; },
  querySelector(sel) {
    if (sel === 'meta[name="description"]') return metas[0] || null;
    if (sel === 'link[rel="canonical"]') return links[0] || null;
    return null;
  },
  querySelectorAll() { return []; },
  createElement(tag) {
    const el = new El();
    if (tag === 'meta') metas.push(el);
    if (tag === 'link') links.push(el);
    return el;
  },
};
const sandbox = {
  window: null,
  document,
  location: { search: '', pathname: '/preview', href: 'http://127.0.0.1/' },
  URLSearchParams,
  console,
  __V2_PRERENDER__: true,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
const context = vm.createContext(sandbox);
for (const file of files) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
}
sandbox[exportName][process.argv[4]](hub, app);
process.stdout.write(app.innerHTML);
"""
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".json", delete=False) as tmp:
        json.dump(hub, tmp, ensure_ascii=False)
        hub_path = tmp.name
    try:
        built = subprocess.run(
            ["node", "-e", script, hub_path, ",".join(js_files), export_name, method],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
    finally:
        Path(hub_path).unlink(missing_ok=True)
    if built.returncode != 0:
        raise RuntimeError(built.stderr.strip() or built.stdout.strip() or "無法重繪總覽")
    return built.stdout


def sample_game(league: str, file_id: str) -> dict:
    return {
        "id": file_id.split("-", 1)[-1],
        "fileId": file_id,
        "leagueId": file_id.split("-", 1)[0],
        "league": league,
        "taiwanDate": "2026/12/26",
        "taiwanTime": "20:00",
        "status": "未開賽",
        "away": "客隊",
        "home": "主隊",
    }


def sample_fallback_result(league: str) -> dict:
    return {
        "taiwanDate": "2026/12/20",
        "taiwanTime": "20:00",
        "home": f"{league}主隊",
        "away": f"{league}客隊",
        "homeScore": 2,
        "awayScore": 1,
        "winner": f"{league}主隊",
    }


def sample_fallback_standing(league: str, *, hockey: bool = False) -> dict:
    row = {
        "name": f"{league}主隊",
        "rank": 1,
        "points": 30,
        "played": 16,
        "record": "10 勝 6 敗" if hockey else "10 勝 0 和 6 敗",
    }
    if hockey:
        row["conference"] = "東區"
    return row


def ensure_empty_league_fallback(league: dict, *, hockey: bool = False) -> None:
    """Fill deterministic fallback so holiday fixtures do not depend on live hub JSON."""
    if league.get("games"):
        return
    if league.get("recentResults") or league.get("standings"):
        return
    name = league.get("name") or ""
    if hockey and name not in HOCKEY_FALLBACK_LEAGUES:
        return
    if not hockey and name not in FOOTBALL_FALLBACK_LEAGUES:
        return
    league["recentResults"] = [sample_fallback_result(name)]
    league["standings"] = [sample_fallback_standing(name, hockey=hockey)]
    league.pop("fallbackNote", None)


def strip_league_fallback(hub: dict) -> dict:
    cleaned = deepcopy(hub)
    for league in cleaned.get("leagues") or []:
        league.pop("recentResults", None)
        league.pop("standings", None)
        league.pop("fallbackNote", None)
    return cleaned


def football_hub_with_games(base: dict, leagues_with_games: set[str]) -> dict:
    hub = deepcopy(base)
    for league in hub.get("leagues") or []:
        name = league.get("name") or ""
        if name in leagues_with_games:
            league["status"] = "有賽程"
            league["reason"] = None
            league["games"] = [sample_game(name, f"{league.get('leagueId') or 'eng.1'}-holiday")]
        else:
            league["status"] = "今日無賽事"
            league["reason"] = "今日與明日沒有公開賽程"
            league["games"] = []
            ensure_empty_league_fallback(league)
    return hub


def hockey_hub_with_games(base: dict, nhl_games: bool) -> dict:
    hub = deepcopy(base)
    for league in hub.get("leagues") or []:
        if league.get("name") == "NHL 北美冰球" and nhl_games:
            league["status"] = "有賽程"
            league["reason"] = None
            league["games"] = [{
                "id": "holiday-nhl",
                "leagueId": "nhl",
                "taiwanDate": "2026/12/26",
                "taiwanTime": "08:00",
                "status": "未開賽",
                "away": "客隊",
                "home": "主隊",
            }]
        else:
            league["status"] = "今日無賽事"
            league["reason"] = league.get("reason") or "今日與明日沒有公開賽程"
            league["games"] = []
            ensure_empty_league_fallback(league, hockey=True)
    hub["status"] = "有賽程" if nhl_games else "今日無賽事"
    return hub


def test_holiday_hub_fallback() -> None:
    """Mixed empty leagues must not be treated as a full 全部 fallback."""
    football_base = json.loads((ROOT / "data" / "football-v2" / "hub.json").read_text(encoding="utf-8"))
    hockey_base = json.loads((ROOT / "data" / "hockey-v2" / "hub.json").read_text(encoding="utf-8"))
    football_js = ["assets/v2-common.js", "assets/football-v2.js"]
    hockey_js = ["assets/v2-common.js", "assets/hockey-v2.js"]

    mixed = football_hub_with_games(football_base, {"英超"})
    mixed_html = render_hub(football_js, "FootballV2", mixed)
    mixed_all = hub_panel(mixed_html, "all")
    if "football-v2-preview.html?game=" not in mixed_all:
        raise AssertionError("混合賽程日的足球全部面板應列出仍有比賽的聯賽")
    if "今日無賽事" not in mixed_html:
        raise AssertionError("混合賽程日的空白聯賽分頁應標今日無賽事")
    if ALL_LEAGUE_FALLBACK in mixed_all:
        raise AssertionError("混合賽程日的足球全部面板不應改寫成各聯賽備援")
    err = check_football_all_fallback(mixed_html)
    if err:
        raise AssertionError(err)

    empty = football_hub_with_games(football_base, set())
    empty_html = render_hub(football_js, "FootballV2", empty)
    empty_all = hub_panel(empty_html, "all")
    if "football-v2-preview.html?game=" in empty_all:
        raise AssertionError("全部足球聯賽無賽時，全部面板不應列出單場連結")
    if ALL_LEAGUE_FALLBACK not in empty_all:
        raise AssertionError("全部足球聯賽無賽時，全部面板應列出各聯賽最近完賽與目前排名")
    err = check_football_all_fallback(empty_html)
    if err:
        raise AssertionError(err)

    hockey_mixed = hockey_hub_with_games(hockey_base, True)
    hockey_mixed_html = render_hub(hockey_js, "HockeyV2", hockey_mixed)
    if "今日無賽事" not in hockey_mixed_html:
        raise AssertionError("NHL 有賽、其他冰球聯賽空白時，空白分頁應標今日無賽事")
    err = check_hockey_all_fallback(hockey_mixed_html)
    if err:
        raise AssertionError(err)

    hockey_empty = hockey_hub_with_games(hockey_base, False)
    hockey_empty_html = render_hub(hockey_js, "HockeyV2", hockey_empty)
    hockey_empty_all = hub_panel(hockey_empty_html, "all")
    if ALL_LEAGUE_FALLBACK not in hockey_empty_all:
        raise AssertionError("全部冰球聯賽無賽時，全部面板應列出各聯賽最近完賽與目前排名")
    err = check_hockey_all_fallback(hockey_empty_html)
    if err:
        raise AssertionError(err)

    # Live hubs only attach fallback to leagues that were empty that day.
    stripped_football = football_hub_with_games(strip_league_fallback(football_base), set())
    stripped_football_html = render_hub(football_js, "FootballV2", stripped_football)
    err = check_football_all_fallback(stripped_football_html)
    if err:
        raise AssertionError(err)
    stripped_hockey = hockey_hub_with_games(strip_league_fallback(hockey_base), False)
    stripped_hockey_html = render_hub(hockey_js, "HockeyV2", stripped_hockey)
    err = check_hockey_all_fallback(stripped_hockey_html)
    if err:
        raise AssertionError(err)


def test_football_league_fallback() -> None:
    hub = json.loads((ROOT / "data" / "football-v2" / "hub.json").read_text(encoding="utf-8"))
    site = json.loads((ROOT / "data" / "phase1-site.json").read_text(encoding="utf-8"))
    hub_leagues = {league["name"]: league for league in hub["leagues"]}
    for key, name in FOOTBALL_LEAGUE_PAGES.items():
        analysis = (ROOT / f"{key}-v2.html").read_text(encoding="utf-8")
        live = (ROOT / f"{key}-live-scores.html").read_text(encoding="utf-8")
        assert f'Phase1Site.boot("league","{key}")' in analysis, key
        assert f'Phase1Site.boot("live","{key}")' in live, key
        league = site["leagues"][key]
        hub_league = hub_leagues[name]
        assert league["fallbackStandings"] == (hub_league.get("standings") or [])[:8], key
        if hub_league.get("recentResults"):
            assert league["fallbackResults"] == hub_league["recentResults"], key
        if league["today"]:
            continue
        assert "今日無賽事" in analysis and "今日無賽事" in live, key
        for rank in league["fallbackStandings"]:
            assert rank["name"] in analysis, key
            if rank.get("points") is not None:
                assert f'{rank["points"]} 分' in analysis, key
        for row in league["fallbackResults"][:8]:
            away = f'<b>{row["away"]}</b>' if row["awayScore"] > row["homeScore"] else row["away"]
            home = f'<b>{row["home"]}</b>' if row["homeScore"] > row["awayScore"] else row["home"]
            score = f'{away} {row["awayScore"]} 比 {row["homeScore"]} {home}'
            winner = f'{row["winner"]}勝' if row["winner"] else "和局"
            assert f'{score}<span class="winner">（{winner}）</span>' in analysis, key
        if league["fallbackResults"]:
            live_card_labels = re.findall(r'<span class="score-league">(.*?)</span>', live)
            assert live_card_labels and set(live_card_labels) == {name}, key
            if any(not row["winner"] for row in league["fallbackResults"][:8]):
                assert "已完賽・和局" in live, key


def check_basketball_injury_timestamp() -> None:
    scripts = ROOT / "scripts"
    batch = runpy.run_path(str(scripts / "build-basketball-v2-batch.py"))
    preview = runpy.run_path(str(scripts / "build-basketball-v2-preview.py"))
    latest = "2026-12-27T23:52Z"
    summary = {"injuries": [
        {"team": {"abbreviation": "DEN"}, "injuries": [
            {"athlete": {"id": "1"}, "date": latest},
            {"athlete": {"id": "2"}, "date": "2026-12-28T00:00+02:00"},
        ]},
        {"team": {"abbreviation": "LAL"}, "injuries": [
            {"athlete": {"id": "3"}, "date": "2026-12-05T02:42Z"},
            {"athlete": {"id": "4"}, "date": "2026-12-29T00:00Z"},
        ]},
    ]}
    names = {"1": "甲", "2": "乙", "3": "丙"}
    _, batch_stamp = batch["injury_rows_espn"](summary, ["DEN", "LAL"], lambda pid, _: names.get(pid))
    _, preview_stamp = preview["injury_rows"](summary, names, {})
    assert batch_stamp == latest, f"籃球批次傷兵更新時間錯誤：{batch_stamp}"
    assert preview_stamp == latest, f"籃球單場傷兵更新時間錯誤：{preview_stamp}"


def check_stat_chips(htmls: dict[str, str]) -> None:
    def cells(html: str) -> list[tuple[str, str]]:
        return re.findall(
            r'<span class="stat-label">([^<]*)</span><strong class="stat-value">([^<]*)</strong>', html
        )

    sample_pattern = (
        r"本季例行賽：([^、。]+?) (\d+) 場、([^、。]+?) (\d+) 場。同場地近況是([^、。]+?)客場 (\d+) 場、([^、。]+?)主場 (\d+) 場。"
    )
    for path in sorted((ROOT / "data/hockey-v2/games").glob("*.json")):
        if not path.is_file():
            continue
        game = json.loads(path.read_text(encoding="utf-8"))
        goalie = next((g for g in (game.get("goalies") or {}).get("away") or [] if g.get("role") == "主力"), None)
        sample = (game.get("notes") or {}).get("sample")
        note = re.fullmatch(sample_pattern, sample) if isinstance(sample, str) else None
        if goalie is None or note is None:
            continue

        hockey_js = ["assets/v2-common.js", "assets/hockey-markets.js", "assets/hockey-v2.js"]
        match = render_hub(hockey_js, "HockeyV2", game, "render")
        # 守門員與樣本場次會隨每日資料更新，改由同一份資料推出預期值，只檢查小格呈現方式。
        record = re.sub(r"(\d+) (?=勝|敗|延長敗)", lambda m: m[1] + "\u00a0", goalie["record"])
        saros = re.search(r'<h3 class="stat-name">' + re.escape(goalie["name"]) + r' <small>主力</small></h3>(.*?)</article>', match, re.S)
        assert saros and cells(saros[1]) == [
            ("出賽 / 先發", f"{goalie['gp']} / {goalie['gs']}"), ("戰績", record),
            ("擋下射門", f"{float(goalie['sv']):.1f}％"), ("場均失球", f"{float(goalie['gaa']):.2f}"),
            ("完封", f"{goalie['shutouts']} 場"),
        ], cells(saros[1]) if saros else None

        season = re.search(r'<span class="stat-scope">本季例行賽</span>(.*?)</p>', match, re.S)
        venue = re.search(r'<span class="stat-scope">同場地近況</span>(.*?)</p>', match, re.S)
        (season_away, season_away_count, season_home, season_home_count,
         venue_away, venue_away_count, venue_home, venue_home_count) = note.groups()
        assert season and cells(season[1]) == [(season_away, f"{season_away_count} 場"), (season_home, f"{season_home_count} 場")], cells(season[1]) if season else None
        assert venue and cells(venue[1]) == [(f"{venue_away} 客場", f"{venue_away_count} 場"), (f"{venue_home} 主場", f"{venue_home_count} 場")], cells(venue[1]) if venue else None
        fallback = "全季 38 場，主場 16 場，另有 2 場未列。"
        game["notes"]["sample"] = fallback
        match = render_hub(hockey_js, "HockeyV2", game, "render")
        assert f"<p>{fallback}</p>" in match
        break
    else:
        print("找不到客隊有主力守門員且樣本說明符合格式的冰球比賽，跳過冰球小格檢查。")

    basketball = json.loads((ROOT / "data/basketball-v2-preview.json").read_text(encoding="utf-8"))
    football = json.loads((ROOT / "data/football-v2-preview.json").read_text(encoding="utf-8"))
    tennis = json.loads((ROOT / "data/tennis-v2-preview.json").read_text(encoding="utf-8"))
    basket_cells = cells(htmls["basketball-v2-preview.html"])
    soccer_cells = cells(htmls["football-v2-preview.html"])
    tennis_cells = cells(htmls["tennis-v2-preview.html"])
    for side in ("away", "home"):
        assert ("已打", f"{basketball[side]['season']['games']} 場") in basket_cells
        assert ("近 7 天", f"{basketball[side]['rest']['gamesLast7']} 場") in basket_cells
        if football["players"][side]["top2"]:
            assert ("合計", f"{football['players'][side]['top2Goals']} 球") in soccer_cells
        for injury in football["injuries"][side]:
            for label, key in (("出場", "apps"), ("先發", "starts"), ("進球", "goals")):
                value = injury.get(key)
                if value is not None:
                    assert (label, str(value)) in soccer_cells, (injury.get("name"), label, value)
                else:
                    articles = [a for a in re.findall(r'<article class="stat-person">(.*?)</article>', htmls["football-v2-preview.html"], re.S)
                                if injury["name"] in a.split("</h4>", 1)[0]]
                    assert articles, injury
                    for article in articles:
                        if '<span class="stat-scope">全季</span>' in article:
                            assert not any(v in ("None", "null", "undefined", "未提供") for _, v in cells(article)), article
    tennis_html = htmls["tennis-v2-preview.html"]
    assert re.search(
        r'<strong class="stat-value">\d+(?:\.\d+)?％<wbr><span class="stat-fraction">（\d+／\d+）</span></strong>',
        tennis_html,
    )
    badges = re.findall(r'<span class="badge">(.*?)</span></span>', tennis_html)
    hard_row = re.search(r'<div class="metric">\s*<div class="val away">([^\n]*)</div>\s*'
                         r'<div class="lab">本季至今硬地.*?</div>\s*'
                         r'<div class="val home">([^\n]*)</div>', tennis_html)
    assert len(badges) == 2 and hard_row
    for index, side in enumerate(("jia", "yi")):
        player = tennis[side]
        assert badges[index] == f'第 {player["rank"]} 名<span class="badge-detail">（生涯最高第 {player["peak"]} 名）'
        record, count = player["yearHard"]["record"].split("，共 ")
        assert cells(hard_row[index + 1]) == [("戰績", record), ("場次", count)]

    for side in ("jia", "yi"):
        for period in ("last7", "last14"):
            rest = tennis[side]["rest"][period]
            assert ("場次", f"{rest['matches']} 場") in tennis_cells
            assert ("耗時", f"{rest['minutes']} 分") in tennis_cells


def main() -> int:
    check_basketball_injury_timestamp()
    try:
        test_holiday_hub_fallback()
        test_football_league_fallback()
    except Exception as exc:
        return fail(f"假期／部分聯賽無賽回歸測試失敗：{exc}")
    print("假期混合賽程、總覽無賽與五個足球聯賽獨立頁的備援測試通過。")

    htmls = {name: (ROOT / name).read_text(encoding="utf-8") for name in PAGES}
    check_stat_chips(htmls)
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
    if not (block.find("先發") < block.find("賽前主帥")):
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
            return fail(f"{rel} 載入失敗未顯示失敗訊息")
        if 'innerHTML = "<p>今日無賽事</p>"' in text or "innerHTML = '<p>今日無賽事</p>'" in text:
            return fail(f"{rel} 載入失敗仍顯示今日無賽事")
        if mixed in text:
            return fail(f"{rel} 仍混用今日無賽事與暫無此項資料")

    football_hub = htmls["football-v2-hub.html"]
    hockey_hub = htmls["hockey-v2-hub.html"]
    football_err = check_football_all_fallback(football_hub)
    if football_err:
        return fail(football_err)
    hockey_err = check_hockey_all_fallback(hockey_hub)
    if hockey_err:
        return fail(hockey_err)
    if "以下列出即將開打場次與目前排名" in tennis_hub:
        tennis_all = hub_panel(tennis_hub, "all") or tennis_hub
        if "ATP 男子職網　目前排名" not in tennis_all or "WTA 女子職網　目前排名" not in tennis_all:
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
