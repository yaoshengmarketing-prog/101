import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { browserAvailable } from './nba-post-card-html.mjs';

const date = '2026-12-04';
const now = Date.parse(`${date}T10:01:00+08:00`);
const espnUrl = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261204';
const game = (id,status,time,away,home,fields = {}) => ({
  id, status, start:`${date}T${time}:00+08:00`, away:{id:'1',name:away}, home:{id:'2',name:home}, pregame:{}, ...fields
});
const live = game('101','live','09:00','騎士','公牛',{
  espnId:'101', provenance:{url:espnUrl}, score:[106,90],
  odds:{taiwan:{code:'325',spread:3.5,total:235.5},international:{spread:4,total:235.5}},
  pregame:{sides:[{injuries:{value:[{name:'Evan Mobley',status:'缺陣'},{name:'Nae’Qwan Tomlin',status:'缺陣'}]}},
    {injuries:{value:[{name:'Caleb Wilson',status:'缺陣'}]}}]}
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
const nextFootball = game('203','scheduled','20:30','利物浦','切爾西');
const snapshot = {schema:1,date,tomorrow:'2026-12-05',leagues:[
  {id:'nba',sport:'nba',name:'NBA',schedule:{status:'ok'},games:[live,upcoming,postponed]},
  {id:'eng.1',sport:'football',name:'英超',schedule:{status:'ok'},games:[football,shootout,nextFootball]}
]};
const files = ['index.html',...['home.css','live.js','detail.js','format.js','app.js'].map(file => `assets/${file}`)];
const assets = new Map(await Promise.all(files.map(async file => [file,await readFile(new URL(`../${file}`,import.meta.url),'utf8')])));
const scripts = ['live.js','detail.js','format.js','app.js'];

function renderList(width) {
  const view = {};
  const context = vm.createContext({
    document:{currentScript:null,querySelector:() => null,getElementById:id => id === 'view' ? view : null},
    location:{href:'https://phase1.test/'}, URL, URLSearchParams, localStorage:{getItem:() => null},
    matchMedia:query => ({matches:query === '(min-width:1024px)' && width >= 1024})
  });
  for (const file of scripts.slice(0,-1)) vm.runInContext(assets.get(`assets/${file}`),context);
  const app = assets.get('assets/app.js');
  const bootstrap = app.lastIndexOf('\n  applyTheme();');
  assert.ok(bootstrap > 0);
  context.snapshot = snapshot;
  vm.runInContext(app.slice(0,bootstrap) + '\n data = snapshot; renderView(); })();',context);
  return view.innerHTML;
}

const fingerprint = html => createHash('sha256').update(html).digest('hex');

test('390px、599px 與桌面切換點以下維持 main 的賽程標記及文字', () => {
  // main 3b62182cf 對相同賽程資料產生的完整列表 HTML。
  const baseline = '133a43b05bc60642a688d150d5b691edb0a8ad04b13aa08d1da39b1656f568d7';
  for (const width of [390,599,1023]) assert.equal(fingerprint(renderList(width)),baseline,`${width}px`);
});

test('桌面從 1024px 起使用五欄，分節、缺盤、傷兵沿用既有資料', () => {
  const html = renderList(1024);
  const row = id => html.match(new RegExp(`data-game="${id}"[^>]*>([\\s\\S]*?)</article>`))[1];
  for (const game of [live,upcoming,postponed,football,shootout,nextFootball]) {
    assert.deepEqual([...row(game.id).matchAll(/class="scoreboard-(status|teams|periods|markets|actions)"/g)].map(match => match[1]),
      ['status','teams','periods','markets','actions']);
  }
  const headers = id => [...row(id).matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(match => match[1]);
  assert.deepEqual(headers(upcoming.id),['第一節','第二節','第三節','第四節','OT']);
  assert.deepEqual(headers(football.id),['上半','下半']);
  assert.deepEqual(headers(shootout.id),['上半','下半','延長','點球']);
  assert.equal([...row(upcoming.id).matchAll(/<td>–<\/td>/g)].length,10);
  assert.match(row(upcoming.id),/<span>運彩<\/span><span>–<\/span>/);
  assert.match(row(upcoming.id),/<span>國際<\/span><span>拓荒者 -10\.5｜大小 226\.5<\/span>/);
  assert.match(row(football.id),/<span>國際<\/span><span>–<\/span>/);
  assert.equal([...row(postponed.id).matchAll(/<span>–<\/span>/g)].length,2);
  assert.match(row(live.id),/缺陣 客 2・主 1.*Evan Mobley 缺陣.*Caleb Wilson 缺陣/);
  assert.doesNotMatch(row(football.id),/scoreboard-injuries/);
  assert.doesNotMatch(html,/尚無資料/);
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

async function openPage(browser, width) {
  const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  await page.clock.install({time:now});
  await page.clock.pauseAt(now+1000);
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
      if (file === 'data/today.json') return route.fulfill({json:snapshot});
      if (assets.has(file)) {
        const contentType = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html';
        return route.fulfill({body:assets.get(file),contentType:`${contentType}; charset=utf-8`});
      }
    }
    return route.fulfill({status:404});
  });
  await page.goto('https://phase1.test/');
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
    assert.equal(await style(liveRow.locator('td').first(),'fontSize'),'16px');
    assert.equal(await style(liveRow.locator('.scoreboard-market').first(),'fontSize'),'15px');
    assert.equal(await style(liveRow.locator('.scoreboard-injuries'),'fontSize'),'14px');
    assert.equal(await style(liveRow.locator('.scoreboard-injuries'),'webkitLineClamp'),'2');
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
    assert.equal(await page.locator('.bd-focus .gt-focus[data-game="101"]').count(),1);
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
    assert.match(await row.locator('.scoreboard-markets').innerText(),/目前 198 分/);
  });

  await t.test('390px 與 599px 仍用 main 的手機尺寸與盤口文字', async () => {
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
      assert.match(await cards.first().innerText(),/運彩 尚無資料/);
    }
  });
});
