import assert from 'node:assert/strict';
import test from 'node:test';
import live from '../assets/live.js';

const start = Date.parse('2026-12-05T12:30:00Z');
const now = start + 120000;
const proxy = 'https://proxy.example.test';
const game = {
  id:'chelsea-liverpool', start:new Date(start).toISOString(), status:'live', score:[0,0],
  home:{id:'363',key:'chelsea',name:'切爾西（車路士）'},
  away:{id:'364',key:'liverpool',name:'利物浦'},
  provenance:{url:'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=20261205'}
};
const matchId = 'YwsJMXZR';
const league = '/football/england/premier-league/';
const heading = (path = league) => `ZA÷League¬ZL÷${path}¬`;
const row = ({ id = matchId, at = start, home = 'Chelsea', away = 'Liverpool' } = {}) =>
  `AA÷${id}¬AD÷${at / 1000}¬AE÷${home}¬AF÷${away}¬`;
const listing = (...rows) => `SA÷1¬~${rows.join('~')}~A1÷e42¬~`;
const detail = (home = 1, away = 0, stage = 12, at = start) =>
  `DA÷2¬DB÷${stage}¬DC÷${at / 1000}¬DE÷${home}¬DF÷${away}¬DI÷0¬A1÷¬~`;
const v = text => new Response(text);
const espn = (score,status = 'live') => ({
  score,status,detail:"38'",source:{status:{displayClock:"38'"},details:[]},
  teams:[game.away,game.home].map(({id}) => ({id}))
});

test('配對使用主客隊名、聯賽路徑與開賽時間，同 ID 重複不算歧義', () => {
  const matches = live.parseFlashscoreList(listing(heading('/football/england/championship/'),row({id:'WrongLg1'}),
    heading(),row({id:'WrongTm1',at:start + 11 * 60000}),row({id:'Reversed',home:'Liverpool',away:'Chelsea'}),
    row({at:start + 10 * 60000}),row({home:'車路士',away:'利物浦'})));
  assert.equal(live.matchFlashscore(game,matches),matchId);
  const aliases = { ...game, away:{id:'388',key:'coventry city',name:'科芬特里城'} };
  assert.equal(live.matchFlashscore(aliases,live.parseFlashscoreList(listing(heading(),row({away:'Coventry'})))),matchId);
  assert.equal(live.matchFlashscore({ ...game, home:{...game.home,pending:true} },matches),null);
});

test('同一場有兩個 ID 或隊名只部分相同時，不採用 Flashscore', () => {
  const duplicate = live.parseFlashscoreList(listing(heading(),row(),row({id:'OtherId1'})));
  assert.equal(live.matchFlashscore(game,duplicate),null);
  assert.equal(live.matchFlashscore(game,live.parseFlashscoreList(listing(heading(),row({home:'Chelsea Women'})))),null);
});

test('自訂比分格式只接受完整足球資料、相同開賽時間與整數主客分', () => {
  assert.deepEqual(live.parseFlashscoreMatch(detail(2,1,13),start),[1,2]);
  assert.deepEqual(live.parseFlashscoreMatch(detail(0,0,38),start),[0,0]);
  for (const body of ['<html></html>',detail(1,0).slice(0,-1),detail(1,0,1),detail('',0),
    detail(-1,0),detail(1.1,0),detail(1,0,12,start+3600000)]) {
    assert.throws(() => live.parseFlashscoreMatch(body,start),/Flashscore/);
  }
  assert.throws(() => live.parseFlashscoreList('SA÷1¬~ZA÷Broken¬'),/Flashscore/);
});

test('以白名單 Worker 路徑取得比分，每輪查明細，日期列表則共用並快取', async () => {
  const calls = [];
  const client = live.createFlashscore(proxy,async (url,opts) => {
    calls.push(url);
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.ok(opts.signal instanceof AbortSignal);
    if (url.endsWith('/list/0')) return v(listing(heading(),row()));
    assert.equal(url,proxy + '/football/match/' + matchId);
    return v(detail());
  },() => now);
  assert.deepEqual([...await client.scores([game,game])],[[game.id,[0,1]]]);
  assert.deepEqual([...await client.scores([game])],[[game.id,[0,1]]]);
  const duplicate = { ...game,id:'duplicate-espn-id' };
  assert.equal((await client.scores([game,duplicate])).size,0);
  assert.deepEqual(calls,[proxy + '/football/list/0',...Array(3).fill(proxy + '/football/match/' + matchId)]);
});

test('未設定、未允許的網址、其他運動及非法賽事 ID 不向上游發請求', async () => {
  for (const address of ['', 'http://proxy.example.test', 'https://user@proxy.example.test',
    proxy + '/redirect', proxy + '?target=foo', proxy + '#hash']) {
    assert.equal(live.createFlashscore(address),null);
  }
  const client = live.createFlashscore(proxy,async url => {
    assert.equal(url,proxy + '/football/list/0');
    return v(listing(heading(),row({id:'../abc?x'})));
  },() => now);
  const nba = {...game,provenance:{url:game.provenance.url.replace('soccer/eng.1','basketball/nba')}};
  const inactive = live.createFlashscore(proxy,() => assert.fail('不應送出請求'),() => now);
  assert.equal((await inactive.scores([nba])).size,0);
  assert.equal((await client.scores([game])).size,0);
});

test('台北跨日的客場比分仍能在相鄰日期列表配對', async () => {
  const at = Date.parse('2026-12-05T15:30:00Z');
  const afterMidnight = Date.parse('2026-12-05T16:22:00Z');
  const late = {...game,start:new Date(at).toISOString()};
  const urls = [];
  const client = live.createFlashscore(proxy,async url => {
    urls.push(url);
    if (url.endsWith('/list/-1')) return v(listing(heading(),row({at})));
    if (url.endsWith('/list/0')) return v(listing(heading()));
    return v(detail(0,2,13,at));
  },() => afterMidnight);
  assert.deepEqual([...await client.scores([late])],[[game.id,[2,0]]]);
  assert.deepEqual(new Set(urls),new Set(['/football/list/-1','/football/list/0','/football/match/' + matchId].map(path => proxy + path)));
});

test('Flashscore 逾時、HTTP 錯誤或單場格式不符時，各場獨立退回 ESPN', async () => {
  const other = {...game,id:'another',home:{id:'349',key:'bournemouth'},away:{id:'357',key:'leeds united'}};
  for (const failure of [
    () => { throw new DOMException('逾時','TimeoutError'); },
    () => new Response(null,{status:502}),
    () => v(detail(1,null))
  ]) {
    const client = live.createFlashscore(proxy,async url => {
      if (url.endsWith('/list/0')) return v(listing(heading(),row(),
        row({ id:'OtherId1',home:'Bournemouth',away:'Leeds' })));
      return url.endsWith('/' + matchId) ? failure() : v(detail(2,1));
    },() => now);
    const scores = await client.scores([game,other]);
    assert.deepEqual([...scores],[[other.id,[1,2]]]);
    const fallback = espn([0,1]);
    assert.strictEqual(live.selectFlashscore(game,fallback,scores.get(game.id),null,now),fallback);
  }
});

test('Flashscore 早到的進球只觸發一次，ESPN 補上時不用重播或更換時鐘', () => {
  const prior = espn([0,0]);
  const first = live.selectFlashscore(game,prior,[0,1],prior,now);
  assert.equal(live.classify('football',prior,first).kind,'goal');
  assert.equal(first.detail,"38'");
  assert.strictEqual(first.source,prior.source);
  const catchup = live.selectFlashscore(game,espn([0,1]),[0,1],first,now+5000);
  assert.equal(live.classify('football',first,catchup).kind,null);
  assert.equal(live.selectFlashscore(game,null,[0,1],catchup,now+10000).detail,"38'");
});

test('比分倒退先用 ESPN 核對，確認取消或備援等待逾時後才修正', () => {
  const first = live.selectFlashscore(game,espn([0,0]),[0,1],null,now);
  const hold = live.selectFlashscore(game,espn([0,0]),[0,0],first,now+5000);
  assert.deepEqual(hold.score,[0,1]);
  assert.equal(hold.held,true);
  const correction = live.selectFlashscore(game,espn([0,0]),[0,0],hold,now+10000);
  assert.equal(live.classify('football',hold,correction).kind,'correction');
  assert.deepEqual(live.selectFlashscore(game,espn([0,0]),null,first,now+60000).score,[0,0]);
  assert.deepEqual(live.selectFlashscore(game,espn([0,0],'final'),[0,1],first,now+5000).score,[0,0]);
  assert.equal(live.selectFlashscore(game,espn(null,'scheduled'),null,first,now+5000),null);
});
