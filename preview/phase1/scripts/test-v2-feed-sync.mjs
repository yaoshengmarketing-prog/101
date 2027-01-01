import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {build,verify} from './build-phase1.mjs';
import {jsText,writeV2ScheduleSnapshot} from './phase1-snapshot-output.mjs';

const date = '2026-12-01', oldDate = '2026-11-30', id = '51';
const now = new Date('2026-12-01T05:00:00Z');
const status = {type:{state:'pre',name:'STATUS_SCHEDULED'}};
const event = {id,date:'2026-12-01T00:00:00Z',status,competitions:[{status,competitors:[
  {homeAway:'home',team:{id:'2',abbreviation:'BOS',displayName:'Boston Celtics'},score:'10'},
  {homeAway:'away',team:{id:'1',abbreviation:'ATL',displayName:'Atlanta Hawks'},score:'12'},
]}]};
const scripts = fileURLToPath(new URL('.',import.meta.url));
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const update = (dataDir,expectedDate = date) => spawnSync(python,[
  '-c','import sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); import v2_hub_fallback as f; f.DATA=Path(sys.argv[2]); f.sync_schedule_status(expected_date=sys.argv[3])',
  scripts,dataDir,expectedDate
],{encoding:'utf8',timeout:10000});
const files = dataDir => [join(dataDir,'today.json'),join(dataDir,'daily',date+'.json'),join(dataDir,'today.js'),
  join(dataDir,'daily',oldDate+'.json')];
const copies = dataDir => Promise.all(files(dataDir).map(path => readFile(path,'utf8')));
const getGame = snapshot => snapshot.leagues.find(row => row.id === 'nba').games.find(game => game.id === id);
const seed = async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-v2-feed-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  await build({dataDir,now,interval:0,fetcher:async url => url.includes('/nba/scoreboard?') ?
    Response.json({events:url.endsWith('20261130') ? [event] : []}) : new Response(null,{status:503})});
  await verify(dataDir);
  await mkdir(join(dataDir,'basketball-v2'),{recursive:true});
  await writeFile(join(dataDir,'basketball-v2','hub.json'),JSON.stringify({upcoming:[
    {id,leagueId:'nba',status:'已結束',awayScore:12,homeScore:10}
  ]}));
  await writeFile(files(dataDir)[3],JSON.stringify({date:oldDate,leagues:[]})+'\n');
  return dataDir;
};

test('實際 Python v2 更新賽況後，今日／同日封存／離線 JS 一致並通過正式 Node verify',async t => {
  const dataDir = await seed(t);
  const before = await copies(dataDir);
  assert.equal(getGame(JSON.parse(before[0])).status,'scheduled');
  const result = update(dataDir);
  assert.equal(result.status,0,result.stderr);
  const after = await copies(dataDir);
  const snapshot = JSON.parse(after[0]);
  assert.equal(getGame(snapshot).status,'final');
  assert.deepEqual(getGame(snapshot).score,[12,10]);
  assert.equal(after[0],after[1]);
  assert.equal(after[2],jsText(snapshot));
  assert.equal(after[3],before[3]);
  assert.deepEqual(await verify(dataDir),snapshot);
  assert.equal(update(dataDir).status,0);
  assert.deepEqual(await copies(dataDir),after);
});

test('單獨驗證清楚區分每日 JSON／離線 JS／兩者失配，不關驗收',async t => {
  const dataDir = await seed(t);
  const [today,daily,offline] = await copies(dataDir), paths = files(dataDir);
  const changed = JSON.parse(today);
  getGame(changed).status = 'live';
  // Reproduce the original Python bug: only today.json was changed.
  await writeFile(paths[0],JSON.stringify(changed));
  await assert.rejects(verify(dataDir),/2026-12-01 輸出不一致：today\.json \/ daily\/2026-12-01\.json；today\.json \/ today\.js/);
  await writeFile(paths[0],today);
  await writeFile(paths[1],JSON.stringify(changed));
  await assert.rejects(verify(dataDir),error => error.message.includes('daily/2026-12-01.json') && !error.message.includes(' / today.js'));
  await writeFile(paths[1],daily);
  await writeFile(paths[2],jsText(changed));
  await assert.rejects(verify(dataDir),error => error.message.includes(' / today.js') && !error.message.includes('daily/'));
  await writeFile(paths[2],offline);
  await verify(dataDir);
});

test('跨日舊快照、封存日期錯誤、來源版本變更都保留原檔不覆寫',async t => {
  const dataDir = await seed(t);
  const before = await copies(dataDir);
  const stale = update(dataDir,'2026-12-02');
  assert.equal(stale.status,0,stale.stderr);
  assert.match(stale.stdout,/沿用原封存/);
  assert.deepEqual(await copies(dataDir),before);
  await writeFile(files(dataDir)[1],JSON.stringify({date:oldDate,leagues:[]}));
  const wrongArchive = await copies(dataDir);
  const rejected = update(dataDir);
  assert.notEqual(rejected.status,0);
  assert.match(rejected.stderr,/每日封存日期不符/);
  assert.deepEqual(await copies(dataDir),wrongArchive);
  await writeFile(files(dataDir)[1],before[1]);
  const snapshot = JSON.parse(before[0]);
  getGame(snapshot).status = 'live';
  await assert.rejects(writeV2ScheduleSnapshot(dataDir,{snapshot,expectedDate:date,
    expectedSha256:createHash('sha256').update('different source version').digest('hex')}),/來源在同步前已變動/);
  assert.deepEqual(await copies(dataDir),before);
});

test('共用 Node 編碼器保留 Unicode、數字和小於符號，且不依賴 Python JSON 格式',async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-v2-encoding-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const original = '{"date":"2026-12-01","n":1.0,"label":"<測試>"}';
  await writeFile(join(dataDir,'today.json'),original);
  const snapshot = JSON.parse(original);
  await writeV2ScheduleSnapshot(dataDir,{snapshot,expectedDate:date,
    expectedSha256:createHash('sha256').update(original).digest('hex')});
  const [today,daily,offline] = await Promise.all(files(dataDir).slice(0,3).map(path=>readFile(path,'utf8')));
  assert.equal(today,daily);
  assert.equal(offline,'window.__PHASE1__={"date":"2026-12-01","n":1,"label":"\\u003c測試>"};\n');
});
