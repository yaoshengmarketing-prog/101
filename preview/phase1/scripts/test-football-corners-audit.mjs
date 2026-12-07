import test from 'node:test';
import assert from 'node:assert/strict';
import {now,key,row,summary,fixtureDirectory,fakeNetwork} from './fixtures/football-corners.mjs';
import {readCornerJson,writeCornerJson} from './football-corners.mjs';
import {checkFootballCorners, classifyCornerDifference, csvCornerIndex} from './check-football-corners.mjs';

const csv = 'Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,HC,AC\r\n06/12/2026,15:00,Arsenal,Fulham,2,1,1,1\r\n';
const emptyCsv = csv.split('\r\n')[0] + '\r\n';
const responseFor = (url,data = summary()) => url.includes('football-data.co.uk') ?
  new Response(url.endsWith('/E0.csv') ? csv : emptyCsv) : Response.json(data);
const quiet = () => {};
const observedAt = '2026-12-06T20:00:00Z';

test('按英國日期、比分及固定主客 ID 索引全場角球，空值與重複配對略過', () => {
  assert.deepEqual(csvCornerIndex(csv,'E0'),{'2026-12-06/359/370/2/1':[1,1]});
  assert.deepEqual(csvCornerIndex(csv + csv.split('\r\n')[1],'E0'),{});
  assert.deepEqual(csvCornerIndex(csv.replace(',1,1\r\n',',,1\r\n'),'E0'),{});
});

test('每日對帳先補漏，當天強制重跑沿用已讀的五份 CSV', async t => {
  const dataDir = await fixtureDirectory(t);
  const urls = [];
  const network = fakeNetwork(url => { urls.push(url); return responseFor(url); });
  const options = {dataDir,now,network,scheduled:true,force:true,log:quiet};
  const result = await checkFootballCorners(options);
  assert.equal(result.ok,true);
  assert.equal(result.perLeague['eng.1'].matched,1);
  assert.equal(result.perLeague['eng.1'].recent.matched,1);
  assert.equal(urls.length,6);
  await checkFootballCorners(options);
  assert.equal(urls.length,6);
  assert.deepEqual((await readCornerJson(dataDir,'football-corners','2026.json')).matches[key].full,[1,1]);
});

test('判給後緊接哨音且僅同側多 1 球才標記口徑差', () => {
  assert.equal(classifyCornerDifference([2,1],[1,1],[0]),'known-award-vs-taken');
  assert.equal(classifyCornerDifference([2,1],[1,1],[1]),'unexplained');
  assert.equal(classifyCornerDifference([1,1],[0,1],[],[0,1]),'known-award-vs-taken');
  assert.equal(classifyCornerDifference([1,1],[0,1],[],[1,1]),'unexplained');
  assert.equal(classifyCornerDifference([1,1],[2,1],[0]),'unexplained');
  assert.equal(classifyCornerDifference([2,2],[1,1],[0,1]),'unexplained');
});

test('重抓後保存主客差異與原因，只有未解差異記錯', async t => {
  for (const [full, reason] of [[[2,1],'known-award-vs-taken'],[[3,1],'unexplained']]) {
    const dataDir = await fixtureDirectory(t);
    const log = [];
    const network = fakeNetwork(url => responseFor(url,summary('123',row,{full})));
    const audit = await checkFootballCorners({dataDir,now,network,log:line => log.push(line)});
    assert.equal(audit.ok,reason !== 'unexplained');
    assert.equal(audit.mismatches[0].reason,reason);
    assert.deepEqual(audit.mismatches[0].sides,['home']);
    assert.deepEqual(audit.mismatches[0].ours,full);
    assert.equal(log.some(line => line.startsWith('::error::')),reason === 'unexplained');
  }
});

test('同源逐球核對標記為弱驗證，沒有逐球的日職場次計入無法驗證', async t => {
  const dataDir = await fixtureDirectory(t,{'aus.1/123':row,'jpn.1/125':row});
  const record = {start:row.start,endedAt:observedAt,teams:row.teams,full:[1,1],observedAt};
  await writeCornerJson(dataDir,['football-corners','2026.json'],{season:2026,updatedAt:observedAt,
    matches:{'aus.1/123':{...record,half:[1,0]},'jpn.1/125':{...record,half:null}}});
  const network = fakeNetwork(() => new Response(emptyCsv));
  const audit = await checkFootballCorners({dataDir,now,network,log:quiet});
  assert.equal(audit.perLeague['aus.1'].strength,'weak');
  assert.equal(audit.perLeague['aus.1'].weak,1);
  assert.equal(audit.perLeague['jpn.1'].unverifiable,1);
});

test('台北 14:00 前略過，當天對帳失敗保留上次成功時間', async t => {
  const prior = '2026-12-06T07:00:00Z';
  const dataDir = await fixtureDirectory(t,{[key]:row},{footballCorners:{updatedAt:observedAt,
    audit:{checkedAt:prior},sourceStatus:{csv:{lastSuccessAt:prior}}}});
  const network = fakeNetwork(() => new Response('',{status:403}));
  const opts = {dataDir,network,scheduled:true,log:quiet};
  const early = new Date('2026-12-07T05:59:00Z');
  assert.equal(await checkFootballCorners({...opts,now:early}),null);
  assert.equal(network.requestTimes.length,0);
  const audit = await checkFootballCorners({...opts,now});
  assert.equal(network.requestTimes.length,1);
  assert.equal(audit.checkedAt,prior);
  assert.equal(audit.ok,null);
  const status = (await readCornerJson(dataDir,'status.json')).footballCorners;
  assert.equal(status.updatedAt,observedAt);
  assert.equal(status.sourceStatus.csv.lastSuccessAt,prior);
  assert.equal(status.sourceStatus.csv.stopped,'HTTP 403');
  assert.equal(await checkFootballCorners({...opts,now}),null);
});
