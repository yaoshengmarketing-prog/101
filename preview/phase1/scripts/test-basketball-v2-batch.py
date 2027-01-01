#!/usr/bin/env python3
"""Validate multi-league basketball v2 preview pages and snapshots."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HUB = ROOT / "data" / "basketball-v2" / "hub.json"
GAMES = ROOT / "data" / "basketball-v2" / "games"
WORD = re.compile(r"[A-Za-z]{2,}")
SCORE = re.compile(r"\d+\s*比\s*\d+")
NAMED_SCORE = re.compile(r"[\u4e00-\u9fff·]+\s+\d+\s*比\s*\d+\s+[\u4e00-\u9fff·]+")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
ESPN_KEY = {
    "GS": "GS", "GSW": "GS", "NO": "NO", "NOP": "NO", "NY": "NY", "NYK": "NY",
    "SA": "SA", "SAS": "SA", "UTAH": "UTAH", "UTA": "UTAH", "WSH": "WSH", "WAS": "WSH",
}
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


ALLOWED_ENGLISH = ("NBA", "NCAA", "CBA", "NHL", "ATP", "WTA")
SOURCE_NAME_LEAGUES = {"ncaa", "ncaam", "euroleague", "easl"}


def replace_source_names(text: str, source_names: set[str]) -> str:
    for name in sorted(source_names, key=len, reverse=True):
        text = re.sub(r"(?<![A-Za-z])" + re.escape(name) + r"(?![A-Za-z])", "隊伍", text)
    return text


def source_team_names(snapshot: dict) -> set[str]:
    if snapshot.get("game", {}).get("leagueId") not in SOURCE_NAME_LEAGUES:
        return set()
    names = []
    for side in ("away", "home"):
        team = snapshot.get(side) or {}
        names.extend([team.get("name"), (team.get("rest") or {}).get("lastOpp")])
        names.extend(row.get("opp") for row in team.get("recentScores") or [])
    names.extend(row.get("oppName") for row in snapshot.get("commonOpponents") or [])
    return {name for name in names if name and WORD.search(name)}


def visible_english(text: str, source_names: set[str]) -> list[str]:
    cleaned = replace_source_names(text or "", source_names)
    for token in ALLOWED_ENGLISH:
        cleaned = cleaned.replace(token, "")
    return WORD.findall(cleaned)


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
    if len(data.get("commonOpponents") or []) > 5:
        errors.append(f"{path.name} 共同對手超過五隊")
    for side in ("away", "home"):
        team = data.get(side) or {}
        name = team.get("name")
        if not name or name != (game.get(side) or {}).get("name"):
            errors.append(f"{path.name} 隊名與賽程不一致")
        elif game.get("leagueId") not in SOURCE_NAME_LEAGUES and WORD.search(name):
            errors.append(f"{path.name} 隊名不是中文")
        season = team.get("season") or {}
        if season.get("games") and season.get("avg"):
            if season["avg"].get("scored") in (0, 0.0) and season["avg"].get("conceded") in (0, 0.0):
                errors.append(f"{path.name} 出現可疑零值場均")
    return errors


def fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def nba_standings_games() -> dict[str, int]:
    payload = fetch_json("https://site.api.espn.com/apis/v2/sports/basketball/nba/standings")
    out = {}
    for conf in payload.get("children") or []:
        for entry in ((conf.get("standings") or {}).get("entries")) or []:
            stats = {s.get("name"): s for s in entry.get("stats") or []}
            abbr = ESPN_KEY.get(entry.get("team", {}).get("abbreviation"), entry.get("team", {}).get("abbreviation"))
            wins = stats.get("wins", {}).get("value")
            losses = stats.get("losses", {}).get("value")
            if abbr and wins is not None and losses is not None:
                out[abbr] = int(float(wins)) + int(float(losses))
    return out


def nba_completed_before(team_espn_id: str, start: str) -> int:
    payload = fetch_json(
        f"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_espn_id}/schedule?season=2027"
    )
    count = 0
    for ev in payload.get("events") or []:
        comp = (ev.get("competitions") or [{}])[0]
        done = ((comp.get("status") or {}).get("type") or {}).get("completed")
        ev_start = ev.get("date") or ""
        if done and ev_start < start:
            count += 1
    return count


def check_nba_season_counts(path: Path, standings: dict[str, int]) -> list[str]:
    errors = []
    data = json.loads(path.read_text(encoding="utf-8"))
    game = data.get("game") or {}
    if game.get("leagueId") != "nba":
        return errors
    start = None
    # snapshots store Taiwan time, recover ISO from h2h or skip if missing
    # Use game id schedule via team keys stored on snapshot.
    for side in ("away", "home"):
        team = data.get(side) or {}
        key = team.get("key")
        games = (team.get("season") or {}).get("games")
        official = standings.get(key)
        prior = team.get("priorSeasonH2hGames") or 0
        if official is None:
            errors.append(f"{path.name} {key} 沒有官方戰績場次")
            continue
        if games != official:
            errors.append(f"{path.name} {team.get('name')} 全季 {games} 場，官方戰績 {official} 場")
        if prior and games == official + prior:
            errors.append(f"{path.name} {team.get('name')} 全季場次混入前季交手 {prior} 場")
        if games and official and games > official:
            errors.append(f"{path.name} {team.get('name')} 全季場次多於官方戰績")
    return errors


def check_visible_scores(text: str, source_names: set[str]) -> str | None:
    text = replace_source_names(text, source_names)
    bare = []
    for line in text.splitlines():
        if SCORE.search(line) and not NAMED_SCORE.search(line):
            bare.append(line.strip())
    if bare:
        return "出現沒寫隊名的比分：" + "、".join(bare[:8])
    if "比" in text and not NAMED_SCORE.search(text):
        return "頁面有比分但沒寫左右隊名"
    return None


def render(url: str, out: Path) -> str:
    helper = Path("/tmp/bball-v2-batch-innertext.mjs")
    helper.write_text(CAPTURE, encoding="utf-8")
    subprocess.check_call(["node", str(helper), url, str(out)], timeout=40)
    return out.read_text(encoding="utf-8")


def render_hub_all_tabs(url: str) -> str:
    helper = Path("/tmp/bball-v2-batch-hub-tabs.mjs")
    helper.write_text(CAPTURE.replace(
        'const text = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });',
        '''const text = await send("Runtime.evaluate", { expression: `(() => {
    const tabs = [...document.querySelectorAll("[role=tab]")];
    const chunks = [document.body.innerText];
    for (const tab of tabs) { tab.click(); chunks.push(document.body.innerText); }
    return chunks.join("\\\\n");
  })()`, returnByValue: true });'''
    ), encoding="utf-8")
    out = Path("/tmp/bball-v2-hub-all.txt")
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
    listed = [ROOT / row["file"] for lg in leagues for row in lg.get("games") or []]
    files = sorted(set(listed))
    if not files or len(listed) != len(files) or any(path.parent != GAMES or not path.is_file() for path in files):
        print("總覽沒有場次，或有重複或缺少單場檔案的場次")
        return 1
    source_names = set().union(*(source_team_names(json.loads(path.read_bytes())) for path in files))
    errors = []
    for path in files:
        errors.extend(check_snapshot(path))
    try:
        standings = nba_standings_games()
    except Exception as err:
        print("無法讀取官方戰績表", err)
        return 1
    if len(standings) < 30:
        print("官方戰績表球隊不足")
        return 1
    saved = ROOT / "data" / "basketball-v2" / "standings.json"
    if saved.exists():
        saved_teams = (json.loads(saved.read_text(encoding="utf-8")).get("teams") or {})
        for key, row in saved_teams.items():
            if standings.get(key) != row.get("games"):
                errors.append(f"存檔戰績與官方戰績不一致 {key}")
    for path in files:
        errors.extend(check_nba_season_counts(path, standings))
        data = json.loads(path.read_text(encoding="utf-8"))
        if (data.get("game") or {}).get("leagueId") != "nba":
            for side in ("away", "home"):
                team = data.get(side) or {}
                games = (team.get("season") or {}).get("games")
                scheduled = team.get("scheduleSeasonGames")
                if games is not None and scheduled is not None and games != scheduled:
                    errors.append(f"{path.name} {team.get('name')} 全季 {games} 場，本季賽程已賽 {scheduled} 場")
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
        words = visible_english(hub_text, source_names)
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
        if empty:
            hub_all = render_hub_all_tabs("http://127.0.0.1:8768/basketball-v2-hub.html")
            if "今日無賽事" not in hub_all and "資料載入失敗" not in hub_all:
                print("無賽程聯賽未標註")
                return 1
            words = visible_english(hub_all, source_names)
            if words:
                print("總覽切換聯賽後發現英文：", words)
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
            game_names = source_team_names(json.loads((ROOT / game["file"]).read_bytes()))
            words = visible_english(text, game_names)
            if words:
                print("單場發現英文：", words, url)
                return 1
            required = [
                "兩隊近三年交手", "傷兵名單與近況", "看更多明細", "（客）", "（主）",
                "分差、節奏與共同對手", "全季平均得失分", "近十場平均得失分",
                "全季進攻節奏快慢", "全季勝分差分布",
            ]
            missing = [item for item in required if item not in text]
            if missing:
                print("單場缺少必要標題：", missing, url)
                return 1
            banned = [
                "進攻效率", "防守效率", "效率淨值", "近五場碰到不同球隊",
                "攻守、分差與共同對手", "全季場均", "近五場場均", "比賽節奏",
                "比賽快慢", "本站估算", "過／未", "過 3 未", "綜合命中率",
                "主力近三場與前三場出手", "先發調整", "對勝率五成以上",
                "近五場與前五場淨勝分", "半場領先守住",
            ]
            hit = [item for item in banned if item in text]
            if hit:
                print("單場出現已刪或舊名稱：", hit, url)
                return 1
            if any(mark in text for mark in ("暫無傷兵資料來源", "本聯賽未提供該項公開統計")):
                print("單場仍顯示缺值文字", url)
                return 1
            score_err = check_visible_scores(text, game_names)
            if score_err:
                print(score_err, url)
                return 1
        print(f"檢查通過：聯賽 {len(leagues)}，場次 {len(files)}。")
        return 0
    finally:
        server.terminate()
        server.wait(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())
