import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, cp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import format from '../assets/format.js';
import { build, commitPlan, verify } from './build-phase1.mjs';
import { previewFootballOdds, snapshotMarkets, LOTTERY } from '../../../football/scripts/official-odds.mjs';
import { espnGames, espnSummary, fotmobSummary, footballTeam, leagues } from './sports.mjs';
import { archiveFootballLine, footballAnalysis, footballCollector, footballHistoryLimit } from './football-pregame.mjs';
import { csvTeamIds, footballCsv, footballHistoryHalf, footballHistoryMatch, footballSummary, fplInjuries, sportsgamblerInjuries } from './football-pregame-sources.mjs';

const read = file => readFile(new URL('./fixtures/football-pregame/' + file,import.meta.url),'utf8');
const json = async file => JSON.parse(await read(file));
const date = '2026-12-02';
const summaries = { 401879222:'che_cry', 401882700:'bar_atm' };
const teams = { 363:'che',384:'cry',83:'bar',1068:'atm' };
const leagueId = id => leagues.find(league => league.id === id);

function fixtureFor(url) {
  const address = new URL(url);
  if (address.hostname === 'www.football-data.co.uk') {
    const [,year,division] = address.pathname.match(/mmz4281\/(\d+)\/(\w+)\.csv$/);
    return 'fd_' + division + (year === '2627' ? '' : '_' + year) + '.csv';
  }
  if (address.hostname === 'fantasy.premierleague.com') return 'fpl.json';
  if (address.hostname === 'www.sportsgambler.com') {
    if (address.pathname.includes('england')) return 'sg_eng.html';
    if (address.pathname.includes('spain')) return 'sg_esp.html';
  }
  const team = address.pathname.match(/\/teams\/(\d+)\/schedule$/)?.[1];
  if (teams[team]) return 'sch_' + teams[team] + '.json';
  const summary = summaries[address.searchParams.get('event')];
  if (summary && address.pathname.endsWith('/summary')) return 'sum_' + summary + '.json';
  return null;
}

async function collect(league, { unavailable = [] } = {}) {
  const calls = [];
  const [game] = espnGames(await json('sb_' + league.id + '.json'),league);
  const collector = footballCollector(league,async (_item,_source,url,decode,parse) => {
    const file = fixtureFor(url);
    calls.push(file);
    return { data:file && !unavailable.includes(file) ? parse(decode(await read(file))) : null };
  });
  return { game, calls, collector, analysis:await collector(game,date,[]) };
}

const club = team => team.name.split('（')[0];
const recent = side => side.recent.map(row =>
  [row.date.slice(5),row.home ? '主' : '客',club(row.opponent),row.scored,row.conceded,row.result]);
const record = side => ['played','wins','draws','losses','goalsFor','goalsAgainst'].map(key => side.record[key]);
const habits = side => ['firstHalf','bothScore','cleanSheet','noGoal','draw'].map(key => side.habits[key]);
const rates = side => ['spread','over'].map(key => ['percent','wins','samples'].map(field => side.international[key][field]));
const meetings = analysis => analysis.meetings.map(row => [row.date,row.home.id,row.away.id,row.homeGoals,row.awayGoals]);

test('切爾西對水晶宮：近五場、主客戰績、進球習慣、盤率、休息及五次對賽', async () => {
  const { analysis,calls,collector,game } = await collect(leagueId('eng.1'));
  const [cry,che] = analysis.sides;
  assert.deepEqual(recent(che),[
    ['11-28','客','諾丁漢森林',2,3,'負'],
    ['11-21','主','里茲聯',1,4,'負'],
    ['11-08','客','桑德蘭',0,1,'負'],
    ['10-31','主','曼聯',2,0,'勝'],
    ['10-25','主','托特納姆熱刺',0,2,'負'],
  ]);
  assert.deepEqual(cry.recent.map(row => [row.date,row.scored,row.conceded,row.result]),[
    ['2026-11-29',2,3,'負'],['2026-11-21',2,3,'負'],['2026-11-08',1,3,'負'],
    ['2026-11-01',0,2,'負'],['2026-10-25',0,2,'負'],
  ]);
  assert.deepEqual(record(che),[6,3,1,2,'2.33','2.00']);
  assert.deepEqual(record(cry),[6,1,1,4,'0.83','2.33']);
  assert.deepEqual(habits(che),[67,58,17,25,8]);
  assert.deepEqual(habits(cry),[83,58,8,42,8]);
  assert.deepEqual(rates(che),[[42,5,12],[67,8,12]]);
  assert.deepEqual(rates(cry),[[25,3,12],[67,8,12]]);
  assert.deepEqual(che.rest,{days:5,week:1});
  assert.deepEqual(cry.rest,{days:4,week:2});
  assert.deepEqual(meetings(analysis),[
    ['2026-01-25','384','363',1,3],['2025-08-17','363','384',0,0],['2025-01-04','384','363',1,1],
    ['2024-09-01','363','384',1,1],['2024-02-13','384','363',1,3],
  ]);
  const summary = footballSummary(await json('sum_che_cry.json'),game.id);
  assert.deepEqual(summary.recent['363']
    .filter(row => row.homeId === '363' && row.awayId === '357').map(row => [row.homeGoals,row.awayGoals]),[[1,4]]);
  assert.equal(summary.recent['384'].toReversed().map(row => {
    const diff = (row.homeGoals - row.awayGoals) * (row.homeId === '384' ? 1 : -1);
    return diff > 0 ? 'W' : diff < 0 ? 'L' : 'D';
  }).join(''),'LWLLD');
  await collector({...game,id:'another'},date,[]);
  for (const file of ['sch_che.json','sch_cry.json','fd_E0.csv','fpl.json']) {
    assert.equal(calls.filter(call => call === file).length,1,file);
  }
  assert.ok(!calls.includes('sg_eng.html'));
});

test('巴塞隆納對馬德里競技：主客戰績、四分之一盤、168 小時窗及含盃賽的對賽', async () => {
  const { analysis } = await collect(leagueId('esp.1'));
  const [atm,bar] = analysis.sides;
  assert.deepEqual(record(bar),[7,6,0,1,'3.86','1.29']);
  assert.deepEqual(record(atm),[8,7,0,1,'2.12','0.88']);
  assert.deepEqual(habits(bar),[100,71,29,0,0]);
  assert.deepEqual(habits(atm),[50,43,50,7,7]);
  assert.deepEqual(rates(bar),[[68,9.5,14],[93,13,14]]);
  assert.deepEqual(rates(atm),[[61,8.5,14],[71,10,14]]);
  assert.deepEqual(bar.rest,{days:4,week:1});
  assert.deepEqual(atm.rest,{days:4,week:1});
  assert.deepEqual(meetings(analysis),[
    ['2026-11-09','1068','83',1,2],['2026-04-15','1068','83',1,2],['2026-04-09','83','1068',0,2],
    ['2026-04-05','1068','83',1,2],['2026-03-04','83','1068',3,0],
  ]);
});

test('五聯賽 CSV 本季所有球隊都有唯一 ESPN ID 和中文隊名', async () => {
  for (const [division,count] of Object.entries({E0:20,SP1:20,I1:20,D1:18,F1:18})) {
    const csv = await read('fd_' + division + '.csv');
    const sourceTeams = new Set(csv.trim().split('\n').slice(1).flatMap(line => line.split(',').slice(3,5)));
    const ids = [...sourceTeams].map(team => csvTeamIds[division][team]);
    assert.equal(sourceTeams.size,count,division);
    assert.equal(new Set(ids).size,count,division);
    for (const id of ids) {
      assert.ok(id);
      assert.match(footballTeam(id).name,/\p{Script=Han}/u);
    }
    const played = footballCsv(csv,division);
    assert.equal(played.length,csv.trim().split('\n').length - 1,division);
  }
  assert.equal(csvTeamIds.E0["Nott'm Forest"],393);
  assert.equal(csvTeamIds.E0['Man United'],360);
  assert.equal(csvTeamIds.SP1['Ath Madrid'],1068);
  assert.equal(csvTeamIds.SP1['La Coruna'],90);
});

test('CSV 保留半場零分，讓球先讀收盤、空值才讀開盤，夏令時間轉台灣日期', () => {
  const header = '\uFEFFDate,Time,HomeTeam,AwayTeam,FTHG,FTAG,HTHG,HTAG,AHCh,AHh\r\n';
  const rows = footballCsv(header + [
    '24/10/2026,17:30,"Chelsea",Tottenham,0,2,0,0,0,0.25',
    '25/10/2026,17:30,Chelsea,Arsenal,3,2,,,,-0.75',
    '01/11/2026,17:30,Chelsea,Fulham,2,1,1,0,x,-0.25',
    '05/11/2026,20:00,Chelsea,Liverpool,,,,,,',
  ].join('\r\n'),'E0');
  assert.deepEqual(rows.map(row => [row.start,row.half,row.spread]),[
    ['2026-10-24T16:30:00.000Z',[0,0],0],['2026-10-25T17:30:00.000Z',null,-0.75],
    ['2026-11-01T17:30:00.000Z',[1,0],null],
  ]);
});

test('傷停保留主來源、日期、停賽和出賽機率，略過租借轉會', async () => {
  const primary = fplInjuries(await json('fpl.json'),date);
  for (const name of ['James','Hato','Gittens','João Pedro','Lacroix']) {
    assert.equal(primary[363].find(row => row.name === name)?.status,'缺陣');
  }
  assert.ok(!primary[363].some(row => /Sánchez|Chalobah|Disasi/.test(row.name)));
  assert.equal(primary[384].find(row => row.name === 'Disasi')?.status,'缺陣');
  assert.deepEqual(primary[384].find(row => row.name === 'Tomiyasu'),
    {name:'Tomiyasu',status:'出賽未定',returnDate:null,chance:25});
  const { analysis } = await collect(leagueId('eng.1'));
  assert.equal(analysis.sides[0].injuries.find(row => row.name === '薩爾').returnDate,'2026-12-02');
  const backup = await collect(leagueId('eng.1'),{ unavailable:['fpl.json'] });
  assert.equal(backup.analysis.sides[0].injuries.find(row => row.name === '薩爾').returnDate,'2026-12-20');
  const bar = sportsgamblerInjuries(await read('sg_esp.html'),'SP1')[83];
  assert.equal(bar.find(row => row.name === 'Fermin Lopez')?.status,'停賽');
  assert.equal(bar.find(row => row.name === 'Frenkie de Jong')?.status,'出賽未定');
});

test('ESPN 不可用時以聯賽 CSV 補近況、休息及跨季對賽', async () => {
  const { analysis,calls } = await collect(leagueId('eng.1'),{
    unavailable:['sch_che.json','sch_cry.json','sum_che_cry.json'],
  });
  assert.deepEqual(record(analysis.sides[1]),[6,3,1,2,'2.33','2.00']);
  assert.deepEqual(analysis.sides[0].rest,{days:4,week:1});
  assert.deepEqual(meetings(analysis),[['2026-01-25','384','363',1,3],['2025-08-17','363','384',0,0]]);
  assert.equal(calls.filter(file => file === 'fd_E0_2526.csv').length,1);
  const spanish = await collect(leagueId('esp.1'),{ unavailable:['sum_bar_atm.json'] });
  assert.deepEqual(meetings(spanish.analysis),[
    ['2026-11-09','1068','83',1,2],['2026-04-05','1068','83',1,2],['2025-12-03','83','1068',3,1],
  ]);
  assert.equal(spanish.calls.filter(file => file === 'fd_SP1_2526.csv').length,1);
});

test('聯賽分數優先用球隊賽程，CSV 補半場與盤口，缺半場不計分母', () => {
  const game = { start:'2026-12-02T19:30Z',home:{id:'363'},away:{id:'384'} };
  const played = { homeId:'363',awayId:'384',homeGoals:2,awayGoals:1,start:'2026-11-23T20:00Z' };
  const csv = [{...played,homeGoals:0,awayGoals:0,half:[1,0],spread:-0.75,total:2.5},
    {...played,homeId:'360',awayId:'363',start:'2026-11-29T20:00Z',half:null,spread:null}];
  const { sides:[away,home] } = footballAnalysis(game,{ schedules:[[played],[played]], csv });
  assert.equal(away.recent[0].result,'負');
  assert.equal(home.habits.firstHalf,100);
  assert.deepEqual(home.international.spread,{percent:50,wins:0.5,samples:1});
  assert.equal(home.international.over.percent,100);
});

test('盤口統計採開球前完賽，分半另外計數並檢查比分不大於全場', () => {
  const game = {start:'2026-12-07T00:00Z',home:{id:'363'},away:{id:'384'}};
  const base = {homeId:'363',awayId:'384',start:'2026-11-29T20:00Z',homeGoals:3,awayGoals:2};
  const schedules = [[base,{...base,id:'43',homeId:'384',awayId:'360',homeGoals:0,awayGoals:0,half:[1,0]},
    {...base,id:'44',homeId:'384',awayId:'366',start:game.start}], [base]];
  const csv = [{...base,half:[2,1]}];
  const [away,home] = footballAnalysis(game,{schedules,csv}).sides.map(row => row.markets);
  assert.deepEqual(away.totals,[0,5]);
  assert.deepEqual(away.margin,[0,1,1,0,0]);
  assert.deepEqual(away.halves,[
    {count:1,result:[0,0,1],mean:['1.00','2.00']},
    {count:1,result:[0,1,0],mean:['1.00','1.00']},
  ]);
  assert.deepEqual(home.frequent,[['3:2',1]]);
});

test('過往分半要求賽事、方向、正規終場與兩半比分一致', () => {
  const row = {id:'42',start:'2026-11-25T20:00Z',homeId:'363',awayId:'384',homeGoals:1,awayGoals:1};
  const header = {id:'42',competitions:[{id:'42',status:{type:{state:'post',name:'STATUS_FULL_TIME'}},competitors:[
    {homeAway:'away',team:{id:'384'},score:'1'},
    {homeAway:'home',team:{id:'363'},score:'1'},
  ]}]};
  const goal = (id,displayValue) => ({team:{id},scoringPlay:true,clock:{displayValue}});
  const payload = {header,keyEvents:[goal('384',"45'+4'"),goal('363',"90'+2'")]};
  assert.deepEqual(footballHistoryHalf(payload,row),[0,1]);
  assert.equal(footballHistoryHalf({...payload,keyEvents:[goal('384',"45'+4'")]},row),null);
  assert.equal(footballHistoryHalf(payload,{...row,homeId:'366'}),null);
});

const historyGame = {start:'2026-12-07T00:00Z',home:footballTeam('363'),away:footballTeam('384')};
const histories = [
  [2,1,1,0,'363'],[2,2,1,0,'363'],[1,2,1,0,'363'],[1,0,0,0,'363'],[0,0,0,0],
  [0,1,0,0,'384'],[2,1,0,1,'384'],[1,1,0,1,'384'],[1,3,0,1,'384'],[1,1,1,4],
].map(([homeGoals,awayGoals,first,second,firstGoal],i) => ({
  id:String(i+1),start:`2026-11-${String(i+1).padStart(2,'0')}T20:00Z`, ...(i % 2 ?
    {awayId:'363',homeId:'384',awayGoals:homeGoals,homeGoals:awayGoals,half:[second,first]} :
    {homeId:'363',awayId:'384',homeGoals,awayGoals,half:[first,second]}),firstGoal,
}));
const historyTitles = ['兩隊是否都進球','半／全場','第1球','進球數對照','失球數對照','總進球數','得分較高半場','單雙','上半場單雙'];

test('新增盤口以本隊視角計算，分半與第1球各用驗證後的樣本', () => {
  const future = {...histories[0],id:'future',start:historyGame.start};
  const schedules = [histories,[...histories,histories[0],future]];
  const [away,home] = footballAnalysis(historyGame,{schedules}).sides.map(side => side.markets.history);
  const check = (key,count,values) => assert.deepEqual(home[key],{count,values},key);
  check('bothScore',10,[7]);
  check('bothHome',5,[4]);
  check('bothAway',5,[3]);
  check('halfFull',9,[1,1,1,1,1,1,1,1,1]);
  check('firstGoal',9,[4,4,1]);
  check('teamGoals',10,[0,0,1,1,1,1,1,2,2,2]);
  check('totalGoals',10,[1,2,2,3,2]);
  check('highHalf',9,[0,7,2]);
  check('highTeamHalf',9,[1,4,4]);
  check('oddEven',10,[5,5]);
  check('teamOddEven',10,[5,5]);
  check('halfOddEven',9,[6,3]);
  assert.deepEqual(away.bothHome,home.bothAway);
  assert.deepEqual(away.highHalf,home.highHalf);
  assert.deepEqual(away.teamGoals.values,[0,0,1,1,1,1,1,2,2,3]);
  const previous = {sides:[{markets:{history:away}},{markets:{history:home}}]};
  const outage = footballAnalysis(historyGame,{schedules:[null,[]],previous});
  assert.deepEqual(outage.sides.map(side => side.markets.history),[away,home]);
  const next = footballAnalysis({...historyGame,start:'2027-08-20T20:00Z'},{schedules:[[],[]],previous});
  assert.equal(next.sides[1].markets.history.firstGoal.count,0);
  const locked = footballAnalysis(historyGame,{schedules,includeMarketHistory:false});
  assert.ok(locked.sides.every(side => !side.markets.history));
});

test('同年度上半年前一季場次不納入新盤口的本季分母', () => {
  const spring = {...histories[0],id:'spring',start:'2026-05-23T08:30Z'};
  const schedules = [[],[...histories,spring]];
  const {markets} = footballAnalysis(historyGame,{schedules}).sides[1];
  assert.equal(markets.totals.length,11);
  assert.equal(markets.history.totalGoals.count,10);
  assert.equal(markets.history.halfFull.count,9);
  assert.equal(markets.history.firstGoal.count,9);
});

test('第1球依半場與事件秒數排序，計入補時及烏龍球，排除延長與點球', () => {
  const row = {id:'42',start:'2026-11-25T20:00Z',homeId:'363',awayId:'384',homeGoals:1,awayGoals:1};
  const event = (id,period,value,displayValue,more) =>
    ({team:{id},period:{number:period},clock:{value,displayValue},scoringPlay:true,...more});
  const competition = {
    status:{period:5,type:{state:'post',name:'STATUS_FULL_PEN'}},
    competitors:[
      {homeAway:'home',team:{id:'363'},score:'2',linescores:[0,1,1,0,5].map(value => ({value}))},
      {homeAway:'away',team:{id:'384'},score:'2',linescores:[1,0,1,0,4].map(value => ({value}))},
    ],
  };
  const keyEvents = [
    event('363',5,7200,"120'",{shootout:true}),
    event('384',4,6840,"114'"),
    event('363',3,5940,"99'"),
    event('363',2,2760,"46'"),
    event('363',1,2940,"45'+4'",{ownGoal:true,athletesInvolved:[{team:{id:'363'}}]}),
    event('363',1,720,"12'",{type:{type:'goal-disallowed'}}),
  ];
  const payload = {header:{id:'42',competitions:[competition]},keyEvents};
  assert.deepEqual(footballHistoryMatch(payload,row),{half:[0,1],firstGoal:'384'});
  assert.deepEqual(footballHistoryMatch({...payload,keyEvents:keyEvents.slice(0,4)},row),{half:[0,1]});
  assert.equal(footballHistoryMatch(payload,{...row,awayGoals:2}),null);
  const regular = {status:{type:{state:'post',name:'STATUS_FULL_TIME'}},competitors:competition.competitors.map(side =>
    ({...side,score:'1',linescores:undefined}))};
  const stoppage = [keyEvents[3],{...keyEvents[4],clock:{value:2940,displayValue:"49'"}}];
  assert.deepEqual(footballHistoryMatch({header:{id:'42',competitions:[regular]},keyEvents:stoppage},row),
    {half:[0,1],firstGoal:'384'});
});

test('逐場明細每聯賽每輪有上限，跨輪共用已存資料，請求失敗後分批重試', async () => {
  const now = Date.parse('2026-12-06T00:00Z');
  const saved = {};
  const events = Array.from({length:footballHistoryLimit + 2},(_,i) => {
    const id = String(i+1);
    const start = `2026-11-${id.padStart(2,'0')}T20:00Z`;
    return {id,date:start,competitions:[{
      status:{type:{state:'post',name:'STATUS_FULL_TIME'}},
      competitors:[
        {homeAway:'home',team:{id:'363'},score:'1'},
        {homeAway:'away',team:{id:'384'},score:'1'},
      ],
    }]};
  });
  const attempts = [];
  const fetch = async (_item,_source,url,_decode,parse) => {
    const id = /event=(\d+)$/.exec(url)?.[1];
    if (!id) return {data:url.includes('/schedule') ? parse({requestedSeason:{year:2026},events}) : null};
    assert.notEqual(_item,'',url);
    attempts.push(id);
    if (attempts.length === 1) return {data:null};
    return {data:parse({header:{id,competitions:events[Number(id)-1].competitions},
      keyEvents:['363','384'].map((team,i) => ({scoringPlay:true,team:{id:team},clock:{value:100 + i}}))})};
  };
  const run = time => footballCollector(leagueId('aus.1'),fetch,undefined,undefined,undefined,() => saved)
    .prefetchHistory([historyGame],time);
  await run(now);
  assert.equal(attempts.length,footballHistoryLimit);
  assert.equal(new Set(attempts).size,footballHistoryLimit);
  assert.equal(saved['aus.1/' + attempts[0]].retryAfter,now + 6*3600000);
  assert.equal(saved['aus.1/' + attempts[1]].firstGoal,'363');
  await run(now + 3600000);
  assert.equal(attempts.length,events.length);
  assert.equal(new Set(attempts).size,events.length);
  await run(now + 7*3600000);
  assert.equal(attempts.at(-1),attempts[0]);
  assert.equal(saved['aus.1/' + attempts[0]].firstGoal,'363');
  await run(now + 8*3600000);
  assert.equal(attempts.length,events.length + 1);
});

test('匯入快照保留與該場配對的全場隊伍大小盤及真實門檻', () => {
  const game = {...historyGame,espnId:'42'};
  const teams = {away:'水晶宮',home:'切爾西'};
  const raw = ['切爾西 大小 1', '客隊大小 1.5', '[上半場]切爾西 大小 0.5','角球數大小 9.5'].map(name => ({
    name,istradable:true,selections:['大','小'].map(name => ({name,currentpriceup:8,currentpricedown:10})),
  }));
  const markets = snapshotMarkets({total:2.5,totalPrice:{over:1.8,under:1.8}},raw,teams);
  const odds = previewFootballOdds(game,{'42':{source:LOTTERY,eventId:'42',lotteryEventId:'1092',kickoffUTC:game.start,
    matchedHomeId:game.home.id,matchedAwayId:game.away.id,capturedAt:'2026-12-06T18:00Z',officialTeams:teams,markets}},
  Date.parse('2026-12-06T20:00Z'));
  assert.deepEqual(odds.markets,[{play:'主隊大小',threshold:1},{play:'客隊大小',threshold:1.5}]);
  assert.equal(format.footballTeamTotalLine({play:'主隊大小 1.5',threshold:2},{}),null);
});

test('先發陣型採對應隊伍，兩種資料保留既有先發介面', () => {
  const game = { espnId:'42',fotmobPath:'/match#100',away:{id:'384'},home:{id:'363'} };
  const players = Array.from({length:11},(_,i) => '球員 ' + (i+1));
  const rosters = [game.home,game.away].map((team,i) => ({
    team, formation:i ? '4-2-3-1' : '4-3-3', roster:players.map(displayName => ({starter:true,athlete:{displayName}})),
  }));
  const data = {header:{id:'42'},rosters};
  assert.deepEqual(espnSummary(data,game,'lineup'),[players,players]);
  assert.deepEqual(espnSummary(data,game,'lineup',{includeFormations:true}).formations,['4-2-3-1','4-3-3']);
  const side = { formation:'3-5-2', starters:players.map(name => ({name})) };
  const fotmob = {general:{matchId:100},content:{lineup:{lineupType:'standard',awayTeam:side,homeTeam:side}}};
  assert.deepEqual(fotmobSummary(fotmob,game,'lineup',{includeFormations:true}).formations,['3-5-2','3-5-2']);
});

test('足球盤口獨立顯示、保留四分之一線、只用國際盤判半過、大小用球且省略時間', () => {
  const game = {status:'live',score:[1,2],away:{name:'客隊'},home:{name:'主隊'},odds:{
    taiwan:{spread:-0.75,total:2.75,updatedAt:'2026-12-02T00:00Z'},
    international:{spread:-1.25,total:3.25},
  }};
  assert.deepEqual(format.lineProgress(game,{football:true}),[
    '運彩 主隊 -0.75｜大小 2.75',
    '國際 主隊 -1.25（目前客隊半過）｜大小 3.25｜目前 3 球',
  ]);
  assert.match(format.lineProgress({...game,odds:{international:game.odds.international}},{football:true})[0], /^國際 /);
  assert.deepEqual(format.lineProgress({...game,odds:null},{football:true}),[]);
});

test('各場國際盤依實際盤線計算，每種盤各滿十場才有百分比，走盤不計', () => {
  const { home, away } = {home:{id:'363'},away:{id:'384'}};
  const game = {home,away,start:'2026-12-02T19:30Z'};
  const rows = [];
  for (const i of [1,2,3,4,5,6,7,8,9,10,11]) {
    const match = {...game,away:{id:String(400+i)},id:String(i),status:'final',start:`2026-11-${String(i).padStart(2,'0')}T19:30Z`,score:[1,2],
      odds:{taiwan:{spread:i === 1 ? -1 : -0.75,total:i >= 8 ? null : 3.25}}};
    archiveFootballLine(rows,match,'eng.1');
    archiveFootballLine(rows,match,'eng.1');
  }
  assert.equal(rows.length,11);
  const rates = internationalArchive => footballAnalysis(game,{ schedules:[null,null],internationalArchive }).sides[1].international;
  assert.equal(footballAnalysis(game,{schedules:[null,null],archived:rows}).sides[1].taiwan,undefined);
  assert.deepEqual(rates(rows.slice(0,10)),{spread:{accumulating:true},over:{accumulating:true}});
  assert.deepEqual(rates(rows),{spread:{percent:50,wins:5,samples:10},over:{accumulating:true}});
});

test('建置以台灣日期收集明天的賽事，到開賽凍結，完賽保存運彩盤並去重', async t => {
  const messages = [];
  t.mock.method(console,'log',message => messages.push(message));
  const root = await mkdtemp(join(tmpdir(),'football-pregame-'));
  const dataDir = join(root,'data');
  const baselineDir = join(root,'baseline');
  const scheduled = await json('sb_eng.1.json');
  let status = {name:'STATUS_SCHEDULED',state:'pre'};
  let unavailable = false;
  const calls = [];
  const fetcher = async url => {
    calls.push(url);
    const address = new URL(url);
    if (address.pathname.endsWith('/scoreboard')) {
      if (!address.pathname.includes('/eng.1/') || address.searchParams.get('dates') !== '20261202') {
        return Response.json({events:[]});
      }
      const payload = structuredClone(scheduled);
      const match = payload.events[0].competitions[0];
      match.status.type = status;
      if (status.state === 'post') {
        for (const side of match.competitors) side.score = side.homeAway === 'home' ? '2' : '1';
      }
      return Response.json(payload);
    }
    const file = fixtureFor(url);
    if (file && !unavailable && !file.includes('SP1')) return new Response(await read(file));
    return new Response(null,{status:503});
  };
  const run = now => build({dataDir,fetcher,interval:0,now:new Date(now)});
  const game = today => today.leagues.find(row => row.id === 'eng.1').games[0];
  try {
    unavailable = true;
    const missing = await run('2026-12-02T07:30:00Z');
    await verify(dataDir);
    const absent = game(missing.today).pregame.football;
    assert.equal(absent.meetings,null);
    assert.equal(absent.xg,null);
    for (const side of absent.sides) {
      for (const field of ['recent','record','rest','habits','international','injuries']) assert.equal(side[field],null);
    }
    assert.equal(calls.filter(url => url.endsWith('/2627/E0.csv')).length,1);
    assert.equal(calls.filter(url => url.includes('/teams/363/schedule')).length,1);
    calls.length = 0;
    unavailable = false;
    const first = await run('2026-12-02T08:00:00Z');
    const captured = game(first.today);
    assert.equal(captured.pregame.locked,false);
    assert.equal(captured.pregame.football.sides[1].record.played,6);
    assert.match(messages.join('\n'),/足球傷停球員缺少中文名 1 人[\s\S]*切爾西・Unmapped Prospect/);
    assert.equal(captured.pregame.football.sides[1].injuries.find(row => row.name === '里斯·詹姆斯')?.status,'缺陣');
    assert.equal(captured.pregame.football.sides[1].injuries.find(row => row.name === 'Unmapped Prospect')?.status,'缺陣');
    assert.doesNotMatch(JSON.stringify([first.today,first.report]),/足球傷停球員缺少中文名/);
    assert.equal(calls.filter(url => url.endsWith('/2627/E0.csv')).length,1);
    const todayFile = join(dataDir,'today.json');
    const injected = JSON.parse(await readFile(todayFile,'utf8'));
    game(injected).odds = { taiwan:{spread:-0.75,total:2.5}, international:{spread:1.5,total:4.5} };
    await writeFile(todayFile,JSON.stringify(injected));
    calls.length = 0;
    unavailable = true;
    const kickoff = await run(captured.start);
    assert.equal(game(kickoff.today).pregame.locked,true);
    assert.deepEqual(game(kickoff.today).pregame.football,captured.pregame.football);
    assert.ok(!calls.some(url => fixtureFor(url)));
    status = {name:'STATUS_FULL_TIME',state:'post'};
    const final = await run('2026-12-02T21:30:00Z');
    assert.equal(game(final.today).status,'final');
    assert.deepEqual(game(final.today).pregame.football,captured.pregame.football);
    const archive = join('football-lines','2026.json');
    const saved = await readFile(join(dataDir,archive),'utf8');
    assert.deepEqual(JSON.parse(saved).games.map(row => [row.id,row.spread,row.total,row.homeGoals,row.awayGoals]),
      [['401879222',-0.75,2.5,2,1]]);
    await run('2026-12-02T22:00:00Z');
    await verify(dataDir);
    assert.equal(await readFile(join(dataDir,archive),'utf8'),saved);
    await cp(dataDir,baselineDir,{recursive:true});
    await rm(join(baselineDir,archive));
    assert.equal(await commitPlan({dataDir,baselineDir}),'full');
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

test('快速查看在三種賽事狀態都能顯示盤口統計與既有資料，往績預設收合', async () => {
  const asset = file => readFile(new URL('../assets/' + file,import.meta.url),'utf8');
  const [appCode,formatCode,detailCode] = await Promise.all(['app.js','format.js','detail.js'].map(asset));
  const context = {
    URL,URLSearchParams,location:{search:'?day=today',href:'https://example.test/'},
    document:{currentScript:{dataset:{}},querySelector:() => null,getElementById:() => null},
    matchMedia:() => ({}),
  };
  runInNewContext(formatCode,context);
  runInNewContext(detailCode,context);
  runInNewContext(appCode.slice(0,appCode.lastIndexOf('\n  applyTheme();')) +
    '\n globalThis.renderPeek = peekHtml; globalThis.renderMarkets = footballMarketData; globalThis.setRates = value => { coverRates = value; };\n})();',context);
  const league = leagueId('eng.1');
  const {game,analysis} = await collect(league);
  const fixture = {...game,pregame:{football:analysis,lineup:null},odds:{taiwan:{spread:-0.75,total:2.5}}};
  context.setRates({football:{leagues:{[league.id]:{teams:{
    [game.home.id]:{spread:{all:{wins:8,losses:3,pushes:1,percent:73}}},
  }}}}});
  const peek = (game,status,score) => context.renderPeek({...game,status,score},league);
  const block = (game,status,score) => peek(game,status,score)
    .match(/<details class="football-pregame"[\s\S]+(?=<\/div>\s*$)/)?.[0];
  for (const status of ['scheduled','live','final']) {
    assert.doesNotMatch(peek(fixture,status,null),/gd-source|資料來源|ESPN|更新於/);
    const html = block(fixture,status,status === 'scheduled' ? null : [1,2]);
    assert.ok(html);
    assert.deepEqual([...html.matchAll(/<h3>([^<]+)<\/h3>|<summary>(對賽往績)<\/summary>/g)].map(match => match[1] ?? match[2]),
      ['盤口對照','全場總進球','正確比分對照','上半場','下半場',...historyTitles,
        '角球','先發和傷兵','近 5 場','主客場戰績與場均進失球','休息天數','進球習慣','對賽往績']);
    assert.match(html,/<a href="#corners-\d+">角球<\/a>/);
    const scores = html.match(/<th scope="row">常見比分（進：失）<\/th><td>(.*?)<\/td><td>(.*?)<\/td>/);
    assert.ok(scores);
    for (const cell of scores.slice(1)) {
      assert.doesNotMatch(cell, /[、,，]/);
      const lines = cell.split('<br>');
      assert.ok(lines.length > 1);
      for (const line of lines) assert.match(line, /^\d+:\d+　\d+ 場$/u);
    }
    assert.match(html,/<details class="fp-history"[^>]+>\s*<summary>對賽往績/);
    assert.doesNotMatch(html,/<details class="fp-history"[^>]*\bopen\b/);
    assert.doesNotMatch(html,/ESPN|football-data|FPL|sportsgambler|來源|更新於|資料時間/i);
    assert.doesNotMatch(html,/先發尚未公布/);
    assert.doesNotMatch(html,/國際 尚無資料/);
    assert.doesNotMatch(html,/運彩（參考）・讓球過盤率|本場門檻/);
    assert.doesNotMatch(html,/亞盤過盤率（本季）/);
    assert.doesNotMatch(html,/大球開出率|大 2\.5 開出率/);
    assert.match(html,/11\/28・客・諾丁漢森林 2–3 負/);
    assert.match(html,/冨安健洋（出賽未定，出賽機率 25%）/);
    assert.match(html,/切爾西 -0\.75｜大小 2\.5/);
    assert.doesNotMatch(html,/目前半過|目前 3 球|｜開大/);
  }
  assert.doesNotMatch(block({...fixture,odds:null},'scheduled',null),/盤口對照/);
  const lineup = {value:[['客隊球員'],['主隊球員']],formations:['3-5-2','4-2-3-1']};
  const withLineup = block({...fixture,pregame:{...fixture.pregame,lineup}},'scheduled',null);
  assert.match(withLineup,/先發・4-2-3-1/);
  assert.doesNotMatch(withLineup,/先發尚未公布/);
  const values = { season:{played:12,xg:1.32,xga:1.59}, venue:{played:6,xg:1.51,xga:1.49},
    recent:{played:5,xg:1.19,xga:1.7} };
  const withXg = xg => block({...fixture,pregame:{...fixture.pregame,football:{...analysis,xg}}},'scheduled',null);
  const html = withXg([null,values]);
  assert.match(html,/預期進球（xG）[\s\S]*對賽往績/);
  const chips = [...html.matchAll(/<span class="stat-label">([^<]+)<\/span><strong class="stat-value">([^<]+)<\/strong>/g)]
    .map(([,label,value]) => [label,value]);
  for (const [index,expected] of [["本季",["12 場","1.32","1.59"]],["主場",["6 場","1.51","1.49"]],["近",["5 場","1.19","1.70"]]].entries()) {
    const [scope,values] = expected;
    assert.ok(html.includes(`<span class="stat-scope">${scope}</span>`));
    const metrics = chips.filter(([label]) => ["場均預期進球","場均預期失球"].includes(label));
    assert.deepEqual(metrics.slice(index*2,index*2+2), [["場均預期進球",values[1]],["場均預期失球",values[2]]]);
    assert.ok(chips.some(([label,value]) => label === "場次" && value === values[0]));
  }
  const seasonOnly = withXg([{season:values.season,venue:{...values.venue,played:2},
    recent:{...values.recent,xg:0}},null]).match(/<h3>預期進球（xG）<\/h3>[\s\S]*?<\/section>/)[0];
  assert.match(seasonOnly,/本季/);
  assert.match(seasonOnly,/客場 累積中/);
  assert.doesNotMatch(seasonOnly,/近 5 場|\b0\.00\b|來源|更新於/);
  assert.doesNotMatch(withXg(null),/預期進球/);
  const sections = schedules => {
    const {sides} = footballAnalysis(historyGame,{schedules});
    const html = context.renderMarkets(sides,['水晶宮','切爾西'])
      .split('<div class="football-market-history">')[1];
    return new Map([...html.matchAll(/<section><h3>([^<]+)<\/h3>([\s\S]*?)<\/section>/g)].map(([,title,body]) => [title,body]));
  };
  const enough = sections([histories,histories]);
  const short = sections([histories.slice(0,4),histories.slice(0,4)]);
  assert.deepEqual([...enough.keys()],historyTitles);
  for (const title of historyTitles) {
    assert.deepEqual([...enough.get(title).matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(([,name]) => name),
      ['歷史紀錄','水晶宮','切爾西']);
    assert.doesNotMatch(enough.get(title),/累積中|ESPN|football-data|365scores|資料來源|贏錢|獲利|優勢|穩賺|必勝/i);
    assert.match(short.get(title),/<td>累積中<\/td><td>累積中<\/td>/);
  }
  assert.match(enough.get('兩隊是否都進球'),/70%<br>7／10 場/);
  assert.match(enough.get('第1球'),/44%<br>4／9 場/);
  assert.match(enough.get('進球數對照'),/1\.5 球<\/th><td>3／0／7<\/td><td>3／0／7<\/td>/);
  assert.doesNotMatch(enough.get('失球數對照'),/本場門檻/);
  const pending = context.renderMarkets([],['水晶宮','切爾西'],true);
  for (const title of historyTitles) assert.ok(pending.includes(`<h3>${title}</h3>`),title);
  assert.match(pending,/<td>累積中<\/td><td>累積中<\/td>/);
  assert.equal(context.renderMarkets([],['水晶宮','切爾西']),'');
});
