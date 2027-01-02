#!/usr/bin/env python3
"""Render the football v2 preview and assert published copy rules."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "football-v2-preview.json"
HTML = ROOT / "football-v2-preview.html"
HUB_HTML = ROOT / "football-v2-hub.html"
HUB = ROOT / "data" / "football-v2" / "hub.json"
GAMES = ROOT / "data" / "football-v2" / "games"
LETTER = re.compile(r"[A-Za-z]")
SCORE_LINE = re.compile(r"\d+\s*比\s*\d+")
CAPTURE = r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9336","--user-data-dir=/tmp/chrome-football-test",
  "about:blank",
], { stdio: "ignore" });
async function waitPort() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch("http://127.0.0.1:9336/json/version")).ok) return; } catch {}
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
  const created = await fetch("http://127.0.0.1:9336/json/new?" + encodeURIComponent(url), { method: "PUT" });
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
    const players = document.getElementById('players');
    const cards = players ? players.querySelector('.player-cards') : null;
    const table = players ? players.querySelector('.player-table') : null;
    const cardVisible = cards && getComputedStyle(cards).display !== 'none';
    const tableVisible = table && getComputedStyle(table).display !== 'none';
    const playerOverflow = players && (players.scrollWidth > players.clientWidth + 1
      || [...players.querySelectorAll('.player-cards, .player-table, .scroll')].some(el => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'none'));
    const score = document.querySelector("#dist .score-chip summary");
    score?.click();
    const scoreExpanded = score?.parentElement.open && score.parentElement.innerText.includes("未踢出");
    const playerTitles = {};
    for (const key of ['asStarter', 'asSub', 'all']) {
      const btn = document.querySelector('[data-player-mode="' + key + '"]');
      btn?.click();
      playerTitles[key] = document.querySelector('[data-player-mode="' + key + '"]')?.getAttribute("aria-pressed");
    }
    const titles = {};
    for (const key of ['all', 'last5', 'last10', 'noRed', 'split']) {
      const btn = document.querySelector('[data-range="' + key + '"]');
      if (btn) btn.click();
      const heading = document.querySelector('#form h2');
      titles[key] = heading ? heading.textContent : null;
    }
    return JSON.stringify({
      width: window.innerWidth,
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      overflow,
      cardVisible,
      tableVisible,
      playerOverflow,
      titles, scoreExpanded, playerTitles,
    });
  })()`, returnByValue: true });
  writeFileSync(process.argv[6], layout.result.value);
  const collapsed = await send("Runtime.evaluate", { expression: `(() => {
    const section = document.getElementById('h2h');
    if (!section) return JSON.stringify({ before: 0, after: 0, hidden: true });
    const before = section.getBoundingClientRect().top + window.scrollY;
    const close = section.querySelector('[data-close="h2h-detail"]');
    if (close) close.click();
    const after = section.getBoundingClientRect().top + window.scrollY;
    const detail = document.getElementById('h2h-detail');
    return JSON.stringify({ before, after, hidden: detail ? detail.hidden : true });
  })()`, returnByValue: true });
  writeFileSync(process.argv[7], collapsed.result.value);
  ws.close();
} finally {
  chrome.kill("SIGKILL");
}
"""

REQUIRED = [
    "台灣時間",
    "傷停與先發變動摘要",
    "主客場近況",
    "近 5 場",
    "近 10 場",
    "全季",
    "平均進球",
    "平均失球",
    "兩隊都有進球",
    "兩隊近三年交手",
    "全季上下半場與先進球",
    "最近比賽與休息天數",
    "最近 14 天踢幾場",
    "先發名單與傷停明細",
    "全季射門與射正",
    "場均射門",
    "場均被射門",
    "場均射正",
    "場均被射正",
    "全季進球時段",
    "全季角球統計",
    "場均角球",
    "被對手拿到的角球",
    "平均總角球",
    "上半場平均總角球",
    "全季黃紅牌與十二碼",
    "平均黃牌",
    "對手黃牌",
    "主裁判紀錄",
    "全季主力球員數據",
    "助攻",
    "射門",
    "射正",
    "全季比分分布與半全場",
    "本場盤口與近十場過盤",
    "過",
    "倒",
    "開大",
    "開小",
    "看更多明細",
    "常見比分",
    "上半場常見比分",
    "贏幾球／輸幾球分布",
    "半全場分布",
    "含補時",
    "回聯賽總覽",
    "共同對手對照",
    "同等級對手對照",
    "主客場＋同等級交叉",
    "同休息條件對照",
    "排除己方紅牌場次",
    "聯賽本季主裁判平均基準",
    "只看先發",
    "只看替補",
]
BANNED = [
    "車路士", "紐卡素", "阿仙奴", "過／未", "過 未",
    "7/7 場", "8/8 場",
    "本季開季前換帥，上季主帥是",
    "目前範圍：客隊看客場、主隊看主場。",
    "目前範圍：",
    "傷停補時",
    "對 水晶宮 4 比 1",
    "角球與失角",
    "場均失角",
]
HANDCRAFTED = [
    "曼城（客）",
    "紐卡索聯（主）",
    "曼城 客場",
    "紐卡索聯 主場",
    "曼城（全季）",
    "紐卡索聯（全季）",
    "含對手烏龍球 1 球",
    "佩普・瓜迪奧拉",
    "埃迪・豪",
    "客場 7 場",
    "主場 8 場",
    "曼城 4 比 1 水晶宮",
    "曼城 2 比 1 赫爾城",
    "紐卡索聯 4 比 1 布倫特福德",
    "曼城 3 比 2 伊普斯維奇",
    "上半場 紐卡索聯（主） 2 比 1 曼城（客）・紐卡索聯領先",
    "曼城 1 比 0 對手",
]


def fail(msg: str) -> int:
    print(msg)
    return 1


def render(url: str, plain: Path, opened: Path, layout: Path, collapsed: Path, width: int) -> tuple[str, str, dict, dict]:
    helper = Path("/tmp/football-v2-innertext.mjs")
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


def required_for(payload: dict) -> list[str]:
    away = payload["match"]["away"]["name"]
    home = payload["match"]["home"]["name"]
    items = list(REQUIRED)
    for coach in payload.get("coaches", {}).values():
        if coach.get("name"):
            items.append("賽前主帥")
        if coach.get("startDate"):
            items.append("上任日期")
        if coach.get("previous"):
            items.append("前任主帥")
    items.extend([
        f"{away}（客）",
        f"{home}（主）",
        f"{away}（客） 客場",
        f"{home}（主） 主場",
        f"{away}（全季）",
        f"{home}（全季）",
        f"客場 {payload['forms']['away']['away']['played']} 場",
        f"主場 {payload['forms']['home']['home']['played']} 場",
    ])
    if payload["match"].get("id") == "401878732":
        items.extend(HANDCRAFTED)
    return items


def strip_nav_english(text: str) -> str:
    cleaned = text or ""
    for token in ("NBA", "NCAA", "CBA", "NHL", "ATP", "WTA", "AC", "RB", "FC", "NEC", "OFI", "PSV"):
        cleaned = cleaned.replace(token, "")
    return cleaned


def check_text(text: str, payload: dict) -> str | None:
    if re.search(r"未提供|(?:暫|尚)?無(?:此項|傷兵)?資料(?:來源)?|待公布", text):
        return "出現缺值文字"
    text = strip_nav_english(text)
    allowed = {value for key, value in walk_visible(payload) if LETTER.search(value) and source_name_or_note(key)}
    for value in sorted(allowed, key=len, reverse=True):
        text = text.replace(strip_nav_english(value), "")
    text = text.replace("AC米蘭", "米蘭")
    letters = LETTER.findall(text)
    if letters:
        bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", text)})
        return "發現英文字母：" + " | ".join(bad[:12])
    missing = [item for item in required_for(payload) if item not in text]
    if missing:
        return "缺少必要標題：" + "、".join(missing)
    hit = [item for item in BANNED if item in text]
    if hit:
        return "出現禁用寫法：" + "、".join(hit)
    if "過／未" in text:
        return "出現過／未"
    return None


def walk_visible(value, path=""):
    rows = []
    if isinstance(value, dict):
        for key, item in value.items():
            rows.extend(walk_visible(item, f"{path}.{key}" if path else key))
    elif isinstance(value, list):
        for idx, item in enumerate(value):
            rows.extend(walk_visible(item, f"{path}[{idx}]"))
    elif isinstance(value, str):
        rows.append((path, value))
    return rows


SKIP_ENGLISH_KEYS = {
    "id", "leagueId", "file", "fileId", "builtAt", "schema", "updatedAt",
}


def source_name_or_note(key: str) -> bool:
    if key in ("match.venue", "match.city", "match.travel.awayOriginCity"):
        return True
    if key.startswith("coaches.") and key.endswith((".name", ".previous", ".source")):
        return True
    return (key.startswith(("lineups.", "players.", "injuries.", "yellowSuspensionRisk."))
            or key.startswith("h2h.matches[") and ".redEvents[" in key and key.endswith((".player", ".side"))
            or key in ("referee.name", "referee.status"))


def check_snapshot(path: Path, payload: dict | None = None) -> list[str]:
    errors = []
    data = payload or json.loads(path.read_text(encoding="utf-8"))
    match = data.get("match") or {}
    for key in ("id", "league", "taiwanTime", "taiwanDate", "away", "home"):
        if not match.get(key):
            errors.append(f"{path.name} 缺少 {key}")
    if "（客）" not in (data.get("compareHeader") or {}).get("away", ""):
        errors.append(f"{path.name} 缺少客隊標頭")
    if "（主）" not in (data.get("compareHeader") or {}).get("home", ""):
        errors.append(f"{path.name} 缺少主隊標頭")
    blob = json.dumps(data, ensure_ascii=False)
    if "過／未" in blob or "過 未" in blob:
        errors.append(f"{path.name} 出現過／未")
    for side in ("away", "home"):
        name = ((match.get(side) or {}).get("name")) or ""
        allowed_name = name == "AC米蘭" and str((match.get(side) or {}).get("id")) == "103"
        if not name or (LETTER.search(name) and not allowed_name):
            errors.append(f"{path.name} 隊名不是中文")
    for key, text in walk_visible(data):
        leaf = key.split(".")[-1]
        if (leaf in SKIP_ENGLISH_KEYS or source_name_or_note(key)
                or key in ("match.scoreboard.start", "match.scoreboard.winnerSide", "weather.hourUtc", "weather.source", "weather.venue")
                or key.endswith((".todayBucket", ".todayOppTier"))):
            continue
        if key.endswith("leagueId") or key.endswith(".leagueId"):
            continue
        if LETTER.search(text.replace("AC米蘭", "米蘭")):
            errors.append(f"{path.name} 可見欄位有英文：{key}={text}")
            if len(errors) > 20:
                break
    for side in ("away", "home"):
        for row in ((data.get("forms") or {}).get(side) or {}).get("all", {}).get("rows") or []:
            if not isinstance(row.get("gf"), int) or not isinstance(row.get("ga"), int):
                errors.append(f"{path.name} 比分不是整數")
        last = ((data.get("rest") or {}).get(side) or {}).get("lastScoreText") or ""
        if last and not SCORE_LINE.search(last):
            errors.append(f"{path.name} 上一場比分格式不正確")
        ats = ((data.get("ats") or {}).get(side) or {})
        if ats.get("text") and "未" == ats.get("text"):
            errors.append(f"{path.name} 過盤用詞不正確")
    return errors


def check_preview_payload(payload: dict) -> None:
    html = HTML.read_text(encoding="utf-8")
    js = (ROOT / "assets" / "football-v2.js").read_text(encoding="utf-8")
    assert "compareHeader.away" in js
    assert "football-v2-hub.html" in html
    assert "?game=" in html or "gameParam" in js
    if payload["match"].get("id") == "401878732":
        assert payload["match"]["away"]["name"] == "曼城"
        assert payload["match"]["home"]["name"] == "紐卡索聯"
        assert payload["match"]["away"]["rank"] == 2
        assert payload["match"]["home"]["rank"] == 8
        assert payload["h2h"]["cityWins"] == 6
        assert payload["h2h"]["draws"] == 1
        assert payload["forms"]["away"]["all"]["played"] == 16
        assert payload["players"]["away"]["teamGoals"] == 32
        assert payload["players"]["home"]["teamGoals"] == 25
        assert payload["match"]["away"]["points"] == 31
        assert payload["match"]["home"]["points"] == 25
        assert payload["forms"]["away"]["all"]["record"] == "9 勝 4 和 3 敗"
        assert payload["forms"]["home"]["all"]["record"] == "7 勝 4 和 5 敗"
        assert payload["forms"]["away"]["last5"]["record"] == "2 勝 3 和 0 敗"
        assert payload["forms"]["home"]["last5"]["record"] == "4 勝 0 和 1 敗"
        assert payload["forms"]["away"]["last10"]["record"] == "3 勝 4 和 3 敗"
        assert payload["forms"]["home"]["last10"]["record"] == "5 勝 2 和 3 敗"
        assert payload["ou"]["away"]["text"] == "4 開大 6 開小"
        assert payload["ou"]["home"]["text"] == "2 開大 1 半開大 1 走 6 開小"
        assert payload["rest"]["away"]["matchesLast14"] == 3
        assert payload["rest"]["home"]["matchesLast14"] == 1
        assert payload["players"]["away"]["ownGoalsFor"] == 1
        assert payload["players"]["home"]["ownGoalsFor"] == 1
        assert payload["players"]["away"]["players"][0]["assists"] == 0
        assert payload["players"]["away"]["players"][0]["shots"] == 59
        assert payload["players"]["home"]["players"][0]["assists"] == 4
        assert len(payload["players"]["away"]["keyPlayers"]) == 8
        assert len(payload["players"]["home"]["keyPlayers"]) == 8
        assert payload["corners"]["away"]["avgTotal"] == 10.62
        assert payload["corners"]["home"]["avgHtTotal"] == 4.12
        assert list(payload["dist"]["away"]["htScores"].items())[:3] == [("0 比 1", 5), ("1 比 0", 4), ("0 比 0", 2)]
        assert payload["h2h"]["matches"][0]["htHome"] == 2
        assert payload["h2h"]["matches"][0]["htAway"] == 1


def check_batch() -> str | None:
    if not HUB.exists():
        return "缺少總覽資料"
    if not HUB_HTML.exists():
        return "缺少足球總覽頁"
    hub = json.loads(HUB.read_text(encoding="utf-8"))
    leagues = hub.get("leagues") or []
    if len(leagues) < 8:
        return "聯賽列不足"
    files = sorted(GAMES.glob("*.json")) if GAMES.exists() else []
    listed = sum(len(lg.get("games") or []) for lg in leagues)
    listed_ids = {str(g.get("fileId") or g.get("id")) for lg in leagues for g in (lg.get("games") or [])}
    file_ids = {path.stem for path in files}
    missing = listed_ids - file_ids
    if missing:
        return f"總覽場次缺少資料檔 {sorted(missing)}"
    preview = json.loads(DATA.read_text(encoding="utf-8"))
    featured_id = f"{preview['match'].get('leagueId') or 'eng.1'}-{preview['match']['id']}"
    extra = file_ids - listed_ids - {featured_id, str(preview['match']['id'])}
    if extra:
        return f"總覽場次與檔案數不一致 {sorted(extra)}"
    if listed == 0:
        for lg in leagues:
            if lg.get("status") not in ("今日無賽事", "暫無此項資料", "目前休賽期"):
                return f"{lg.get('name')} 未標今日無賽事"
        return None
    errors = []
    for path in files:
        errors.extend(check_snapshot(path))
    if errors:
        return "\n".join(errors[:30])
    return None


def render_preview_checks(url: str, payload: dict, tag: str) -> str | None:
    text, opened, layout, collapsed = render(
        url, Path(f"/tmp/football-v2-plain-{tag}.txt"), Path(f"/tmp/football-v2-opened-{tag}.txt"),
        Path(f"/tmp/football-v2-layout-desktop-{tag}.json"), Path(f"/tmp/football-v2-collapsed-{tag}.json"), 1200,
    )
    err = check_text(text + "\n" + opened, payload)
    if err:
        return err
    if "讓" in payload["odds"]["international"] and not any(term in opened for term in ("讓", "平手")):
        return "展開過盤明細缺少讓球線"
    if "大小" in payload["odds"]["international"] and "大小" not in opened:
        return "展開大小明細缺少國際盤大小線"
    if payload["match"].get("id") == "401878732":
        if "曼城 5 比 3 對手" in text or "紐卡索聯 3 比 0 對手" in text:
            return "常見比分仍列出單場冷門比分"
    if layout.get("overflow"):
        return f"桌機出現水平溢出：{layout}"
    if layout.get("titles") != {"all": "全季近況", "last5": "近 5 場近況", "last10": "近 10 場近況", "noRed": "全季近況（排除己方紅牌）", "split": "主客場近況"}:
        return f"近況標題沒有跟著範圍切換：{layout.get('titles')}"
    if payload["match"].get("id") == "401878732":
        if not layout.get("tableVisible") or layout.get("cardVisible"):
            return "桌機球員區應顯示表格"
    mobile_text, mobile_opened, mobile_layout, _ = render(
        url, Path(f"/tmp/football-v2-plain-m-{tag}.txt"), Path(f"/tmp/football-v2-opened-m-{tag}.txt"),
        Path(f"/tmp/football-v2-layout-mobile-{tag}.json"), Path(f"/tmp/football-v2-collapsed-m-{tag}.json"), 390,
    )
    err = check_text(mobile_text + "\n" + mobile_opened, payload)
    if err:
        return "手機版" + err
    if "近 5 場" not in mobile_text or "近 10 場" not in mobile_text:
        return "手機缺少近況範圍切換"
    if mobile_layout.get("scrollWidth", 391) > 390 or mobile_layout.get("overflow"):
        return f"手機出現水平溢出：{mobile_layout}"
    if mobile_layout.get("titles") != {"all": "全季近況", "last5": "近 5 場近況", "last10": "近 10 場近況", "noRed": "全季近況（排除己方紅牌）", "split": "主客場近況"}:
        return f"手機近況標題沒有跟著範圍切換：{mobile_layout.get('titles')}"
    if payload["match"].get("id") == "401878732":
        if "助攻" not in mobile_text or "射門" not in mobile_text or "射正" not in mobile_text:
            return "手機球員卡缺少助攻、射門或射正"
        if not mobile_layout.get("cardVisible") or mobile_layout.get("tableVisible"):
            return "手機球員區應改用卡片，不要橫向捲動表格"
        if mobile_layout.get("playerOverflow"):
            return f"手機球員區出現水平捲動：{mobile_layout}"
    if payload["dist"]["away"]["scores"] and not mobile_layout.get("scoreExpanded"):
        return "手機比分分布無法展開場數"
    if mobile_layout.get("playerTitles") != {"asStarter": "true", "asSub": "true", "all": "true"}:
        return "手機球員出場條件無法切換"
    if not collapsed.get("hidden"):
        return "收合後明細沒有關上"
    if abs(collapsed["after"] - collapsed["before"]) > 80:
        return f"收合後跳離該區：{collapsed}"
    return None


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    check_preview_payload(payload)
    preview_errors = check_snapshot(DATA, payload)
    # hand-crafted preview may keep numeric ids; ignore id english by skip list
    preview_errors = [err for err in preview_errors if "可見欄位有英文" not in err or "match.id" not in err]
    # ids are skipped; remaining english in visible strings is a failure
    visible_en = [err for err in preview_errors if "可見欄位有英文" in err]
    if visible_en:
        return fail(visible_en[0])
    batch_err = check_batch()
    if batch_err:
        return fail(batch_err)

    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8769", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        time.sleep(0.4)
        url = "http://127.0.0.1:8769/football-v2-preview.html"
        err = render_preview_checks(url, payload, "preview")
        if err:
            return fail(err)

        hub = json.loads(HUB.read_text(encoding="utf-8"))
        hub_text, _, hub_layout, _ = render(
            "http://127.0.0.1:8769/football-v2-hub.html",
            Path("/tmp/football-v2-hub-plain.txt"), Path("/tmp/football-v2-hub-opened.txt"),
            Path("/tmp/football-v2-hub-layout.json"), Path("/tmp/football-v2-hub-collapsed.json"), 1200,
        )
        hub_clean = strip_nav_english(hub_text).replace("AC米蘭", "米蘭")
        if LETTER.search(hub_clean):
            bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", hub_clean)})
            return fail("總覽發現英文字母：" + " | ".join(bad[:12]))
        if hub_layout.get("overflow"):
            return fail(f"總覽出現水平溢出：{hub_layout}")
        listed = sum(len(lg.get("games") or []) for lg in hub.get("leagues") or [])
        if listed == 0:
            if "今日無賽事" not in hub_text:
                return fail("零場次總覽未標今日無賽事")
        else:
            sample = None
            for lg in hub.get("leagues") or []:
                if lg.get("games"):
                    sample = lg["games"][0]
                    break
            if not sample:
                return fail("總覽有場次但沒有可開啟的單場")
            game_id = sample.get("fileId") or sample.get("id")
            game_payload = json.loads((ROOT / sample["file"]).read_text(encoding="utf-8"))
            game_url = f"http://127.0.0.1:8769/football-v2-preview.html?game={game_id}"
            err = render_preview_checks(game_url, game_payload, "game")
            if err:
                return fail("單場頁" + err)
        print("原文姓名與地名、必要區塊、過／倒、總覽、零場次與單場載入都通過。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
