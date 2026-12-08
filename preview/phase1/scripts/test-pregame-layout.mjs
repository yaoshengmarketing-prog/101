import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {browserAvailable} from './nba-post-card-html.mjs';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {commitPlan} from './build-phase1.mjs';
import {writePregameData, verifyPregameData} from './pregame-data.mjs';
import {historicalLine, observedLines, settleQuarter, venueMarkets} from './pregame-markets.mjs';
import '../assets/pregame.js';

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
  'ita.1/84':{teams:['23','77'],score:[2,1],half:[1,0],start:'2026-12-01T18:00:00Z'},
  'ita.1/85':{teams:['12','44'],score:[0,0],half:[0,0],start:'2026-12-04T13:00:00Z',endedAt:'2026-12-04T15:00:00Z'},
  'ita.1/86':{teams:['12','55'],score:[0,6],half:[0,3],start:'2026-12-04T14:00:00Z',endedAt:'2026-12-04T16:10:00Z'},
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
  'team-names.json':{football:{'12':{taiwan:'甲隊'},'23':{taiwan:'乙隊'}},nba:{BOS:{taiwan:'波士頓'},NYK:{taiwan:'紐約'}}},
};
const load = async (root,id) => JSON.parse(await readFile(join(root,'pregame-analysis',id+'.json'),'utf8'));
const forbiddenCaption = /[\p{Script=Latin}]|贏|穩|賺|必勝|優勢|獲利|推薦下注|值博|穩膽|資料來源|機率|預測|口徑|回算|同場地|樣本|門檻/u;
const forbiddenPage = /贏|獲利|穩|必勝|推薦|建議|走地|滾球|看好|值得|熱門|冷門|原線|缺線|口徑|存檔|觀測|同側|指標|台灣運彩|戰情室|\b(?:ESPN|FotMob|Flashscore|Pinnacle|DraftKings)\b/i;
const words = html => html.replace(/<[^>]+>/g,'');
function assertCaptions(html,sections) {
  const headings = [...html.matchAll(/<section class="pa-section[^>]*data-pregame-section="([^"]+)"[^>]*><h2>(.*?)<\/h2>([\s\S]*?)<\/section>/g)];
  assert.deepEqual(headings.map(([,id]) => id),sections);
  for (const [,copy] of html.matchAll(/<span class="pa-caption">([^<]*)<\/span>/g)) {
    assert.match(copy,/^\p{Script=Han}.+。$/u);
    assert.doesNotMatch(copy,forbiddenCaption);
  }
}

async function writeInputs(t) {
  const root = await mkdtemp(join(tmpdir(),'phase1-pregame-layout-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  for (const [file,data] of Object.entries(raw)) {
    await mkdir(join(root,file,'..'),{recursive:true});
    await writeFile(join(root,file),JSON.stringify(data));
  }
  return root;
}

test('建置保留賽前積分榜，球隊與聯盟統計排除開賽後完賽及時間未明的近場',async t => {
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
  const actual = await load(root,'100');
  assert.deepEqual([actual.schema,actual.teams,actual.names],[3,['23','12'],['乙隊','甲隊']]);
  assert.deepEqual(actual.sides[0].games.map(row => row.id),['84','83']);
  assert.deepEqual(actual.sides[0].injuries.rows.map(row => row.name),['Football Rookie','既有中文']);
  assert.deepEqual(actual.sides[1].games.map(row => row.id),['85','83']);
  assert.deepEqual(actual.sides[0].standings,{rank:2,points:0,perGame:0,n:1,teams:2});
  assert.deepEqual(actual.baseline[0].map(row => row.result),[{n:3,counts:[0,1,2]},{n:3,counts:[2,1,0]}]);
  assert.deepEqual(actual.sides[1].scopes.venue.transition,{n:2,counts:[0,0,0,1,1,0,0,0,0]});
  assert.deepEqual(actual.sides[1].scopes.venue.periods.full.both,{n:2,counts:[1,1]});
  assert.equal(actual.sides[1].venueMarkets.games,2);
  assert.equal(actual.sides[1].venueMarkets.spread.n,0);
  assert.equal(actual.sides[1].venueMarkets.total.n,0);
  assert.equal(actual.sides[1].markets,undefined);
  assert.equal(actual.teamTotals,undefined);
  assert.equal(actual.lineBaseline,undefined);
  const nba = await load(root,'200');
  assert.deepEqual(nba.teams,['NYK','BOS']);
  assert.deepEqual(nba.sides[0].games.map(row => row.id),['198']);
  assert.deepEqual(nba.sides[0].injuries.rows.map(row => row.name),['已對照球員','編號已有譯名']);
  assert.deepEqual(nba.sides[1].injuries.rows.map(row => row.name),['Indexed Rookie','Unmapped Rookie','姓名尚未提供']);
  assert.deepEqual(nba.sides[0].scopes.season.periods.reg.result,{n:1,counts:[0,1,0]});
  assert.deepEqual(nba.sides[0].scopes.season.periods.final.result,{n:1,counts:[0,0,1]});
  assert.deepEqual(nba.sides[1].scopes.season.periods.final.result,{n:1,counts:[1,0,0]});
  assert.deepEqual(nba.sides[1].venueMarkets.total,{n:1,counts:[1,0,0,0,0]});
  assert.deepEqual(nba.sides[1].venueMarkets.spread.favorite,{n:1,counts:[1,0,0,0,0]});
  assert.deepEqual(nba.sides[0].venueMarkets.spread.underdog,{n:1,counts:[0,0,0,0,1]});
  assert.deepEqual(nba.sides[0].scopes.season.highest,{n:1,counts:[0,1,0,0,0]});
  assert.deepEqual(nba.sides[0].scopes.season.race[2],{n:1,counts:[1,0]});
  const {final,reg,half1,q1} = nba.leagueAverages;
  assert.deepEqual([final.n,final.total,final.team,reg.n,reg.total,reg.team],[2,210,105,2,200.5,100.25]);
  assert.deepEqual([half1.n,half1.total,q1.n,q1.total],[2,100.5,2,45.5]);
  assert.deepEqual([final.parity,reg.parity],[{n:2,counts:[0,2]},{n:2,counts:[1,1]}]);
  assert.deepEqual([final.result,reg.result],
    [{n:2,counts:[2,0,0]},{n:2,counts:[1,1,0]}]);
  assert.equal(final.over,undefined);
  assert.equal(reg.spread,undefined);
  const {render} = globalThis.Phase1Pregame;
  const footballHtml = render(football,footballLeague,actual);
  const nbaHtml = render({...hoops,neutralSite:true},nbaTeam,nba);
  assert.match(footballHtml,/aria-label="乙隊 對 甲隊"/);
  assert.match(nbaHtml,/aria-label="紐約 對 波士頓"/);
  assert.match(footballHtml,/soccer\/500\/23\.png[^"]*" width="52" height="52" loading="lazy" alt="乙隊"/);
  assert.match(nbaHtml,/nba\/500\/ny\.png" width="52" height="52" loading="lazy" alt="紐約"/);
  assert.match(nbaHtml,/class="pa-neutral">中立場/);
  assert.match(nbaHtml,/<th scope="col" data-pa-side="away">.*紐約.*客.*項目.*<th scope="col" data-pa-side="home">.*波士頓.*主/);
  assert.match(footballHtml,/Football Rookie/);
  assert.match(words(footballHtml),/第 2 名（共 2 隊）・積分 0 分・已賽 1 場/);
  const euro = render({...football,stage:'quarterfinal'},{id:'uefa.europa'},actual);
  assert.match(euro,/聯賽階段 第 2 名（共 2 隊）/);
  assert.doesNotMatch(footballHtml+nbaHtml,/用本場盤口|與本場同盤口|讓分後領先率|讓球全過率/);
  assert.match(footballHtml,/各場國際盤讓球已收錄 0／2 場，收齊八成後顯示過盤紀錄/);
  assert.match(nbaHtml,/Indexed Rookie.*Unmapped Rookie/);
  assert.doesNotMatch(nbaHtml,/球員編號|姓名未對照/);
  assert.doesNotMatch(words(footballHtml+nbaHtml),forbiddenPage);
  const legacy = {...nba,schema:1,names:nba.names.toReversed(),sides:nba.sides.toReversed()};
  const renderForComparison = data => render(hoops,nbaTeam,data).replace(/pa-detail-content-\d+/g,'pa-detail-content-ID');
  assert.equal(renderForComparison(legacy),renderForComparison(nba));
  const withoutVenueAverages = structuredClone(nba);
  for (const period of ['final','reg']) {
    delete withoutVenueAverages.leagueAverages[period].result;
    delete withoutVenueAverages.leagueAverages[period].spread;
  }
  const oldHtml = render(hoops,nbaTeam,withoutVenueAverages);
  for (const id of ['moneyline','spread']) {
    const section = oldHtml.split('id="'+id+'"')[1].split('<details')[0];
    const highlight = oldHtml.split('data-pa-highlight="'+id+'"')[1].split('</li>')[0];
    assert.doesNotMatch(section+highlight,/聯盟|data-pa-average/);
  }
  assert.match(oldHtml.split('id="margin"')[1],/聯盟平均.*累積中/);
  assert.equal((await load(root,noMatch.id)).sides[0].games.length,0);
  await verifyPregameData(root,today);
  assert.equal(await commitPlan({dataDir:root,baselineDir:join(root,'baseline'),now}),'full');
  await rm(join(root,'pregame-analysis','100.json'));
  const warnings = [], warn = console.warn;
  console.warn = message => warnings.push(String(message));
  try { await verifyPregameData(root,today); } finally { console.warn = warn; }
  assert.ok(warnings.some(message => /缺少 100/.test(message)),'缺檔應警告而不擋更新');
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
  const coverCaption = /讓球後兩隊理論上各半，過盤率偏高/;
  assert.doesNotMatch(html,/讓球時 過|受讓時 過|開大 6\.5/);
  assert.doesNotMatch(html,coverCaption);
  assert.match(html,/10／13 場，收齊八成後顯示過盤紀錄/);
  data.sides[1].venueMarkets = stats;
  html = render(football,footballLeague,data);
  assert.match(html,coverCaption);
  assert.match(html,/讓球時 過 1\.5／共 5 場（30%）<small>走盤 1 場・半走 2 場・未過 1\.5 場/);
  assert.match(html,/受讓時 過 0／共 5 場（0%）/);
  assert.match(html,/開大 6\.5／10 場（65%）<small>走盤 1 場・半走 2 場・開小 1\.5 場/);
  data.sides[1].venueMarkets = venueMarkets([...favorite.slice(0,4),noLine],0,'full');
  html = render(football,footballLeague,data);
  assert.match(html,/讓球時 <span class="pa-muted">累積中（4 場）/);
  assert.doesNotMatch(html,coverCaption);
  data.sides[1].oppositeVenueMarkets = venueMarkets(dog,0,'full');
  html = render(football,footballLeague,data);
  assert.match(html,/受讓時 過 0／共 5 場（0%）/);
  assert.match(html,coverCaption);
});

test('頁面有舊分頁錨點、玩法順序、繁中文案與缺資料格式',() => {
  const {render} = globalThis.Phase1Pregame;
  const soccer = render(football,footballLeague,null,{corners:'<div class="football-corners">原角球表</div>'});
  const nba = render(hoops,nbaTeam,null);
  const soccerSections = ['moneyline','spread','total','periods','parity','scores','corners','tab-recent','tab-live'];
  const nbaSections = ['rest','moneyline','spread','total','tab-periods','team-score','parity','margin','highest','tab-open','tab-recent','tab-lineup','tab-live'];
  assertCaptions(soccer,soccerSections);
  assertCaptions(nba,nbaSections);
  assertCaptions(render(hoops,nbaTeam,null,{result:'<p>終場比分</p>'}),nbaSections);
  assert.match(soccer,/<h3>傷停與停賽<\/h3><span class="pa-caption">[^<]+<\/span>/);
  assert.match(nba,/<h3>傷兵名單<\/h3><span class="pa-caption">[^<]+<\/span><details class="pa-detail"/);
  assert.equal([...soccer.matchAll(/class="football-corners"/g)].length,1);
  assert.match(nba,/id="tab-players"/);
  assert.match(nba,/id="tab-live"/);
  assert.match(nba,/data-pa-mode="final" aria-pressed="true">含延長/);
  assert.match(nba,/國際盤全場過盤與開大依含延長的終場比分結算/);
  for (const html of [soccer,nba]) {
    assert.deepEqual([...html.matchAll(/data-pa-highlight="([^"]+)"/g)].map(([,id]) => id),['moneyline','spread','total']);
    assert.doesNotMatch(html,/本季客隊看客場、主隊看主場|狀態 已收錄|觀測時間|延長賽口徑待確認/);
  }
  assert.doesNotMatch(render({...football,status:'scheduled'},footballLeague,null),/id="tab-live"/);
  assert.match(soccer,/尚未收錄/);
  assert.doesNotMatch(render({...football,away:{name:'Unknown FC'}},footballLeague,null),/Unknown FC/);
  assert.doesNotMatch(words(soccer+nba),forbiddenPage);
});

test('Chrome 390 玩法捷徑單列橫滑，錨點標題可見，主客隊比較隨全場模式更新',
  {skip:!browserAvailable()},async t => {
    const root = await writeInputs(t);
    await writePregameData(root,now);
    const soccerAnalysis = await load(root,football.id);
    const soccerVisitor = soccerAnalysis.sides[0].scopes.venue.periods.full;
    Object.assign(soccerVisitor,{n:7,for:0.71,against:1.29,result:{n:7,counts:[5,1,1]}});
    soccerAnalysis.baseline[0][0].result = {n:20,counts:[14,1,5]};
    const hoopsAnalysis = await load(root,hoops.id);
    hoopsAnalysis.current.total.taiwan.at(-1).first = '2026-12-04T15:25:00Z';
    Object.assign(hoopsAnalysis.current.total.international.at(-1),{
      first:'2026-12-04T15:30:00Z',last:'2026-12-04T15:40:00Z',
    });
    for (const side of hoopsAnalysis.sides) {
      for (const [period,hits,points,allowed] of [['final',5,110,100],['reg',2,101,98]]) {
        for (const scope of ['venue','season']) {
          const stats = side.scopes[scope].periods[period];
          Object.assign(stats,{n:7,for:points,against:allowed,total:points+allowed,
            result:{n:7,counts:[hits,0,7-hits]},parity:{n:7,counts:[hits,7-hits]}});
        }
      }
    }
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
      const {pathname} = new URL(route.request().url());
      const file = pathname.slice(1) || 'index.html';
      if (file === 'data/today.json') return route.fulfill({json:{...today,schema:1,tomorrow:'2026-12-06',lottery:[]}});
      if (file === 'data/status.json') return route.fulfill({json:raw['status.json']});
      if (file === 'data/pregame-analysis/100.json') return route.fulfill({json:soccerAnalysis});
      if (file === 'data/pregame-analysis/200.json') return route.fulfill({json:hoopsAnalysis});
      if (file.startsWith('data/')) return route.fulfill({json:null});
      if (file === 'index.html' || /^assets\/[a-z0-9-]+\.(?:js|css)$/.test(file)) {
        const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
        return route.fulfill({body:await readFile(new URL(file,site)),contentType:type+'; charset=utf-8'});
      }
      return route.fulfill({json:{}});
    });
    await page.goto('https://phase1-pregame.test/?game=200#tab-players');
    await page.locator('#tab-players details[open]').waitFor();
    const assertDisclosureState = () => page.waitForFunction(() => {
      const summaries = [...document.querySelectorAll('details.pa-detail > summary')];
      const ids = summaries.map(summary => summary.getAttribute('aria-controls'));
      return summaries.length > 0 && new Set(ids).size === summaries.length && summaries.every((summary,i) => {
        const panel = summary.parentElement;
        const content = panel.querySelector(':scope > div.pa-detail-content');
        return ids[i] && content?.id === ids[i] && document.getElementById(ids[i]) === content &&
          summary.getAttribute('aria-expanded') === String(panel.open);
      });
    },null,{timeout:2000});
    await assertDisclosureState();
    const mode = label => page.getByRole('button',{name:label,exact:true});
    const graphs = id => page.locator(`#${id} > .pa-comparison, #${id} > .pa-market-overview > :is(.pa-comparison,.pa-venue-stats)`).allTextContents();
    const highlights = id => page.locator(`[data-pa-highlight="${id}"] .pa-highlight-comparison`);
    await page.locator('[data-pa-highlight="total"] .pa-venue-stats').filter({hasText:/場均總得分 210/}).waitFor();
    const highlightUpdate = page.locator('.pa-highlights-heading time');
    const totalHistory = page.locator('#total .pa-odds-history');
    assert.equal(await highlightUpdate.textContent(),'12/04 23:40 更新');
    assert.equal(await page.locator('.pa-highlights time').count(),1);
    assert.deepEqual(await page.locator('[data-pa-highlight="total"] .pa-odds-table thead th').allTextContents(),
      ['盤別','盤口','大','小']);
    assert.deepEqual(await page.locator('[data-pa-highlight="total"] .pa-odds-table tbody th').allTextContents(),
      ['運彩盤','國際盤']);
    assert.deepEqual(await totalHistory.locator('th[scope="col"]').allTextContents(),
      ['賽前盤口','盤口','大','小','更新時間','賽前盤口','盤口','大','小','更新時間']);
    assert.deepEqual(await totalHistory.last().locator('.pa-odds-update').allTextContents(),
      ['','12/04 23:30 更新 12/04 23:40 更新']);
    assert.equal(await mode('含延長').getAttribute('aria-pressed'),'true');
    const benchmarks = id => page.locator(`#${id} .pa-bar-row[data-pa-average]`).allTextContents();
    assert.deepEqual(await benchmarks('moneyline'),['聯盟客隊平均0%（0／2 場）','聯盟主隊平均100%（2／2 場）']);
    const records = await page.locator('#spread .pa-venue-record, #total .pa-venue-record').allTextContents();
    assert.ok(records.length > 0 && records.every(text => text.includes('累積中') && !text.includes('%')));
    assert.match(await page.locator('#spread .pa-venue-stats').first().textContent(),/紐約 客場 場均得 110／失 100/);
    const comparison = side => page.locator(`#moneyline .pa-bar-row[data-pa-side="${side}"] small`).textContent();
    assert.equal(await comparison('away'),'高於平均');
    assert.equal(await comparison('home'),'低於平均');
    const half = await graphs('tab-periods'), highest = await graphs('highest'), opening = await graphs('tab-open');
    const full = await Promise.all(['moneyline','spread','total','team-score','parity','margin'].map(graphs));
    const totalLines = page.locator('#total > .pa-market-overview > .pa-lines');
    const lines = await totalLines.textContent();
    assert.deepEqual(await totalLines.locator('tbody tr').allTextContents(),[
      '無變動205.5 分1.751.8512/04 23:25 更新','較早204.5 分——','最新206.5 分1.881.9012/04 23:40 更新',
    ]);
    const priceRows = '[data-pa-highlight="total"] .pa-odds-table tbody tr';
    assert.ok(await page.locator(priceRows).evaluateAll(rows => rows.every(row => {
      const [over,under] = [...row.querySelectorAll('.pa-odds-price b')];
      return over && under && getComputedStyle(over).fontSize === '18px' &&
        Math.abs(over.parentElement.offsetWidth-under.parentElement.offsetWidth) < 1 &&
        under.getBoundingClientRect().left-over.getBoundingClientRect().right >= 4;
    })));
    assert.equal(await page.locator('[data-pa-highlight="moneyline"] .pa-highlight-team').count(),2);
    assert.equal(await page.locator('.preview-bar').evaluate(node => node.getBoundingClientRect().height),20);
    assert.ok(await page.locator('.pa-nav').evaluate(node =>
      node.compareDocumentPosition(document.querySelector('.pa-highlights')) & Node.DOCUMENT_POSITION_FOLLOWING));
    const more = page.getByRole('button',{name:'顯示更多玩法捷徑'});
    await more.click();
    assert.ok(await page.locator('.pa-nav').evaluate(menu => menu.scrollLeft > 0));
    assert.equal(await page.locator('.pa-standings-link').getAttribute('href'),'?view=standings&league=nba');
    await mode('只算四節').click();
    assert.equal(await mode('只算四節').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#tab-players details[open]').count(),1);
    await assertDisclosureState();
    assert.match(await page.locator('[data-pa-highlight="total"] .pa-venue-stats').textContent(),/場均總得分 199/);
    assert.deepEqual(await page.locator('#spread .pa-venue-record, #total .pa-venue-record').allTextContents(),records);
    assert.deepEqual(await benchmarks('moneyline'),['聯盟客隊平均0%（0／2 場）','聯盟主隊平均50%（1／2 場）']);
    for (const [i,id] of ['moneyline','spread','total','team-score','parity','margin'].entries()) {
      const reg = await graphs(id);
      assert.notDeepEqual(reg,full[i],id);
      assert.ok(reg.every(text => !text.replaceAll('國際盤・含延長','').includes('含延長')),id);
    }
    assert.deepEqual([await graphs('tab-periods'),await graphs('highest'),await graphs('tab-open')],[half,highest,opening]);
    assert.equal(await totalLines.textContent(),lines);
    await mode('含延長').click();
    assert.deepEqual(await Promise.all(['moneyline','spread','total','team-score','parity','margin'].map(graphs)),full);
    await page.locator('a[href="#tab-periods"]').click();
    assert.equal(new URL(page.url()).hash,'#tab-periods');
    assert.equal(await page.locator('#tab-periods h2').textContent(),'半場與各節');
    await page.evaluate(() => document.querySelectorAll('.pa-layout details').forEach(node => {node.open = true;}));
    await assertDisclosureState();
    const assertMobileMenu = async (hash,label) => {
      const nav = page.getByRole('navigation',{name:'玩法目錄'});
      const shortcut = nav.getByRole('link',{name:label,exact:true});
      assert.equal(await shortcut.getAttribute('href'),hash);
      const layout = await nav.evaluate(menu => {
        const links = [...menu.querySelectorAll('a')];
        return {
          viewport:[document.documentElement.clientWidth,document.documentElement.scrollWidth],
          rows:new Set(links.map(link => link.offsetTop)).size,
          scrollable:menu.scrollWidth > menu.clientWidth,
          labelsFit:links.every(link => link.scrollWidth === link.clientWidth),
          completeLabels:links.filter(link => !link.hasAttribute('data-pa-partial')).every(link => {
            const bounds = menu.getBoundingClientRect(), label = link.getBoundingClientRect();
            return label.left >= bounds.left - 1 && label.right <= bounds.right + 1;
          }),
        };
      });
      assert.deepEqual(layout,{viewport:[390,390],rows:1,scrollable:true,labelsFit:true,completeLabels:true});
      await shortcut.tap();
      await page.waitForFunction(hash => {
        const heading = document.querySelector(hash+' > h2');
        const {top,bottom} = heading.getBoundingClientRect();
        const nav = document.querySelector('.pa-nav').getBoundingClientRect();
        const tabbar = document.querySelector('.tabbar').getBoundingClientRect();
        return location.hash === hash && top >= 0 && bottom <= tabbar.top && nav.bottom <= top;
      },hash);
    };
    await assertMobileMenu('#tab-periods','半場與各節');
    assert.equal(await page.locator('section.pa-section').evaluateAll(sections =>
      sections.every(section => section.querySelectorAll(':scope > .pa-caption').length <= 1)),true);
    await page.goto('https://phase1-pregame.test/?game=100');
    await page.getByRole('heading',{name:'乙隊 對 甲隊',exact:true}).waitFor();
    await highlights('moneyline').filter({hasText:/71%\s*5／7 場/}).waitFor();
    assert.equal(await highlightUpdate.textContent(),'12/05 01:00 更新');
    assert.equal(await page.locator('.pa-highlights time').count(),1);
    assert.deepEqual(await totalHistory.locator('th[scope="col"]').allTextContents(),['賽前盤口','盤口','大','小']);
    assert.deepEqual(await highlights('moneyline').locator('thead th').allTextContents(),
      ['隊伍','本季勝率','和局率','聯賽平均']);
    assert.match(await page.locator('#tab-recent .pa-recent-summary').textContent(),/乙隊 近 2 場 1勝0和1負/);
    await page.locator('#tab-recent > details > summary').click();
    assert.equal(await page.locator('[data-pa-detail="recent-5"] > summary').evaluate(node =>
      getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.match(await highlights('moneyline').locator('td:nth-child(3)').first().textContent(),/14% 1／7 場/);
    await assertMobileMenu('#periods','上半場與半全場');
    assert.match(await page.locator('#moneyline .pa-bar-row[data-pa-side="away"]').textContent(),/71%（5／7 場）接近平均/);
    const tracks = await page.locator('#moneyline .pa-track').evaluateAll(nodes =>
      nodes.map(node => { const {left,right} = node.getBoundingClientRect(); return [left,right]; }));
    assert.ok(tracks.every(track => track[0] === tracks[0][0] && track[1] === tracks[0][1]));
    assert.ok(tracks.every(([left,right]) => right - left >= 200));
    assert.equal(await page.locator('.pa-highlights > ol > li').count(),3);
    assert.equal(await page.locator('#corners > .pa-caption').count(),0);
    const corners = page.locator('#corners .football-corners');
    assert.equal(await corners.count(),1);
    assert.equal(await corners.isVisible(),false);
    await page.locator('#corners > details > summary').click();
    assert.equal(await corners.isVisible(),true);
    assert.match(await page.locator('#corners > details > .pa-detail-content').textContent(),/少數比賽的角球次數/);
    assert.equal(await page.locator('#tab-live.gd > h2 + .pa-caption').isVisible(),true);
    const hiddenStats = page.locator('#moneyline th[scope="row"]').filter({hasText:'有盤口與比分'});
    assert.ok(await hiddenStats.count());
    assert.equal(await hiddenStats.first().isVisible(),false);
    assert.equal(await hiddenStats.evaluateAll(rows => rows.every(row => /^(看更多明細 ▼|收合 ▲)$/.test(row.closest('details')?.querySelector('summary').innerText))),true);
    const coverage = page.locator('#spread > details > .pa-detail-content > .pa-coverage');
    assert.equal(await coverage.isVisible(),false);
    assert.match(await coverage.textContent(),/各場國際盤讓球已收錄 0／2 場，收齊八成後顯示過盤紀錄/);
    await page.locator('#spread > details > summary').click();
    assert.equal(await coverage.isVisible(),true);
    await page.locator('#moneyline > details > summary').click();
    await assertDisclosureState();
    assert.equal(await hiddenStats.first().isVisible(),true);
    assert.match(await page.locator('#moneyline tbody').filter({hasText:'進攻／防守'}).textContent(),/場均進 0\.71／失 .*（7 場）/);
    const close = page.locator('#moneyline > details > summary');
    await close.scrollIntoViewIfNeeded();
    assert.ok((await page.locator('#moneyline > h2').boundingBox()).y < 0);
    await close.tap();
    await page.waitForFunction(() => {
      const section = document.querySelector('#moneyline');
      const title = section.querySelector('h2').getBoundingClientRect();
      return !section.querySelector(':scope > details').open &&
        title.top >= document.querySelector('.pa-nav-wrap').getBoundingClientRect().bottom &&
        title.bottom <= document.querySelector('.tabbar').getBoundingClientRect().top;
    });
    assert.equal(await close.getAttribute('aria-expanded'),'false');
    assert.deepEqual(errors,[]);
  });

test('Chrome 原生摺疊在無 JavaScript 時可用鍵盤切換，按鈕在明細下方並公布展開狀態',
  {skip:!browserAvailable()},async t => {
    const {chromium} = createRequire(import.meta.url)('playwright-core');
    const executablePath = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome',
      '/usr/bin/chromium'].find(existsSync);
    const browser = await chromium.launch({executablePath});
    t.after(() => browser.close());
    const styles = await Promise.all(['home.css','pregame.css'].map(file =>
      readFile(new URL('../assets/'+file,import.meta.url),'utf8')));
    const html = globalThis.Phase1Pregame.render(hoops,nbaTeam,null);
    const page = await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">'+
      '<style>'+styles.join('\n')+'</style><main class="wrap"><article class="pa-page">'+html+'</article></main>');
    const ax = await page.context().newCDPSession(page);
    const {root} = await ax.send('DOM.getDocument');
    for (const selector of ['#rest > details','[data-pa-detail="nba-injuries"]']) {
      const summarySelector = selector+' > summary';
      const button = page.locator(summarySelector);
      const panel = page.locator(selector);
      const content = panel.locator(':scope > .pa-detail-content');
      const {nodeId} = await ax.send('DOM.querySelector',{nodeId:root.nodeId,selector:summarySelector});
      const expanded = async () => {
        const {nodes} = await ax.send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
        return nodes[0].properties.find(property => property.name === 'expanded').value.value;
      };
      assert.equal(await button.innerText(),'看更多明細 ▼');
      assert.equal(await expanded(),false);
      await button.press('Enter');
      assert.equal(await expanded(),true);
      assert.equal(await button.innerText(),'收合 ▲');
      assert.equal(await button.evaluate(node => getComputedStyle(node).outlineStyle),'solid');
      const buttonBox = await button.boundingBox();
      const contentBox = await content.boundingBox();
      assert.ok(buttonBox.height >= 44);
      assert.equal(buttonBox.width,(await panel.boundingBox()).width);
      assert.ok(buttonBox.y >= contentBox.y+contentBox.height-1);
    }
    const injuryButton = page.locator('[data-pa-detail="nba-injuries"] > summary');
    await injuryButton.press('Space');
    assert.equal(await injuryButton.innerText(),'看更多明細 ▼');
    assert.equal(await page.getByRole('heading',{name:'傷兵名單',exact:true}).isVisible(),true);
    await page.locator('#rest > details > summary').press('Space');
    assert.equal(await page.locator('#rest > details[open]').count(),0);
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
  assert.match(html,/讓球時 過 2\.5／共 5 場/);
  assert.doesNotMatch(html,/開大 4／/);
  assert.doesNotMatch(JSON.stringify(actual)+html,/private-fixture-provider|lineKind|marketSources/);
  games[4].international.close.total = 2.75;
  await writeFile(path,JSON.stringify({games}));
  await writePregameData(root,next);
  const updated = await load(root,'100');
  html = render(football,footballLeague,updated);
  assert.match(html,/開大 2\.5／5 場/);
  assert.deepEqual(updated.current,baseline.current);
  assert.doesNotMatch(JSON.stringify(updated)+html,/private-fixture-provider|lineKind|marketSources/);
});
