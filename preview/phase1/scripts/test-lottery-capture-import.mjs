import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { captureLotteryLines } from './fetch-lottery-lines.mjs';

const sample = JSON.parse(await readFile(new URL('./fixtures/capture.sample.json', import.meta.url), 'utf8'));
const detail = JSON.parse(await readFile(new URL('./fixtures/nfl-event-3511787-806.json', import.meta.url), 'utf8'));
const capturedAt = new Date(sample.capturedAt).toISOString();
const sampleNow = Date.parse(capturedAt) + 5 * 60_000;
const start = id => new Date(sample.days.flatMap(entry => entry.payload.errorType ? [] : entry.payload.data)
  .find(row => row.idfoevent === id).tsstart).toISOString();
const fixture = (espnId, start, away, home) => ({ espnId, start, away, home, status: 'scheduled' });
const schedule = {
  date: '2026-12-07',
  leagues: [
    { id:'nba', games:[fixture('100', start('3512613.1'), {key:'PHX'}, {key:'HOU'})] },
    { id:'eng.1', games:[fixture('200', start('3511739.1'), {id:'359'}, {id:'367'})] }
  ]
};
const parse = async path => JSON.parse(await readFile(path, 'utf8'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();

async function setup(t, gitRepo = false) {
  const root = await mkdtemp(join(tmpdir(), 'lottery-browser-import-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = gitRepo ? join(root, 'repo') : root;
  const dataDir = join(cwd, 'preview/phase1/data');
  const oddsFile = join(cwd, 'football/official-odds-snapshots.json');
  await mkdir(dataDir, { recursive: true });
  await mkdir(dirname(oddsFile), { recursive: true });
  await writeFile(join(dataDir, 'today.json'), JSON.stringify(schedule));
  await writeFile(oddsFile, '{}\n');
  return { root, cwd, dataDir, oddsFile, lock: join(root, 'capture.lock') };
}

// 每次測試都用原始樣本時間，連續匯入時以新鎖路徑模擬另一輪。
function importer(t, options) {
  t.mock.method(Date, 'now', () => sampleNow);
  let run = 0;
  return (input, overrides) => captureLotteryLines({
    ...options, ...overrides, input, lock: options.lock + run++,
    fetcher: () => assert.fail('匯入時應為離線')
  });
}

test('真實官網樣本依球種匯入 NBA、足球及原始快照，配對失敗可追查', async t => {
  const options = await setup(t);
  const result = await importer(t, options)(sample);
  assert.equal(result.incomplete, null);
  assert.deepEqual(Object.fromEntries(Object.entries(result.sports).map(([sport, report]) => [sport, report.captured])),
    { BKB:3, FBL:4, VBL:1, BAD:2, HKY:2, TNS:2, GLF:1, HBL:2, UFB:2, RBU:1 });
  assert.equal(result.sports.BKB.unmatchedCount, 1);
  assert.match(result.sports.BKB.unmatched[0].reason, /多筆|ESPN/);
  assert.equal(result.sports.FBL.unmatchedCount, 3);
  assert.equal(result.sports.UFB.unmatchedCount, 0);
  assert.equal(result.sports.UFB.writtenTo[join(options.dataDir, 'lottery-raw/2026-12-07.json')], 1);
  const archive = await parse(join(options.dataDir,'nba-line-snapshots/2026.json'));
  const nba = archive.games['100/' + start('3512613.1')];
  assert.ok(nba.markets['taiwan/taiwan-official/total']);
  const football = await parse(options.oddsFile);
  assert.equal(football['200'].lotteryEventId, '1015');
  assert.equal(football['200'].matchedHomeId, '367');
  assert.equal(football['200'].matchedAwayId, '359');
  const raw = await parse(join(options.dataDir, 'lottery-raw/2026-12-07.json'));
  const hockey = raw.games.find(row => row.idfosporttype === 'HKY');
  assert.equal(hockey.participantname_home, '匹茲堡企鵝');
  assert.equal(hockey.firstObservedAt, capturedAt);
  assert.equal(hockey.lastObservedAt, capturedAt);
  assert.equal(hockey.markets.find(row => row.name === '不讓分').selections[0].price, 2.5);
  assert.ok(hockey.markets.some(row => row.line !== null));
  assert.ok(raw.games.some(row => row.idfosporttype === 'UFB'));
  await assert.rejects(readFile(join(options.dataDir,'odds-history/nfl-2026.json')), { code: 'ENOENT' });
});

test('截斷保留已讀賽事，補抓去重，未知球種與單場玩法同樣保存', async t => {
  const options = await setup(t);
  const input = structuredClone(sample);
  const all = input.days[1];
  const nfl = all.payload.data.find(row => row.idfoevent === detail.data.idfoevent);
  const unknown = {
    ...all.payload.data.find(row => row.idfosporttype === 'RBU'), idfosporttype:'ZZZ', idfoevent:'test-unknown'
  };
  all.payload.data.push({idfoevent:'_TOKEN_'}, unknown);
  input.days.push({
    date:all.date, sport:'UFB', status:'ok', http:200, payload:{data:[{...nfl, markets:[]}]}
  });
  input.details[nfl.idfoevent] = detail;
  input.stopped = '驗證或限流，HTTP 403';
  const result = await importer(t, options)(input);
  assert.match(result.incomplete, /HTTP 403/);
  assert.match(result.incomplete, /_TOKEN_/);
  assert.equal(result.sports.ZZZ.captured, 1);
  assert.equal(result.sports.UFB.captured, 2);
  const {games} = await parse(join(options.dataDir,'lottery-raw/2026-12-07.json'));
  assert.equal(games.filter(row => row.idfoevent === nfl.idfoevent).length, 1);
  assert.equal(games.find(row => row.idfoevent === nfl.idfoevent).markets.length, detail.data.markets.length);
  assert.ok(games.find(row => row.idfoevent === unknown.idfoevent));
  assert.ok(!games.some(row => row.idfoevent === '_TOKEN_'));
});

test('_TOKEN_ 各球種回退齊全時可完整匯入', async t => {
  const input = structuredClone(sample);
  const all = input.days[0];
  all.payload.data.push({idfoevent:'_TOKEN_'});
  for (const sport of ['FBL','BKB','UFB','HKY','TNS','HBL','RBU','VBL','BAD','GLF']) {
    input.days.push({...all,sport,payload:{data:all.payload.data.filter(row => row.idfosporttype === sport)}});
  }
  const result = await importer(t,await setup(t))(input);
  assert.equal(result.incomplete,null);
  assert.equal(result.sports.VBL.captured,1);
});

test('預設拒絕超過 30 分鐘的擷取，允許調整上限，重複與亂序匯入保持觀測時間', async t => {
  const options = await setup(t);
  const run = importer(t, options);
  const older = structuredClone(sample);
  older.capturedAt = new Date(sampleNow - 31 * 60_000).toISOString();
  const changed = older.days[0].payload.data.find(row => row.idfosporttype === 'VBL');
  changed.markets[0].selections[0].currentpriceup = '1';
  const rawFile = join(options.dataDir,'lottery-raw/2026-12-06.json');
  await assert.rejects(run(older), /超過 30 分鐘/);
  await assert.rejects(readFile(rawFile), { code: 'ENOENT' });

  const initial = await run(sample);
  const before = await Promise.all(initial.files.map(file => readFile(file, 'utf8')));
  assert.deepEqual((await run(sample)).files, initial.files);
  assert.deepEqual(await Promise.all(initial.files.map(file => readFile(file, 'utf8'))), before);

  await run(older, { maxAgeMinutes: 60 });
  const old = (await parse(rawFile)).games.find(row => row.idfoevent === changed.idfoevent);
  const original = JSON.parse(before[initial.files.indexOf(rawFile)]).games.find(row => row.idfoevent === changed.idfoevent);
  assert.deepEqual(old, {...original,firstObservedAt:older.capturedAt});

  const newer = structuredClone(older);
  newer.capturedAt = new Date(Date.parse(capturedAt) + 60_000).toISOString();
  await run(newer);
  const latest = (await parse(rawFile)).games.find(row => row.idfoevent === changed.idfoevent);
  assert.equal(latest.firstObservedAt, older.capturedAt);
  assert.equal(latest.lastObservedAt, newer.capturedAt);
  assert.notDeepEqual(latest.markets, original.markets);
});

test('--commit 使用本機遠端，只提交盤口資料，成功保留被封鎖前的部分', async t => {
  const { root, cwd, dataDir, oddsFile } = await setup(t, true);
  const remote = join(root, 'remote.git');
  git(root, 'init', '--bare', '--initial-branch=main', remote);
  git(cwd, 'init', '--initial-branch=main');
  git(cwd, 'config', 'user.email', 'test@example.invalid');
  git(cwd, 'config', 'user.name', 'Test');
  const script = 'preview/phase1/scripts/fetch-lottery-lines.mjs';
  await mkdir(dirname(join(cwd,script)), { recursive:true });
  await mkdir(join(cwd,'football/scripts'), { recursive:true });
  await copyFile(new URL('./fetch-lottery-lines.mjs',import.meta.url),join(cwd,script));
  for (const leaf of ['football-pregame','nba-line-snapshots','lottery-capture-import','odds','snapshot-nba-taiwan','sports']) {
    await symlink(fileURLToPath(new URL('./' + leaf + '.mjs',import.meta.url)),join(cwd,dirname(script),leaf + '.mjs'));
  }
  await symlink(fileURLToPath(new URL('../../../football/scripts/official-odds.mjs',import.meta.url)),
    join(cwd,'football/scripts/official-odds.mjs'));
  await writeFile(join(dataDir,'unrelated.json'),'{}\n');
  git(cwd,'add','.');
  git(cwd,'commit','-m','initial');
  git(cwd,'remote','add','origin',remote);
  git(cwd,'push','-u','origin','main');
  await writeFile(join(dataDir,'untracked.json'),'{}\n');
  const capture = join(root, 'capture.json');
  await writeFile(capture,JSON.stringify({
    ...sample,stopped:'HTTP 403',days:sample.days.slice(0,2)
  }));
  const clock = join(root,'clock.mjs');
  await writeFile(clock,'Date.now = () => ' + sampleNow);
  const run = () => spawnSync(process.execPath, ['--import',clock,script,'--input',capture,'--commit'], { cwd,encoding:'utf8' });
  const first = run();
  assert.equal(first.status,0,first.stderr);
  assert.match(first.stderr,/不完整.*403/);
  assert.equal((await parse(oddsFile))['200'].lotteryEventId,'1015');
  const committed = git(cwd,'diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n');
  assert.deepEqual(committed,[
    'football/official-odds-snapshots.json',
    'preview/phase1/data/lottery-raw/2026-12-06.json',
    'preview/phase1/data/lottery-raw/2026-12-07.json',
    'preview/phase1/data/nba-line-snapshots/2026-totals.json',
    'preview/phase1/data/nba-line-snapshots/2026.json'
  ]);
  const head = git(cwd,'rev-parse','HEAD');
  assert.equal(git(remote,'rev-parse','main'),head);
  assert.equal(git(cwd,'status','--porcelain'),'?? preview/phase1/data/untracked.json');
  const second = run();
  assert.equal(second.status,0,second.stderr);
  assert.equal(git(remote,'rev-parse','main'),head);
});
