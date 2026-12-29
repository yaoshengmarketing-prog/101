import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fetchScoreboards, mergeGameSnapshot, retryDelay, scoreboardUrls, shouldPoll, startPolling } from "../assets/v2-live-engine.js";

const base = { status: "live", awayScore: 0, homeScore: 2, updatedAt: "2026-12-28T04:01:00Z" };
const newer = "2026-12-28T04:02:00Z";

test("比分與狀態皆不可倒退，過期時間戳不可覆蓋", () => {
  for (const incoming of [
    { status: "live", awayScore: 0, homeScore: 0 },
    { status: "live", awayScore: 3, homeScore: 1, updatedAt: newer },
    { status: "scheduled", updatedAt: newer },
    { status: "live", homeScore: 3, fetchedAt: "2026-12-28T04:00:00Z" },
    { status: "final", homeScore: 0 },
    { status: "final", homeScore: 0, updatedAt: base.updatedAt },
  ]) assert.equal(mergeGameSnapshot(base, incoming), base);
  const final = { ...base, status: "final" };
  assert.equal(mergeGameSnapshot(final, { ...base, updatedAt: newer }), final);
  assert.equal(mergeGameSnapshot(final, { status: "scheduled", updatedAt: newer }), final);
  assert.equal(mergeGameSnapshot(base, { status: "final", homeScore: 1, updatedAt: newer }).homeScore, 1);
  assert.equal(mergeGameSnapshot(base, { status: "final", homeScore: null, updatedAt: newer }).homeScore, 2);
  assert.equal(mergeGameSnapshot(base, { status: "進行中", homeScore: 3, fetchedAt: newer }).homeScore, 3);
  const require = createRequire(import.meta.url);
  assert.equal(require("../assets/v2-live-engine.js").mergeGameSnapshot, mergeGameSnapshot);
});

test("輪詢涵蓋進行中、開賽前 15 分鐘與逾時未開賽", () => {
  const now = Date.parse("2026-12-28T04:00:00Z");
  const scheduled = { status: "scheduled", taiwanDate: "2026/12/28" };
  assert.equal(shouldPoll([{ status: "進行中" }], now), true);
  for (const time of ["11:55", "12:00", "12:15"]) {
    assert.equal(shouldPoll([{ ...scheduled, taiwanTime: time }], now), true);
  }
  for (const rows of [[], [{ status: "final" }], [{ ...scheduled, taiwanTime: "12:16" }], [scheduled]]) {
    assert.equal(shouldPoll(rows, now), false);
  }
});

test("失敗指數退避至 60 秒，成功歸零後恢復 5 秒", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 0].map(retryDelay), [5000, 10000, 20000, 40000, 60000, 60000, 5000]);
});

test("切到背景即清除計時器，切回前景補查並恢復排程", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let change;
  const document = { hidden: false, addEventListener(type, callback) { change = callback; } };
  const game = { status: "live" };
  let calls = 0;
  startPolling({
    games: () => [game],
    refresh: async () => ++calls >= 3,
    document,
  });
  async function advance(ms) {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  }
  await advance(5000);
  assert.equal(calls, 1);
  await advance(5000);
  assert.equal(calls, 2);
  await advance(9999);
  assert.equal(calls, 2);
  document.hidden = true;
  change();
  await advance(60000);
  assert.equal(calls, 2);
  document.hidden = false;
  change();
  await Promise.resolve();
  assert.equal(calls, 3);
  await advance(5000);
  assert.equal(calls, 4);
  game.status = "final";
  await advance(5000);
  assert.equal(calls, 4);
});

test("所有指定聯賽指向比分板，不支援的聯賽交給靜態補抓", () => {
  const taiwanDate = "2026/12/28";
  const leagues = {
    basketball: ["nba", "ncaam"], football: ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "uefa.europa"],
    hockey: ["nhl"], tennis: ["atp", "wta"],
  };
  for (const [sport, ids] of Object.entries(leagues)) {
    for (const leagueId of ids) {
      const urls = scoreboardUrls({ sport, leagueId, taiwanDate, taiwanTime: "02:30" }).map(url => new URL(url));
      const league = leagueId === "ncaam" ? "mens-college-basketball" : leagueId;
      const extra = leagueId === "ncaam" ? "&groups=50&limit=300" : "";
      assert.deepEqual(urls.map(url => url.search), ["20261227", "20261228"].map(day => `?dates=${day}${extra}`));
      for (const url of urls) assert.ok(url.pathname.endsWith(`/${league}/scoreboard`));
    }
  }
  assert.deepEqual(scoreboardUrls({ sport: "basketball", leagueId: "cba" }), []);
});

const fixture = { taiwanDate: "2026/12/28", taiwanTime: "10:00" };
const status = { type: { state: "in", completed: false }, period: 2, displayClock: "04:13" };
const ok = payload => ({ ok: true, json: async () => payload });
const competitor = (homeAway, abbreviation, points) => ({
  homeAway, score: String(points), team: { abbreviation }, linescores: [{ value: points, period: 1 }],
});

test("依站內 ID 或有日期的雙方隊名代碼配對，同一比分板只抓一次", async () => {
  const home = competitor("home", "LA", 2);
  const away = competitor("away", "COL", 0);
  const comp = { id: "401234567", date: "2026-12-28T02:00Z", competitors: [home, away], status };
  const games = [
    { ...fixture, sport: "hockey", leagueId: "nhl", id: "nhl-2026020123", awayAliases: ["COL"], homeAliases: ["LA", "LAK"] },
    { ...fixture, sport: "hockey", leagueId: "nhl", gameId: "nhl-401234567" },
    { ...fixture, taiwanDate: "2026/12/29", sport: "hockey", leagueId: "nhl", awayAliases: ["COL"], homeAliases: ["NYR"] },
  ];
  const requests = [];
  const { updates, needsStatic, failed } = await fetchScoreboards(games, async (url, options) => {
    requests.push(new URL(url).searchParams.get("dates"));
    assert.match(url, /hockey\/nhl/);
    assert.equal(options.cache, "no-store");
    return ok({ events: [{ competitions: [comp] }] });
  });
  assert.deepEqual(requests.sort(), ["20261227", "20261228", "20261229"]);
  assert.equal(updates.size, 2);
  assert.equal(needsStatic, true);
  assert.equal(failed, false);
  const score = updates.get(games[0]);
  assert.equal(score.status, "live");
  assert.equal(score.awayScore, 0);
  assert.equal(score.homeScore, 2);
  assert.equal(score.period, 2);
  assert.equal(score.clock, "04:13");
  assert.deepEqual(score.periodScores, [{ period: 1, away: 0, home: 2 }]);
});

test("合併兩天的賽事，任一天連線失敗或限速仍採用另一天的比分", async () => {
  const dates = ["20261227", "20261228"];
  const games = dates.map(espnId => ({ ...fixture, sport: "basketball", leagueId: "nba", espnId }));
  const payload = day => ok({ events: [{ id: day, competitions: [{
    status, competitors: [competitor("away", "IND", 50), competitor("home", "DEN", 55)],
  }] }] });
  for (const unavailable of [null, dates[0], dates[1]]) {
    const active = games.filter(game => game.espnId !== unavailable);
    const { updates, needsStatic, failed } = await fetchScoreboards(active, async url => {
      const day = new URL(url).searchParams.get("dates");
      if (day === unavailable) {
        if (day === dates[0]) throw new Error("network");
        return { ok: false, status: 429 };
      }
      return payload(day);
    });
    assert.equal(updates.size, active.length);
    for (const game of active) assert.equal(updates.get(game).homeScore, 55);
    assert.equal(needsStatic, false);
    assert.equal(failed, false);
  }
});

test("網球從單場分組讀取盤局並對齊站內選手順序", async () => {
  const game = { ...fixture, sport: "tennis", leagueId: "wta", jia: "Player A", yi: "Player B" };
  const athlete = (displayName, values) => ({ athlete: { displayName }, linescores: values });
  const comp = {
    id: "12345", date: "2026-12-28T02:00Z", status,
    competitors: [
      athlete("Player B", [{ value: 3, winner: false }, { value: 2 }]),
      athlete("Player A", [{ value: 6, winner: true }, { value: 1 }]),
    ],
  };
  const { updates } = await fetchScoreboards([game], async () => ok({ events: [{ groupings: [{ competitions: [comp] }] }] }));
  const score = updates.get(game);
  assert.equal(score.awayScore, 1);
  assert.equal(score.homeScore, 0);
  assert.deepEqual(score.periodScores[1], { period: 2, away: 1, home: 2 });
});

test("連線失敗與 429／5xx 啟用退避，即使可用靜態備援", async () => {
  const game = { ...fixture, sport: "basketball", leagueId: "nba" };
  for (const request of [
    async () => { throw new Error("network"); },
    async () => ({ status: 429, ok: false }),
    async () => ({ status: 503, ok: false }),
  ]) {
    const { updates, needsStatic, failed } = await fetchScoreboards([game], request);
    assert.equal(updates.size, 0);
    assert.equal(needsStatic, true);
    assert.equal(failed, true);
  }
});

test("足球比分板無分段比分時，從完整進球紀錄計算上下半場", async () => {
  const game = { ...fixture, sport: "football", leagueId: "eng.1", espnId: "401879221" };
  const payload = JSON.parse(readFileSync(new URL("./fixtures/espn-scoreboard-eng-20261201.json", import.meta.url)));
  const { updates } = await fetchScoreboards([game], async () => ok(payload));
  const final = updates.get(game);
  assert.equal(final.status, "final");
  assert.equal(final.periodScores.length, 2);
  assert.equal(final.periodScores.reduce((sum, period) => sum + period.away, 0), final.awayScore);
  assert.equal(final.periodScores.reduce((sum, period) => sum + period.home, 0), final.homeScore);
});

test("預渲染比分頁整合 ESPN 與防快取靜態 JSON，0 比 2 不會跳回 0 比 0", async () => {
  const baseUrl = new URL("../", import.meta.url);
  const html = readFileSync(new URL("live-scores.html", baseUrl), "utf8");
  assert.ok(html.includes('src="assets/v2-live-engine.js"'));
  assert.ok(html.includes('id="live-page-data"'));
  const fixtureGame = {
    ...fixture, sport: "football", leagueId: "eng.1", id: "401878735", href: "football-v2-preview.html?game=eng.1-401878735",
    away: "兵工廠", home: "水晶宮", taiwanTime: "03:00", status: "未開賽",
  };
  const fallbackGame = {
    ...fixture, sport: "basketball", leagueId: "cba", id: "123456789", away: "北京首鋼", home: "四川錦城", status: "進行中",
  };
  const data = {
    dates: { today: fixture.taiwanDate }, updatedAt: "2026-12-27T18:45:00Z",
    todayGames: [fixtureGame, fallbackGame],
  };
  const seed = { ...data, liveFallback: { upcoming: [], recent: [] } };
  const results = {};
  const updatedAt = {};
  const click = {};
  const button = {
    closest: () => button,
    getAttribute: () => "進行中",
    setAttribute: (key, value) => { button[key] = value; },
  };
  const root = {
    querySelector: selector => selector === "[data-live-results]" ? results : updatedAt,
    querySelectorAll: () => [button],
    addEventListener: (event, callback) => { click[event] = callback; },
  };
  let staticReads = 0;
  const time = Date.parse("2026-12-27T18:50:00Z");
  let scheduled;
  const document = {
    hidden: false,
    addEventListener() {},
    getElementById: key => key === "app" ? root : { textContent: JSON.stringify(seed) },
  };
  const sandbox = vm.createContext({
    document, AbortSignal, Intl,
    Date: class extends Date { static now() { return time; } },
    setTimeout(callback, delay) { scheduled = { callback, delay }; },
    clearTimeout() {},
    async fetch(url, options) {
      assert.equal(options.cache, "no-store");
      if (url.startsWith("https://")) {
        return ok({ events: [{ id: fixtureGame.id, competitions: [{
          status, competitors: [competitor("away", "ARS", 0), competitor("home", "CRY", 2)],
        }] }] });
      }
      assert.match(url, /^data\/phase1-site\.json\?t=\d+$/);
      staticReads++;
      const incoming = structuredClone(data);
      incoming.todayGames.find(game => game.id === fallbackGame.id).status = "進行中";
      if (staticReads === 2) Object.assign(incoming.todayGames.find(game => game.id === fixtureGame.id), {
        status: "進行中", awayScore: 0, homeScore: 0, updatedAt: time + 1,
      });
      return ok(incoming);
    },
  });
  sandbox.window = sandbox;
  for (const script of ["v2-common", "v2-live-engine", "phase1-site"]) {
    vm.runInContext(readFileSync(new URL(`assets/${script}.js`, baseUrl), "utf8"), sandbox);
  }
  sandbox.Phase1Site.boot("live", "all");
  await new Promise(resolve => setImmediate(resolve));
  click.click({ target: button });
  assert.equal(scheduled.delay, 5000);
  await scheduled.callback();
  assert.equal(staticReads, 2);
  assert.equal(button["aria-pressed"], "true");
  const card = results.innerHTML.match(/href="[^"]*401878735"[^>]*>([\s\S]+?)<\/a>/)[1];
  assert.deepEqual([...card.matchAll(/class="score-number">(\d+)</g)].map(match => match[1]), ["0", "2"]);
});

const footballPages = { laliga: "esp.1", seriea: "ita.1", bundesliga: "ger.1", ligue1: "fra.1", ucl: "uefa.champions" };
for (const [scope, leagueId] of Object.entries(footballPages)) {
  test(`${scope} 即時比分只更新本聯賽，並保留較新的比分`, async () => {
    const baseUrl = new URL("../", import.meta.url);
    const html = readFileSync(new URL(`${scope}-live-scores.html`, baseUrl), "utf8");
    assert.ok(html.includes('src="assets/v2-live-engine.js"'));
    const boot = html.match(/\(\)=>\s*(Phase1Site\.boot\("live","[^"]+"\))/)[1];
    assert.equal(boot, `Phase1Site.boot("live","${scope}")`);
    const game = {
      ...fixture, id: "401878735", sport: "football", leagueId, status: "未開賽",
      away: "測試客隊", home: "測試主隊", taiwanTime: "12:00",
      href: `football-v2-preview.html?game=${leagueId}-401878735`,
    };
    const epl = { ...game, leagueId: "eng.1", away: "英超客隊", status: "進行中" };
    const data = {
      dates: { today: "2026/12/27", tomorrow: fixture.taiwanDate },
      updatedAt: "2026-12-28T03:54:00Z",
      todayGames: [{ ...epl, taiwanDate: "2026/12/27" }],
      leagues: { [scope]: { tomorrow: [game, epl] }, epl: { tomorrow: [epl] } },
    };
    const time = Date.parse("2026-12-28T03:55:00Z");
    const results = {};
    const updatedAt = {};
    let scheduled;
    let staticReads = 0;
    const requests = [];
    const seedData = JSON.parse(html.match(/id="live-page-data">([^<]+)<\/script>/)[1]);
    // Keep the sandbox seed older than the static fixture regardless of when the page was generated.
    seedData.updatedAt = "2026-12-28T03:00:00Z";
    const seed = { textContent: JSON.stringify(seedData) };
    const root = {
      querySelector: selector => selector === "[data-live-results]" ? results : updatedAt,
      addEventListener() {},
    };
    const sandbox = vm.createContext({
      document: { hidden: false, getElementById: id => id === "app" ? root : seed, addEventListener() {} },
      AbortSignal, Intl,
      Date: class extends Date { static now() { return time; } },
      setTimeout(callback, delay) { scheduled = { callback, delay }; },
      clearTimeout() {},
      async fetch(url, options) {
        assert.equal(options.cache, "no-store");
        if (url.startsWith("https://")) {
          requests.push(new URL(url).pathname + new URL(url).search);
          return ok({ events: [{ id: game.id, competitions: [{
            status, competitors: [competitor("away", "AWY", 0), competitor("home", "HME", 2)],
          }] }] });
        }
        staticReads++;
        const incoming = structuredClone(data);
        if (staticReads > 1) {
          incoming.dates.today = fixture.taiwanDate;
          incoming.todayGames = [epl, { ...game, status: "進行中", awayScore: 0, homeScore: 0, updatedAt: time + 1 }];
        }
        return ok(incoming);
      },
    });
    sandbox.window = sandbox;
    for (const script of ["v2-common", "v2-live-engine", "phase1-site"]) {
      vm.runInContext(readFileSync(new URL(`assets/${script}.js`, baseUrl), "utf8"), sandbox);
    }
    vm.runInContext(boot, sandbox);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(results.innerHTML, /今日無賽事[\s\S]*即將開打[\s\S]*測試主隊/);
    assert.doesNotMatch(results.innerHTML, /英超客隊|<span lang="en">/);
    assert.equal(scheduled.delay, 5000);
    await scheduled.callback();
    assert.deepEqual(requests, ["20261227", "20261228"].map(day =>
      `/apis/site/v2/sports/soccer/${leagueId}/scoreboard?dates=${day}`));
    assert.equal(staticReads, 2);
    assert.doesNotMatch(results.innerHTML, /英超客隊|今日無賽事|<span lang="en">/);
    assert.deepEqual([...results.innerHTML.matchAll(/class="score-number">(\d+)</g)].map(match => match[1]), ["0", "2"]);
  });
}

test("單場記分板與置頂條共用即時比分，舊比分與未開賽狀態不覆蓋", async () => {
  const sport = "football";
  const game = {
    id: "401878735", leagueId: "eng.1", taiwanDate: "2026/12/28", taiwanTime: "12:00",
    away: { name: "兵工廠" }, home: { name: "水晶宮" }, status: "未開賽",
  };
  const epoch = Date.parse("2026-12-28T04:01:00Z");
  let now = epoch;
  let reached = true;
  let scroll;
  let timer;
  let calls = 0;
  let board;
  const sticky = { innerHTML: "", setAttribute(key, value) { this[key] = value; } };
  const root = {
    classList: { toggle() {} },
    querySelector: selector => selector === "[data-match-board]" ? board : sticky,
  };
  const makeBoard = () => ({
    innerHTML: "",
    getBoundingClientRect: () => ({ bottom: reached ? 200 : -200 }),
  });
  board = makeBoard();
  const sandbox = vm.createContext({
    AbortSignal,
    Date: class extends Date { static now() { return now; } },
    document: { hidden: false, addEventListener() {} },
    addEventListener(event, callback) { if (event === "scroll") scroll = callback; },
    removeEventListener() {},
    setTimeout(callback, delay) { timer = { callback, delay }; },
    clearTimeout() { timer = null; },
    async fetch(url, options) {
      assert.equal(options.cache, "no-store");
      if (!url.startsWith("https://")) return { ok: true, json: async () => ({ leagues: [] }) };
      if (new URL(url).searchParams.get("dates") === "20261228") return ok({ events: [] });
      calls += 1;
      const final = calls === 3;
      return { ok: true, json: async () => ({
        events: [{ id: game.id, competitions: [{
          status: { type: { state: final ? "post" : "in", completed: final }, period: 2, displayClock: "64'" },
          competitors: [
            { homeAway: "away", score: 0, linescores: [{ value: 0 }, { value: 0 }] },
            { homeAway: "home", score: calls === 2 ? 0 : 2, winner: final, linescores: [{ value: 1 }, { value: 1 }] },
          ],
        }] }],
      }) };
    },
  });
  sandbox.window = sandbox;
  for (const script of ["v2-common", "v2-live-engine"]) {
    vm.runInContext(readFileSync(new URL(`../assets/${script}.js`, import.meta.url), "utf8"), sandbox);
  }
  const C = sandbox.V2Common;
  const seed = C.previewGame({ match: game }, sport);
  C.watchMatch(root, seed);
  assert.match(board.innerHTML, /賽前數據/);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(board.innerHTML, /比賽進行中/);
  assert.match(board.innerHTML, /第 64 分鐘/);
  assert.equal(sticky["aria-hidden"], "true");
  reached = false;
  scroll();
  assert.equal(sticky["aria-hidden"], "false");
  assert.match(sticky.innerHTML, /水晶宮<span class="sticky-role">（主）<\/span><\/span> <b>2<\/b>/);
  assert.equal(timer.delay, 5000);
  now += 5000;
  await timer.callback();
  assert.match(sticky.innerHTML, /水晶宮<span class="sticky-role">（主）<\/span><\/span> <b>2<\/b>/);
  board = makeBoard();
  C.watchMatch(root, seed);
  assert.match(board.innerHTML, /比賽進行中/);
  now += 5000;
  await timer.callback();
  assert.match(board.innerHTML, /賽後數據/);
  assert.match(board.innerHTML, /勝隊/);
  assert.match(board.innerHTML, /上半場/);
  assert.match(board.innerHTML, /下半場/);
  assert.match(sticky.innerHTML, /水晶宮勝/);
  assert.equal(timer, null);
});

test("總覽與聯賽共用完賽比數及勝隊，足球零比零保留和局", () => {
  const sandbox = vm.createContext({});
  vm.runInContext(readFileSync(new URL("../assets/v2-common.js", import.meta.url), "utf8"), sandbox);
  const C = sandbox.V2Common;
  const match = { id: "test-result", away: "客方", home: "主方", completed: true, status: "未開賽" };
  for (const sport of ["basketball", "football", "hockey", "tennis"]) {
    const row = C.liveGame({ ...match, awayScore: 0, homeScore: 2 }, sport);
    const card = C.liveGameLink(row, "#");
    assert.match(card, /已完賽/);
    assert.match(card, /客方 0 比 2 主方/);
    assert.match(card, /主方勝/);
  }
  const draw = C.liveGame({ ...match, awayScore: 0, homeScore: 0 }, "football");
  assert.match(C.liveGameLink(draw, "#"), /客方 0 比 0 主方.*和局/);
});

test("共用即時引擎在既有頁面缺少 ESPN 別名時讀取隊名表", async () => {
  const catalog = JSON.parse(readFileSync(new URL("../data/team-names.json", import.meta.url)));
  const start = "2026-12-29T00:00:00Z";
  let catalogReads = 0;
  const browser = vm.createContext({
    document: {}, AbortSignal,
    fetch: async url => {
      assert.equal(url, "data/team-names.json");
      catalogReads++;
      return { ok: true, json: async () => catalog };
    },
  });
  vm.runInContext(readFileSync(new URL("../assets/v2-live-engine.js", import.meta.url), "utf8"), browser);
  const game = { id: "nhl-2026020623", leagueId: "nhl", sport: "hockey", start,
    away: catalog.nhl.TBL.taiwan, home: catalog.nhl.CAR.taiwan, status: "live" };
  const request = async () => ({
    ok: true,
    json: async () => ({ events: [{ id: "401893016", competitions: [{
      id: "401893016", date: start, status: { type: { state: "in" } }, competitors: [
        { homeAway: "away", score: "0", team: { abbreviation: "TB" } },
        { homeAway: "home", score: "5", team: { abbreviation: "CAR" } },
      ],
    }] }] }),
  });
  for (let tick = 0; tick < 2; tick++) {
    const { updates } = await browser.V2LiveEngine.fetchScoreboards([game], request);
    assert.equal(updates.get(game)?.homeScore, 5);
  }
  assert.equal(catalogReads, 1);
});
