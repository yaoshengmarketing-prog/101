import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {browserAvailable} from './nba-post-card-html.mjs';
import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {commitPlan} from './build-phase1.mjs';
import {pregameDirectory, writePregameData, verifyPregameData} from './pregame-data.mjs';
import {historicalLine, observedLines, settleQuarter, venueMarkets} from './pregame-markets.mjs';
import '../assets/pregame.js';
import format from '../assets/format.js';
globalThis.Phase1Format = format;

const now = new Date('2026-12-04T17:00:00Z');
const kickoff = '2026-12-04T16:00:00Z';
const home = {id:'12',key:'host',name:'甲隊'};
const away = {id:'23',key:'visitor',name:'乙隊'};
const football = {id:'100',home,away,start:kickoff,score:[0,7],status:'final',pregame:{locked:true}};
const hoops = {id:'200',home:{id:'12',key:'BOS',name:'波士頓'},away:{id:'23',key:'NYK',name:'紐約'},
  start:kickoff,status:'final',score:[99,125],pregame:{locked:true,sides:[
    {injuries:{value:[{name:'Known Player',status:'缺陣'},{name:'Already 中文',id:'13',status:'出賽待定'}]}},
    {injuries:{value:[{id:'91',status:'缺陣'},{name:'Unmapped Rookie',status:'出賽待定'},{id:'92',status:'缺陣'}]}}
  ]}};
const nbaTeam = {id:'nba',sport:'nba',games:[hoops]};
const footballLeague = {id:'ita.1',sport:'football',games:[football]};
const noMatch = {id:'fotmob-40',home,away,start:'2026-12-05T16:00:00Z',status:'scheduled',timeValid:false};
const today = {date:'2026-12-05',leagues:[footballLeague,nbaTeam,{id:'jpn.1',sport:'football',games:[noMatch]}]};
const nbaScores = [
  {id:'198',start:'2026-12-01T20:00:00Z',away:'NYK',home:'BOS',score:[107,112]},
  {id:'199',start:'2026-12-03T20:00:00Z',away:'NYK',home:'BOS',score:[91,92]},
  {id:'200',start:kickoff,away:'NYK',home:'BOS',score:[99,125]},
];
const otherGame = (start,endedAt) => ({start,endedAt,teams:['LAL','LAC'],
  periods:[[25,25,25,25],[26,25,25,25]],totals:[[100,50,50],[101,51,50]]});
const tipRows = {
  '198':{start:nbaScores[0].start,day:'2026-12-02',teams:['NYK','BOS'],
    periods:[[25,25,25,25,7],[15,35,25,25,12]],totals:[[107,50,50],[112,50,50]],race:[0,0,1],teamShots:[true,false]},
  '199':{start:nbaScores[1].start,day:'2026-12-04',teams:['NYK','BOS'],
    periods:[[21,21,23,26],[22,22,23,25]],totals:[[91,42,49],[92,44,48]],race:[null,1,1],teamShots:[false,false]},
  '197':otherGame('2026-12-04T13:00Z','2026-12-04T15:30Z'),
  '196':otherGame('2026-12-04T14:00Z','2026-12-04T16:10Z'),
  '201':otherGame('2026-12-04T16:02Z','2026-12-04T16:50Z'),
};
const gameHistory = {
  'ita.1/83':{teams:['12','23'],score:[3,1],half:[1,1],firstGoal:'12',start:'2026-11-30T16:00:00Z'},
  'ita.1/84':{teams:['23','99112233'],names:['假隊名','產地隊名'],score:[2,1],half:[1,0],start:'2026-12-01T18:00:00Z'},
  'ita.1/85':{teams:['12','44'],names:['同場對照','歷史隊名'],score:[0,0],half:[0,0],start:'2026-12-04T13:00:00Z',endedAt:'2026-12-04T15:00:00Z'},
  'ita.1/86':{teams:['12','55'],names:['甲隊','時間測試對手'],score:[0,6],half:[0,3],start:'2026-12-04T14:00:00Z',endedAt:'2026-12-04T16:10:00Z'},
  'ita.1/87':{teams:['99','12'],score:[5,1],half:[2,0],start:'2026-12-04T14:10:00Z'},
  'ita.1/100':{teams:['12','23'],score:[7,0],half:[2,0],start:kickoff},
  'ita.1/101':{teams:['12','23'],score:[1,7],half:[1,0],start:'2026-12-05T14:30:00Z'},
};
const raw = {
  'today.json':today,'status.json':{date:today.date,attemptedAt:now.toISOString()},
  'daily/2026-12-04.json':{date:'2026-12-04',snapshotAt:'2026-12-04T13:00Z',leagues:[{
    ...footballLeague,standings:{value:[{team:home,rank:1,played:1,points:3},{team:away,rank:2,played:1,points:0}]},
    games:[{...football,status:'scheduled',pregame:{football:{sides:[
      {injuries:[{name:'Football Rookie',status:'缺陣'},{name:'既有中文',status:'停賽'}]},null
    ]}}}]
  }]},
  'football-history/2026.json':gameHistory,
  'football-lines/2026.json':{games:[{id:'83',league:'ita.1',start:gameHistory['ita.1/83'].start,
    homeId:'12',awayId:'23',homeGoals:3,awayGoals:1,spread:-1,threeWay:true,total:2.5}]},
  'odds-history/ita.1-2026.json':{games:[{id:football.id,home:'host',away:'visitor',start:kickoff,
    international:{close:{spread:-0.25,total:2.75,spreadPrice:{home:2,away:2}}}}]},
  'odds-history/nba-2026.json':{games:[{id:hoops.id,home:'BOS',away:'NYK',start:kickoff,
    taiwan:{open:{total:205.5,totalPrice:{over:1.75,under:1.85}},close:{spread:-1,total:205.5,totalPrice:{over:1.75,under:1.85}}},
    international:{open:{total:204.5},close:{spread:1,total:206.5,totalPrice:{over:1.88,under:1.9}}}},
    {id:'198',home:'BOS',away:'NYK',start:nbaScores[0].start,score:nbaScores[0].score,
      taiwan:{close:{spread:5,total:250}},international:{close:{spread:-2.5,total:210}}}]},
  'cover-rates/nba-games.json':{season:'2026-27',games:nbaScores},
  'nba-tipoff/2026.json':{players:{'90':'Known Player','91':'Indexed Rookie'},games:tipRows},
  'nba-tipoff/player-names.json':{'90':'已對照球員','13':'編號已有譯名'},
  'team-names.json':{football:{'12':{taiwan:'甲隊'},'23':{taiwan:'乙隊'}},nba:{BOS:{taiwan:'波士頓'},NYK:{taiwan:'紐約'},LAL:{taiwan:'湖人'},LAC:{taiwan:'快艇'}}},
};
const load = async (root,id) => JSON.parse(await readFile(join(root,'pregame-analysis',id+'.json'),'utf8'));
const forbiddenPage = /尚未收錄|進行中|(?<!主隊|客隊)贏(?![12]球|3球以上|(?:1–5|6–9|10–14)分|15分以上)|(?<=主隊|客隊)贏(?! \d+ 場（\d+%）)|獲利|必勝|推薦|建議|走地|滾球|波膽|正確比分|場均積分|半場積分榜|本場重點|收錄進度|高於平均|低於平均|淨球差|終場分差|閱讀說明|(?:ESPN|FotMob|Flashscore|Pinnacle|DraftKings|Betby|Steamwatch|SUPER)\b/i;
const lineSourceLabels = /用賽前最後盤口|用較早盤口|(?:資料|盤口|用線)來源/;
const words = html => html.replace(/<[^>]+>/g,'');
const section = (html,id) => html.match(new RegExp('<section[^>]*data-pregame-section="'+id+'"[^>]*>[\\s\\S]*?</section>'))?.[0] ?? '';
const summary = (html,id) => section(html,id).split('<details')[0];
const sectionIds = html => [...html.matchAll(/data-pregame-section="([^"]+)"/g)].map(([,id]) => id);
const render = (...args) => globalThis.Phase1Pregame.render(...args);
const marginTable = html => html.match(/<div class="pa-score-margin">.*?<\/div>/)?.[0] ?? '';

async function writeInputs(t) {
  const root = await mkdtemp(join(tmpdir(),'phase1-pregame-layout-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  for (const [file,data] of Object.entries(raw)) {
    await mkdir(join(root,file,'..'),{recursive:true});
    await writeFile(join(root,file),JSON.stringify(data));
  }
  return root;
}

test('足球與 NBA 使用已完賽、同季同場地的賽事和賽前積分榜',async t => {
  const root = await writeInputs(t);
  const log = t.mock.method(console,'log',() => {});
  assert.equal(await writePregameData(root,now),3);
  const messages = log.mock.calls.map(call => call.arguments[0]).join('\n');
  assert.match(messages,/足球傷停球員缺少中文名 1 人\n乙隊・Football Rookie/);
  assert.match(messages,/NBA 傷兵缺少中文名 3 人/);
  assert.match(messages,/波士頓・Indexed Rookie（編號 91）/);
  assert.match(messages,/波士頓・Unmapped Rookie/);
  assert.match(messages,/波士頓・姓名尚未提供（編號 92）/);
  assert.doesNotMatch(messages,/Known Player|既有中文/);
  assert.equal(await writePregameData(root,now),0);
  const soccer = await load(root,'100');
  assert.deepEqual([soccer.schema,soccer.teams,soccer.names],[4,['23','12'],['乙隊','甲隊']]);
  assert.deepEqual(soccer.sides[0].games.map(row => row.id),['84','83']);
  assert.deepEqual(soccer.sides[0].injuries.rows.map(row => row.name),['Football Rookie','既有中文']);
  assert.deepEqual(soccer.sides[1].games.map(row => row.id),['85','83']);
  assert.deepEqual(soccer.sides[0].standings,{rank:2,points:0,n:1,teams:2});
  const html = render(football,footballLeague,soccer);
  assert.match(html,/soccer\/500\/23\.png/);
  assert.match(words(html),/第2名／2隊積分 0・已賽 1 場/);
  assert.deepEqual(soccer.baseline.result,{n:3,counts:[2,1,0]});
  assert.match(section(html,'moneyline'),/<p>義甲 本季 <span class="pa-muted">累積中<\/span><\/p>/);
  assert.deepEqual(soccer.sides[1].venue.transition,{n:2,counts:[0,0,0,1,1,0,0,0,0]});
  assert.deepEqual(soccer.sides[1].venue.periods.full.both,{n:2,counts:[1,1]});
  assert.equal(soccer.sides[1].venueMarkets.games,2);
  const nba = await load(root,'200');
  assert.deepEqual(nba.teams,['NYK','BOS']);
  assert.deepEqual(nba.sides[0].games.map(row => row.id),['198']);
  assert.deepEqual(nba.sides[0].injuries.rows.map(row => row.name),['已對照球員','編號已有譯名']);
  assert.deepEqual(nba.sides[1].injuries.rows.map(row => row.name),['Indexed Rookie','Unmapped Rookie','姓名尚未提供']);
  assert.deepEqual(nba.sides[0].venue.periods.final.result,{n:1,counts:[0,0,1]});
  assert.deepEqual(nba.sides[1].venue.periods.final.result,{n:1,counts:[1,0,0]});
  assert.deepEqual(nba.sides[1].venueMarkets.total,{n:1,counts:[1,0,0,0,0]});
  assert.deepEqual(nba.sides[1].venueMarkets.spread.favorite,{n:1,counts:[1,0,0,0,0]});
  assert.deepEqual(nba.sides[0].venueMarkets.spread.underdog,{n:1,counts:[0,0,0,0,1]});
  assert.deepEqual(nba.sides[0].venue.highest,{n:1,counts:[0,1,0,0,0]});
  assert.deepEqual(nba.sides[0].nba.opening.races[2],{x:0,y:1,missing:0});
  assert.deepEqual(nba.baseline,{n:2,total:210,result:{n:2,counts:[2,0,0]}});
  assert.equal((await load(root,noMatch.id)).sides[0].games.length,0);
  await verifyPregameData(root,today);
  assert.equal(await commitPlan({dataDir:root,baselineDir:join(root,'baseline'),now}),'full');
  await rm(join(root,'pregame-analysis','100.json'));
  const warnings = t.mock.method(console,'warn',() => {});
  await verifyPregameData(root,today);
  assert.ok(warnings.mock.calls.some(call => /缺少 100/.test(call.arguments[0])),'缺檔應警告而不擋更新');
});

test('W1 歐冠與歐霸同場地不足五場，在同一張三欄表補跨賽事近況',async t => {
  const root = await writeInputs(t);
  const rows = (html,id,heading) => {
    const block = summary(html,id);
    const tables = [...block.matchAll(/<table class="pa-table pa-compare">([\s\S]*?)<\/table>/g)];
    assert.equal(tables.length,1);
    assert.doesNotMatch(block,/<ul class="pa-facts">/);
    const [,table] = tables[0];
    assert.match(words(table.split('<tbody>')[0]),/乙隊 客場(?:・\d+場)?項目甲隊 主場(?:・\d+場)?/);
    assert.match(table,/<th class="pa-compare-heading" scope="rowgroup" colspan="3">/);
    const bodies = [...table.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)].map(([,body]) =>
      [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([,row]) =>
        [...row.matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/g)].map(([,cell]) => words(cell))));
    assert.equal(bodies.length,2);
    assert.deepEqual(bodies[1][0],[heading]);
    return [bodies[0],bodies[1].slice(1)];
  };
  const history = {};
  for (let i = 0; i < 9; i++) {
    history['ita.1/'+(102+i)] = {teams:i%2 ? ['23','12'] : ['12','23'],
      score:i%2 ? [0,2] : [3,1],start:'2026-11-'+String(12+i)+'T16:00Z'};
  }
  for (const id of ['uefa.champions','uefa.europa']) {
    const euro = {...footballLeague,id,games:[football]};
    await writeFile(join(root,'today.json'),JSON.stringify({...today,leagues:[euro,nbaTeam]}));
    await writeFile(join(root,'football-history','2026.json'),JSON.stringify({...history,[id+'/83']:gameHistory['ita.1/83']}));
    await writePregameData(root,now);
    const data = await load(root,'100');
    const html = render(football,euro,data);
    const venue = [['累積中',id === 'uefa.champions' ? '本季歐冠同場地' : '本季歐霸同場地','累積中']];
    const heading = '所有賽事近10場';
    assert.deepEqual(rows(html,'moneyline',heading),[venue,[['0勝0和10負','戰績','10勝0和0負']]]);
    assert.deepEqual(rows(html,'total',heading),[venue,[['3.20','場均總進球','3.20']]]);
    assert.deepEqual(rows(html,'team-score',heading),[venue,[['0.60','場均進球','2.60'],['2.60','場均失球','0.60']]]);
    assert.match(words(summary(html,'periods')),/累積中上半場戰績累積中/);
    assert.doesNotMatch(html,/>樣本</);
    assert.doesNotMatch(html,/累積中（\d+場）/);
    assert.equal(data.sides[0].venueMarkets.games,1);
    assert.equal(data.sides[0].games.length,10);
    assert.doesNotMatch(words(section(html,'periods')), /\d+勝|\d+和|\d+負/);
    assert.doesNotMatch(summary(html,'total'),/開大|走盤/);
    const {n,counts} = data.sides[0].recent;
    data.sides[0].recent = {n,counts};
    assert.deepEqual(rows(render(football,euro,data),'total',heading),[venue,[['3.20','場均總進球','3.20']]]);

    data.sides[0].recent = {n:8,counts:[0,0,8],for:0.5,against:2.5,total:3};
    data.sides[1].recent = {n:8,counts:[8,0,0],for:2.5,against:0.5,total:3};
    const shorter = render(football,euro,data);
    assert.deepEqual(rows(shorter,'moneyline','所有賽事近8場'),[venue,[['0勝0和8負','戰績','8勝0和0負']]]);
    assert.deepEqual(rows(shorter,'total','所有賽事近8場'),[venue,[['3.00','場均總進球','3.00']]]);

    data.sides[1].recent = {n:9,counts:[9,0,0],for:2.75,against:0.75,total:3.5};
    const mixed = render(football,euro,data);
    const mixedHeading = '所有賽事近況';
    assert.deepEqual(rows(mixed,'moneyline',mixedHeading),[venue,[['0勝0和8負近8場','戰績','9勝0和0負近9場']]]);
    assert.deepEqual(rows(mixed,'total',mixedHeading),[venue,[['3.00近8場','場均總進球','3.50近9場']]]);
    assert.deepEqual(rows(mixed,'team-score',mixedHeading),[venue,[
      ['0.50近8場','場均進球','2.75近9場'],['2.50','場均失球','0.75'],
    ]]);

    Object.assign(data.sides[1].venue.periods.full,{n:5,for:2,against:1,total:3,result:{n:5,counts:[3,1,1]}});
    const onePending = render(football,euro,data);
    assert.deepEqual(rows(onePending,'moneyline','所有賽事近8場'),[
      [[...venue[0].slice(0,2),''],['戰績','3勝1和1負']],[['0勝0和8負','戰績','—']],
    ]);
    assert.deepEqual(rows(onePending,'team-score','所有賽事近8場'),[
      [[...venue[0].slice(0,2),''],['場均進球','2.00 球'],['場均失球','1.00 球']],
      [['0.50','場均進球','—'],['2.50','場均失球','—']],
    ]);
  }
});

test('W2 隊名先採代號對照，再採該場名稱，缺名的賽事排除並列出代號',async t => {
  const root = await writeInputs(t);
  const history = {...gameHistory,
    'ita.1/870':{teams:['12','99112233'],names:['錯誤隊名','歷史自帶隊名'],score:[5,1],start:'2026-11-21T14:10Z'},
    'ita.1/871':{teams:['12','99112234'],score:[5,1],start:'2026-11-22T14:10Z'},
    'ita.1/872':{teams:['12','887'],score:[5,1],start:'2026-11-23T14:10Z'},
    'ita.1/873':{teams:['12','99112235'],score:[4,2],start:'2026-11-24T14:10Z'},
    'ita.1/874':{teams:['12','99112236'],score:[4,2],start:'2026-11-25T14:10Z'},
  };
  await writeFile(join(root,'football-history','2026.json'),JSON.stringify(history));
  await mkdir(join(root,'football-corners'));
  await writeFile(join(root,'football-corners','2026.json'),JSON.stringify({matches:{
    'ita.1/873':{...history['ita.1/873'],names:['甲隊','角球自帶隊名'],full:[5,2]},
    'ita.1/874':{...history['ita.1/874'],start:'2026-11-26T14:10Z',names:['甲隊','錯場隊名'],full:[5,2]},
  }}));
  const warnings = t.mock.method(console,'warn',() => {});
  await writePregameData(root,now);
  const data = await load(root,'100');
  const list = data.sides[1].games;
  assert.equal(list.find(row => row.id === '870').opponent,'歷史自帶隊名');
  assert.equal(list.find(row => row.id === '83').opponent,'乙隊');
  assert.equal(list.find(row => row.id === '872').opponent,'AEK雅典');
  assert.deepEqual(list.find(row => row.id === '873').corners,[5,2]);
  assert.equal(list.find(row => row.id === '873').opponent,'角球自帶隊名');
  assert.ok(!list.some(row => ['871','874'].includes(row.id)));
  const warningsText = warnings.mock.calls.map(call => call.arguments[0]).join('\n');
  assert.match(warningsText,/ita\.1\/871 隊伍代號 99112234/);
  assert.match(warningsText,/ita\.1\/874 隊伍代號 99112236/);
  assert.doesNotMatch(render(football,footballLeague,data),/尚未收錄|錯誤隊名|錯場隊名/);
});

test('W3 已完賽頁顯示本場比分，並保留獨立的歷史比分區',async t => {
  const root = await writeInputs(t);
  await writePregameData(root,now);
  const data = await load(root,'100');
  const html = render({...football,score:[31,43],events:[{side:1,minute:'32′',player:'測試球員',label:'goal'}]},
    footballLeague,data,{result:'本場比分 31：43'});
  assert.match(html,/>完賽</);
  assert.match(html,/data-score-side="away">31<.*data-score-side="home">43</);
  assert.match(html,/甲隊獲勝/);
  assert.match(section(html,'football-result'),/進球與牌.*測試球員.*進球/);
  assert.doesNotMatch(words(html),forbiddenPage);
  assert.ok(data.sides.every(side => side.games.every(row => row.id !== '100')));
  assert.match(words(section(html,'tab-recent')),/3：1/);
});

test('W4 賽前頁依賽事狀態顯示，排定時間已到且狀態待更新時省略標籤',async t => {
  const root = await writeInputs(t);
  await writePregameData(root,now);
  const data = await load(root,'200');
  t.mock.method(Date,'now',() => now.getTime());
  const cases = [
    ['final',kickoff,true,'完賽'],['live',kickoff,true,'進行中'],
    ['scheduled',kickoff,true],['scheduled',now.toISOString(),true],
    ['scheduled','2026-12-04T18:00:00Z',true,'未開賽'],['scheduled',kickoff,false,'未開賽'],
  ];
  for (const [status,start,timeValid,label] of cases) {
    const html = render({...hoops,status,start,timeValid,score:[227,217],period:3,clock:'5:42'},nbaTeam,data,{result:'即時比分 227：217'});
    assert.deepEqual(html.match(/進行中|完賽|未開賽/g) ?? [],label ? [label] : []);
    const header = html.split('</header>')[0];
    if (status === 'scheduled') assert.doesNotMatch(header,/data-score-side/);
    else assert.match(header,/data-score-side="away">227<.*data-score-side="home">217</);
    assert.doesNotMatch(words(html).replace('進行中',''),forbiddenPage);
  }
  assert.ok(data.sides.every(side => side.games.every(row => row.id !== '200')));
});

test('四分之一線拆成相鄰半球，第一次觀測超過開賽的紀錄不採用',() => {
  assert.equal(settleQuarter(0.25,2.75),1);
  assert.equal(settleQuarter(-0.25,-0.25),3);
  assert.equal(settleQuarter(0,2),2);
  const market = {markets:{'taiwan/taiwan-scoreboard/total':[
    {line:211.5,prices:{over:1.7},firstObservedAt:'2026-12-04T15:00:00Z',lastObservedAt:kickoff},
    {line:300.5,prices:{over:1.7},firstObservedAt:kickoff,lastObservedAt:kickoff},
  ]}};
  assert.deepEqual(observedLines(market,'taiwan','total',Date.parse(kickoff)).map(row => [row.line,row.last]),
    [[211.5,'2026-12-04T15:00:00Z']]);
});

test('各場國際盤依主客方向結算，達八成才出現各分類且各自滿五場',async t => {
  const make = (score,spread,total,phase = 'close') => ({
    scores:{full:score},
    odds:{international:{[phase]:{spread,total}},taiwan:{close:{spread:-99,total:99}}},
  });
  const favorite = [
    make([3,0],-1.5,2.5), make([2,1],-0.75,2.75,'open'), make([1,0],-1,1),
    make([1,0],-1.25,1.25), make([1,2],-0.5,4),
  ];
  const dog = Array.from({length:5},() => make([0,1],0.5,0.5));
  const noLine = {scores:{full:[1,1]},odds:{taiwan:{close:{spread:0,total:2}}}};
  const stats = venueMarkets([...favorite,...dog,noLine,noLine],0,'full');
  assert.deepEqual(stats.spread.favorite,{n:5,counts:[1,1,1,1,1]});
  assert.deepEqual(stats.spread.underdog,{n:5,counts:[0,0,0,0,5]});
  assert.deepEqual(stats.total,{n:10,counts:[6,1,1,1,1]});
  assert.equal(venueMarkets(favorite,1,'full').spread.underdog.n,5);
  assert.equal(historicalLine({international:{close:{spread:0},open:{spread:1.5,total:4}}},'spread'),0);
  assert.equal(historicalLine({international:{close:{spread:0,suspended:['spread']},open:{spread:1.5}}},'spread'),1.5);
  assert.equal(historicalLine(noLine.odds,'total'),null);

  const root = await writeInputs(t);
  await writePregameData(root,now);
  const data = await load(root,'100');
  const {render} = globalThis.Phase1Pregame;
  data.sides[1].venueMarkets = {...stats,games:13};
  let html = render(football,footballLeague,data);
  assert.doesNotMatch(words(html),/讓球時過|受讓時過|開大6\.5|10／13|收錄進度/);
  data.sides[1].venueMarkets = venueMarkets([...favorite,noLine,noLine],0,'full');
  html = render(football,footballLeague,data);
  assert.doesNotMatch(words(html),/讓球時過|開大2\.5|5／7|用賽前最後盤口/);
  data.sides[1].venueMarkets = stats;
  html = render(football,footballLeague,data);
  const spread = summary(html,'spread');
  assert.match(spread,/<table class="pa-table pa-compare">[\s\S]*data-pa-side="away"[\s\S]*項目[\s\S]*data-pa-side="home"/);
  assert.match(words(spread),/讓球時過 1\.5／共 5 場走盤 1 場.*受讓時過 0／共 5 場/);
  assert.match(words(section(html,'spread')),/讓球時 半過 1 場・半走 1 場/);
  assert.match(words(summary(html,'total')),/開大6\.5／10 場走盤1 場/);
  assert.doesNotMatch(words(html),lineSourceLabels);
  data.sides[1].venueMarkets = venueMarkets([...favorite.slice(0,4),noLine],0,'full');
  html = render(football,footballLeague,data);
  assert.match(summary(html,'spread'),/data-pa-side="home"[^>]*rowspan="2"><span class="pa-muted">累積中<\/span>/);
  assert.match(words(summary(html,'total')),/累積中場均總進球累積中/);
  assert.doesNotMatch(section(html,'spread'),/過 \d|用賽前最後盤口/);

  const nba = await load(root,'200');
  nba.sides[0].venueMarkets = stats;
  const nbaHtml = render(hoops,nbaTeam,nba);
  const nbaSpread = summary(nbaHtml,'spread');
  assert.match(words(nbaSpread),/過 1\.5／共 5 場走盤 1 場讓分時累積中.*過 0／共 5 場受讓時/);
  assert.match(nbaSpread,/data-pa-side="home"[^>]*rowspan="2">/);
  assert.doesNotMatch(words(nbaHtml),lineSourceLabels);
});

test('固定輸入產出的賽前資料與渲染 HTML 皆無用線來源文字',async t => {
  const root = await writeInputs(t);
  await writePregameData(root,now);
  const directory = join(root,pregameDirectory);
  const files = (await readdir(directory)).filter(file => file.endsWith('.json'));
  const sports = new Set();
  for (const file of files) {
    const snapshot = await readFile(join(directory,file),'utf8');
    const data = JSON.parse(snapshot);
    const sport = data.league === 'nba' ? 'nba' : 'football';
    const html = render({start:data.kickoff},{id:data.league},data);
    sports.add(sport);
    assert.doesNotMatch(snapshot,lineSourceLabels,file);
    assert.doesNotMatch(html,lineSourceLabels,file);
    assert.doesNotMatch(words(html),lineSourceLabels,file);
  }
  assert.deepEqual(sports,new Set(['football','nba']));
});

test('迷你表的共有場數只在表頭，樣本不足跨列，兩邊皆不足收成一列',() => {
  const full = (n,scored,against) => ({venue:{periods:{full:{n,for:scored,against,result:{n,counts:[n,0,0]}}}}});
  const data = {sides:[full(2,8,9),full(6,2.5,1)]};
  let html = summary(render(football,footballLeague,data),'team-score');
  assert.match(html,/data-pa-side="away"[^>]*rowspan="2"><span class="pa-muted">累積中<\/span>/);
  assert.match(html,/<thead>.*主場・6場.*<\/thead>/);
  assert.match(words(html.split('<tbody>')[1]),/累積中場均進球2\.50 球場均失球1\.00 球/);
  assert.doesNotMatch(words(html.split('<tbody>')[1]),/6\s*場|2\s*場|8\.00|9\.00/);
  data.sides[1] = full(3,6,7);
  html = summary(render(football,footballLeague,data),'team-score');
  assert.equal([...html.split('<tbody>')[1].matchAll(/<tr>/g)].length,1);
  assert.equal([...html.matchAll(/>累積中</g)].length,2);
  assert.doesNotMatch(html,/rowspan|[23]\s*場/);
});

test('歐戰同場地與跨賽事近況均不到五場時只顯示累積中', () => {
  const recent = {n:4,counts:[2,0,2],for:2,against:1,total:3};
  const result = {n:2,counts:[2,0,0]};
  const side = {recent,venue:{periods:{full:{n:2,result}}}};
  const html = render(football,{id:'uefa.champions'},{sides:[side,side]});
  const moneyline = words(section(html,'moneyline'));
  assert.match(moneyline,/累積中/);
  assert.doesNotMatch(moneyline,/\d+勝|\d+和|\d+負|近4場/);
});

test('賽前頁省略盤口、傷兵與先發的發布時間，保留台灣開賽時間', () => {
  const at = '2026-12-04T07:00:00Z';
  const html = render(hoops,nbaTeam,{marketsAt:at,sides:[
    {injuries:{at,rows:[{name:'測試球員',status:'缺陣'}]},lineup:{at,players:['測試先發'],status:'確認'}},{}
  ]});
  assert.doesNotMatch(html,/15:00|pa-market-time|公布|估算|假設/);
  assert.match(html,/台北時間<\/span><time[^>]*>12\/05 00:00/);
  assert.match(html,/測試球員.*缺陣/);
});

test('罰牌表每列保留累積中，歐戰近況只顯示有樣本的罰牌事實', () => {
  const side = {cards:{yellow:{n:2},red:{n:2},fouls:{n:2},total:{n:2},
    recent:{yellow:{n:8,values:[2,3]},total:{n:8,value:5}}}};
  const other = {cards:{...side.cards,recent:{yellow:{n:4},total:{n:4}}}};
  const data = {sides:[side,other],cards:{international:{unit:'Bookings',total:{line:3,prices:{over:1.74,under:2.12}}}}};
  let html = section(render(football,{id:'uefa.champions'},data),'cards');
  assert.match(words(html),/罰牌大小（國際盤黃牌 1 點、紅牌 2 點）.*3 點/);
  assert.match(words(html),/累積中每場兩隊合計黃牌累積中/);
  assert.equal([...html.matchAll(/<span class="pa-nowrap">每場兩隊<\/span><wbr><span class="pa-nowrap">合計黃牌<\/span>/g)].length,2);
  assert.match(words(html),/兩隊合計黃牌分布/);
  assert.match(words(html),/累積中每場犯規累積中/);
  assert.match(html,/<span class="pa-nowrap">2\.0 張<\/span><small class="pa-nowrap">對手 3\.0 張<\/small><small>近 8 場<\/small>/);
  assert.match(words(html),/所有賽事近10場2\.0 張對手 3\.0 張近 8 場每場吃黃牌累積中/);
  assert.doesNotMatch(words(html),/戰績|進失球|近 4 場|（對手）/);
  assert.doesNotMatch(html,/rowspan|<td[^>]*>\s*<\/td>/);
  side.cards.red = {n:6,values:[0,0.2]};
  side.cards.fouls = {n:6,values:[13.2,11]};
  side.cards.distribution = {n:6,counts:[1,2,3,0,0]};
  html = section(render(football,{id:'uefa.champions'},data),'cards');
  assert.match(html,/<h3>兩隊合計黃牌分布<\/h3>/);
  assert.match(html,/<span class="pa-nowrap">0\.0 張<\/span><small class="pa-nowrap">對手 0\.2 張<\/small>/);
  assert.match(html,/<span class="pa-nowrap">13\.2 次<\/span><small class="pa-nowrap">對手 11\.0 次<\/small>/);
  other.cards.fouls = {n:0};
  html = section(render(football,{id:'uefa.champions'},data),'cards');
  assert.doesNotMatch(words(html),/每場犯規/);
});

test('主裁平均用四欄表，累積中合併後三欄，明細保留主客方向', () => {
  const referee = {name:'巴洛特',international:{n:4,yellow:9,red:8},domestic:{n:34,yellow:3.5,red:0.1},
    sides:{n:38,international:true,domestic:true,values:[1.5,2.1]}};
  const data = {sides:[{},{}],cards:{referee}};
  const html = render(football,footballLeague,data);
  const averages = summary(html,'cards');
  assert.match(averages,/<caption>本場主裁 <strong>巴洛特<\/strong><\/caption>/);
  assert.match(words(averages),/範圍執法場數每場黃牌每場紅牌國際賽事（本季＋上季）累積中國內聯賽（本季＋上季）34 場3\.5 張0\.1 張/);
  assert.match(averages,/<td[^>]*colspan="3"><span class="pa-muted">累積中<\/span><\/td>/);
  assert.doesNotMatch(words(averages),/\b4 場|9\.0 張|8\.0 張/);
  assert.match(words(section(html,'cards')),/巴洛特 國內聯賽與國際賽事（本季＋上季）執法 38 場客隊每場吃牌主隊每場吃牌2\.1 張1\.5 張/);
  for (const assignment of [null, {pendingTranslation:true}]) {
    data.cards.referee = assignment;
    const unassigned = summary(render(football,footballLeague,data),'cards');
    assert.doesNotMatch(unassigned,/pa-card-referee|裁判尚未公布|本場主裁資料整理中/);
  }
  data.cards.referee = {...referee, name:'Michael Oliver'};
  const named = summary(render(football,footballLeague,data),'cards');
  assert.match(named,/<caption>本場主裁 <strong>Michael Oliver<\/strong><\/caption>/);
});

test('建置後盤口順序、比分分布、跳球與站長覆寫',async t => {
  const root = await writeInputs(t);
  const foot = {};
  for (let i = 0; i < 10; i++) {
    const id = 301+i;
    foot['ita.1/'+id] = {teams:i%2 ? ['12','23'] : ['12','99112235'],names:['甲隊','原始隊名'],
      score:[i,i%3],half:[i%3 > i ? 0 : i%3,0],firstGoal:'12',start:'2026-11-'+(10+i)+'T16:00Z'};
  }
  await writeFile(join(root,'football-history','2026.json'),JSON.stringify(foot));
  await mkdir(join(root,'football-corners'));
  await writeFile(join(root,'football-corners','2026.json'),JSON.stringify({matches:Object.fromEntries(
    Object.entries(foot).map(([key,row],i) => [key,{...row,full:[3+i,3],half:[i,1]}]))}));
  await mkdir(join(root,'football-corner-lines'));
  await writeFile(join(root,'football-corner-lines','2026.json'),JSON.stringify({matches:{'100':{
    league:'ita.1',start:kickoff,teams:['12','23'],observedAt:kickoff,full:{total:999},
    firstSeenAt:'2026-12-04T15:00:00Z',first:{full:{total:10.5,spread:1}},
  }}}));
  const nbaFixtures = Array.from({length:5},(_,i) => {
    const id = String(600+i);
    return [id,{...tipRows['198'],start:'2026-11-'+(20+i)+'T16:00Z',
      tip:[0,'91','90'],firstScore:[1,'90'],firstGoal:[0,'91'],race:[0,1,0],lastScore:0,lead:[12,13],
      box:{teams:[null,null],players:[
        i < 4 ? {'91':['31:00',true,18,7,2,1,11,2]} : null,
        {'90':['34:30',true,29,[3,5,4,3,4][i],[13,9,9,23,14][i],2,20,5]},
      ]}}];
  });
  await writeFile(join(root,'nba-tipoff','2026.json'),JSON.stringify({players:{'90':'Known Player','91':'Indexed Rookie'},
    games:{...tipRows,...Object.fromEntries(nbaFixtures)}}));
  await writePregameData(root,now);
  const soccer = await load(root,'100');
  const nba = await load(root,'200');
  const html = render(football,footballLeague,soccer);
  assert.deepEqual(sectionIds(html),['header','moneyline','spread','total','team-score','parity','periods','first-goal','corners','tab-lineup','tab-recent','football-result']);
  const benchmark = section(html,'moneyline').match(/<div class="pa-league-benchmark">([\s\S]*?)<\/div>/);
  assert.ok(benchmark);
  assert.match(benchmark[1],/<span class="stat-scope">義甲 本季全部 10 場<\/span>/);
  const outcomes = [...benchmark[1].matchAll(/<strong class="stat-value">([^<]+)<\/strong>/g)];
  assert.deepEqual(outcomes.map(([,value]) => value),['主隊贏 7 場（70%）','和局 3 場（30%）','客隊贏 0 場（0%）']);
  assert.doesNotMatch(words(html),/(?:主勝|和局|客勝) \d+%（/);
  assert.deepEqual(soccer.sides[1].venue.periods.full.totals,{n:10,counts:[1,0,1,1,1,1,1,4]});
  assert.deepEqual(soccer.sides[1].corners.totals,{n:10,counts:[1,1,1,1,1,1,1,3]});
  assert.match(html,/總進球7球以上/);
  assert.match(html,/半場勝／全場勝/);
  assert.match(html,/總角球13個以上/);
  assert.match(html,/本隊多3個以上/);
  assert.match(html,/10.5 個/);
  assert.match(words(summary(html,'corners')),/全場角球線 10\.5 個/);
  assert.doesNotMatch(summary(html,'corners'),/>大<|>小<|>客隊<|>主隊</);
  assert.doesNotMatch(html,/999 個|id="cards"|分差區間|波膽/);
  assert.doesNotMatch(html,/pa-market-time|\d{2}:\d{2}\s*<\/time>\s*更新/);

  const nbaHtml = render(hoops,nbaTeam,nba);
  assert.deepEqual(sectionIds(nbaHtml),
    ['header','moneyline','spread','total','team-score','tab-periods','parity','tab-open','nba-meetings','tab-players','tab-recent']);
  assert.match(words(section(nbaHtml,'moneyline')),/美國職籃 本季 主場勝 \d+%（\d+／\d+場）$/);
  assert.doesNotMatch(nbaHtml,/本季全部|主隊贏|客隊贏/);
  const playerStats = nba.sides.flatMap(side => side.nba.players);
  const awayPlayer = playerStats.find(player => player.name === 'Indexed Rookie');
  const homePlayer = playerStats.find(player => player.name === '已對照球員');
  assert.deepEqual(homePlayer.recent,{n:5,values:[34.5,29,3.8,13.6,2,5]});
  assert.deepEqual(homePlayer.season,{n:5,values:[34.5,29,3.8,13.6,2,5]});
  assert.equal(awayPlayer.recent.n,4);
  const playerRows = words(section(nbaHtml,'tab-players'));
  assert.match(playerRows,/場均助攻3\.8場均籃板13\.6/);
  assert.match(playerRows,/Indexed Rookie累積中/);
  const opening = section(nbaHtml,'tab-open');
  for (const label of ['跳球取得球權','先得分（含罰球）','首個投籃進球','首次投籃命中','最後得分（含延長）','先達10分']) {
    assert.ok(words(opening).includes(label),label);
  }
  assert.deepEqual(nba.sides[0].nba.opening.tip,{x:5,y:5,missing:1});
  assert.deepEqual(nba.sides[0].nba.opening.first,{x:0,y:5,missing:1});
  assert.deepEqual(nba.sides[0].nba.opening.firstGoal,{x:5,y:5,missing:1});
  assert.match(words(summary(nbaHtml,'tab-open')),/5／5 場跳球取得球權0／5 場.*0／5 場先得分（含罰球）5／5 場/);
  assert.match(words(summary(nbaHtml,'parity')),/0／\d+ 場總得分雙數（含延長）0／\d+ 場/);
  assert.match(words(summary(nbaHtml,'team-score')),/107\.0 分/);
  assert.match(words(summary(html,'parity')),/雙方都進球6／10 場/);
  assert.doesNotMatch(section(html,'first-goal'),/<details/);
  for (const rendered of [html,nbaHtml]) {
    const recent = summary(rendered,'tab-recent');
    const other = section(rendered,'tab-recent').slice(recent.length);
    const tables = [...recent.matchAll(/<tbody>(.*?)<\/tbody>/g)];
    assert.deepEqual(tables.map(([,rows]) => [...rows.matchAll(/<tr>/g)].length),[3,3]);
    assert.match(words(recent),/日期對手主客比分/);
    assert.match(other,/看更多明細/);
    for (const id of sectionIds(rendered).slice(1)) assert.match(summary(rendered,id),/<\/h2><(?:p|ul|table|div|h3)\b/);
  }
  assert.doesNotMatch(nbaHtml,/分差區間|波膽/);
  assert.doesNotMatch(words(html+nbaHtml),forbiddenPage);
  assert.match(section(nbaHtml,'total'),/運彩盤/);
  assert.match(section(nbaHtml,'total'),/國際盤/);
  assert.match(section(nbaHtml,'tab-recent'),/國際盤讓分">—.*國際盤大小分">—/);
  assert.doesNotMatch(section(nbaHtml,'tab-recent'),/角球|上半場/);
  const missing = render({...football,odds:{}},footballLeague,null);
  assert.deepEqual(sectionIds(missing),['header','football-result']);
});

test('運彩三項讓球單獨列示，改本場與歷史運彩盤不會改比分事實或國際盤統計',async t => {
  const root = await writeInputs(t);
  const marketsFile = join(root,'odds-history','ita.1-2026.json');
  const writeMarkets = async line => writeFile(marketsFile,JSON.stringify({games:[
    {id:'100',home:'host',away:'visitor',start:kickoff,
      taiwan:{close:{spread:line,spreadPrice:{away:1.66,draw:3,home:1.88},total:11}},
      international:{close:{spread:-0.25,total:2.75}}},
    {id:'83',home:'host',away:'visitor',start:gameHistory['ita.1/83'].start,score:[1,3],
      taiwan:{close:{spread:line,total:11}},international:{close:{spread:-0.75,total:3.5}}},
  ]}));
  await writeMarkets(-1);
  await writePregameData(root,now);
  const original = await load(root,'100');
  const html = section(render(football,footballLeague,original),'spread');
  assert.match(html,/運彩盤 三項讓球/);
  assert.match(html,/國際盤 亞洲讓球/);
  assert.match(html,/甲隊 -1/);
  assert.match(html,/<span class="pa-nowrap">甲隊 -0\.25<small class="pa-quarter-line">（四分之一球）<\/small><\/span>/);
  assert.equal([...summary(html,'spread').matchAll(/<table /g)].length,2);
  await writeMarkets(-3);
  await writePregameData(root,now);
  const changed = await load(root,'100');
  assert.deepEqual(changed.sides,original.sides);
  assert.deepEqual(changed.baseline,original.baseline);
  assert.notDeepEqual(changed.current.spread.taiwan,original.current.spread.taiwan);
  assert.deepEqual(changed.current.spread.international,original.current.spread.international);
  assert.match(section(render(football,footballLeague,changed),'spread'),/甲隊 -3/);
});

test('讓球與讓分明細按本季同場地原始比分分組，換本場與歷史盤口後仍相同',async t => {
  const root = await writeInputs(t);
  const footballRows = Object.fromEntries([4,3,2,1,0,-1,-2,-3,2].map((margin,i) => ['ita.1/'+(300+i),{
    teams:['12','23'],score:[4+margin,4],start:'2026-11-'+(10+i)+'T16:00Z',
  }]));
  const otherFootball = {start:'2026-11-01T16:00Z',teams:['12','23'],score:[0,7]};
  await writeFile(join(root,'football-history','2026.json'),JSON.stringify({...footballRows,
    'eng.1/310':otherFootball,
    'ita.1/311':{...otherFootball,teams:['23','12']},
    'ita.1/312':{...otherFootball,neutral:true},
    'ita.1/313':{...otherFootball,start:'2026-12-04T14:00Z',endedAt:'2026-12-04T16:10Z'},
    'ita.1/314':{...otherFootball,start:kickoff},
  }));
  await writeFile(join(root,'football-history','2025.json'),JSON.stringify({
    'ita.1/315':{...otherFootball,start:'2025-11-01T16:00Z'},
  }));
  await writeFile(join(root,'team-names.json'),JSON.stringify({...raw['team-names.json'],football:{
    '12':{taiwan:'甲隊',sourceName:'host'},'23':{taiwan:'乙隊',sourceName:'visitor'},
  }}));

  const margins = [15,17,14,10,9,6,5,1,-1,-5,-6,-9,-10,-14,-15];
  const nbaRows = Object.fromEntries(margins.map((margin,i) => [String(600+i),{
    ...tipRows['198'],
    teams:['NYK','BOS'],start:'2026-11-'+(10+i)+'T16:00Z',
    totals:[[100+margin,50,50],[100,50,50]],
    periods:i === 6 ? [[25,25,25,25,5],[25,25,25,25,0]] : [[25,25,25,25+margin],[25,25,25,25]],
  }]));
  await writeFile(join(root,'nba-tipoff','2026.json'),JSON.stringify({players:{},games:{...nbaRows,
    '620':{...nbaRows['600'],start:'2026-12-04T14:00Z',endedAt:'2026-12-04T16:10Z'},
    '621':{...nbaRows['600'],start:'2026-12-05T16:00Z'},
    '622':{...nbaRows['600'],start:'2026-11-05T16:00Z',totals:[[100,50,50],[100,50,50]]},
  }}));
  await writeFile(join(root,'cover-rates','nba-games.json'),JSON.stringify({games:[
    {id:'600',start:nbaRows['600'].start,away:'NYK',home:'BOS',score:[99,100]},
    {id:'699',start:'2026-11-08T16:00Z',away:'NYK',home:'BOS',score:[120,100]},
  ]}));

  const writeOdds = async line => {
    for (const [league,game,history] of [
      [footballLeague,football,{id:'300',start:footballRows['ita.1/300'].start,score:[4,8]}],
      [nbaTeam,hoops,{id:'601',start:nbaRows['601'].start,score:[117,100]}],
    ]) {
      const market = {home:game.home.key,away:game.away.key,
        taiwan:{close:{spread:line}},international:{close:{spread:-line}}};
      await writeFile(join(root,'odds-history',league.id+'-2026.json'),JSON.stringify({games:[
        {...market,id:game.id,start:game.start},{...market,...history},
      ]}));
    }
  };
  await writeOdds(1);
  await writePregameData(root,now);
  const fixtures = [
    [football,footballLeague,'淨勝球分布',['贏3球以上','贏2球','贏1球','和','輸1球','輸2球','輸3球以上'],
      [[1,1,1,1,1,2,2],[2,2,1,1,1,1,1]],9],
    [hoops,nbaTeam,'淨勝分分布（含延長）',['贏15分以上','贏10–14分','贏6–9分','贏1–5分','輸1–5分','輸6–9分','輸10–14分','輸15分以上'],
      [[2,2,2,2,2,2,2,1],[1,2,2,2,2,2,2,2]],15],
  ];
  const originalTables = [];
  const originalMarkets = [];
  for (const [game,league,title,labels,expected,n] of fixtures) {
    const data = await load(root,game.id);
    const html = render(game,league,data);
    const detail = section(html,'spread').split('<details')[1];
    assert.ok(detail.includes('看更多明細'));
    assert.ok(!summary(html,'spread').includes(title));
    const table = marginTable(detail);
    assert.equal(table,marginTable(html));
    assert.ok(table.includes('<h3>'+title+'</h3>'));
    assert.match(words(table),new RegExp(data.names[0]+' 客場・'+n+'場項目'+data.names[1]+' 主場・'+n+'場'));
    const body = table.split('<tbody>')[1];
    const rows = [...body.matchAll(/<tr>(.*?)<\/tr>/g)].map(([,row]) => words(row));
    assert.deepEqual(rows,labels.map((label,i) => expected[0][i]+' 場'+label+expected[1][i]+' 場'));
    for (const [i,side] of data.sides.entries()) {
      assert.deepEqual(side.scoreMargin,{n,counts:expected[i]});
      assert.equal(side.scoreMargin.counts.reduce((total,count) => total+count,0),side.scoreMargin.n);
    }
    originalTables.push(table);
    originalMarkets.push(data.sides.map(side => side.venueMarkets.spread));
  }
  await writeOdds(-9);
  await writePregameData(root,now);
  for (const [i,[game,league]] of fixtures.entries()) {
    const data = await load(root,game.id);
    assert.equal(data.current.spread.international.at(-1).line,9);
    assert.equal(data.current.spread.taiwan.at(-1).line,-9);
    assert.notDeepEqual(data.sides.map(side => side.venueMarkets.spread),originalMarkets[i]);
    assert.equal(marginTable(render(game,league,data)),originalTables[i]);
  }
});

test('淨勝分布樣本不足時跨列或合併，沒有盤口仍在展開明細',() => {
  for (const [game,league,size] of [[football,{...footballLeague,id:'uefa.champions'},7],[hoops,nbaTeam,8]]) {
    const sample = n => ({scoreMargin:{n,counts:[n,...Array(size-1).fill(0)]}});
    const data = {sides:[sample(4),sample(5)]};
    const collapsed = section(render(game,league,data),'spread');
    assert.match(collapsed,/<\/h2><details/);
    assert.doesNotMatch(collapsed.split('<details')[0],/淨勝/);
    const mixed = marginTable(collapsed);
    assert.match(mixed,new RegExp('data-pa-side="away"[^>]*rowspan="'+size+'"><span class="pa-muted">累積中<\\/span>'));
    assert.match(words(mixed),/客場項目.*主場・5場/);
    assert.doesNotMatch(words(mixed),/4\s*場|%|所有賽事/);
    assert.equal([...mixed.matchAll(/累積中/g)].length,1);
    assert.equal([...mixed.split('<tbody>')[1].matchAll(/<tr>/g)].length,size);
    data.sides = [sample(0),sample(4)];
    const pending = marginTable(render(game,league,data));
    assert.match(words(pending),/分布(?:（含延長）)?兩隊 累積中$/);
    assert.equal([...pending.matchAll(/<tr>/g)].length,1);
    assert.doesNotMatch(pending,/<thead>|rowspan|\d+\s*場|%|所有賽事/);
  }
});

test('Chrome 390 手機驗證區段排序、展開狀態和收合回到區首',
  {skip:!browserAvailable()},async t => {
    const root = await writeInputs(t);
    const recentGames = Object.fromEntries(Array.from({length:4},(_,i) =>
      ['ita.1/'+(300+i),{teams:['12','23'],score:[2,1],start:'2026-11-'+(20+i)+'T16:00Z'}]));
    await writeFile(join(root,'football-history','2026.json'),JSON.stringify({...gameHistory,...recentGames}));
    await writePregameData(root,now);
    const analysis = await load(root,'100');
    analysis.cards = {referee:null};
    const nbaAnalysis = await load(root,hoops.id);
    const {chromium} = createRequire(import.meta.url)('playwright-core');
    const executablePath = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome',
      '/usr/bin/chromium'].find(existsSync);
    const browser = await chromium.launch({executablePath});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    await page.clock.install({time:now});
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    const site = new URL('../',import.meta.url);
    await page.route('**/*',async route => {
      const {hostname,pathname} = new URL(route.request().url());
      if (hostname !== 'phase1-pregame.test') return route.abort();
      const file = pathname.slice(1) || 'index.html';
      if (file === 'data/today.json') return route.fulfill({json:{...today,schema:1,tomorrow:'2026-12-06',lottery:[]}});
      if (file === 'data/status.json') return route.fulfill({json:raw['status.json']});
      if (file === 'data/pregame-analysis/100.json') return route.fulfill({json:analysis});
      if (file === 'data/pregame-analysis/200.json') return route.fulfill({json:nbaAnalysis});
      if (file === 'index.html' || /^assets\/[a-z0-9-]+\.(?:js|css)$/.test(file)) {
        return route.fulfill({path:new URL(file,site).pathname});
      }
      return route.fulfill({json:null});
    });
    await page.goto('https://phase1-pregame.test/?game=100');
    await page.getByRole('heading',{name:'乙隊 對 甲隊',exact:true}).waitFor();
    const yellowLabelFits = await page.locator('#cards tbody th').filter({hasText:'每場兩隊合計黃牌'}).evaluate(cell => {
      const {left,right} = cell.getBoundingClientRect();
      return [...cell.querySelectorAll('.pa-nowrap')].map(part => {
        const [box] = part.getClientRects();
        return part.getClientRects().length === 1 && box.left >= left && box.right <= right;
      });
    });
    assert.deepEqual(yellowLabelFits,[true,true]);
    await page.locator('#moneyline summary').tap();
    const benchmark = page.locator('#moneyline .pa-league-benchmark');
    assert.match(await benchmark.locator('.stat-scope').innerText(),/^義甲 本季全部 \d+ 場$/);
    const cells = benchmark.locator('.stat-cell');
    const outcomes = ['主隊贏 6 場（86%）','和局 1 場（14%）','客隊贏 0 場（0%）'];
    assert.deepEqual(await cells.allInnerTexts(),outcomes);
    const positions = await benchmark.evaluate(row => {
      const {left,right} = row.getBoundingClientRect();
      return [...row.querySelectorAll('.stat-cell')].map(cell => {
        const box = cell.getBoundingClientRect();
        return {top:box.top,fits:box.left >= left && box.right <= right && cell.scrollWidth <= cell.clientWidth};
      });
    });
    assert.deepEqual(positions.map(cell => cell.fits),[true,true,true]);
    assert.ok(new Set(positions.map(cell => cell.top)).size < 3);
    assert.deepEqual(await page.locator('#tab-recent .pa-history-summary').evaluateAll(tables =>
      tables.map(table => table.tBodies[0].rows.length)),[3,3]);
    assert.deepEqual(await page.locator('.pa-matchup-team').evaluateAll(teams => teams.map(team => {
      const crest = team.querySelector('.pa-crest').getBoundingClientRect();
      const badge = team.querySelector('.pa-side-badge').getBoundingClientRect();
      return [crest.y,crest.width,crest.height,badge.y];
    })).then(([away,home]) => [away[1],away[2],away[0] === home[0],away[3] === home[3]]),[64,64,true,true]);
    const panel = page.locator('#tab-recent > details');
    const summary = panel.locator('summary');
    assert.equal(await summary.innerText(),'看更多明細 ▼');
    assert.equal(await summary.getAttribute('aria-expanded'),'false');
    assert.ok((await summary.boundingBox()).height >= 44);
    await summary.tap();
    await page.waitForFunction(() => document.querySelector('#tab-recent summary').getAttribute('aria-expanded') === 'true');
    assert.equal(await summary.innerText(),'收合 ▲');
    const content = panel.locator('.pa-detail-content');
    assert.equal(await summary.getAttribute('aria-controls'),await content.getAttribute('id'));
    assert.ok((await summary.boundingBox()).y >= (await content.boundingBox()).y+(await content.boundingBox()).height-1);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.clientWidth,document.documentElement.scrollWidth]),[390,390]);
    const navClearance = await summary.evaluate(button => {
      button.scrollIntoView({block:'end'});
      const tabbar = document.querySelector('.tabbar');
      return tabbar.getBoundingClientRect().top - button.getBoundingClientRect().bottom;
    });
    assert.ok(navClearance >= 11);
    await summary.tap();
    await page.waitForFunction(() => {
      const title = document.querySelector('#tab-recent h2').getBoundingClientRect();
      return !document.querySelector('#tab-recent details').open &&
        title.top >= document.querySelector('.pa-nav-wrap').getBoundingClientRect().bottom;
    });
    assert.doesNotMatch(await page.locator('.pa-page').innerText(),forbiddenPage);
    assert.deepEqual(errors,[]);
    await page.setViewportSize({width:844,height:844});
    assert.deepEqual(await cells.allInnerTexts(),outcomes);
    const widePositions = await cells.evaluateAll(parts =>
      parts.map(part => part.getBoundingClientRect().top));
    assert.equal(new Set(widePositions).size,1);
  });

test('已回補的比分和盤口通過核對才提高收錄率，預覽資料和畫面不帶來源',async t => {
  const root = await writeInputs(t);
  const {render} = globalThis.Phase1Pregame;
  const league = 'ita.1';
  const rows = Object.fromEntries(Array.from({length:6},(_,index) => {
    const id = String(300+index);
    return [league+'/'+id,{teams:['12','23'],score:[2,1],start:'2026-11-'+(20+index)+'T16:00Z'}];
  }));
  await writeFile(join(root,'football-history','2026.json'),JSON.stringify(rows));
  await writePregameData(root,now);
  const baseline = await load(root,'100');
  assert.equal(baseline.sides[1].venueMarkets.spread.n,0);
  const make = ([key,row],index) => ({
    id:key.split('/')[1],league,start:row.start,away:'23',home:'12',
    score:index === 5 ? [2,1] : [1,2],
    lineKind:'main',source:'private-fixture-provider',
    international:{close:{spread:-0.75,...(index < 4 ? {total:2.75} : {})}},
  });
  const games = Object.entries(rows).map(make);
  await mkdir(join(root,'odds-backfill'));
  const path = join(root,'odds-backfill',league+'-2026.json');
  await writeFile(path,JSON.stringify({games}));
  const next = new Date(+now+10*60000);
  await writeFile(join(root,'status.json'),JSON.stringify({date:today.date,attemptedAt:next.toISOString()}));
  await writePregameData(root,next);
  const actual = await load(root,'100');
  assert.equal(actual.updatedAt,baseline.updatedAt);
  assert.equal(actual.sides[1].venueMarkets.spread.n,5);
  assert.equal(actual.sides[1].venueMarkets.total.n,4);
  let html = render(football,footballLeague,actual);
  assert.match(words(summary(html,'spread')),/讓球時過 2\.5／共 5 場/);
  assert.doesNotMatch(words(summary(html,'total')),/開大4／/);
  assert.doesNotMatch(JSON.stringify(actual)+html,/private-fixture-provider|lineKind|marketSources/);
  games[4].international.close.total = 2.75;
  await writeFile(path,JSON.stringify({games}));
  await writePregameData(root,next);
  const updated = await load(root,'100');
  html = render(football,footballLeague,updated);
  assert.match(words(summary(html,'total')),/開大2\.5／5 場/);
  assert.deepEqual(updated.current,baseline.current);
  assert.doesNotMatch(JSON.stringify(updated)+html,/private-fixture-provider|lineKind|marketSources/);
});

test('美國職籃本季交手顯示台灣日期，區分尚未交手與球季缺檔',async t => {
  const root = await writeInputs(t);
  await writePregameData(root,now);
  const nba = await load(root,hoops.id);
  assert.deepEqual(nba.meetings.map(({id,link}) => [id,link]),[['198',false],['199',false]]);
  const html = render(hoops,nbaTeam,nba);
  const meetings = section(html,'nba-meetings');
  assert.match(html,/<a href="#nba-meetings">兩隊交手<\/a>/);
  assert.match(words(meetings),/兩隊本季交手本季交手：紐約 0 勝 2 負日期客隊比分主隊12\/02紐約107：112波士頓/);
  assert.doesNotMatch(meetings,/看更多明細/);
  const reversed = {...nba,meetings:[{...nba.meetings[0],teams:['BOS','NYK'],score:[107,112]}]};
  assert.match(words(section(render(hoops,nbaTeam,reversed),'nba-meetings')),/紐約 1 勝 0 負.*波士頓107：112紐約/);
  const empty = section(render(hoops,nbaTeam,{...nba,meetings:[]}),'nba-meetings');
  assert.match(empty,/本季尚未交手/);
  assert.doesNotMatch(empty,/<table/);

  const path = join(root,pregameDirectory,hoops.id+'.json');
  for (const invalid of [null,...[{id:hoops.id},{start:kickoff},{teams:['BOS','BOS']},{teams:'錯誤'},{score:[-1,112]},
    {score:[107,112.5]},{score:[107]}].map(change => [{...nba.meetings[0],...change}])]) {
    await writeFile(path,JSON.stringify({...nba,meetings:invalid}));
    await assert.rejects(verifyPregameData(root,today),/單場本季交手資料格式無效/);
  }
  const soccer = await load(root,football.id);
  assert.equal(Object.hasOwn(soccer,'meetings'),false);
  assert.equal(section(render(football,footballLeague,{...soccer,meetings:[]}),'nba-meetings'),'');

  await rm(join(root,'nba-tipoff','2026.json'));
  await writePregameData(root,now);
  const missing = await load(root,hoops.id);
  assert.equal(Object.hasOwn(missing,'meetings'),false);
  assert.equal(section(render(hoops,nbaTeam,missing),'nba-meetings'),'');
});
