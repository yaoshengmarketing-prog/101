import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// 單場詳細數據（assets/detail.js）。全部離線；fixtures 是 2026-12-02 從 ESPN 公開單場資料存下的真實內容（只保留用到的欄位）。
const context = {};
const liveCode = await readFile(new URL('../assets/live.js', import.meta.url), 'utf8');
runInNewContext(liveCode, context);
runInNewContext(await readFile(new URL('../assets/detail.js', import.meta.url), 'utf8'), context);
const detail = context.Phase1Detail;
const load = async name => JSON.parse(await readFile(new URL('./fixtures/' + name, import.meta.url), 'utf8'));
const live = await load('espn-summary-nba-live-401910074.json');
const final = await load('espn-summary-nba-final-401910068.json');
const soccer = await load('espn-summary-soccer-final-401879221.json');
const names = { awayHtml:'客隊名', homeHtml:'主隊名', disclosure:'data-disclosure="x" open' };
const text = html => html.replace(/<[^>]+>/g,' ').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
const same = (actual, expected) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual ?? null)), expected);
const nbaHeaders = '隊名 總分 第一節 第二節 第三節 第四節 OT';
const footballHeaders = '隊名 總分 上半 下半';
const table = model => detail.parts(model,names).table;
const headers = html => text(html.match(/<thead>.*?<\/thead>/s)[0]);
const rows = html => [...html.match(/<tbody>.*?<\/tbody>/s)[0].matchAll(/<tr>(.*?)<\/tr>/g)].map(match => text(match[1]));

test('進行中的 NBA：比分、節數、時間、各節比分與最新一球', () => {
  const model = detail.parse(live,'nba');
  assert.equal(model.state,'live');
  same(model.scores,[96,86]);
  assert.equal(model.period,4);
  assert.equal(model.clock,'8:51');
  same(model.teams.map(team => team.periods),[[21,38,28,9],[29,30,27,0]]);
  assert.equal(model.play.player,'Lyles');
  assert.equal(model.play.side,0);
  assert.equal(model.play.points,2);
  assert.equal(model.play.clock,'8:52');
  const html = text(detail.render(model,names));
  assert.match(html,/客隊名 領先/);                       // 領先的一方（96 比 86）
  assert.match(html,/第4節 08:51/);                       // 節數與補零的時間
  assert.match(html,/8:52 客隊名 Lyles 進球/);
  assert.match(html,/加總 182｜客隊名領先 10/);
});

test('NBA 數據：兩分球 = 總投籃 − 三分球，命中率四捨五入', () => {
  const [away, home] = detail.parse(live,'nba').stats;
  same(away.two,{ made:24, attempted:57 });    // MIN 37-85、13-28
  same(away.three,{ made:13, attempted:28 });
  same(away.ft,{ made:9, attempted:15 });
  same(home.two,{ made:25, attempted:43 });    // POR 32-74、7-31
  assert.equal(away.rebounds,43);
  assert.equal(away.offRebounds,17);
  assert.equal(home.turnovers,13);             // 含球隊失誤的總失誤
  const html = text(detail.render(detail.parse(live,'nba'),names));
  assert.match(html,/兩分球 24\/57 42% 25\/43 58%/);
  assert.match(html,/三分球 13\/28 46% 7\/31 23%/);
  assert.match(html,/罰球 9\/15 60% 15\/18 83%/);
  assert.match(html,/43 籃板 40/);
});

test('第二來源核對：球隊數據與球員逐人加總一致、各節加起來等於總分', () => {
  for (const json of [live,final]) {
    const model = detail.parse(json,'nba');
    json.boxscore.players.forEach((team,i) => {
      const keys = team.statistics[0].keys;
      const rows = team.statistics[0].athletes.filter(row => !row.didNotPlay && row.stats?.length);
      const sum = key => rows.reduce((total,row) => total + Number(row.stats[keys.indexOf(key)]), 0);
      const pair = (key, index) => rows.reduce((total,row) => total + Number(row.stats[keys.indexOf(key)].split('-')[index]), 0);
      const side = model.stats[i];
      assert.equal(pair('fieldGoalsMade-fieldGoalsAttempted',0), side.two.made + side.three.made);
      assert.equal(pair('fieldGoalsMade-fieldGoalsAttempted',1), side.two.attempted + side.three.attempted);
      assert.equal(pair('threePointFieldGoalsMade-threePointFieldGoalsAttempted',0), side.three.made);
      assert.equal(pair('freeThrowsMade-freeThrowsAttempted',0), side.ft.made);
      assert.equal(pair('freeThrowsMade-freeThrowsAttempted',1), side.ft.attempted);
      assert.equal(sum('rebounds'), side.rebounds);
      assert.equal(sum('offensiveRebounds'), side.offRebounds);
      assert.equal(sum('assists'), side.assists);
      assert.equal(sum('points'), model.scores[i]);
      assert.equal(model.teams[i].periods.reduce((total,value) => total + value,0), model.scores[i]);
      assert.equal(side.two.made * 2 + side.three.made * 3 + side.ft.made, model.scores[i]);
    });
  }
});

test('已結束的 NBA：全稱表頭、完賽分差、保留 OT 欄', () => {
  const model = detail.parse(final,'nba');
  assert.equal(model.state,'final');
  same(model.scores,[124,107]);
  const html = text(detail.render(model,names));
  assert.match(html,/客隊名 獲勝/);
  assert.match(html,/完賽/);
  assert.equal(headers(table(model)),nbaHeaders);
  assert.match(table(model),/<th scope="col">隊名<\/th>/);
  assert.doesNotMatch(table(model),/class="sr"|rowspan|>分差</);
  assert.match(table(model),/<\/table>\s*<p class="gd-sum">加總 231｜客隊名贏 17<\/p>/);
  assert.match(html,/第4節 /);                              // 已結束的最後一球會標示第幾節
  assert.deepEqual(rows(table(model)),['客隊名 124 20 35 38 31 –','主隊名 107 31 32 28 16 –']);
});

test('NBA 未開打的節顯示 –，正在進行的節保留實際 0 分', () => {
  const early = structuredClone(live);
  early.header.competitions[0].status.period = 2;
  const [home, away] = early.header.competitions[0].competitors;
  home.linescores = [29,0,0,0,0].map(value => ({ value }));
  away.linescores = [21].map(value => ({ value }));
  assert.deepEqual(rows(table(detail.parse(early,'nba'))),['客隊名 96 21 – – – –','主隊名 86 29 0 – – –']);
});

test('多節加時全部加在同一個 OT 欄，平手小行適用進行中與完賽', () => {
  const ot = JSON.parse(JSON.stringify(final));
  const [home, away] = ot.header.competitions[0].competitors;   // fixtures 內主隊在前
  for (const team of [home,away]) team.linescores.push({ displayValue:'6' }, { displayValue:'3' });
  home.score = String(Number(home.score) + 9); away.score = String(Number(away.score) + 9);
  const html = table(detail.parse(ot,'nba'));
  assert.equal(headers(html),nbaHeaders);
  assert.deepEqual(rows(html),['客隊名 133 20 35 38 31 9','主隊名 116 31 32 28 16 9']); // OT = 6 + 3
  assert.doesNotMatch(html,/OT2|OT3/);
  for (const fixture of [live,final]) {
    const tie = structuredClone(fixture);
    for (const team of tie.header.competitions[0].competitors) team.score = '90';
    assert.match(table(detail.parse(tie,'nba')),/<p class="gd-sum">加總 180｜平手<\/p>/);
  }
});

test('足球：進球時間軸、控球、射門、射正、角球、犯規與黃紅牌', () => {
  const model = detail.parse(soccer,'football');
  assert.equal(model.state,'final');
  same(model.scores,[0,2]);
  same(model.events.map(event => [event.side,event.label,event.minute,event.player]),
    [[1,'goal',"42'",'Brandon Thomas-Asante'],[0,'yellow',"57'",'Fatawu Issahaku'],[0,'yellow',"78'",'Jack Clarke'],[1,'goal',"88'",'Brandon Thomas-Asante']]);
  const html = text(detail.render(model,names));
  assert.match(html,/主隊名 獲勝/);
  assert.match(html,/42' 主隊名 Brandon Thomas-Asante 進球/);
  assert.match(html,/57' 客隊名 Fatawu Issahaku 黃牌/);
  assert.match(html,/控球率 54% 46%/);
  assert.match(html,/射門 13 21/);
  assert.match(html,/射正 2 8/);
  assert.match(html,/角球 7 4/);
  assert.match(html,/13 犯規 8/);
  assert.match(html,/2 黃牌 0/);
  assert.match(html,/0 紅牌 0/);
  assert.equal(headers(table(model)),footballHeaders);
  assert.deepEqual(rows(table(model)),['客隊名 0 0 0','主隊名 2 1 1']);
  assert.match(html,/加總 2｜主隊名贏 2 球/);
});

test('足球：點球、烏龍球、紅牌分別標示；缺少事件時省略時間軸', () => {
  const special = JSON.parse(JSON.stringify(soccer));
  special.keyEvents = [
    { type:{ type:'penalty---scored' }, clock:{ displayValue:"10'" }, text:'Penalty - Scored', scoringPlay:true, team:{ id:'388' }, participants:[{ athlete:{ displayName:'A One' } }] },
    { type:{ type:'goal' }, clock:{ displayValue:"20'" }, text:'Own Goal by B Two', scoringPlay:true, team:{ id:'373' }, participants:[{ athlete:{ displayName:'B Two' } }] },
    { type:{ type:'red-card' }, clock:{ displayValue:"30'" }, text:'red', scoringPlay:false, team:{ id:'373' }, participants:[{ athlete:{ displayName:'C Three' } }] },
    { type:{ type:'substitution' }, clock:{ displayValue:"40'" }, text:'sub', scoringPlay:false, team:{ id:'373' }, participants:[] }
  ];
  const html = text(detail.render(detail.parse(special,'football'),names));
  assert.match(html,/點球進球/); assert.match(html,/烏龍球/); assert.match(html,/紅牌/);
  assert.doesNotMatch(html,/換人|sub/);
  special.keyEvents = [];
  assert.doesNotMatch(detail.render(detail.parse(special,'football'),names),/gd-events|沒有進球|0 球/);
});

test('資料缺漏時不丟出錯、也不顯示 NaN 或 undefined；格式不對則丟出錯誤', () => {
  const sparse = JSON.parse(JSON.stringify(live));
  sparse.boxscore.teams.forEach(team => { team.statistics = []; });
  sparse.plays = [];
  const html = detail.render(detail.parse(sparse,'nba'),names);
  assert.doesNotMatch(html,/NaN|undefined|null/);
  assert.throws(() => detail.parse({},'nba'));
  assert.throws(() => detail.parse({ header:{ competitions:[{ competitors:[] }] }, boxscore:{ teams:[] } },'nba'));
});

test('球員姓氏：去掉 Jr./III 等後綴', () => {
  assert.equal(detail.surname('Jaren Jackson Jr.'),'Jackson');
  assert.equal(detail.surname('Gary Trent III'),'Trent');
  assert.equal(detail.surname('Rudy Gobert'),'Gobert');
});

test('查詢網址只限 ESPN 公開單場資料（NBA 與五大聯賽），編號必須是數字', () => {
  const nba = detail.url({ espnId:'401910074' },{ id:'nba', sport:'nba' });
  assert.equal(nba,'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=401910074');
  assert.ok(detail.allowed.test(nba));
  const epl = detail.url({ espnId:'401879221' },{ id:'eng.1', sport:'football' });
  assert.equal(epl,'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/summary?event=401879221');
  assert.ok(detail.allowed.test(epl));
  assert.equal(detail.url({ espnId:'12; drop' },{ id:'nba', sport:'nba' }),null);
  assert.equal(detail.url({ espnId:'1' },{ id:'mlb', sport:'other' }),null);
  assert.equal(detail.url({},{ id:'nba', sport:'nba' }),null);
  assert.ok(!detail.allowed.test('https://evil.example/apis/site/v2/sports/basketball/nba/summary?event=1'));
});

test('隊伍對不上就不採用（與即時比分相同規則）', () => {
  const model = detail.parse(live,'nba');
  assert.ok(detail.matches({ away:{ abbreviation:'MIN' }, home:{ abbreviation:'POR' } },model));
  assert.ok(!detail.matches({ away:{ abbreviation:'POR' }, home:{ abbreviation:'MIN' } },model));
  assert.ok(detail.matches({ away:{ id:'16', abbreviation:'X' }, home:{ id:'22' } },model));
});

test('隊名與球員名一律跳脫，不會夾帶網頁語法', () => {
  const evil = JSON.parse(JSON.stringify(soccer));
  evil.keyEvents[1].participants[0].athlete.displayName = '<img src=x onerror=alert(1)>';
  const html = detail.render(detail.parse(evil,'football'),names);
  assert.doesNotMatch(html,/<img/);
});

test('單場數據的檔案不含已移除的彩球或棒球字樣', async () => {
  const words = /彩球|天天樂|六合彩|539|開獎|棒球|MLB|中職|日職|lottery|baseball/i;
  for (const file of ['../assets/detail.js','../assets/home.css','../assets/app.js'])
    assert.doesNotMatch(await readFile(new URL(file, import.meta.url),'utf8'),words,file);
});

// ---- 小方塊版面用：以賽程資料組成同一份模型（真實 2026-12-01 賽程，只保留用到的欄位）----
const scoreboard = async (name, sport) => {
  const events = context.Phase1Live.parse(await load(name), sport);
  return [...events.values()];
};

test('賽程資料轉模型：NBA 有各節比分與投籃數據，沒有的欄位是空值而不是 0', async () => {
  const [event] = await scoreboard('espn-scoreboard-nba-20261201.json', 'nba');
  const model = detail.fromScoreboard(event.source, 'nba');
  assert.equal(model.state, 'final');
  same(model.scores, [124, 107]);
  same(model.teams.map(team => team.periods), [[20, 35, 38, 31], [31, 32, 28, 16]]);
  assert.equal(model.stats[0].two.made, 38);
  assert.equal(model.stats[0].turnovers, null);
  assert.equal(model.play, null);
  assert.equal(model.periodScores, undefined);
});

test('賽程資料轉模型：足球有事件、半場比分、控球與射門', async () => {
  const [event] = await scoreboard('espn-scoreboard-eng-20261201.json', 'football');
  const model = detail.fromScoreboard(event.source, 'football');
  same(model.scores, [0, 2]);
  same(model.periodScores.firstHalf, [0, 1]);
  same(model.events.map(item => item.label), ['goal', 'yellow', 'yellow', 'goal']);
  assert.equal(model.stats[1].shots, 21);
  assert.equal(model.stats[0].possession, 53.8);
});

test('足球牌數優先顯示統計，缺統計時按有收錄的事件清單計數', async () => {
  const [event] = await scoreboard('espn-scoreboard-eng-20261201.json','football');
  const source = structuredClone(event.source);
  const summary = structuredClone(soccer);
  for (const team of [...source.competitors,...summary.boxscore.teams]) {
    team.statistics = team.statistics.filter(stat => !['yellowCards','redCards'].includes(stat.name));
  }
  const cardText = model => text(detail.parts(model,names).stats);
  const board = () => detail.fromScoreboard(source,'football');
  const single = () => detail.parse(summary,'football');
  for (const model of [board(),single()]) {
    assert.match(cardText(model),/2 黃牌 0/);
    assert.match(cardText(model),/0 紅牌 0/);
  }
  source.details = [];
  assert.match(cardText(board()),/0 黃牌 0.*0 紅牌 0/);
  delete source.details;
  assert.doesNotMatch(cardText(board()),/黃牌|紅牌/);
  assert.match(cardText(detail.merge(board(),single())),/2 黃牌 0.*0 紅牌 0/);

  delete summary.keyEvents;
  assert.doesNotMatch(cardText(single()),/黃牌|紅牌/);
  summary.boxscore.teams.find(team => team.homeAway === 'away').statistics.push({name:'redCards',displayValue:'0'});
  for (const model of [single(),detail.merge(board(),single())]) {
    assert.match(cardText(model),/0 紅牌 –/);
    assert.doesNotMatch(cardText(model),/黃牌/);
  }
});

test('merge：賽程的比分為準，單場資料補上數據與最新一球', async () => {
  const [event] = await scoreboard('espn-scoreboard-nba-20261201.json', 'nba');
  const base = detail.fromScoreboard(event.source, 'nba');
  const merged = detail.merge(base, detail.parse(final, 'nba'));
  same(merged.scores, [124, 107]);
  assert.ok(merged.stats[0].turnovers !== null);
  same(detail.merge(base, null).scores, [124, 107]);
  base.teams[0].periods = [99,null];
  base.teams[1].periods = [];
  const summary = detail.parse(final,'nba');
  summary.teams[0].score = 99;
  const filled = detail.merge(base,summary);
  same(filled.teams.map(team => team.periods),[[99,35,38,31],[31,32,28,16]]);
  assert.equal(filled.teams[0].score,124);
});

test('fromGame：尚未開打只有隊伍與時間，不顯示比分；片段沒資料時 parts 不出錯', () => {
  const game = { id: '1', status: 'scheduled', score: null, away: { abbreviation: 'MIN' }, home: { abbreviation: 'POR' } };
  const model = detail.fromGame(game, 'nba');
  assert.equal(model.state, 'scheduled');
  const parts = detail.parts(model, { awayHtml: 'A', homeHtml: 'H' });
  assert.equal(parts.table, '');
  assert.equal(parts.stats, '');
  assert.equal(text(parts.board).includes('0'), false);
  assert.equal(table(detail.fromGame(game,'football')), '');
  model.teams[0].periods = [0];
  assert.equal(table(model),'');
  assert.equal(table(detail.fromGame({ ...game, status:'final', score:[124,107] },'nba')), '');
});

test('parts：進行中的 NBA 有各節表、最新一球與數據；足球事件可收合', async () => {
  const parts = detail.parts(detail.parse(live, 'nba'), names);
  assert.equal(headers(parts.table),nbaHeaders);
  assert.match(parts.playText, /Lyles/);
  assert.ok(parts.stats.includes('gd-stats'));
  const [event] = await scoreboard('espn-scoreboard-eng-20261201.json', 'football');
  const soccerParts = detail.parts(detail.fromScoreboard(event.source, 'football'), { ...names, eventsDisclosure: 'data-disclosure="e"' });
  assert.ok(soccerParts.events.includes('<details'));
  assert.equal(headers(soccerParts.table),footballHeaders);
  assert.deepEqual(rows(soccerParts.table),['客隊名 0 0 0','主隊名 2 1 1']);
});

test('半場比分：事件沒有秒數時，改用分鐘字樣判斷（45 分以內、或 45+ 補時算上半場）', () => {
  const item = (minute, team, extra = {}) => ({ clock: { displayValue: minute }, team: { id: team }, scoringPlay: true, ...extra });
  const source = {
    status: { period: 2, displayClock: "67'", type: { name: 'STATUS_SECOND_HALF', state: 'in', detail: "67'" } },
    competitors: [{ homeAway: 'away', score: '1', team: { id: '1', abbreviation: 'A' } }, { homeAway: 'home', score: '2', team: { id: '2', abbreviation: 'B' } }],
    details: [item("23'", '1'), item("45'+2'", '2'), item("58'", '2')]
  };
  const model = detail.fromScoreboard(source,'football');
  same(model.periodScores.firstHalf,[1,1]);
  assert.deepEqual(rows(table(model)),['客隊名 1 1 0','主隊名 2 1 1']);
  assert.match(table(model),/加總 3｜主隊名領先 1 球/);
});

test('足球上半場、沒有半場資料與中場休息的下半格', async () => {
  const [event] = await scoreboard('espn-scoreboard-eng-20261201.json','football');
  const source = event.source;
  source.competitors.find(team => team.homeAway === 'home').score = '1';
  source.details = source.details.slice(0,1);
  const enter = (name,period) => {
    source.status = { period, type:{ name, state:'in' } };
    return table(detail.fromScoreboard(source,'football'));
  };
  assert.deepEqual(rows(enter('STATUS_FIRST_HALF',1)),['客隊名 0 0 –','主隊名 1 1 –']);
  assert.deepEqual(rows(enter('STATUS_HALFTIME',1)),['客隊名 0 0 0','主隊名 1 1 0']);
  source.details = [];
  assert.deepEqual(rows(enter('STATUS_SECOND_HALF',2)),['客隊名 0 – –','主隊名 1 – –']);
  assert.match(table(detail.fromGame({ status:'live', score:[0,0] },'football')),/加總 0｜平手/);
});

test('足球該場有延長或點球才出欄，延長進球不算在下半場', async () => {
  const [event] = await scoreboard('espn-scoreboard-eng-20261201.json','football');
  const source = event.source;
  source.status = { period:3, type:{ name:'STATUS_EXTRA_TIME', state:'in' } };
  const [home,away] = source.competitors;
  home.score = '3';
  source.details.push({ scoringPlay:true, clock:{ displayValue:"101'" }, team:home.team });
  let html = table(detail.fromScoreboard(source,'football'));
  assert.equal(headers(html),footballHeaders + ' 延長');
  assert.deepEqual(rows(html),['客隊名 0 0 0 0','主隊名 3 1 1 1']);

  source.status = { period:5, type:{ name:'STATUS_SHOOTOUT', state:'in' } };
  home.shootoutScore = '4';
  html = table(detail.fromScoreboard(source,'football'));
  assert.equal(headers(html),footballHeaders + ' 延長 點球');
  assert.deepEqual(rows(html),['客隊名 0 0 0 0 –','主隊名 3 1 1 1 4']);

  source.status = { period:2, type:{ name:'STATUS_FULL_TIME', state:'post' } };
  source.details = [];
  home.linescores = [{ period:1, value:1 },{ period:2, value:1 },{ period:4, value:1 }];
  away.linescores = [{ period:5, value:3 }];
  html = table(detail.fromScoreboard(source,'football'));
  assert.equal(headers(html),footballHeaders + ' 延長 點球');
  assert.deepEqual(rows(html),['客隊名 0 – – – 3','主隊名 3 1 1 1 4']);

  home.linescores = [];
  home.score = away.score = '1';
  html = table(detail.fromScoreboard(source,'football'));
  assert.equal(headers(html),footballHeaders + ' 點球');
  assert.match(html,/加總 2｜–/);
});

test('比賽詳細頁的共用輸出沒有資料來源或本機更新頁尾', () => {
  for (const [fixture,sport] of [[soccer,'football'],[live,'nba'],[final,'nba']]) {
    const html = detail.render(detail.parse(fixture,sport),{ ...names, at:'16:00' });
    assert.doesNotMatch(html,/gd-source|資料來源|ESPN|更新於|本機更新|進行中每 30 秒更新/);
  }
});
