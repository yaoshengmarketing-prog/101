#!/usr/bin/env python3
"""Render the tennis v2 preview and assert the published rules."""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "tennis-v2-preview.json"
HTML = ROOT / "tennis-v2-preview.html"
HUB = ROOT / "data" / "tennis-v2" / "hub.json"
GAMES = ROOT / "data" / "tennis-v2" / "games"
HUB_HTML = ROOT / "tennis-v2-hub.html"
LETTER = re.compile(r"[A-Za-z]")
ALLOWED_LEAGUES = ("ATP 男子職網", "WTA 女子職網", "ATP／WTA 世界排名", "NBA 美國職籃", "NHL 北美冰球")


def strip_allowed_english(text: str) -> str:
    cleaned = text or ""
    for label in ALLOWED_LEAGUES:
        cleaned = cleaned.replace(label, "")
    for token in ("NBA", "NHL", "NCAA", "CBA"):
        cleaned = cleaned.replace(token, "")
    return cleaned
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
    const openBtn = document.querySelector('[data-open="h2h-detail"]');
    const closeBtn = document.querySelector('[data-close="h2h-detail"]');
    const openHidden = !openBtn || openBtn.hidden || getComputedStyle(openBtn).display === 'none';
    const closeVisible = !!closeBtn && getComputedStyle(closeBtn).display !== 'none';
    return JSON.stringify({ text: document.body.innerText, openHidden, closeVisible });
  })()`, returnByValue: true });
  writeFileSync(process.argv[4], opened.result.value);
  const tabs = await send("Runtime.evaluate", { expression: `(() => {
    const labels = {};
    for (const key of ['w52All', 'last10', 'career', 'w52Outdoor', 'y3Outdoor']) {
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
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });
  const mobile = await send("Runtime.evaluate", { expression: `(() => ({
    viewport: document.documentElement.clientWidth,
    pageWidth: document.documentElement.scrollWidth,
    badges: [...document.querySelectorAll('[data-match-board] .badge')].map(badge => badge.textContent),
  }))()`, returnByValue: true });
  const { viewport, pageWidth, badges } = mobile.result.value;
  if (viewport !== 390 || pageWidth > viewport || badges.length !== 2 ||
      badges.some(badge => !/^第 \d+ 名（生涯最高第 \d+ 名）$/.test(badge))) {
    throw new Error("390px 記分板驗證失敗 " + JSON.stringify(mobile.result.value));
  }
  for (const width of [390, 1200]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width, height: 844, deviceScaleFactor: 1, mobile: width === 390,
    });
    for (const game of [
      "wta-uc20270101-donnavekic-yuliaputintseva",
      "wta-uc20270104-cocogauff-donnavekic",
    ]) {
      await send("Page.navigate", { url: url + "?game=" + game });
      await delay(800);
      const check = await send("Runtime.evaluate", { expression: `(() => {
        const keys = [...document.querySelectorAll('[data-range]')].map(btn => btn.dataset.range);
        let foundExample = false;
        let checked = 0;
        for (const key of keys) {
          document.querySelector('[data-range="' + key + '"]').click();
          document.querySelectorAll('[data-open]').forEach(btn => btn.click());
          for (const value of document.querySelectorAll('.stat-value')) {
            const match = value.textContent.match(/（\\d+／\\d+）/);
            if (!match) continue;
            const fraction = value.querySelector('.stat-fraction');
            const cell = value.closest('.stat-cell');
            const range = document.createRange();
            range.selectNodeContents(fraction || value);
            const bounds = cell.getBoundingClientRect();
            const rects = [...range.getClientRects()];
            if (fraction?.textContent !== match[0] || rects.length !== 1 ||
                rects[0].left < bounds.left || rects[0].right > bounds.right ||
                parseFloat(getComputedStyle(cell).borderLeftWidth) === 0) {
              return key + ': ' + value.textContent + ' 括號拆行或超出小格';
            }
            foundExample ||= value.textContent === '64.9％（111／171）';
            checked++;
          }
          if (document.documentElement.clientWidth !== ${width} ||
              document.documentElement.scrollWidth > ${width}) return key + ': 頁面超出視窗';
        }
        return { foundExample, checked };
      })()`, returnByValue: true });
      const result = check.result.value;
      if (!result?.foundExample) {
        throw new Error(width + "px " + game + " " + JSON.stringify(result));
      }
      console.log(width + "px " + game + " 驗證 " + result.checked + " 個括號分數");
    }
  }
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
    "總局數分布",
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


def walk_strings(node, bag):
    if isinstance(node, dict):
        for value in node.values():
            walk_strings(value, bag)
    elif isinstance(node, list):
        for value in node:
            walk_strings(value, bag)
    elif isinstance(node, str):
        bag.append(node)


def check_payload_rules(payload: dict, label: str) -> str | None:
    finished3 = {"2 比 0", "2 比 1", "0 比 2", "1 比 2"}
    finished5 = {"3 比 0", "3 比 1", "3 比 2", "0 比 3", "1 比 3", "2 比 3"}
    finished = finished3 | finished5
    for side in ("jia", "yi"):
        for key, pack in ((payload.get(side) or {}).get("ranges") or {}).items():
            bad = [score for score in (pack.get("agg") or {}).get("scorelines") or {} if score not in finished]
            if bad:
                return f"{label} {side} {key} 完整盤比分分布含未完成比分：" + "、".join(bad)
            if "1 比 1" in ((pack.get("agg") or {}).get("scorelines") or {}):
                return f"{label} {side} {key} 完整盤比分分布出現一比一"
    blob = json.dumps(payload, ensure_ascii=False)
    if "過／未" in blob:
        return f"{label} 出現過／未"
    visible = []
    walk_strings({
        "previewKind": payload.get("previewKind"),
        "cutoffNote": payload.get("cutoffNote"),
        "match": {k: v for k, v in (payload.get("match") or {}).items() if k not in {"id", "tourId"}},
        "compareHeader": payload.get("compareHeader"),
        "jiaName": (payload.get("jia") or {}).get("name"),
        "yiName": (payload.get("yi") or {}).get("name"),
        "notes": payload.get("notes"),
    }, visible)
    for text in visible:
        if LETTER.search(strip_allowed_english(text or "")):
            return f"{label} 可見欄位出現英文：{text}"
    tour = (payload.get("match") or {}).get("tour")
    if tour not in ALLOWED_LEAGUES:
        return f"{label} 聯賽名稱不是 ATP 男子職網或 WTA 女子職網：{tour}"
    return None


def parse_hub_date(value: str) -> date:
    parts = [int(p) for p in str(value or "").replace("-", "/").split("/")[:3]]
    return date(parts[0], parts[1], parts[2])


def check_date_helpers() -> str | None:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        "build_tennis_v2_batch",
        Path(__file__).resolve().parent / "build-tennis-v2-batch.py",
    )
    batch = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(batch)
    if batch.parse_tw_date("2027/01/01") != batch.parse_tw_date("2027/1/1"):
        return "日期正規化沒有把 2027/01/01 與 2027/1/1 視為同一天"
    if batch.display_tw_date("2027-01-05") != "2027/1/5":
        return "日期顯示沒有轉成未補零格式"
    return None


def run_batch(today: str) -> None:
    env = os.environ.copy()
    env["TENNIS_V2_TODAY"] = today
    env["TENNIS_V2_REUSE_GAMES"] = "1"
    subprocess.check_call(
        [sys.executable, str(Path(__file__).resolve().parent / "build-tennis-v2-batch.py")],
        env=env,
    )


def check_simulated_windows() -> str | None:
    helper_err = check_date_helpers()
    if helper_err:
        return helper_err
    cases = {
        "2026-12-24": {"status": "今日無賽事", "min_games": 0, "forbid_past": True},
        "2027-01-01": {"status": "有賽程", "min_games": 1, "forbid_past": True},
        "2027-01-02": {"status": "有賽程", "min_games": 1, "forbid_past": True},
        "2027-01-05": {"status": "有賽程", "min_games": 1, "forbid_past": True},
    }
    try:
        for today, expect in cases.items():
            run_batch(today)
            hub = json.loads(HUB.read_text(encoding="utf-8"))
            if hub.get("status") != expect["status"]:
                return f"{today} 總覽狀態應為 {expect['status']}，實際 {hub.get('status')}"
            games = []
            for tour in hub.get("tours") or []:
                games.extend(tour.get("games") or [])
            if len(games) < expect["min_games"]:
                return f"{today} 今日明日場次不足：{len(games)}"
            window = {parse_hub_date(d) for d in hub.get("dates") or []}
            if any(parse_hub_date(g.get("taiwanDate")) not in window for g in games):
                return f"{today} 今日明日列表混入窗外場次"
            upcoming = hub.get("upcoming") or []
            keys = [(parse_hub_date(r.get("taiwanDate")), r.get("taiwanTime") or "") for r in upcoming]
            if keys != sorted(keys):
                return f"{today} 即將開打未依時間排序"
            today_date = parse_hub_date(today.replace("-", "/"))
            if any(parse_hub_date(r.get("taiwanDate")) < today_date for r in upcoming):
                return f"{today} 即將開打列出已過期場次"
            if any(parse_hub_date(r.get("taiwanDate")) in window for r in upcoming):
                return f"{today} 今日明日場次被放進即將開打"
    finally:
        run_batch("2026-12-24")
    return None


def check_batch() -> str | None:
    if not HUB.exists():
        return "缺少總覽資料 hub.json"
    if not HUB_HTML.exists():
        return "缺少 tennis-v2-hub.html"
    hub = json.loads(HUB.read_text(encoding="utf-8"))
    html = HUB_HTML.read_text(encoding="utf-8")
    preview_html = HTML.read_text(encoding="utf-8")
    if "回聯賽總覽" not in preview_html:
        return "單場頁缺少回聯賽總覽"
    js = (ROOT / "assets" / "tennis-v2.js").read_text(encoding="utf-8")
    if "找不到指定場次，目前顯示預設代表場次" not in preview_html and "找不到指定場次，目前顯示預設代表場次" not in js:
        return "單場頁缺少找不到指定場次的提示"
    if "data:image/svg+xml" not in preview_html or "data:image/svg+xml" not in html:
        return "頁面缺少內嵌圖示"
    if "總局 ${row.total}" not in preview_html and "總局 ${row.total}" not in js:
        return "單場頁沒有把總局數字固定在同一行"
    if "keepFrac" not in preview_html and "keepFrac" not in js:
        return "單場頁沒有避免百分比括號從中間斷行"
    if ("data/tennis-v2/games/" not in preview_html and "data/tennis-v2/games/" not in js) or ("tennis-v2-preview.json" not in preview_html and "tennis-v2-preview.json" not in js):
        return "單場頁沒有依場次載入或缺少預設資料"
    if "今日無賽事" not in html and "今日暫無開賽" not in html and "今日無賽事" not in json.dumps(hub, ensure_ascii=False) and "今日暫無開賽" not in json.dumps(hub, ensure_ascii=False):
        return "總覽缺少今日無賽事處理"
    files = sorted(GAMES.glob("*.json")) if GAMES.exists() else []
    if not files:
        return "沒有產出單場資料"
    listed = []
    for tour in hub.get("tours") or []:
        listed.extend(tour.get("games") or [])
    listed.extend(hub.get("upcoming") or [])
    if hub.get("status") in ("今日暫無開賽", "今日無賽事"):
        if hub.get("tours") and any(tour.get("games") for tour in hub["tours"]):
            return "今日無賽事時仍列出今日明日場次"
        if not hub.get("upcoming") and not hub.get("featured"):
            return "今日無賽事時沒有保留即將開打場次"
    upcoming = hub.get("upcoming") or []
    upcoming_keys = [(parse_hub_date(row.get("taiwanDate")), row.get("taiwanTime") or "") for row in upcoming]
    if upcoming_keys != sorted(upcoming_keys):
        return "即將開打沒有依台灣日期與開賽時間排序"
    today = parse_hub_date((hub.get("dates") or ["2026/12/24"])[0])
    if any(parse_hub_date(row.get("taiwanDate")) < today for row in upcoming):
        return "即將開打列出已過期場次"
    for tour in hub.get("tours") or []:
        if tour.get("name") not in ALLOWED_LEAGUES:
            return f"總覽聯賽名稱不正確：{tour.get('name')}"
    for path in files:
        payload = json.loads(path.read_text(encoding="utf-8"))
        err = check_payload_rules(payload, path.name)
        if err:
            return err
        if not (payload.get("jia") or {}).get("recent") or not (payload.get("yi") or {}).get("recent"):
            return f"{path.name} 近況空白"
        for meeting in (payload.get("h2h") or {}).get("meetings") or []:
            if "0 比 0" in (meeting.get("scoreText") or ""):
                return f"{path.name} 交手比分出現 0 比 0"
            if meeting.get("retired") and meeting.get("jiaWon") is None:
                return f"{path.name} 退賽交手缺少勝負"
        career = (payload.get("h2h") or {}).get("career") or {}
        meetings = (payload.get("h2h") or {}).get("meetings") or []
        if meetings and career.get("matches") != len(meetings):
            return f"{path.name} 生涯交手勝負場次與列出場次不一致"
        for side in ("jia", "yi"):
            minutes = ((payload.get(side) or {}).get("rest") or {}).get("lastMinutes")
            if minutes is None:
                continue
    preview = json.loads(DATA.read_text(encoding="utf-8"))
    err = check_payload_rules(preview, "tennis-v2-preview.json")
    if err:
        return err
    featured = hub.get("featured") or {}
    if featured.get("jia") != "高芙" or featured.get("yi") != "普汀塞娃":
        return "精選場次不是高芙對普汀塞娃"
    return None


def main() -> int:
    date_err = check_simulated_windows()
    if date_err:
        return fail(date_err)
    batch_err = check_batch()
    if batch_err:
        return fail(batch_err)
    payload = json.loads(DATA.read_text(encoding="utf-8"))
    html = HTML.read_text(encoding="utf-8")
    assert payload["jia"]["name"] == "高芙"
    assert payload["yi"]["name"] == "普汀塞娃"
    assert payload["h2h"]["career"]["matches"] == 4
    assert payload["h2h"]["career"]["jia"] == 3
    assert payload["h2h"]["career"]["yi"] == 1
    assert payload["match"]["surface"] == "室外硬地"
    assert payload["jia"]["defaultSampleKey"] == "w52Outdoor"
    assert payload["yi"]["defaultSampleKey"] == "w52Outdoor"
    finished = {"2 比 0", "2 比 1", "0 比 2", "1 比 2"}
    for side in ("jia", "yi"):
        for key, pack in payload[side]["ranges"].items():
            bad = [score for score in pack["agg"]["scorelines"] if score not in finished]
            if bad:
                return fail(f"{side} {key} 完整盤比分分布含未完成比分：" + "、".join(bad))
            if "1 比 1" in pack["agg"]["scorelines"]:
                return fail(f"{side} {key} 完整盤比分分布出現一比一")
    beijing = [r for r in payload["jia"]["recent"] if r["tourney"] == "北京網賽"]
    rounds = [r["round"] for r in beijing]
    dates = [r["date"] for r in beijing]
    if rounds != ["第四輪", "第三輪", "第二輪"]:
        return fail("北京網賽輪次未依九十六人籤表由近到遠標成第四／三／二輪：" + "、".join(rounds))
    if dates != ["2026/10/7", "2026/10/5", "2026/10/3"]:
        return fail("北京網賽日期未使用實際比賽日：" + "、".join(dates))
    if any(r["tourney"] in ("寧波網賽", "印地安泉年終賽", "聯合盃") and r["surface"] == "室內硬地" for r in payload["jia"]["recent"] + payload["yi"]["recent"]):
        return fail("室外硬地賽事被標成室內硬地")
    if not any(r["tourney"] == "美國網球公開賽" and r["round"] == "八強" and r["opp"] == "米拉·安德烈耶娃" for r in payload["jia"]["recent"]):
        return fail("近況漏掉高芙美網八強，八強不可被當成資格賽濾掉")
    assert payload["match"]["format"] == "三盤兩勝"
    assert payload["match"]["taiwanDate"] == "2027/1/2"
    assert payload["match"]["event"] == "聯合盃"
    assert payload["sources"] and len(payload["sources"]) >= 4
    assert payload["odds"]["historySpreadAvailable"] is False
    assert payload["compareHeader"]["jia"] == "高芙（甲）"
    assert payload["compareHeader"]["yi"] == "普汀塞娃（乙）"
    js = (ROOT / "assets" / "tennis-v2.js").read_text(encoding="utf-8")
    assert "compareHeader.jia" in js and "compareHeader.yi" in js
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
        opened_blob = opened.read_text(encoding="utf-8")
        opened_state = json.loads(opened_blob)
        opened_text = opened_state["text"]
        if not opened_state.get("openHidden"):
            return fail("展開後看更多明細按鈕沒有隱藏")
        if not opened_state.get("closeVisible"):
            return fail("展開後收合按鈕沒有出現")
        both = text + "\n" + opened_text
        letters = LETTER.findall(strip_allowed_english(both))
        if letters:
            bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", strip_allowed_english(both))})
            return fail("發現英文字母：" + " | ".join(bad[:12]))
        if "WTA 女子職網" not in both:
            return fail("單場頁缺少 WTA 女子職網")
        if "null 分" in both:
            return fail("頁面出現 null 分")
        if "過／未" in both:
            return fail("出現過／未")
        required = [
            "聯合盃女單賽前數據",
            "高芙（甲）",
            "普汀塞娃（乙）",
            "室外硬地",
            "三盤兩勝",
            "生涯交手",
            "生涯逐場交手",
            "看更多明細",
            "生涯最高",
            "國際盤參考",
            "總局數分布",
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
        if not re.search(r"高芙（甲）\s+普汀塞娃（乙）\s+3 勝\s+生涯交手\s+1 勝", text):
            return fail("生涯交手兩側沒有對齊選手與 3 勝、1 勝")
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
            "w52Outdoor": "同場地（室外硬地）戰績",
            "y3Outdoor": "近三年同場地（室外硬地）戰績",
        }
        for key, label in expect.items():
            if tab_state.get(key) != label:
                return fail(f"切換範圍後標題未更新：{key} -> {tab_state.get(key)}")
        if "搶十" in both.replace("決勝局搶十分", ""):
            return fail("仍出現搶十簡稱")
        if "決勝局搶十分" not in both:
            return fail("缺少決勝局搶十分說明")
        if "目前範圍：高芙 " not in text or "普汀塞娃 " not in text:
            return fail("目前範圍沒有寫出雙方姓名")
        if "改列近三年" in both:
            return fail("仍出現改列近三年說明")
        if "格林威治" in both:
            return fail("仍出現時區說明")
        if "高芙 2 比 6、0 比 2 艾拉" not in opened_text:
            return fail("退賽明細沒有把選手名放在比分旁")
        if "1 比 1" in both:
            return fail("頁面出現不可能的一比一盤分")
        if "北京網賽｜室外硬地｜第二輪" not in both or "北京網賽｜室外硬地｜第四輪" not in both:
            return fail("北京網賽輪次標示不正確")
        if "2026/10/7" not in both or "2026/10/3" not in both:
            return fail("北京網賽沒有顯示實際比賽日")
        state = json.loads(collapsed.read_text(encoding="utf-8"))
        if not state.get("hidden"):
            return fail("收合後明細沒有關上")
        if abs(state["after"] - state["before"]) > 80:
            return fail(f"收合後跳離該區：{state}")
        hub_plain = Path("/tmp/tennis-v2-hub.txt")
        hub_helper = Path("/tmp/tennis-v2-hub.mjs")
        hub_helper.write_text(r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9336","--user-data-dir=/tmp/chrome-tennis-hub",
  "about:blank",
], { stdio: "ignore" });
async function waitPort() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch("http://127.0.0.1:9336/json/version")).ok) return; } catch {}
    await delay(150);
  }
  throw new Error("chrome debug port not ready");
}
try {
  await waitPort();
  const url = process.argv[2];
  const created = await fetch("http://127.0.0.1:9336/json/new?" + encodeURIComponent(url), { method: "PUT" });
  const target = await created.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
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
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id; pending.set(next, { resolve, reject });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Page.navigate", { url });
  await delay(1800);
  const text = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
  writeFileSync(process.argv[3], text.result.value);
  ws.close();
} finally {
  chrome.kill("SIGKILL");
}
""", encoding="utf-8")
        subprocess.check_call(
            ["node", str(hub_helper), "http://127.0.0.1:8768/tennis-v2-hub.html", str(hub_plain)],
            timeout=40,
        )
        hub_text = hub_plain.read_text(encoding="utf-8")
        hub_letters = LETTER.findall(strip_allowed_english(hub_text))
        if hub_letters:
            bad = sorted({m.group(0) for m in re.finditer(r"[^\n]*[A-Za-z][^\n]*", strip_allowed_english(hub_text))})
            return fail("總覽發現英文字母：" + " | ".join(bad[:12]))
        if "ATP 男子職網" not in hub_text or "WTA 女子職網" not in hub_text:
            return fail("總覽缺少 ATP 男子職網或 WTA 女子職網")
        if "今日無賽事" not in hub_text and "今日暫無開賽" not in hub_text and "今日與明日網球單打" not in hub_text:
            return fail("總覽缺少賽事標題或無賽說明")
        if "高芙" not in hub_text or "普汀塞娃" not in hub_text:
            return fail("總覽沒有保留精選場次")
        print("可見文字沒有英文字母，範圍標題、退賽規則、比分方向、總覽與收合行為都通過。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
