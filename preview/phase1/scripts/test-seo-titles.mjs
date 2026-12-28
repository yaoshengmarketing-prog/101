import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORBIDDEN = ["預測", "推薦", "主推", "看好", "必勝", "勝率", "AI預測", "待公布", "尚未開盤", "過／未"];
const FOOTBALL_LEAGUES = { laliga: "西甲", seriea: "義甲", bundesliga: "德甲", ligue1: "法甲", ucl: "歐冠" };
const PAGE_TITLES = {
  "index-v2.html": "運財・運彩 101｜今日即時比分、賽程賽果與運彩分析數據",
  "analysis-v2.html": "運彩分析｜今日 NBA、英超、NHL、網球賽前數據｜運彩101",
  "methodology-v2.html": "資料來源與統計方法｜真實數據與國際盤口徑說明｜運彩101",
  "basketball-v2-hub.html": "籃球運彩分析數據｜NBA 美國職籃、NCAA、CBA｜運彩101",
  "football-v2-hub.html": "足球運彩分析數據｜英超、西甲、義甲、德甲、法甲、歐冠｜運彩101",
  "hockey-v2-hub.html": "冰球運彩分析數據｜NHL 北美冰球今日賽程與門將｜運彩101",
  "tennis-v2-hub.html": "網球運彩分析數據｜ATP 男子職網、WTA 女子職網｜運彩101",
  "nba-v2.html": "NBA 美國職籃 運彩分析數據｜今日賽程、交手、傷兵｜運彩101",
  "epl-v2.html": "英超 運彩分析數據｜今日賽程、交手、傷兵、角球｜運彩101",
  "nhl-v2.html": "NHL 北美冰球 運彩分析數據｜今日賽程、交手、門將｜運彩101",
  "atp-v2.html": "ATP 男子職網 運彩分析數據｜賽程、交手、硬地戰績｜運彩101",
  "wta-v2.html": "WTA 女子職網 運彩分析數據｜賽程、交手、硬地戰績｜運彩101",
  "nba-standings-v2.html": "NBA 美國職籃戰績排名｜東西區主客場與過盤率｜運彩101",
  "epl-standings-v2.html": "英超積分榜｜最新排名、主客場進失球與近況｜運彩101",
  "bundesliga-standings-v2.html": "德甲積分榜｜最新排名、主客場進失球與近況｜運彩101",
  "nhl-standings-v2.html": "NHL 北美冰球戰績排名｜東西區積分與主客場｜運彩101",
  "tennis-rankings-v2.html": "ATP／WTA 世界排名｜男女單最新官方週榜｜運彩101",
  "live-scores.html": "即時比分｜今日 NBA、英超、NHL、網球比分｜運彩101",
  "basketball-live-scores.html": "籃球即時比分｜NBA 美國職籃、NCAA、CBA｜運彩101",
  "football-live-scores.html": "足球即時比分｜英超、西甲、義甲、德甲、法甲、歐冠｜運彩101",
  "hockey-live-scores.html": "冰球即時比分｜NHL 北美冰球今日比分｜運彩101",
  "tennis-live-scores.html": "網球即時比分｜ATP 男子職網、WTA 女子職網｜運彩101",
  "nba-live-scores.html": "NBA 美國職籃即時比分｜今日比分與賽果｜運彩101",
  "epl-live-scores.html": "英超即時比分｜今日比分、賽果與積分｜運彩101",
  "nhl-live-scores.html": "NHL 北美冰球即時比分｜今日比分與賽果｜運彩101",
};
const FEATURED_GAMES = {
  "basketball-v2-preview.html": ["data/basketball-v2-preview.json", (data) => C.basketballSeo(data)],
  "football-v2-preview.html": ["data/football-v2-preview.json", (data) => C.footballSeo(data)],
  "hockey-v2-preview.html": ["data/hockey-v2-preview.json", (data) => C.hockeySeo(data)],
  "tennis-v2-preview.html": ["data/tennis-v2-preview.json", (data) => C.tennisSeo(data)],
};
const PAGE_DESCRIPTIONS = {
  "index-v2.html": "運彩101 整理 NBA 美國職籃、英超、網球與 NHL 北美冰球的今日賽程、比分與每場運彩分析數據：三年交手、主客場平均得分失分與傷兵。",
  "analysis-v2.html": "運彩101 今日運彩分析總覽：彙整 NBA 美國職籃、英超、NHL 北美冰球與 ATP／WTA 網球焦點賽事之三年交手、主客場攻守與國際盤參考。",
  "methodology-v2.html": "運彩101 資料來源、統計口徑與更新機制說明：所有比分、傷兵與戰績皆取自公開官方與主流數據源，盤口統計一律採用國際盤。",
  "basketball-v2-hub.html": "籃球運彩分析數據：NBA 美國職籃、NCAA 美國大學籃球、CBA 中國職籃、歐洲籃球聯賽與東亞超級聯賽今日與明日賽程，每場附交手紀錄、主客場平均得分與失分、傷兵。",
  "football-v2-hub.html": "足球運彩分析數據：英超、歐冠、西甲、義甲、德甲、法甲今日與明日賽程，每場附交手紀錄、主客場平均進球與失球、傷兵與角球數據。",
  "hockey-v2-hub.html": "冰球運彩分析數據：NHL 北美冰球今日與明日賽程，每場附三年交手紀錄、主客場平均進球與失球、先發門將與近況。",
  "tennis-v2-hub.html": "網球運彩分析數據：ATP 男子職網、WTA 女子職網與聯合盃單打賽程，每場附生涯交手紀錄、同場地戰績、發球與接發球統計。",
  "nba-v2.html": "NBA 美國職籃今日與明日賽程，每場附三年交手、近況、主客場平均得分與失分、傷兵與國際盤。",
  "epl-v2.html": "英超今日與明日賽程，每場附三年交手、近況、主客場平均進球與失球、傷兵、角球與國際盤。",
  "nhl-v2.html": "NHL 北美冰球今日與明日賽程，每場附三年交手、近況、主客場平均進球與失球、門將撲救率與國際盤。",
  "atp-v2.html": "ATP 男子職網近期賽程與賽果，每場附生涯交手、同場地戰績、近十場近況、發球與破發數據。",
  "wta-v2.html": "WTA 女子職網近期賽程與賽果，每場附生涯交手、同場地戰績、近十場近況、發球與破發數據。",
  "nba-standings-v2.html": "NBA 美國職籃最新東西區戰績排名、主客場戰績、場均得分與失分、近十場近況與國際盤讓分過盤紀錄。",
  "epl-standings-v2.html": "英超最新積分榜與排名、勝和敗場次、主客場進球與失球數、淨勝球與近況整理。",
  "bundesliga-standings-v2.html": "德甲最新積分榜與排名、勝和敗場次、主客場進球與失球數、淨勝球與近況整理。",
  "nhl-standings-v2.html": "NHL 北美冰球最新東西區戰績排名、積分、主客場戰績、場均進球與失球及近十場近況。",
  "tennis-rankings-v2.html": "ATP 男子職網與 WTA 女子職網最新官方世界單打前 50 排名與積分整理。",
  "live-scores.html": "運彩101 今日即時比分總覽：彙整 NBA 美國職籃、英超、NHL 北美冰球與 ATP／WTA 網球今日進行中比分、已完賽賽果與即將開打賽程，點擊任一場直接查看兩隊完整數據。",
  "basketball-live-scores.html": "籃球今日即時比分與賽果：NBA 美國職籃、NCAA 美國大學籃球、CBA 中國職籃與歐洲籃球聯賽進行中比數、完賽結果與今日賽程，每場可直連兩隊數據頁。",
  "football-live-scores.html": "足球今日即時比分與賽果：英超、歐冠、西甲、義甲、德甲與法甲進行中比數、完賽結果與今日賽程，每場可直連兩隊數據頁。",
  "hockey-live-scores.html": "冰球今日即時比分與賽果：NHL 北美冰球進行中比數、完賽結果（含延長賽與射門決勝標註）與今日賽程，每場可直連兩隊數據頁。",
  "tennis-live-scores.html": "網球今日即時比分與賽果：ATP 男子職網、WTA 女子職網與聯合盃單打比數、完賽結果與近期賽程，每場可直連雙方完整數據頁。",
  "nba-live-scores.html": "NBA 美國職籃今日即時比分、進行中節數與已完賽終場比數，點擊任一場次直接查看兩隊三年交手、傷兵與主客場數據。",
  "epl-live-scores.html": "英超今日即時比分、完賽比數與即將開打賽程，點擊任一場次直接查看兩隊交手、傷兵與角球數據。",
  "nhl-live-scores.html": "NHL 北美冰球今日即時比分、完賽比數與即將開打賽程，點擊任一場次直接查看兩隊交手、主客場進失球與先發門將。",
};
const LIVE_H1S = {
  "live-scores.html": "今日即時比分",
  "basketball-live-scores.html": "籃球即時比分",
  "football-live-scores.html": "足球即時比分",
  "hockey-live-scores.html": "冰球即時比分",
  "tennis-live-scores.html": "網球即時比分",
  "nba-live-scores.html": "NBA 美國職籃即時比分",
  "epl-live-scores.html": "英超即時比分",
  "nhl-live-scores.html": "NHL 北美冰球即時比分",
};

function loadCommon() {
  const sandbox = { console, globalThis: {} };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(readFileSync(join(ROOT, "assets/v2-common.js"), "utf8"), context);
  return sandbox.V2Common;
}

function htmlMeta(file) {
  const html = readFileSync(join(ROOT, file), "utf8");
  return {
    title: html.match(/<title>(.*?)<\/title>/)?.[1] || "",
    description: html.match(/<meta name="description" content="([^"]*)"/)?.[1] || "",
    h1: html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1].replace(/<[^>]+>/g, "") || "",
    canonical: html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] || "",
  };
}

function assertSeoClean(title, description, extra = "") {
  const blob = `${title}\n${description}\n${extra}`;
  for (const word of FORBIDDEN) {
    assert.equal(blob.includes(word), false, `禁用詞 ${word} 出現在 ${title}`);
  }
}

const C = loadCommon();

test("五個足球聯賽的分析與比分頁沿用英超 SEO 公式", () => {
  for (const [key, name] of Object.entries(FOOTBALL_LEAGUES)) {
    for (const suffix of ["v2.html", "live-scores.html"]) {
      const file = `${key}-${suffix}`;
      const epl = `epl-${suffix}`;
      const title = PAGE_TITLES[epl].replace("英超", name);
      const description = PAGE_DESCRIPTIONS[epl].replace("英超", name);
      const h1 = suffix === "v2.html" ? title.replace(/｜運彩101$/, "") : `${name}即時比分`;
      assert.deepEqual({ ...C.pageSeo(file) }, { title, description, h1 });
      assert.deepEqual(htmlMeta(file), {
        title, description, h1,
        canonical: `https://yaoshengmarketing-prog.github.io/101/preview/phase1/${file}`,
      });
    }
  }
});

test("fixed preview pages lock approved titles, descriptions, and h1", () => {
  for (const [file, title] of Object.entries(PAGE_TITLES)) {
    const meta = htmlMeta(file);
    assert.equal(meta.title, title, file);
    assert.ok(meta.description, `${file} description 空白`);
    if (PAGE_DESCRIPTIONS[file]) assert.equal(meta.description, PAGE_DESCRIPTIONS[file], file);
    assert.ok(meta.h1, `${file} 缺少 h1`);
    if (LIVE_H1S[file]) assert.equal(meta.h1, LIVE_H1S[file], file);
    assertSeoClean(meta.title, meta.description, meta.h1);
    if (file !== "analysis-v2.html") {
      assert.equal(meta.title.includes("賽前數據"), false, `${file} title 含賽前數據`);
    }
  }
});

test("live-score pages stay statically pre-rendered and avoid banned labels", () => {
  for (const file of [...Object.keys(LIVE_H1S), ...Object.keys(FOOTBALL_LEAGUES).map(key => `${key}-live-scores.html`)]) {
    const html = readFileSync(join(ROOT, file), "utf8");
    assert.equal(html.includes("資料載入中"), false, `${file} 仍是資料載入中`);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${file} h1 數量`);
    assert.match(html, /rel="canonical" href="https:\/\/yaoshengmarketing-prog\.github\.io\/101\/preview\/phase1\//);
    assert.equal(html.includes("賽前數據"), false, `${file} 含賽前數據`);
    assert.equal(/\bLive\b|\bVS\b|\bATS\b|\bH2H\b/.test(html), false, `${file} 含英文術語`);
    assert.equal(html.includes("過／未"), false, `${file} 含過／未`);
    for (const word of FORBIDDEN) assert.equal(html.includes(word), false, `${file} 含 ${word}`);
    assert.equal(html.includes("live-scores.html") || file === "live-scores.html", true);
    assert.equal(html.includes("index-v2.html"), true, `${file} 缺少首頁連結`);
  }
});

test("featured single-game pages follow the live snapshot title formula", () => {
  for (const [file, [jsonPath, build]] of Object.entries(FEATURED_GAMES)) {
    const data = JSON.parse(readFileSync(join(ROOT, jsonPath), "utf8"));
    const expected = build(data);
    const meta = htmlMeta(file);
    assert.equal(meta.title, expected.title, file);
    assert.equal(meta.h1, expected.heading, file);
    assert.equal(meta.description, expected.description, file);
    assert.match(meta.title, /^\d{1,2}\/\d{1,2} /, `${file} title`);
    assert.equal(meta.title.includes("賽前數據"), false, file);
    assert.equal(meta.h1.includes("賽前數據"), false, file);
    assert.equal(meta.h1, C.headingFromTitle(meta.title), `${file} h1`);
    assert.match(meta.description, /^\d{4}-\d{2}-\d{2}/, `${file} description`);
    if (expected.title.includes("運彩分析")) {
      assert.equal(meta.title.includes("運彩分析"), true, `${file} 缺少運彩分析`);
    }
    if (expected.title.endsWith("｜運彩101")) {
      assert.equal(meta.title.endsWith("｜運彩101"), true, `${file} 未以｜運彩101結束`);
    }
    assertSeoClean(meta.title, meta.description, meta.h1);
  }
});

test("NBA pre-game title puts date first and uses 運彩分析", () => {
  const title = C.basketballTitle({
    away: "金塊",
    home: "湖人",
    taiwanDate: "2026/12/24",
    league: "nba",
  });
  assert.equal(title, "12/24 金塊對湖人 運彩分析｜NBA 美國職籃｜運彩101");
  assert.equal(C.headingFromTitle(title), "12/24 金塊對湖人 運彩分析｜NBA 美國職籃");
});

test("NCAA long team names overflow by dropping 運彩分析 then brand", () => {
  const title = C.basketballTitle({
    away: "聖克拉拉大學野馬",
    home: "俄勒岡州立大學海狸",
    taiwanDate: "2026/12/24",
    league: "ncaam",
  });
  assert.equal(title, "12/24 聖克拉拉大學野馬對俄勒岡州立大學海狸｜NCAA 美國大學籃球");
  assert.equal(title.includes("賽前數據"), false);
  assert.match(title, /^12\/24 /);
  assert.ok(title.includes("聖克拉拉大學野馬"));
  assert.ok(title.includes("俄勒岡州立大學海狸"));
  assert.ok(title.includes("NCAA 美國大學籃球"));
});

test("NCAA example names keep brand after overflow fallback", () => {
  const title = C.basketballTitle({
    away: "聖克拉拉大學",
    home: "俄勒岡州立大學",
    taiwanDate: "2026/12/24",
    league: "ncaam",
  });
  assert.equal(title, "12/24 聖克拉拉大學對俄勒岡州立大學｜NCAA 美國大學籃球｜運彩101");
});

test("EPL football pre-game title keeps 交手與傷兵 when it fits", () => {
  const title = C.footballTitle({
    away: "曼城",
    home: "紐卡索聯",
    taiwanDate: "2026/12/27",
    league: "eng.1",
  });
  assert.equal(title, "12/27 曼城對紐卡索聯 運彩分析｜英超 交手與傷兵｜運彩101");
});

test("NHL hockey pre-game title puts 運彩分析 after the league", () => {
  const title = C.hockeyTitle({
    away: "坦帕灣閃電",
    home: "卡羅萊納颶風",
    taiwanDate: "2026/12/29",
    league: "NHL 北美冰球",
  });
  assert.equal(title, "12/29 坦帕灣閃電對卡羅萊納颶風｜NHL 北美冰球 運彩分析｜運彩101");
});

test("United Cup WTA tennis title uses bilingual event label", () => {
  const title = C.tennisTitle({
    jia: "高芙",
    yi: "普汀塞娃",
    taiwanDate: "2027/1/2",
    league: C.tennisLeagueLabel({ event: "聯合盃", tour: "WTA 女子職網", tourId: "wta" }),
  });
  assert.equal(title, "1/2 高芙對普汀塞娃 運彩分析｜聯合盃 WTA 女子職網｜運彩101");
});

test("post-game titles use score and winner", () => {
  assert.equal(
    C.basketballTitle({
      away: "金塊",
      home: "湖人",
      taiwanDate: "2026/12/24",
      league: "nba",
      status: "完賽",
      awayScore: 112,
      homeScore: 108,
    }),
    "12/24 金塊 112 比 108 湖人・金塊勝｜NBA 美國職籃｜運彩101",
  );
  assert.equal(
    C.footballTitle({
      away: "曼城",
      home: "紐卡索聯",
      taiwanDate: "2026/12/27",
      league: "eng.1",
      status: "完賽",
      awayScore: 1,
      homeScore: 1,
    }),
    "12/27 曼城 1 比 1 紐卡索聯・和局｜英超｜運彩101",
  );
  assert.equal(
    C.hockeyTitle({
      away: "閃電",
      home: "颶風",
      taiwanDate: "2026/12/29",
      league: "NHL 北美冰球",
      status: "完賽",
      awayScore: 2,
      homeScore: 4,
    }),
    "12/29 閃電 2 比 4 颶風・颶風勝｜NHL 北美冰球｜運彩101",
  );
  assert.equal(
    C.hockeyTitle({
      away: "坦帕灣閃電",
      home: "卡羅萊納颶風",
      taiwanDate: "2026/12/29",
      league: "NHL 北美冰球",
      status: "完賽",
      awayScore: 2,
      homeScore: 4,
    }),
    "12/29 坦帕灣閃電 2 比 4 卡羅萊納颶風・卡羅萊納颶風勝｜NHL 北美冰球",
  );
});

test("every stored game JSON builds a compliant dynamic title and description", () => {
  const sports = [
    ["basketball-v2/games", (data) => C.basketballSeo(data)],
    ["football-v2/games", (data) => C.footballSeo(data)],
    ["hockey-v2/games", (data) => C.hockeySeo(data)],
    ["tennis-v2/games", (data) => C.tennisSeo(data)],
  ];
  for (const [folder, build] of sports) {
    for (const file of readdirSync(join(ROOT, "data", folder))) {
      if (!file.endsWith(".json")) continue;
      const data = JSON.parse(readFileSync(join(ROOT, "data", folder, file), "utf8"));
      const seo = build(data);
      assert.match(seo.title, /^\d{1,2}\/\d{1,2} /, `${folder}/${file} title`);
      assert.equal(seo.title.includes("賽前數據"), false, `${folder}/${file}`);
      assert.equal(seo.heading.includes("賽前數據"), false, `${folder}/${file}`);
      assert.equal(seo.heading, C.headingFromTitle(seo.title), `${folder}/${file} h1`);
      assert.match(seo.description, /^\d{4}-\d{2}-\d{2}/, `${folder}/${file} description`);
      assertSeoClean(seo.title, seo.description, seo.heading);
      if (seo.description.includes("台灣運彩編號")) {
        assert.match(seo.description, /台灣運彩編號 \d+。$/);
      }
    }
  }
});

test("numeric lottery code is appended only when the JSON has a real number", () => {
  const data = JSON.parse(readFileSync(join(ROOT, "data/basketball-v2-preview.json"), "utf8"));
  const without = C.basketballSeo(data);
  assert.equal(without.description.includes("台灣運彩編號"), false);
  data.lines.taiwan = { code: "3051" };
  const withCode = C.basketballSeo(data);
  assert.match(withCode.description, /台灣運彩編號 3051。$/);
});
