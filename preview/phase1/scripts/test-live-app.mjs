import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const asset = file => readFile(new URL('../assets/' + file,import.meta.url),'utf8');
const [liveCode,detailCode,formatCode,appCode] =
  await Promise.all(['live.js','detail.js','format.js','app.js'].map(asset));
const fixture = async name => JSON.parse(await readFile(new URL('./fixtures/' + name,import.meta.url),'utf8'));
const teamNames = JSON.parse(await readFile(new URL('../data/team-names.json',import.meta.url),'utf8'));
const url = 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=20261201';
const id = '12345';
const game = {
  id, espnId:id, start:'2026-12-01T23:30:00+08:00', status:'live', score:[0,0],
  away:{id:'1',name:'客隊'}, home:{id:'2',name:'主隊'}, provenance:{url}, pregame:{}
};
const snapshot = (date,games) => ({date,leagues:[{id:'eng.1',name:'英超',sport:'football',games}]});
const response = (scores,final = false) => ({events:[{id,competitions:[{
  status:{type:{state:final ? 'post' : 'in'}},
  ...(final ? {endDate:'2026-12-02T01:20:00+08:00'} : {}),
  competitors:['away','home'].map((homeAway,i) => ({homeAway,score:scores[i],team:{id:String(i+1)}}))
}]}]});

function page(storage = new Map(), proxy = '') {
  let now = Date.parse('2026-12-01T23:45:00+08:00');
  let request = () => response([0,0]);
  let timerId = 0;
  const timers = new Map();
  const warning = {hidden:true};
  const document = {
    hidden:false, currentScript:null,
    querySelector:selector => selector === 'meta[name="phase1-flashscore-proxy"]' ? {content:proxy} : null,
    querySelectorAll:() => [],
    getElementById:id => id === 'live-warning' ? warning : null,
    addEventListener:(event,callback) => { document[event] = callback; }
  };
  const context = vm.createContext({
    document, location:{search:'?day=today',href:'https://example.test/'}, matchMedia:() => ({}),
    URL, URLSearchParams, CSS:{escape:String}, AbortController, AbortSignal,
    Date:class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } },
    fetch:async address => ({ok:true,json:() => request(address),text:() => request(address)}),
    setTimeout:(run,delay) => { timers.set(++timerId,{run,at:now+delay}); return timerId; },
    clearTimeout:id => { timers.delete(id); }, setInterval:() => 1, clearInterval:() => {},
    localStorage:{getItem:key => storage.get(key),setItem:(key,value) => storage.set(key,value)}
  });
  vm.runInContext(liveCode,context);
  vm.runInContext(detailCode,context);
  vm.runInContext(formatCode,context);
  // 保留應用程式的實作，替換首頁啟動流程，讓測試控制資料與時鐘。
  const bootstrap = appCode.lastIndexOf('\n  applyTheme();');
  assert.ok(bootstrap > 0);
  vm.runInContext(appCode.slice(0,bootstrap) + `
    globalThis.page = { loadPicks, prunePicks, togglePin, findGame, liveTick, detailTick, startLive, ensureBoard,
      tileHtml, desktopRow, monitorTile, peekHtml, boards, watchPeek:id => { peekId = id; },
      setData:snapshot => { data = snapshot; }, showBoard:() => { state.view = 'board'; } };
  })();`,context);
  return { ...context.page, document, warning, storage,
    runTimers:() => {
      for (const [id,timer] of timers) if (timer.at <= now) { timers.delete(id); timer.run(); }
    },
    at:value => { now = Date.parse(value); }, request:callback => { request = callback; } };
}

test('預覽頁 Worker 網址留空時，舊格式足球資料只查 ESPN，超過 60 秒仍無待確認提示', async () => {
  const index = await readFile(new URL('../index.html',import.meta.url),'utf8');
  const proxy = index.match(/<meta name="phase1-flashscore-proxy" content="([^"]*)">/)?.[1];
  assert.equal(proxy,'');
  const app = page(new Map(),proxy);
  const football = { ...game,away:{...game.away,key:'liverpool'},home:{...game.home,key:'chelsea'} };
  const data = snapshot('2026-12-01',[football]);
  const [league] = data.leagues;
  const requests = [];
  app.setData(data);
  app.request(address => {
    requests.push(address);
    const board = response([0,requests.length]);
    const competition = board.events[0].competitions[0];
    Object.assign(competition.status,{displayClock:"38'",period:1});
    for (const team of competition.competitors) team.linescores = [{value:team.score}];
    return board;
  });

  for (const [timestamp,home] of [['23:45:00',1],['23:46:01',2]]) {
    app.at(`2026-12-01T${timestamp}+08:00`);
    app.runTimers();
    await app.liveTick();
    const current = app.findGame(id).game;
    assert.deepEqual([...current.score],[0,home]);
    for (const html of [app.desktopRow(current,league),app.tileHtml(current,league,'list'),app.tileHtml(current,league,'focus'),
      app.monitorTile({game:current,league}),app.peekHtml(current,league)]) {
      assert.match(html,new RegExp(`data-score-side="home"[^>]*>${home}<`));
      assert.doesNotMatch(html,/比分待確認/);
    }
    assert.equal(app.warning.hidden,true);
  }
  assert.deepEqual(requests,[url,url]);
});

test('已設定 Worker 時，足球先顯示 Flashscore、失敗回 ESPN，NBA 與 NFL 繼續用 ESPN', async () => {
  const proxy = 'https://worker.example.test';
  const app = page(new Map(),proxy);
  const nbaUrl = url.replace('soccer/eng.1','basketball/nba');
  const nba = { ...game,id:'23456',espnId:'23456',provenance:{url:nbaUrl} };
  const nflUrl = url.replace('soccer/eng.1','football/nfl');
  const nfl = { ...game,id:'34567',espnId:'34567',sport:'nfl',provenance:{url:nflUrl} };
  const nflLeague = {id:'nfl',name:'美式足球',sport:'nfl',games:[nfl]};
  const football = { ...game,away:{...game.away,key:'liverpool'},home:{...game.home,key:'chelsea'} };
  const data = snapshot('2026-12-01',[football]);
  data.leagues.push({id:'nba',name:'NBA',sport:'nba',games:[nba]},nflLeague);
  app.setData(data);
  const kickoff = Date.parse(game.start) / 1000;
  let workerDown = false;
  const requests = [];
  app.request(address => {
    requests.push(address);
    if (address === nbaUrl) return {events:[{...response([88,91]).events[0],id:nba.id}]};
    if (address === nflUrl) {
      const [event] = response([workerDown ? 23 : 20,17]).events;
      const [competition] = event.competitions;
      competition.status = {type:{name:'STATUS_IN_PROGRESS',state:'in'},period:workerDown ? 4 : 3,displayClock:'1:52'};
      const lines = [[7,10,3,...(workerDown ? [3] : [])],[7,7,3,...(workerDown ? [0] : [])]];
      competition.competitors.forEach((team,i) => { team.linescores = lines[i].map(value => ({value})); });
      return {events:[{...event,id:nfl.id,season:{type:2}}]};
    }
    if (address === url) return response([0,workerDown ? 2 : 0]);
    if (address === proxy + '/football/list/0') {
      return `SA÷1¬~ZA÷League¬ZL÷/football/england/premier-league/¬~AA÷YwsJMXZR¬AD÷${kickoff}¬AE÷Chelsea¬AF÷Liverpool¬~A1÷abc¬~`;
    }
    if (address === proxy + '/football/match/YwsJMXZR') {
      if (workerDown) throw new Error('模擬 Worker 502');
      return `DA÷2¬DB÷12¬DC÷${kickoff}¬DE÷1¬DF÷0¬DI÷0¬A1÷¬~`;
    }
    return {};
  });

  await app.liveTick();
  assert.deepEqual([...app.findGame(id).game.score],[0,1]);
  assert.deepEqual([...app.findGame(nba.id).game.score],[88,91]);
  assert.deepEqual([...app.findGame(nfl.id).game.score],[20,17]);
  assert.equal(app.findGame(nfl.id).game.nflPeriod,3);
  workerDown = true;
  app.at('2026-12-01T23:45:05+08:00');
  await app.liveTick();
  assert.deepEqual([...app.findGame(id).game.score],[0,2]);
  assert.deepEqual([...app.findGame(nba.id).game.score],[88,91]);
  const currentNfl = app.findGame(nfl.id).game;
  assert.deepEqual([...currentNfl.score],[23,17]);
  assert.deepEqual([...currentNfl.nflPeriods.quarters[3]],[3,0]);
  assert.match(currentNfl.liveDetail,/第4節 剩 01:52/);
  const nflRow = app.desktopRow(currentNfl,nflLeague);
  assert.match(nflRow,/第 4 節 01:52/);
  assert.match(nflRow,/<td class="nfl-current-period">3<\/td>/);
  assert.doesNotMatch(nflRow,/score-pending/);
  assert.deepEqual(requests.filter(address => address.startsWith(proxy)),[
    proxy + '/football/list/0',proxy + '/football/match/YwsJMXZR',proxy + '/football/match/YwsJMXZR'
  ]);
  assert.equal(requests.filter(address => address === nbaUrl).length,2);
  assert.equal(requests.filter(address => address === nflUrl).length,2);
});

function comparisonPage({match = true} = {}) {
  const proxy = 'https://worker.example.test';
  const app = page(new Map(),proxy);
  const football = { ...game,away:{...game.away,key:'liverpool'},home:{...game.home,key:'chelsea'} };
  const data = snapshot('2026-12-01',[football]);
  app.setData(data);
  const [league] = data.leagues;
  const kickoff = Date.parse(football.start) / 1000;
  const started = Date.parse('2026-12-01T23:45:00+08:00');
  let espnScore = 0;
  let flashScore = 0;
  let final = false;
  app.request(address => {
    if (address === url) {
      if (espnScore === null) throw new Error('模擬 ESPN 逾時');
      if (espnScore === undefined) return {events:[]};
      const board = response([0,espnScore],final);
      const competition = board.events[0].competitions[0];
      Object.assign(competition.status,{displayClock:"38'",period:1});
      return board;
    }
    if (address === proxy + '/football/list/0') {
      const row = match ? `AA÷YwsJMXZR¬AD÷${kickoff}¬AE÷Chelsea¬AF÷Liverpool¬~` : '';
      return `SA÷1¬~ZA÷League¬ZL÷/football/england/premier-league/¬~${row}A1÷abc¬~`;
    }
    if (address === proxy + '/football/match/YwsJMXZR') {
      if (flashScore === null) throw new Error('模擬 Worker 502');
      return `DA÷2¬DB÷12¬DC÷${kickoff}¬DE÷${flashScore}¬DF÷0¬DI÷0¬A1÷¬~`;
    }
    return {};
  });
  const at = ms => app.at(new Date(started+ms).toISOString());
  return {
    async update(ms,espn,flash,{finished = false} = {}) {
      at(ms);
      espnScore = espn;
      flashScore = flash;
      final = finished;
      await app.liveTick();
    },
    elapse(ms) { at(ms); app.runTimers(); },
    check(home,pending,status = 'live') {
      const current = app.findGame(id).game;
      assert.deepEqual([...current.score],[0,home]);
      assert.equal(current.status,status);
      for (const html of [app.desktopRow(current,league),app.tileHtml(current,league,'list'),app.tileHtml(current,league,'focus'),
        app.monitorTile({game:current,league}),app.peekHtml(current,league)]) {
        assert.match(html,new RegExp(`data-score-side="home"[^>]*>${home}<`));
        assert.equal(html.includes('比分待確認'),pending);
        assert.doesNotMatch(html,/Flashscore|ESPN|國際盤來源/i);
      }
      if (status === 'live') assert.match(app.peekHtml(current,league),/38(?:&#39;|′)/);
    }
  };
}

test('足球各版型一致時無提示，分歧滿 60 秒即顯示，同分立即移除', async () => {
  const app = comparisonPage();
  await app.update(0,0,0);
  app.check(0,false);
  await app.update(5000,0,1);
  app.check(1,false);
  await app.update(60000,0,1);
  app.elapse(64999);
  app.check(1,false);
  app.elapse(65000);
  app.check(1,true);
  await app.update(70000,1,1);
  app.check(1,false);
});

test('足球 ESPN 逾時、分數格式異常或缺少該場時，單用 Flashscore 並重算分歧時間', async () => {
  const app = comparisonPage();
  await app.update(0,0,1);
  app.elapse(60000);
  app.check(1,true);
  for (const [ms,espn,flash] of [[65000,null,2],[70000,'無資料',3],[75000,undefined,4]]) {
    await app.update(ms,espn,flash);
    app.check(flash,false);
  }
  await app.update(80000,4,5);
  app.elapse(139999);
  app.check(5,false);
  app.elapse(140000);
  app.check(5,true);
});

test('足球 Flashscore 失敗、格式異常或配不到時，立刻採用 ESPN 並清除提示', async () => {
  const app = comparisonPage();
  await app.update(0,0,1);
  app.elapse(60000);
  app.check(1,true);
  await app.update(65000,0,null);
  app.check(0,false);
  await app.update(70000,2,'無資料');
  app.check(2,false);

  const unmatched = comparisonPage({match:false});
  await unmatched.update(0,1,2);
  unmatched.check(1,false);
});

test('足球兩邊都失敗時保留最後比分並清除提示，恢復後重新計時', async () => {
  const app = comparisonPage();
  await app.update(0,0,1);
  app.elapse(60000);
  app.check(1,true);
  await app.update(65000,null,null);
  app.check(1,false);
  await app.update(70000,1,2);
  app.check(2,false);
  app.elapse(130000);
  app.check(2,true);
});

test('足球完賽狀態由 ESPN 決定，總分在完賽後仍可確認', async () => {
  const app = comparisonPage();
  await app.update(0,0,1,{finished:true});
  app.elapse(60000);
  app.check(1,true,'final');
  await app.update(65000,1,1,{finished:true});
  app.check(1,false,'final');
});

test('看板跨日重載能用釘選快照查完賽，且仍可手動取消', async () => {
  const first = page(new Map([['phase1-board',JSON.stringify({[id]:'2026-12-01'})]]));
  first.setData(snapshot('2026-12-01',[game]));
  first.loadPicks();
  first.prunePicks();

  const next = page(first.storage);
  next.setData(snapshot('2026-12-02',[]));
  next.loadPicks();
  next.showBoard();
  next.at('2026-12-02T00:10:00+08:00');
  await next.liveTick();
  assert.equal(next.findGame(id).game.status,'live');
  next.at('2026-12-02T01:20:00+08:00');
  next.request(() => response([1,0],true));
  // 進入看板後，已移出首頁的釘選場次仍在即時查詢範圍。
  await next.liveTick();
  assert.equal(next.findGame(id).game.status,'final');
  next.at('2026-12-02T04:19:00+08:00');
  next.prunePicks();
  assert.ok(next.findGame(id));
  const savedFinal = first.storage.get('phase1-board');
  next.togglePin(id);
  assert.equal(next.findGame(id),null);
  first.storage.set('phase1-board',savedFinal);
  next.loadPicks();
  next.at('2026-12-02T04:20:00+08:00');
  next.prunePicks();
  assert.equal(next.findGame(id),null);
});

test('成功回應缺比分時維持最後比分，停更警示在切回分頁重抓後清除', async () => {
  const app = page();
  app.setData(snapshot('2026-12-01',[game]));
  app.request(() => response([1,0]));
  await app.liveTick();
  assert.equal(app.findGame(id).game.score[0],1);

  app.at('2026-12-01T23:46:31+08:00');
  app.request(() => response([]));
  await app.liveTick();
  assert.equal(app.findGame(id).game.score[0],1);
  assert.equal(app.warning.hidden,false);

  app.document.hidden = true;
  app.startLive();
  app.document.hidden = false;
  const pending = Promise.withResolvers();
  app.request(() => { pending.resolve(); return response([2,0]); });
  app.document.visibilitychange();
  await pending.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.warning.hidden,true);
  assert.equal(app.findGame(id).game.score[0],2);
});

test('賽程請求未完成時略過下一拍，快速查看也不重複查同一網址', async () => {
  const app = page();
  const nextUrl = url.replace('20261201','20261202');
  const nextGame = {...game,id:'67890',espnId:'67890',status:'scheduled',score:null,
    start:'2026-12-02T00:00:05+08:00',provenance:{url:nextUrl}};
  app.setData(snapshot('2026-12-01',[game,nextGame]));
  const pending = Promise.withResolvers();
  const requests = [];
  app.request(address => {
    if (!address.includes('/scoreboard?')) return {};
    requests.push(address);
    return pending.promise;
  });

  const first = app.liveTick();
  app.at('2026-12-01T23:45:05+08:00');
  const secondTick = app.liveTick();
  const drawer = app.ensureBoard(game);
  pending.resolve(response([1,0]));
  await Promise.all([first,secondTick,drawer]);
  assert.deepEqual(requests,[url]);

  app.at('2026-12-01T23:45:10+08:00');
  await app.liveTick();
  assert.deepEqual(requests,[url,url,nextUrl]);
});

test('展開的 NBA 數據隔 5 秒可再查，慢回應或背景分頁時略過', async () => {
  const app = page();
  const summary = await fixture('espn-summary-nba-live-401910074.json');
  const {id:nbaId,competitions:[{competitors}]} = summary.header;
  const teams = Object.fromEntries(competitors.map(({homeAway,team}) => [homeAway,{id:team.id,name:team.abbreviation}]));
  const nba = {...game,...teams,id:nbaId,espnId:nbaId};
  app.setData({date:'2026-12-01',leagues:[{id:'nba',sport:'nba',games:[nba]}]});
  app.watchPeek(nbaId);
  const content = {innerHTML:''};
  const peekNodes = {'.pk-content':content,'.gd-stats:not(.gd-timeline)[open]':{}};
  const peek = {querySelector:selector => peekNodes[selector]};
  const get = app.document.getElementById;
  app.document.getElementById = id => id === 'peek' ? peek : get(id);

  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const requests = [];
  const summaryUrl = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${nbaId}`;
  app.request(address => {
    requests.push(address);
    return requests.length === 1 ? first.promise : second.promise;
  });

  app.detailTick();
  app.at('2026-12-01T23:45:02+08:00');
  first.resolve(summary);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(content.innerHTML,/進攻籃板/);

  app.at('2026-12-01T23:45:05+08:00');
  app.detailTick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests,[summaryUrl,summaryUrl]);

  app.at('2026-12-01T23:45:10+08:00');
  app.detailTick();
  app.at('2026-12-01T23:45:11+08:00');
  second.resolve(summary);
  await new Promise(resolve => setImmediate(resolve));
  app.at('2026-12-01T23:45:15+08:00');
  app.document.hidden = true;
  app.detailTick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests,[summaryUrl,summaryUrl]);
});

test('只有完賽也會在開頁時依聯賽日期補查一次，重畫列表、釘選及已開的抽屜', async () => {
  const nbaUrl = url.replace('soccer/eng.1','basketball/nba');
  const nba = await fixture('espn-scoreboard-nba-20261201.json');
  const games = nba.events.map(event => {
    const teams = event.competitions[0].competitors.map(({team,homeAway}) => [homeAway,{
      id:team.id, abbreviation:team.abbreviation, name:teamNames.nba[team.abbreviation].taiwan
    }]);
    return { id:event.id, espnId:event.id, start:'2026-12-01T18:30:00+08:00', status:'final',
      pregame:{}, provenance:{url:nbaUrl}, ...Object.fromEntries(teams) };
  });
  const league = {id:'nba',sport:'nba',games};
  const [finished] = games;
  const app = page();
  app.setData({date:'2026-12-01',leagues:[league]});
  const cards = ['list','focus'].map(variant => ({
    html:app.tileHtml(finished,league,variant), dataset:{variant},
    replaceWith(html) { this.html = html; }
  }));
  const content = { innerHTML:app.peekHtml(finished,league) };
  const get = app.document.getElementById;
  app.document.getElementById = id => id === 'peek' ? {querySelector:selector => selector === '.pk-content' ? content : null} : get(id);
  app.document.querySelectorAll = selector => selector.startsWith(`.gt[data-game="${finished.id}"]`) ? cards : [];
  app.document.createElement = () => ({ get firstElementChild() { return this.innerHTML; } });
  app.watchPeek(finished.id);
  for (const html of [...cards.map(card => card.html),content.innerHTML]) assert.doesNotMatch(html,/<table class="gd-table"/);

  const requests = [];
  app.request(address => { requests.push(address); return nba; });
  app.startLive();
  await app.ensureBoard(finished);  // 抽屜開啟時共用正在補查的網址。
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.boards.size,games.length);
  for (const html of [...cards.map(card => card.html),content.innerHTML]) {
    assert.match(html,/<table class="gd-table"/);
    assert.match(html,/第一節/);
    assert.match(html,/加總 231｜溜馬贏 17/);
    assert.doesNotMatch(html,/gt-qs|Pacers|Cavaliers/);
  }
  assert.doesNotMatch(app.monitorTile({game:finished,league}),/<table|第一節|gd-sum/);

  await app.liveTick();
  app.document.hidden = true;
  app.document.visibilitychange();
  app.document.hidden = false;
  app.document.visibilitychange();
  await app.ensureBoard(finished);
  assert.deepEqual(requests,[nbaUrl]);
});

test('足球半場表由同一份賽程資料畫到列表與釘選，監看只顯示總分', async () => {
  const soccer = await fixture('espn-scoreboard-eng-20261201.json');
  const [event] = soccer.events;
  const current = { ...game, id:event.id, espnId:event.id, status:'final',
    away:{id:'373',name:'伊普斯維奇（葉士域治）'}, home:{id:'388',name:'考文垂（高雲地利）'} };
  const app = page(new Map([['phase1-names','hk']]));
  const data = snapshot('2026-12-01',[current]);
  const [league] = data.leagues;
  app.setData(data);
  app.request(() => soccer);
  await app.ensureBoard(current);
  for (const variant of ['list','focus']) {
    const html = app.tileHtml(current,league,variant);
    assert.match(html,/<th scope="col">上半<\/th><th scope="col">下半<\/th>/);
    assert.match(html,/加總 2｜考文垂贏 2 球/);
    assert.doesNotMatch(html,/半場 0/);
  }
  assert.doesNotMatch(app.peekHtml(current,league),/半場 0/);
  const monitor = app.monitorTile({game:current,league});
  assert.match(monitor,/考文垂.*>2<\/b>/s);
  assert.doesNotMatch(monitor,/<table|上半|高雲地利|葉士域治/);
});

test('足球列表與抽屜共用 summary、進球紀錄或靜態半場比分', async () => {
  const fulham = await fixture('espn-summary-soccer-final-401878749.json');
  const stored = {firstHalf:[1,0],secondHalf:[0,1],extraTime:null,shootout:null};
  for (const scenario of ['summary','details','缺資料','靜態']) {
    const app = page();
    const current = {
      ...game, id:fulham.header.id, espnId:fulham.header.id, status:'final', score:[1,1],
      away:{id:'370',name:'富勒姆'}, home:{id:'367',name:'托特納姆熱刺'},
      ...(scenario === '靜態' ? {periodScores:stored} : {})
    };
    const summary = structuredClone(fulham);
    const board = structuredClone(fulham.header.competitions[0]);
    for (const team of board.competitors) team.linescores = null;
    if (scenario !== 'summary') for (const team of summary.header.competitions[0].competitors) team.linescores = null;
    if (['summary','details'].includes(scenario)) board.details = [
      // 與 summary 的上下半相反，可確認 summary 優先。
      {scoringPlay:true,clock:{displayValue:"45'+2'"},team:{id:'367'}},
      {scoringPlay:true,clock:{displayValue:"60'"},team:{id:'370'}}
    ];
    const data = snapshot('2026-12-04',[current]);
    const [league] = data.leagues;
    app.setData(data);
    const requests = [];
    app.request(address => {
      requests.push(address);
      if (address.includes('/summary?')) return summary;
      if (scenario === '靜態') throw new Error('賽程暫時無法取得');
      return {events:[{id:current.id,competitions:[board]}]};
    });
    await app.liveTick(true,true);
    assert.deepEqual(requests,scenario === '靜態' ? [url] : [url,url.replace('scoreboard?dates=20261201',`summary?event=${current.id}`)],scenario);
    const expected = scenario === 'details' ? [['0','1'],['1','0']]
      : scenario === '缺資料' ? [['–','–'],['–','–']] : [['1','0'],['0','1']];
    const resolved = app.findGame(current.id).game;
    for (const html of [app.tileHtml(resolved,league,'list'), app.peekHtml(resolved,league)]) {
      const cells = [...html.matchAll(/class="gd-total"[^>]*>1<\/td><td>([^<]+)<\/td><td>([^<]+)<\/td>/g)];
      assert.deepEqual(cells.map(match => match.slice(1)),expected,scenario);
    }
  }
});
