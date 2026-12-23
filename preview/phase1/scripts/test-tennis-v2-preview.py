#!/usr/bin/env python3
"""Render the tennis v2 preview and assert the published rules."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "tennis-v2-preview.json"
HTML = ROOT / "tennis-v2-preview.html"
LETTER = re.compile(r"[A-Za-z]")
CAPTURE = r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9335","--user-data-dir=/tmp/chrome-tennis-test",
  "about:blank",
], { stdio: "ignore" });
async function waitPort() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch("http://127.0.0.1:9335/json/version")).ok) return; } catch {}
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
  const created = await fetch("http://127.0.0.1:9335/json/new?" + encodeURIComponent(url), { method: "PUT" });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const send = cdp(ws);
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url });
  await delay(1800);
  const text = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
  writeFileSync(process.argv[3], text.result.value);
  const opened = await send("Runtime.evaluate", { expression: `(() => {
    document.querySelectorAll('[data-open]').forEach(btn => btn.click());
    return document.body.innerText;
  })()`, returnByValue: true });
  writeFileSync(process.argv[4], opened.result.value);
  const compact = await send("Runtime.evaluate", { expression: `(() => {
    document.getElementById('compact-toggle').click();
    document.querySelectorAll('[data-open]').forEach(btn => { if (!btn.hidden) btn.click(); });
    return document.body.innerText;
  })()`, returnByValue: true });
  writeFileSync(process.argv[6], compact.result.value);
  const collapsed = await send("Runtime.evaluate", { expression: `(() => {
    const section = document.getElementById('h2h');
    const before = section.getBoundingClientRect().top + window.scrollY;
    const close = section.querySelector('[data-close="h2h-detail"]');
    close.click();
    const after = section.getBoundingClientRect().top + window.scrollY;
    return JSON.stringify({ before, after, hidden: document.getElementById('h2h-detail').hidden });
  })()`, returnByValue: true });
  writeFileSync(process.argv[5], collapsed.result.value);
  ws.close();
} finally {
  chrome.kill("SIGKILL");
}
"""

PLAIN_LABELS = [
    "常打的對手排名",
    "平均每場贏幾局",
    "常見總局數",
]
DETAIL_LABELS = [
    "打兩盤常見總局數",
    "打三盤常見總局數",
]
SERVE_LABELS = [
    "發球直接得分率",
    "被發球直接得分率",
    "雙發失誤率",
    "守住破發點 配 搶下破發點",
]
OLD_LABELS = [
    "對手排名中位數",
    "平均淨局",
    "總局中位數",
    "兩盤結束總局中位數",
    "三盤結束總局中位數",
    "每百個發球分發球直接得分",
    "每百個發球分被對手發球直接得分",
    "每百次二發雙發失誤",
    "救回破發點 配 破發點兌現",
]


def fail(msg: str) -> int:
    print(msg)
    return 1


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    html = HTML.read_text(encoding="utf-8")
    assert payload["jia"]["name"] == "莎芭蓮卡"
    assert payload["yi"]["name"] == "基斯"
    assert payload["h2h"]["career"]["matches"] == 5
    assert payload["h2h"]["last3y"]["matches"] == 3
    assert payload["match"]["surface"] == "室外硬地"
    assert payload["match"]["format"] == "三盤兩勝"
    assert payload["sources"] and len(payload["sources"]) >= 4
    assert payload["odds"]["historySpreadAvailable"] is False
    assert payload["compareHeader"]["jia"] == "莎芭蓮卡（甲）"
    assert payload["compareHeader"]["yi"] == "基斯（乙）"
    assert "compareHeader.jia" in html and "compareHeader.yi" in html
    missing_html = [item for item in PLAIN_LABELS + DETAIL_LABELS + SERVE_LABELS if item not in html]
    if missing_html:
        return fail("頁面原始碼缺少白話欄位：" + "、".join(missing_html))
    old_html = [item for item in OLD_LABELS if item in html]
    if old_html:
        return fail("頁面原始碼仍有舊欄位：" + "、".join(old_html))

    # 搶七不可算成十局：交手美網比分應保留搶七小分，總局仍是各盤局數相加
    uso = next(m for m in payload["h2h"]["meetings"] if "美國網球公開賽" in m["tourney"])
    assert uso["gamesJia"] + uso["gamesYi"] == 32, uso
    assert any(s.get("tb") is not None for s in uso["sets"])

    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8768", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    helper = Path("/tmp/tennis-v2-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    plain = Path("/tmp/tennis-v2-innertext.txt")
    opened = Path("/tmp/tennis-v2-opened.txt")
    collapsed = Path("/tmp/tennis-v2-collapsed.json")
    compact = Path("/tmp/tennis-v2-compact.txt")
    try:
        time.sleep(0.4)
        subprocess.check_call(
            [
                "node", str(helper),
                "http://127.0.0.1:8768/tennis-v2-preview.html",
                str(plain), str(opened), str(collapsed), str(compact),
            ],
            timeout=40,
        )
        text = plain.read_text(encoding="utf-8")
        opened_text = opened.read_text(encoding="utf-8")
        compact_text = compact.read_text(encoding="utf-8")
        both = text + "\n" + opened_text + "\n" + compact_text
        letters = LETTER.findall(both)
        if letters:
            # 找出含英文字母的片段
            bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", both)})
            return fail("發現英文字母：" + " | ".join(bad[:12]))
        required = [
            "真實歷史大滿貫賽前實算預覽",
            "莎芭蓮卡（甲）",
            "基斯（乙）",
            "室外硬地",
            "三盤兩勝",
            "雙方交手",
            "近三年逐場交手",
            "看更多明細",
            "生涯最高第",
            "資料精簡模式",
            "國際盤",
            "當熱門",
            "當冷門",
        ]
        missing = [item for item in required if item not in both]
        if missing:
            return fail("缺少必要標題：" + "、".join(missing))
        missing_plain = [item for item in PLAIN_LABELS if item not in text or item not in compact_text]
        if missing_plain:
            return fail("資料模式或精簡模式缺少白話欄位：" + "、".join(missing_plain))
        missing_detail = [item for item in DETAIL_LABELS if item not in opened_text or item not in compact_text]
        if missing_detail:
            return fail("展開明細缺少白話欄位：" + "、".join(missing_detail))
        missing_serve = [item for item in SERVE_LABELS if item not in opened_text]
        if missing_serve:
            return fail("資料模式缺少發球白話欄位：" + "、".join(missing_serve))
        old_hit = [item for item in OLD_LABELS if item in both]
        if old_hit:
            return fail("出現舊欄位名稱：" + "、".join(old_hit))
        if "過" not in opened_text and "倒" not in opened_text:
            # 過盤整塊隱藏時，頁面仍須出現過／倒用詞說明
            if "過／倒" not in both and "過盤" not in both:
                return fail("缺少過／倒或過盤說明")
        banned = [
            "致勝球", "非受迫失誤", "上網成功", "球速指數", "單雙",
            "預測比分", "推薦投注", "生涯獎金",
        ]
        hit = [item for item in banned if item in both]
        if hit:
            return fail("出現已刪項目：" + "、".join(hit))
        if "搶十" in both and "沒有取代決勝盤的搶十" not in both:
            return fail("搶十說明不完整")
        if "10 局" in both and "搶十" in both:
            return fail("疑似把搶十算成十局")
        state = json.loads(collapsed.read_text(encoding="utf-8"))
        if not state.get("hidden"):
            return fail("收合後明細沒有關上")
        if abs(state["after"] - state["before"]) > 80:
            return fail(f"收合後跳離該區：{state}")
        print("可見文字沒有英文字母，必要區塊、白話欄位、過盤說明與收合行為都通過。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
