import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {now, row, key, summary, ended, play, fixtureDirectory, fakeNetwork} from './fixtures/football-corners.mjs';
import {parseCornerSummary, readCornerJson, cornerRequester} from './football-corners.mjs';
import {updateFootballCorners} from './update-football-corners.mjs';

const parse = (payload, event = key) => parseCornerSummary(payload,event,row,2026,now.toISOString());
const silent = () => {};

test('角球以主客身分對齊，補時歸上半場且重複事件只計一次', () => {
  const data = summary();
  data.commentary.push({...data.commentary[0]});
  const result = parse(data);
  assert.deepEqual(result.match.teams,['359','370']);
  assert.deepEqual(result.match.full,[1,1]);
  assert.deepEqual(result.match.half,[1,0]);
  assert.equal(result.match.endedAt,ended);
  assert.deepEqual(result.awardBeforeWhistle,[0,1]);
});

test('逐球缺漏與雙方數字不符時半場空白，缺少全場單側不能轉成零', () => {
  assert.equal(parse(summary('123',row,{full:[2,1]})).match.half,null);
  assert.deepEqual(parse(summary('123',row,{full:[0,0]})).match.full,[0,0]);
  const data = summary();
  data.boxscore.teams[0].statistics = [];
  assert.equal(parse(data).reason,'missing-won-corners');
  data.header.competitions[0].competitors[0].team.id = '999';
  assert.equal(parse(data).reason,'teams-or-score');
});

test('角球只計到正規時間哨，延長賽與點球各有固定案例', () => {
  for (const status of ['STATUS_FINAL_AET','STATUS_FINAL_PEN']) {
    const data = summary('123',row,{status,full:[2,1],extra:[play(5,'corner-awarded',3,'359')]});
    const {match} = parse(data,'uefa.champions/123');
    assert.deepEqual(match.full,[1,1]);
    assert.deepEqual(match.half,[1,0]);
    assert.deepEqual(match.wonCorners,[2,1]);
    assert.equal(match.extended,true);
    assert.equal(match.endedAt,null);
    data.keyEvents.pop();
    data.commentary.splice(3,1);
    const unresolved = parse(data,'uefa.europa/123').match;
    assert.equal(unresolved.full,null);
    assert.equal(unresolved.reason,'unverified-regulation');
  }
});

test('中止、取消、延期與仍在比賽的摘要不入庫', () => {
  for (const status of ['STATUS_ABANDONED','STATUS_CANCELED','STATUS_POSTPONED','STATUS_IN_PROGRESS']) {
    assert.equal(parse(summary('123',row,{status})).reason,'identity-or-status');
  }
});

test('每小時批次最多 24 筆，每個請求使用逾時訊號，並順序節流', async t => {
  const history = Object.fromEntries(Array.from({length:30},(_,i) => ['eng.1/' + (1000 + i),row]));
  const dataDir = await fixtureDirectory(t,history);
  let active = 0;
  const network = fakeNetwork(async (url,options) => {
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(++active,1);
    await Promise.resolve();
    active--;
    return Response.json(summary(new URL(url).searchParams.get('event')));
  });
  const result = await updateFootballCorners({dataDir,now,network,log:silent});
  assert.equal(result.requests,24);
  assert.equal(result.stored,24);
  assert.ok(network.requestTimes.slice(1).every((value,i) => value - network.requestTimes[i] >= 500));
});

test('403、429 和驗證頁立即停源並保存逐場失敗', async t => {
  for (const response of [new Response('',{status:403}),new Response('',{status:429}),
    new Response('<html>Verify you are human</html>')]) {
    const dataDir = await fixtureDirectory(t,{[key]:row,'eng.1/124':row});
    const network = fakeNetwork(() => response);
    const result = await updateFootballCorners({dataDir,now,network,log:silent});
    assert.equal(result.requests,1);
    assert.ok(result.stopped);
    const {footballCorners:status} = await readCornerJson(dataDir,'status.json');
    assert.equal(status.sourceStatus.espn.stopped,result.stopped);
    assert.ok(status.collection.failures[key]);
  }
});

test('整輪預算耗盡便不再呼叫網路', async () => {
  const network = fakeNetwork(() => Response.json({ok:true}));
  const request = cornerRequester({...network,budget:500});
  await request.request('https://example.test/first');
  assert.equal((await request.request('https://example.test/second')).reason,'budget');
  assert.equal(request.requests,1);
});

test('回補可分批並限聯賽，重驗相同數據不改檔', async t => {
  const dataDir = await fixtureDirectory(t,{[key]:row,'eng.1/124':row,'ita.1/125':row});
  const network = fakeNetwork(url => Response.json(summary(new URL(url).searchParams.get('event'))));
  const options = {dataDir,now,network,log:silent};
  assert.equal((await updateFootballCorners({...options,backfill:true,limit:1,league:'eng.1'})).stored,1);
  assert.equal((await updateFootballCorners({...options,backfill:true,limit:1,league:'eng.1'})).stored,2);
  assert.equal((await updateFootballCorners({...options,backfill:true,league:'eng.1'})).requests,0);
  await updateFootballCorners({...options,backfill:true});
  const file = join(dataDir,'football-corners','2026.json');
  const before = await readFile(file,'utf8');
  const later = new Date(+now + 3600000);
  network.advance(3600000);
  assert.equal((await updateFootballCorners({...options,now:later})).changed,0);
  assert.equal(await readFile(file,'utf8'),before);
});
