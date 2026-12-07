import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/football-corner-lines.json' with {type:'json'};
import {parseCornerLines, storeCornerLines, updateFootballCornerLines} from './football-corner-lines.mjs';
import {fixtureDirectory, fakeNetwork} from './fixtures/football-corners.mjs';
import {writeCornerJson, readCornerJson} from './football-corners.mjs';

const futureGame = {id:'401875011',status:'scheduled',start:'2026-12-07T17:30:00Z',
  home:{id:'17530',key:'venezia'},away:{id:'3997',key:'sassuolo'}};
const {matchups,markets,observedAt} = fixture;

test('角球主線只取大小與讓分，分開全場與半場及其正負號', () => {
  const [row] = parseCornerLines(matchups,[...markets,
    {...markets[0],type:'moneyline'},{...markets[0],isAlternate:true},{...markets[0],period:2}],observedAt);
  assert.deepEqual(row.full,{total:9,spread:-1});
  assert.deepEqual(row.half,{total:4.5,spread:-0.5});
  assert.equal(JSON.stringify(row).includes('price'),false);
});

test('母子不符、母子走地、開賽與不明狀態均不採用', () => {
  for (const changes of [{isLive:true},{isLive:undefined},{status:'closed'},{parentId:-1},{units:'Regular'}]) {
    assert.deepEqual(parseCornerLines([matchups[0],{...matchups[1],...changes}],markets,observedAt),[]);
  }
  assert.deepEqual(parseCornerLines([{...matchups[0],isLive:true},matchups[1]],markets,observedAt),[]);
  assert.deepEqual(parseCornerLines(matchups,markets,futureGame.start),[]);
  assert.deepEqual(parseCornerLines(matchups,markets.map(row => ({...row,status:'closed'})),observedAt),[]);
});

test('線位初次值保留，開球時間一到封存，未變時避免重寫', () => {
  const archive = {matches:{}};
  const [lines] = parseCornerLines(matchups,markets,observedAt);
  assert.equal(storeCornerLines(archive,'ita.1',futureGame,lines,observedAt),true);
  const next = '2026-12-07T12:00:00Z';
  assert.equal(storeCornerLines(archive,'ita.1',futureGame,lines,next),false);
  assert.equal(storeCornerLines(archive,'ita.1',futureGame,{...lines,full:{total:10,spread:1}},next),true);
  assert.equal(storeCornerLines(archive,'ita.1',futureGame,lines,futureGame.start),false);
  assert.equal(storeCornerLines(archive,'ita.1',{...futureGame,status:'live'},lines,next),false);
  const row = archive.matches[futureGame.id];
  assert.equal(row.firstSeenAt,observedAt);
  assert.equal(row.first.full.spread,-1);
  assert.equal(row.full.spread,1);
});

test('訪客端點依母賽事隊名配回既有賽事，覆蓋按聯賽保存', async t => {
  const dataDir = await fixtureDirectory(t);
  await writeCornerJson(dataDir,['today.json'],{leagues:[{id:'ita.1',games:[futureGame]}]});
  const network = fakeNetwork(url => Response.json(url.endsWith('/matchups') ? matchups : markets));
  const result = await updateFootballCornerLines({dataDir,now:new Date(observedAt),network,log:() => {}});
  assert.equal(result.requests,2);
  assert.deepEqual(result.perLeague['ita.1'],{pending:1,available:1,checked:true});
  const data = await readCornerJson(dataDir,'football-corner-lines','2026.json');
  assert.deepEqual(data.matches[futureGame.id].full,{total:9,spread:-1});
});
