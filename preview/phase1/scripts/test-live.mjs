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

test('即時查詢允許 ESPN 五大聯賽單場網址，輪詢仍依賽程網址去重', () => {
  const match = game({status:'live'});
  for (const league of ['eng.1','esp.1','ita.1','ger.1','fra.1']) {
    const url = live.summaryUrl(match,{id:league});
    assert.ok(live.allowed(url));
    assert.match(url,/\/summary\?event=1$/);
    assert.equal(live.allowed(url + '&other=1'),false);
    assert.equal(live.allowed(url.replace('site.api.espn.com','example.test')),false);
    same(live.targets([{...match,provenance:{url}}],now),[]);
  }
  assert.equal(live.summaryUrl(match,{id:'nba'}),null);
  assert.equal(live.summaryUrl({...match,espnId:'1&event=2'},{id:'eng.1'}),null);
});

test('NBA 待定隊伍或未確定開賽時間不會觸發賽前輪詢', () => {
  const pending = game({away:{key:'TBD',name:'待定',pending:true}});
  same(live.targets([pending,game({timeValid:false})],now),[]);
  same(live.snapshotTargets([{...pending,status:'final'}]),[]);
  same(live.targets([pending,game()],now),[nbaUrl]);
});

test('進球分鐘重建比分：補時、烏龍球受益隊、延長與點球分開', () => {
  const fixture = event('1','post','STATUS_FINAL_PEN','2','2',{period:5});
  const [competition] = fixture.competitions;
  const goal = (minute,id,options = {}) => ({scoringPlay:true,clock:{displayValue:minute},team:{id}, ...options});
  competition.details = [
    goal("45'+2'",'22',{ownGoal:true,athletesInvolved:[{team:{id:'22'}}]}),
    goal("54'",'22',{ownGoal:true,athletesInvolved:[{team:{id:'9'}}]}),
    goal("90'+4'",'22'),
    goal("101'",'9'),
    goal("120'",'9',{shootout:true}),
    goal("120'",'22',{period:{number:5},scoringPlay:false})
  ];
  const {source} = live.parse({events:[fixture]},'football').get('1');
  same(live.footballDetailScores(source),{firstHalf:[1,0],secondHalf:[0,2],extraTime:[1,0],shootout:[1,0]});
});

test('即使總分是 0–0，沒有 linescores 或得分紀錄也保留空值', () => {
  const [source] = event('1','post','STATUS_FULL_TIME','0','0').competitions;
  for (const team of source.competitors) team.linescores = null;
  const expected = {firstHalf:null,secondHalf:null,extraTime:null,shootout:null};
  same(live.footballLineScores(source),expected);
  same(live.footballDetailScores(source),expected);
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
  same({ status:ok.status, score:ok.score, detail:ok.detail }, { status:'live', score:[49,48], detail:'第 2 節 2:50' });
  assert.equal(ok.source.status.period, 2);   // 原始賽程欄位一併帶出，供各節比分與數據使用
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

test('更新間隔為 5 秒', () => {
  assert.equal(live.interval, 5000);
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
  const [css,site,app] = await Promise.all(['home.css','site.css','app.js'].map(file => readFile(new URL('../assets/' + file, import.meta.url),'utf8')));
  for (const [source,name] of [[css,'hit-fade'],[css,'soft'],[css,'tile-strong'],[site,'score-flash']]) {
    const duration = Number(source.match(new RegExp(`animation:\\s*${name} ([\\d.]+)s`))?.[1]);
    assert.ok(duration > 0 && duration < 1,name);
  }
  assert.doesNotMatch(css,/\.gt-football\.strong[^}]*animation-duration/);
  assert.match(app,/setTimeout\(\(\) => node.classList.remove\(className\),900\)/);
  assert.match(css,/@keyframes hit-fade/);
  assert.match(css,/prefers-reduced-motion:reduce\)\{\.hit\{animation:none;background:var\(--hit-bg\)/);
  assert.match(css,/:root\[data-theme=dark\]\{--hit-bg:/);
});

// ---- 即時比分版面：提示強度與看板 ----
const fixture = async name => JSON.parse(await readFile(new URL('./fixtures/' + name, import.meta.url), 'utf8'));

test('時間字串轉秒數；勝負關鍵時刻＝第 4 節或延長賽、剩 2:00 內、分差 5 分內', () => {
  assert.equal(live.clockSeconds('1:59'), 119);
  assert.equal(live.clockSeconds('45.3'), 45.3);
  assert.equal(live.clockSeconds(''), null);
  assert.equal(live.clutch(4, '2:00', [100, 96]), true);
  assert.equal(live.clutch(5, '0:30', [100, 100]), true);
  assert.equal(live.clutch(4, '2:01', [100, 98]), false);
  assert.equal(live.clutch(4, '1:00', [100, 94]), false);     // 差 6 分不算
  assert.equal(live.clutch(3, '0:30', [90, 90]), false);
});

test('領先易主：平手不算，上一次有領先者而這次換人才算', () => {
  assert.equal(live.leadChange([50, 52], [53, 52]), true);
  assert.equal(live.leadChange([50, 50], [53, 50]), false);
  assert.equal(live.leadChange([50, 52], [50, 52]), false);
  assert.equal(live.leadChange([50, 52], [52, 52]), false);
});

test('連續得分：近 2.5 分鐘內一隊淨得 8 分以上、另一隊 0 分', () => {
  const at = (t, a, b) => ({ t, score: [a, b] });
  assert.equal(live.detectRun([at(0, 40, 40), at(30000, 43, 40), at(60000, 48, 40)]), 0);
  assert.equal(live.detectRun([at(0, 40, 40), at(60000, 40, 49)]), 1);
  assert.equal(live.detectRun([at(0, 40, 40), at(60000, 46, 40)]), null);       // 只有 6 分
  assert.equal(live.detectRun([at(0, 40, 40), at(60000, 49, 41)]), null);       // 對手也得分
  assert.equal(live.detectRun([at(0, 40, 40), at(200000, 49, 40)]), null);      // 超過時間窗
  assert.equal(live.detectRun([at(0, 40, 40)]), null);
});

test('提示強度：籃球一般得分只輕提示；易主、關鍵時刻、連續得分才強提示', () => {
  const next = (score, extra = {}) => ({ score, period: 2, clock: '5:00', ...extra });
  assert.equal(live.classify('nba', { score: [40, 38] }, next([42, 38]), []).level, 'soft');
  assert.equal(live.classify('nba', { score: [40, 38] }, next([40, 38]), []).level, 'none');
  const lead = live.classify('nba', { score: [40, 41] }, next([43, 41]), []);
  assert.deepEqual([lead.level, lead.kind], ['strong', 'lead']);
  const late = live.classify('nba', { score: [90, 88] }, next([92, 88], { period: 4, clock: '1:30' }), []);
  assert.deepEqual([late.level, late.kind], ['strong', 'clutch']);
  const run = live.classify('nba', { score: [48, 40] }, next([50, 40]), [{ t: 0, score: [40, 40] }, { t: 60000, score: [50, 40] }]);
  assert.deepEqual([run.level, run.kind], ['strong', 'run']);
  assert.deepEqual(JSON.parse(JSON.stringify(live.classify('nba', null, next([2, 0]), []).sides)), [false, false]);   // 第一次看到不提示
});

test('提示強度：足球進球與紅牌都是強提示，黃牌與其他變動不提示', () => {
  const goal = live.classify('football', { score: [0, 0], reds: 0 }, { score: [1, 0], reds: 0 }, []);
  assert.deepEqual([goal.level, goal.kind], ['strong', 'goal']);
  const red = live.classify('football', { score: [1, 0], reds: 0 }, { score: [1, 0], reds: 1 }, []);
  assert.deepEqual([red.level, red.kind], ['strong', 'red']);
  assert.equal(live.classify('football', { score: [1, 0], reds: 1 }, { score: [1, 0], reds: 1 }, []).level, 'none');
  assert.equal(live.classify('football', null, { score: [1, 0], reds: 1 }, []).level, 'none');
});

test('真實賽程資料：parse 帶出各節比分與足球事件；紅牌張數', async () => {
  const nba = live.parse(await fixture('espn-scoreboard-nba-20261201.json'), 'nba');
  const first = nba.get('401910068');
  assert.equal(first.source.competitors.length, 2);
  assert.equal(first.source.competitors[0].linescores.length, 4);
  const eng = live.parse(await fixture('espn-scoreboard-eng-20261201.json'), 'football');
  const event = [...eng.values()][0];
  assert.ok(event.source.details.length >= 3);
  assert.equal(live.redCards(event.source), 0);
  assert.equal(live.redCards({ details: [{ redCard: true }, { redCard: true, shootout: true }, { yellowCard: true }] }), 1);
});

test('snapshotTargets：只補查進行中或已結束、尚未有賽程資料的場次，網址去重並限定 ESPN 白名單', () => {
  const games = [game({ id: 'a', status: 'final' }), game({ id: 'b', status: 'live' }), game({ id: 'c', status: 'scheduled' }),
    game({ id: 'd', status: 'final', provenance: { url: 'https://example.com/x' } })];
  assert.deepEqual([...live.snapshotTargets(games, new Set())], [nbaUrl]);
  assert.deepEqual([...live.snapshotTargets(games, new Set(['a', 'b']))], []);
  assert.deepEqual([...live.snapshotTargets([], new Set())], []);
});

test('跨台灣午夜的足球釘選仍保留，完賽滿三小時才移除', () => {
  const start = '2026-12-01T23:30:00+08:00';
  const midnight = Date.parse('2026-12-02T00:10:00+08:00');
  const end = Date.parse('2026-12-02T01:20:00+08:00');
  assert.equal(live.pinExpired({start,status:'live'},null,midnight),false);
  assert.equal(live.pinExpired({start,status:'scheduled'},end,end + 4 * 3600000),false);
  assert.equal(live.pinExpired({start,status:'final'},null,end + 4 * 3600000),false);
  assert.equal(live.pinExpired({start,status:'final'},end,end + 179 * 60000),false);
  assert.equal(live.pinExpired({start,status:'final'},end,end + 180 * 60000),true);
});

test('停更超過 90 秒才警示，重新取得比分後清除警示', () => {
  const at = Date.parse('2026-12-02T08:00:00+08:00');
  assert.equal(live.scoreIsStale(at,at + 90000),false);
  assert.equal(live.scoreIsStale(at,at + 90001),true);
  assert.equal(live.scoreIsStale(at + 120000,at + 120001),false);
});

test('亮燈原因含反超隊名、節數與時間，得分快照只稱分差快速變動', () => {
  const names = ['客隊','主隊'];
  assert.equal(live.changeReason({kind:'lead'},{score:[96,93]},names),'反超！客隊領先 3 分');
  assert.equal(live.changeReason({kind:'clutch'},{score:[90,93],period:4,clock:'1:35'},names),'Q4 01:35｜分差 3 分');
  assert.equal(live.changeReason({kind:'run'},{score:[90,98]},names),'分差快速變動');
});

test('足球亮燈時間取自新事件，比分減少時顯示修正', () => {
  const previousGoal = { scoringPlay:true, clock:{ displayValue:"34'" } };
  const goal = { scoringPlay:true, clock:{ displayValue:"78'" } };
  const red = { redCard:true, clock:{ displayValue:"65'" } };
  const previousSource = { details:[previousGoal] };
  const source = { details:[goal,previousGoal,red] };
  assert.equal(live.changeReason({kind:'goal'},{source,previousSource}),'78′ 進球');
  assert.equal(live.changeReason({kind:'red'},{source,previousSource}),'65′ 紅牌');
  assert.equal(live.changeReason({kind:'goal'},{source:previousSource,previousSource}),'進球');
  const correction = live.classify('football',{score:[1,0]},{score:[0,0]},[]);
  assert.equal(live.changeReason(correction,{}),'比分已修正');
});
