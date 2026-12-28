#!/usr/bin/env python3
"""Render the basketball v2 preview and assert visible text has no ASCII English words."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "basketball-v2-preview.json"
WORD = re.compile(r"[A-Za-z]{2,}")
SCORE = re.compile(r"\d+\s*比\s*\d+")
NAMED_SCORE = re.compile(r"[\u4e00-\u9fff·]+\s+\d+\s*比\s*\d+\s+[\u4e00-\u9fff·]+")
CAPTURE = r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9334","--user-data-dir=/tmp/chrome-bball-test",
  "about:blank",
], { stdio: "ignore" });
async function waitPort() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch("http://127.0.0.1:9334/json/version")).ok) return; } catch {}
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
  const width = Number(process.argv[4] || 1200);
  const created = await fetch("http://127.0.0.1:9334/json/new?" + encodeURIComponent(url), { method: "PUT" });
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
  const collapsed = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
  const opened = await send("Runtime.evaluate", { expression: `(() => {
    document.querySelector('[data-more="details"]')?.click();
    document.querySelector('[data-more="h2h-detail"]')?.click();
    document.querySelector('[data-more="form-detail"]')?.click();
    return document.body.innerText;
  })()`, returnByValue: true });
  writeFileSync(process.argv[3], collapsed.result.value + "\\n" + opened.result.value);
  const layout = await send("Runtime.evaluate", { expression: `(() => {
    const cards = [...document.querySelectorAll(".common-card")];
    const table = document.querySelector(".common-table");
    const names = [...document.querySelectorAll(".common-opp")].map((el) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        text: el.textContent.trim(),
        width: box.width,
        height: box.height,
        writingMode: style.writingMode,
      };
    });
    return JSON.stringify({
      seasonGames: [...document.querySelectorAll("#form .stat-cell")]
        .filter(cell => cell.querySelector(".stat-label").textContent === "已打")
        .map(cell => cell.querySelector(".stat-value").textContent),
      width: window.innerWidth,
      cardCount: cards.length,
      cardsVisible: cards.some((el) => getComputedStyle(el).display !== "none" && el.getClientRects().length),
      tableVisible: table ? getComputedStyle(table).display !== "none" && table.getClientRects().length > 0 : false,
      names,
    });
  })()`, returnByValue: true });
  writeFileSync(process.argv[5], layout.result.value);
  ws.close();
} finally { chrome.kill("SIGKILL"); }
"""

REQUIRED = [
    "兩隊近三年交手",
    "傷兵名單與近況",
    "看更多明細",
    "分差、節奏與共同對手",
    "全季平均得失分",
    "近五場平均得失分",
    "近十場平均得失分",
    "全季進攻節奏快慢",
    "全季勝分差分布",
    "贏 1–5 分",
    "全季投籃、籃板與失誤",
    "全季投籃命中（三分加權）",
    "三分命中",
    "金塊（客）",
    "湖人（主）",
    "全季各節與上下半場得分",
    "過",
    "倒",
]
BANNED = [
    "單雙",
    "中位數",
    "自訂分數",
    "過 7 未",
    "過 3 未",
    "過 5 未",
    "過／未",
    "進攻效率",
    "防守效率",
    "效率淨值",
    "近五場碰到不同球隊",
    "攻守、分差與共同對手",
    "全季場均",
    "近五場場均",
    "比賽節奏",
    "比賽快慢",
    "四要素與投籃",
    "有效命中率",
    "綜合命中率",
    "進攻籃板率",
    "防守籃板率",
    "助攻率",
    "三分出手佔比",
    "淨勝分",
    "本站估算",
    "主力近三場與前三場出手",
    "先發調整",
    "對勝率五成以上",
    "近五場與前五場淨勝分",
    "半場領先守住",
    "半場領先後守住",
]


def render(url: str, text_path: Path, layout_path: Path, width: int) -> tuple[str, dict]:
    helper = Path("/tmp/bball-v2-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    subprocess.check_call(
        ["node", str(helper), url, str(text_path), str(width), str(layout_path)],
        timeout=30,
    )
    return text_path.read_text(encoding="utf-8"), json.loads(layout_path.read_text(encoding="utf-8"))


def check_scores(text: str) -> str | None:
    bare = []
    for line in text.splitlines():
        if SCORE.search(line) and not NAMED_SCORE.search(line):
            bare.append(line.strip())
    if bare:
        return "出現沒寫隊名的比分：" + "、".join(bare[:8])
    if "比" in text and not NAMED_SCORE.search(text):
        return "頁面有比分但沒寫左右隊名"
    return None


def check_text(text: str) -> str | None:
    cleaned = text or ""
    for token in ("NBA", "NCAA", "CBA", "NHL", "ATP", "WTA"):
        cleaned = cleaned.replace(token, "")
    words = WORD.findall(cleaned)
    if words:
        return "發現英文：" + "、".join(words)
    missing = [item for item in REQUIRED if item not in text]
    if missing:
        return "缺少必要標題：" + "、".join(missing)
    hit = [item for item in BANNED if item in text]
    if hit:
        return "出現已刪或舊名稱：" + "、".join(hit)
    return check_scores(text)


def check_mobile_layout(layout: dict) -> str | None:
    if layout.get("cardCount", 0) < 1:
        return "手機版沒有共同對手卡片"
    if layout.get("cardCount", 0) > 5:
        return "共同對手超過五隊"
    if not layout.get("cardsVisible"):
        return "手機版共同對手卡片沒有顯示"
    if layout.get("tableVisible"):
        return "手機版仍顯示三欄共同對手表格"
    for name in layout.get("names") or []:
        if name.get("writingMode") not in ("horizontal-tb", "horizontal"):
            return f"對手隊名不是橫排：{name}"
        if name.get("height", 99) > 40:
            return f"對手隊名被擠成直排：{name}"
        if name.get("width", 0) < 120:
            return f"對手隊名寬度不足：{name}"
        if "塞爾提克" in (name.get("text") or "") and name.get("height", 99) > 36:
            return f"塞爾提克隊名被擠字：{name}"
    return None


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    assert payload["game"]["away"]["name"] == "金塊"
    assert payload["game"]["home"]["name"] == "湖人"
    assert payload["away"]["season"]["games"] == 27
    assert payload["home"]["season"]["games"] == 29
    assert payload["away"]["season"]["record"] == "15 勝 12 敗"
    assert payload["home"]["season"]["record"] == "23 勝 6 敗"
    jokic = next(p for p in payload["away"]["players"] if "約基奇" in p["name"])
    assert jokic["games"] == 27
    assert payload["away"].get("last10", {}).get("avg", {}).get("scored") is not None
    assert payload["away"].get("marginDist")
    assert any(p.get("tpm") is not None for p in payload["home"]["players"])
    assert len(payload.get("commonOpponents") or []) <= 5
    assert len(payload["h2h"]) >= 3
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8767", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        time.sleep(0.4)
        text, desktop = render(
            "http://127.0.0.1:8767/basketball-v2-preview.html",
            Path("/tmp/bball-v2-innertext.txt"),
            Path("/tmp/bball-v2-layout-desktop.json"),
            1200,
        )
        err = check_text(text)
        if err:
            print(err)
            return 1
        if sorted(desktop["seasonGames"]) != ["27 場", "29 場"]:
            print("金塊或湖人全季場次不是本季官方場次")
            return 1
        jazz, layout = render(
            "http://127.0.0.1:8767/basketball-v2-preview.html?league=nba&game=401910178",
            Path("/tmp/bball-v2-jazz-mobile.txt"),
            Path("/tmp/bball-v2-layout-mobile.json"),
            390,
        )
        jazz_required = [
            "爵士（客）", "尼克（主）", "分差、節奏與共同對手", "共同對手",
            "全季平均得失分", "近五場平均得失分", "近十場平均得失分",
            "全季進攻節奏快慢", "全季投籃、籃板與失誤",
            "全季投籃命中（三分加權）", "過", "倒",
        ]
        missing = [item for item in jazz_required if item not in jazz]
        if missing:
            print("爵士對尼克缺少必要文字：", missing)
            return 1
        jazz_clean = jazz
        for token in ("NBA", "NCAA", "CBA", "NHL", "ATP", "WTA"):
            jazz_clean = jazz_clean.replace(token, "")
        words = WORD.findall(jazz_clean)
        if words:
            print("爵士對尼克發現英文：", words)
            return 1
        hit = [item for item in BANNED if item in jazz]
        if hit:
            print("爵士對尼克出現已刪或舊名稱：", hit)
            return 1
        score_err = check_scores(jazz)
        if score_err:
            print("爵士對尼克", score_err)
            return 1
        layout_err = check_mobile_layout(layout)
        if layout_err:
            print(layout_err)
            return 1
        print("可見文字沒有英文字，必要區塊都在，比分有隊名，手機共同對手卡片可讀。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
