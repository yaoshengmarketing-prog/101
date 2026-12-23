#!/usr/bin/env python3
"""Render the hockey v2 preview and assert published copy rules."""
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
LETTER = re.compile(r"[A-Za-z]")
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
    "坦帕灣閃電（客）",
    "卡羅萊納颶風（主）",
    "台灣時間",
    "北美職冰",
    "先發守門員對戰",
    "尚未公布",
    "傷停與回歸摘要",
    "同場地近況",
    "平均進球",
    "平均失球",
    "本季、上季、前季交手",
    "守門員細分",
    "整體近況",
    "空門進球",
    "空門失球",
    "第一節平均進球",
    "第二節平均進球",
    "第三節平均進球",
    "先得分勝率",
    "場均射正",
    "場均被射正",
    "多打少得分率",
    "少打多守門率",
    "是否連兩天出賽",
    "主要得分球員",
    "本場盤口與近十場過倒",
    "過",
    "倒",
    "看更多明細",
    "尚未開盤",
    "安德烈·瓦席列夫斯基",
    "彼得·科切特科夫",
]
BANNED = ["過／未", "過/未", "NHL", "OT", "SO"]


def fail(msg: str) -> int:
    print(msg)
    return 1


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
    if "過／未" in text or "過/未" in text:
        return "出現過／未"
    return None


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    html = HTML.read_text(encoding="utf-8")
    assert payload["match"]["away"]["name"] == "坦帕灣閃電"
    assert payload["match"]["home"]["name"] == "卡羅萊納颶風"
    assert payload["match"]["taiwanTime"] == "08:00"
    assert payload["h2h"]["played"] == 7
    assert payload["venueForm"]["away"]["played"] == 18
    assert payload["venueForm"]["home"]["played"] == 17
    assert "compareHeader.away" in html
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8771", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        time.sleep(0.4)
        url = "http://127.0.0.1:8771/hockey-v2-preview.html"
        text, opened, layout, collapsed = render(
            url, Path("/tmp/hockey-v2-plain.txt"), Path("/tmp/hockey-v2-opened.txt"),
            Path("/tmp/hockey-v2-layout-desktop.json"), Path("/tmp/hockey-v2-collapsed.json"), 1200,
        )
        err = check_text(text + "\n" + opened)
        if err:
            return fail(err)
        if layout.get("overflow"):
            return fail(f"桌機出現水平溢出：{layout}")
        mobile_text, mobile_opened, mobile_layout, _ = render(
            url, Path("/tmp/hockey-v2-plain-m.txt"), Path("/tmp/hockey-v2-opened-m.txt"),
            Path("/tmp/hockey-v2-layout-mobile.json"), Path("/tmp/hockey-v2-collapsed-m.json"), 390,
        )
        err = check_text(mobile_text + "\n" + mobile_opened)
        if err:
            return fail("手機版" + err)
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
