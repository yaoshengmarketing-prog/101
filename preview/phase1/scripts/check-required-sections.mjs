#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SPEC_PATH = path.join(REPO_ROOT, "preview/phase1/required-sections.json");

const spec = JSON.parse(fs.readFileSync(SPEC_PATH, "utf8"));
const errors = [];
const warnings = [];
let checksPassed = 0;

function getByPath(obj, dotPath) {
  return dotPath.split(".").reduce((cur, k) => (cur && typeof cur === "object" ? cur[k] : undefined), obj);
}

const missingValue = /未提供|(?:暫|尚)?無(?:此項|傷兵)?資料(?:來源)?|待公布/;
const previewDir = path.join(REPO_ROOT, "preview/phase1");
for (const file of fs.readdirSync(previewDir).filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(previewDir, file), "utf8");
  if (missingValue.test(html)) errors.push(`[預覽缺值] ${file} 含缺值文字`);
  else checksPassed++;
}

function isNonEmpty(val) {
  if (val == null) return false;
  if (typeof val === "string") return Boolean(val.trim()) && !missingValue.test(val) && !/^[-–—]+$/.test(val.trim());
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") {
    return Object.values(val).some((v) => isNonEmpty(v));
  }
  return true;
}

// 1. Global rules check (decisions-log alignment)
// 1a. Live score refresh interval must stay 5000ms
for (const liveFile of ["preview/phase1/assets/v2-live-engine.js", "preview/phase1/assets/live.js"]) {
  const full = path.join(REPO_ROOT, liveFile);
  const src = fs.readFileSync(full, "utf8");
  const expected = spec.globalRules.liveScoreRefreshMs;
  if (!src.includes(String(expected))) {
    errors.push(`[即時比分秒數] ${liveFile} 未設定 ${expected}ms 更新間隔`);
  } else {
    checksPassed++;
  }
}

// 1b. Banned jargon check across UI JS assets (ignoring explicit .replace(...) sanitization lines)
const assetsDir = path.join(REPO_ROOT, "preview/phase1/assets");
for (const fname of fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"))) {
  const lines = fs.readFileSync(path.join(assetsDir, fname), "utf8").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes(".replace(")) continue;
    for (const term of spec.globalRules.bannedTermsInUi) {
      if (line.includes(term)) {
        errors.push(`[禁用術語] preview/phase1/assets/${fname}:${i + 1} 出現禁用詞「${term}」`);
      }
    }
  }
}
checksPassed++;

// 1c. Decisions log file exists
if (!fs.existsSync(path.join(REPO_ROOT, spec.decisionsLogRef))) {
  errors.push(`[定案紀錄] 找不到 ${spec.decisionsLogRef}`);
} else {
  checksPassed++;
}

// 2. Check each page group
for (const [key, cfg] of Object.entries(spec.pages)) {
  // 2a. Single-game pages with requiredSectionIds and dataGlob
  if (cfg.htmlFile && cfg.requiredSectionIds) {
    const htmlPath = path.join(REPO_ROOT, cfg.htmlFile);
    if (!fs.existsSync(htmlPath)) {
      errors.push(`[${cfg.label}] 缺少預渲染頁面 ${cfg.htmlFile}`);
      continue;
    }
    const html = fs.readFileSync(htmlPath, "utf8");
    const rendererSrc = cfg.renderer ? fs.readFileSync(path.join(REPO_ROOT, cfg.renderer), "utf8") : "";
    for (const sec of cfg.requiredSectionIds) {
      const idMarker = `id="${sec.id}"`;
      if (!html.includes(idMarker) && !rendererSrc.includes(idMarker)) {
        errors.push(`[${cfg.label}] 缺少必備區塊 #${sec.id}（${sec.title}）`);
      } else if (!html.includes(idMarker)) {
        errors.push(`[${cfg.label}] 預渲染頁 ${cfg.htmlFile} 未包含 #${sec.id}（${sec.title}）`);
      } else {
        checksPassed++;
      }
    }
  }

  // 2b. Data glob checks
  if (cfg.dataGlob && cfg.requiredDataFields) {
    const dirRel = cfg.dataGlob.replace(/\/\*\.json$/, "");
    const dirFull = path.join(REPO_ROOT, dirRel);
    if (!fs.existsSync(dirFull)) {
      errors.push(`[${cfg.label}] 缺少資料目錄 ${dirRel}`);
      continue;
    }
    const files = fs.readdirSync(dirFull).filter((f) => f.endsWith(".json")).sort();
    if (files.length === 0) {
      warnings.push(`[${cfg.label}] ${dirRel} 今日無比賽 JSON（略過資料內容檢查）`);
      continue;
    }
    const docs = files.map((f) => ({
      file: f,
      data: JSON.parse(fs.readFileSync(path.join(dirFull, f), "utf8")),
    }));

    if (key === "football-single") {
      const hasFields = (row, fields) => row && fields.every(field => Object.hasOwn(row, field));
      for (const { file, data } of docs) {
        const missing = [];
        if (!Array.isArray(data.commonOpponents) || data.commonOpponents.length > 5 ||
            data.commonOpponentsSummary?.opponentCount !== data.commonOpponents.length) {
          missing.push("共同對手與場次");
        }
        if (!data.h2h?.matches?.every(row => hasFields(row, ["shots", "sot", "corners", "yellow", "redEvents"]))) {
          missing.push("交手明細");
        }
        for (const side of ["away", "home"]) {
          const forms = data.forms?.[side];
          const scopeKeys = ["sotPct", "oppSotPct", "blockedFor", "blockedAgainst", "savesFor", "savesAgainst",
            "foulsFor", "foulsAgainst", "redGames", "redAgainstGames", "directRed", "secondYellow", "htYellowFor",
            "htYellowAgainst", "penWon", "penConceded", "penGames", "ownFor", "ownAgainst", "totalGoalsDist",
            "scoredDist", "concededDist", "htTotalDist", "htBtts", "moreGoalsHalf", "scoredBothHalves",
            "concededBothHalves", "matchBreakdown"];
          if (!["all", "away", "home", "noRed"].every(scope => hasFields(forms?.[scope], scopeKeys))) {
            missing.push(`${side} 全季與主客場統計`);
          }
          const table = data.match?.[side];
          const coach = data.coaches?.[side];
          if (!hasFields(coach, ["name", "startDate", "previous", "games", "record", "venueGames", "venueRecord", "scope", "source"]) ||
              (coach.games != null && (!coach.record || !coach.scope || !coach.name))) {
            missing.push(`${side} 主帥資料與統計口徑`);
          }
          if (!hasFields(table, ["played", "remaining", "zoneGaps", "domesticTable"]) ||
              !hasFields(table.zoneGaps, ["tableZone", "top4Gap", "europeGap", "relegationGap", "playoffGap"]) ||
              !hasFields(data.lineups?.[side]?.changes, ["changed", "entered", "left", "prevDate", "lastDate"]) ||
              !hasFields(data.periods?.[side], ["forGames", "againstGames", "firstGoalPeriodDist", "stoppageFor",
                "stoppageAgainst", "concentrationNote"])) {
            missing.push(`${side} 積分、先發與進球時段`);
          }
          if (!data.players?.[side]?.players?.every(row => hasFields(row, ["subIns", "unused", "minutes", "avgSubOffMin",
            "penGoals", "nonPenGoals", "goalShare", "per90Goals", "per90Shots", "per90Sot", "asStarter", "asSub", "recentGames"]))) {
            missing.push(`${side} 球員明細`);
          }
        }
        if (missing.length) errors.push(`[${cfg.label}] ${file} 缺少 ${missing.join("、")}`);
        else checksPassed++;
      }
    }

    if (cfg.requiredDataFields.some(field => field.path === "match.travel.elevationM")) {
      const lost = docs.filter(({ data }) => data.weather?.elevationM != null && data.match?.travel?.elevationM == null);
      if (lost.length) errors.push(`[${cfg.label}] ${lost.length} 場已有天氣海拔資料，但未寫入球場海拔，範例：${lost[0].file}`);
      else checksPassed++;
    }

    for (const field of cfg.requiredDataFields) {
      if (field.when === "always") {
        const missing = docs.filter(({ data }) => !isNonEmpty(getByPath(data, field.path)));
        if (missing.length > 0) {
          errors.push(
            `[${cfg.label}] 必備欄位 ${field.path}（${field.label}）在 ${missing.length}/${docs.length} 場為空，範例：${missing[0].file}`
          );
        } else {
          checksPassed++;
        }
      } else if (field.when === "present") {
        const missing = docs.filter(({ data }) => getByPath(data, field.path) === undefined);
        if (missing.length) {
          errors.push(`[${cfg.label}] 缺少欄位 ${field.path}（${field.label}），範例：${missing[0].file}`);
        } else {
          checksPassed++;
        }
      } else if (field.when === "when_data_present") {
        const filled = docs.filter(({ data }) => isNonEmpty(getByPath(data, field.path)));
        if (filled.length === 0) {
          errors.push(`[${cfg.label}] 條件必備欄位 ${field.path}（${field.label}）在全部 ${docs.length} 場皆為空（疑似抓取斷線或寫死空陣列）`);
        } else {
          checksPassed++;
        }
      } else if (field.when.startsWith("when_league_in:")) {
        const allowed = new Set(field.when.slice("when_league_in:".length).split(","));
        const scoped = docs.filter(({ data }) => {
          const lid = data?.game?.leagueId || data?.match?.leagueId || "";
          return allowed.has(lid);
        });
        if (scoped.length === 0) continue;
        const filled = scoped.filter(({ data }) => isNonEmpty(getByPath(data, field.path)));
        if (filled.length === 0) {
          errors.push(
            `[${cfg.label}] 指定聯賽（${[...allowed].join("/")}）必備欄位 ${field.path}（${field.label}）全部 ${scoped.length} 場皆為空`
          );
        } else {
          checksPassed++;
        }
      }
    }
  }

  // 2c. Multi-page HTML checks (live scores, hubs, standings, classic)
  if (cfg.htmlFiles && cfg.requiredElements) {
    for (const rel of cfg.htmlFiles) {
      const full = path.join(REPO_ROOT, rel);
      if (!fs.existsSync(full)) {
        errors.push(`[${cfg.label}] 缺少頁面 ${rel}`);
        continue;
      }
      const html = fs.readFileSync(full, "utf8");
      for (const marker of cfg.requiredElements) {
        if (!html.includes(marker)) {
          errors.push(`[${cfg.label}] ${rel} 缺少必要元素 ${marker}`);
        } else {
          checksPassed++;
        }
      }
    }
  }
}

// 3. 2027-01-01 定案：預設先列還沒開打的比賽，以及客主／讓分寫法
{
  const app = fs.readFileSync(path.join(REPO_ROOT, "preview/phase1/assets/app.js"), "utf8");
  const site = fs.readFileSync(path.join(REPO_ROOT, "preview/phase1/assets/phase1-site.js"), "utf8");
  const format = fs.readFileSync(path.join(REPO_ROOT, "preview/phase1/assets/format.js"), "utf8");
  const snap = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "preview/phase1/data/phase1-site.json"), "utf8"));
  const need = (ok, message) => { if (ok) checksPassed++; else errors.push(message); };
  need(app.includes("day:'upcoming'") || app.includes('day: \'upcoming\''), "[即將開打] 經典首頁預設不是即將開打");
  need(app.includes("即將開打：今天未開賽、明天與後天"), "[即將開打] 經典首頁缺少今天未開賽、明天與後天標題");
  need(app.includes("class=\"side-tag\"") && app.includes("'客'") && app.includes("'主'"), "[客主標示] 經典首頁卡片缺少客／主標示");
  need(site.includes('renderLeague(data, root, key, "upcoming", scores)') || site.includes("const selected = day || \"upcoming\""), "[即將開打] 聯賽頁預設不是即將開打");
  need(site.includes("後天") && site.includes("dayAfter"), "[即將開打] 新版頁面缺少後天賽程");
  need(format.includes("讓分一律以「讓分方」呈現"), "[讓分寫法] 讓分沒有統一以讓分方呈現");
  need(format.includes("平手"), "[讓分寫法] 平手盤沒有寫平手");
  need(Boolean(snap.dates && snap.dates.dayAfter), "[即將開打] 全站資料缺少後天日期");
  need(Array.isArray(snap.upcoming), "[即將開打] 全站資料缺少即將開打清單");
  const log = fs.readFileSync(path.join(REPO_ROOT, spec.decisionsLogRef), "utf8");
  need(log.includes("預設先呈現還沒開打的比賽") && log.includes("讓分一律以讓分方呈現"), "[定案紀錄] 缺少 2027-01-01 未開賽與讓分定案");
}


// 4. 2027-01-01 第一批補齊：新數據必須出現在渲染程式，錯誤寫法不可再出現
{
  const need = (ok, message) => { if (ok) checksPassed++; else errors.push(message); };
  const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
  const basketball = read("preview/phase1/assets/basketball-v2.js");
  const football = read("preview/phase1/assets/football-v2.js");
  for (const marker of ["本季共同對手 0 支", "目前積分榜區域", "本季國內聯賽排名", "上任日期", "前任主帥", "週中踢過歐戰", "排除己方紅牌場次", "逐場射門明細", "逐場角球明細", "逐場牌數明細",
    "聯賽本季主裁判平均基準", "只看先發", "只看替補", "球員近五場明細", "未踢出", "humidityPct", "windDirDeg"]) {
    if (football.includes(marker)) checksPassed++;
    else errors.push(`[足球單場頁] 缺少完整版顯示 ${marker}`);
  }
  const hockey = read("preview/phase1/assets/hockey-v2.js");
  const tennis = read("preview/phase1/assets/tennis-v2.js");
  const app = read("preview/phase1/assets/app.js");
  need(basketball.includes('id="stored-form"') && basketball.includes("對勝率五成以上球隊") && basketball.includes("近三場出手") && basketball.includes("先發變動"), "[第一批] 籃球頁缺少對強弱隊、先發變動或近期出手");
  need(!football.includes("沒有換帥"), "[第一批] 足球教練仍寫「沒有換帥」");
  need(football.includes("先進球後戰績") && football.includes("先失球後戰績"), "[第一批] 足球頁缺少先進球後戰績");
  need(football.includes('id="weather"') && tennis.includes('id="weather"') && app.includes("開賽天氣"), "[第一批] 足球、網球或美式足球頁缺少開賽天氣");
  need(hockey.includes("givingSpread"), "[第一批] 冰球單場頁讓分沒有改成以讓分方呈現");
  const footballHtml = read("preview/phase1/football-v2-preview.html");
  const basketballHtml = read("preview/phase1/basketball-v2-preview.html");
  const hockeyHtml = read("preview/phase1/hockey-v2-preview.html");
  need(!footballHtml.includes("沒有換帥"), "[第一批] 足球預渲染頁仍寫「沒有換帥」");
  need(!hockeyHtml.includes("主隊受讓") && !hockeyHtml.includes("主隊讓 "), "[第一批] 冰球預渲染頁讓分仍寫主隊受讓或主隊讓");
  const analysisHtml = read("preview/phase1/analysis-v2.html");
  need(!analysisHtml.includes("主隊受讓"), "[第一批] 運彩分析頁讓分仍寫主隊受讓");
  need(!basketballHtml.includes("目前沒有列上傷兵名單的球員") || basketballHtml.includes("NBA"), "[第一批] 籃球預渲染頁傷兵寫法需再核對");
}

// NBA 完整版：新數據與原本已有的籃球明細都必須保留
{
  const renderer = fs.readFileSync(path.join(REPO_ROOT, "preview/phase1/assets/basketball-v2.js"), "utf8");
  const html = fs.readFileSync(path.join(REPO_ROOT, "preview/phase1/basketball-v2-preview.html"), "utf8");
  const labels = [
    ["主場場次", "客場場次"],
    ["上一場延長", "上場"],
    ["贏 1–5 分", "輸 11 分以上"],
    ["有打", "場均得分", "場均失分"],
    ["共同對手對照"],
    ["同等級對手對照"],
    ["主客場＋同等級交叉"],
    ["同休息條件對照"],
    ["上一場先發", "變動狀態"],
    ["本隊", "讓對手"],
    ["移動距離", "時差變化", "本場海拔"],
    ["裁判組（本季執法統計）"],
  ];
  for (const group of labels) {
    // 兩隊先發都有變動時，頁面改列新進先發與退出先發，不會出現「變動狀態」。
    const cards = html.split("<article ").filter(card => card.startsWith('class="dual-card ')).map(card => card.split("</article>")[0]);
    const showsChangedLineup = cards.some(card =>
      card.includes('<span class="starter-lab">上一場先發</span>') &&
      card.includes('<span class="starter-lab">新進先發</span>') &&
      card.includes('<span class="starter-lab">退出先發</span>'));
    const missing = group.filter((label) => !renderer.includes(label) ||
      (!html.includes(label) && !(label === "變動狀態" && showsChangedLineup)));
    if (missing.length) {
      errors.push("[NBA 完整版] 籃球頁缺少 " + missing.join("、"));
    } else {
      checksPassed++;
    }
  }
}

if (warnings.length) {
  console.log("WARN:");
  for (const w of warnings) console.log("  -", w);
}


// 7. 球種總覽頁預設先列還沒開打的比賽（不可把已完賽排在未開賽前面）
{
  const need = (ok, message) => { if (ok) checksPassed++; else errors.push(message); };
  for (const [label, jsFile, htmlFile] of [
    ["籃球總覽", "preview/phase1/assets/basketball-v2.js", "preview/phase1/basketball-v2-hub.html"],
    ["足球總覽", "preview/phase1/assets/football-v2.js", "preview/phase1/football-v2-hub.html"],
    ["冰球總覽", "preview/phase1/assets/hockey-v2.js", "preview/phase1/hockey-v2-hub.html"],
    ["網球總覽", "preview/phase1/assets/tennis-v2.js", "preview/phase1/tennis-v2-hub.html"],
  ]) {
    const js = fs.readFileSync(path.join(REPO_ROOT, jsFile), "utf8");
    need(js.includes("renderHubGameGroups") && js.includes("sortUpcomingFirst"), `[即將開打] ${label} 渲染程式未套用未開賽優先排序`);
    const html = fs.readFileSync(path.join(REPO_ROOT, htmlFile), "utf8");
    const panelMatch = html.match(/data-panel="all"[\s\S]*?<\/section>/);
    const panel = panelMatch ? panelMatch[0] : html;
    const firstFinished = panel.search(/已完賽|已結束/);
    const lastUpcoming = panel.lastIndexOf("未開賽");
    need(!(firstFinished !== -1 && lastUpcoming !== -1 && firstFinished < lastUpcoming), `[即將開打] ${label} 頁面的已完賽比賽排在未開賽比賽前面`);
  }
}

// 8. 新版單場頁必須顯示已擷取的台灣運彩盤；沒有盤口時留空。
{
  const { checkV2Lottery, checkHockeyV2Lottery } = await import("./v2-lottery.mjs");
  const dataDir = path.join(previewDir, "data");
  const lotteryErrors = [...checkV2Lottery(dataDir), ...await checkHockeyV2Lottery(dataDir)];
  errors.push(...lotteryErrors);
  if (!lotteryErrors.length) checksPassed++;
  const need = (ok, message) => { if (ok) checksPassed++; else errors.push(message); };
  for (const [sport, file, expression] of [
    ["足球", "football-v2.js", "C.lotteryOdds(data.odds.taiwan)"],
    ["籃球", "basketball-v2.js", "C.lotteryOdds(data.lines?.taiwan?.status)"],
    ["網球", "tennis-v2.js", "C.lotteryOdds(data.odds?.taiwan)"],
    ["冰球", "hockey-v2.js", "taiwanOdds(data.odds.taiwan, [awayName, homeName])"],
  ]) {
    const js = fs.readFileSync(path.join(previewDir, "assets", file), "utf8");
    need(js.includes(expression), "[運彩盤] " + sport + "新版單場頁未渲染運彩盤口");
  }
}

// 9. 直接從所有已擷取的運彩來源檢查，不使用單場頁配對結果。
{
  const { lotteryCoverage, coverageMessage } = await import("./check-lottery-coverage.mjs");
  const report = lotteryCoverage(path.join(previewDir, "data"));
  const onSite = report.missing.filter(e => e.pages.length);
  const elsewhere = report.missing.filter(e => !e.pages.length);
  for (const e of onSite) errors.push("[運彩盤遺漏] " + coverageMessage(e));
  if (!onSite.length) checksPassed++;
  if (elsewhere.length) {
    console.log("WARN: [運彩盤覆蓋] 網站日期範圍內已擷取 " + report.total + " 場，單場頁未顯示 " +
      report.missing.length + " 場；以下 " + elsewhere.length + " 場找不到對應單場頁（可能為本站未收錄的聯賽或比賽）：");
    for (const e of elsewhere) console.log("  - " + coverageMessage(e));
    if (process.env.GITHUB_ACTIONS === "true")
      console.log("::warning::運彩盤覆蓋：" + elsewhere.length + " 場已擷取的運彩比賽未在單場頁顯示，清單見上方檢查紀錄。");
  }
}

if (errors.length) {
  console.error(`FAIL: 必備數據清單檢查未通過（${errors.length} 項錯誤，${checksPassed} 項通過）：`);
  for (const e of errors) console.error("  ✗", e);
  process.exit(1);
}

console.log(`PASS: 必備數據清單與定案規則檢查全部通過（共 ${checksPassed} 項檢查）。`);
