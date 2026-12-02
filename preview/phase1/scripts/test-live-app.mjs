import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const asset = file => readFile(new URL('../assets/' + file,import.meta.url),'utf8');
const [liveCode,appCode] = await Promise.all([asset('live.js'),asset('app.js')]);
const url = 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=20261201';
const id = '12345';
const game = {
  id, espnId:id, start:'2026-12-01T23:30:00+08:00', status:'live', score:[0,0],
  away:{id:'1',name:'客隊'}, home:{id:'2',name:'主隊'}, provenance:{url}
};
const snapshot = (date,games) => ({date,leagues:[{id:'eng.1',name:'英超',sport:'football',games}]});
const response = (scores,final = false) => ({events:[{id,competitions:[{
  status:{type:{state:final ? 'post' : 'in'}},
  ...(final ? {endDate:'2026-12-02T01:20:00+08:00'} : {}),
  competitors:['away','home'].map((homeAway,i) => ({homeAway,score:scores[i],team:{id:String(i+1)}}))
}]}]});

function page(storage = new Map()) {
  let now = Date.parse('2026-12-01T23:45:00+08:00');
  let request = () => response([0,0]);
  const warning = {hidden:true};
  const document = {
    hidden:false, currentScript:null, querySelector:() => null, querySelectorAll:() => [],
    getElementById:id => id === 'live-warning' ? warning : null,
    addEventListener:(event,callback) => { document[event] = callback; }
  };
  const context = vm.createContext({
    document, location:{href:'https://example.test/'}, matchMedia:() => ({}),
    URL, URLSearchParams, CSS:{escape:String}, AbortController,
    Date:class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } },
    fetch:async () => ({ok:true,json:request}),
    setTimeout:() => 1, clearTimeout:() => {}, setInterval:() => 1, clearInterval:() => {},
    localStorage:{getItem:key => storage.get(key),setItem:(key,value) => storage.set(key,value)}
  });
  vm.runInContext(liveCode,context);
  // 保留應用程式的實作，替換首頁啟動流程，讓測試控制資料與時鐘。
  const bootstrap = appCode.lastIndexOf('\n  applyTheme();');
  assert.ok(bootstrap > 0);
  vm.runInContext(appCode.slice(0,bootstrap) + `
    globalThis.page = { loadPicks, prunePicks, togglePin, findGame, liveTick, startLive,
      setData:snapshot => { data = snapshot; }, showBoard:() => { state.view = 'board'; } };
  })();`,context);
  return { ...context.page, document, warning, storage,
    at:value => { now = Date.parse(value); }, request:callback => { request = callback; } };
}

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
