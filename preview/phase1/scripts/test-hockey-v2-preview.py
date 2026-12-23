#!/usr/bin/env python3
"""Render the hockey v2 preview and assert published copy, scores, and math."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "hockey-v2-preview.json"
HTML = ROOT / "hockey-v2-preview.html"
HUB_HTML = ROOT / "hockey-v2-hub.html"
HUB = ROOT / "data" / "hockey-v2" / "hub.json"
GAMES = ROOT / "data" / "hockey-v2" / "games"
NAMES = ROOT / "data" / "hockey-v2-names.json"
BUILDER = ROOT / "scripts" / "build-hockey-v2-batch.py"
GIBBERISH = re.compile(
    r"(爾伊|克卡|赫納|烏克科|夫阿|爾爾|拉特伊|伊阿|阿恩|克奧|澤阿|巴埃|喬恩|蒂埃|"
    r"恩德|盧溫|維因|基因德|布姆普|塞恩內克|烏克科佩克|喬赫納|古爾拉|澤耶夫|爾伊恩|庫姆佩|拉特伊|"
    r"基因|阿爾特|爾恩|凱伊|達安|塔安|拉安|哈阿|德恩|莫翁|夫拉|夫特|斯耶夫|特克赫|克赫|"
    r"爾茲|威阿安|多翁|韋恩|埃阿|瓦爾特茲|裡|託)"
)
HISTORY = ROOT / "data" / "hockey-history.json"
STANDINGS = ROOT / "data" / "hockey.json"
LETTER = re.compile(r"[A-Za-z]")
STUTTER = re.compile(r"(爾爾|夫夫|克克|特特|姆姆|斯斯)|((爾爾|夫夫|克克|特特)奧夫)")
LEAGUE_ALLOW = ("NHL 北美冰球", "NCAA 美國大學冰球")
DATE_SLASH = re.compile(r"^\d{4}/\d{2}/\d{2}$")
SCORE = re.compile(r"(\d+)\s*比\s*(\d+)")
TEAMISH = re.compile(r"[\u4e00-\u9fff]{2,}")
CAPTURE = r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9337","--user-data-dir=/tmp/chrome-hockey-test",
  "about:blank",
], { stdio: "ignore" });
async function waitPort() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch("http://127.0.0.1:9337/json/version")).ok) return; } catch {}
    await delay(150);
  }
  throw new Error("chrome debug port not ready");
}
function cdp(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id; pending.set(next, { resolve, reject });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
}
try {
  await waitPort();
  const url = process.argv[2];
  const width = Number(process.argv[5] || 1200);
  const created = await fetch("http://127.0.0.1:9337/json/new?" + encodeURIComponent(url), { method: "PUT" });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const send = cdp(ws);
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width, height: 900, deviceScaleFactor: 1, mobile: width <= 640,
  });
  await send("Page.navigate", { url });
  await delay(1600);
  const text = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
  writeFileSync(process.argv[3], text.result.value);
  const opened = await send("Runtime.evaluate", { expression: `(() => {
    document.querySelectorAll('[data-open]').forEach(btn => { if (!btn.hidden) btn.click(); });
    return document.body.innerText;
  })()`, returnByValue: true });
  writeFileSync(process.argv[4], opened.result.value);
  const layout = await send("Runtime.evaluate", { expression: `(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1
      || document.body.scrollWidth > window.innerWidth + 1;
    return JSON.stringify({
      width: window.innerWidth,
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      overflow,
    });
  })()`, returnByValue: true });
  writeFileSync(process.argv[6], layout.result.value);
  const collapsed = await send("Runtime.evaluate", { expression: `(() => {
    const section = document.getElementById('venue');
    const before = section.getBoundingClientRect().top + window.scrollY;
    const close = section.querySelector('[data-close="venue-detail"]');
    close.click();
    const after = section.getBoundingClientRect().top + window.scrollY;
    return JSON.stringify({ before, after, hidden: document.getElementById('venue-detail').hidden });
  })()`, returnByValue: true });
  writeFileSync(process.argv[7], collapsed.result.value);
  ws.close();
} finally {
  chrome.kill("SIGKILL");
}
"""

REQUIRED = [
    "回聯賽總覽",
    "台灣時間",
    "NHL 北美冰球",
    "全季先發守門員",
    "尚未公布",
    "傷停與回歸摘要",
    "長期傷兵名單",
    "同場地近況",
    "上一場",
    "平均進球",
    "平均失球",
    "本季、上季、前季交手",
    "全季守門員細分",
    "全季擋下射門比例",
    "全季平均每場失球",
    "全季沒讓對手進球場數",
    "整體近況",
    "全季正規時間勝和敗",
    "全季含延長與射門決勝總勝敗",
    "全季正規時間平手",
    "全季打進延長賽場數",
    "全季打進射門決勝場數",
    "全季空門進球",
    "全季空門失球",
    "落後時撤下守門員多換一名前鋒所產生的進球與失球",
    "全季沒進球場數",
    "全季沒失球場數",
    "全季兩隊都有進球場數",
    "全季第一節勝和敗",
    "全季第一節平均進球",
    "全季第二節平均進球",
    "全季第三節平均進球",
    "全季先進球場數",
    "全季先失球場數",
    "先得分勝率",
    "全季射正與被射正",
    "場均射正",
    "場均被射正",
    "全季多一人時進球比例",
    "全季少一人時守住比例",
    "是否連兩天出賽",
    "近七天出賽場數",
    "全季主要得分球員",
    "本場盤口與近十場過倒",
    "過",
    "倒",
    "看更多明細",
    "贏 2 球以上",
    "只贏 1 球",
    "只輸 1 球",
    "輸 2 球以上",
]
BANNED = [
    "過／未",
    "過/未",
    "OT",
    "SO",
    "撲救率",
    "傷兵保留",
    "少打多守門率",
    "多打少得分率",
    "完封",
    "常見比分",
    "射門轉化率",
    "客隊看客場、主隊看主場",
]


def fail(msg: str) -> int:
    print(msg)
    return 1


HUB_CAPTURE = r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9338","--user-data-dir=/tmp/chrome-hockey-hub",
  "about:blank",
], { stdio: "ignore" });
async function waitPort() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch("http://127.0.0.1:9338/json/version")).ok) return; } catch {}
    await delay(150);
  }
  throw new Error("chrome debug port not ready");
}
function cdp(ws) {
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id; pending.set(next, { resolve, reject });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
}
try {
  await waitPort();
  const url = process.argv[2];
  const created = await fetch("http://127.0.0.1:9338/json/new?" + encodeURIComponent(url), { method: "PUT" });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const send = cdp(ws);
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url });
  await delay(1600);
  const text = await send("Runtime.evaluate", { expression: `(() => {
    const tabs = [...document.querySelectorAll("[role=tab]")];
    const chunks = [document.body.innerText];
    for (const tab of tabs) { tab.click(); chunks.push(document.body.innerText); }
    return chunks.join("\\n");
  })()`, returnByValue: true });
  writeFileSync(process.argv[3], text.result.value);
  const layout = await send("Runtime.evaluate", { expression: `(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1
      || document.body.scrollWidth > window.innerWidth + 1;
    return JSON.stringify({ overflow, width: window.innerWidth });
  })()`, returnByValue: true });
  writeFileSync(process.argv[4], layout.result.value);
  ws.close();
} finally {
  chrome.kill("SIGKILL");
}
"""


def render_hub(url: str, plain: Path, layout: Path):
    helper = Path("/tmp/hockey-v2-hub-innertext.mjs")
    helper.write_text(HUB_CAPTURE, encoding="utf-8")
    subprocess.check_call(["node", str(helper), url, str(plain), str(layout)], timeout=40)
    return plain.read_text(encoding="utf-8"), json.loads(layout.read_text(encoding="utf-8"))


def render(url: str, plain: Path, opened: Path, layout: Path, collapsed: Path, width: int):
    helper = Path("/tmp/hockey-v2-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    subprocess.check_call(
        ["node", str(helper), url, str(plain), str(opened), str(width), str(layout), str(collapsed)],
        timeout=40,
    )
    return (
        plain.read_text(encoding="utf-8"),
        opened.read_text(encoding="utf-8"),
        json.loads(layout.read_text(encoding="utf-8")),
        json.loads(collapsed.read_text(encoding="utf-8")),
    )


def check_named_scores(text: str) -> str | None:
    for raw in text.splitlines():
        line = raw.strip()
        if "比" not in line:
            continue
        for match in SCORE.finditer(line):
            left = line[: match.start()]
            right = line[match.end() :]
            right_head = right.split("・", 1)[0]
            if not TEAMISH.search(left) or not TEAMISH.search(right_head):
                return "出現沒有兩側隊名的比分：" + line
            if re.search(r"(正規|終場)\s*$", left) and not TEAMISH.search(left.replace("正規時間：", "").replace("終場：", "")):
                return "出現沒有兩側隊名的比分：" + line
    if re.search(r"對\s+\S+\s+\d+\s*比\s*\d+", text):
        return "出現「對 隊名 比分」的舊寫法"
    if re.search(r"(正規|終場)\s+\d+\s*比\s*\d+(?!\s*[\u4e00-\u9fff])", text):
        return "出現沒有隊名的正規或終場比分"
    return None


def strip_league_english(text: str) -> str:
    for label in (*LEAGUE_ALLOW, "NBA 美國職籃", "NCAA 美國大學籃球", "CBA 中國職籃", "ATP 男子職網", "WTA 女子職網", "ATP／WTA 世界排名"):
        text = text.replace(label, "")
    for token in ("NBA", "NCAA", "CBA", "ATP", "WTA"):
        text = text.replace(token, "")
    return text


def check_stutter(payload: dict, label: str) -> str | None:
    names = []
    for side in ("away", "home"):
        for goalie in (payload.get("goalies") or {}).get(side) or []:
            names.append(goalie.get("name") or "")
        for goalie in (payload.get("goalies") or {}).get(f"{side}Other") or []:
            names.append(goalie.get("name") or "")
        for row in (payload.get("injuries") or {}).get(side) or []:
            names.append(row.get("name") or "")
        for row in (payload.get("skaters") or {}).get(side) or []:
            names.append(row.get("name") or "")
    hit = [name for name in names if STUTTER.search(name)]
    if hit:
        return f"{label} 出現音譯疊字：" + "、".join(hit[:8])
    return None


def visible_strings(obj, skip_keys=None):
    skip_keys = skip_keys or {"id", "leagueId", "file", "builtAt", "schema", "dates"}
    if isinstance(obj, dict):
        for key, value in obj.items():
            if key in skip_keys:
                continue
            yield from visible_strings(value, skip_keys)
    elif isinstance(obj, list):
        for item in obj:
            yield from visible_strings(item, skip_keys)
    elif isinstance(obj, str):
        yield obj


def check_payload(payload: dict, label: str) -> str | None:
    for key in ("match", "compareHeader", "goalies", "injuries", "venueForm", "h2h", "form", "rest", "skaters", "odds", "notes"):
        if key not in payload:
            return f"{label} 缺少 {key}"
    if "（客）" not in payload["compareHeader"].get("away", "") or "（主）" not in payload["compareHeader"].get("home", ""):
        return f"{label} 缺少主客標頭"
    blob = strip_league_english("\n".join(visible_strings(payload)))
    if LETTER.search(blob):
        bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", blob)})
        return f"{label} 可見欄位有英文字母：" + " | ".join(bad[:8])
    if payload.get("match", {}).get("league") not in LEAGUE_ALLOW:
        return f"{label} 聯賽名稱未使用指定寫法"
    local = payload.get("match", {}).get("localDate") or ""
    if not DATE_SLASH.match(local):
        return f"{label} 當場日期格式不正確：{local}"
    err = check_stutter(payload, label)
    if err:
        return err
    if "過／未" in blob or "過/未" in blob:
        return f"{label} 出現過／未"
    season = payload["form"]["away"]["season"]
    if sum((season.get("marginBuckets") or {}).values()) != season.get("played"):
        return f"{label} 五檔勝負分布與場次不符"
    return None


def check_names_catalog() -> str | None:
    payload = json.loads(NAMES.read_text(encoding="utf-8"))
    players = payload.get("players") or {}
    if len(players) < 900:
        return "球員譯名表數量不足"
    expected = {
        "Ukko-Pekka Luukkonen": "烏科-佩卡·盧科寧",
        "Johnathan Kovacevic": "強納森·科瓦切維奇",
        "Zeev Buium": "澤夫·布尤姆",
        "Sam Reinhart": "山姆·萊因哈特",
        "Guillaume Brisebois": "吉約姆·布里斯布瓦",
        "Beckett Sennecke": "貝克特·塞內克",
        "Darcy Kuemper": "達西·坎珀",
        "Yaroslav Askarov": "雅羅斯拉夫·阿斯卡羅夫",
        "Aatu Räty": "阿圖·拉蒂",
        "Sam Montembeault": "山姆·蒙坦博",
        "Hampus Lindholm": "漢普斯·林霍姆",
        "Mackenzie MacEachern": "麥肯齊·麥克伊臣",
        "Matt Tomkins": "麥特·湯姆金斯",
        "Clay Stevenson": "克萊·史蒂文森",
        "Denver Barkey": "丹佛·巴基",
        "Dan Vladar": "丹·弗拉達爾",
        "Chris Tanev": "克里斯·塔涅夫",
        "Brandt Clarke": "布蘭特·克拉克",
        "Mitchell Chaffee": "米契爾·查菲",
        "Elvis Merzlikins": "艾維斯·梅茲利金斯",
        "Kirill Kudryavtsev": "基里爾·庫德里亞夫采夫",
        "Jaden Schwartz": "賈登·施瓦茨",
        "Jason Dickinson": "傑森·迪金森",
        "Landon Slaggert": "蘭登·斯拉格特",
        "Erik Karlsson": "艾瑞克·卡爾松",
        "Matt Murray": "馬特·默里",
        "Dmitry Orlov": "德米特里·奧爾洛夫",
        "Robert Thomas": "羅伯特·托馬斯",
        "Eeli Tolvanen": "埃利·托爾瓦寧",
    }
    for english, chinese in expected.items():
        if players.get(english) != chinese:
            return f"球員譯名未改正：{english} -> {players.get(english)}"
    bad = []
    for english, chinese in players.items():
        surname = chinese.split("·")[-1]
        cjk = len(re.findall(r"[\u4e00-\u9fff]", surname))
        if GIBBERISH.search(chinese) or LETTER.search(chinese) or cjk > 7:
            bad.append(f"{english}={chinese}")
    if bad:
        return "譯名表仍有音譯亂碼：" + "、".join(bad[:8])
    return None


def check_stdlib_builder() -> str | None:
    source = BUILDER.read_text(encoding="utf-8")
    if "import zhconv" in source and "except ImportError" not in source:
        return "建置腳本仍強制依賴 zhconv"
    probe = subprocess.run(
        [sys.executable, "-S", "-c",
         "import importlib.util; spec=importlib.util.spec_from_file_location('hockey_batch', r'%s'); "
         "mod=importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); "
         "assert mod.zhconv is None; print(mod.names().player('Sam Reinhart'))" % BUILDER],
        capture_output=True, text=True,
    )
    if probe.returncode != 0:
        return "純標準庫載入建置腳本失敗：" + (probe.stderr or probe.stdout)
    if "山姆·萊因哈特" not in (probe.stdout or ""):
        return "純標準庫未能讀出正確球員譯名"
    return None


def check_hub() -> str | None:
    if not HUB.exists():
        return "缺少總覽資料"
    hub = json.loads(HUB.read_text(encoding="utf-8"))
    leagues = hub.get("leagues") or []
    if not leagues:
        return "總覽缺少聯賽"
    listed = sum(len(lg.get("games") or []) for lg in leagues)
    listed_ids = {f"{g.get('leagueId') or 'nhl'}-{g.get('id')}" for lg in leagues for g in (lg.get("games") or [])}
    files = sorted(GAMES.glob("*.json")) if GAMES.exists() else []
    file_ids = {path.stem for path in files}
    missing = listed_ids - file_ids
    if missing:
        return f"總覽場次缺少資料檔 {sorted(missing)}"
    preview = json.loads(DATA.read_text(encoding="utf-8"))
    featured_id = f"nhl-{preview['match'].get('id')}"
    extra = file_ids - listed_ids - {featured_id}
    if extra:
        return f"總覽場次與檔案數不一致 {sorted(extra)}"
    if listed == 0:
        if hub.get("status") not in ("今日無賽事", "今日暫無開賽") and not any(lg.get("status") in ("今日無賽事", "暫無此項資料", "今日暫無開賽") for lg in leagues):
            return "零場時總覽未標今日無賽事"
        blob = "\n".join(visible_strings(hub))
        if "今日無賽事" not in blob and "今日暫無開賽" not in blob and hub.get("status") not in ("今日無賽事", "今日暫無開賽"):
            return "零場時總覽未標今日無賽事"
    for path in files:
        err = check_payload(json.loads(path.read_text(encoding="utf-8")), path.name)
        if err:
            return err
    blob = strip_league_english("\n".join(visible_strings(hub)))
    if LETTER.search(blob):
        return "總覽可見欄位有英文字母"
    for lg in leagues:
        if lg.get("name") not in (*LEAGUE_ALLOW, "奧運男子冰球"):
            return "總覽聯賽名稱未使用指定寫法：" + str(lg.get("name"))
    if "過／未" in blob:
        return "總覽出現過／未"
    return None


def check_text(text: str, payload: dict | None = None) -> str | None:
    cleaned = strip_league_english(text)
    letters = LETTER.findall(cleaned)
    if letters:
        bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", cleaned)})
        return "發現英文字母：" + " | ".join(bad[:12])
    if STUTTER.search(text):
        return "出現音譯疊字"
    needed = list(REQUIRED)
    if payload:
        needed.extend([
            payload["compareHeader"]["away"],
            payload["compareHeader"]["home"],
            f"{payload['match']['away']['name']} 客場",
            f"{payload['match']['home']['name']} 主場",
        ])
        for side in ("away", "home"):
            for goalie in (payload.get("goalies") or {}).get(side) or []:
                if goalie.get("name"):
                    needed.append(goalie["name"])
                    break
    missing = [item for item in needed if item not in text]
    if missing:
        return "缺少必要標題：" + "、".join(missing)
    hit = [item for item in BANNED if item in text]
    if hit:
        return "出現禁用寫法：" + "、".join(hit)
    if "過／未" in text or "過/未" in text:
        return "出現過／未"
    if "全季" not in text:
        return "缺少全季標示"
    return check_named_scores(text)


def patched_history() -> list[dict]:
    games = json.loads(HISTORY.read_text(encoding="utf-8"))["games"]
    for game in games:
        if game["id"] == 2026020416:
            game["regulation"] = [2, 1]
            game["periods"] = [[1, 0], [1, 1], [0, 0]]
            game["goals60"] = [[1, 0, 982], [2, 1, 467], [2, 0, 808]]
    return games


def team_games(games: list[dict], key: str) -> list[dict]:
    rows = []
    for game in games:
        if key not in game["teams"] or not game.get("regulation") or not game.get("score"):
            continue
        idx = game["teams"].index(key)
        opp = 1 - idx
        rec, fin = game["regulation"], game["score"]
        p1 = game["periods"][0]
        goals = game.get("goals60") or []
        first = None if not goals else goals[0][1]
        rows.append({
            "home": idx == 1,
            "gf": rec[idx],
            "ga": rec[opp],
            "fgf": fin[idx],
            "fga": fin[opp],
            "finish": game["finish"],
            "p1gf": p1[idx],
            "p1ga": p1[opp],
            "scored_first": None if first is None else first == idx,
        })
    return rows


def extras(rows: list[dict]) -> dict:
    def count(pred) -> int:
        return sum(1 for row in rows if pred(row))

    win1 = count(lambda g: g["gf"] - g["ga"] == 1)
    loss1 = count(lambda g: g["ga"] - g["gf"] == 1)
    return {
        "played": len(rows),
        "record": (
            count(lambda g: g["gf"] > g["ga"]),
            count(lambda g: g["gf"] == g["ga"]),
            count(lambda g: g["gf"] < g["ga"]),
        ),
        "finalWins": count(lambda g: g["fgf"] > g["fga"]),
        "finalLosses": count(lambda g: g["fgf"] < g["fga"]),
        "otGames": count(lambda g: g["finish"] == "overtime"),
        "soGames": count(lambda g: g["finish"] == "shootout"),
        "ties": count(lambda g: g["gf"] == g["ga"]),
        "blankFor": count(lambda g: g["gf"] == 0),
        "blankAgainst": count(lambda g: g["ga"] == 0),
        "bothScored": count(lambda g: g["gf"] > 0 and g["ga"] > 0),
        "p1Wins": count(lambda g: g["p1gf"] > g["p1ga"]),
        "p1Draws": count(lambda g: g["p1gf"] == g["p1ga"]),
        "p1Losses": count(lambda g: g["p1gf"] < g["p1ga"]),
        "scoredFirst": count(lambda g: g["scored_first"] is True),
        "concededFirst": count(lambda g: g["scored_first"] is False),
        "noGoalGames": count(lambda g: g["scored_first"] is None),
        "marginBuckets": {
            "winBy2Plus": count(lambda g: g["gf"] - g["ga"] >= 2),
            "winBy1": win1,
            "draw": count(lambda g: g["gf"] == g["ga"]),
            "lossBy1": loss1,
            "lossBy2Plus": count(lambda g: g["ga"] - g["gf"] >= 2),
        },
    }


def assert_pack(pack: dict, got: dict, label: str) -> None:
    wins, draws, losses = got["record"]
    assert pack["played"] == got["played"], label
    assert pack["record"] == f"{wins} 勝 {draws} 和 {losses} 敗", label
    for key in (
        "finalWins", "finalLosses", "otGames", "soGames", "ties",
        "blankFor", "blankAgainst", "bothScored",
        "p1Wins", "p1Draws", "p1Losses",
        "scoredFirst", "concededFirst", "noGoalGames",
    ):
        assert pack[key] == got[key], f"{label} {key}: {pack[key]} != {got[key]}"
    assert pack["marginBuckets"] == got["marginBuckets"], label
    assert pack["p1Wins"] + pack["p1Draws"] + pack["p1Losses"] == pack["played"], label
    assert pack["scoredFirst"] + pack["concededFirst"] + pack["noGoalGames"] == pack["played"], label
    assert sum(pack["marginBuckets"].values()) == pack["played"], label
    scoreless = pack["played"] - pack["bothScored"]
    assert pack["blankFor"] + pack["blankAgainst"] - pack["noGoalGames"] == scoreless, label


def check_math(payload: dict) -> None:
    standings = {
        row["team"]["key"]: row
        for row in json.loads(STANDINGS.read_text(encoding="utf-8"))["standings"]["value"]
    }
    games = patched_history()
    mapping = {"away": ("TBL", payload["form"]["away"]["season"], False), "home": ("CAR", payload["form"]["home"]["season"], True)}
    for side, (key, pack, want_home) in mapping.items():
        table = standings[key]
        rows = team_games(games, key)
        got = extras(rows)
        assert table["played"] == pack["played"] == got["played"]
        assert table["wins"] == pack["finalWins"] == got["finalWins"]
        assert table["losses"] + table["otLosses"] == pack["finalLosses"] == got["finalLosses"]
        assert table["points"] == table["wins"] * 2 + table["otLosses"]
        assert payload["match"][side]["played"] == table["played"]
        assert_pack(pack, got, key)
        venue_rows = [row for row in rows if row["home"] is want_home]
        venue_got = extras(venue_rows)
        venue_pack = payload["venueForm"][side]
        assert_pack(venue_pack, venue_got, key + "-venue")
        assert venue_pack["played"] == payload["venueForm"][side]["played"]

    assert payload["h2h"]["played"] == 7
    assert payload["rest"]["away"]["gamesLast7"] == 1
    assert payload["rest"]["home"]["gamesLast7"] == 1
    away_ats = payload["odds"]["away"]["rows"]
    home_ats = payload["odds"]["home"]["rows"]
    assert payload["odds"]["away"]["text"] == f"{sum(r['spreadResult']=='過' for r in away_ats)} 過 {sum(r['spreadResult']=='倒' for r in away_ats)} 倒"
    assert payload["odds"]["home"]["text"] == f"{sum(r['spreadResult']=='過' for r in home_ats)} 過 {sum(r['spreadResult']=='倒' for r in home_ats)} 倒"
    for game in payload["h2h"]["games"]:
        winner = game["away"] if game["finalAway"] > game["finalHome"] else game["home"]
        assert game["winner"] == winner


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    html = HTML.read_text(encoding="utf-8")
    hub_html = HUB_HTML.read_text(encoding="utf-8")
    err = check_payload(payload, "hockey-v2-preview.json")
    if err:
        return fail(err)
    err = check_hub()
    if err:
        return fail(err)
    err = check_names_catalog()
    if err:
        return fail(err)
    err = check_stdlib_builder()
    if err:
        return fail(err)
    js = (ROOT / "assets" / "hockey-v2.js").read_text(encoding="utf-8")
    assert "compareHeader.away" in js
    assert "hockey-v2-hub.html" in html
    assert "data/hockey-v2/games/" in js
    assert "data/hockey-v2/hub.json" in js
    if payload["match"]["away"]["name"] == "坦帕灣閃電" and payload["match"]["home"]["name"] == "卡羅萊納颶風":
        assert payload["match"]["taiwanTime"] == "08:00"
        assert payload["h2h"]["played"] == 7
        assert payload["venueForm"]["away"]["played"] == 18
        assert payload["venueForm"]["home"]["played"] == 17
        check_math(payload)
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8771", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        time.sleep(0.4)
        hub_text, hub_layout = render_hub(
            "http://127.0.0.1:8771/hockey-v2-hub.html",
            Path("/tmp/hockey-v2-hub.txt"), Path("/tmp/hockey-v2-hub-layout.json"),
        )
        if LETTER.search(strip_league_english(hub_text)):
            return fail("總覽發現英文字母")
        if "NHL 北美冰球" not in hub_text:
            return fail("總覽缺少 NHL 北美冰球")
        if "今日無賽事" not in hub_text and "今日暫無開賽" not in hub_text and "有賽程" not in hub_text and "對" not in hub_text:
            return fail("總覽缺少賽程或暫無開賽標示")
        hub = json.loads(HUB.read_text(encoding="utf-8"))
        listed = sum(len(lg.get("games") or []) for lg in hub.get("leagues") or [])
        if listed == 0 and "今日無賽事" not in hub_text and "今日暫無開賽" not in hub_text:
            return fail("零場時總覽頁未標今日無賽事")
        if hub_layout.get("overflow"):
            return fail(f"總覽出現水平溢出：{hub_layout}")
        url = "http://127.0.0.1:8771/hockey-v2-preview.html"
        text, opened, layout, collapsed = render(
            url, Path("/tmp/hockey-v2-plain.txt"), Path("/tmp/hockey-v2-opened.txt"),
            Path("/tmp/hockey-v2-layout-desktop.json"), Path("/tmp/hockey-v2-collapsed.json"), 1200,
        )
        err = check_text(text + "\n" + opened, payload)
        if err:
            return fail(err)
        if layout.get("overflow"):
            return fail(f"桌機出現水平溢出：{layout}")
        mobile_text, mobile_opened, mobile_layout, _ = render(
            url, Path("/tmp/hockey-v2-plain-m.txt"), Path("/tmp/hockey-v2-opened-m.txt"),
            Path("/tmp/hockey-v2-layout-mobile.json"), Path("/tmp/hockey-v2-collapsed-m.json"), 390,
        )
        err = check_text(mobile_text + "\n" + mobile_opened, payload)
        if err:
            return fail("手機版" + err)
        if mobile_layout.get("overflow"):
            return fail(f"手機出現水平溢出：{mobile_layout}")
        mid_text, mid_opened, mid_layout, _ = render(
            url, Path("/tmp/hockey-v2-plain-mid.txt"), Path("/tmp/hockey-v2-opened-mid.txt"),
            Path("/tmp/hockey-v2-layout-mid.json"), Path("/tmp/hockey-v2-collapsed-mid.json"), 430,
        )
        err = check_text(mid_text + "\n" + mid_opened, payload)
        if err:
            return fail("中寬版" + err)
        files = sorted(GAMES.glob("*.json")) if GAMES.exists() else []
        if files:
            game_id = files[0].stem
            game_payload = json.loads(files[0].read_text(encoding="utf-8"))
            game_text, game_opened, game_layout, _ = render(
                f"http://127.0.0.1:8771/hockey-v2-preview.html?game={game_id}",
                Path("/tmp/hockey-v2-game.txt"), Path("/tmp/hockey-v2-game-opened.txt"),
                Path("/tmp/hockey-v2-game-layout.json"), Path("/tmp/hockey-v2-game-collapsed.json"), 1200,
            )
            err = check_text(game_text + "\n" + game_opened, game_payload)
            if err:
                return fail("單場頁" + err)
            if game_layout.get("overflow"):
                return fail(f"單場頁出現水平溢出：{game_layout}")
        if mid_layout.get("overflow"):
            return fail(f"中寬畫面出現水平溢出：{mid_layout}")
        missing_text, _, missing_layout, _ = render(
            "http://127.0.0.1:8771/hockey-v2-preview.html?game=nhl-9999999",
            Path("/tmp/hockey-v2-missing.txt"), Path("/tmp/hockey-v2-missing-opened.txt"),
            Path("/tmp/hockey-v2-missing-layout.json"), Path("/tmp/hockey-v2-missing-collapsed.json"), 1200,
        )
        if "找不到指定場次，目前為您顯示精選場次，或可點此回聯賽總覽。" not in missing_text:
            return fail("未知場次未顯示提示")
        if missing_layout.get("overflow"):
            return fail(f"未知場次回退頁出現水平溢出：{missing_layout}")
        mobile_hub, mobile_hub_layout = render_hub(
            "http://127.0.0.1:8771/hockey-v2-hub.html",
            Path("/tmp/hockey-v2-hub-m.txt"), Path("/tmp/hockey-v2-hub-layout-m.json"),
        )
        if mobile_hub_layout.get("overflow"):
            return fail(f"手機總覽出現水平溢出：{mobile_hub_layout}")
        hub_css = (ROOT / "assets" / "hockey-v2.css").read_text(encoding="utf-8")
        hub_js = (ROOT / "assets" / "hockey-v2.js").read_text(encoding="utf-8")
        if ("white-space: nowrap" not in hub_html and "white-space: nowrap" not in hub_css) or ("side-tag" not in hub_html and "side-tag" not in hub_js):
            return fail("總覽未防止主客標記單獨換行")
        if not collapsed.get("hidden"):
            return fail("收合後明細沒有關上")
        if abs(collapsed["after"] - collapsed["before"]) > 80:
            return fail(f"收合後跳離該區：{collapsed}")
        print("可見文字沒有英文字母，比分都帶隊名，全季與主客場標示、數學核對、過／倒、手機與桌機排版、收合行為都通過。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
