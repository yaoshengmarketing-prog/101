#!/usr/bin/env python3
"""Build three static NBA match-page style prototypes from one real game JSON."""
from __future__ import annotations

import html
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GAME_PATH = ROOT / "data" / "basketball-v2" / "games" / "nba-401910188.json"
OUT_DIR = ROOT / "prototypes"

FONT = '-apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif'

STYLES = {
    "a": {
        "file": "style-a-clean.html",
        "label": "方案 A：淺色簡約（建議）",
        "title_suffix": "方案 A 淺色簡約",
    },
    "b": {
        "file": "style-b-dense.html",
        "label": "方案 B：淺色高密度",
        "title_suffix": "方案 B 淺色高密度",
    },
    "c": {
        "file": "style-c-dark.html",
        "label": "方案 C：深色夜間",
        "title_suffix": "方案 C 深色夜間",
    },
}


def e(value) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def n(value, digits=1) -> str:
    if value is None or value == "":
        return ""
    number = float(value)
    text = f"{number:.{digits}f}"
    if digits > 0 and text.endswith(".0"):
        return text[:-2]
    return text


def ni(value) -> str:
    if value is None or value == "":
        return ""
    return str(int(value) if float(value) == int(float(value)) else value)


def named_score(left_name, left_score, right_name, right_score) -> str:
    left_win = float(left_score) > float(right_score)
    right_win = float(right_score) > float(left_score)
    left = f"<b>{e(left_name)}</b>" if left_win else e(left_name)
    right = f"<b>{e(right_name)}</b>" if right_win else e(right_name)
    if left_win:
        mark = f"（{e(left_name)}勝）"
    elif right_win:
        mark = f"（{e(right_name)}勝）"
    else:
        mark = "（平手）"
    return (
        f'<span class="scoreline">{left} <span class="num">{e(left_score)}</span> 比 '
        f'<span class="num">{e(right_score)}</span> {right}'
        f'<span class="win-mark">{mark}</span></span>'
    )


def kickoff_label(taiwan_time: str) -> str:
    date_part, time_part = taiwan_time.split(" ")
    _year, month, day = date_part.split("/")
    return f"{int(month)}/{int(day)} {time_part} 台灣時間"


def kickoff_html(taiwan_time: str) -> str:
    date_part, time_part = taiwan_time.split(" ")
    _year, month, day = date_part.split("/")
    return (
        f'<span class="kickoff-main num">{int(month)}/{int(day)} {e(time_part)}</span>'
        f'<span class="kickoff-tz">台灣時間</span>'
    )


def short_date(taiwan_date: str) -> str:
    _year, month, day = taiwan_date.split("/")
    return f"{int(month)}/{int(day)}"


def line_text(data) -> str:
    line = (data.get("lines") or {}).get("international") or {}
    spread = line.get("spreadHome")
    total = line.get("total")
    if spread is None or total is None:
        return ""
    home = data["game"]["home"]["name"]
    away = data["game"]["away"]["name"]
    if spread < 0:
        side = f"{home}讓 {n(abs(spread))} 分"
    elif spread > 0:
        side = f"{away}讓 {n(spread)} 分"
    else:
        side = "讓分平手"
    return f"國際盤參考：{side}、大小 {n(total)} 分"


def taiwan_line_note(data) -> str:
    taiwan = (data.get("lines") or {}).get("taiwan") or {}
    if any(key in taiwan for key in ("spreadHome", "total", "spread", "code")):
        bits = []
        if taiwan.get("code"):
            bits.append(f"編號 {taiwan['code']}")
        if taiwan.get("spreadHome") is not None:
            bits.append(f"讓分 {n(taiwan['spreadHome'])}")
        if taiwan.get("total") is not None:
            bits.append(f"大小 {n(taiwan['total'])}")
        if bits:
            return "台灣運彩參考：" + "、".join(bits)
    return ""


def h2h_record(data) -> tuple[int, int, int]:
    away_key = data["game"]["away"]["key"]
    home_key = data["game"]["home"]["key"]
    away_wins = home_wins = ties = 0
    for game in data.get("h2h") or []:
        if game.get("winner") == away_key:
            away_wins += 1
        elif game.get("winner") == home_key:
            home_wins += 1
        else:
            ties += 1
    return away_wins, home_wins, ties


def names_map(data) -> dict:
    return {
        data["game"]["away"]["key"]: data["game"]["away"]["name"],
        data["game"]["home"]["key"]: data["game"]["home"]["name"],
    }


def monogram(name: str) -> str:
    return e(name[:1] if name else "")


def injury_count(team) -> int:
    return len(team.get("injuries") or [])


def ats_spread(team) -> str:
    ats = team.get("ats") or {}
    spread = ats.get("spread") or {}
    miss = ats.get("missLabel") or "倒"
    text = f"{ni(spread.get('over'))} 過 {ni(spread.get('under'))} {miss}"
    if spread.get("push"):
        text += f" {ni(spread.get('push'))} 走"
    return text


def ats_total(team) -> str:
    ats = team.get("ats") or {}
    total = ats.get("total") or {}
    text = f"{ni(total.get('over'))} 大 {ni(total.get('under'))} 小"
    if total.get("push"):
        text += f" {ni(total.get('push'))} 走"
    return text


def pair_avg(avg) -> str:
    if not avg:
        return ""
    return f"平均得分 {n(avg.get('scored'))}、平均失分 {n(avg.get('conceded'))}"


def more_block(detail_html: str) -> str:
    return f"""<details class="more">
      <summary>
        <span class="when-closed">看更多明細 ▼</span>
        <span class="when-open">收合 ▲</span>
      </summary>
      <div class="more-body">{detail_html}</div>
    </details>"""


def compare_head(data) -> str:
    away = data.get("compareHeader", {}).get("away") or f"{data['game']['away']['name']}（客）"
    home = data.get("compareHeader", {}).get("home") or f"{data['game']['home']['name']}（主）"
    return f'<div class="compare-head"><span class="away">{e(away)}</span><span class="home">{e(home)}</span></div>'


def color_legend(data) -> str:
    away = data.get("compareHeader", {}).get("away") or f"{data['game']['away']['name']}（客）"
    home = data.get("compareHeader", {}).get("home") or f"{data['game']['home']['name']}（主）"
    return f"""<div class="color-legend">
      <span><i class="dot away" aria-hidden="true"></i>{e(away)}</span>
      <span><i class="dot home" aria-hidden="true"></i>{e(home)}</span>
    </div>"""


def bar_row(label, away_value, home_value, away_text=None, home_text=None, away_name="", home_name="") -> str:
    if away_value is None and home_value is None:
        return ""
    away_num = float(away_value or 0)
    home_num = float(home_value or 0)
    peak = max(away_num, home_num, 1)
    away_w = max(8, round(away_num / peak * 100))
    home_w = max(8, round(home_num / peak * 100))
    left = away_text if away_text is not None else n(away_value)
    right = home_text if home_text is not None else n(home_value)
    return f"""<div class="bar-block">
      <div class="bar-label">{e(label)}</div>
      <div class="bar-side">
        <div class="bar-meta"><span>{e(away_name)}　<span class="num">{e(left)}</span></span></div>
        <div class="bar-track away"><span style="width:{away_w}%"></span></div>
      </div>
      <div class="bar-side">
        <div class="bar-meta"><span>{e(home_name)}　<span class="num">{e(right)}</span></span></div>
        <div class="bar-track home"><span style="width:{home_w}%"></span></div>
      </div>
    </div>"""


def metric_row(label, away, home) -> str:
    if away in (None, "") and home in (None, ""):
        return ""
    return f"""<div class="metric-row">
      <div class="metric-val away num">{away}</div>
      <div class="metric-lab">{e(label)}</div>
      <div class="metric-val home num">{home}</div>
    </div>"""


def switcher(current: str) -> str:
    links = []
    for key, meta in STYLES.items():
        current_attr = ' aria-current="page"' if key == current else ""
        links.append(f'<a href="{meta["file"]}"{current_attr}>{e(meta["label"])}</a>')
    return f"""<div class="proto-switch" role="navigation" aria-label="原型方案切換">
      <a class="hub-link" href="index.html">三案總覽</a>
      {''.join(links)}
    </div>"""


def live_preview(data) -> str:
    game = data["game"]
    away = game["away"]["name"]
    home = game["home"]["name"]
    date_part, time_part = game["taiwanTime"].split(" ")
    _year, month, day = date_part.split("/")
    stamp = f"{int(month)}/{int(day)} {time_part}"
    return f"""<aside class="live-preview" aria-label="NBA 即時比分卡片預覽">
      <p class="live-kicker">即將推出的「NBA 即時比分」會從這張卡片連進本場數據頁</p>
      <a class="live-card" href="#overview">
        <span class="num">{e(stamp)}</span>
        <span>{e(game["status"])}</span>
        <strong>{e(away)}（客）對 {e(home)}（主）</strong>
        <span class="live-go">查看兩隊數據 →</span>
      </a>
    </aside>"""


def top_nav() -> str:
    return """<header class="top-nav">
      <a class="brand" href="index.html">運彩101</a>
      <span class="crumb">NBA 美國職籃</span>
    </header>"""


def sticky_nav() -> str:
    items = [
        ("#overview", "快覽"),
        ("#h2h", "三年交手"),
        ("#injuries", "傷兵"),
        ("#venue", "攻守"),
        ("#form", "近況"),
    ]
    links = "".join(f'<a href="{href}">{label}</a>' for href, label in items)
    return f'<nav class="anchor-bar" aria-label="本頁段落">{links}</nav>'


def hero_spacious(data, line) -> str:
    game = data["game"]
    away, home = game["away"], game["home"]
    city = game.get("city") or ""
    city_html = f'<p class="venue">比賽城市　{e(city)}</p>' if city and not any("A" <= ch <= "z" for ch in city) else ""
    return f"""<section class="hero hero-spacious">
      <h1 class="matchup-title">{e(away["name"])}（客）對 {e(home["name"])}（主）</h1>
      <div class="hero-side away">
        <div class="mono" aria-hidden="true">{monogram(away["name"])}</div>
        <p class="team-name">{e(away["name"])}</p>
        <span class="pill">客場</span>
        <p class="badge">{e(away.get("badge") or "")}</p>
        <p class="record">全季 {e(data["away"]["season"]["record"])}</p>
      </div>
      <div class="hero-mid">
        <p class="status-pill">{e(game["status"])}</p>
        <p class="kickoff">{kickoff_html(game["taiwanTime"])}</p>
        <p class="vs">對</p>
        <p class="season hide-sm">{e(game["season"])} 球季　{e(game["format"])}</p>
        {city_html}
      </div>
      <div class="hero-side home">
        <div class="mono" aria-hidden="true">{monogram(home["name"])}</div>
        <p class="team-name">{e(home["name"])}</p>
        <span class="pill home">主場</span>
        <p class="badge">{e(home.get("badge") or "")}</p>
        <p class="record">全季 {e(data["home"]["season"]["record"])}</p>
      </div>
      <p class="line-strip">{e(line)}</p>
    </section>"""


def hero_compact(data, line) -> str:
    game = data["game"]
    away, home = game["away"], game["home"]
    return f"""<section class="hero hero-compact">
      <h1 class="matchup-title">{e(away["name"])}（客）對 {e(home["name"])}（主）</h1>
      <div class="compact-row">
        <div class="compact-team">
          <div class="mono sm" aria-hidden="true">{monogram(away["name"])}</div>
          <p class="team-name">{e(away["name"])}</p>
        </div>
        <p class="vs">對</p>
        <div class="compact-team home">
          <p class="team-name">{e(home["name"])}</p>
          <div class="mono sm" aria-hidden="true">{monogram(home["name"])}</div>
        </div>
        <div class="compact-meta away">
          <span class="pill">客場</span>
          <p class="record">全季 {e(data["away"]["season"]["record"])}</p>
        </div>
        <div class="compact-mid">
          <p class="status-pill">{e(game["status"])}</p>
          <p class="kickoff">{kickoff_html(game["taiwanTime"])}</p>
        </div>
        <div class="compact-meta home">
          <span class="pill home">主場</span>
          <p class="record">全季 {e(data["home"]["season"]["record"])}</p>
        </div>
      </div>
      <p class="line-strip">{e(line)}</p>
    </section>"""


def overview_section(data, dense=False) -> str:
    away_w, home_w, ties = h2h_record(data)
    away, home = data["away"], data["home"]
    tiles = [
        ("三年交手", f"{data['game']['away']['name']} {away_w} 勝<br>{data['game']['home']['name']} {home_w} 勝", f"共 {len(data.get('h2h') or [])} 場"),
        ("本場主客場平均得分", f"{data['game']['away']['name']} 客場平均得分 {n(away['away']['avg']['scored'])}<br>{data['game']['home']['name']} 主場平均得分 {n(home['home']['avg']['scored'])}", "本場主客場"),
        ("傷兵人數", f"{data['game']['away']['name']} {injury_count(away)} 人<br>{data['game']['home']['name']} {injury_count(home)} 人", "官方傷兵名單"),
        ("近十場國際盤讓分", f"{data['game']['away']['name']} {ats_spread(away)}<br>{data['game']['home']['name']} {ats_spread(home)}", "近十場"),
        ("近十場戰績", f"{data['game']['away']['name']} {away['last10']['record']}<br>{data['game']['home']['name']} {home['last10']['record']}", "近十場"),
    ]
    cards = "".join(
        f'<article class="stat-tile"><p class="stat-label">{e(label)}</p><p class="stat-value">{value}</p><p class="stat-scope">{e(scope)}</p></article>'
        for label, value, scope in tiles
    )
    extra = more_block(
        f"""<p>{e(data['game']['away']['name'])}全季客場 {e(away['away']['record'])}，已打 {ni(away['away']['games'])} 場，{e(pair_avg(away['away']['avg']))}。</p>
        <p>{e(data['game']['home']['name'])}全季主場 {e(home['home']['record'])}，已打 {ni(home['home']['games'])} 場，{e(pair_avg(home['home']['avg']))}。</p>
        <p>三年交手合計分平均 {n(data.get('h2hAverageTotal'))} 分。</p>"""
    )
    return f"""<section class="block" id="overview" tabindex="-1">
      <h2>本場數據快覽</h2>
      <div class="stat-grid">{cards}</div>
      {extra}
    </section>"""


def h2h_card(game, names) -> str:
    away = names[game["awayKey"]]
    home = names[game["homeKey"]]
    ot = "　延長賽" if game.get("overtime") else ""
    return f"""<article class="h2h-card">
      <p class="meta">{e(game["taiwanDate"])}　{e(game["season"])}{ot}</p>
      <p class="meta">{e(away)} 客場　{e(home)} 主場</p>
      <p class="score">{named_score(away, game["awayScore"], home, game["homeScore"])}</p>
      <p class="meta">合計 <span class="num">{ni(game["total"])}</span> 分，分差 <span class="num">{ni(game["margin"])}</span> 分</p>
    </article>"""


def h2h_detail(game, names) -> str:
    away = names[game["awayKey"]]
    home = names[game["homeKey"]]
    labels = ["一", "二", "三", "四", "五", "六"]
    def q(arr):
        return "、".join(f"第{labels[i] if i < len(labels) else i+1}節 {v}" for i, v in enumerate(arr or []))
    periods = ""
    if game.get("awayPeriods"):
        periods += f'<p class="meta">{e(away)}：{e(q(game["awayPeriods"]))}</p>'
    if game.get("homePeriods"):
        periods += f'<p class="meta">{e(home)}：{e(q(game["homePeriods"]))}</p>'
    ot = ""
    if game.get("overtime"):
        ot = f'<p class="meta">正規時間 {named_score(away, game["regAway"], home, game["regHome"])}</p>'
    return f"""<article class="h2h-card">
      <p class="meta">{e(game["taiwanDate"])}　{e(game["season"])}</p>
      <p class="score">{named_score(away, game["awayScore"], home, game["homeScore"])}</p>
      {ot}{periods}
    </article>"""


def h2h_section(data) -> str:
    names = names_map(data)
    games = data.get("h2h") or []
    away_w, home_w, ties = h2h_record(data)
    preview = games[:3]
    preview_html = "".join(h2h_card(g, names) for g in preview)
    detail_html = "".join(h2h_detail(g, names) for g in games)
    tie_bit = f"、平手 {ties} 場" if ties else ""
    return f"""<section class="block" id="h2h" tabindex="-1">
      <h2>三年交手紀錄</h2>
      <p class="lead">含今年、去年、前年，共 <span class="num">{len(games)}</span> 場。{e(data['game']['away']['name'])} <span class="num">{away_w}</span> 勝、{e(data['game']['home']['name'])} <span class="num">{home_w}</span> 勝{tie_bit}。合計分平均 <span class="num">{n(data.get('h2hAverageTotal'))}</span> 分。</p>
      <div class="h2h-list">{preview_html}</div>
      {more_block(f'<h3>全部交手與各節比分</h3><div class="h2h-list">{detail_html}</div>')}
    </section>"""


def injury_list(team) -> str:
    injuries = team.get("injuries") or []
    if not injuries:
        return f'<p class="empty">{e(team["name"])}：官方尚未公布傷兵名單</p>'
    items = "".join(
        f'<li><span class="player">{e(item["name"])}</span><span class="status">{e(item["status"])}</span></li>'
        for item in injuries
    )
    return f'<ul class="injury-list">{items}</ul>'


def starters_text(team) -> str:
    starters = team.get("starters") or {}
    if starters.get("changed"):
        entered = "、".join(starters.get("entered") or []) or "無"
        left = "、".join(starters.get("left") or []) or "無"
        date = starters.get("lastTaiwanDate") or ""
        return f"上一場先發有變動（{e(date)}）：進入 {e(entered)}；離開 {e(left)}。"
    return e(starters.get("text") or "先發資料未提供")


def injuries_section(data) -> str:
    away, home = data["away"], data["home"]
    updated = data.get("injuryUpdated")
    updated_html = f'<p class="note">傷兵更新時間　{e(updated)}</p>' if updated else ""
    detail = f"""<div class="two-col">
      <div>
        <h3>{e(away['name'])}（客）近三場突然沒上場</h3>
        <p>{e('、'.join(away.get('recentMissed') or []) or '無')}</p>
        <h3>{e(away['name'])}（客）先發</h3>
        <p>{starters_text(away)}</p>
      </div>
      <div>
        <h3>{e(home['name'])}（主）近三場突然沒上場</h3>
        <p>{e('、'.join(home.get('recentMissed') or []) or '無')}</p>
        <h3>{e(home['name'])}（主）先發</h3>
        <p>{starters_text(home)}</p>
      </div>
    </div>"""
    return f"""<section class="block" id="injuries" tabindex="-1">
      <h2>傷兵與先發</h2>
      <div class="two-col injury-cols">
        <div class="injury-card">
          <h3>{e(away['name'])}（客）</h3>
          {injury_list(away)}
          <p class="note">{starters_text(away)}</p>
        </div>
        <div class="injury-card">
          <h3>{e(home['name'])}（主）</h3>
          {injury_list(home)}
          <p class="note">{starters_text(home)}</p>
        </div>
      </div>
      {updated_html}
      {more_block(detail)}
    </section>"""


def venue_section(data) -> str:
    away, home = data["away"], data["home"]
    away_label = f"{away['name']}（客）"
    home_label = f"{home['name']}（主）"
    rows = [
        bar_row("平均得分", away["away"]["avg"]["scored"], home["home"]["avg"]["scored"], away_name=away_label, home_name=home_label),
        bar_row("平均失分", away["away"]["avg"]["conceded"], home["home"]["avg"]["conceded"], away_name=away_label, home_name=home_label),
        bar_row("勝場", away["away"]["wins"], home["home"]["wins"], ni(away["away"]["wins"]), ni(home["home"]["wins"]), away_label, home_label),
        bar_row("敗場", away["away"]["losses"], home["home"]["losses"], ni(away["away"]["losses"]), ni(home["home"]["losses"]), away_label, home_label),
    ]
    detail = f"""{compare_head(data)}
      {metric_row(f"{away['name']} 主場平均得分／{home['name']} 客場平均得分", n(away['home']['avg']['scored']), n(home['away']['avg']['scored']))}
      {metric_row(f"{away['name']} 主場平均失分／{home['name']} 客場平均失分", n(away['home']['avg']['conceded']), n(home['away']['avg']['conceded']))}
      {metric_row("全季平均得分", n(away['season']['avg']['scored']), n(home['season']['avg']['scored']))}
      {metric_row("全季平均失分", n(away['season']['avg']['conceded']), n(home['season']['avg']['conceded']))}
      <p class="note">{e(away['name'])} 客場平均得分 {n(away['away']['avg']['scored'])}，全季客場 {e(away['away']['record'])}，共 {ni(away['away']['games'])} 場。</p>
      <p class="note">{e(home['name'])} 主場平均得分 {n(home['home']['avg']['scored'])}，全季主場 {e(home['home']['record'])}，共 {ni(home['home']['games'])} 場。</p>"""
    return f"""<section class="block" id="venue" tabindex="-1">
      <h2>主客場攻守對照</h2>
      <p class="lead">{e(away['name'])} 客場平均得分 {n(away['away']['avg']['scored'])}、平均失分 {n(away['away']['avg']['conceded'])}；{e(home['name'])} 主場平均得分 {n(home['home']['avg']['scored'])}、平均失分 {n(home['home']['avg']['conceded'])}。</p>
      {color_legend(data)}
      <div class="bars">{''.join(rows)}</div>
      {more_block(detail)}
    </section>"""


def recent_game_line(team, row) -> str:
    ot = "，延長" if row.get("overtime") else ""
    return (
        f'<li><span class="meta">{e(row["taiwanDate"])}　{e(row["side"])}　{e(row.get("opp") or "")}</span>'
        f'{named_score(team["name"], row["scored"], row.get("opp") or "對手", row["conceded"])}{ot}</li>'
    )


def form_section(data) -> str:
    away, home = data["away"], data["home"]
    taiwan = taiwan_line_note(data)
    taiwan_html = f'<p class="note">{e(taiwan)}</p>' if taiwan else ""
    recent_away = "".join(recent_game_line(away, row) for row in (away.get("recentScores") or []))
    recent_home = "".join(recent_game_line(home, row) for row in (home.get("recentScores") or []))
    detail = f"""<div class="two-col">
      <div>
        <h3>{e(away['name'])}（客）近五場比分</h3>
        <ul class="recent-list">{recent_away}</ul>
        <p>近五場 {e(away['last5']['record'])}，{e(pair_avg(away['last5']['avg']))}。</p>
      </div>
      <div>
        <h3>{e(home['name'])}（主）近五場比分</h3>
        <ul class="recent-list">{recent_home}</ul>
        <p>近五場 {e(home['last5']['record'])}，{e(pair_avg(home['last5']['avg']))}。</p>
      </div>
    </div>
    <p class="note">近況列表只列出資料裡已收錄的最近場次；近十場勝負與過／倒用近十場合計。</p>"""
    return f"""<section class="block" id="form" tabindex="-1">
      <h2>近況與國際盤過盤</h2>
      {compare_head(data)}
      {metric_row("近十場戰績", e(away['last10']['record']), e(home['last10']['record']))}
      {metric_row("近十場平均得分", n(away['last10']['avg']['scored']), n(home['last10']['avg']['scored']))}
      {metric_row("近十場平均失分", n(away['last10']['avg']['conceded']), n(home['last10']['avg']['conceded']))}
      {metric_row("近十場國際盤讓分", e(ats_spread(away)), e(ats_spread(home)))}
      {metric_row("近十場國際盤大小", e(ats_total(away)), e(ats_total(home)))}
      <p class="note">過／倒只用國際盤，走盤另計。台灣運彩盤口不列入這些統計。</p>
      {taiwan_html}
      {more_block(detail)}
    </section>"""


def rest_text(team) -> str:
    rest = team.get("rest") or {}
    if rest.get("restDays") is None:
        return ""
    b2b = "是連兩天出賽" if rest.get("backToBack") else "不是連兩天出賽"
    last = ""
    if rest.get("lastTaiwanDate"):
        last = f"上一場 {rest['lastTaiwanDate']} {rest.get('lastSide') or ''} 對 {rest.get('lastOpp') or ''}"
        if rest.get("lastCity") and not any("A" <= ch <= "z" for ch in str(rest.get("lastCity"))):
            last += f"，在{rest['lastCity']}"
        last += "。"
    return (
        f"{team['name']}休息完整 {ni(rest['restDays'])} 天，距上一場 {n(rest.get('hoursSince'))} 小時，"
        f"{b2b}，近 7 天 {ni(rest.get('gamesLast7'))} 場，近 10 天 {ni(rest.get('gamesLast10'))} 場。{last}"
    )


def player_table(team) -> str:
    players = team.get("players") or []
    if not players:
        return ""
    rows = "".join(
        f"<tr><td>{e(p['name'])}</td><td class='num'>{ni(p['games'])}</td><td class='num'>{ni(p['starts'])}</td>"
        f"<td class='num'>{n(p['mpg'])}</td><td class='num'>{n(p['ppg'])}</td><td class='num'>{n(p['rpg'])}</td>"
        f"<td class='num'>{n(p['apg'])}</td><td class='num'>{n(p['tpm'])}</td></tr>"
        for p in players
    )
    return f"""<div class="table-wrap" tabindex="0" role="region" aria-label="{e(team['name'])}全季主力">
      <table>
      <thead><tr><th>球員</th><th class="num">場次</th><th class="num">先發</th><th class="num">分鐘</th><th class="num">得分</th><th class="num">籃板</th><th class="num">助攻</th><th class="num">三分命中</th></tr></thead>
      <tbody>{rows}</tbody>
    </table></div>"""


def common_block(data) -> str:
    rows = data.get("commonOpponents") or []
    if not rows:
        return ""
    cards = []
    for row in rows:
        def games(side, team_name):
            bits = []
            for game in side.get("games") or []:
                bits.append(
                    f"{game['taiwanDate']} {game['side']} "
                    + named_score(game.get("team") or team_name, game["scored"], game.get("opp") or row["oppName"], game["conceded"])
                )
            return "<br>".join(bits)
        cards.append(
            f"""<article class="common-card">
              <h3>共同對手　{e(row['oppName'])}</h3>
              {compare_head(data)}
              <div class="two-col">
                <p>{e(row['awayTeam']['record'])}<br>{games(row['awayTeam'], data['away']['name'])}</p>
                <p>{e(row['homeTeam']['record'])}<br>{games(row['homeTeam'], data['home']['name'])}</p>
              </div>
            </article>"""
        )
    return "<h3>共同對手（全季，最近五隊）</h3>" + "".join(cards)


def referee_text(data) -> str:
    referee = data.get("referee") or {}
    crew = referee.get("crew") or []
    if not crew:
        return "官方尚未公布裁判名單"
    names = "、".join(str(item) for item in crew if item)
    return f"本場裁判：{names}" if names else "官方尚未公布裁判名單"


def advanced_section(data) -> str:
    away, home = data["away"], data["home"]
    q_labels = ["第一節", "第二節", "第三節", "第四節"]
    quarter_rows = []
    if away.get("quarters") and home.get("quarters"):
        for i, label in enumerate(q_labels):
            aq = away["quarters"]["quarters"][i]
            hq = home["quarters"]["quarters"][i]
            quarter_rows.append(
                metric_row(
                    f"全季{label}",
                    f"得 {n(aq['scored'])}、失 {n(aq['conceded'])}",
                    f"得 {n(hq['scored'])}、失 {n(hq['conceded'])}",
                )
            )
    factor_rows = []
    factors = [
        ("全季投籃命中（三分加權）", "efg", True),
        ("全季對手投籃命中（三分加權）", "oppEfg", True),
        ("全季兩分命中率", "twoPct", True),
        ("全季三分命中率", "threePct", True),
        ("全季三分球出手比例", "threeShare", True),
        ("全季罰球命中率", "ftPct", True),
        ("全季平均罰球出手", "ftaPerGame", False),
        ("全季搶回自己籃板比例", "orbRate", True),
        ("全季守住防守籃板比例", "drbRate", True),
        ("全季平均失誤", "tovPerGame", False),
        ("全季讓對手失誤", "oppTovPerGame", False),
        ("全季平均犯規", "foulsPerGame", False),
        ("全季進球有人助攻比例", "astRate", True),
    ]
    if away.get("factors") and home.get("factors"):
        for label, key, pct in factors:
            av, hv = away["factors"].get(key), home["factors"].get(key)
            if av is None and hv is None:
                continue
            factor_rows.append(
                metric_row(label, f"{n(av)}％" if pct else n(av), f"{n(hv)}％" if pct else n(hv))
            )
    preview = f"""{compare_head(data)}
      {metric_row("全季進攻節奏快慢", n(away.get("pace")), n(home.get("pace")))}
      {metric_row("全季平均得分", n(away['season']['avg']['scored']), n(home['season']['avg']['scored']))}
      {metric_row("全季平均失分", n(away['season']['avg']['conceded']), n(home['season']['avg']['conceded']))}
      {metric_row("全季場均淨勝分", n(away['season'].get('net')), n(home['season'].get('net')))}
      {metric_row("全季贏球平均贏幾分", n(away.get("winMargin")), n(home.get("winMargin")))}
      {metric_row("全季輸球平均輸幾分", n(away.get("lossMargin")), n(home.get("lossMargin")))}"""
    detail = f"""{compare_head(data)}
      {''.join(quarter_rows)}
      {metric_row("全季上半場", pair_avg(away['quarters']['firstHalf']).replace('平均得分','得').replace('平均失分','失') if away.get('quarters') else '', pair_avg(home['quarters']['firstHalf']).replace('平均得分','得').replace('平均失分','失') if home.get('quarters') else '')}
      {metric_row("全季下半場", f"得 {n(away['quarters']['secondHalf']['scored'])}、失 {n(away['quarters']['secondHalf']['conceded'])}", f"得 {n(home['quarters']['secondHalf']['scored'])}、失 {n(home['quarters']['secondHalf']['conceded'])}")}
      {metric_row("全季五分以內場次", ni(away['quarters'].get('close5')), ni(home['quarters'].get('close5')))}
      {metric_row("全季十分以上場次", ni(away['quarters'].get('blow10')), ni(home['quarters'].get('blow10')))}
      {metric_row("全季延長賽場次", ni(away['quarters'].get('overtime')), ni(home['quarters'].get('overtime')))}
      <h3>全季勝分差分布</h3>
      {compare_head(data)}
      {metric_row("贏 1–5 分", ni(away['marginDist']['win1to5']), ni(home['marginDist']['win1to5']))}
      {metric_row("贏 6–10 分", ni(away['marginDist']['win6to10']), ni(home['marginDist']['win6to10']))}
      {metric_row("贏 11 分以上", ni(away['marginDist']['win11plus']), ni(home['marginDist']['win11plus']))}
      {metric_row("輸 1–5 分", ni(away['marginDist']['loss1to5']), ni(home['marginDist']['loss1to5']))}
      {metric_row("輸 6–10 分", ni(away['marginDist']['loss6to10']), ni(home['marginDist']['loss6to10']))}
      {metric_row("輸 11 分以上", ni(away['marginDist']['loss11plus']), ni(home['marginDist']['loss11plus']))}
      <h3>全季投籃、籃板與失誤</h3>
      {compare_head(data)}
      {''.join(factor_rows)}
      {metric_row("全季禁區得分", f"得 {n(away['factors']['paint'])}、失 {n(away['factors']['oppPaint'])}", f"得 {n(home['factors']['paint'])}、失 {n(home['factors']['oppPaint'])}")}
      {metric_row("全季快攻得分", f"得 {n(away['factors']['fast'])}、失 {n(away['factors']['oppFast'])}", f"得 {n(home['factors']['fast'])}、失 {n(home['factors']['oppFast'])}")}
      {metric_row("全季失誤後得分", f"得 {n(away['factors']['ptsOffTov'])}、失 {n(away['factors']['oppPtsOffTov'])}", f"得 {n(home['factors']['ptsOffTov'])}、失 {n(home['factors']['oppPtsOffTov'])}")}
      <h3>全季替補得分</h3>
      {compare_head(data)}
      {metric_row("全季替補平均得分", n(away['bench']['bench']), n(home['bench']['bench']))}
      {metric_row("全季替補得分比例", f"{n(away['bench']['share'])}％", f"{n(home['bench']['share'])}％")}
      <h3>休息與賽程</h3>
      <p>{e(rest_text(away))}</p>
      <p>{e(rest_text(home))}</p>
      {common_block(data)}
      <h3>{e(away['name'])}全季主力</h3>
      {player_table(away)}
      <h3>{e(home['name'])}全季主力</h3>
      {player_table(home)}
      <p>{referee_text(data)}</p>
      <p class="note">{e((data.get('notes') or {}).get('estimated') or '')}</p>"""
    return f"""<section class="block" id="advanced" tabindex="-1">
      <h2>進階數據與比賽資訊</h2>
      <p class="lead">以下不重複上方已列出的交手、傷兵、主客場平均與近十場過／倒。</p>
      {preview}
      {more_block(detail)}
    </section>"""


def page_js() -> str:
    return """<script>
    (function () {
      var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.querySelectorAll("details.more").forEach(function (box) {
        box.addEventListener("toggle", function () {
          if (box.open) return;
          var section = box.closest("section");
          if (!section) return;
          section.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        });
      });
      var links = Array.prototype.slice.call(document.querySelectorAll(".anchor-bar a"));
      var sections = links.map(function (link) { return document.querySelector(link.getAttribute("href")); }).filter(Boolean);
      function mark() {
        var current = sections[0];
        var y = window.scrollY + 120;
        sections.forEach(function (section) {
          if (section.offsetTop <= y) current = section;
        });
        links.forEach(function (link) {
          var on = current && link.getAttribute("href") === "#" + current.id;
          link.classList.toggle("is-active", on);
          if (on) link.setAttribute("aria-current", "true");
          else link.removeAttribute("aria-current");
        });
      }
      document.addEventListener("scroll", mark, { passive: true });
      mark();
    })();
    </script>"""


def shared_css() -> str:
    return f"""
    :root {{
      --font: {FONT};
      --away: #2563EB;
      --home: #D97706;
    }}
    * {{ box-sizing: border-box; }}
    html {{ scroll-behavior: smooth; }}
    @media (prefers-reduced-motion: reduce) {{
      html {{ scroll-behavior: auto; }}
      * {{ transition: none !important; }}
    }}
    body {{
      margin: 0;
      font-family: var(--font);
      line-height: 1.5;
      overflow-x: visible;
    }}
    img, svg {{ max-width: 100%; }}
    .num, .scoreline, .kickoff, .stat-value, .bar-num, .metric-val, td, th {{
      font-variant-numeric: tabular-nums;
    }}
    a {{ color: inherit; }}
    .wrap {{
      width: min(1080px, calc(100% - 24px));
      margin: 0 auto;
      padding-bottom: 48px;
    }}
    .proto-switch {{
      position: sticky;
      top: 0;
      z-index: 40;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      padding: 8px 12px;
      font-size: 12px;
    }}
    .proto-switch a {{
      text-decoration: none;
      padding: 6px 10px;
      border-radius: 999px;
      border: 1px solid transparent;
    }}
    .top-nav {{
      height: 44px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 0 4px;
    }}
    .brand {{ font-weight: 700; text-decoration: none; }}
    .crumb {{ color: #475569; }}
    .hero {{
      border-radius: 20px;
      padding: 20px 16px 16px;
    }}
    .hero-side {{ text-align: center; }}
    .hero-spacious {{
      display: grid;
      grid-template-columns: 1fr 1.2fr 1fr;
      gap: 8px;
      align-items: center;
      padding: 16px 10px 12px;
    }}
    .matchup-title {{
      grid-column: 1 / -1;
      margin: 0 0 8px;
      text-align: center;
      font-size: 18px;
      line-height: 1.3;
    }}
    .mono {{
      width: 56px;
      height: 56px;
      margin: 0 auto 6px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      font-size: 22px;
      font-weight: 700;
      border: 2px solid currentColor;
    }}
    .mono.sm {{ width: 40px; height: 40px; font-size: 16px; margin: 0; }}
    .team-name {{
      margin: 0;
      font-size: 24px;
      line-height: 1.2;
      font-weight: 700;
    }}
    .pill {{
      display: inline-block;
      margin-top: 6px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      white-space: nowrap;
    }}
    .badge, .record, .season, .venue, .note, .lead, .meta, .stat-scope, .stat-label {{
      margin: 4px 0 0;
      font-size: 13px;
    }}
    .record {{ white-space: nowrap; }}
    .hero-mid {{ text-align: center; }}
    .kickoff {{ font-size: 15px; font-weight: 700; margin: 6px 0; display: grid; gap: 2px; justify-items: center; }}
    .kickoff-tz {{ font-size: 12px; font-weight: 600; }}
    .venue {{ white-space: nowrap; }}
    .vs {{ margin: 0; letter-spacing: 0.12em; font-weight: 700; }}
    .status-pill {{
      display: inline-block;
      margin: 0;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
    }}
    .line-strip {{
      grid-column: 1 / -1;
      margin: 8px 0 0;
      padding: 8px 10px;
      border-radius: 12px;
      text-align: center;
      font-size: 13px;
    }}
    .hero-compact {{
      padding: 10px;
    }}
    .hero-compact .matchup-title {{ font-size: 16px; margin-bottom: 6px; }}
    .compact-row {{
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      gap: 6px 8px;
      align-items: center;
    }}
    .compact-team {{ display: flex; gap: 6px; align-items: center; min-width: 0; }}
    .compact-team.home {{ justify-content: flex-end; text-align: right; }}
    .compact-meta {{ min-width: 0; }}
    .compact-meta.home {{ text-align: right; }}
    .compact-row > .vs {{ margin: 0; font-size: 18px; }}
    .hero-compact .team-name {{ font-size: 20px; white-space: nowrap; }}
    .hero-compact .record {{ font-size: 11px; }}
    .hero-compact .vs {{ font-size: 18px; margin: 0 0 4px; }}
    .hero-compact .pill {{ margin-top: 2px; }}
    .anchor-bar {{
      position: sticky;
      top: 72px;
      z-index: 30;
      height: 44px;
      display: flex;
      gap: 4px;
      align-items: center;
      margin: 10px 0;
    }}
    .anchor-bar a {{
      flex: 1 0 auto;
      text-align: center;
      text-decoration: none;
      font-size: 13px;
      padding: 8px 6px;
      border-radius: 10px;
    }}
    .block {{
      margin: 16px 0;
      padding: 16px;
      border-radius: 16px;
      scroll-margin-top: 96px;
      min-width: 0;
    }}
    .block h2 {{ margin: 0 0 12px; font-size: 20px; }}
    .block h3 {{ margin: 14px 0 8px; font-size: 15px; }}
    .stat-grid {{
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }}
    .stat-tile {{ padding: 12px; border-radius: 14px; }}
    .stat-value {{ font-weight: 700; font-size: 13px; margin: 4px 0 0; line-height: 1.35; }}
    .compare-head {{
      display: flex;
      justify-content: space-between;
      gap: 8px;
      font-weight: 700;
      margin: 8px 0;
    }}
    .metric-row {{
      display: grid;
      grid-template-columns: 1fr 1.2fr 1fr;
      gap: 8px;
      align-items: center;
      margin: 8px 0;
    }}
    .metric-val.away, .compare-head .away {{ text-align: left; }}
    .metric-val.home, .compare-head .home {{ text-align: right; }}
    .metric-lab, .bar-label {{ text-align: center; font-size: 12px; }}
    .color-legend {{
      display: flex;
      justify-content: space-between;
      gap: 12px;
      margin: 8px 0 12px;
      font-weight: 700;
    }}
    .color-legend span {{ display: inline-flex; align-items: center; gap: 6px; }}
    .dot {{
      width: 10px;
      height: 10px;
      border-radius: 50%;
      display: inline-block;
    }}
    .dot.away {{ background: var(--away); }}
    .dot.home {{ background: var(--home); }}
    .bar-block {{ margin: 12px 0; }}
    .bar-side {{ margin: 6px 0; }}
    .bar-meta {{
      display: flex;
      justify-content: flex-start;
      gap: 8px;
      font-size: 13px;
      margin-bottom: 4px;
    }}
    .bar-track {{
      height: 8px;
      border-radius: 999px;
      overflow: hidden;
      background: rgba(148,163,184,.25);
    }}
    .bar-track span {{ display: block; height: 100%; }}
    .bar-track.away span {{ background: var(--away); }}
    .bar-track.home span {{ background: var(--home); }}
    .two-col {{ display: grid; gap: 12px; }}
    .injury-card {{
      padding: 12px;
      border-radius: 12px;
      border: 1px solid rgba(148,163,184,.28);
    }}
    .injury-list, .recent-list {{ list-style: none; padding: 0; margin: 0; }}
    .injury-list li, .recent-list li {{
      display: flex;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 0;
      border-bottom: 1px solid rgba(148,163,184,.25);
    }}
    .h2h-card {{ padding: 10px 0; border-bottom: 1px solid rgba(148,163,184,.2); }}
    .score {{ margin: 4px 0; }}
    details.more {{ margin-top: 12px; }}
    details.more > summary {{
      list-style: none;
      cursor: pointer;
      text-align: center;
      padding: 10px;
      border-radius: 12px;
      font-weight: 600;
    }}
    details.more > summary::-webkit-details-marker {{ display: none; }}
    details.more .when-open {{ display: none; }}
    details.more[open] {{
      display: flex;
      flex-direction: column;
    }}
    details.more[open] .more-body {{ order: 1; min-width: 0; }}
    details.more[open] > summary {{ order: 2; }}
    details.more[open] .when-closed {{ display: none; }}
    details.more[open] .when-open {{ display: inline; }}
    .live-preview {{ margin: 10px 0 4px; }}
    .live-kicker {{ font-size: 12px; margin: 0 0 8px; }}
    .live-cards {{ display: grid; gap: 8px; }}
    .live-card {{
      display: grid;
      gap: 2px;
      padding: 10px 12px;
      border-radius: 12px;
      text-decoration: none;
      font-size: 13px;
    }}
    .live-go {{ font-weight: 700; }}
    .table-wrap {{
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      max-width: 100%;
      min-width: 0;
    }}
    table {{
      width: max-content;
      min-width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }}
    th, td {{ padding: 6px 8px; text-align: left; }}
    th, td.num {{ white-space: nowrap; }}
    td.num, th.num {{ text-align: right; }}
    .page-foot {{ font-size: 13px; margin-top: 20px; }}
    .hide-sm {{ display: none; }}
    @media (min-width: 900px) {{
      .hide-sm {{ display: block; }}
      .anchor-bar {{ top: 44px; }}
      .hero-spacious {{
        grid-template-columns: 1fr 1.1fr 1fr;
        align-items: center;
        padding: 20px 24px 16px;
      }}
      .hero-spacious .mono {{ width: 72px; height: 72px; font-size: 28px; }}
      .hero-spacious .team-name {{ font-size: 26px; }}
      .matchup-title {{ font-size: 22px; }}
      .two-col {{ grid-template-columns: 1fr 1fr; }}
      .injury-cols {{
        gap: 28px;
        position: relative;
      }}
      .injury-cols::before {{
        content: "";
        position: absolute;
        left: 50%;
        top: 0;
        bottom: 0;
        width: 1px;
        background: rgba(148,163,184,.35);
      }}
      .stat-grid {{ grid-template-columns: repeat(5, 1fr); }}
    }}
    """


def css_a() -> str:
    return shared_css() + """
    body { background: #F7F8FA; color: #0F172A; }
    .proto-switch { background: rgba(247,248,250,.92); border-bottom: 1px solid #E5E7EB; }
    .proto-switch a { background: #fff; border-color: #E5E7EB; color: #334155; }
    .proto-switch a[aria-current="page"] { background: #0F172A; color: #fff; }
    .top-nav, .anchor-bar { background: #F7F8FA; }
    .hero, .block, .stat-tile, .live-card { background: #fff; border: 1px solid #E5E7EB; }
    .badge, .record, .season, .venue, .note, .lead, .meta, .stat-scope, .stat-label, .crumb, .live-kicker { color: #475569; }
    .pill { background: #EFF6FF; color: #1D4ED8; }
    .pill.home { background: #FFFBEB; color: #B45309; }
    .status-pill { background: #F1F5F9; }
    .line-strip { background: #F8FAFC; border: 1px solid #E5E7EB; }
    .anchor-bar a.is-active { background: #0F172A; color: #fff; }
    details.more > summary { background: #F8FAFC; border: 1px solid #E5E7EB; }
    .hero, .block, .stat-tile, .live-card, .anchor-bar a, details.more > summary {
      transition: transform .18s ease, box-shadow .18s ease, background .18s ease;
    }
    .live-card:hover, details.more > summary:hover { transform: translateY(-1px); }
    """


def css_b() -> str:
    return shared_css() + """
    body { background: #F4F6F8; color: #111827; }
    .wrap { width: min(1120px, calc(100% - 16px)); }
    .proto-switch { background: #fff; border-bottom: 1px solid #D1D5DB; padding: 6px 8px; }
    .proto-switch a { background: #F3F4F6; border-color: #D1D5DB; }
    .proto-switch a[aria-current="page"] { background: #111827; color: #fff; }
    .top-nav { height: 36px; }
    .hero, .block, .stat-tile, .live-card { background: #fff; border: 1px solid #D1D5DB; border-radius: 10px; }
    .block { margin: 10px 0; padding: 10px; }
    .block h2 { font-size: 16px; margin-bottom: 8px; }
    .stat-grid { gap: 6px; }
    .stat-tile { padding: 8px; }
    .stat-value { font-size: 13px; }
    .badge, .record, .season, .venue, .note, .lead, .meta, .stat-scope, .stat-label, .crumb { color: #374151; }
    .metric-row, .bar-row { padding: 8px 10px; }
    .block h2 { font-size: 20px; }
    .hero-compact .team-name { font-size: 20px; }
    .pill { background: #E5E7EB; color: #111827; }
    .line-strip { background: #F9FAFB; border: 1px solid #E5E7EB; padding: 6px; }
    .anchor-bar { height: 36px; top: 34px; }
    .anchor-bar a.is-active { background: #111827; color: #fff; }
    .metric-row, .bar-row { margin: 0; padding: 6px 0; }
    .metric-row:nth-child(even), .bar-row:nth-child(even), tbody tr:nth-child(even) { background: #F9FAFB; }
    details.more > summary { background: #F3F4F6; border: 1px solid #D1D5DB; padding: 8px; }
    @media (min-width: 900px) {
      .dense-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    }
    """


def css_c() -> str:
    return shared_css() + """
    :root { --away: #38BDF8; --home: #FBBF24; }
    body { background: #0B1120; color: #F8FAFC; }
    .proto-switch { background: rgba(11,17,32,.94); border-bottom: 1px solid #1F2937; }
    .proto-switch a { background: #111827; border-color: #1F2937; color: #E2E8F0; }
    .proto-switch a[aria-current="page"] { background: #F8FAFC; color: #0B1120; }
    .top-nav, .anchor-bar { background: #0B1120; }
    .hero, .block, .stat-tile, .live-card { background: #111827; border: 1px solid #1F2937; }
    .badge, .record, .season, .venue, .note, .lead, .meta, .stat-scope, .stat-label, .crumb, .live-kicker { color: #94A3B8; }
    .pill { background: #0C4A6E; color: #E0F2FE; }
    .pill.home { background: #78350F; color: #FEF3C7; }
    .status-pill { background: #1F2937; }
    .line-strip { background: #0B1120; border: 1px solid #1F2937; }
    .anchor-bar a.is-active { background: #F8FAFC; color: #0B1120; }
    details.more > summary { background: #0B1120; border: 1px solid #1F2937; }
    .win-mark { color: #34D399; }
    """


def render_page(data, style_key: str) -> str:
    meta = STYLES[style_key]
    game = data["game"]
    line = line_text(data)
    title = f"{short_date(game['taiwanDate'])} {game['away']['name']}對{game['home']['name']} 運彩分析｜NBA 美國職籃｜運彩101"
    desc = (
        f"{game['taiwanDate']} {game['taiwanTime'][11:]}，NBA 美國職籃，"
        f"{game['away']['name']}（客）對{game['home']['name']}（主）。"
        f"三年交手、主客場平均得分與失分、傷兵與國際盤過／倒。"
    )
    dense = style_key == "b"
    hero = hero_compact(data, line) if dense else hero_spacious(data, line)
    css = {"a": css_a, "b": css_b, "c": css_c}[style_key]()
    overview = overview_section(data, dense=dense)
    body_sections = "\n".join(
        [
            overview,
            h2h_section(data),
            injuries_section(data),
            venue_section(data),
            form_section(data),
            advanced_section(data),
        ]
    )
    if dense:
        body_sections = "\n".join(
            [
                overview,
                h2h_section(data),
                injuries_section(data),
                venue_section(data),
                form_section(data),
                advanced_section(data),
            ]
        )
    return f"""<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,">
  <title>{e(title)}</title>
  <meta name="description" content="{e(desc)}">
  <style>{css}</style>
</head>
<body>
  {switcher(style_key)}
  <div class="wrap">
    {top_nav()}
    {hero}
    {sticky_nav()}
    {body_sections}
    {live_preview(data)}
    <footer class="page-foot">
      <p>本頁只整理已發生的數據。</p>
      <p>資料來源：本場真實比賽資料。產生時間依資料檔所載。</p>
    </footer>
  </div>
  {page_js()}
</body>
</html>
"""


def render_index(data) -> str:
    game = data["game"]
    cards = [
        ("style-a-clean.html", "方案 A：淺色簡約（建議）", "大對戰主視覺、清楚留白，適合先看整體閱讀節奏。"),
        ("style-b-dense.html", "方案 B：淺色高密度", "壓縮對戰列，第一屏同時看到盤口與快覽數字。"),
        ("style-c-dark.html", "方案 C：深色夜間", "同一套資訊架構，改成夜間看球用的深色對比。"),
    ]
    items = "".join(
        f'<a class="hub-card" href="{href}"><strong>{e(title)}</strong><span>{e(desc)}</span></a>'
        for href, title, desc in cards
    )
    return f"""<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,">
  <title>NBA 單場頁風格原型｜運彩101</title>
  <meta name="description" content="用同一場真實 NBA 比賽，比較三種單場數據頁風格。">
  <style>
    body {{
      margin: 0;
      font-family: {FONT};
      background: #F7F8FA;
      color: #0F172A;
    }}
    .wrap {{ width: min(880px, calc(100% - 24px)); margin: 0 auto; padding: 28px 0 48px; }}
    h1 {{ font-size: 28px; margin: 0 0 8px; }}
    p {{ color: #475569; }}
    .hub-card {{
      display: grid;
      gap: 6px;
      padding: 16px;
      margin: 12px 0;
      background: #fff;
      border: 1px solid #E5E7EB;
      border-radius: 16px;
      text-decoration: none;
      color: inherit;
    }}
    .hub-card span {{ color: #475569; }}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>NBA 單場頁風格原型</h1>
    <p>三個方案都使用同一場真實比賽：{e(short_date(game["taiwanDate"]))} {e(game["away"]["name"])}（客）對 {e(game["home"]["name"])}（主），{e(kickoff_label(game["taiwanTime"]))}，狀態 {e(game["status"])}。</p>
    {items}
  </div>
</body>
</html>
"""


def assert_clean(html_text: str, path: Path) -> None:
    banned = ["資料載入中", "ATS", "H2H", "ORtg", "DRtg", "Pace", "預測", "推薦", "主推", "必勝", "待公布", "賽前數據", "全季進攻效率", "全季防守效率", "全季淨效率", "VS"]
    for word in banned:
        if word in html_text:
            raise SystemExit(f"{path.name} 含禁用詞：{word}")
    if "看更多明細 ▼" not in html_text or "<details" not in html_text:
        raise SystemExit(f"{path.name} 缺少原生 details 展開")
    if "黃蜂" not in html_text or "老鷹" not in html_text:
        raise SystemExit(f"{path.name} 未寫入本場隊名")
    if "<h1" not in html_text or "黃蜂（客）對 老鷹（主）" not in html_text:
        raise SystemExit(f"{path.name} 缺少完整對戰 h1")


def main() -> None:
    data = json.loads(GAME_PATH.read_text(encoding="utf-8"))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    written = []
    for key, meta in STYLES.items():
        html_text = render_page(data, key)
        path = OUT_DIR / meta["file"]
        assert_clean(html_text, path)
        path.write_text(html_text, encoding="utf-8")
        written.append(path)
    index_path = OUT_DIR / "index.html"
    index_html = render_index(data)
    index_path.write_text(index_html, encoding="utf-8")
    written.append(index_path)
    print("wrote", ", ".join(str(p.relative_to(ROOT)) for p in written))
    print("game", data["game"]["id"], data["game"]["away"]["name"], data["game"]["home"]["name"])


if __name__ == "__main__":
    main()
