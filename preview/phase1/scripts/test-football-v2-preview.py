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
LETTER = re.compile(r"[A-Za-z]")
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
    const cards = players.querySelector('.player-cards');
    const table = players.querySelector('.player-table');
    const cardVisible = cards && getComputedStyle(cards).display !== 'none';
    const tableVisible = table && getComputedStyle(table).display !== 'none';
    const playerOverflow = players.scrollWidth > players.clientWidth + 1
      || [...players.querySelectorAll('.player-cards, .player-table, .scroll')].some(el => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'none');
    const titles = {};
    for (const key of ['all', 'last5', 'last10', 'split']) {
      document.querySelector('[data-range="' + key + '"]').click();
      titles[key] = document.querySelector('#form h2').textContent;
    }
    return JSON.stringify({
      width: window.innerWidth,
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      overflow,
      cardVisible,
      tableVisible,
      playerOverflow,
      titles,
    });
  })()`, returnByValue: true });
  writeFileSync(process.argv[6], layout.result.value);
  const collapsed = await send("Runtime.evaluate", { expression: `(() => {
    const section = document.getElementById('h2h');
    const before = section.getBoundingClientRect().top + window.scrollY;
    const close = section.querySelector('[data-close="h2h-detail"]');
    close.click();
    const after = section.getBoundingClientRect().top + window.scrollY;
    return JSON.stringify({ before, after, hidden: document.getElementById('h2h-detail').hidden });
  })()`, returnByValue: true });
  writeFileSync(process.argv[7], collapsed.result.value);
  ws.close();
} finally {
  chrome.kill("SIGKILL");
}
"""

REQUIRED = [
    "曼城（客）",
    "紐卡索聯（主）",
    "台灣時間",
    "傷停與先發變動摘要",
    "主客場近況",
    "曼城 客場",
    "紐卡索聯 主場",
    "曼城（全季）",
    "紐卡索聯（全季）",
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
    "含對手烏龍球 1 球",
    "全季比分分布與半全場",
    "本場盤口與近十場過盤",
    "過",
    "倒",
    "開大",
    "開小",
    "看更多明細",
    "未提供",
    "上季主帥",
    "佩普・瓜迪奧拉",
    "埃迪・豪",
    "常見比分",
    "上半場常見比分",
    "贏幾球／輸幾球分布",
    "半全場分布",
    "客場 7 場",
    "主場 8 場",
    "曼城 4 比 1 水晶宮",
    "曼城 2 比 1 赫爾城",
    "紐卡索聯 4 比 1 布倫特福德",
    "曼城 3 比 2 伊普斯維奇",
    "上半場 紐卡索聯（主） 2 比 1 曼城（客）・紐卡索聯領先",
    "曼城 1 比 0 對手",
    "含補時",
]
BANNED = [
    "車路士", "紐卡素", "阿仙奴", "過／未", "過 未",
    "7/7 場", "8/8 場",
    "本季開季前換帥，上季主帥是",
    "目前範圍：客隊看客場、主隊看主場。",
    "目前範圍：",
    "失角",
    "傷停補時",
    "雙方都有進球場數",
    "對 水晶宮 4 比 1",
    "角球與失角",
    "場均失角",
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


def check_text(text: str) -> str | None:
    letters = LETTER.findall(text)
    if letters:
        bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", text)})
        return "發現英文字母：" + " | ".join(bad[:12])
    missing = [item for item in REQUIRED if item not in text]
    if missing:
        return "缺少必要標題：" + "、".join(missing)
    hit = [item for item in BANNED if item in text]
    if hit:
        return "出現禁用寫法：" + "、".join(hit)
    return None


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    html = HTML.read_text(encoding="utf-8")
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
    assert "compareHeader.away" in html
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8769", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        time.sleep(0.4)
        url = "http://127.0.0.1:8769/football-v2-preview.html"
        text, opened, layout, collapsed = render(
            url, Path("/tmp/football-v2-plain.txt"), Path("/tmp/football-v2-opened.txt"),
            Path("/tmp/football-v2-layout-desktop.json"), Path("/tmp/football-v2-collapsed.json"), 1200,
        )
        err = check_text(text + "\n" + opened)
        if err:
            return fail(err)
        if "讓" not in opened and "受讓" not in opened and "平手" not in opened:
            return fail("展開過盤明細缺少讓球線")
        if "大小" not in opened:
            return fail("展開大小明細缺少國際盤大小線")
        if "曼城 5 比 3 對手" in text or "紐卡索聯 3 比 0 對手" in text:
            return fail("常見比分仍列出單場冷門比分")
        if layout.get("overflow"):
            return fail(f"桌機出現水平溢出：{layout}")
        if layout.get("titles") != {"all": "全季近況", "last5": "近 5 場近況", "last10": "近 10 場近況", "split": "主客場近況"}:
            return fail(f"近況標題沒有跟著範圍切換：{layout.get('titles')}")
        if not layout.get("tableVisible") or layout.get("cardVisible"):
            return fail("桌機球員區應顯示表格")
        mobile_text, mobile_opened, mobile_layout, _ = render(
            url, Path("/tmp/football-v2-plain-m.txt"), Path("/tmp/football-v2-opened-m.txt"),
            Path("/tmp/football-v2-layout-mobile.json"), Path("/tmp/football-v2-collapsed-m.json"), 390,
        )
        err = check_text(mobile_text + "\n" + mobile_opened)
        if err:
            return fail("手機版" + err)
        if "讓" not in mobile_opened and "受讓" not in mobile_opened and "平手" not in mobile_opened:
            return fail("手機展開過盤明細缺少讓球線")
        if "近 5 場" not in mobile_text or "近 10 場" not in mobile_text:
            return fail("手機缺少近況範圍切換")
        if "助攻" not in mobile_text or "射門" not in mobile_text or "射正" not in mobile_text:
            return fail("手機球員卡缺少助攻、射門或射正")
        if "黃牌" not in mobile_text or "紅牌" not in mobile_text:
            return fail("手機球員卡缺少黃牌或紅牌")
        if mobile_layout.get("overflow"):
            return fail(f"手機出現水平溢出：{mobile_layout}")
        if mobile_layout.get("titles") != {"all": "全季近況", "last5": "近 5 場近況", "last10": "近 10 場近況", "split": "主客場近況"}:
            return fail(f"手機近況標題沒有跟著範圍切換：{mobile_layout.get('titles')}")
        if not mobile_layout.get("cardVisible") or mobile_layout.get("tableVisible"):
            return fail("手機球員區應改用卡片，不要橫向捲動表格")
        if mobile_layout.get("playerOverflow"):
            return fail(f"手機球員區出現水平捲動：{mobile_layout}")
        if not collapsed.get("hidden"):
            return fail("收合後明細沒有關上")
        if abs(collapsed["after"] - collapsed["before"]) > 80:
            return fail(f"收合後跳離該區：{collapsed}")
        print("可見文字沒有英文字母，必要區塊、過／倒、手機與桌機排版、收合行為都通過。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
