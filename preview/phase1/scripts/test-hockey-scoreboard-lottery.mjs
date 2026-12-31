import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { SCOREBOARD } from '../../../football/scripts/official-odds.mjs';
import { captureLotteryLines } from './fetch-lottery-lines.mjs';
import { commitPlan, updateHockey } from './build-phase1.mjs';
import { mergeHockeyLottery, pairScoreboardHockey, scoreboardHockeyMarket, syncHockeyV2Lottery } from './hockey-lottery.mjs';
import { parseTaiwanMarket } from './odds.mjs';

const dates = ['2027-01-01','2027-01-02'];
const at = '2026-12-31T16:15:00.000Z';
const older = '2026-12-31T15:00:00.000Z';
const code = '4410';
const list = '/events?sport=ice_hockey';
const page2 = list + '&offset=12';
const pathFor = (date,code) => `/events/ice_hockey/${date}/jbot-ice-${date}-${code}`;
const first = {id:'nhl-2026020644',start:'2026-12-31T19:00:00.000Z',status:'scheduled',sport:'hockey',
  away:{key:'MTL',name:'蒙特婁加拿大人'},home:{key:'TBL',name:'坦帕灣閃電'},score:null};
const tomorrow = {id:'nhl-2026020651',start:'2027-01-01T20:00:00.000Z',status:'scheduled',sport:'hockey',
  away:{key:'BOS',name:'波士頓棕熊'},home:{key:'CHI',name:'芝加哥黑鷹'},score:null};
const emptySides = {away:[],home:[]};
const season = {played:0,periodAvgFor:[],periodAvgAgainst:[],marginBuckets:{}};
const teamForm = {season,last5:season,last10:season,rows:[]};
const oddsStats = {text:'1 過 2 倒',totalText:'1 大 2 小',rows:[]};
const featured = {
  match:{id:first.id.slice(4),scoreboard:{start:first.start,status:'未開賽'},away:first.away,home:first.home,
    league:'NHL 北美冰球',taiwanDate:'2027/01/01',taiwanTime:'03:00'},
  compareHeader:{away:first.away.name,home:first.home.name},goalies:{away:[{},{}],home:[{},{}],awayOther:[],homeOther:[]},
  injuries:emptySides,venueForm:{away:season,home:season,awayRows:[],homeRows:[]},h2h:{games:[]},
  form:{away:teamForm,home:teamForm},rest:{away:{},home:{}},skaters:emptySides,notes:{sample:''},
  odds:{taiwan:'尚未開盤',international:'大小 6.5',away:oddsStats,home:oddsStats}
};
const previous = {code,availability:'open',updatedAt:older,markets:{
  spread:{line:-2,prices:{away:1.35,home:3.35}}, total:{line:6.5,prices:{over:1.98,under:1.62}},
  firstPeriodTotal:{line:1.5,prices:{over:1.65,under:1.89}}
}};
const card = (path,game,tournament='國家冰球聯盟',away=game.away.name) => `<li>
  <time datetime="${game.start}"></time><div><span class="events_league__test">冰球 · ${tournament}</span><span> · 未開賽</span></div>
  <span class="editorial_away__test">${away}</span><span class="editorial_home__test">${game.home.name}</span>
  <a data-event-details="true" href="${path}">賽事詳情</a></li>`;
const table = (name,rows) => `<h3>${name}</h3><table>${rows.map(([label,opening,current]) =>
  `<tr><th>${label}</th><td>${opening}</td><td>${current}</td></tr>`).join('')}</table>`;
// 站主工作單 4410 的最新盤，加上本機樣本中以「—」表示的和局欄位。
const spread = table('讓分',[['盤口',-2,1],['客隊',1.35,2.65],['主隊',3.35,1.45],['和局','—','—']]);
const moneyline = table('不讓分',[['客隊','—',2.15],['主隊','—',2.25],['和局','—','—']]);
const total = table('大小分',[['盤口',6.5,5.5],['大','—',1.73],['小','—',1.77]]);
const detail = (path,html) => `<header data-event-detail="${path}"></header>${html}`;
const asRow = game => ({away:game.away.name,home:game.home.name,start:game.start,date:dates[0],capturedAt:at});

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'hockey-scoreboard-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  t.mock.timers.enable({apis:['Date'],now:new Date(at)});
  const options = {source:'scoreboard',sports:['nhl'],dataDir:join(root,'data'),lock:join(root,'lottery.lock'),
    oddsFile:join(root,'football-odds.json'),days:2};
  const hockeyFile = join(options.dataDir,'hockey.json');
  const v2 = join(options.dataDir,'hockey-v2/games',first.id + '.json');
  const feature = join(options.dataDir,'hockey-v2-preview.json');
  const write = (file,value) => writeFile(file,JSON.stringify(value));
  const read = async file => JSON.parse(await readFile(file,'utf8'));
  await mkdir(dirname(v2),{recursive:true});
  await write(hockeyFile,{schema:1,date:dates[0],tomorrow:dates[1],updatedAt:older,
    games:[{...first,hockey:{taiwan:previous,international:{}}},{...tomorrow,hockey:{taiwan:null,international:{}}}]});
  await Promise.all([write(v2,featured),write(feature,featured),write(options.oddsFile,{})]);
  return {options,hockeyFile,v2,feature,write,read};
}

test('冰球配對使用既有別名，拒絕陌生、主客對調、跨日及多場同時相符', () => {
  const row = {...asRow(tomorrow),date:dates[1],away:'波士頓熊'};
  assert.equal(pairScoreboardHockey(row,[first,tomorrow]).game,tomorrow);
  for (const invalid of [{...row,away:'沒收錄的名稱'},{...row,away:row.home,home:row.away},{...row,date:dates[0]}]) {
    assert.ok(pairScoreboardHockey(invalid,[first,tomorrow]).reason);
  }
  assert.match(pairScoreboardHockey(row,[tomorrow,{...tomorrow,id:'nhl-123'}]).reason,/多筆/);
});

test('4410 採用最新三主盤，拒絕靠開盤、單節或不完整的賠率補值', () => {
  const parse = html => scoreboardHockeyMarket({code,capturedAt:at,odds:parseTaiwanMarket(html,code)});
  assert.deepEqual(parse(spread+moneyline+total).markets,{
    spread:{line:1,prices:{home:1.45,away:2.65},updatedAt:at},
    moneyline:{line:null,prices:{home:2.25,away:2.15},updatedAt:at},
    total:{line:5.5,prices:{over:1.73,under:1.77},updatedAt:at}
  });
  const partialTotal = table('大小分',[['盤口',6.5,5.5],['大',1.73,'—'],['小',1.77,1.77]]);
  const partial = parse(spread+partialTotal+table('第1節大小分',[['盤口',1.5,2.5],['大',1.73,1.76],['小',1.77,1.77]]));
  assert.deepEqual(Object.keys(partial.markets),['spread']);
  assert.equal(Object.keys(parse(spread+spread).markets).length,0);
  const merged = mergeHockeyLottery(previous,partial);
  assert.deepEqual(merged.markets.total,{...previous.markets.total,updatedAt:older});
  assert.deepEqual(merged.markets.firstPeriodTotal,{...previous.markets.firstPeriodTotal,updatedAt:older});
  assert.equal(merged.updatedAt,undefined);
});

test('一次抓台北今天和明天，略過其他聯盟，兩套 NHL 單場頁及重建保留各玩法時間',async t => {
  const {options,hockeyFile,v2,feature,write,read} = await setup(t);
  const a = pathFor(dates[0],code), b = pathFor(dates[1],code);
  const pages = new Map([
    [list,card(a,first) + card(pathFor(dates[0],'4499'),first,'大陸冰球聯盟') +
      `<nav aria-label="接下來的賽事分頁"><a href="${page2.replace('&','&amp;')}">下一頁</a></nav>`],
    [page2,card(a,first) + card(b,tomorrow,'國家冰球聯盟','波士頓熊')],
    [a,detail(a,spread+moneyline)],
    [b,detail(b,total)]
  ]);
  const calls = [];
  const report = await captureLotteryLines({...options,fetcher:async (url,init) => {
    assert.equal(new URL(url).origin,SCOREBOARD);
    assert.equal(init.redirect,'manual');
    assert.deepEqual(init.headers,{Accept:'text/html'});
    const path = url.slice(SCOREBOARD.length);
    assert.ok(pages.has(path),path);
    calls.push(path);
    return new Response(pages.get(path));
  }});
  assert.deepEqual(report.dates,dates);
  assert.deepEqual(report.unmatched,[]);
  assert.deepEqual(calls,[...pages.keys()]);
  const quote = (await read(hockeyFile)).games[0].hockey.taiwan;
  assert.equal(quote.code,code);
  assert.deepEqual(quote.markets.spread,{line:1,prices:{home:1.45,away:2.65},updatedAt:at});
  assert.deepEqual(quote.markets.total,{...previous.markets.total,updatedAt:older});
  assert.ok(!Object.hasOwn(quote,'updatedAt'));
  assert.equal((await read(hockeyFile)).games[1].hockey.taiwan.markets.total.line,5.5);
  for (const file of [v2,feature]) {
    const rebuilt = await read(file);
    assert.deepEqual(rebuilt.odds.taiwan,quote);
    assert.deepEqual(rebuilt.odds.international,featured.odds.international);
    assert.deepEqual(rebuilt.odds.away,featured.odds.away);
    assert.deepEqual(rebuilt.odds.home,featured.odds.home);
    assert.deepEqual(rebuilt.form,featured.form);
  }

  const baseline = join(options.dataDir,'baseline');
  await mkdir(baseline);
  // 模擬批次覆寫衍生資料，僅留下戰情室保存檔。
  await Promise.all([write(v2,featured),write(feature,featured),rm(hockeyFile)]);
  assert.equal(await commitPlan({dataDir:options.dataDir,baselineDir:baseline,now:new Date(at)}),'full');
  await syncHockeyV2Lottery(options.dataDir);
  assert.deepEqual((await read(v2)).odds.taiwan,quote);
  const upcoming = game => ({id:game.id.slice(4),date:game.start,competitions:[{
    status:{type:{name:'STATUS_SCHEDULED'}},competitors:['away','home'].map(homeAway => ({homeAway,team:{abbreviation:game[homeAway].key}}))
  }]});
  const offline = async (item,source,url,decode,parse) => item.startsWith('hockey.schedule.') ?
    {data:parse({events:url.endsWith('20261231') ? [upcoming(first)] : url.endsWith('20270101') ? [upcoming(tomorrow)] : []})} : {data:null};
  const rebuilt = await updateHockey({date:dates[0],stamp:at,request:offline,dataDir:options.dataDir});
  assert.deepEqual(rebuilt.snapshot.games.find(game => game.id === first.id).hockey.taiwan,quote);
  const baselineGame = {...rebuilt.snapshot.games[0],hockey:{...rebuilt.snapshot.games[0].hockey,taiwan:null}};

  const app = {innerHTML:'',querySelector:() => null,querySelectorAll:() => []};
  const element = {setAttribute() {},getAttribute:() => null};
  const document = {getElementById:() => app,querySelector:() => null,querySelectorAll:() => [],
    head:{appendChild() {}},createElement:() => element,documentElement:element};
  const context = createContext({document,URLSearchParams,location:{search:'?game='+first.id},__V2_PRERENDER__:true});
  for (const file of ['v2-common.js','hockey-v2.js','hockey.js']) {
    runInContext(await readFile(new URL('../assets/'+file,import.meta.url),'utf8'),context);
  }
  context.HockeyV2.render(await read(v2));
  const markup = app.innerHTML;
  assert.match(markup,/台灣運彩盤（正規 60 分鐘）/);
  assert.match(markup,/運彩編號<\/span><strong[^>]*>4410/);
  assert.match(markup,/讓分<\/span><strong[^>]*>主隊 \+1 球・客隊 2\.65・主隊 1\.45・0?1\/0?1\s+00:15 擷取/);
  assert.match(markup,/大小分<\/span><strong[^>]*>6\.5 球・大 1\.98・小 1\.62・12\/31\s+23:00 擷取/);
  assert.doesNotMatch(markup,/\[object Object\]/);
  const preview = context.Phase1Hockey;
  const legacy = preview.marketDetail(rebuilt.snapshot.games[0]);
  assert.match(legacy,/讓分<\/dt><dd>[^<]+<time datetime="2026-12-31T16:15:00.000Z"/);
  assert.match(legacy,/大小<\/dt><dd>[^<]+<time datetime="2026-12-31T15:00:00.000Z"/);
  assert.equal(preview.panels(rebuilt.snapshot.games[0],['蒙特婁加拿大人','坦帕灣閃電']).form,
    preview.panels(baselineGame,['蒙特婁加拿大人','坦帕灣閃電']).form);
});

test('冰球詳情遇到 HTTP 200 驗證頁，捨棄該球種前面已取的盤口，足球仍可保存',async t => {
  const {options,hockeyFile,v2,write} = await setup(t);
  const footballList = '/events?sport=football';
  const footballPath = '/events/football/2026-12-07/jbot-ftb-2026-12-07-1015';
  const boxFixture = name => readFile(new URL(`fixtures/esl-box-${name}.html`,import.meta.url),'utf8');
  // 避免改動既有足球 HTML 結構，僅將日期移到測試時段內。
  const current = body => body.replaceAll('2026-12-07',dates[0]).replaceAll('2026-12-06T','2026-12-31T');
  const soccer = {espnId:'401879209',start:'2026-12-31T16:30:00.000Z',status:'scheduled',
    away:{id:'359',key:'arsenal'},home:{id:'367',key:'tottenham hotspur'}};
  await write(join(options.dataDir,'today.json'),{leagues:[{id:'eng.1',games:[soccer]}]});
  const a = pathFor(dates[0],code), b = pathFor(dates[1],code), c = pathFor(dates[1],'4420');
  const pages = new Map([
    [list,card(a,first) + card(b,tomorrow) + card(c,tomorrow)],
    [footballList,current(await boxFixture('football-list'))],
    [a,detail(a,spread)],
    [b,'<main>Verify you are human</main>'],
    [current(footballPath),current(await boxFixture('football-event'))]
  ]);
  const snapshots = await Promise.all([hockeyFile,v2].map(file => readFile(file,'utf8')));
  const calls = [];
  const result = await captureLotteryLines({...options,sports:['nhl','football'],fetcher:async url => {
    const path = url.slice(SCOREBOARD.length);
    assert.ok(pages.has(path),path);
    calls.push(path);
    return new Response(pages.get(path));
  }});
  assert.deepEqual(calls,[...pages.keys()]);
  assert.deepEqual(result.games,{nhl:0,football:1});
  assert.match(result.blockedSports.nhl,/HTTP 200/);
  assert.match(await readFile(options.lock + '.blocked','utf8'),/^scoreboard:nhl:/);
  assert.deepEqual(await Promise.all([hockeyFile,v2].map(file => readFile(file,'utf8'))),snapshots);
});
