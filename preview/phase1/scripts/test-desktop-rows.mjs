import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { browserAvailable } from './nba-post-card-html.mjs';
import { espnGames } from './sports.mjs';
import nbaCup from './fixtures/espn-scoreboard-nba-20261208.json' with {type:'json'};

const date = '2026-12-04';
const now = Date.parse(`${date}T10:01:00+08:00`);
const espnUrl = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261204';
const game = (id,status,time,away,home,fields = {}) => ({
  id, status, start:`${date}T${time}:00+08:00`, away:{id:'1',name:away}, home:{id:'2',name:home}, pregame:{}, ...fields
});
const live = game('101','live','09:00','騎士','公牛',{
  espnId:'101', provenance:{url:espnUrl}, score:[106,90],
  odds:{taiwan:{code:'325',spread:3.5,total:235.5},international:{spread:4,total:235.5}},
  pregame:{nbaMeetings:{rows:[]},nbaOut:{names:[['莫布里'],['威爾森']],counts:[2,1]},
    sides:[{record:{value:[12,4]},injuries:{value:[{name:'Evan Mobley',status:'缺陣'},{name:'Nae’Qwan Tomlin',status:'缺陣'}]}},
    {record:{value:[9,7]},injuries:{value:[{name:'Caleb Wilson',status:'缺陣'}]}}]}
});
const upcoming = game('102','scheduled','11:00','爵士','拓荒者',{
  odds:{international:{spread:-10.5,total:226.5}}
});
const postponed = game('103','postponed','12:00','巫師','熱火');
const football = game('201','final','04:00','富勒姆','托特納姆熱刺',{
  score:[1,1], periodScores:{firstHalf:[1,0],secondHalf:[0,1]}, odds:{taiwan:{code:'1065',spread:-1,total:2.5}}
});
const shootout = game('202','final','05:00','門興格拉德巴赫','拜仁慕尼黑',{
  score:[2,2], periodScores:{firstHalf:[1,0],secondHalf:[0,1],extraTime:[1,1],shootout:[5,4]}
});
const nextFootball = game('203','scheduled','20:30','利物浦','門興格拉德巴赫',{
  odds:{taiwan:{spread:2,total:3.5},international:{spread:1.75,total:3.75}},
  pregame:{football:{sides:[{injuries:[{name:'客隊球員',status:'停賽'}]},{injuries:[]}]}}
});
const nbaStandings = ['east','west'].flatMap(conference => Array.from({length:12},(_,i) => ({
  conference,rank:i+1,team:{name:'塞爾提克'},wins:20-i,losses:i,home:'10-2',away:'10-3',lastTen:'6-4'
})));
const footballStandings = Array.from({length:12},(_,i) => ({
  rank:i+1,team:{id:String(i+10),key:'BMG',name:'門興格拉德巴赫'},played:12,wins:8,draws:2,losses:2,goalsFor:21,goalsAgainst:17,difference:4,points:26
}));
const snapshot = {schema:1,date,tomorrow:'2026-12-05',leagues:[
  {id:'nba',sport:'nba',name:'NBA',schedule:{status:'ok'},standings:{value:nbaStandings},games:[live,upcoming,postponed]},
  {id:'eng.1',sport:'football',name:'英超',schedule:{status:'ok'},standings:{value:footballStandings},games:[football,shootout,nextFootball]}
]};
const files = ['index.html','card/daily-card.html',...['home.css','site.css','live.js','detail.js','format.js','football-standings.js','hockey.js','app.js'].map(file => `assets/${file}`)];
const assets = new Map(await Promise.all(files.map(async file => [file,await readFile(new URL(`../${file}`,import.meta.url),'utf8')])));
const scripts = ['live.js','detail.js','format.js','football-standings.js','hockey.js','app.js'];
const cardTabs = [
  ['賽程比分','all',''], ['NBA','nba','?league=nba'], ['足球','football','?league=football'],
  ['美式足球','nfl','?league=nfl'], ['冰球','hockey','?league=hockey'],
  ['我的看板','board','?view=board'], ['積分榜','standings','?view=standings']
];

function renderMarkup(width, render = 'renderView();', clock = now) {
  const main = {};
  const view = {};
  const context = vm.createContext({
    document:{currentScript:null,querySelector:() => null,querySelectorAll:() => [],getElementById:id => ({main,view})[id]},
    location:{search:'?day=today',href:'https://phase1.test/'}, URL, URLSearchParams, localStorage:{getItem:() => null},
    Date:class extends Date { static now() { return clock; } },
    matchMedia:query => ({matches:query === '(min-width:1024px)' && width >= 1024})
  });
  for (const file of scripts.slice(0,-1)) vm.runInContext(assets.get(`assets/${file}`),context);
  const app = assets.get('assets/app.js');
  const bootstrap = app.lastIndexOf('\n  applyTheme();');
  assert.ok(bootstrap > 0);
  context.snapshot = structuredClone(snapshot);
  vm.runInContext(app.slice(0,bootstrap) + `\n data = snapshot; ${render} })();`,context);
  return main.innerHTML?.replace(/(<div id="view"[^>]*>)<\/div>$/, (_,start) =>
    start + (view.innerHTML ?? '') + '</div>') ?? view.innerHTML;
}

const rowIn = (html, id) => html.match(new RegExp(`data-game="${id}"[^>]*>([\\s\\S]*?)</article>`))[1];
const marketHeaders = /<th scope="col">讓分<\/th><th scope="col" class="market-total">大小<\/th>/;

test('圖卡標誌、返回連結及七個分頁均指向預覽首頁', () => {
  const html = assets.get('card/daily-card.html');
  assert.match(html, /<a class="card-page-brand" href="\.\.\/index\.html">運彩 <b>101<\/b><\/a>/);
  assert.match(html, /<a class="card-page-back" href="\.\.\/index\.html">← 回賽程比分<\/a>/);
  const nav = html.match(/<nav class="card-page-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual([...nav.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([,href,label]) => [label,href]),
    cardTabs.map(([label,,query]) => [label,`../index.html${query}`]));
});

test('預覽首頁的賽程列與頁尾籌碼在同一分頁開啟圖卡 HTML', () => {
  const entry = renderMarkup(1280,'renderHome();').match(/<a class="daily-card-entry"[^>]*>/)?.[0];
  const chip = assets.get('index.html').match(/<a class="daily-card-chip"[^>]*>/)?.[0];
  for (const link of [entry,chip]) {
    assert.match(link, /\bhref="card\/daily-card\.html"/);
    assert.doesNotMatch(link, /\btarget\s*=/i);
  }
});

test('390px、599px、1023px 方格有兩盤與對齊的讓分、大小欄，保留傷兵和足球節表隊名', () => {
  for (const width of [390,599,1023]) {
    const html = renderMarkup(width);
    const upcomingRow = rowIn(html,upcoming.id);
    assert.match(upcomingRow,marketHeaders);
    assert.match(upcomingRow,/<th scope="row">運彩<\/th><td><span class="market-empty">尚無資料<\/span><\/td>/);
    assert.match(upcomingRow,/<th scope="row">國際<\/th><td>.*<span class=\"market-team\">拓荒者<\/span> <b>-10\.5<\/b>.*<\/td><td class="market-total"><span class="market-value"><b>226\.5<\/b><\/span><\/td>/);
    assert.match(upcomingRow,/<svg aria-hidden="true"/);
    assert.match(rowIn(html,live.id),/<div class="nba-card-notes"><p>本季首次交手<\/p><p>主要缺陣　客：莫布里 等 2 人　主：威爾森<\/p><\/div>/);
    assert.doesNotMatch(rowIn(html,live.id),/gt-inj|Evan Mobley/);
    assert.match(rowIn(html,nextFootball.id),/<p class="gt-inj">缺陣 客 1・主 0<\/p>/);
    assert.match(rowIn(html,football.id),/<th scope="row">富勒姆<\/th>/);
    assert.match(rowIn(html,football.id),/<td class="market-total"><span class="market-value"><b>2\.5<\/b><\/span><\/td>/);
    assert.doesNotMatch(html,/gt-desktop/);
  }
  const pinned = renderMarkup(390,`state.view = 'board'; picks.set('102',{day:data.date}); renderView();`);
  assert.match(rowIn(pinned,upcoming.id),marketHeaders);
});

test('手機足球橫排卡用等寬側欄置中比分，無比分時置中顯示「對」', () => {
  const css = assets.get('assets/home.css');
  const grid = css.match(/\.gt-football \.gt-matchup\{([^}]+)\}/)?.[1] ?? '';
  assert.match(grid,/display:grid;grid-template-columns:minmax\(0,1fr\) auto minmax\(0,1fr\)/);
  assert.doesNotMatch(grid,/justify-content:\s*space-between/);
  assert.doesNotMatch(css,/\.gt:has\(\.gd-table\) \.gt-rows\s*\{[^}]*justify-content:\s*space-between/);
  const mobile = renderMarkup(390);
  assert.match(rowIn(mobile,football.id), /gt-matchup">\s*<span class="gt-n"><small class="side-tag">客<\/small>富勒姆<\/span>\s*<div class="gt-matchup-score"><span[^>]*>1<\/span> : <span[^>]*>1<\/span><\/div>\s*<span class="gt-n"><small class="side-tag">主<\/small>托特納姆熱刺<\/span>/);
  assert.doesNotMatch(rowIn(mobile,nextFootball.id),/gt-matchup/);
  assert.doesNotMatch(rowIn(renderMarkup(1200),football.id),/gt-matchup/);
  const noScore = renderMarkup(390,'delete data.leagues[1].games[0].score; renderView();');
  assert.match(rowIn(noScore,football.id),/<div class="gt-matchup-score"><span class="gt-matchup-time">對<\/span><\/div>/);
});

test('抽屜標題列有釘選與關閉，對戰區分別顯示客主與戰績', () => {
  const html = renderMarkup(390,'get("view").innerHTML = peekHtml(data.leagues[0].games[0],data.leagues[0]);');
  const [head, body] = html.split('<div class="pk-body gd"');
  assert.match(head,/class="pk-head"[\s\S]*class="pk-pin"[^>]*aria-label="釘選到我的看板" aria-pressed="false"[\s\S]*class="pk-close"/);
  assert.doesNotMatch(body,/class="pk-pin"/);
  assert.match(body,/<span class="gd-ha">客<\/span>\s*<div class="gd-name">騎士<\/div><small class="gd-rec">12勝4敗<\/small>/);
  assert.match(body,/<span class="gd-ha">主<\/span>\s*<div class="gd-name">公牛<\/div><small class="gd-rec">9勝7敗<\/small>/);
});

test('首頁略去更新時間，超過兩小時顯示更新異常', () => {
  for (const [time,lastSuccess,stale] of [['11:00','08:00',true],['12:30','08:00',true],['12:30','11:46',false]]) {
    const html = renderMarkup(390,`update = {lastSuccessAt: '${date}T${lastSuccess}:00+08:00'}; renderHome();`,
      Date.parse(`${date}T${time}:00+08:00`));
    assert.doesNotMatch(html,new RegExp(`<div class="head head-list"><div id="fresh-line"><p class="fresh">12/04 ${lastSuccess} 更新</p></div>`));
    assert.equal(html.includes('<div class="update-notices"><p class="stale" role="status">資料更新異常</p>'),stale,time);
    assert.doesNotMatch(html,/例行暫停更新時段|pause-note/,time);
  }
});

test('四項運動的對帳失敗只保留在狀態檔，首頁及積分榜的畫面與更新警示不受影響', () => {
  const fresh = {lastSuccessAt:new Date(now).toISOString()};
  const integrity = Object.fromEntries(['football','nba','nfl','nhl'].map(id => [id,{ok:false,competitions:{
    [id]:{mismatches:[{team:id + ' 測試專用對帳差異',field:'played',ours:12,theirs:13}]}
  }}]));
  const flagged = {...fresh,integrity};
  for (const render of ['renderHome();',"state.view = 'standings'; renderHome();"]) {
    const markup = status => renderMarkup(390,`update = ${JSON.stringify(status)}; ${render}`);
    assert.equal(markup(flagged),markup(fresh));
    assert.doesNotMatch(markup(flagged),/測試專用對帳差異|class="stale" role="status"/);
  }
});

test('積分榜的 NBA 東西區在第 6 和第 10 名後加提示，足球欄位齊全', () => {
  const html = renderMarkup(390,"state.view = 'standings'; renderView();");
  const [nba, football] = html.split('</section>');
  const tableMarkup = html.split('<table class="tbl fs-table">')[1].split('</table>')[0];
  assert.match(nba,/<h2><span class="league-badge"><svg[^\n]+美國職籃<\/span> 戰績排行/);
  assert.match(football,/<h2>英超 積分榜/);
  assert.doesNotMatch(nba,/NBA/);
  for (const conference of ['東區','西區']) {
    const table = nba.split(`<h4>${conference}</h4>`)[1].split('</table>')[0];
    assert.match(table, /<td>6<\/td>.*<\/tr>\s*<tr class="stand-cutoff"><td colspan="7"><span>以上直接進入季後賽/);
    assert.match(table, /<td>10<\/td>.*<\/tr>\s*<tr class="stand-cutoff"><td colspan="7"><span>以上進入附加賽區（第 7–10）/);
    assert.equal([...table.matchAll(/scope="row"/g)].length,12);
    assert.deepEqual([...table.matchAll(/scope="col">([^<]+)/g)].map(match => match[1]),
      ['名次','隊伍','勝','負','主場','客場','近 10 場']);
  }
  assert.deepEqual([...tableMarkup.matchAll(/<th scope="col"[^>]*>(?:<span class="fs-label-full">)?([^<]+)</g)].map(match => match[1].trim()),
    ['排名','球隊','已賽','勝','和','負','積分','進球','失球','淨勝球','和局比例','近 5 場']);
  assert.doesNotMatch(tableMarkup,/stand-cutoff/);
});

test('足球頁在聯賽分頁後先顯示積分榜，聯賽摘要接在榜表之後', () => {
  const html = renderMarkup(390,"state.view = 'standings'; state.sport = 'eng.1'; renderHome();");
  assert.match(html,/<nav class="fs-leagues"[^>]*>[\s\S]*?<\/nav>\s*<\/div>[\s\S]*?<table class="tbl fs-table">[\s\S]*?<\/table>[\s\S]*?<h3>聯賽摘要<\/h3>/);
});

test('看板在桌面與手機都顯示盤口表，有其他進行中場次才畫監看區', () => {
  for (const width of [360,1280]) {
    const board = setup => renderMarkup(width,`state.view = 'board'; ${setup} renderView();`);
    const empty = board('data.leagues[0].games = data.leagues[0].games.filter(game => game.id !== "101");');
    assert.match(empty,/class="bd-focus board-empty"[\s\S]*<h2>還沒有釘選比賽[\s\S]*<ol>[\s\S]*完賽三小時後[\s\S]*去挑比賽/);
    assert.doesNotMatch(empty,/class="bd-monitor"/);
    const pinned = board('picks.set("201",{day:data.date});');
    assert.match(rowIn(pinned,football.id),marketHeaders);
    assert.match(rowIn(pinned,football.id),/league-badge.*<svg/);
    assert.doesNotMatch(rowIn(pinned,football.id),/class="market-result">開小/);
    assert.match(pinned,/class="bd-monitor"[\s\S]*data-game="101"/);
    const noOthers = board('picks.set("101",{day:data.date});');
    assert.doesNotMatch(noOthers,/class="bd-monitor"/);
  }
});

test('桌面從 1024px 起使用五欄，分節、缺盤、傷兵沿用既有資料', () => {
  const html = renderMarkup(1024);
  const row = id => rowIn(html,id);
  for (const game of [live,upcoming,postponed,football,shootout,nextFootball]) {
    assert.deepEqual([...row(game.id).matchAll(/class="scoreboard-(status|teams|periods|markets|actions)"/g)].map(match => match[1]),
      ['status','teams','periods','markets','actions']);
  }
  const headers = id => [...row(id).split('class="scoreboard-markets"')[0].matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(match => match[1]);
  assert.deepEqual(headers(upcoming.id),['第一節','第二節','第三節','第四節','OT']);
  assert.deepEqual(headers(football.id),['上半','下半']);
  assert.deepEqual(headers(shootout.id),['上半','下半','延長','點球']);
  assert.equal([...row(upcoming.id).matchAll(/<td>–<\/td>/g)].length,10);
  assert.match(row(upcoming.id),marketHeaders);
  assert.match(row(upcoming.id),/<th scope="row">運彩<\/th><td><span class="market-empty">–<\/span><\/td>/);
  assert.match(row(upcoming.id),/<th scope="row">國際<\/th><td>.*<span class=\"market-team\">拓荒者<\/span> <b>-10\.5<\/b>.*<\/td><td class="market-total"><span class="market-value"><b>226\.5<\/b><\/span><\/td>/);
  assert.match(row(football.id),/<th scope="row">國際<\/th><td><span class="market-empty">–<\/span><\/td>/);
  assert.equal([...row(postponed.id).matchAll(/<span class="market-empty">–<\/span>/g)].length,4);
  assert.match(row(live.id),/nba-card-notes.*本季首次交手.*主要缺陣　客：莫布里 等 2 人　主：威爾森/);
  assert.doesNotMatch(row(live.id),/scoreboard-injuries|Evan Mobley|Caleb Wilson/);
  assert.doesNotMatch(row(football.id),/scoreboard-injuries/);
  assert.doesNotMatch(html,/尚無資料/);
});

test('桌面計分板與手機賽程使用已核對的正規比分，附上加時及點球', () => {
  for (const width of [390,1280]) {
    const html = renderMarkup(width,`
      const league = data.leagues[1];
      Object.assign(league.games[1],{extended:true,regulationScore:[1,1]});
      const nhl = {id:'hockey',sport:'hockey',name:'冰球'};
      const game = {...league.games[1],id:'2026020495',sport:'hockey',score:[4,5],
        hockey:{score:{finish:'overtime',regulation:[4,4]}}};
      const render = game => ${width} >= 1024 ? desktopRow(game,league) : tileHtml(game,league,'list');
      const hockeyRow = ${width} >= 1024 ? desktopRow(game,nhl) : tileHtml(game,nhl,'list');
      get('view').innerHTML = render(league.games[1]) + hockeyRow +
        render({...league.games[1],id:'missing',regulationScore:null}) +
        render({...league.games[1],id:'live-extra',status:'live'});
    `);
    const assertScores = (id,away,home) => {
      const row = rowIn(html,id);
      assert.match(row,new RegExp('data-score-side="away">' + away + '<'));
      assert.match(row,new RegExp('data-score-side="home">' + home + '<'));
      return row;
    };
    assert.match(assertScores(shootout.id,1,1),/（加時 2:2，點球 5:4）/);
    assert.match(assertScores('2026020495',4,4),/（加時 4:5）/);
    assert.match(assertScores('missing',2,2),/階段待確認/);
    assert.doesNotMatch(assertScores('live-extra',2,2),/score-extra|階段待確認/);
  }
});

test('即時來源省略加時階段時，比分相同的已核對賽程保留正規比分', () => {
  const html = renderMarkup(1280,`
    const league = data.leagues[1];
    const game = league.games[1];
    Object.assign(game,{extended:true,regulationScore:[1,1],score:[2,1],periodScores:null});
    boards.set(game.id,{status:{type:{state:'post',name:'STATUS_FULL_TIME'}},
      competitors:[{homeAway:'away',team:{id:'1'},score:'2'},{homeAway:'home',team:{id:'2'},score:'1'}]});
    get('view').innerHTML = desktopRow(game,league);
  `);
  const row = rowIn(html,shootout.id);
  assert.match(row,/data-score-side="away">1</);
  assert.match(row,/data-score-side="home">1</);
  assert.match(row,/（加時 2:1）/);
});

function scoreboard(points) {
  return {events:[{id:live.id,competitions:[{
    status:{period:4,displayClock:'02:32',type:{state:'in'}},
    competitors:['away','home'].map((homeAway,i) => ({
      homeAway, team:{id:String(i+1)}, score:i ? 90 : points,
      linescores:[22,27,26,i ? 15 : points-75].map(value => ({value}))
    }))
  }]}]};
}

async function openPage(browser, width, feed = snapshot, clock = now) {
  const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  await page.clock.install({time:clock});
  await page.clock.pauseAt(clock+1000);
  let points = 106;
  let requests = 0;
  await page.route('**/*', async route => {
    const address = new URL(route.request().url());
    const file = address.pathname.slice(1) || 'index.html';
    if (address.href === espnUrl) {
      requests++;
      return route.fulfill({json:scoreboard(points),headers:{'Access-Control-Allow-Origin':'*'}});
    }
    if (address.hostname === 'phase1.test') {
      if (file === 'data/today.json') return route.fulfill({json:feed});
      if (file === 'data/status.json') return route.fulfill({json:{date:feed.date,lastSuccessAt:new Date(clock).toISOString()}});
      if (assets.has(file)) {
        const contentType = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html';
        return route.fulfill({body:assets.get(file),contentType:`${contentType}; charset=utf-8`});
      }
    }
    return route.fulfill({status:404});
  });
  await page.goto('https://phase1.test/?day=today');
  await page.locator('#main[aria-busy=false] .gt').first().waitFor();
  return {page,requests:() => requests,setPoints:value => { points = value; }};
}

const require = createRequire(import.meta.url);
const chrome = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);

test('Chrome 驗證桌面欄寬、手機卡片與原有互動', {skip:!browserAvailable()}, async t => {
  const {chromium} = require('playwright-core');
  let browser;
  try {
    browser = await chromium.launch({executablePath:chrome});
  } catch (error) {
    if (/crashpad[^\n]*Operation not permitted|sandbox_host_linux[^\n]*Operation not permitted/.test(error.message)) {
      t.skip('執行環境的沙箱阻止 Chrome 啟動');
      return;
    }
    throw error;
  }
  t.after(() => browser.close());
  const {page} = await openPage(browser,1280);

  await t.test('桌面與手機的圖卡選單可回到各分頁，瀏覽器返回可回到首頁', async t => {
    const {page:cardPage} = await openPage(browser,1280);
    t.after(() => cardPage.close());
    const card = 'https://phase1.test/card/daily-card.html';
    const home = 'https://phase1.test/index.html';
    await cardPage.goto(home);
    const entry = cardPage.locator('.daily-card-entry');
    const historyLength = await cardPage.evaluate(() => history.length);
    await entry.click();
    await cardPage.waitForURL(card);
    assert.equal(cardPage.context().pages().length,1);
    assert.equal(await cardPage.evaluate(() => history.length),historyLength + 1);
    await cardPage.goBack();
    await cardPage.waitForURL(home);
    await entry.waitFor();
    await cardPage.locator('#daily-card-link').click();
    await cardPage.waitForURL(card);
    assert.equal(cardPage.context().pages().length,1);

    for (const width of [1280,390]) {
      await cardPage.setViewportSize({width,height:844});
      for (const selector of ['.card-page-brand','.card-page-back']) {
        await cardPage.locator(selector).click();
        await cardPage.waitForURL(home);
        await cardPage.locator('.view-list').waitFor();
        await cardPage.goto(card);
      }
      const menu = cardPage.locator('.card-page-nav');
      if (width === 390) {
        await cardPage.locator('#daily-card[aria-busy=false]').waitFor();
        await cardPage.evaluate(() => window.scrollTo(0,document.scrollingElement.scrollHeight));
      }
      const [navBounds,cardBounds] = await Promise.all([menu.boundingBox(),cardPage.locator('#daily-card').boundingBox()]);
      assert.ok(width === 390 ? navBounds.y >= cardBounds.y + cardBounds.height : navBounds.y < cardBounds.y);
      assert.ok(await menu.evaluate(node => node.scrollWidth <= node.clientWidth));
      for (const [label,tab,query] of cardTabs) {
        await menu.getByRole('link',{name:label,exact:true}).click();
        await cardPage.waitForURL(home + query);
        const homeMenu = width === 390 && tab !== 'all' ? '.tabbar' : '.main-nav';
        await cardPage.locator(`${homeMenu} [data-nav="${tab}"][aria-current=page]`).waitFor({state:'attached'});
        await cardPage.goto(card);
      }
    }
  });

  await t.test('桌面與手機選單可篩選美式足球，360px、390px 的七個分頁完整顯示', async t => {
    const nfl = game('301','scheduled','21:00','四九人','巨人',{sport:'nfl',season:2026});
    const data = {...snapshot,leagues:[...snapshot.leagues,{id:'nfl',sport:'nfl',name:'美式足球',schedule:{status:'ok'},games:[nfl]}]};
    const {page:navPage} = await openPage(browser,1280,data);
    t.after(() => navPage.close());
    await navPage.locator('[data-game="102"] .gt-pin').click();
    const cards = navPage.locator('.view-list .gt');
    for (const width of [1280,600,390,360]) {
      await navPage.setViewportSize({width,height:844});
      const nav = navPage.locator(width < 600 ? '.tabbar' : '.main-nav');
      assert.equal(await nav.locator('a').count(),7);
      assert.match(await nav.locator('[data-nav="board"]').textContent(),/我的看板1/);
      const layout = await nav.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return node.scrollWidth <= node.clientWidth && [...node.querySelectorAll('a')].every(link => {
          const area = link.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(link.firstChild);
          const text = range.getBoundingClientRect();
          return (node.className !== 'tabbar' || area.width >= 44) && area.left >= bounds.left && area.right <= bounds.right &&
            range.getClientRects().length === 1 && text.left >= area.left && text.right <= area.right;
        });
      });
      assert.ok(layout,`${width}px 選單文字及按鈕應在一行內完整顯示`);
      const all = navPage.locator('.main-nav [data-nav="all"]');
      if (width < 600) {
        assert.equal(await nav.locator('a').first().getAttribute('href'),'schedule.html');
        // 手機隱藏主選單，透過同一個舊版導覽處理器回首頁清單。
        await all.dispatchEvent('click');
      } else await all.click();
      assert.equal(await cards.count(),7);
      const link = nav.getByRole('link',{name:'美式足球',exact:true});
      await link.click();
      assert.equal(await link.getAttribute('aria-current'),'page');
      assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.game)),['301']);
      assert.equal((await cards.locator('.league-badge').textContent()).trim(),'美式足球');
      assert.doesNotMatch(await navPage.locator('.picker').textContent(),/\bNFL\b/);
    }
  });

  await t.test('1024、1280、1440、1920 各列佔滿內容寬，所有狀態五欄對齊', async () => {
    for (const [width,content] of [[1024,992],[1280,1248],[1440,1392],[1920,1392]]) {
      await page.setViewportSize({width,height:900});
      const rows = await page.locator('.gt-desktop').evaluateAll(nodes => nodes.map(row => ({
        ...row.getBoundingClientRect().toJSON(),
        group:row.parentElement.getBoundingClientRect().toJSON(),
        columns:[...row.children].map(col => col.getBoundingClientRect().x)
      })));
      assert.equal(rows.length,6,`${width}px`);
      for (const row of rows) {
        assert.equal(row.width,content);
        assert.ok(row.height <= 127,`${width}px 的列高為 ${row.height}px`);
        assert.equal(row.x,(width-content)/2);
        assert.equal(row.width,row.group.width);
        assert.equal(row.x,row.group.x);
        assert.deepEqual(row.columns,rows[0].columns);
        assert.ok(row.columns.every((x,i) => i === 0 || x > row.columns[i-1]));
      }
      assert.equal(await page.locator('[data-group=upcoming] .gt').last().evaluate(row =>
        row.getBoundingClientRect().top - row.previousElementSibling.getBoundingClientRect().bottom),8);
    }
    const liveRow = page.locator('.gt-desktop[data-game="101"]');
    const style = (locator,name) => locator.evaluate((element,property) => getComputedStyle(element)[property],name);
    assert.equal(await style(liveRow,'borderLeftWidth'),'4px');
    assert.equal(await style(liveRow.locator('.scoreboard-team span').first(),'fontSize'),'18px');
    assert.equal(await style(liveRow.locator('[data-score-side=away]'),'fontSize'),'32px');
    assert.equal(await style(page.locator('[data-game="201"] [data-score-side=away]'),'fontSize'),'28px');
    const scores = await liveRow.locator('.scoreboard-team b').evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      const text = document.createRange();
      text.selectNodeContents(node);
      return {right:text.getBoundingClientRect().right,weight:style.fontWeight,numeric:style.fontVariantNumeric,align:style.textAlign};
    }));
    assert.deepEqual(scores.map(({weight,numeric,align}) => [weight,numeric,align]),
      [['800','tabular-nums','right'],['800','tabular-nums','right']]);
    assert.ok(Math.abs(scores[0].right - scores[1].right) < 1);
    assert.equal(await style(liveRow.locator('td').first(),'fontSize'),'16px');
    assert.equal(await style(liveRow.locator('.market-result').first(),'display'),'inline-block');
    assert.equal(await style(liveRow.locator('.nba-card-notes'),'fontSize'),'12px');
    assert.equal(await liveRow.locator('.nba-card-notes p').count(),2);
    const inset = locator => locator.evaluate(table => {
      const {left,right} = table.getBoundingClientRect();
      const parent = table.parentElement;
      const {paddingLeft,borderLeftWidth} = getComputedStyle(parent);
      const column = parent.getBoundingClientRect();
      return [left-column.left-parseFloat(paddingLeft)-parseFloat(borderLeftWidth),column.right-right];
    });
    assert.equal((await inset(liveRow.locator('.scoreboard-periods table')))[0],0);
    const [left,right] = await inset(page.locator('[data-game="201"] .scoreboard-periods table'));
    assert.ok(Math.abs(left-right) <= 1);
  });

  await t.test('整列開抽屜，釘選只更新看板，編號搜尋定位到賽事', async () => {
    const row = page.locator('.gt-desktop[data-game="101"]');
    const pin = row.getByRole('button',{name:'＋ 釘選'});
    await pin.click();
    assert.equal(await row.locator('.gt-pin').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#peek').isHidden(),true);
    await row.click({position:{x:42,y:30}});
    await page.locator('#peek [data-peek-game="101"]').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#peek').isHidden(),true);
    await page.locator('.main-nav [data-nav=board]').click();
    assert.equal(await page.locator('.bd-focus .gt-focus[data-game="101"] .market-table').count(),1);
    assert.equal(await page.locator('.bd-monitor').count(),0);
    assert.equal((await page.locator('.bd-focus').boundingBox()).width,(await page.locator('.bd').boundingBox()).width);
    assert.equal(await page.locator('.gt-desktop').count(),0);
    await page.locator('.main-nav [data-nav=all]').click();
    await page.locator('#find input').fill('1065');
    await page.locator('#find input').press('Enter');
    assert.equal(await page.locator('.hit-tile[data-game="201"]').count(),1);
  });

  await t.test('5 秒更新比分與盤口時保留列、比分節點以及釘選焦點', async () => {
    const {page:livePage,requests,setPoints} = await openPage(browser,1280);
    const row = livePage.locator('.gt-desktop[data-game="101"]');
    await row.getByRole('cell',{name:'22',exact:true}).first().waitFor();
    const score = row.locator('[data-score-side=away]');
    const node = await score.elementHandle();
    const pin = row.locator('.gt-pin');
    await pin.focus();
    setPoints(108);
    await livePage.clock.runFor(4999);
    assert.equal(requests(),1);
    assert.equal(await score.textContent(),'106');
    await livePage.clock.runFor(1);
    await score.filter({hasText:'108'}).waitFor();
    assert.equal(requests(),2);
    assert.equal(await node.evaluate(element => element.isConnected && element.textContent === '108'),true);
    assert.equal(await pin.evaluate(element => document.activeElement === element),true);
    assert.match(await row.locator('.market-total').allTextContents().then(values => values.join(' ')),/目前 198 分/);
    assert.match(await score.getAttribute('class'),/\bhit(?:-soft)?\b/);
    await livePage.clock.runFor(900);
    assert.doesNotMatch(await score.getAttribute('class') ?? '',/\bhit(?:-soft)?\b/);
  });

  await t.test('390px 與 599px 的未開賽方格維持雙欄，足球完賽卡保留整排與隊名', async () => {
    for (const width of [390,599]) {
      await page.setViewportSize({width,height:900});
      await page.locator('.gt-list').first().waitFor();
      assert.equal(await page.locator('.gt-desktop').count(),0);
      const cards = page.locator('[data-group=upcoming] .gt-list');
      const [first,second] = await cards.evaluateAll(nodes => nodes.map(row => ({
        ...row.getBoundingClientRect().toJSON(),font:getComputedStyle(row.querySelector('.gt-n')).fontSize
      })));
      assert.equal(first.x,12);
      assert.equal(first.width,(width-24-8)/2);
      assert.equal(second.y,first.y);
      assert.equal(second.x,first.x+first.width+8);
      const expectedFont = Math.max(14,(first.width-18)*0.066);
      assert.ok(Math.abs(parseFloat(first.font)-expectedFont) < 0.02);
      const markets = cards.first().getByRole('table',{name:'盤口'});
      assert.equal(await markets.getByRole('columnheader',{name:'大小'}).count(),1);
      assert.equal(await markets.getByRole('row').filter({hasText:'運彩'}).getByRole('cell',{name:'尚無資料'}).count(),1);
      const total = markets.getByRole('row').filter({hasText:'國際'}).getByRole('cell',{name:'226.5'});
      assert.equal(await total.evaluate(cell => cell.cellIndex),2);
      assert.equal(await page.locator('[data-game="101"] .nba-card-notes').isVisible(),true);
      const finalCard = page.locator('[data-game="201"]');
      assert.equal((await finalCard.boundingBox()).width,width-24);
      assert.equal(await finalCard.locator('.gd-table').getByRole('rowheader',{name:'富勒姆'}).isVisible(),true);
    }
  });

  await t.test('390px 抽屜日期維持一行，釘選可切換，標題區略去更新時間', async () => {
    await page.setViewportSize({width:390,height:844});
    await page.locator('.gt-list').first().waitFor();
    assert.doesNotMatch(await page.locator('.head').innerText(),/\d{2}:\d{2} 更新/);
    const controls = page.locator('.head :is(.f,.find input,.find button,.daily-card-entry)');
    assert.ok((await controls.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))).every(height => height >= 36));

    await page.locator('.gt-list[data-game="202"] .gt-hit').click({position:{x:20,y:40}});
    const head = page.locator('#peek .pk-head');
    assert.equal(await head.locator('h2').evaluate(h2 => h2.scrollWidth <= h2.clientWidth && h2.offsetHeight <= 22),true);
    const name = page.locator('#peek .gd-away .gd-name');
    assert.equal(await name.textContent(),'門興格拉德巴赫');
    assert.equal(await name.evaluate(node => getComputedStyle(node).whiteSpace === 'normal' && node.scrollWidth <= node.clientWidth),true);
    assert.equal(await head.locator('.pk-pin-full').isHidden(),true);
    assert.equal(await page.locator('#peek .pk-body .pk-pin').count(),0);
    await page.keyboard.press('Escape');
    await page.locator('.gt-list[data-game="203"] .gt-hit').click({position:{x:20,y:40}});
    const pin = head.getByRole('button',{name:'釘選到我的看板'});
    await pin.click();
    assert.equal(await pin.getAttribute('aria-pressed'),'true');
    assert.equal(await pin.evaluate(node => node === document.activeElement),true);
    await pin.click();
    assert.equal(await pin.getAttribute('aria-pressed'),'false');
  });

  await t.test('360px、390px 的長隊名保留 12px 與兩行空間，盤別列等高、大小靠右', async () => {
    for (const width of [360,390]) {
      await page.setViewportSize({width,height:844});
      const rows = await page.locator('[data-game="203"] .market-row').evaluateAll(nodes => nodes.map(row => {
        const spread = row.cells[1], team = spread.querySelector('.market-team'), line = spread.querySelector('b');
        const bounds = spread.getBoundingClientRect(), number = line.getBoundingClientRect();
        return {height:row.getBoundingClientRect().height,font:getComputedStyle(team).fontSize,
          team:team.textContent,totalRight:row.cells[2].getBoundingClientRect().right,
          lineFits:number.right <= bounds.right && number.bottom <= bounds.bottom};
      }));
      assert.equal(rows.length,2);
      assert.ok(rows.every(row => row.font === '12px' && row.height === 32 && row.lineFits));
      assert.ok(rows.every(row => row.team === '利物浦'));
      assert.equal(rows[0].totalRight,rows[1].totalRight);
    }
  });

  await t.test('360px、390px 淺深色三個頁面的最後一張在底欄上方至少 12px', async () => {
    const {page:mobile} = await openPage(browser,360);
    try {
      for (const id of ['101','102','203']) {
        await mobile.locator(`.gt-list[data-game="${id}"] .gt-pin`).click();
      }
      for (const width of [360,390]) for (const colorScheme of ['light','dark']) {
        await mobile.setViewportSize({width,height:600});
        await mobile.emulateMedia({colorScheme});
        await mobile.locator(`html[data-theme="${colorScheme}"]`).waitFor({state:'attached'});
        for (const [tab,selector] of [['all','.view-list .gt-list'],['standings','.stand-grid .card'],['board','.bd-focus .gt-focus']]) {
          if (tab === 'all') await mobile.locator('.main-nav [data-nav="all"]').dispatchEvent('click');
          else await mobile.locator(`.tabbar [data-nav="${tab}"]`).click();
          const layout = await mobile.locator(selector).last().evaluate(last => {
            const root = document.scrollingElement;
            window.scrollTo({top:root.scrollHeight,behavior:'instant'});
            return {gap:document.querySelector('.tabbar').getBoundingClientRect().top - last.getBoundingClientRect().bottom,
              scroll:root.scrollTop};
          });
          assert.ok(layout.scroll > 0,`${width}px ${colorScheme} ${tab} 要能捲到頁尾`);
          assert.ok(layout.gap >= 12,`${width}px ${colorScheme} ${tab} 底欄間距只有 ${layout.gap}px`);
        }
      }
    } finally {
      await mobile.close();
    }
  });

  await t.test('手機橫捲積分榜時名次和隊伍欄仍維持原位', async () => {
    await page.keyboard.press('Escape');
    await page.locator('.tabbar [data-nav="standings"]').click();
    const positions = await page.locator('.fs-table-wrap').last().evaluate(wrapper => {
      wrapper.style.maxWidth = '240px';
      const cells = [...wrapper.querySelectorAll('tbody tr:first-child > *')];
      const left = () => cells.slice(0,3).map(cell => cell.getBoundingClientRect().left);
      const headers = [...wrapper.querySelectorAll('thead th')].slice(0,2);
      wrapper.scrollIntoView({block:'center'});
      const before = left();
      wrapper.scrollLeft = wrapper.scrollWidth;
      return {before,after:left(),scroll:wrapper.scrollLeft,headerVisible:headers.every(header => {
        const {x,y,width,height} = header.getBoundingClientRect();
        return header.contains(document.elementFromPoint(x + width / 2,y + height / 2));
      })};
    });
    assert.ok(positions.scroll > 0);
    assert.deepEqual(positions.after.slice(0,2),positions.before.slice(0,2));
    assert.ok(positions.after[2] < positions.before[2]);
    assert.ok(positions.headerVisible);
  });

  await t.test('桌機及手機從積分榜返回後，首頁卡片內容和尺寸相同', async t => {
    for (const width of [390,1280]) {
      const {page:home} = await openPage(browser,width);
      t.after(() => home.close());
      const nav = width === 390 ? '.tabbar' : '.main-nav';
      const cards = home.locator('.view-list article[data-game]');
      const readCards = () => cards.evaluateAll(cards => cards.map(card => {
        const {width,height} = card.getBoundingClientRect();
        return {html:card.outerHTML,width,height};
      }));
      const before = await readCards();
      assert.ok(before.length);
      await home.locator(`${nav} [data-nav="standings"]`).click();
      await home.locator('.fs-table').waitFor();
      const all = home.locator('.main-nav [data-nav="all"]');
      if (width === 390) await all.dispatchEvent('click');
      else await all.click();
      await cards.first().waitFor();
      assert.deepEqual(await readCards(),before);
    }
  });

  await t.test('NBA 盃待定場次在桌面、手機及抽屜顯示中文隊名與時間', async () => {
    const games = espnGames(nbaCup,{sport:'nba'}).map(game => ({...game,pregame:{}}));
    const feed = {schema:1,date:'2026-12-08',tomorrow:'2026-12-09',leagues:[
      {id:'nba',sport:'nba',name:'NBA',schedule:{status:'ok'},games},
    ]};
    const forbidden = /13:00|TBD|TBA|ESPN|Pinnacle|傷兵與先發名單/;
    const {page:cupPage} = await openPage(browser,1280,feed,Date.parse('2026-12-08T12:50:00+08:00'));
    try {
      for (const [width,layout] of [[1280,'desktop'],[390,'list']]) {
        await cupPage.setViewportSize({width,height:900});
        const rows = cupPage.locator('.gt-' + layout);
        await rows.first().waitFor();
        assert.equal(await rows.count(),2);
        for (const row of await rows.all()) {
          assert.equal(await row.getByText(/^(客|主)?待定$/).count(),3);
          assert.doesNotMatch(await row.innerText(),forbidden);
          assert.equal(await row.locator('time,.market-table').count(),0);
        }
        await rows.first().locator('.gt-hit').click({position:{x:20,y:20}});
        const peek = cupPage.locator('#peek');
        assert.match(await peek.locator('h2').innerText(),/12\/08.*待定/);
        assert.deepEqual(await peek.locator('.gd-name').allTextContents(),['待定','待定']);
        assert.doesNotMatch(await peek.innerText(),forbidden);
        await cupPage.keyboard.press('Escape');
      }
    } finally {
      await cupPage.close();
    }
  });
});
