import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// 即時比分判斷邏輯（assets/live.js）。全部離線，不會連到 ESPN。
const context = {};
runInNewContext(await readFile(new URL('../assets/live.js', import.meta.url), 'utf8'), context);
const live = context.Phase1Live;
// vm 內建立的陣列與物件原型不同，先轉成一般 JSON 再比對。
const same = (actual, expected, message) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual ?? null)), expected, message);

const nbaUrl = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261201';
const eplUrl = 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=20261202';
const now = Date.parse('2026-12-02T04:00:00Z');
const minutes = n => new Date(now + n * 60000).toISOString();
const game = (over = {}) => ({
  id:'1', espnId:'1', start:minutes(0), status:'scheduled', score:null,
  away:{ key:'MIN', abbreviation:'MIN', name:'灰狼' }, home:{ key:'POR', abbreviation:'POR', name:'拓荒者' },
  provenance:{ source:'ESPN', url:nbaUrl }, ...over
});
const event = (id, state, name, awayScore, homeScore, status = {}, ids = [['MIN','9'],['POR','22']]) => ({
  id, competitions:[{
    status:{ displayClock:'2:50', period:2, type:{ name, state }, ...status },
    competitors:[
      { homeAway:'home', score:homeScore, team:{ id:ids[1][1], abbreviation:ids[1][0] } },
      { homeAway:'away', score:awayScore, team:{ id:ids[0][1], abbreviation:ids[0][0] } }
    ]
  }]
});

test('解析 ESPN 賽程：比分依客、主排列，進行中附上節數與時間', () => {
  const events = live.parse({ events:[event('1','in','STATUS_IN_PROGRESS','49','48')] }, 'nba');
  same(events.get('1').score, [49,48]);
  assert.equal(events.get('1').status, 'live');
  assert.equal(events.get('1').detail, '第 2 節 2:50');
});

test('比賽進度文字：中場、節間、加時、足球分鐘、暫停', () => {
  const at = (sport, name, status) => live.detail(sport, { type:{ name }, ...status });
  assert.equal(at('nba','STATUS_HALFTIME',{ period:2, displayClock:'0.0' }), '中場休息');
  assert.equal(at('nba','STATUS_END_PERIOD',{ period:3, displayClock:'0.0' }), '第 3 節結束');
  assert.equal(at('nba','STATUS_IN_PROGRESS',{ period:5, displayClock:'1:12' }), '加時 1:12');
  assert.equal(at('nba','STATUS_IN_PROGRESS',{ period:6, displayClock:'3:00' }), '加時2 3:00');
  assert.equal(at('football','STATUS_FIRST_HALF',{ period:1, displayClock:"37'" }), "37'");
  assert.equal(at('football','STATUS_HALFTIME',{ period:1, displayClock:"45'" }), '中場休息');
  assert.equal(at('football','STATUS_SECOND_HALF',{ period:2, displayClock:"90'+4'" }), "90'+4'");
  assert.equal(at('football','STATUS_DELAYED',{ period:2, displayClock:"60'" }), '比賽暫停');
});

test('未開打與已結束的處理：只有進行中、已結束才帶比分', () => {
  const events = live.parse({ events:[
    event('1','pre','STATUS_SCHEDULED','0','0'),
    event('2','post','STATUS_FINAL','100','98'),
    event('3','in','STATUS_IN_PROGRESS','', '')
  ] }, 'nba');
  assert.equal(events.get('1').score, null);
  same(events.get('2').score, [100,98]);
  assert.equal(events.get('3').score, null);
  assert.throws(() => live.parse({}, 'nba'));
});

test('隊伍對不上就不採用即時資料；隊名不會被 ESPN 的英文名取代', () => {
  const events = live.parse({ events:[event('1','in','STATUS_IN_PROGRESS','49','48')] }, 'nba');
  const ok = live.overlay(game(), events.get('1'));
  same(ok, { status:'live', score:[49,48], detail:'第 2 節 2:50' });
  assert.equal(live.overlay(game({ home:{ key:'LAL', abbreviation:'LAL' } }), events.get('1')), null);
  assert.equal(live.overlay(game(), undefined), null);
  const merged = live.effective(game(), ok);
  assert.equal(merged.home.name, '拓荒者');
  assert.equal(merged.away.name, '灰狼');
  // 足球以 ESPN 隊伍編號對照
  const soccer = live.parse({ events:[event('2','in','STATUS_FIRST_HALF','1','0',{ displayClock:"37'", period:1 },[['CRY','384'],['ARS','359']])] }, 'football');
  const away = { id:'384', key:'crystal palace' }, home = { id:'359', key:'arsenal' };
  assert.ok(live.overlay(game({ away, home }), soccer.get('2')));
  assert.equal(live.overlay(game({ away:{ id:'1' }, home }), soccer.get('2')), null);
});

test('狀態只會往前走：靜態資料已結束就不被舊的即時資料蓋回去', () => {
  const liveNow = { status:'live', score:[10,9], detail:'第 1 節 5:00' };
  assert.equal(live.effective(game({ status:'final', score:[100,90] }), liveNow).status, 'final');
  assert.equal(live.effective(game({ status:'live', score:[1,0] }), { status:'scheduled', score:null, detail:'' }).status, 'live');
  same(live.effective(game({ status:'live', score:[1,0] }), liveNow).score, [10,9]);
  assert.equal(live.effective(game(), liveNow).status, 'live');
  assert.equal(live.effective(game(), { status:'final', score:[100,90], detail:'' }).status, 'final');
  assert.equal(live.effective(game(), null).status, 'scheduled');
});

test('只在進行中或 15 分鐘內開打時查詢', () => {
  same(live.targets([game({ status:'live' })], now), [nbaUrl]);
  same(live.targets([game({ start:minutes(14) })], now), [nbaUrl]);
  same(live.targets([game({ start:minutes(16) })], now), []);
  same(live.targets([game({ start:minutes(-20) })], now), [nbaUrl], '已過開賽時間但靜態資料還沒更新');
  same(live.targets([game({ status:'final' }), game({ status:'postponed' })], now), []);
  same(live.targets([game({ status:'live', start:minutes(-7 * 60) })], now), [], '超過 6 小時的舊場次不再追');
});

test('所有比賽結束後完全不產生網路請求；同一網址只查一次', () => {
  same(live.targets([game({ status:'final' }), game({ id:'2', espnId:'2', status:'final' })], now), []);
  same(live.targets([game({ status:'live' }), game({ id:'2', espnId:'2', status:'live' })], now), [nbaUrl]);
  const epl = game({ id:'3', espnId:'3', status:'live', provenance:{ url:eplUrl } });
  same(live.targets([game({ status:'live' }), epl], now).sort(), [eplUrl, nbaUrl].sort());
});

test('只會連到 ESPN 的 NBA 與五大聯賽賽程網址，其他來源不查', () => {
  const bad = url => live.targets([game({ status:'live', provenance:{ url } })], now);
  same(bad('https://example.com/scoreboard?dates=20261201'), []);
  same(bad('https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard?dates=20261201'), []);
  same(bad(nbaUrl + '&x=1'), []);
  same(live.targets([game({ status:'live', espnId:undefined })], now), [], '備援來源的場次沒有 ESPN 編號，不查');
});

test('更新間隔為 30 秒', () => {
  assert.equal(live.interval, 30000);
});

test('比分變動偵測：只標出變動的那一隊；第一次取得或資料缺漏一律不算變動', () => {
  same(live.changedSides([96,86],[98,86]),[true,false]);
  same(live.changedSides([96,86],[96,89]),[false,true]);
  same(live.changedSides([96,86],[99,88]),[true,true]);
  same(live.changedSides([96,86],[96,86]),[false,false]);
  same(live.changedSides(null,[96,86]),[false,false], '第一次取得不閃');
  same(live.changedSides(undefined,[0,0]),[false,false]);
  same(live.changedSides([96,86],null),[false,false]);
  same(live.changedSides([96,null],[96,2]),[false,false]);
  same(live.changedSides(['96','86'],[96,88]),[false,true], '字串數字視同數字');
});

test('比分變動動畫：只在 CSS 動畫與靜態亮底兩處定義，亮暗模式都有底色與文字色', async () => {
  const css = await readFile(new URL('../assets/home.css', import.meta.url),'utf8');
  assert.match(css,/\.hit\{[^}]*animation:hit-fade 2s/);
  assert.match(css,/@keyframes hit-fade/);
  assert.match(css,/prefers-reduced-motion:reduce\)\{\.hit\{animation:none\}\}/);
  assert.match(css,/:root\[data-theme=dark\]\{--hit-bg:/);
});
