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
  const created = await fetch("http://127.0.0.1:9334/json/new?" + encodeURIComponent(url), { method: "PUT" });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const send = cdp(ws);
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url });
  await delay(1600);
  const text = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
  writeFileSync(process.argv[3], text.result.value);
  ws.close();
} finally { chrome.kill("SIGKILL"); }
"""


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    assert payload["game"]["away"]["name"] == "金塊"
    assert payload["game"]["home"]["name"] == "湖人"
    assert len(payload["h2h"]) >= 3
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8767", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    helper = Path("/tmp/bball-v2-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    out = Path("/tmp/bball-v2-innertext.txt")
    try:
        time.sleep(0.4)
        subprocess.check_call(
            ["node", str(helper), "http://127.0.0.1:8767/basketball-v2-preview.html", str(out)],
            timeout=30,
        )
        text = out.read_text(encoding="utf-8")
        words = WORD.findall(text)
        if words:
            print("發現英文：", words)
            return 1
        required = ["兩隊近三年交手", "傷兵名單與近況", "看更多明細", "進攻效率", "防守效率", "比賽節奏", "金塊（客）", "湖人（主）", "各節與上下半場得分", "過", "倒"]
        missing = [item for item in required if item not in text]
        if missing:
            print("缺少必要標題：", missing)
            return 1
        banned = ["單雙", "中位數", "自訂分數", "過 7 未", "過 3 未", "過 5 未"]
        hit = [item for item in banned if item in text]
        if hit:
            print("出現已刪項目：", hit)
            return 1
        print("可見文字沒有英文字，必要區塊都在。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
