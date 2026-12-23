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
  const tabs = await send("Runtime.evaluate", { expression: `(() => {
    const labels = {};
    for (const key of ['w52All', 'last10', 'career', 'w52Indoor']) {
      const btn = document.querySelector('[data-range="' + key + '"]');
      btn.click();
      const heading = [...document.querySelectorAll('#first .metric .lab')].map(n => n.childNodes[0].textContent.trim());
      labels[key] = heading.find(t => t.includes('戰績')) || heading.join('|');
    }
    return JSON.stringify(labels);
  })()`, returnByValue: true });
  writeFileSync(process.argv[6], tabs.result.value);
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
    "平均每場贏局 配 平均每場輸局",
    "常見總局數",
    "第一盤平均總局數",
    "近況大小局參考",
    "最近七日",
    "最近十四日",
    "自己發球局守住比例",
    "破掉對手發球局比例",
    "第一次發球進界比例",
    "接發球得分比例",
    "平均每場多贏／少贏幾局",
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
    "保發率",
    "破發率",
    "一發進球率",
    "接發得分率",
    "淨局",
    "搶十",
]


def fail(msg: str) -> int:
    print(msg)
    return 1


def main() -> int:
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    html = HTML.read_text(encoding="utf-8")
    assert payload["jia"]["name"] == "高芙"
    assert payload["yi"]["name"] == "普汀塞娃"
    assert payload["h2h"]["career"]["matches"] == 4
    assert payload["h2h"]["career"]["jia"] == 3
    assert payload["h2h"]["career"]["yi"] == 1
    assert payload["match"]["surface"] == "室內硬地"
    assert payload["match"]["format"] == "三盤兩勝"
    assert payload["match"]["taiwanDate"] == "2027/1/2"
    assert payload["match"]["event"] == "聯合盃"
    assert payload["sources"] and len(payload["sources"]) >= 4
    assert payload["odds"]["historySpreadAvailable"] is False
    assert payload["compareHeader"]["jia"] == "高芙（甲）"
    assert payload["compareHeader"]["yi"] == "普汀塞娃（乙）"
    assert "compareHeader.jia" in html and "compareHeader.yi" in html
    missing_html = [item for item in PLAIN_LABELS + DETAIL_LABELS + SERVE_LABELS if item not in html]
    if missing_html:
        return fail("頁面原始碼缺少白話欄位：" + "、".join(missing_html))
    html_wo_new = html.replace("決勝局搶十分", "")
    old_html = [item for item in OLD_LABELS if item in html_wo_new]
    if old_html:
        return fail("頁面原始碼仍有舊欄位：" + "、".join(old_html))

    # 退賽規則與最近十場勝負必須一致
    for side in ("jia", "yi"):
        rec = payload[side]["ranges"]["last10"]["agg"]
        recent = payload[side]["recent"]
        assert rec["matches"] == len(recent) == 10
        assert rec["wins"] + rec["losses"] == rec["matches"]
        assert rec["wins"] == sum(1 for row in recent if row["won"])
        for row in recent:
            if row["retired"] and row["won"] and row["result"] != "對手退賽・勝":
                return fail("對手退賽未標成對手退賽・勝")
            if row["retired"] and (not row["won"]) and row["result"] != "退賽・敗":
                return fail("本人退賽未標成退賽・敗")
            if row["player"] not in row.get("player", ""):
                return fail("近況缺少選手名")
            if row["player"] not in (payload["jia"]["name"], payload["yi"]["name"]):
                return fail("近況選手名不正確")

    uso_ok = True
    for m in payload["h2h"]["meetings"]:
        if m["gamesJia"] + m["gamesYi"] <= 0:
            uso_ok = False
    assert uso_ok

    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8768", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    helper = Path("/tmp/tennis-v2-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    plain = Path("/tmp/tennis-v2-innertext.txt")
    opened = Path("/tmp/tennis-v2-opened.txt")
    collapsed = Path("/tmp/tennis-v2-collapsed.json")
    tabs = Path("/tmp/tennis-v2-tabs.json")
    try:
        time.sleep(0.4)
        subprocess.check_call(
            [
                "node", str(helper),
                "http://127.0.0.1:8768/tennis-v2-preview.html",
                str(plain), str(opened), str(collapsed), str(tabs),
            ],
            timeout=40,
        )
        text = plain.read_text(encoding="utf-8")
        opened_text = opened.read_text(encoding="utf-8")
        both = text + "\n" + opened_text
        letters = LETTER.findall(both)
        if letters:
            bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", both)})
            return fail("發現英文字母：" + " | ".join(bad[:12]))
        if "過／未" in both:
            return fail("出現過／未")
        required = [
            "聯合盃女單賽前數據",
            "高芙（甲）",
            "普汀塞娃（乙）",
            "室內硬地",
            "三盤兩勝",
            "生涯交手",
            "生涯逐場交手",
            "看更多明細",
            "生涯最高第",
            "國際盤參考",
            "過／倒",
            "2027/1/2",
            "對手退賽・勝" if any(r["retired"] and r["won"] for r in payload["jia"]["recent"] + payload["yi"]["recent"]) else "中途退賽計入勝負",
            "退賽・敗" if any(r["retired"] and not r["won"] for r in payload["jia"]["recent"] + payload["yi"]["recent"]) else "退賽・敗",
        ]
        # 高芙近十二個月有本人退賽，展開明細必須看得到退賽・敗
        missing = [item for item in required if item not in both]
        if missing:
            return fail("缺少必要標題：" + "、".join(missing))
        missing_plain = [item for item in PLAIN_LABELS if item not in text]
        if missing_plain:
            return fail("缺少白話欄位：" + "、".join(missing_plain))
        missing_detail = [item for item in DETAIL_LABELS if item not in opened_text]
        if missing_detail:
            return fail("展開明細缺少白話欄位：" + "、".join(missing_detail))
        missing_serve = [item for item in SERVE_LABELS if item not in text and item not in opened_text]
        if missing_serve:
            return fail("缺少發球白話欄位：" + "、".join(missing_serve))
        both_wo_new = both.replace("決勝局搶十分", "")
        old_hit = [item for item in OLD_LABELS if item in both_wo_new]
        if old_hit:
            return fail("出現舊欄位名稱：" + "、".join(old_hit))
        banned = [
            "致勝球", "非受迫失誤", "上網成功", "球速指數", "單雙",
            "預測比分", "推薦投注", "生涯獎金",
            "真實歷史大滿貫賽前實算預覽", "資料精簡模式", "實算預覽",
            "當熱門", "當冷門", "對左手", "對右手", "年齡與身高", "持拍",
            "每發球局面臨破發點",
        ]
        hit = [item for item in banned if item in both]
        if hit:
            return fail("出現已刪或內部用語：" + "、".join(hit))
        if "高芙 3 勝 比 1 勝 普汀塞娃" not in both:
            return fail("交手總計沒有把選手名放在數字旁")
        if "高芙" not in text or "普汀塞娃" not in text:
            return fail("缺少選手名")
        # 近況比分不可只剩裸局數
        if "高芙 6 比" not in both and "高芙 3 比" not in both and "高芙 7 比" not in both:
            return fail("近況比分沒有標出選手方向")
        tab_state = json.loads(tabs.read_text(encoding="utf-8"))
        expect = {
            "w52All": "近五十二週全場地戰績",
            "last10": "最近十場戰績",
            "career": "生涯戰績",
            "w52Indoor": "同場地（室內硬地）戰績",
        }
        for key, label in expect.items():
            if tab_state.get(key) != label:
                return fail(f"切換範圍後標題未更新：{key} -> {tab_state.get(key)}")
        if "搶十" in both.replace("決勝局搶十分", ""):
            return fail("仍出現搶十簡稱")
        if "決勝局搶十分" not in both:
            return fail("缺少決勝局搶十分說明")
        state = json.loads(collapsed.read_text(encoding="utf-8"))
        if not state.get("hidden"):
            return fail("收合後明細沒有關上")
        if abs(state["after"] - state["before"]) > 80:
            return fail(f"收合後跳離該區：{state}")
        print("可見文字沒有英文字母，範圍標題、退賽規則、比分方向與收合行為都通過。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
