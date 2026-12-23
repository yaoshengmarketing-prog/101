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
    return JSON.stringify({
      width: window.innerWidth,
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      overflow,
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
    "平均進球",
    "平均失球",
    "兩隊近三年交手",
    "上下半場與先進球",
    "最近比賽與休息天數",
    "先發名單與傷停明細",
    "射門與射正",
    "場均射門",
    "場均被射門",
    "場均射正",
    "場均被射正",
    "進球時段",
    "角球與失角",
    "場均角球",
    "場均失角",
    "平均黃牌",
    "對手黃牌",
    "主裁判紀錄",
    "球員個人數據",
    "比分、贏輸球數與半全場",
    "本場盤口與近十場過盤",
    "過",
    "倒",
    "看更多明細",
    "未提供",
    "上季主帥",
    "佩普・瓜迪奧拉",
    "埃迪・豪",
    "常見比分",
    "贏幾球／輸幾球分布",
    "半全場分布",
    "客場 7 場",
    "主場 8 場",
]
BANNED = [
    "車路士", "紐卡素", "阿仙奴", "過／未", "過 未",
    "7/7 場", "8/8 場",
    "本季開季前換帥，上季主帥是",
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
        if layout.get("overflow"):
            return fail(f"桌機出現水平溢出：{layout}")
        mobile_text, mobile_opened, mobile_layout, _ = render(
            url, Path("/tmp/football-v2-plain-m.txt"), Path("/tmp/football-v2-opened-m.txt"),
            Path("/tmp/football-v2-layout-mobile.json"), Path("/tmp/football-v2-collapsed-m.json"), 390,
        )
        err = check_text(mobile_text + "\n" + mobile_opened)
        if err:
            return fail("手機版" + err)
        if "讓" not in mobile_opened and "受讓" not in mobile_opened and "平手" not in mobile_opened:
            return fail("手機展開過盤明細缺少讓球線")
        if mobile_layout.get("overflow"):
            return fail(f"手機出現水平溢出：{mobile_layout}")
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
