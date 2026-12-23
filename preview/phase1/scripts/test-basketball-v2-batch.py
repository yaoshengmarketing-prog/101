#!/usr/bin/env python3
"""Validate multi-league basketball v2 preview pages and snapshots."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HUB = ROOT / "data" / "basketball-v2" / "hub.json"
GAMES = ROOT / "data" / "basketball-v2" / "games"
WORD = re.compile(r"[A-Za-z]{2,}")
CAPTURE = r"""
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const chrome = spawn("google-chrome", [
  "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage",
  "--remote-debugging-port=9335","--user-data-dir=/tmp/chrome-bball-batch",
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
  ws.close();
} finally { chrome.kill("SIGKILL"); }
"""


def visible_english(text: str) -> list[str]:
    return WORD.findall(text)


def check_snapshot(path: Path) -> list[str]:
    errors = []
    data = json.loads(path.read_text(encoding="utf-8"))
    game = data.get("game") or {}
    for key in ("id", "league", "taiwanTime", "taiwanDate", "away", "home", "format"):
        if not game.get(key):
            errors.append(f"{path.name} 缺少 {key}")
    if not data.get("compareHeader", {}).get("away") or "（客）" not in data["compareHeader"]["away"]:
        errors.append(f"{path.name} 缺少客隊標頭")
    if not data.get("compareHeader", {}).get("home") or "（主）" not in data["compareHeader"]["home"]:
        errors.append(f"{path.name} 缺少主隊標頭")
    if data.get("atsCopy", {}).get("miss") != "倒":
        errors.append(f"{path.name} 未使用倒")
    blob = json.dumps(data, ensure_ascii=False)
    if "過 3 未" in blob or "過／未" in blob:
        errors.append(f"{path.name} 出現過／未")
    for side in ("away", "home"):
        team = data.get(side) or {}
        if not team.get("name") or WORD.search(team.get("name") or ""):
            errors.append(f"{path.name} 隊名不是中文")
        season = team.get("season") or {}
        if season.get("games") and season.get("avg"):
            if season["avg"].get("scored") in (0, 0.0) and season["avg"].get("conceded") in (0, 0.0):
                errors.append(f"{path.name} 出現可疑零值場均")
    return errors


def render(url: str, out: Path) -> str:
    helper = Path("/tmp/bball-v2-batch-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    subprocess.check_call(["node", str(helper), url, str(out)], timeout=40)
    return out.read_text(encoding="utf-8")


def main() -> int:
    if not HUB.exists():
        print("缺少總覽資料")
        return 1
    hub = json.loads(HUB.read_text(encoding="utf-8"))
    leagues = hub.get("leagues") or []
    if len(leagues) < 5:
        print("聯賽列不足")
        return 1
    files = sorted(GAMES.glob("*.json"))
    if not files:
        print("沒有產出場次")
        return 1
    listed = sum(len(lg.get("games") or []) for lg in leagues)
    if listed != len(files):
        print("總覽場次與檔案數不一致", listed, len(files))
        return 1
    errors = []
    for path in files:
        errors.extend(check_snapshot(path))
    if errors:
        print("\n".join(errors[:30]))
        return 1

    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", "8768", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        time.sleep(0.4)
        hub_text = render("http://127.0.0.1:8768/basketball-v2-hub.html", Path("/tmp/bball-v2-hub.txt"))
        words = visible_english(hub_text)
        if words:
            print("總覽發現英文：", words)
            return 1
        if "美國職籃" not in hub_text or "聯賽" not in hub_text:
            print("總覽缺少聯賽切換")
            return 1
        empty = [lg["name"] for lg in leagues if not lg.get("games")]
        for name in empty:
            if name not in hub_text:
                print("總覽缺少聯賽名稱", name)
                return 1
        if empty and "今日無開賽或公開資料不足" not in hub_text:
            print("無賽程聯賽未標註")
            return 1

        samples = []
        for lg in leagues:
            if lg.get("games"):
                samples.append(lg["games"][0])
            if len(samples) >= 2:
                break
        if not samples:
            print("沒有可開啟的單場")
            return 1
        # keep original single-game URL compatible
        samples.append({"leagueId": None, "id": None, "file": "data/basketball-v2-preview.json"})
        for i, game in enumerate(samples):
            if game.get("leagueId"):
                url = f"http://127.0.0.1:8768/basketball-v2-preview.html?league={game['leagueId']}&game={game['id']}"
            else:
                url = "http://127.0.0.1:8768/basketball-v2-preview.html"
            text = render(url, Path(f"/tmp/bball-v2-game-{i}.txt"))
            words = visible_english(text)
            if words:
                print("單場發現英文：", words, url)
                return 1
            required = [
                "兩隊近三年交手", "傷兵名單與近況", "看更多明細", "（客）", "（主）",
                "分差、節奏與共同對手", "全季平均得失分", "比賽快慢",
            ]
            missing = [item for item in required if item not in text]
            if missing:
                print("單場缺少必要標題：", missing, url)
                return 1
            banned = [
                "進攻效率", "防守效率", "效率淨值", "近五場碰到不同球隊",
                "攻守、分差與共同對手", "全季場均", "近五場場均", "比賽節奏",
                "本站估算", "過／未", "過 3 未",
            ]
            hit = [item for item in banned if item in text]
            if hit:
                print("單場出現已刪或舊名稱：", hit, url)
                return 1
            if "倒" not in text and "本聯賽未提供該項公開統計" not in text:
                print("單場缺少過盤用詞或降級說明", url)
                return 1
        print(f"檢查通過：聯賽 {len(leagues)}，場次 {len(files)}。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
