import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';
import {createContext,runInContext} from 'node:vm';
import {lotteryLeague} from './lottery-leagues.mjs';
import * as marketParsers from './lottery-markets.mjs';
import names from '../data/team-names.json' with {type:'json'};
import today from '../data/today.json' with {type:'json'};
import daily from '../data/daily/2026-12-09.json' with {type:'json'};
import ice from '../data/hockey.json' with {type:'json'};
import history from '../data/hockey-history.json' with {type:'json'};
import raw12 from '../data/lottery-raw/2026-12-12.json' with {type:'json'};
import raw13 from '../data/lottery-raw/2026-12-13.json' with {type:'json'};

const context = createContext({URLSearchParams});
const assets = await Promise.all(['live','detail','format','hockey','schedule-results'].map(file =>
  readFile(new URL(`../assets/${file}.js`,import.meta.url),'utf8')));
for (const asset of assets) runInContext(asset,context);
const {taipeiDate,rawGames,nextOpenDay,sections,renderGames,dateLinks,hockeyGames,snapshotGames} = context.Phase1ScheduleResults;
const parsers = {lotteryLeague,...marketParsers};
const render = (games,results = true,sport = 'all',corners) =>
  renderGames(sections(games,results,sport),{results,corners,catalog:names});
const start = '2026-12-09T17:00Z';
const football = {
  id:'101', league:'eng.1', sport:'football', start, status:'final',
  away:{name:'客隊名（香港別名）',id:'1'}, home:{name:'主隊名',id:'2'},
  score:[2,3], extended:true, regulationScore:[2,2],
  periodScores:{firstHalf:[1,0],secondHalf:[1,2],extraTime:[0,1],shootout:[2,4]},
  odds:{taiwan:{moneyline:{home:2,draw:3,away:2},spread:-1,total:3.5},international:{spread:0.25,total:4}}
};
const corners = {'eng.1/101':{start,teams:['2','1'],full:[6,4]}};
const event = (id,league,overrides = {}) => ({
  idfoevent:id,tournamentname:league,tsstart:'2026-12-14T01:00:00+08:00',istradable:true,listcode:'1234',
  participantname_away:'利物浦',participantname_home:'兵工廠',
  markets:[{ismainline:true,istradable:true,externalreference:'14/hcp=0:1',
    selections:[{externalreference:'1713',price:1.8}]}],...overrides
});

test('台灣日期和第三格依日期檔、涵蓋聯賽及不重複的開賣場次決定',async () => {
  assert.equal(taipeiDate('2026-12-09T16:00Z'),'2026-12-10');
  assert.equal(rawGames(raw12,raw12.date,parsers).length,0);
  assert.equal(rawGames(raw13,raw13.date,parsers).length,0);
  const date = '2026-12-14';
  const entries = [event('one','英格蘭超級聯賽'),event('one','Premier League - England'),
    event('two','日本甲級聯賽'),event('three','國家冰球聯盟',{istradable:false}),event('four','UFC數字賽')];
  const snapshots = {[raw12.date]:raw12,[raw13.date]:raw13,[date]:{date,games:entries}};
  const requested = [];
  const read = async path => {
    requested.push(path);
    return snapshots[path.split('/').pop().slice(0,-5)];
  };
  const next = await nextOpenDay('2026-12-10',read,parsers);
  assert.equal(next.date,date);
  assert.equal(next.count,2);
  assert.deepEqual(requested,['12','13','14'].map(day => `lottery-raw/2026-12-${day}.json`));
  const html = dateLinks('schedule.html','2026-12-10',date,'football',false,next);
  assert.match(html,/下一個有開賣的日子 12\/14.*已開 2 場/);
  assert.match(html,/schedule.html\?date=2026-12-14&amp;sport=football/);
  assert.doesNotMatch(html,/後天/);
  const games = rawGames(snapshots[date],date,parsers);
  assert.equal(games[0].odds.taiwan.spread,-1);
  assert.match(render(games,false),/利物浦[\s\S]*兵工廠[\s\S]*運彩盤/);
  assert.doesNotMatch(render(games,false),/國際盤/);
  snapshots[date].games.push(event('five','澳洲A聯賽'));
  assert.equal((await nextOpenDay('2026-12-10',read,parsers)).count,3);
  delete snapshots[raw13.date];
  requested.length = 0;
  const missing = await nextOpenDay('2026-12-10',read,parsers);
  assert.equal(missing,null);
  assert.deepEqual(requested,['12','13'].map(day => `lottery-raw/2026-12-${day}.json`));
  assert.doesNotMatch(dateLinks('schedule.html','2026-12-10',date,'all',false,missing),/下一個有開賣的日子/);
});

test('賽程盤口表依盤別與玩法排列，賠率另起一行',() => {
  const odds = {
    taiwan:{spread:-1,spreadPrice:{home:3.65,away:1.45,draw:3.85},total:3.5,
      totalPrice:{over:1.75,under:1.85},moneyline:{home:2,away:3,draw:4}},
    international:{spread:'0',total:3}
  };
  const html = render([{...football,status:'live',odds}],false);
  assert.match(html,/<table class="sr-markets" aria-label="盤口">/);
  assert.match(html,/<th scope="col">讓分<\/th><th scope="col">大小<\/th><th scope="col">不讓分<\/th>/);
  assert.match(html,/<tr><th scope="row">運彩盤<\/th>\s*<td>主隊名 -1<small>客 1.45 和 3.85 主 3.65<\/small><\/td>\s*<td>3.5<small>大 1.75 小 1.85<\/small><\/td><td>主 2.00 客 3.00 和 4.00<\/td>/);
  assert.match(html,/<tr><th scope="row">國際盤<\/th>\s*<td>主隊名 平手盤<\/td>/);
  assert.doesNotMatch(html,/過盤|開大|目前 \d+ 球/);
  assert.doesNotMatch(render([{...football,status:'scheduled',odds:{taiwan:{code:'1234'}}}],false),/<table/);
});

test('Chrome 在 390 與 1200 像素檢查盤口表的寬度及最小字級',async t => {
  const executablePath = process.env.CHROME_BIN ||
    ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);
  const require = createRequire(import.meta.url);
  let browser;
  try {
    const {chromium} = require('playwright-core');
    if (!executablePath) return t.skip('未安裝 Chrome');
    browser = await chromium.launch({executablePath});
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND' || /(?:crashpad|sandbox_host_linux)[^\n]*Operation not permitted/.test(error.message)) {
      return t.skip('環境無法啟動 Chrome');
    }
    throw error;
  }
  try {
    const css = await readFile(new URL('../assets/schedule-results.css',import.meta.url),'utf8');
    const odds = {...football.odds,taiwan:{...football.odds.taiwan,
      spreadPrice:{home:3.65,away:1.45,draw:3.85},totalPrice:{over:1.75,under:1.85}}};
    const game = {...football,status:'scheduled',home:{name:'很長的測試用主隊名稱'},odds};
    const page = await browser.newPage();
    for (const width of [390,1200]) {
      await page.setViewportSize({width,height:800});
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style>
        <main class="sr-wrap">${render([game,game],false)}</main>`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      for (const table of await page.locator('.sr-markets').all()) {
        assert.ok(await table.evaluate(element =>
          element.scrollWidth <= element.clientWidth &&
          [...element.querySelectorAll('th,td,small')].every(cell => parseFloat(getComputedStyle(cell).fontSize) >= 12)));
      }
    }
  } finally {
    await browser.close();
  }
});

test('賽程冰球盤口只列運彩盤與國際盤的 60 分鐘盤口',() => {
  const source = (spread,total) => ({markets:{spread:{line:spread},total:{line:total}}});
  const game = {...football,league:'nhl',status:'scheduled',hockey:{
    taiwan:source(-1,4.5),international:{regulation:source(0,5.5),includingExtra:source(-2,9.5)}
  }};
  const html = render(hockeyGames({games:[game]},null,'2026-12-10'),false);
  assert.match(html,/運彩盤<\/th>\s*<td>主隊名 -1<\/td>\s*<td>4.5<\/td>/);
  assert.match(html,/國際盤<\/th>\s*<td>主隊名 平手盤<\/td>\s*<td>5.5<\/td>/);
  assert.equal((html.match(/scope="row"/g) ?? []).length,2);
  assert.doesNotMatch(html,/含延長|射門決勝|9\.5/);
});

test('現有快照依台灣日分組，今日與歷史冰球可讀',() => {
  assert.ok(snapshotGames(today,today.tomorrow).some(game => game.sport === 'nba'));
  assert.ok(snapshotGames(daily,daily.date).some(game => game.status === 'final'));
  assert.ok(hockeyGames(ice,null,ice.date).length);
  const archived = hockeyGames(null,history,'2026-12-09');
  assert.ok(archived.length);
  assert.doesNotMatch(render(archived),/國際盤|運彩盤：/);
  assert.match(render(archived),/第3節/);
});

test('賽程只列未開賽與進行中，賽果只列完賽，球類與聯賽場數隨資料變化',() => {
  const scheduled = {...football,id:'102',away:{name:'等待開賽'},status:'scheduled',score:[9,8]};
  const live = {...football,id:'103',away:{name:'正在比賽'},status:'live',score:[3,1]};
  const games = [football,scheduled,live];
  const schedule = render(games,false);
  const results = render(games);
  assert.match(schedule,/等待開賽[\s\S]*正在比賽[\s\S]*3 : 1/);
  assert.doesNotMatch(schedule,/9 : 8|結算比分|客隊名|過盤|開大/);
  assert.match(schedule,/英超 <span>2 場/);
  assert.match(results,/英超 <span>1 場/);
  assert.doesNotMatch(results,/等待開賽|正在比賽|西甲/);
  assert.equal(sections(games,false,'football').counts.football,2);
  assert.equal(sections([football,live],false,'football').counts.football,1);
  assert.equal(sections(games,true,'football').counts.all,1);
  assert.equal(sections(games,true,'nba').groups.length,0);
});

test('足球依順序呈現正規比分、國際盤、總進球、半場、加時點球、角球與單場標記',() => {
  const html = render([football],true,'football',corners);
  assert.match(html,/90 分鐘結算比分[\s\S]*sr-score">2 : 2/);
  assert.match(html,/國際盤讓分：主隊名 \+0.25 半過[\s\S]*國際盤大小：4 走[\s\S]*總進球 4・平手[\s\S]*上半[\s\S]*下半[\s\S]*<small[^>]*>（加時 2:3，點球 2:4）[\s\S]*角球（客／主）：4 : 6[\s\S]*運彩盤：和局、讓分客過、開大/);
  const zero = {...football,home:{name:'皇家貝提斯'},odds:{international:{spread:'0'}}};
  assert.match(render([zero]),/國際盤讓分：皇家貝提斯 平手盤 走/);
  assert.match(render([{...zero,extended:false,score:[3,2]}]),/國際盤讓分：客隊名 平手盤 過/);
  assert.doesNotMatch(html,/香港別名|ESPN|Pinnacle|平博|運彩官網|更新|勝率|統計|%/i);
  const home = {...football,extended:false,score:[0,1],odds:{taiwan:{moneyline:{home:2},spread:-1,total:1.5}}};
  assert.match(render([home]),/總進球 1・主隊名淨勝 1 球[\s\S]*運彩盤：主勝、讓分和過、開小/);
  assert.match(render([{...home,score:[1,0]}]),/運彩盤：客勝、讓分客過、開小/);
  assert.doesNotMatch(render([{...football,regulationScore:null}]),/sr-score">2 : 3|運彩盤：/);
});

test('冰球以六十分鐘結算，另列射門決勝或加時',() => {
  const game = {
    id:'nhl-test', start, league:'nhl', sport:'hockey', status:'final', score:[2,3],
    away:{key:'BOS'}, home:{key:'FLA'},
    hockey:{score:{regulation:[2,2],periods:[[1,1],[1,0],[0,1]],finish:'shootout'}},
    odds:{taiwan:{moneyline:{home:2,draw:4,away:2},spread:-1,total:4.5},international:{spread:0,total:4.5}}
  };
  assert.match(render([game]),/60 分鐘結算比分[\s\S]*sr-score">2 : 2[\s\S]*國際盤讓分：佛羅里達美洲豹 平手盤 走[\s\S]*國際盤大小：4.5 小[\s\S]*第3節[\s\S]*<small[^>]*>（點球 2:3）[\s\S]*運彩盤：和局、讓分客過、開小/);
  game.hockey.score.finish = 'overtime';
  assert.match(render([game]),/<small[^>]*>（加時 2:3）/);
});

test('NBA 和 NFL 終場含延長，分差使用分',() => {
  const game = {
    league:'nba',sport:'nba',status:'final',start,away:{name:'活塞'},home:{name:'籃網'},score:[105,108],
    periodScores:{quarters:[[25,25],[25,25],[25,25],[25,25]],overtime:[5,8]},
    odds:{taiwan:{total:210},international:{total:210}}
  };
  assert.match(render([game]),/sr-score">105 : 108[\s\S]*國際盤大小：210 大[\s\S]*總分 213・籃網贏 3 分[\s\S]*第四節[\s\S]*延長[\s\S]*5 : 8[\s\S]*運彩盤：開大/);
  const nfl = {...game,league:'nfl',sport:'nfl',scoreCheck:'verified',score:[20,23],
    nflPeriods:{quarters:[[7,7],[3,3],[7,7],[3,3]],overtime:[0,3]}};
  assert.match(render([nfl]),/總分 43・籃網贏 3 分[\s\S]*延長[\s\S]*0 : 3/);
  assert.doesNotMatch(render([{...nfl,scoreCheck:'pending'}]),/國際盤大小|運彩盤：/);
});

test('80% 逐玩法及聯賽判定，運彩標記不參與任何統計',() => {
  const games = Array.from({length:5},(_,i) => ({...football,id:String(i),odds:{
    taiwan:football.odds.taiwan,international:{spread:i < 4 ? -0.5 : null,total:i < 3 ? 2.5 : null}
  }}));
  games.push({...football,league:'esp.1',odds:{international:{total:3.5}}});
  const html = render(games);
  const [england,spain] = html.split('西甲');
  assert.equal((england.match(/國際盤讓分/g) ?? []).length,4);
  assert.doesNotMatch(england,/國際盤大小/);
  assert.equal((england.match(/運彩盤：/g) ?? []).length,5);
  assert.match(spain,/國際盤大小：3.5 大/);
  assert.doesNotMatch(html,/樣本|覆蓋率|統計|勝率|%/);
});

test('延期、腰斬與取消只列在賽果頁全部卡片之後',() => {
  const games = [football,...['postponed','abandoned','cancelled'].map(status => ({...football,status}))];
  const html = render(games);
  assert.equal((html.match(/class="sr-card/g) ?? []).length,1);
  assert.match(html,/<\/details><section class="sr-changes">[\s\S]*・延期<\/li>[\s\S]*・腰斬<\/li>[\s\S]*・取消<\/li>/);
  assert.doesNotMatch(render(games,false),/class="sr-card|腰斬|取消|延期/);
});

test('兩個賽果入口載入同一份歷史日檔，日期控制保留球類',async () => {
  const files = {
    'daily/2026-12-09.json':daily,
    'daily/2026-12-08.json':{...daily,date:'2026-12-08'},
    'team-names.json':names,
    'hockey-history.json':history
  };
  const pages = [];
  for (const card of [false,true]) {
    const nodes = new Map();
    let dateChange;
    let navigateTo;
    let done;
    const rendered = new Promise(resolve => { done = resolve; });
    const node = id => {
      if (!nodes.has(id)) nodes.set(id,{
        addEventListener:(_event,listener) => { dateChange = listener; },
        removeAttribute:() => done()
      });
      return nodes.get(id);
    };
    const address = new URL('https://preview.example/preview/phase1/' +
      (card ? 'card/results-card.html' : 'results.html') + '?date=2026-12-09&sport=nba');
    const app = createContext({
      URL, URLSearchParams,
      Date:class extends Date { static now() { return Date.parse('2026-12-10T01:00:00Z'); } },
      location:{href:address.href,search:address.search,pathname:address.pathname,assign:url => { navigateTo = url; }},
      document:{querySelector:() => ({dataset:{sr:'results'},hasAttribute:() => card,querySelector:node})},
      fetch:async url => {
        assert.ok(url.pathname.startsWith('/preview/phase1/data/'));
        const value = files[url.pathname.split('/data/')[1]];
        return {ok:!!value,json:async () => value};
      }
    });
    for (const asset of assets) runInContext(asset,app);
    await rendered;
    assert.equal(node('#sr-heading-date').textContent,'12/09（三）・台灣時間');
    assert.match(node('#sr-dates').innerHTML,/昨天 12\/09（三）/);
    assert.match(node('#sr-games').innerHTML,/NBA 今晨結果/);
    assert.match(node('#sr-sports').innerHTML,/NBA <span>2<\/span>/);
    assert.match(String(node('#sr-related').href),/date=2026-12-09&sport=nba/);
    node('#sr-date').value = '2026-12-07';
    await dateChange();
    assert.match(node('#sr-date-note').textContent,/沒有可選/);
    assert.equal(navigateTo,undefined);
    node('#sr-date').value = '2026-12-08';
    await dateChange();
    assert.equal(navigateTo,address.pathname.split('/').pop() + '?date=2026-12-08&sport=nba');
    pages.push(node('#sr-games').innerHTML);
  }
  assert.equal(pages[0],pages[1]);
});

test('預設今天沒有賽程時，才顯示資料算出的明日場數和連結',async () => {
  const monday = '2026-12-07';
  const nextStart = '2026-12-08T02:00Z';
  const scheduled = {...football,start:nextStart,status:'scheduled'};
  const final = {...scheduled,status:'final'};
  const live = {...scheduled,start:'2026-12-07T03:00Z',status:'live'};
  const iceGame = {...scheduled,league:'nhl',id:'ice'};
  for (const {search = '',games = [scheduled,final],iceGames = [iceGame],count} of [
    {count:2},
    {search:'?sport=nba',count:2},
    {games:[final],iceGames:[],count:0},
    {games:[scheduled,live]},
    {search:'?date=' + monday}
  ]) {
    const address = new URL('https://preview.example/schedule.html' + search);
    const files = {
      'today.json':{schema:1,leagues:[{id:'eng.1',games}]},
      'hockey.json':{games:iceGames}
    };
    const nodes = new Map();
    const rendered = new Promise(resolve => {
      for (const id of ['#sr-games','#sr-dates','#sr-date','#sr-heading-date','#sr-related','#sr-sports']) {
        nodes.set(id,{addEventListener() {},removeAttribute:resolve});
      }
    });
    const app = createContext({
      URL,URLSearchParams,
      Date:class extends Date { static now() { return Date.parse('2026-12-07T04:00Z'); } },
      location:address,
      document:{querySelector:() => ({dataset:{sr:'schedule'},hasAttribute:() => false,querySelector:id => nodes.get(id)})},
      fetch:async url => {
        const value = files[url.pathname.split('/').pop()];
        return {ok:!!value,json:async () => value};
      }
    });
    for (const asset of assets) runInContext(asset,app);
    await rendered;
    assert.equal(nodes.get('#sr-heading-date').textContent,'12/07（一）・台灣時間');
    assert.match(nodes.get('#sr-dates').innerHTML,/明天 12\/08（二）/);
    const html = nodes.get('#sr-games').innerHTML;
    if (count === undefined) assert.doesNotMatch(html,/看明天賽程/);
    else assert.match(html,new RegExp('當日沒有未開賽或進行中的場次<a href="schedule.html\\?date=2026-12-08">看明天賽程（' + count + ' 場）'));
  }
});
