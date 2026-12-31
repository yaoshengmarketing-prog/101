import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import test from 'node:test';
import {createContext,runInContext} from 'node:vm';
import {lotteryLeague} from './lottery-leagues.mjs';
import * as marketParsers from './lottery-markets.mjs';
import {collectHockey,verifyHockey} from './hockey-collector.mjs';
import {hockeyForm,repairHockeyHistory} from './hockey-history.mjs';
import lotteryIce from './fixtures/hockey-lottery-raw.sample.json' with {type:'json'};
import names from '../data/team-names.json' with {type:'json'};
import ice from './fixtures/hockey-preview.sample.json' with {type:'json'};
import history from './fixtures/hockey-history.sample.json' with {type:'json'};
import raw12 from './fixtures/schedule-results-lottery-raw-2026-12-12.json' with {type:'json'};
import raw13 from './fixtures/schedule-results-lottery-raw-2026-12-13.json' with {type:'json'};

const testTime = '2026-12-09T17:00Z';
const context = createContext({
  URLSearchParams,
  Date:class extends Date { static now() { return Date.parse(testTime); } },
});
const assets = await Promise.all(['live','detail','format','hockey','schedule-results'].map(file =>
  readFile(new URL(`../assets/${file}.js`,import.meta.url),'utf8')));
for (const asset of assets) runInContext(asset,context);
const {taipeiDate,rawGames,nextOpenDay,sections,renderGames,dateLinks,hockeyGames,snapshotGames} = context.Phase1ScheduleResults;
const parsers = {lotteryLeague,...marketParsers};
const render = (games,results = true,sport = 'all',corners) =>
  // 賠率標籤與數字之間是不換行空白，比對時換回一般空白。
  renderGames(sections(games,results,sport),{results,corners,catalog:names}).replaceAll('\u00a0',' ');
const start = '2026-12-09T17:00Z';
const football = {
  id:'101', league:'eng.1', sport:'football', start, status:'final',
  away:{name:'客隊名（香港別名）',id:'1'}, home:{name:'主隊名',id:'2'},
  score:[2,3], extended:true, regulationScore:[2,2],
  periodScores:{firstHalf:[1,0],secondHalf:[1,2],extraTime:[0,1],shootout:[2,4]},
  odds:{taiwan:{moneyline:{home:2,draw:3,away:2},spread:-1,total:3.5},international:{spread:0.25,total:4}}
};
const nbaFinal = {
  id:'201',start:'2026-12-09T01:00Z',status:'final',
  away:{name:'活塞'},home:{name:'籃網'},score:[105,108]
};
const daily = {date:'2026-12-09',leagues:[{id:'nba',games:[
  nbaFinal,{...nbaFinal,id:'202',start:'2026-12-09T03:00Z'},
  {...nbaFinal,id:'203',start:'2026-12-09T16:00Z',status:'scheduled',score:null}
]}]};
const today = {...daily,tomorrow:'2026-12-10'};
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

test('NFL 賽程和賽果在來源拒絕時標示運彩盤可能過期', () => {
  const game = {
    id:'nfl-sample',league:'nfl',sport:'nfl',start,away:{name:'客隊'},home:{name:'主隊'},
    scoreCheck:'verified',odds:{taiwan:{capturedAt:testTime,spread:2.5,total:42.5}}
  };
  for (const [results,status,score] of [[false,'scheduled',null],[true,'final',[17,10]]]) {
    const view = sections([{...game,status,score}],results,'nfl');
    const html = status => renderGames(view,{results,nflOddsStatus:{status}});
    assert.match(html('來源拒絕存取'),/運彩盤[^]*資料可能過期/);
    assert.doesNotMatch(html('已取得'),/資料可能過期/);
  }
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
  assert.match(html,/<tr><th scope="row">運彩盤<\/th>\s*<td>主隊名 -1<small>客 1.45 和 3.85 主 3.65<\/small><\/td>\s*<td>3.5<small>大 1.75 小 1.85<\/small><\/td><td>客 3.00 和 4.00 主 2.00<\/td>/);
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
    const game = {...football,status:'scheduled',home:{name:'超長隊伍名稱'.repeat(20)},odds};
    const page = await browser.newPage();
    for (const width of [390,1200]) {
      await page.setViewportSize({width,height:800});
      const [schedule,result] = await Promise.all(['schedule','results'].map(kind =>
        readFile(new URL(`../card/${kind}-card.html`,import.meta.url),'utf8')));
      for (const [shell,html] of [[schedule,render([game,game],false)],
        [result,render([{...game,status:'final'}])]]) {
        await page.setContent(shell.replace(/<script.*?<\/script>/g,'')
          .replace('</head>',`<style>${css}</style></head>`)
          .replace('<p>載入中…</p>',html));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await page.setContent(`<!doctype html><style>${css}</style><main class="sr-wrap">${render([game],false)}</main>`);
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

test('固定快照依台灣日分組，今日與歷史冰球可讀',() => {
  assert.ok(snapshotGames(today,today.tomorrow).some(game => game.sport === 'nba'));
  assert.ok(snapshotGames(daily,daily.date).some(game => game.status === 'final'));
  assert.ok(hockeyGames(ice,null,ice.date).length);
  const archived = hockeyGames(null,history,taipeiDate(history.games[0].start));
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
    {search:'?date=' + monday},
    {search:'?date=2026-02-30&sport=toString',count:2}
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
    if (!search.includes('sport=nba')) assert.match(nodes.get('#sr-sports').innerHTML,/aria-current="page">全部/);
    const html = nodes.get('#sr-games').innerHTML;
    if (count === undefined) assert.doesNotMatch(html,/看明天賽程/);
    else assert.match(html,new RegExp('當日沒有未開賽或進行中的場次<a href="schedule.html\\?date=2026-12-08">看明天賽程（' + count + ' 場）'));
  }
});

test('四種球類的賽程圖卡逐格標明客、和、主或大、小，賽果圖卡顯示結算', () => {
  for (const [sport,league,draw] of [['nba','nba',false],['football','eng.1',true],
    ['nfl','nfl',false],['hockey','nhl',true]]) {
    const market = (offset) => ({
      spread:-1,spreadPrice:{home:offset+1,away:offset+2,...(draw ? {draw:offset+3} : {})},
      total:3.5,totalPrice:{under:offset+4,over:offset+5},
      moneyline:{home:offset+6,away:offset+7,...(draw ? {draw:offset+8} : {})}
    });
    const game = {...football,sport,league,extended:false,scoreCheck:'verified',
      odds:{taiwan:market(0),international:market(10)}};
    const schedule = render([{...game,status:'scheduled'}],false,sport);
    const rows = [...schedule.matchAll(/<tr><th scope="row">([^<]+)<\/th>([\s\S]*?)<\/tr>/g)];
    assert.deepEqual(rows.map(row => row[1]),['運彩盤','國際盤']);
    for (const [,label,html] of rows) {
      const offset = label === '運彩盤' ? 0 : 10;
      const ordered = (away,tie,home) => [`客 ${offset+away}.00`,...(draw ? [`和 ${offset+tie}.00`] : []),
        `主 ${offset+home}.00`].join(' ');
      const cells = [...html.matchAll(/<td>(.*?)<\/td>/g)].map(cell => cell[1]);
      assert.deepEqual(cells,[
        `主隊名 ${sport === 'nfl' ? '-1.0' : '-1'}<small>${ordered(2,3,1)}</small>`,
        `3.5<small>大 ${offset+5}.00 小 ${offset+4}.00</small>`,ordered(7,8,6)
      ],sport + ' ' + label);
    }
    const result = render([game],true,sport);
    assert.match(result,/國際盤讓分：[\s\S]*國際盤大小：[\s\S]*運彩盤：/);
    assert.doesNotMatch(result,/<td>|sr-markets/);
  }
  assert.equal(context.Phase1Format.marketDetails({...football,status:'scheduled'},
    {football:true})[0].moneyline,'主 2.00 客 2.00 和 3.00');
});

test('冰球跨輪保存賽前盤，跨日結算及後續修補沿用封存盤', async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'hockey-lines-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  await mkdir(join(dataDir,'lottery-raw'));
  const file = join(dataDir,'lottery-raw',lotteryIce.date + '.json');
  const [ticket] = lotteryIce.games;
  const game = {id:'1',start:new Date(ticket.tsstart).toISOString(),teams:['SJS','PIT'],
    stage:2,season:20262027,finish:'overtime',periods:[[1,1],[1,1],[1,1]]};
  const matchup = {id:42,type:'matchup',league:{id:1456},units:'Regular',startTime:game.start,
    participants:[{alignment:'away',name:'San Jose Sharks'},{alignment:'home',name:'Pittsburgh Penguins'}]};
  const offer = (period,type,points,sides) => ({matchupId:42,period,type,status:'open',isAlternate:false,
    prices:sides.map(designation => ({designation,points,price:110}))});
  const markets = [offer(6,'spread',0,['home','away']),offer(6,'total',6.5,['over','under']),
    offer(0,'total',99.5,['over','under'])];
  const seasonStart = '2026-12-06';
  const collect = async ({status,stamp,previous,history,available = true,postStart = false,scan = true}) => {
    const score = status === 'final' ? [3,4] : status === 'live' ? [1,0] : null;
    const primary = {...game,status,score};
    const official = {...primary,id:2026021234};
    const date = taipeiDate(stamp);
    const games = available ? [{...ticket,...(postStart ? {lastObservedAt:stamp} : {})}] : [];
    await writeFile(file,JSON.stringify({...lotteryIce,games}));
    const request = async item => {
      let data = null;
      if (item.startsWith('hockey.schedule.')) data = [primary];
      if (item.startsWith('hockey.history.') && !item.startsWith('hockey.history.goals.')) data = [];
      if (item.startsWith('hockey.check.schedule') || item.startsWith('hockey.check.history.')) {
        data = {seasonStart:scan ? seasonStart : null,games:[official],dates:[seasonStart]};
      }
      if (item === 'hockey.odds.matchups') data = available ? [{...matchup,isLive:postStart}] : [];
      if (item === 'hockey.odds.markets') data = markets;
      return {data,provenance:{updatedAt:stamp}};
    };
    return collectHockey({date,stamp,request,dataDir,previous,history});
  };
  const first = await collect({status:'scheduled',stamp:'2026-12-06T18:00:00Z'});
  const {taiwan,international} = first.snapshot.games[0].hockey;
  assert.equal(taiwan.availability,'open');
  assert.equal(international.regulation.markets.total.line,6.5);
  assert.equal(international.includingExtra.markets.total.line,99.5);
  const missed = await collect({status:'scheduled',stamp:'2026-12-06T19:00:00Z',previous:first.snapshot,available:false});
  assert.deepEqual(missed.snapshot.games[0].hockey.taiwan,taiwan);
  assert.deepEqual(missed.snapshot.games[0].hockey.international,international);
  const newerSaved = structuredClone(first.snapshot);
  const saved = newerSaved.games[0].hockey.taiwan;
  saved.updatedAt = '2026-12-06T18:30:00Z';
  const stale = await collect({status:'scheduled',stamp:'2026-12-06T19:00:00Z',previous:newerSaved});
  assert.deepEqual(stale.snapshot.games[0].hockey.taiwan,saved);
  const retained = render(hockeyGames(stale.snapshot,null,lotteryIce.date),false);
  assert.match(retained, new RegExp('<time datetime="' + saved.updatedAt + '">'));
  assert.ok(!retained.includes(ticket.lastObservedAt));

  const liveArgs = {status:'live',stamp:'2026-12-06T20:30:00Z',postStart:true};
  const unobserved = await collect(liveArgs);
  assert.equal(unobserved.snapshot.games[0].hockey.taiwan,null);
  assert.deepEqual(unobserved.snapshot.games[0].hockey.international,{});
  const fallback = await collect({...liveArgs,postStart:false});
  assert.deepEqual(fallback.snapshot.games[0].hockey.taiwan,{...taiwan,availability:'closed'});
  assert.deepEqual(fallback.snapshot.games[0].hockey.international,{});
  const live = await collect({...liveArgs,previous:missed.snapshot});
  const ended = await collect({status:'final',stamp:'2026-12-06T23:00:00Z',postStart:true,previous:live.snapshot});
  const closed = {...taiwan,availability:'closed'};
  for (const run of [live,ended]) {
    assert.deepEqual(run.snapshot.games[0].hockey.taiwan,closed);
    assert.deepEqual(run.snapshot.games[0].hockey.international,international);
  }
  const archived = ended.history.games[0];
  const lines = {taiwan:closed,international:{regulation:international.regulation}};
  assert.deepEqual(archived.lines,lines);
  for (const bad of [{}, {...lines,includingExtra:{}},
    {...lines,taiwan:{...closed,updatedAt:liveArgs.stamp}},
    {...lines,taiwan:{...closed,is4inrunning:true}}]) {
    assert.throws(() => verifyHockey(ended.snapshot,{games:[{...archived,lines:bad}]}),/歷史盤口/);
  }
  const changedLines = structuredClone(ended.snapshot);
  changedLines.games[0].hockey.international.regulation.markets.total.line = 9.5;
  const rescanned = await collect({status:'final',stamp:'2026-12-07T00:00:00Z',
    previous:changedLines,history:ended.history});
  assert.deepEqual(rescanned.history.games[0].lines,lines);
  const later = await collect({status:'final',stamp:'2026-12-07T16:30:00Z',previous:ended.snapshot,history:ended.history});
  assert.deepEqual(later.snapshot.games,[]);
  assert.deepEqual(later.history.games[0].lines,lines);
  const corrected = {...game,status:'final',score:[2,3],periods:[[1,1],[1,1],[0,0]]};
  const repaired = repairHockeyHistory(later.history,[corrected],[{...corrected,id:archived.id}],seasonStart).history;
  assert.deepEqual(repaired.games[0].score,[2,3]);
  assert.deepEqual(repaired.games[0].lines,lines);

  const {lines:removed,...old} = archived;
  const oldHistory = {...ended.history,games:[old]};
  const cached = await collect({status:'final',stamp:'2026-12-07T00:00:00Z',
    previous:live.snapshot,history:oldHistory,scan:false});
  assert.deepEqual(cached.history.games[0].lines,lines);
  assert.ok(!Object.hasOwn(oldHistory.games[0],'lines'));
  const recent = {...game,start:'2026-12-08T02:00Z'};
  assert.deepEqual(hockeyForm([archived],recent),hockeyForm([old],recent));
  const page = archive => render(hockeyGames(null,{games:[archive]},lotteryIce.date));
  assert.match(page(later.history.games[0]),/60 分鐘結算比分[\s\S]*3 : 3[\s\S]*國際盤讓分：[^<]+ 平手盤 走[\s\S]*國際盤大小：6.5 小[\s\S]*運彩盤：和局、讓分客過、開小/);
  assert.doesNotMatch(page(old),/國際盤|運彩盤：|<td>/);
});

test('新頁及兩張圖卡共用腳本、首頁連結可解析，圖卡沒有分頁', async () => {
  for (const page of ['schedule.html','results.html','card/schedule-card.html','card/results-card.html']) {
    const address = new URL('../' + page,import.meta.url);
    const html = await readFile(address,'utf8');
    const js = html.match(/src="([^"]*schedule-results\.js)"/)[1];
    assert.equal(new URL(js,address).href,new URL('../assets/schedule-results.js',import.meta.url).href);
    const liveJs = html.match(/src="([^"]*v2-live-engine\.js)"/)?.[1];
    if (page.includes('schedule')) {
      assert.ok(liveJs);
      assert.equal(new URL(liveJs,address).href,new URL('../assets/v2-live-engine.js',import.meta.url).href);
    } else {
      assert.equal(liveJs,undefined);
    }
    const home = html.match(/class="sr-brand" href="([^"]+)"/)[1];
    assert.equal(new URL(home,address).href,new URL('../index.html',import.meta.url).href);
    assert.doesNotMatch(html,/分頁|pagination|ESPN|Pinnacle|平博/i);
  }
  assert.match(render([],false),/當日沒有未開賽或進行中的場次/);
  assert.match(render([]),/當日沒有完賽場次/);
  const game = {...football,status:'scheduled',start:'2026-12-09T17:02Z',away:{name:'Liverpool',id:'364'}};
  assert.match(render([game],false),/<time[^>]+>01:02<\/time>[\s\S]*利物浦/);
});

test('賠率標籤與數字之間不換行，窄螢幕只在各組之間換行',() => {
  const html = renderGames(sections([{...football,status:'live',odds:{taiwan:{moneyline:{home:2,away:3,draw:4}}}}],false,'all'),{results:false,catalog:names});
  assert.match(html,/客 3\.00 和 4\.00 主 2\.00/);
});

test('賽程卡片在盤口下顯示美國職籃重點，足球卡片與原本逐字相同', () => {
  const pregame = {nbaMeetings:{rows:[]},nbaOut:{names:[['甲','乙'],[]],counts:[3,null]}};
  const scheduled = {
    league:'nba',sport:'nba',start,status:'scheduled',pregame,
    away:{name:'活塞'},home:{name:'籃網'},odds:{taiwan:{total:210}},
  };
  assert.match(render([scheduled],false),/<\/table><div class="nba-card-notes"><p>本季首次交手<\/p><p>主要缺陣　客：甲、乙 等 3 人<\/p><\/div>/);
  assert.doesNotMatch(render([{...scheduled,pregame:{}}],false),/nba-card-notes/);

  const soccer = {...scheduled,league:'eng.1',sport:'football',odds:null,away:{name:'客隊名'},home:{name:'主隊名'}};
  const card = render([soccer],false).match(/<article[\s\S]*?<\/article>/)?.[0];
  assert.equal(card,[
    '<article class="sr-card sr-schedule"><header><time datetime="2026-12-09T17:00Z">01:00</time>・英超・未開賽</header>',
    '      <div class="sr-matchup"><span><small>客</small> 客隊名</span>',
    '      <strong class="sr-score">對</strong>',
    '      <span><small>主</small> 主隊名</span></div>',
    '      ',
    '    </article>',
  ].join('\n'));
});

test('冰球 v2 hub 已完賽時，賽程移除快照中仍進行的場次', () => {
  const final = ice.games.find(row => row.status === 'final');
  const game = {...final,status:'live'};
  const snapshot = {...ice,games:[game]};
  const [awayScore,homeScore] = final.score;
  const hub = {leagues:[{games:[{id:game.id.slice(4),leagueId:'nhl',status:'已結束',awayScore,homeScore}]}]};
  const date = taipeiDate(game.start);
  const games = hockeyGames(snapshot,null,date);
  assert.match(render(games,false),/進行中/);
  const synced = context.Phase1ScheduleResults.syncHubGames(games,[null,hub]);
  assert.equal(synced[0].status,'final');
  assert.match(render(synced,false),/當日沒有未開賽或進行中的場次/);
  assert.equal(games[0].status,'live');
  verifyHockey({...snapshot,games:[synced[0]]});
});

test('賽程輪詢以即時引擎更新狀態並移除完賽場次', async () => {
  const {pollSchedule} = context.Phase1ScheduleResults;
  const engineContext = createContext({});
  runInContext(await readFile(new URL('../assets/v2-live-engine.js',import.meta.url),'utf8'),engineContext);
  const engine = engineContext.V2LiveEngine;
  const game = {...football,status:'live'};
  let games = [game];
  let poll;
  pollSchedule(() => games,next => { games = next; },{
    ...engine,
    startPolling: options => { poll = options; },
    fetchScoreboards: async ([current]) => {
      assert.equal(current.leagueId,'eng.1');
      return {updates:new Map([[current,{status:'final',awayScore:game.score[0],homeScore:game.score[1]}]]),failed:false};
    }
  },{});
  assert.equal(await poll.refresh(),true);
  assert.equal(poll.games().length,0);
  assert.equal(sections(games,false,'all').counts.all,0);
});

test('賽程以共用隊名表配對 ESPN，不同賽事 ID 也能更新冰球比分', async () => {
  const engineContext = createContext({AbortSignal});
  runInContext(await readFile(new URL('../assets/v2-live-engine.js',import.meta.url),'utf8'),engineContext);
  const engine = engineContext.V2LiveEngine;
  const start = '2026-12-29T00:00:00Z';
  assert.equal(names.nhl.TBL.espn,'TB');
  assert.equal(names.nhl.UTA.espn,'UTAH');
  for (const [key,team] of Object.entries(names.nhl).filter(([,team]) => team.espn)) {
    let games = [{id:'nhl-2026020623',league:'nhl',sport:'hockey',start,status:'live',
      away:{key},home:{key:'CAR'},score:[0,2]}];
    let poll;
    let score = 5;
    const comp = () => ({id:'401893016',date:start,status:{type:{state:'in'}},
      competitors:[
        {homeAway:'away',team:{abbreviation:team.espn},score:'0'},
        {homeAway:'home',team:{displayName:names.nhl.CAR.english},score:String(score)}
      ]});
    context.Phase1ScheduleResults.pollSchedule(() => games,next => { games = next; },{
      ...engine,startPolling: options => { poll = options; },
      fetchScoreboards: (candidates,_request,_now,catalog) => engine.fetchScoreboards(candidates,async () => ({
        ok:true,json:async () => ({events:[{id:'401893016',competitions:[comp()]}]})
      }),undefined,catalog)
    },{},names);
    assert.equal(await poll.refresh(),true);
    assert.deepEqual(Array.from(games[0].score),[0,5],key);
    score = 2;
    assert.equal(await poll.refresh(),true);
    assert.deepEqual(Array.from(games[0].score),[0,5],key);
  }
});
