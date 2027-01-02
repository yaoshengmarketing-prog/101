import test from 'node:test';
import assert from 'node:assert/strict';
import {summary,play,fixtureDirectory,fakeNetwork} from './fixtures/football-corners.mjs';
import {applyVerifiedCornerCorrection,parseCornerSummary,readCornerJson,writeCornerJson} from './football-corners.mjs';
import {updateFootballCorners} from './update-football-corners.mjs';
import {checkFootballCorners} from './check-football-corners.mjs';

const key = 'ger.1/401884692', eventId = '401884692', league = 'ger.1';
const history = {start:'2026-12-19T14:30Z',teams:['10388','127'],score:[1,1]};
const observedAt = '2026-12-19T17:02:32.665Z', endedAt = '2026-12-19T16:24:05Z';
const archived = {eventId,league,start:history.start,endedAt,teams:history.teams,
  full:[7,5],half:[3,4],observedAt};
const now = new Date('2027-01-01T07:00:00Z'), quiet = () => {};
const seed = async t => {
  const dataDir = await fixtureDirectory(t,{[key]:history});
  await writeCornerJson(dataDir,['football-corners','2026.json'],{season:2026,updatedAt:observedAt,matches:{[key]:archived}});
  return dataDir;
};

test('已核實德甲單場全場更正為 6:5，保留原始 7:5 與半場 3:4 證據', () => {
  const next = applyVerifiedCornerCorrection(key,history,archived);
  assert.deepEqual(next.full,[6,5]);
  assert.deepEqual(next.half,[3,4]);
  assert.deepEqual(next.correction.rawFull,[7,5]);
  assert.deepEqual(next.correction.rawHalf,[3,4]);
  assert.match(next.correction.officialUrl,/bundesliga\.com/);
  assert.match(next.correction.halfUrl,/sofascore\.com/);
  assert.match(next.correction.rawUrl,/event=401884692$/);
  assert.equal(next.observedAt,observedAt); // raw observation time, not a fake new fetch
  assert.deepEqual(archived.full,[7,5]);
  assert.equal(applyVerifiedCornerCorrection(key,history,next),next);
  for (const [k,h,m] of [
    ['ger.1/401884693',history,archived],
    [key,{...history,teams:history.teams.toReversed()},archived],
    [key,{...history,score:[2,1]},archived],
    [key,{...history,start:'2026-12-20T14:30Z'},archived],
    [key,history,{...archived,half:[2,4]}],
    [key,history,{...archived,half:null}],
    [key,history,{...archived,full:[7,6]}],
    [key,history,{...archived,full:[6,5]}],
    [key,history,{...archived,extended:true}],
    [key,history,{...archived,eventId:'401884693'}],
  ]) assert.equal(applyVerifiedCornerCorrection(k,h,m),m);
});

test('摘要重新抓取仍保留原始十二個角球事件的計數，不猜刪哪一球', () => {
  const data = summary(eventId,history,{full:[7,5]});
  const half = play(1,'halftime',1), end = {...play(2,'end-regular-time',2),wallclock:endedAt};
  let id = 3;
  const make = (count,period,team) => Array.from({length:count},() => play(id++,'corner-awarded',period,team));
  const plays = [...make(3,1,'10388'),...make(4,1,'127'),half,
    ...make(4,2,'10388'),...make(1,2,'127'),end];
  data.commentary = plays.map((item,sequence) => ({sequence,play:item}));
  data.keyEvents = [half,end];
  const result = parseCornerSummary(data,key,history,2026,observedAt);
  assert.deepEqual(result.match.full,[6,5]);
  assert.deepEqual(result.match.half,[3,4]);
  assert.deepEqual(result.match.correction.rawFull,[7,5]);
  assert.deepEqual(result.commentaryAll,[7,5]);
});

test('每小時更新也修正超過七天的已保存場次，不重抓或改其他賽事', async t => {
  const dataDir = await seed(t);
  const network = fakeNetwork(() => assert.fail('已核實舊場不應重抓'));
  const options = {dataDir,now,network,log:quiet};
  const result = await updateFootballCorners(options);
  assert.equal(result.changed,1);
  assert.equal(result.requests,0);
  const stored = (await readCornerJson(dataDir,'football-corners','2026.json')).matches[key];
  assert.deepEqual(stored.full,[6,5]);
  assert.deepEqual(stored.half,[3,4]);
  assert.deepEqual(stored.correction.rawFull,[7,5]);
  assert.equal((await updateFootballCorners(options)).changed,0);
});

test('單獨每日對帳同樣採已核實官方總數，外部對照 CSV 仍須獨立相符',async t => {
  const dataDir = await seed(t);
  const header = 'Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,HC,AC\r\n';
  const csv = header + '19/12/2026,14:30,Elversberg,Hamburg,1,1,6,5\r\n';
  const network = fakeNetwork(url => {
    assert.ok(url.includes('football-data.co.uk'));
    return new Response(url.endsWith('/D1.csv') ? csv : header);
  });
  const audit = await checkFootballCorners({dataDir,now,network,log:quiet});
  assert.equal(audit.ok,true);
  assert.equal(audit.perLeague['ger.1'].matched,1);
  assert.equal(audit.mismatches.length,0);
  assert.deepEqual((await readCornerJson(dataDir,'football-corners','2026.json')).matches[key].full,[6,5]);
});
