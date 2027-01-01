import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { day, leagues, espnGames, espnInjuries, espnStandings, espnSummary, fotmobGames, fotmobStandings, referenceGames,
  officialInjuries, officialSide, officialReportUrls } from './sports.mjs';
import { draw, lotteryNet, lotteryUSA, reconcile, starResults, taiwanResults } from './lottery.mjs';
import { build, commitPlan, freezePregame, verify } from './build-phase1.mjs';
import Phase1Format from '../assets/format.js';
import nbaCup from './fixtures/espn-scoreboard-nba-20261208.json' with {type:'json'};
import {footballXgLeagues} from './football-catalog.mjs';

const nba = leagues[0];
const soccer = leagues[1];
const now = '2026-12-01T05:00:00Z';
const metadata = source => ({ source, updatedAt:now, url:'https://example.test/' + source });

const cardPage = new URL('../card/daily-card.html',import.meta.url);
const cardScripts = await Promise.all(
  [...(await readFile(cardPage,'utf8')).matchAll(/<script defer src="([^"]+)"/g)]
    .map(([,src]) => readFile(new URL(src,cardPage),'utf8')));

async function renderCard(snapshot, status, clock, search = '', hockeySnapshot = null) {
  const root = {classList:{toggle() {}}};
  await new Promise(resolve => {
    root.setAttribute = resolve;
    const context = createContext({
      URL,URLSearchParams,
      Date:class extends Date {
        static now() { return Date.parse(clock); }
      },
      location:{href:'https://example.test/card/',search},
      document:{
        currentScript:{dataset:{feed:'../data/today.json'}},
        documentElement:{dataset:{}},
        querySelector:() => null,
        getElementById:id => id === 'daily-card' ? root : null
      },
      matchMedia:() => ({matches:false,addEventListener() {}}),
      fetch:async url => ({ok:true,json:async () => ({'today.json':snapshot,'status.json':status,'hockey.json':hockeySnapshot})[url.pathname.split('/').pop()]}),
      setTimeout() {}
    });
    for (const script of cardScripts) runInContext(script,context);
  });
  return root.innerHTML;
}

test('圖卡在最後成功更新超過兩小時才顯示過期警示', async () => {
  const date = '2026-12-01';
  const status = {date,lastSuccessAt:date + 'T10:20:00Z'};
  const snapshot = {schema:1,date,tomorrow:'2026-12-02',leagues:[],lottery:[]};
  for (const [time,stale] of [
    ['12:19:00',false],
    ['12:20:00',false],
    ['12:21:00',true]
  ]) {
    const html = await renderCard(snapshot,status,date + 'T' + time + 'Z');
    assert.doesNotMatch(html,/18:20 更新/);
    assert.match(html,/<footer><p>運彩 101 免費整理公開的賽事數據<\/p><\/footer>/);
    assert.equal(html.includes('資料更新異常'),stale,time);
    assert.equal(html.includes('例行暫停更新時段'),false,time);
  }
});

test('圖卡中午與下午超過兩小時才顯示更新異常，全程省略暫停說明', async () => {
  const date = '2026-12-02';
  const status = {date,lastSuccessAt:`${date}T11:46:00+08:00`};
  const snapshot = {schema:1,date,tomorrow:'2026-12-03',leagues:[],lottery:[]};
  for (const [time, stale] of [
    ['12:00:00', false],
    ['13:46:00', false],
    ['14:00:00', true],
    ['15:45:00', true],
    ['16:00:00', true],
  ]) {
    const html = await renderCard(snapshot,status,`${date}T${time}+08:00`);
    assert.doesNotMatch(html,/12\/02 11:46 更新/,time);
    assert.equal(html.includes('<p class="stale" role="status">資料更新異常</p>'),stale,time);
    assert.doesNotMatch(html,/例行暫停更新時段|pause-note/,time);
  }
});

test('圖卡早上超過兩小時顯示更新異常，下午成功更新後清除警示', async () => {
  const date = '2026-12-02';
  const snapshot = {schema:1,date,tomorrow:'2026-12-03',leagues:[],lottery:[]};
  const card = (lastSuccessAt, clock) => renderCard(snapshot,{date,lastSuccessAt},clock);
  const before = await card(date + 'T01:00:00Z', date + 'T03:50:00Z'); // 台灣 09:00 更新，11:50 檢視
  assert.doesNotMatch(before,/09:00 更新/);
  assert.equal(before.includes('資料更新異常'),true);
  assert.equal(before.includes('例行暫停更新時段'),false);
  const recovered = await card(date + 'T08:05:00Z', date + 'T08:20:00Z'); // 台灣 16:05 更新，16:20 檢視
  assert.doesNotMatch(recovered,/16:05 更新/);
  assert.equal(recovered.includes('資料更新異常'),false);
  assert.equal(recovered.includes('例行暫停更新時段'),false);
});

test('每日圖卡各分頁保留總場數，每日圖卡只顯示台灣隊名', async () => {
  const snapshot = {
    schema:1,date:'2026-12-01',tomorrow:'2026-12-02',lottery:[],
    leagues:[{id:'eng.1',sport:'football',name:'英超',games:Array.from({length:9},(_,id) => ({
      id,start:'2026-12-02T00:00:00Z',status:id === 4 ? 'final' : 'scheduled',pregame:{},
      away:{name:'伊普斯維奇（葉士域治）'},home:{name:'科芬特里城（高雲地利）'},
      ...(id === 4 ? {score:[2,0],odds:{taiwan:{spread:-1,total:2.5}}} : {})
    }))}]
  };
  const first = await renderCard(snapshot,{date:snapshot.date,lastSuccessAt:now},now);
  const second = await renderCard(snapshot,null,now,'?page=2');
  assert.match(first,/<span class="team-name">伊普斯維奇<\/span>/);
  assert.doesNotMatch(first+second,/team-alias|（葉士域治）|（高雲地利）/);
  assert.match(first,/明天共 9 場/);
  assert.match(second,/明天共 9 場/);
  assert.match(first,/第 1／2 張/);
  assert.match(second,/第 2／2 張/);
  assert.doesNotMatch(first,/<div class="export-brand">[^\n]*12\/01 13:00 更新/);
  assert.match(first,/<span class="league-badge"><svg[^\n]*英超/);
  assert.match(second,/<div class="export-score"><small>終場比分<\/small>2 : 0<\/div>/);
  assert.match(first,/<th scope="col">讓分<\/th><th scope="col" class="market-total">大小<\/th>/);
  assert.match(second,/<th scope="row">運彩<\/th>.*科芬特里城<\/span> <b>-1<\/b>.*2\.5/);
  assert.ok(first.includes('<th scope="row">國際</th><td></td><td class="market-total"></td>'));
  assert.doesNotMatch(first,/預覽版|尚無資料/);
  for (const html of [first,second]) {
    const rows = [...html.matchAll(/class="export-row"/g)].length;
    assert.ok(html.includes(`本張 ${rows} 場`));
  }
});

test('每日網頁圖卡分開標示正規時間、加時與點球比分，缺資料只標終場', async () => {
  const date = '2026-12-01';
  const final = {id:'final',start:date + 'T08:00:00Z',status:'final',
    away:{name:'客隊'},home:{name:'主隊'}};
  const ice = {...final,score:[4,5],hockey:{score:{finish:'overtime',regulation:[4,4]}}};
  const football = {...final,score:[2,2],extended:true,regulationScore:[1,1],periodScores:{shootout:[3,4]}};
  const upcoming = {...final,id:'next',status:'scheduled',start:date + 'T10:00:00Z'};
  const cases = [
    ['hockey',ice,'<small>60 分鐘</small>4 : 4<small class="score-extra">（加時 4:5）</small>'],
    ['hockey',{...ice,hockey:{score:{finish:'shootout',regulation:[4,4]}}},
      '<small>60 分鐘</small>4 : 4<small class="score-extra">（點球 4:5）</small>'],
    ['football',football,'<small>90 分鐘</small>1 : 1<small class="score-extra">（加時 2:2，點球 3:4）</small>'],
    ['hockey',{...ice,hockey:{score:{finish:'overtime'}}},'<small>終場比分</small>4 : 5'],
    ['football',{...football,regulationScore:null},'<small>終場比分</small>2 : 2'],
    ['nba',{...final,score:[101,106]},'101 : 106'],
    ['nfl',{...final,score:[17,21]},'17 : 21'],
    ['football',{...final,score:null},'–']
  ];
  for (const [sport,game,label] of cases) {
    const isHockey = sport === 'hockey';
    const snapshot = {schema:1,date,tomorrow:'2026-12-02',
      leagues:isHockey ? [] : [{id:sport,name:'聯賽',sport,schedule:{status:'ok'},games:[game,upcoming]}]};
    const hockeySnapshot = isHockey ? {schema:1,date,games:[game,upcoming]} : null;
    const html = await renderCard(snapshot,null,now,'',hockeySnapshot);
    assert.match(html,/今天共 2 場/);
    const scores = [...html.matchAll(/<div class="export-score">(.*?)<\/div>/g)].map(match => match[1]);
    assert.deepEqual(scores,['VS',label],sport);
  }
});

test('每日圖卡不混入過期冰球快照，NBA 專用圖卡不混入冰球', async () => {
  const date = '2026-12-01';
  const game = {id:'next-nba',start:date + 'T08:00:00Z',status:'scheduled',
    away:{name:'湖人'},home:{name:'公牛'}};
  const ice = {...game,id:'next-nhl',away:{name:'西雅圖海怪'},home:{name:'聖荷西鯊魚'}};
  const snapshot = {schema:1,date,tomorrow:'2026-12-02',
    leagues:[{id:'nba',name:'NBA',sport:'nba',schedule:{status:'ok'},games:[game]}]};
  const hockeySnapshot = {schema:1,date,games:[ice]};
  const all = await renderCard(snapshot,null,now,'',hockeySnapshot);
  assert.match(all,/西雅圖海怪/);
  assert.match(all,/今天共 2 場/);
  const nba = await renderCard(snapshot,null,now,'?focus=nba',hockeySnapshot);
  const stale = await renderCard(snapshot,null,now,'',{...hockeySnapshot,date:'2026-11-30'});
  for (const html of [nba,stale]) {
    assert.match(html,/湖人/);
    assert.match(html,/今天共 1 場/);
    assert.doesNotMatch(html,/西雅圖海怪/);
  }
});

const fixtureEvent = (id,date,state = 'pre',awayId = '1') => {
  const status = { type:{ state, name:state === 'post' ? 'STATUS_FINAL' : 'STATUS_SCHEDULED' } };
  return { id, date, status, competitions:[{ status, competitors:[
    { homeAway:'home', team:{ id:'2', abbreviation:'BOS', displayName:'Boston Celtics' }, score:'10' },
    { homeAway:'away', team:{ id:awayId, abbreviation:'ATL', displayName:'Atlanta Hawks' }, score:'12' },
  ] }] };
};

test('ESPN 賽程依台灣午夜分日，比分依客左主右排列', () => {
  const events = [fixtureEvent('1','2026-11-30T15:59:00Z','post'), fixtureEvent('2','2026-11-30T16:00:00Z')];
  const parsed = espnGames({events},nba);
  assert.deepEqual(parsed[0].score,[12,10]);
  assert.equal(parsed[0].away.name,'老鷹');
  assert.equal(parsed[1].score,null);
  assert.deepEqual(parsed.map(event => day(event.start)),['2026-11-30','2026-12-01']);
  assert.throws(() => espnGames({},nba), /賽程列表/);
});

test('NBA 盃真實賽程可解析兩場待定隊伍，並保留尚未確定的開賽時間', () => {
  const games = espnGames(nbaCup,nba);
  assert.deepEqual(games.map(game => game.id),['401937079','401937080']);
  for (const game of games) {
    assert.equal(day(game.start),'2026-12-08');
    assert.equal(game.status,'scheduled');
    assert.equal(game.timeValid,false);
    assert.equal(game.score,null);
    for (const team of [game.away,game.home]) {
      assert.equal(team.name,'待定');
      assert.equal(team.pending,true);
      assert.equal(team.unmapped,undefined);
    }
  }

  const event = structuredClone(nbaCup.events[0]);
  const comp = event.competitions[0];
  const [home,away] = comp.competitors;
  home.id = '2';
  home.team = {id:'2',abbreviation:'BOS',displayName:'Boston Celtics'};
  away.id = '1';
  away.team = {id:'1',abbreviation:'ATL',displayName:' tba '};
  delete comp.timeValid;
  const [pending] = espnGames({events:[event]},nba);
  assert.equal(pending.home.name,'塞爾提克');
  assert.equal(pending.away.name,'待定');
  assert.equal(pending.timeValid,false);

  away.team = {id:'-10',abbreviation:'XX',displayName:'Unassigned'};
  comp.status.type.shortDetail = '12/8';
  comp.timeValid = false;
  const [negativeId] = espnGames({events:[event]},nba);
  assert.equal(negativeId.away.name,'待定');
  assert.equal(negativeId.timeValid,false);

  delete away.team;
  away.id = '-2';
  assert.equal(espnGames({events:[event]},nba)[0].away.name,'待定');
});

test('NBA 盃同日兩場待定都通過正式建置驗證，跨日重複出現只收一次', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-nba-cup-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const clock = '2026-12-06T16:00:00Z';
  const [first,second] = nbaCup.events;
  const calls = [];
  let partial = false;
  let events = nbaCup.events;
  const fetcher = async url => {
    calls.push(url);
    if (url.includes('/nba/scoreboard?')) {
      if (url.endsWith('20261207')) return Response.json({events:[first]});
      if (url.endsWith('20261208')) return partial ? new Response(null,{status:503}) : Response.json({events});
    }
    if (url.includes('/scoreboard?')) return Response.json({events:[]});
    if (url.endsWith('/nba/standings')) {
      const stats = [{name:'wins',value:8},{name:'losses',value:4}];
      const rows = [{id:'2',abbreviation:'BOS'},first.competitions[0].competitors[0].team];
      return Response.json({standings:{entries:rows.map(team => ({team,stats}))}});
    }
    return new Response(null,{status:503});
  };
  const run = () => build({dataDir,fetcher,interval:0,now:new Date(clock)});
  const {today} = await run();
  const league = today.leagues.find(row => row.id === 'nba');
  assert.deepEqual(league.games.map(game => game.id),[first.id,second.id]);
  assert.deepEqual(league.standings.value.map(row => row.team.key),['BOS']);
  assert.equal(league.next.timeValid,false);
  assert.deepEqual(today.pregame.nba,[]);
  for (const game of league.games) {
    assert.deepEqual(game.pregame,{locked:false,lineup:null,sides:null});
    assert.equal(game.odds,undefined);
    assert.equal(game.lineRates,undefined);
  }
  assert.ok(calls.every(url => !/injur|summary\?event=|arcadia|events\?sport=basketball/i.test(url)));
  assert.deepEqual(await verify(dataDir),today);
  const card = await renderCard(today,{date:today.date,lastSuccessAt:clock},clock);
  assert.equal([...card.matchAll(/class="kickoff-pending">待定/g)].length,2);
  assert.equal([...card.matchAll(/class="team-name">待定/g)].length,4);
  assert.doesNotMatch(card,/13:00|TBD|TBA|ESPN|Pinnacle/);

  partial = true;
  assert.deepEqual((await run()).today.leagues[0].games.map(game => game.id),[first.id,second.id]);

  partial = false;
  const unknown = structuredClone(second);
  Object.assign(unknown.competitions[0].competitors[0],{
    id:'999',team:{id:'999',abbreviation:'BOZ',displayName:'塞爾提克',isActive:false},
  });
  events = [first,unknown];
  await assert.rejects(run(),/隊名未正確對照：塞爾提克/);

  const confirmed = fixtureEvent(first.id,first.date);
  confirmed.competitions[0].timeValid = true;
  events = [confirmed,second];
  const updated = (await run()).today.leagues[0].games;
  assert.deepEqual(updated.map(game => game.id),[first.id,second.id]);
  assert.deepEqual([updated[0].away.name,updated[0].home.name],['老鷹','塞爾提克']);
  assert.equal(updated[0].timeValid,undefined);
  assert.equal(updated[1].timeValid,false);
});

test('足球隊名依球隊 ID 只顯示台灣用語', () => {
  const event = fixtureEvent('42','2026-12-01T00:00:00Z');
  const teams = event.competitions[0].competitors;
  teams[0].team = { id:'113', displayName:'Lecce' };
  teams[1].team = { id:'112', displayName:'Lazio' };
  const [game] = espnGames({events:[event]},soccer);
  assert.equal(game.away.name,'拉齊歐');
  assert.equal(game.home.name,'萊切');
});

test('核定隊名以台灣運彩票面為準，輸出單一隊名', () => {
  const named = (id, displayName) => {
    const event = fixtureEvent('42','2026-12-01T00:00:00Z');
    event.competitions[0].competitors[0].team = { id, displayName };
    return espnGames({events:[event]},soccer)[0].home.name;
  };
  assert.equal(named('359','Arsenal'),'兵工廠');
  assert.equal(named('361','Newcastle United'),'紐卡索聯');
  assert.equal(named('388','Coventry City'),'科芬特里城');
  assert.equal(named('2922','Getafe'),'赫塔菲');
  assert.equal(named('3751','Elche'),'艾爾切');
  assert.equal(named('10388','SV Elversberg'),'艾佛斯堡');
  assert.equal(named('598','1. FC Union Berlin'),'柏林聯');
  assert.equal(named('11420','RB Leipzig'),'RB萊比錫');
});

test('Basketball Reference 美東冬令時間轉台灣，讀取已結束比分', () => {
  const row = `<tr><th data-stat="date_game" csk="202612010BOS">Dec 1</th>
    <td data-stat="game_start_time">7:30p</td><td data-stat="visitor_team_name"><a href="/teams/ATL/2027.html">Atlanta</a></td>
    <td data-stat="home_team_name"><a href="/teams/BOS/2027.html">Boston</a></td>
    <td data-stat="visitor_pts">112</td><td data-stat="home_pts">110</td></tr>`;
  const [game] = referenceGames(row,'2026-12-01');
  assert.equal(game.start,'2026-12-02T00:30:00.000Z');
  assert.deepEqual(game.score,[112,110]);
});

test('ESPN 先發必須雙方各 11 人，賽後統計須比對賽事與雙方比分', () => {
  const event = fixtureEvent('42','2026-12-01T00:00:00Z','post');
  const [game] = espnGames({events:[event]},soccer);
  const players = Array.from({length:11},(_,i) => ({ starter:true, athlete:{displayName:'球員 '+i} }));
  const rosters = ['1','2'].map(id => ({ team:{id}, roster:[...players] }));
  const statistics = [{name:'totalShots',displayValue:'8'},{name:'shotsOnTarget',displayValue:'0'},
    {name:'possessionPct',displayValue:'50%'}];
  const payload = { header:{ id:'42', competitions:event.competitions }, rosters,
    boxscore:{ teams:['1','2'].map(id => ({team:{id},statistics})) } };
  assert.deepEqual(espnSummary(payload,game,'lineup').map(list => list.length),[11,11]);
  assert.deepEqual(espnSummary(payload,game,'stats')[0],{shots:8,onTarget:0,possession:50});
  assert.equal(espnSummary(payload,{...game,score:[0,1]},'stats'),null);
  rosters[0].roster.pop();
  assert.equal(espnSummary(payload,game,'lineup'),null);
});

test('彩球核對四態、正號次序與特別號', () => {
  const html = '<li><a href="/games/daily539/draws/115000289">115000289</a><p>2026/11/30（週一）</p>' +
    [5,4,3,2,1].map(n => `<span class="ball ball-main">${n}</span>`).join('') + '</li>';
  const a = starResults(html,'daily539');
  const b = taiwanResults({rtCode:0,content:{daily539Res:[{period:115000289,
    lotteryDate:'2026-11-30',drawNumberSize:[1,2,3,4,5]}]}});
  const sources = rows => rows.map((data,i) => ({data,provenance:metadata('source-' + i)}));
  const check = rows => reconcile('daily539',sources(rows),'2026-12-01',now);
  assert.equal(check([]).status,'missing');
  assert.equal(check([a]).status,'pending');
  assert.equal(check([a,b]).status,'verified');
  assert.equal(check([a,[{...b[0],numbers:[1,2,3,4,6]}]]).status,'conflict');
  assert.equal(check([a,[{...b[0],period:'115000288'}]]).status,'pending');
  assert.equal(check([a,[{...b[0],localDate:'2026-11-29'}]]).status,'verified');
  const hk = draw('marksix','26/101','2026-11-20',[1,2,3,4,5,6],7);
  const conflict = reconcile('marksix',sources([[hk],[{...hk,special:8}]]),'2026-12-01',now);
  assert.equal(conflict.status,'conflict');
  assert.equal(reconcile('marksix',sources([[hk],[{...hk,period:'26/100'}]]),'2026-12-01',now).status,'pending');
  assert.deepEqual(conflict.groups.map(row => row.special),[7,8]);
  assert.equal(draw('fantasy5','12','2026-11-30',[1,2,3,4,5]).taiwanDate,'2026-12-01');
});

test('Fantasy 5 按加州開獎日比較，舊期號不會套到最新一期', () => {
  const newer = [7,9,20,24,29], older = [5,7,19,21,33];
  const star = starResults(`<li><a href="/games/fantasy5/draws/12076">12076</a><p>2026/11/30（週一）</p>
    ${older.map(n => `<span class="ball ball-main">${n}</span>`).join('')}</li>`,'fantasy5');
  const net = lotteryNet([[30,newer],[29,older]].map(([date,numbers]) =>
    `<a href="/california/fantasy-5/numbers/11-${date}-2026">結果</a>
    <ul>${numbers.map(n => `<li class="ca-fantasy-5 ball">${n}</li>`).join('')}</ul>`).join(''));
  const usa = lotteryUSA([[30,newer],[29,older]].map(([date,numbers]) =>
    `<tr class="c-results-table__item c-draw-card"><th class="c-draw-card__draw-date-sub">Nov ${date}, 2026</th>
    <td><ul>${numbers.map(n => `<li class="c-ball c-ball--sm">${n}</li>`).join('')}</ul></td></tr>`).join(''));
  const sources = [star,net,usa].map((data,i) => ({data,provenance:metadata('source-' + i)}));
  const pending = reconcile('fantasy5',sources.slice(0,2),'2026-12-01',now);
  assert.equal(pending.status,'pending');
  assert.equal(pending.period,null);
  const latest = reconcile('fantasy5',sources,'2026-12-01',now);
  assert.equal(latest.status,'verified');
  assert.equal(latest.localDate,'2026-11-30');
  assert.equal(latest.taiwanDate,'2026-12-01');
  assert.deepEqual(latest.groups.map(row => row.numbers),[newer,newer]);
  const [previous] = latest.recentDraws;
  assert.equal(previous.localDate,'2026-11-29');
  assert.equal(previous.status,'verified');
  assert.equal(previous.period,'12076');
  assert.deepEqual(previous.groups.map(row => row.numbers),[older,older,older]);
});

test('開打後賽前資料凍結，先發保留首次取得時間', () => {
  const lineup = {value:[['球員 A'],['球員 B']],firstAt:now};
  const nextTime = '2026-12-01T06:00:00Z';
  const before = freezePregame({status:'scheduled'},null,{lineup,sides:[{record:'原戰績'}]});
  const updated = freezePregame({status:'scheduled'},before,{lineup:{...lineup,firstAt:nextTime},sides:[{record:'賽前更新'}]});
  assert.equal(updated.lineup.firstAt,now);
  const live = freezePregame({status:'live'},updated,{lineup:null,sides:[{record:'即時戰績'}]});
  assert.equal(live.locked,true);
  assert.deepEqual(live.sides,[{record:'賽前更新'}]);
  assert.deepEqual(freezePregame({status:'scheduled'},live,{sides:[{record:'異動'}]}),live);
  assert.deepEqual(freezePregame({status:'final'},null,{lineup}),{locked:true,lineup:null,sides:null});
});

test('備援也失敗仍生成完整輸出，時間戳變更不改寫，跨日保留舊檔', async () => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-test-'));
  try {
    const fetcher = async url => {
      if (url.includes('/nba/scoreboard?')) {
        const events = url.endsWith('20261130') ? [fixtureEvent('51','2026-12-01T00:00:00Z')] : [];
        return Response.json({events});
      }
      return new Response(null,{status:503});
    };
    const options = {dataDir,fetcher,interval:0};
    const first = await build({...options,now:new Date(now)});
    assert.equal(first.today.leagues[0].games.length,1);
    const status = JSON.parse(await readFile(join(dataDir,'status.json'),'utf8'));
    assert.equal(status.schedule[soccer.id].status,'missing');
    assert.equal(status.lastSuccessAt,null);
    assert.ok(first.today.lottery.every(row => row.status === 'missing' && !row.groups.length));
    assert.ok(first.report.requests.some(row => row.source === 'FotMob' && row.status === 'failed' && row.attempts.length === 2));
    await verify(dataDir);
    const daily = join(dataDir,'daily','2026-12-01.json');
    const baseline = await readFile(daily,'utf8');
    const before = (await stat(daily)).mtimeMs;
    const again = await build({...options,now:new Date('2026-12-01T06:00:00Z')});
    assert.equal(again.changed,false);
    assert.equal((await stat(daily)).mtimeMs,before);
    const tomorrow = await build({...options,now:new Date('2026-12-01T17:00:00Z')});
    assert.equal(tomorrow.today.date,'2026-12-02');
    assert.equal(await readFile(daily,'utf8'),baseline);
    assert.equal((await stat(daily)).mtimeMs,before);
    await verify(dataDir);
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('每小時重抓既有未來日期的國內足球賽程與盤口', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-future-previews-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const date = '2026-12-12', tomorrow = '2026-12-13';
  const kickoff = '2026-12-11T17:30Z', lateKickoff = '2026-12-13T12:30Z';
  const eng = leagues.find(league => league.id === 'eng.1');
  const event = (id,start,odds) => {
    const row = fixtureEvent(id,start);
    const competition = row.competitions[0];
    competition.competitors[0].team = {id:'363',displayName:'Chelsea'};
    competition.competitors[1].team = {id:'359',displayName:'Arsenal'};
    if (odds) competition.odds = [{provider:{name:'DraftKings'},overUnder:odds}];
    return row;
  };
  const path = join(dataDir,'football-preview',date+'.json');
  await mkdir(join(dataDir,'football-preview'));
  await writeFile(path,JSON.stringify({schema:1,date,tomorrow,timeZone:'Asia/Taipei',snapshotAt:now,lottery:[],
    leagues:[{id:eng.id,name:eng.name,sport:eng.sport,games:espnGames({events:[
      event('101','2026-12-12T19:00Z'),event('103',lateKickoff),
    ]},eng).map(game => ({...game,odds:{international:{total:9.5}}}))}]}));
  let partial = false, noMarket = false, empty = false;
  const requested = new Set();
  const fetcher = async url => {
    const match = url.match(/\/eng\.1\/scoreboard\?dates=(2026121[123])$/);
    if (!match) return new Response(null,{status:503});
    const [,feedDate] = match;
    requested.add(feedDate);
    if (partial && feedDate === '20261212') return new Response(null,{status:503});
    const events = {
      20261211:[event('101',kickoff,noMarket ? null : 2.5)],
      20261212:[],
      20261213:[event('102',lateKickoff,3.5)],
    };
    return Response.json({events:empty ? [] : events[feedDate]});
  };
  const run = stamp => build({dataDir,fetcher,interval:0,now:new Date(stamp)});
  const refresh = '2026-12-01T06:00:00.000Z', retry = '2026-12-01T07:00:00.000Z',
    unavailable = '2026-12-01T08:00:00.000Z', cleared = '2026-12-01T09:00:00.000Z';
  const readJson = async file => JSON.parse(await readFile(file,'utf8'));
  const readStatus = async () => (await readJson(join(dataDir,'status.json'))).footballPreviews[date];
  await run(refresh);
  const first = await readJson(path);
  assert.deepEqual(requested,new Set(['20261211','20261212','20261213']));
  assert.deepEqual(first.leagues[0].games.map(game => [game.id,game.start,game.odds?.international?.total]),
    [['101',kickoff,2.5],['102',lateKickoff,3.5]]);
  assert.deepEqual(await readStatus(),{updatedAt:refresh,snapshotAt:refresh});
  await verify(dataDir);

  partial = true;
  await run(retry);
  assert.deepEqual(await readJson(path),first);
  assert.deepEqual(await readStatus(),{updatedAt:refresh,snapshotAt:refresh});

  partial = false;
  noMarket = true;
  await run(unavailable);
  assert.equal((await readJson(path)).leagues[0].games[0].odds,undefined);
  assert.deepEqual(await readStatus(),{updatedAt:unavailable,snapshotAt:unavailable});

  empty = true;
  await run(cleared);
  assert.deepEqual((await readJson(path)).leagues[0].games,[]);
  await verify(dataDir);
});

test('足球進行中及完賽的 summary 各節寫入每日資料，來源失敗保留上次結果', async () => {
  const summary = JSON.parse(await readFile(new URL('./fixtures/espn-summary-soccer-final-401878749.json',import.meta.url),'utf8'));
  const [final] = summary.header.competitions;
  const id = summary.header.id;
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-football-halves-'));
  const daily = join(dataDir,'daily','2026-12-04.json');
  const todayFile = join(dataDir,'today.json');
  const periods = snapshot => snapshot.leagues.find(league => league.id === soccer.id).games.find(game => game.id === id).periodScores;
  const expected = {firstHalf:[1,0],secondHalf:[0,1],extraTime:null,shootout:null};
  let phase = 'live', summaryRequests = 0;
  const fetcher = async url => {
    const competition = structuredClone(final);
    if (phase === 'live') {
      competition.status = {period:1,type:{name:'STATUS_FIRST_HALF', state:'in'}};
      competition.competitors.find(team => team.homeAway === 'home').score = '0';
      for (const team of competition.competitors) team.linescores = team.linescores.slice(0,1);
    }
    if (url.endsWith('/eng.1/scoreboard?dates=20261203')) {
      for (const team of competition.competitors) team.team.displayName = team.homeAway === 'home' ? 'Tottenham Hotspur' : 'Fulham';
      return Response.json({events:[{id,date:'2026-12-03T20:00Z',competitions:[{
        ...competition, competitors:competition.competitors.map(team => ({...team, linescores:null}))
      }]}]});
    }
    if (url.includes('/scoreboard?')) return Response.json({events:[]});
    if (url.endsWith('/eng.1/summary?event=' + id)) {
      summaryRequests++;
      if (phase !== 'offline') return Response.json({header:{id,competitions:[competition]}});
    }
    return new Response(null,{status:503});
  };
  const run = now => build({dataDir,fetcher,interval:0,now:new Date(now)});
  try {
    await run('2026-12-03T20:30:00Z');
    assert.deepEqual(periods(JSON.parse(await readFile(daily,'utf8'))),{...expected,secondHalf:null});
    assert.equal(summaryRequests,1);
    phase = 'final';
    await run('2026-12-03T22:00:00Z');
    assert.deepEqual(periods(JSON.parse(await readFile(todayFile,'utf8'))),expected);
    assert.equal(await readFile(todayFile,'utf8'),await readFile(daily,'utf8'));
    assert.equal(summaryRequests,2,'完賽統計與各節共用同一次單場請求');
    phase = 'offline';
    await rm(todayFile);
    await run('2026-12-03T23:00:00Z');
    assert.deepEqual(periods(JSON.parse(await readFile(todayFile,'utf8'))),expected);
    await verify(dataDir);
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('NBA 依美東比賽日判斷背靠背，已完場仍顯示休息和目前戰績', async () => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-nba-'));
  try {
    const fetcher = async url => {
      if (url.includes('/nba/scoreboard?')) {
        const fixtures = {
          '20261129':[fixtureEvent('1','2026-11-30T00:00:00Z','post')],
          '20261130':[fixtureEvent('2','2026-12-01T00:00:00Z','post')],
          '20261201':[fixtureEvent('3','2026-12-02T00:00:00Z')]
        };
        return Response.json({events:fixtures[url.slice(-8)] ?? []});
      }
      if (url.endsWith('/nba/standings')) {
        const stats = [{name:'wins',value:8},{name:'losses',value:4}];
        return Response.json({standings:{entries:['BOS','ATL'].map(abbreviation => ({team:{abbreviation},stats}))}});
      }
      if (url.endsWith('/nba/injuries')) {
        return Response.json({injuries:['Boston Celtics','Atlanta Hawks'].map(displayName => ({displayName,injuries:[]}))});
      }
      return new Response(null,{status:503});
    };
    const { today } = await build({dataDir,fetcher,interval:0,now:new Date(now)});
    const [final,scheduled] = today.leagues[0].games;
    assert.equal(final.pregame.sides,null);
    assert.deepEqual(final.currentRecords[0].value,[8,4]);
    assert.equal(final.currentRecords[0].provenance.source,'ESPN');
    assert.equal(final.rest.teams[0].days,0);
    assert.equal(scheduled.rest.teams[0].days,0);
    assert.deepEqual(scheduled.pregame.sides[0].record.value,[8,4]);
    assert.deepEqual(scheduled.pregame.sides[0].injuries.value,[]);
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('彩球歷史同一期只新增一次，首頁可更新核對狀態', async () => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-lottery-'));
  try {
    let secondAvailable = false;
    const fetcher = async url => {
      if (url.includes('Daily539Result') && url.includes('month=2026-12')) {
        return Response.json({rtCode:0,content:{daily539Res:[{period:115000290,
          lotteryDate:'2026-12-01T00:00:00',drawNumberSize:[1,2,3,4,5]}]}});
      }
      if (secondAvailable && url === 'https://star539.com/games/daily539') {
        return new Response('<li><a href="/games/daily539/draws/115000290">115000290</a><p>2026/12/01（週二）</p>' +
          [1,2,3,4,5].map(n => `<span class="ball ball-main">${n}</span>`).join('') + '</li>');
      }
      return new Response(null,{status:503});
    };
    const options = { dataDir, fetcher, interval:0, now:new Date(now) };
    const first = await build(options);
    assert.equal(first.today.lottery[0].status,'pending');
    const archive = join(dataDir,'lottery','2026.json');
    const original = await readFile(archive,'utf8');
    secondAvailable = true;
    const second = await build(options);
    assert.equal(second.today.lottery[0].status,'verified');
    assert.equal(await readFile(archive,'utf8'),original);
    await verify(dataDir);
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('FotMob 隊名共用譯名表，足球積分榜包含和局、進失球與負分差', () => {
  const table = { table:[{data:{table:{all:[
    {name:'Paderborn',idx:14,played:11,wins:2,draws:3,losses:6,scoresStr:'8-15',goalConDiff:-7,pts:9},
    {name:'RB Leipzig',idx:5,played:11,wins:6,draws:3,losses:2,scoresStr:'18-12',goalConDiff:6,pts:21}
  ]}}}] };
  const [row,leipzig] = fotmobStandings(table);
  assert.equal(row.team.name,'帕德博恩');
  assert.equal(leipzig.team.name,'RB萊比錫');
  assert.deepEqual([row.played,row.wins,row.draws,row.losses,row.goalsFor,row.goalsAgainst,row.difference,row.points],
    [11,2,3,6,8,15,-7,9]);
  const [game] = fotmobGames({fixtures:{allMatches:[{id:1,
    status:{utcTime:now},home:{id:2,name:'Paderborn'},away:{id:3,name:'RB Leipzig'}}]}});
  assert.equal(game.home.name,row.team.name);
  assert.equal(game.away.name,leipzig.team.name);
});

test('ESPN 讀取 NBA 分區排名、主客場與近十場', () => {
  const standings = {children:[{name:'Eastern Conference',standings:{entries:[{
    team:{abbreviation:'BOS'},
    stats:[{name:'wins',value:10},{name:'losses',value:5},{name:'playoffSeed',value:3},
      {type:'home',displayValue:'6-2'},{type:'road',displayValue:'4-3'},{type:'lasttengames',displayValue:'7-3'}]
  }]}}]};
  const [{conference,rank,home,away,lastTen}] = espnStandings(standings,nba);
  assert.deepEqual([conference,rank,home,away,lastTen],['east',3,'6-2','4-3','7-3']);
});

test('未對照的備援隊名讓抓取輸出驗證失敗', async () => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-team-'));
  try {
    const fixtures = {allMatches:[{id:111,status:{utcTime:now},
      home:{id:1,name:'Everton'},away:{id:2,name:'Unmapped Football Club'}}]};
    const fetcher = async url => {
      if (url === soccer.backup) return new Response('<script id="__NEXT_DATA__">' +
        JSON.stringify({props:{pageProps:{fixtures}}}) + '</script>');
      return new Response(null,{status:503});
    };
    await assert.rejects(build({dataDir,fetcher,interval:0,now:new Date(now)}), /隊名未正確對照.*Unmapped Football Club/);
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('成功批次只有取得時間變動時，四類大檔和詳細來源報告的位元組、mtime 都相同', async () => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-timestamps-'));
  try {
    let datePublished = now;
    const fetcher = async url => {
      if (url.includes('/scoreboard?')) return Response.json({events:[],datePublished});
      if (url.includes('Daily539Result')) return Response.json({rtCode:0,content:{daily539Res:[{
        period:115000289,lotteryDate:'2026-11-30',drawNumberSize:[1,2,3,4,5]
      }]}});
      if (url.includes('hkjc.com/graphql')) return Response.json({data:{lotteryDraws:[{
        year:2026,no:125,drawDate:'2026-11-28',drawResult:{drawnNo:[1,2,3,4,5,6],xDrawnNo:7}
      }]}});
      if (url.includes('calottery.com')) return Response.json({MostRecentDraw:{
        DrawDate:'2026-11-30',DrawNumber:12077,WinningNumbers:[1,2,3,4,5]
      }});
      return new Response(null,{status:503});
    };
    const options = {dataDir,fetcher,interval:0};
    const files = ['today.json','today.js','daily/2026-12-01.json','lottery/2026.json','sources-report.json'];
    const snapshot = () => Promise.all(files.map(async file => {
      const path = join(dataDir,file);
      return [await readFile(path),(await stat(path)).mtimeMs];
    }));
    await build({...options,now:new Date(now)});
    const reportPath = join(dataDir,'sources-report.json');
    const oldReport = JSON.parse(await readFile(reportPath,'utf8'));
    oldReport.generatedAt = now;
    for (const row of oldReport.requests) {
      row.updatedAt = now;
      if (row.url.includes('/scoreboard?')) row.publishedAt = now;
    }
    await writeFile(reportPath,JSON.stringify(oldReport));
    const before = await snapshot();
    const statusPath = join(dataDir,'status.json');
    const firstStatus = JSON.parse(await readFile(statusPath,'utf8'));
    assert.equal(firstStatus.complete,true);
    datePublished = '2026-12-01T06:00:00Z';
    const result = await build({...options,now:new Date('2026-12-01T06:00:00Z')});
    const secondStatus = JSON.parse(await readFile(statusPath,'utf8'));
    assert.equal(result.changed,false);
    assert.deepEqual(await snapshot(),before);
    assert.ok(secondStatus.lastSuccessAt > firstStatus.lastSuccessAt);
    assert.ok(Object.keys(secondStatus.sources).every(url => secondStatus.sources[url] > firstStatus.sources[url]));
    await verify(dataDir);
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
});

test('提交計畫比較主分支快照，僅在成功時間推進且達 55 分鐘時提交心跳', async () => {
  const temp = await mkdtemp(join(tmpdir(),'phase1-plan-'));
  try {
    const baselineDir = join(temp,'main');
    const dataDir = join(temp,'candidate');
    await mkdir(baselineDir);
    await writeFile(join(baselineDir,'today.js'),'baseline');
    await writeFile(join(baselineDir,'sources-report.json'),'{"source":"baseline"}');
    await cp(baselineDir,dataDir,{recursive:true});
    const status = (dir,lastSuccessAt,attemptedAt,updatedAt) =>
      writeFile(join(dir,'status.json'),JSON.stringify({lastSuccessAt,attemptedAt,
        ...(updatedAt ? {standings:{'uefa.champions':{updatedAt}}} : {})}));
    await status(baselineDir,now,now);
    const recent = '2026-12-01T05:54:59Z';
    const due = '2026-12-01T05:55:00Z';
    const plan = time => commitPlan({dataDir,baselineDir,now:new Date(time)});
    await status(dataDir,recent,recent);
    assert.equal(await plan(recent),'none');
    await status(dataDir,due,due);
    assert.equal(await plan(due),'heartbeat');
    await status(dataDir,now,due);
    assert.equal(await plan(due),'none');
    await status(baselineDir,now,now,now);
    await status(dataDir,now,recent,recent);
    assert.equal(await plan(recent),'none');
    await status(dataDir,now,due,due);
    assert.equal(await plan(due),'heartbeat');
    await writeFile(join(dataDir,'sources-report.json'),'{}');
    // 只有來源紀錄變：未到心跳不提交，到心跳時連同資料全部提交。
    await status(dataDir,recent,recent);
    assert.equal(await plan(recent),'none');
    await status(dataDir,due,due);
    assert.equal(await plan(due),'full');
    await writeFile(join(dataDir,'today.js'),'changed');
    await status(dataDir,recent,recent);
    assert.equal(await plan(recent),'full');
  } finally {
    await rm(temp,{recursive:true,force:true});
  }
});

test('歐戰空表改用完整備援，兩處都壞時保留上一榜與時間，即使賽程仍可讀', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-europe-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const id = 'uefa.champions';
  const league = leagues.find(row => row.id === id);
  const teams = Object.entries(footballXgLeagues[id].fotmob.teams);
  const entries = teams.map(([,team],index) => ({
    team:{id:team},
    stats:Object.entries({rank:index+1,gamesPlayed:5,wins:2,ties:1,losses:2,pointsFor:5,
      pointsAgainst:6,pointDifferential:-1,points:7}).map(([name,value]) => ({name,value})),
  }));
  const fallback = teams.map(([id],index) => ({id,idx:index+1,played:6,wins:3,draws:1,losses:2,
    scoresStr:'7-6',goalConDiff:1,pts:10}));
  let hasPrimary = true, hasFallback = true;
  const fetcher = async url => {
    if (url.endsWith('/' + id + '/standings')) return Response.json({children:[
      {name:'League Phase',standings:{entries:hasPrimary ? entries : []}},
    ]});
    if (url === league.backup) return new Response('<script id="__NEXT_DATA__">' + JSON.stringify({props:{pageProps:{
      fixtures:{allMatches:[]},table:[{data:{table:{all:hasFallback ? fallback : fallback.with(35,fallback[34])}}}],
    }}}) + '</script>');
    if (url.includes('/scoreboard?')) return Response.json({events:[]});
    return new Response(null,{status:503});
  };
  const run = async hour => {
    const now = new Date(`2026-12-01T0${hour}:23:00Z`);
    const {today,report} = await build({dataDir,now,fetcher,interval:0});
    const status = JSON.parse(await readFile(join(dataDir,'status.json'),'utf8'));
    return {table:today.leagues.find(row => row.id === id).standings,
      time:status.standings[id].updatedAt, sources:status.sources, report};
  };

  const primary = await run(3);
  assert.equal(primary.table.value.length,36);
  assert.equal(primary.table.value[0].played,5);
  hasPrimary = false;
  const backup = await run(4);
  assert.equal(backup.table.value.length,36);
  assert.equal(backup.table.value[0].played,6);
  assert.ok(backup.time > primary.time);
  hasFallback = false;
  const failure = await run(5);
  assert.deepEqual(failure.table,backup.table);
  assert.equal(failure.time,backup.time);
  assert.ok(failure.sources[league.backup] > backup.time);
  assert.ok(failure.report.requests.some(row => row.item === id + '.fixture-index' && row.status === 'ok'));
  await verify(dataDir);
});

const reportText = `Injury Report: 11/30/26 11:45 PM

Game Date    Game Time    Matchup   Team                        Player Name           Current Status   Reason

12/01/2026   07:00 (ET)   ATL@BOS   Atlanta Hawks               Young, Trae           Questionable     Injury/Illness - Left Ankle Sprain
                                                                Okongwu, Onyeka       Available        Injury/Illness - Illness
                                                                Alexander-Walker, Nickeil   Out        Injury/Illness - Hamstring
                                    Boston Celtics              White, Derrick        Out              Injury/Illness - Right Knee
                                                                Carter Jr., Devin     Out              G League - Two-Way
`;

test('NBA 官方傷兵報告：網址依美東 15 分鐘往前推，名單排除 Available 與 G League，姓名改成名在前', () => {
  const urls = officialReportUrls('2026-12-02T02:50:00Z',3);
  assert.deepEqual(urls.map(url => url.split('Injury-Report_')[1]),
    ['2026-12-01_09_45PM.pdf','2026-12-01_09_30PM.pdf','2026-12-01_09_15PM.pdf']);
  assert.equal(officialReportUrls('2026-12-01T17:05:00Z',1)[0].split('Injury-Report_')[1],'2026-12-01_12_00PM.pdf');
  assert.equal(officialReportUrls('2026-12-01T05:20:00Z',1)[0].split('Injury-Report_')[1],'2026-12-01_12_15AM.pdf');
  const report = officialInjuries(reportText);
  const [group] = report.groups;
  assert.equal(group.date,'2026-12-01');
  assert.deepEqual(group.teams.get('ATL').entries,[
    {name:'Trae Young',status:'出賽待定'},{name:'Nickeil Alexander-Walker',status:'缺陣'}]);
  assert.deepEqual(group.teams.get('BOS').entries,[{name:'Derrick White',status:'缺陣'}]);
  assert.throws(() => officialInjuries('<html>Access Denied</html>'));
});

test('NBA 官方傷兵報告真實樣本：Haliburton 可出賽不列、Cade Cunningham 為出賽待定、未提交的隊退回 ESPN', async () => {
  const text = await readFile(new URL('./fixtures/nba-injury-report-2026-12-01-2145ET.txt',import.meta.url),'utf8');
  const report = officialInjuries(text);
  const team = (date,matchup,key) => report.groups.find(row => row.date === date && row.matchup === matchup).teams.get(key);
  assert.deepEqual(team('2026-12-01','IND@CLE','IND').entries,[
    {name:'Johnny Furphy',status:'缺陣'},{name:'Ben Sheppard',status:'缺陣'}]);
  assert.ok(team('2026-12-02','MEM@DET','DET').entries.some(row => row.name === 'Cade Cunningham' && row.status === '出賽待定'));
  assert.equal(team('2026-12-02','MIN@LAC','MIN').pending,true);
  const game = { start:'2026-12-03T03:30Z', away:{key:'MIN'}, home:{key:'LAC'} };
  assert.equal(officialSide(report,{key:'MIN'},game),null);
  const detroit = { start:'2026-12-03T00:00Z', away:{key:'MEM'}, home:{key:'DET'} };
  assert.equal(officialSide(report,{key:'DET'},detroit).length,6);
  assert.equal(officialSide(report,{key:'MEM'},detroit),null);
});

test('ESPN 傷兵：狀態 Out 但說明寫 questionable 時標待確認，球員依名字排序', () => {
  const list = espnInjuries({injuries:[{displayName:'Detroit Pistons',injuries:[
    {athlete:{displayName:'Jalen Duren'},status:'Out',shortComment:'Duren (hamstring) is out.'},
    {athlete:{displayName:'Cade Cunningham'},status:'Out',shortComment:"Cunningham (knee) is listed as questionable for Wednesday's game."},
    {athlete:{displayName:'Paul Reed'},status:'Day-To-Day',shortComment:'Reed is questionable.'}]}]});
  assert.deepEqual(list['Detroit Pistons'],[
    {name:'Cade Cunningham',status:'待確認'},{name:'Jalen Duren',status:'缺陣'},{name:'Paul Reed',status:'每日觀察'}]);
});

async function injuryBuild(officialAvailable) {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-injury-'));
  try {
    const fetcher = async url => {
      if (url.includes('/nba/scoreboard?')) {
        return Response.json({events:url.endsWith('20261201') ? [fixtureEvent('3','2026-12-02T00:00:00Z')] : []});
      }
      if (url.endsWith('/nba/standings')) {
        const stats = [{name:'wins',value:8},{name:'losses',value:4}];
        return Response.json({standings:{entries:['BOS','ATL'].map(abbreviation => ({team:{abbreviation},stats}))}});
      }
      if (url.endsWith('/nba/injuries')) {
        return Response.json({injuries:[
          {displayName:'Boston Celtics',injuries:[{athlete:{displayName:'Jaylen Brown'},status:'Out',shortComment:'Brown is out.'}]},
          {displayName:'Atlanta Hawks',injuries:[
            {athlete:{displayName:'Trae Young'},status:'Out',shortComment:'Young is listed as questionable.'},
            {athlete:{displayName:'Dyson Daniels'},status:'Out',shortComment:'Daniels is out.'}]}]});
      }
      if (url.startsWith('https://ak-static.cms.nba.com/')) {
        // 最近一份（2026-12-01 12:00 AM ET）還沒產生，往前一份才有。
        if (officialAvailable && url.includes('2026-11-30_11_45PM')) return new Response(Buffer.from(reportText,'latin1'));
        return new Response('<Error>AccessDenied</Error>',{status:403});
      }
      return new Response(null,{status:503});
    };
    const result = await build({dataDir,fetcher,interval:0,now:new Date(now),pdfToText:buffer => buffer.toString('latin1')});
    const scheduled = result.today.leagues[0].games.find(game => game.status === 'scheduled');
    return { scheduled, report:result.report };
  } finally {
    await rm(dataDir,{recursive:true,force:true});
  }
}

test('NBA 傷兵：官方報告為主，兩者不一致以官方為準', async () => {
  const { scheduled, report } = await injuryBuild(true);
  const [away,home] = scheduled.pregame.sides;
  assert.deepEqual(away.injuries.value,[{name:'Nickeil Alexander-Walker',status:'缺陣'},{name:'Trae Young',status:'出賽待定'}]);
  assert.deepEqual(home.injuries.value,[{name:'Derrick White',status:'缺陣'}]);
  assert.equal(away.injuries.provenance.source,'NBA 官方傷兵報告');
  assert.match(away.injuries.provenance.url,/Injury-Report_2026-11-30_11_45PM\.pdf$/);
  const row = report.requests.find(item => item.item === 'nba.injuries.official');
  assert.equal(row.status,'ok');
  assert.equal(row.attempts.length,2);
});

test('NBA 傷兵：官方抓不到時退回 ESPN，Out 但說明寫 questionable 的標待確認', async () => {
  const { scheduled, report } = await injuryBuild(false);
  const [away,home] = scheduled.pregame.sides;
  assert.deepEqual(away.injuries.value,[{name:'Dyson Daniels',status:'缺陣'},{name:'Trae Young',status:'待確認'}]);
  assert.deepEqual(home.injuries.value,[{name:'Jaylen Brown',status:'缺陣'}]);
  assert.equal(away.injuries.provenance.source,'ESPN');
  const row = report.requests.find(item => item.item === 'nba.injuries.official');
  assert.equal(row.status,'failed');
  assert.equal(row.attempts.length,8);
});

test('NBA 賽前批次以已存快照比對異動，重跑、失去來源和開打後都保留正確狀態', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-nba-diff-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const tip = '2026-12-02T00:00:00Z';
  let version = 'first';
  const starters = ['甲','乙','丙','丁'];
  const fetcher = async url => {
    if (url.includes('/scoreboard?')) return Response.json({events:url.includes('/nba/') && url.endsWith('20261201') ? [fixtureEvent('3',tip)] : []});
    if (url.startsWith('https://ak-static.cms.nba.com/') && version !== 'failed') {
      const report = version === 'first' ? reportText : reportText.replace('Young, Trae           Questionable','Young, Trae           Out');
      return new Response(Buffer.from(report));
    }
    if (url.includes('/00_daily_lineups_') && version !== 'failed') {
      const team = (teamAbbreviation, fifth) => ({teamAbbreviation,players:[...starters,fifth].map(playerName => ({
        playerName,lineupStatus:version === 'first' ? 'Projected' : 'Confirmed',rosterStatus:'Active',position:'G'}))});
      return Response.json({games:[{gameStatus:1,awayTeam:team('ATL',version === 'first' ? '戊' : '己'),homeTeam:team('BOS','戊')}]});
    }
    return new Response(null,{status:503});
  };
  const run = time => build({dataDir,fetcher,interval:0,now:new Date(time),pdfToText:buffer => buffer.toString(),
    nbaLineupSources:new Set(['official','espn'])});
  const snapshot = (await run('2026-12-01T23:05:00Z')).today;
  assert.equal(snapshot.nbaChanges,undefined);
  assert.equal(snapshot.leagues[0].games[0].pregame.lineup.teams[0].confirmed,false);
  version = 'second';
  const current = (await run('2026-12-01T23:20:00Z')).today;
  assert.deepEqual(current.nbaChanges.map(row => [row.kind,row.from,row.to]),[
    ['injury','出賽待定','缺陣'],['lineup',['戊'],['己']]]);
  assert.deepEqual((await run('2026-12-01T23:25:00Z')).today.nbaChanges,current.nbaChanges);
  version = 'failed';
  assert.deepEqual((await run('2026-12-01T23:30:00Z')).today.nbaChanges,current.nbaChanges);
  const started = (await run(tip)).today;
  assert.equal(started.leagues[0].games[0].pregame.locked,true);
  assert.deepEqual(started.leagues[0].games[0].pregame.lineup,current.leagues[0].games[0].pregame.lineup);
  assert.equal(started.nbaChanges,undefined);
  assert.deepEqual(JSON.parse(await readFile(join(dataDir,'nba-changes.json'),'utf8')),[]);
  assert.deepEqual(await verify(dataDir),started);
});
