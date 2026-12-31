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
import { teamName } from './hockey.mjs';
import { parseTaiwanList, parseTaiwanMarket } from './odds.mjs';

const dates = ['2027-01-01','2027-01-02'];
const at = '2026-12-31T16:15:00.000Z';
const older = '2026-12-31T15:00:00.000Z';
const code = '4410';
const list = '/events?sport=ice_hockey';
const page2 = list + '&scheduleOffset=12';
const scheduleNext = page2 + '#today-schedule';
const scoresNext = list + '&scoreOffset=12#confirmed-results';
const full = list + '&offset=0';
const historyNext = full + '&pastOffset=20';
const pathFor = (date,code) => `/events/ice_hockey/${date}/jbot-ice-${date}-${code}`;
const first = {id:'nhl-2026020644',start:'2026-12-31T19:00:00.000Z',status:'scheduled',sport:'hockey',
  away:{key:'MTL',name:'蒙特婁加拿大人'},home:{key:'TBL',name:'坦帕灣閃電'},score:null};
const tomorrow = {id:'nhl-2026020651',start:'2027-01-01T20:00:00.000Z',status:'scheduled',sport:'hockey',
  away:{key:'BOS',name:'波士頓棕熊'},home:{key:'CHI',name:'芝加哥黑鷹'},score:null};
const utah = {id:'nhl-2026020647',start:'2026-12-31T23:00:00.000Z',status:'scheduled',sport:'hockey',
  away:{key:'COL',name:'科羅拉多雪崩'},home:{key:'UTA',name:'猶他猛獁'},score:null};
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
const link = (href,title) => `<a href="${href.replaceAll('&','&amp;')}">${title}</a>`;
const pagination = (label,href) => `<nav class="pagination" aria-label="${label}">${link(href,'下一頁')}</nav>`;
const scores = pagination('完賽比分分頁',scoresNext);
const history = pagination('歷史賽事分頁',historyNext);
const schedule = pagination('今日賽程分頁',scheduleNext);
const fullLink = link(full,'完整賽程與歷史賽事 →');
const table = (name,rows) => `<h3>${name}</h3><table>${rows.map(([label,opening,current]) =>
  `<tr><th>${label}</th><td>${opening}</td><td>${current}</td></tr>`).join('')}</table>`;
// 站主工作單 4410 的最新盤，加上本機樣本中以「—」表示的和局欄位。
const spread = table('讓分',[['盤口',-2,1],['客隊',1.35,2.65],['主隊',3.35,1.45],['和局','—','—']]);
const moneyline = table('不讓分',[['客隊','—',2.15],['主隊','—',2.25],['和局','—','—']]);
const total = table('大小分',[['盤口',6.5,5.5],['大','—',1.73],['小','—',1.77]]);
const detail = (path,html) => `<header data-event-detail="${path}"></header>${html}`;
const asRow = game => ({away:game.away.name,home:game.home.name,start:game.start,date:dates[0],capturedAt:at});

const app = {innerHTML:'',querySelector:() => null,querySelectorAll:() => []};
const element = {setAttribute() {},getAttribute:() => null};
const document = {getElementById:() => app,querySelector:() => null,querySelectorAll:() => [],
  head:{appendChild() {}},createElement:() => element,documentElement:element};
const context = createContext({document,URLSearchParams,location:{search:'?game='+first.id},__V2_PRERENDER__:true});
for (const file of ['v2-common.js','hockey-markets.js','hockey-v2.js','hockey.js']) {
  runInContext(await readFile(new URL('../assets/'+file,import.meta.url),'utf8'),context);
}
const legacy = context.Phase1Hockey;
const marketRow = (markup, label) =>
  [...markup.matchAll(/<tr><th scope="row">([\s\S]*?)<\/tr>/g)]
    .find(([, header]) => header.startsWith(label + '<'))?.[0];
const times = markup => [...markup.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/g)]
  .map(([,at,text]) => [at,text.replace(/\s+/g,' ')]);

async function setup(t, today = first) {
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
    games:[{...today,hockey:{taiwan:today === first ? previous : null,international:{}}},
      {...tomorrow,hockey:{taiwan:null,international:{}}}]});
  await Promise.all([write(v2,featured),write(feature,featured),write(options.oddsFile,{})]);
  return {options,hockeyFile,v2,feature,write,read};
}

test('賽前分頁依標籤或網址辨識，排除完賽比分和歷史分頁', () => {
  const prefix = card(pathFor(dates[0],code),first);
  assert.equal(parseTaiwanList(prefix + scores + schedule + fullLink).next,scheduleNext);
  assert.equal(parseTaiwanList(prefix + fullLink).fullList,full);
  assert.equal(parseTaiwanList(prefix + scores + history).next,undefined);
  assert.equal(parseTaiwanList(prefix + pagination('更多冰球',historyNext)).next,undefined);
  assert.equal(parseTaiwanList(prefix + pagination('更多冰球',scoresNext)).next,undefined);
  assert.equal(parseTaiwanList(prefix + pagination('更多冰球',page2)).next,page2);
  const bothOffsets = page2 + '&scoreOffset=12#today-schedule';
  assert.equal(parseTaiwanList(prefix + pagination('更多冰球',bothOffsets)).next,bothOffsets);
  const unknown = list + '&cursor=abc';
  assert.equal(parseTaiwanList(prefix + pagination('更多冰球',unknown)).unknownNext,unknown);
});

test('分頁僅變更網址片段時，不會重複請求同一頁',async t => {
  const {options} = await setup(t);
  const calls = [];
  await assert.rejects(captureLotteryLines({...options,fetcher:async url => {
    calls.push(url);
    return new Response(pagination('今日賽程分頁',list + '#today-schedule'));
  }}),/分頁重複/);
  assert.deepEqual(calls,[SCOREBOARD + list]);
});

test('冰球配對使用既有別名，拒絕陌生、主客對調、跨日及多場同時相符', () => {
  const row = {...asRow(tomorrow),date:dates[1],away:'波士頓熊'};
  assert.equal(pairScoreboardHockey(row,[first,tomorrow]).game,tomorrow);
  for (const invalid of [{...row,away:'沒收錄的名稱'},{...row,away:row.home,home:row.away},{...row,date:dates[0]}]) {
    assert.ok(pairScoreboardHockey(invalid,[first,tomorrow]).reason);
  }
  assert.match(pairScoreboardHockey(row,[tomorrow,{...tomorrow,id:'nhl-123'}]).reason,/多筆/);
});

test('NHL 優先讀完整賽程，配對 4460 猶他猛瑪象和次日賽事，各詳情只取一次',async t => {
  const {options,hockeyFile,read} = await setup(t,utah);
  const a = pathFor(dates[0],'4460'), b = pathFor(dates[1],'4480');
  const matchup = card(a,utah).replace(utah.home.name,'猶他猛瑪象');
  const pages = new Map([
    [list,matchup + schedule + scores + fullLink],
    [full,matchup + card(b,tomorrow) + history],
    [a,detail(a,moneyline)],
    [b,detail(b,total)]
  ]);
  const calls = [];
  const report = await captureLotteryLines({...options,fetcher:async url => {
    assert.equal(new URL(url).origin,SCOREBOARD);
    const path = url.slice(SCOREBOARD.length);
    assert.ok(pages.has(path),path);
    calls.push(path);
    return new Response(pages.get(path));
  }});
  assert.deepEqual(calls,[...pages.keys()]);
  assert.deepEqual(report.unmatched,[]);
  assert.equal(teamName('UTA').name,'猶他猛獁');
  const {games} = await read(hockeyFile);
  assert.equal(games.find(game => game.id === utah.id).hockey.taiwan.code,'4460');
  assert.equal(games.find(game => game.id === tomorrow.id).hockey.taiwan.code,'4480');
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
  assert.deepEqual(mergeHockeyLottery(merged,partial),merged);
});

test('一次抓台北今天和明天，略過其他聯盟，兩套 NHL 單場頁及重建保留各玩法時間',async t => {
  const {options,hockeyFile,v2,feature,write,read} = await setup(t);
  const a = pathFor(dates[0],code), b = pathFor(dates[1],code);
  const pages = new Map([
    [list,card(a,first) + card(pathFor(dates[0],'4499'),first,'大陸冰球聯盟') + scores + schedule],
    [page2,card(a,first) + card(b,tomorrow,'國家冰球聯盟','波士頓熊') + scores],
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

  context.HockeyV2.render(await read(v2));
  assert.match(app.innerHTML,/台灣運彩盤（正規 60 分鐘）/);
  assert.match(legacy.marketDetail(rebuilt.snapshot.games[0]),/運彩盤<small>正規 60 分鐘/);
  for (const markup of [app.innerHTML,legacy.marketDetail(rebuilt.snapshot.games[0])]) {
    assert.match(markup,/運彩編號 <strong>4410<\/strong>/);
    assert.match(markup,/蒙特婁加拿大人<span class="hockey-market-role">（客）<\/span><\/th>/);
    assert.match(markup,/坦帕灣閃電<span class="hockey-market-role">（主）<\/span><\/th>/);
    assert.match(markup,/<th scope="col">大<\/th><th scope="col">小<\/th>/);
    for (const [label,line,away,home,stamp,display] of [
      ['讓分','主 +1 球','2.65','1.45',at,'01/01 00:15'],
      ['不讓分','—','2.15','2.25',at,'01/01 00:15'],
      ['大小分','6.5 球','1.98','1.62',older,'12/31 23:00'],
      ['第一節大小','1.5 球','1.65','1.89',older,'12/31 23:00']
    ]) {
      const row = marketRow(markup,label);
      assert.ok(row,label);
      assert.deepEqual([...row.matchAll(/<td>([^<]+)<\/td>/g)].map(([,value]) => value),[line,away,home]);
      assert.deepEqual(times(row),[[stamp,display]]);
    }
    assert.doesNotMatch(markup,/\[object Object\]/);
  }
  assert.equal(legacy.panels(rebuilt.snapshot.games[0],['蒙特婁加拿大人','坦帕灣閃電']).form,
    legacy.panels(baselineGame,['蒙特婁加拿大人','坦帕灣閃電']).form);
});

test('同時間只顯示一次，保留和局、單隊大小及各玩法缺少擷取時間', () => {
  const markets = {...previous.markets,
    moneyline:{line:null,prices:{away:2.15,home:2.25,draw:4.5}},
    awayTotal:{line:2.5,prices:{over:1.75}},
    homeTotal:{line:3.5,prices:{under:1.95}}};
  const render = taiwan => {
    context.HockeyV2.render({...featured,odds:{...featured.odds,taiwan}});
    return [app.innerHTML,legacy.marketDetail({...first,hockey:{taiwan}})];
  };
  for (const markup of render({code,availability:'closed',updatedAt:at,markets})) {
    assert.deepEqual(times(markup),[[at,'01/01 00:15']]);
    assert.match(markup,/<span>停開<\/span>/);
    assert.match(markup,/<th scope="col">和局<\/th>/);
    assert.match(marketRow(markup,'不讓分'),/<td>4\.50<\/td>/);
    assert.match(marketRow(markup,'客隊大小'),/<td>1\.75<\/td><td>—<\/td>/);
    assert.match(marketRow(markup,'主隊大小'),/<td>—<\/td><td>1\.95<\/td>/);
  }
  const explicit = Object.fromEntries(Object.entries(markets).map(([kind,row]) =>
    [kind,{...row,updatedAt:at}]));
  for (const markup of render({code,markets:explicit})) {
    assert.deepEqual(times(markup),[[at,'01/01 00:15']]);
  }
  for (const markup of render({code,updatedAt:at,markets:{
    spread:{...markets.spread,updatedAt:older}, total:markets.total
  }})) {
    assert.deepEqual(times(markup),[[older,'12/31 23:00']]);
    assert.match(marketRow(markup,'大小分'),/<small>未提供<\/small>/);
    assert.doesNotMatch(markup,/擷取時間 <time/);
  }
  for (const markup of render({code,availability:'recorded',updatedAt:at,markets})) {
    assert.doesNotMatch(markup,/hockey-market-table|運彩編號 <strong>/);
  }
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
