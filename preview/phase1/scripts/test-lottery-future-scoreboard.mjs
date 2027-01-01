import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SCOREBOARD } from '../../../football/scripts/official-odds.mjs';
import { captureLotteryLines } from './fetch-lottery-lines.mjs';

const today = '2027-01-01', tomorrow = '2027-01-02';
const nba = {id:'401937096',espnId:'401937096',start:'2027-01-02T01:00:00.000Z',status:'scheduled',
  away:{key:'PHX',name:'太陽'},home:{key:'HOU',name:'火箭'}};
const football = {id:'401879209',espnId:'401879209',start:'2027-01-02T12:00:00.000Z',status:'scheduled',
  away:{id:'359',key:'arsenal',name:'兵工廠'},home:{id:'367',key:'tottenham hotspur',name:'托特納姆熱刺'}};
const nbaPath = '/events/basketball/2027-01-02/jbot-nba-2027-01-02-330';
const footballPath = '/events/football/2027-01-02/jbot-ftb-2027-01-02-1015';
const fixture = name => readFile(new URL('fixtures/esl-box-' + name + '.html',import.meta.url),'utf8');

function card(path,game,sport,league,away,home,status='未開賽') {
  return '<li><time datetime="' + game.start + '"></time><div><span class="events_league__test">' + sport + ' · ' + league +
    '<span> · ' + status + '</span></span></div><span class="editorial_away__test">' + away +
    '</span><span class="editorial_home__test">' + home + '</span><a data-event-details="true" href="' + path +
    '">賽事詳情</a></li>';
}
const nb = (game=nba,status='未開賽') => card(nbaPath.replace(tomorrow,game.start.startsWith('2027-01-01') ? today : tomorrow),
  game,'籃球','美國職籃','鳳凰城太陽','休士頓火箭',status);
const fb = (game=football,status='未開賽') => card(footballPath.replace(tomorrow,game.start.startsWith('2027-01-01') ? today : tomorrow),
  game,'足球','英格蘭超級聯賽','兵工廠','托特納姆熱刺',status);
const fullLink = sport => '<a href="/events?sport=' + sport + '&amp;offset=0">完整賽程與歷史賽事 →</a>';

async function setup(t,{nbaGame=nba,footballGame=football}={}) {
  const root = await mkdtemp(join(tmpdir(),'lottery-future-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const dataDir = join(root,'data');
  await mkdir(dataDir);
  await writeFile(join(dataDir,'today.json'),JSON.stringify({date:today,leagues:[
    {id:'nba',games:[nbaGame]},{id:'eng.1',games:[footballGame]}]}));
  const oddsFile = join(root,'football.json');
  await writeFile(oddsFile,'{}\n');
  return {root,date:tomorrow,sports:['nba','football'],source:'scoreboard',dataDir,oddsFile,lock:join(root,'capture.lock'),maxRequests:60};
}

async function pages() {
  return new Map([
    ['/events?sport=basketball','<h2>今日賽程</h2>' + fullLink('basketball')],
    ['/events?sport=basketball&offset=0','<h2>接下來的賽事</h2>' + nb() +
      '<nav class="pagination" aria-label="歷史賽事分頁"><a href="/events?sport=basketball&amp;offset=0&amp;pastOffset=20">下一頁</a></nav>'],
    ['/events?sport=football','<h2>今日賽程</h2>' + fullLink('football') +
      '<nav class="pagination" aria-label="今日賽程分頁"><a href="/events?sport=football&amp;scheduleOffset=12#today-schedule">下一頁</a></nav>'],
    ['/events?sport=football&scheduleOffset=12','<h2>今日賽程</h2>' + fullLink('football')],
    ['/events?sport=football&offset=0','<h2>接下來的賽事</h2>' +
      '<nav class="pagination" aria-label="賽前賽事分頁"><a href="/events?sport=football&amp;offset=20">下一頁</a></nav>'],
    ['/events?sport=football&offset=20','<h2>接下來的賽事</h2>' + fb()],
    [nbaPath,(await fixture('nba-event')).replaceAll('2026-12-07',tomorrow)],
    [footballPath,(await fixture('football-event')).replaceAll('2026-12-07',tomorrow)]
  ]);
}
function reader(data,calls=[]) {
  return async url => {
    const address = new URL(url), path = address.pathname + address.search;
    assert.equal(address.origin,SCOREBOARD);
    calls.push(path);
    assert.ok(data.has(path),'未預期的請求：' + path);
    const value = data.get(path);
    return typeof value === 'number' ? new Response('blocked',{status:value}) : new Response(value);
  };
}
test.mock.timers.enable({apis:['Date'],now:new Date('2027-01-01T10:30:00.000Z')});

test('明天的 NBA 與足球從完整賽程分頁取得，線上試跑不寫入',{concurrency:false},async t => {
  const options = await setup(t);
  const data = await pages(), calls = [];
  const dry = await captureLotteryLines({...options,dryRun:true,fetcher:reader(data,calls)});
  assert.deepEqual(calls,[...data.keys()]);
  assert.deepEqual(dry.games,{nba:1,football:1});
  assert.equal(dry.summary.byDate[tomorrow].nba.added,1);
  assert.equal(dry.summary.byDate[tomorrow].football.added,1);
  assert.equal(await readFile(options.oddsFile,'utf8'),'{}\n');
  await assert.rejects(readFile(join(options.dataDir,'nba-line-snapshots/2026.json')),{code:'ENOENT'});

  await writeFile(options.lock + '.finished','0');
  const live = await captureLotteryLines({...options,fetcher:reader(data)});
  assert.deepEqual(live.games,{nba:1,football:1});
  assert.deepEqual(live.unmatched,[]);
  assert.equal(live.summary.byDate[tomorrow].nba.added,1);
  assert.equal(live.summary.byDate[tomorrow].football.added,1);
  assert.ok(JSON.parse(await readFile(options.oddsFile,'utf8'))[football.espnId]);

});

test('全部完賽且已有盤口時回報保留，不再當成失敗',async t => {
  const oldNba = {...nba,start:'2027-01-01T01:00:00.000Z',status:'final'};
  const oldFootball = {...football,start:'2027-01-01T04:00:00.000Z',status:'final'};
  const options = await setup(t,{nbaGame:oldNba,footballGame:oldFootball});
  await mkdir(join(options.dataDir,'odds-history'));
  for (const [league,game] of [['nba',oldNba],['eng.1',oldFootball]]) {
    await writeFile(join(options.dataDir,'odds-history',league + '-2026.json'),JSON.stringify({games:[
      {id:game.espnId,start:game.start,taiwan:{close:{spread:-3.5,total:220.5}}}] }));
  }
  const data = new Map([
    ['/events?sport=basketball',nb(oldNba,'已結束') + fullLink('basketball')],
    ['/events?sport=football',fb(oldFootball,'已結束') + fullLink('football')]
  ]);
  const calls = [];
  const result = await captureLotteryLines({...options,date:today,fetcher:reader(data,calls)});
  assert.equal(result.status,'existing');
  assert.deepEqual(result.files,[]);
  assert.deepEqual(calls,[...data.keys()]);
  assert.match(result.summary.messages[0],/已有 1 場、新寫入 0 場/);
  assert.match(result.summary.messages[1],/已有 1 場、新寫入 0 場/);
  assert.equal(await readFile(options.oddsFile,'utf8'),'{}\n');

  await writeFile(options.lock + '.finished','0');
  await rm(join(options.dataDir,'odds-history','eng.1-2026.json'));
  await assert.rejects(captureLotteryLines({...options,date:today,sports:['football'],
    fetcher:reader(new Map([['/events?sport=football',fb(oldFootball,'已結束')]]))}),/缺少 1 場.*兵工廠/s);
});

test('完整賽程仍沒有盤口時列出缺場，隊名不符仍回報配對失敗',async t => {
  const options = await setup(t);
  const data = await pages();
  data.set('/events?sport=basketball&offset=0','<h2>接下來的賽事</h2>');
  await assert.rejects(captureLotteryLines({...options,sports:['nba'],fetcher:reader(data)}),/已有 0 場.*缺少 1 場.*太陽/s);

  await writeFile(options.lock + '.finished','0');
  data.set('/events?sport=basketball&offset=0',nb().replace('鳳凰城太陽','未知球隊'));
  await assert.rejects(captureLotteryLines({...options,sports:['nba'],fetcher:reader(data)}),/配對失敗/);
});

for (const status of [403,429]) {
  test('完整賽程回應 ' + status + ' 時停止並保留封鎖，不重送',async t => {
    const options = await setup(t);
    const data = await pages(), calls = [];
    data.set('/events?sport=basketball&offset=0',status);
    await assert.rejects(captureLotteryLines({...options,sports:['nba'],dryRun:true,fetcher:reader(data,calls)}),/已擋下/);
    assert.deepEqual(calls,['/events?sport=basketball','/events?sport=basketball&offset=0']);
    assert.match(await readFile(options.lock + '.blocked','utf8'),new RegExp('scoreboard:nba:.*' + status));
    await assert.rejects(captureLotteryLines({...options,sports:['nba'],fetcher:() => assert.fail('不可重送')}),/已暫停連線/);
  });
}

test('布里斯本獅吼與布里斯班獅吼都配對同一支布里斯班隊',async () => {
  const {pairLotteryGame}=await import('./fetch-lottery-lines.mjs');
  const game={league:'aus.1',espnId:'401892106',start:'2027-01-02T08:40:00.000Z',status:'scheduled',
    away:{id:'5326'},home:{id:'5327'}};
  for(const away of ['布里斯本獅吼','布里斯班獅吼']) {
    const result=pairLotteryGame({away,home:'雪梨FC',start:game.start},[game],'aus.1','2027-01-01T10:30:00.000Z');
    assert.equal(result.game,game);
  }
});
