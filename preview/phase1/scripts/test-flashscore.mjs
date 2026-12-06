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

test('兩邊比分一致時直接使用 ESPN，沒有待確認狀態', () => {
  const event = espn([1,2]);
  assert.strictEqual(live.selectFlashscore(game,event,[1,2],null,now),event);
});

test('任一邊先更新都可顯示暫定比分，滿 60 秒才提示並維持比分', () => {
  for (const espnFirst of [false,true]) {
    const event = espn(espnFirst ? [0,1] : [0,0]);
    const flash = espnFirst ? [0,0] : [0,1];
    let prior = espn([0,0]);
    for (const elapsed of [0,5000,59999,60000,300000]) {
      prior = live.selectFlashscore(game,event,flash,prior,now+elapsed);
      assert.deepEqual(prior.score,[0,1]);
      assert.equal(prior.scorePending,elapsed >= 60000);
      assert.equal(prior.disagreement.since,now);
    }
  }
});

test('進球取消可先顯示較低比分，兩邊一起更正時立即清除計時', () => {
  for (const espnFirst of [false,true]) {
    const prior = espn([0,1]);
    const event = espn(espnFirst ? [0,0] : [0,1]);
    const flash = espnFirst ? [0,1] : [0,0];
    const correction = live.selectFlashscore(game,event,flash,prior,now);
    assert.deepEqual(correction.score,[0,0]);
    assert.equal(live.classify('football',prior,correction).kind,'correction');
    const pending = live.selectFlashscore(game,event,flash,correction,now+60000);
    assert.deepEqual(pending.score,[0,0]);
    assert.equal(pending.scorePending,true);
    const confirmed = espn([0,0]);
    assert.strictEqual(live.selectFlashscore(game,confirmed,[0,0],pending,now+65000),confirmed);
    const nextGoal = live.selectFlashscore(game,confirmed,[1,0],confirmed,now+70000);
    assert.equal(nextGoal.scorePending,false);
    assert.equal(nextGoal.disagreement.since,now+70000);
  }
});

test('落後的一邊追上一部分時保留暫定比分，新進球沿用原分歧時間', () => {
  const lead = live.selectFlashscore(game,espn([0,0]),[0,2],espn([0,0]),now);
  const catchup = live.selectFlashscore(game,espn([0,1]),[0,2],lead,now+55000);
  assert.deepEqual(catchup.score,[0,2]);
  const goal = live.selectFlashscore(game,espn([0,1]),[0,3],catchup,now+60000);
  assert.deepEqual(goal.score,[0,3]);
  assert.equal(goal.scorePending,true);
  const sameRound = live.selectFlashscore(game,espn([0,2]),[0,4],goal,now+65000);
  assert.deepEqual(sameRound.score,[0,4]);
  assert.equal(sameRound.scorePending,true);
});
