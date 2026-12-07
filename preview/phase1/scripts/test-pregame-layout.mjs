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
import {observedLines, settleQuarter} from './pregame-markets.mjs';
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
const tipRows = {
  '198':{start:nbaScores[0].start,day:'2026-12-02',teams:['NYK','BOS'],
    periods:[[25,25,25,25,7],[15,35,25,25,12]],totals:[[107,50,50],[112,50,50]],race:[0,0,1],teamShots:[true,false]},
  '199':{start:nbaScores[1].start,day:'2026-12-04',teams:['NYK','BOS'],
    periods:[[21,21,23,26],[22,22,23,25]],totals:[[91,42,49],[92,44,48]],race:[null,1,1],teamShots:[false,false]},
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
    ...footballLeague,games:[{...football,status:'scheduled',pregame:{football:{sides:[
      {injuries:[{name:'Football Rookie',status:'缺陣'},{name:'既有中文',status:'停賽'}]},null
    ]}}}]
  }]},
  'football-history/2026.json':gameHistory,
  'football-lines/2026.json':{games:[{id:'83',league:'ita.1',start:gameHistory['ita.1/83'].start,
    homeId:'12',awayId:'23',homeGoals:3,awayGoals:1,spread:-1,threeWay:true,total:2.5}]},
  'odds-history/ita.1-2026.json':{games:[{id:football.id,home:'host',away:'visitor',start:kickoff,
    international:{close:{spread:-0.25,total:2.75,spreadPrice:{home:2,away:2}}}}]},
  'cover-rates/nba-games.json':{season:'2026-27',games:nbaScores},
  'nba-tipoff/2026.json':{players:{'90':'Known Player','91':'Indexed Rookie'},games:tipRows},
  'nba-tipoff/player-names.json':{'90':'已對照球員','13':'編號已有譯名'},
  'team-names.json':{football:{'12':{taiwan:'甲隊'},'23':{taiwan:'乙隊'}},nba:{BOS:{taiwan:'波士頓'},NYK:{taiwan:'紐約'}}},
};
const load = async (root,id) => JSON.parse(await readFile(join(root,'pregame-analysis',id+'.json'),'utf8'));
const forbiddenCaption = /[\p{Script=Latin}]|贏|穩|賺|必勝|優勢|獲利|推薦下注|值博|穩膽|資料來源|機率|預測/u;
function assertCaptions(html,sections) {
  const headings = [...html.matchAll(/data-pregame-section="([^"]+)"[^>]*>(?:<p>.*?<\/p>)?<h[12][^>]*>(.*?)<\/h[12]>(<span class="pa-caption">[^<]+<\/span>)?/gs)];
  assert.deepEqual(headings.map(([,id]) => id),sections);
  for (const [,id,title,caption] of headings) assert.ok(caption,`${id}（${title}）缺少說明`);
  for (const [,copy] of html.matchAll(/<span class="pa-caption">([^<]*)<\/span>/g)) {
    assert.match(copy,/^\p{Script=Han}[^。！？]+。$/u);
    assert.doesNotMatch(copy,forbiddenCaption);
  }
}

test('建置對全部類型寫入單場檔，已完賽排除本場、未完賽與時間未明的近場',async t => {
  const root = await mkdtemp(join(tmpdir(),'phase1-pregame-layout-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  for (const [file,data] of Object.entries(raw)) {
    await mkdir(join(root,file,'..'),{recursive:true});
    await writeFile(join(root,file),JSON.stringify(data));
  }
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
  assert.deepEqual([actual.schema,actual.teams,actual.names],[2,['23','12'],['乙隊','甲隊']]);
  assert.deepEqual(actual.sides[0].games.map(row => row.id),['84','83']);
  assert.deepEqual(actual.sides[0].injuries.rows.map(row => row.name),['Football Rookie','既有中文']);
  assert.deepEqual(actual.sides[1].games.map(row => row.id),['85','83']);
  assert.deepEqual(actual.baseline[0].map(row => row.result),[{n:3,counts:[0,1,2]},{n:3,counts:[2,1,0]}]);
  assert.deepEqual(actual.sides[1].scopes.venue.transition,{n:2,counts:[0,0,0,1,1,0,0,0,0]});
  assert.deepEqual(actual.sides[1].scopes.venue.periods.full.both,{n:2,counts:[1,1]});
  const taiwan = actual.sides[1].markets.spread.taiwan.result[0];
  const international = actual.sides[1].markets.spread.international.result[0];
  assert.deepEqual([taiwan.valid,taiwan.missing,international.valid,international.missing],[1,1,0,2]);
  assert.deepEqual(international.replay,{n:2,counts:[1,0,0,1,0]});
  const nba = await load(root,'200');
  assert.deepEqual(nba.teams,['NYK','BOS']);
  assert.deepEqual(nba.sides[0].games.map(row => row.id),['198']);
  assert.deepEqual(nba.sides[0].injuries.rows.map(row => row.name),['已對照球員','編號已有譯名']);
  assert.deepEqual(nba.sides[1].injuries.rows.map(row => row.name),['Indexed Rookie','Unmapped Rookie','姓名尚未提供']);
  assert.deepEqual(nba.sides[0].scopes.season.periods.reg.result,{n:1,counts:[0,1,0]});
  assert.deepEqual(nba.sides[0].scopes.season.periods.final.result,{n:1,counts:[0,0,1]});
  assert.deepEqual(nba.sides[1].scopes.season.periods.final.result,{n:1,counts:[1,0,0]});
  assert.deepEqual(nba.sides[0].scopes.season.highest,{n:1,counts:[0,1,0,0,0]});
  assert.deepEqual(nba.sides[0].scopes.season.race[2],{n:1,counts:[1,0]});
  const {render} = globalThis.Phase1Pregame;
  const footballHtml = render(football,footballLeague,actual);
  const nbaHtml = render({...hoops,neutralSite:true},nbaTeam,nba);
  assert.match(footballHtml,/aria-label="乙隊 對 甲隊"/);
  assert.match(nbaHtml,/aria-label="紐約 對 波士頓"/);
  assert.match(nbaHtml,/class="pa-neutral">中立場/);
  assert.match(nbaHtml,/<th scope="col" data-pa-side="away">.*紐約.*客.*指標.*<th scope="col" data-pa-side="home">.*波士頓.*主/);
  assert.match(footballHtml,/Football Rookie/);
  assert.match(footballHtml,/<h3>按本場門檻回看<\/h3><span class="pa-caption">看用本場盤面/);
  assert.match(footballHtml,/<h3>各場原線・三項<\/h3><span class="pa-caption">看各場用當時的盤面/);
  assert.match(nbaHtml,/Indexed Rookie.*Unmapped Rookie/);
  assert.doesNotMatch(nbaHtml,/球員編號|姓名未對照/);
  const legacy = {...nba,schema:1,names:nba.names.toReversed(),sides:nba.sides.toReversed()};
  assert.equal(render(hoops,nbaTeam,legacy),render(hoops,nbaTeam,nba));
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

test('頁面有舊分頁錨點、玩法順序、繁中文案與缺資料格式',() => {
  const {render} = globalThis.Phase1Pregame;
  const soccer = render(football,footballLeague,null,{corners:'<div class="football-corners">原角球表</div>'});
  const nba = render(hoops,nbaTeam,null);
  const soccerSections = ['header','moneyline','spread','total','periods','parity','scores','corners','tab-recent','tab-live'];
  const nbaSections = ['header','rest','moneyline','spread','total','tab-periods','team-score','parity','margin','highest','tab-open','tab-recent','tab-lineup','tab-live'];
  assertCaptions(soccer,soccerSections);
  assertCaptions(nba,nbaSections);
  assertCaptions(render(hoops,nbaTeam,null,{result:'<p>終場比分</p>'}),nbaSections);
  assert.match(soccer,/<h3>傷停與停賽<\/h3><span class="pa-caption">[^<]+<\/span>/);
  assert.match(nba,/<summary>傷兵名單<span class="pa-caption">[^<]+<\/span><\/summary>/);
  assert.equal([...soccer.matchAll(/class="football-corners"/g)].length,1);
  assert.match(nba,/id="tab-players"/);
  assert.match(nba,/id="tab-live"/);
  assert.match(nba,/第四節末.*含延長終場/);
  assert.match(nba,/延長賽口徑待確認/);
  assert.match(soccer,/原線有效場數.*原線缺線場數/);
  assert.match(soccer,/尚未收錄/);
  assert.doesNotMatch(render({...football,away:{name:'Unknown FC'}},footballLeague,null),/Unknown FC/);
  assert.doesNotMatch((soccer+nba).replace(/<[^>]+>/g,''),/[A-Za-z]|贏|穩|賺|必勝|優勢|獲利|推薦下注|值博|穩膽|走地|滾球/);
});

test('Chrome 390 舊職籃連結定位、玩法可橫移，展開後頁面維持 390 像素',
  {skip:!browserAvailable()},async t => {
    const {chromium} = createRequire(import.meta.url)('playwright-core');
    const executablePath = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome',
      '/usr/bin/chromium'].find(existsSync);
    const browser = await chromium.launch({executablePath});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:390,height:844}});
    await page.clock.install({time:now});
    const errors = [];
    page.on('pageerror',error => errors.push(error.message));
    const site = new URL('../',import.meta.url);
    await page.route('**/*',async route => {
      const {pathname} = new URL(route.request().url());
      const file = pathname.slice(1) || 'index.html';
      if (file === 'data/today.json') return route.fulfill({json:{...today,schema:1,tomorrow:'2026-12-06',lottery:[]}});
      if (file === 'data/status.json') return route.fulfill({json:raw['status.json']});
      if (file.startsWith('data/')) return route.fulfill({json:null});
      if (file === 'index.html' || /^assets\/[a-z0-9-]+\.(?:js|css)$/.test(file)) {
        const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
        return route.fulfill({body:await readFile(new URL(file,site)),contentType:type+'; charset=utf-8'});
      }
      return route.fulfill({json:{}});
    });
    await page.goto('https://phase1-pregame.test/?game=200#tab-players');
    await page.locator('#tab-players details[open]').waitFor();
    assert.equal(await page.locator('#rest summary > .pa-caption').isVisible(),true);
    await page.locator('a[href="#tab-periods"]').click();
    assert.equal(new URL(page.url()).hash,'#tab-periods');
    assert.equal(await page.locator('#tab-periods h2').textContent(),'半場與各節');
    await page.evaluate(() => document.querySelectorAll('.pa-layout details').forEach(node => {node.open = true;}));
    assert.deepEqual(await page.evaluate(() => [document.documentElement.clientWidth,document.documentElement.scrollWidth]),[390,390]);
    assert.ok(await page.locator('.pa-nav').evaluate(nav => nav.scrollWidth > nav.clientWidth));
    await page.goto('https://phase1-pregame.test/?game=100');
    await page.getByRole('heading',{name:'乙隊 對 甲隊',exact:true}).waitFor();
    assert.equal(await page.locator('#corners > h2 + .pa-caption').isVisible(),true);
    assert.equal(await page.locator('#corners .football-corners').count(),1);
    assert.equal(await page.locator('#tab-live.gd > h2 + .pa-caption').isVisible(),true);
    assert.deepEqual(errors,[]);
  });
