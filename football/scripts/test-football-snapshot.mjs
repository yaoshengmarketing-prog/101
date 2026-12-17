import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LOTTERY, SCOREBOARD } from './official-odds.mjs';
import { leagueDir, leagueSnapshotFiles } from './football-snapshot.mjs';
import { validateSnapshot } from '../../scripts/site-publication.mjs';

const qa = fileURLToPath(new URL('./qa-football.mjs', import.meta.url));
const batch = fileURLToPath(new URL('./build-five-leagues.mjs', import.meta.url));
const builder = fileURLToPath(new URL('./build-football.mjs', import.meta.url));
const write = (file, value) => fs.writeFile(file, JSON.stringify(value) + '\n');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));

async function fixture(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'football-snapshot-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  return cwd;
}

// Used by the QA test and by a stand-in for the network-dependent producer.
async function writeLeague(out, league, generatedAt, runId, lottery, gameId = '123') {
  const fs = await import('node:fs/promises');
  const { join } = await import('node:path');
  const expiresAt = new Date(Date.parse(generatedAt) + 18 * 3600000).toISOString();
  const target = { id: '123', league, key: `${league}:123`, phase: 'pre', kickoffUTC: expiresAt,
    home: { id: 'home' }, away: { id: 'away' } };
  const research = { targetGames: 5, availableGames: 0, scoredGames: 0, recent14Acquired: 0, goalsFor: null, goalsAgainst: null };
  const team = { leagueFive: [], goals: { games: 0, scoredFor: null, scoredAgainst: null }, recent14: [], pairs: [], players: [] };
  const status = { status: 'ok', league, generatedAt, expiresAt, runId, gameCount: 1, gameIds: [target.id],
    sourceChecks: 0, httpAttempts: 0, durationMs: 0, sourceErrors: [] };
  await fs.mkdir(join(out, 'games'), { recursive: true });
  const files = { 'status.json': status, 'run-report.json': status,
    'overview.json': { league, generatedAt, games: [{ ...target, dataStatus: 'ready', researchSummary: { home: research, away: research } }] },
    'games/123.json': { generatedAt, expiresAt, target: { ...target, id: gameId }, lineupStatus: 'unannounced', lottery,
      teamData: { home: team, away: team }, games: {}, details: {} } };
  await Promise.all(Object.entries(files).map(([file, value]) => fs.writeFile(join(out, file), JSON.stringify(value) + '\n')));
}

test('QA 核對官網與戰情室來源及來源頁，並維持盤口和賽事檢查', async t => {
  const dir = await fixture(t);
  const capturedAt = new Date().toISOString();
  const official = { status: 'snapshot', source: LOTTERY, eventId: '123', lotteryEventId: '456', capturedAt,
    markets: [{ play: '大小', odds: [{ choice: '大', price: 1.8 }] }] };
  const scoreboard = { ...official, source: SCOREBOARD, sourcePage: `${SCOREBOARD}/events/football/2026-12-06/team-a-team-b-456` };
  const empty = { status: 'not_acquired', source: LOTTERY, markets: null };
  for (const lottery of [official, scoreboard, empty, { ...empty, status: 'match_failed' }]) {
    await writeLeague(dir, 'eng.1', capturedAt, '10', lottery);
    const result = spawnSync(process.execPath, [qa, dir], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  const gameFile = path.join(dir, 'games/123.json'), game = await read(gameFile);
  for (const [lottery, error] of [
    [{ ...official, source: 'https://example.test' }, /運彩來源或來源頁不符/],
    [{ ...official, sourcePage: scoreboard.sourcePage }, /運彩來源或來源頁不符/],
    [{ ...scoreboard, sourcePage: undefined }, /運彩來源或來源頁不符/],
    [{ ...scoreboard, sourcePage: scoreboard.sourcePage.replace(/456$/, '999') }, /運彩來源或來源頁不符/],
    [{ ...scoreboard, markets: [] }, /lottery\.markets/],
    [{ ...scoreboard, eventId: '999' }, /'999' !== '123'/],
    [{ ...scoreboard, capturedAt: null }, /Date\.parse\(game\.lottery\.capturedAt\)/],
    [{ ...empty, markets: official.markets }, /不得沿用舊盤口/],
    [{ ...empty, status: 'match_failed', markets: official.markets }, /不得沿用舊盤口/]
  ]) {
    await write(gameFile, { ...game, lottery });
    const result = spawnSync(process.execPath, [qa, dir], { encoding: 'utf8' });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, error);
  }
  await write(gameFile, { ...game, target: { ...game.target, id: '999' } });
  const wrongGame = spawnSync(process.execPath, [qa, dir], { encoding: 'utf8' });
  assert.equal(wrongGame.status, 1);
  assert.match(wrongGame.stderr, /固定網址資料不得指向另一場/);
});

test('取數或 QA 失敗時保留整份聯賽快照，整批失敗時保留原輸出', async t => {
  const cwd = await fixture(t), scripts = path.join(cwd, 'football/scripts');
  await fs.mkdir(scripts, { recursive: true });
  await fs.symlink(qa, path.join(scripts, 'qa-football.mjs'));
  await fs.writeFile(path.join(scripts, 'build-football.mjs'), `
    ${writeLeague.toString()}
    const arg = key => process.argv[process.argv.indexOf(key) + 1];
    const league = arg('--league');
    if (process.env.FAIL_FETCH === '*' || league === process.env.FAIL_FETCH) throw new Error('測試取數失敗');
    await writeLeague(arg('--out'), league, arg('--at'), process.env.GITHUB_RUN_ID,
      { status: 'not_acquired', source: ${JSON.stringify(LOTTERY)}, markets: null },
      league === process.env.FAIL_QA ? '999' : '123');
    console.log('{}');
  `);
  const run = (id, env = {}, args = []) => spawnSync(process.execPath, [batch, ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, GITHUB_RUN_ID: id, EVENT_ID: '', TRIGGER_MATCHES_JSON: '[]', ...env }
  });
  const root = path.join(cwd, '.football-build/data');
  const leagueFiles = (snapshot, league) => Promise.all([...leagueSnapshotFiles, 'games/123.json']
    .map(file => fs.readFile(path.join(leagueDir(snapshot, league), file), 'utf8')));
  const first = run('100');
  assert.equal(first.status, 0, first.stderr);
  const firstManifest = await validateSnapshot(root, null, null);
  const saved = await Promise.all(['eng.1', 'esp.1'].map(league => leagueFiles(root, league)));
  // A fresh workflow runner supplies its prior snapshot separately from the output directory.
  const previous = path.join(cwd, '.football-build/previous');
  await fs.rename(root, previous);
  const partial = run('101', { FAIL_FETCH: 'esp.1', FAIL_QA: 'eng.1' }, ['--previous', previous]);
  assert.equal(partial.status, 0, partial.stderr);
  const mixed = await validateSnapshot(root, null, null);
  assert.equal(mixed.status, 'partial');
  assert.equal(mixed.gameCount, 5);
  assert.equal(mixed.expiresAt, firstManifest.expiresAt);
  assert.equal(mixed.leagues['eng.1'].runId, '100');
  assert.equal(mixed.leagues['esp.1'].runId, '100');
  assert.match(mixed.leagues['eng.1'].reason, /qa-football.mjs exit 1/);
  assert.match(mixed.leagues['esp.1'].reason, /測試取數失敗/);
  assert.equal(mixed.leagues['ita.1'].generatedAt, mixed.generatedAt);
  assert.deepEqual(await Promise.all(['eng.1', 'esp.1'].map(league => leagueFiles(root, league))), saved);
  const beforeFailure = await fs.readFile(path.join(root, 'manifest.json'), 'utf8');
  const failed = run('102', { FAIL_FETCH: '*' });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /"status":"failed"/);
  assert.equal(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'), beforeFailure);
  assert.deepEqual(await Promise.all(['eng.1', 'esp.1'].map(league => leagueFiles(root, league))), saved);
  const withoutPrevious = run('103', { FAIL_QA: 'eng.1' }, ['--out', '.football-build/empty']);
  assert.equal(withoutPrevious.status, 1);
  await assert.rejects(fs.stat(path.join(cwd, '.football-build/empty')), { code: 'ENOENT' });
});

test('空賽程可發布 0 場，混合賽程保留有效賽事，連線與無效賽程走失敗或回退', async t => {
  const cwd = await fixture(t), scripts = path.join(cwd, 'football/scripts');
  await fs.mkdir(scripts, { recursive: true });
  await fs.symlink(qa, path.join(scripts, 'qa-football.mjs'));
  await fs.copyFile(builder, path.join(scripts, 'build-football.mjs'));
  for (const file of ['official-odds.mjs', 'personnel-change.mjs', 'football-leagues.mjs']) {
    await fs.symlink(path.join(path.dirname(builder), file), path.join(scripts, file));
  }
  const preload = path.join(cwd, 'mock-fetch.mjs');
  await fs.writeFile(preload, `
    globalThis.fetch = async url => {
      const at = process.argv[process.argv.indexOf('--at') + 1];
      const event = { id: '123', date: at, competitions: [{ competitors: [
        { homeAway: 'home', id: '1' }, { homeAway: 'away', id: '2' }
      ] }] };
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/fra.1/scoreboard')) {
        // Only one failed date is enough to make a window incomplete.
        if (parsed.searchParams.get('dates') === at.slice(0, 10).replaceAll('-', '')) {
          if (process.env.SCOREBOARD_FAILURE === 'network') throw new Error('測試連線失敗');
          if (process.env.SCOREBOARD_FAILURE === 'shape') return Response.json({ events: {} });
          if (process.env.SCOREBOARD_FAILURE === 'event') {
            return Response.json({ events: [{ id: '123' }, { ...event, id: undefined }] });
          }
        }
        return Response.json({ events: [] });
      }
      return Response.json({
        events: parsed.pathname.endsWith('/scoreboard') ? [{ id: '456' }, event, { ...event, id: undefined }] : []
      });
    };
  `);
  const root = path.join(cwd, '.football-build/data');
  const previous = path.join(cwd, '.football-build/previous');
  const run = (id, failure = '', env = {}) => spawnSync(process.execPath, [batch, '--previous', previous], {
    cwd, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `--import ${preload}`, GITHUB_RUN_ID: id,
      EVENT_ID: '', TRIGGER_MATCHES_JSON: '[]', ODDS_FILE: '', SCOREBOARD_FAILURE: failure, ...env }
  });

  const first = run('200');
  assert.equal(first.status, 0, first.stderr);
  const manifest = await validateSnapshot(root, null, null);
  const france = manifest.leagues['fra.1'];
  assert.equal(manifest.status, 'ok');
  assert.equal(manifest.leagues['eng.1'].status, 'ok');
  assert.deepEqual(manifest.leagues['eng.1'].gameIds, ['123']);
  assert.equal(france.status, 'ok');
  assert.equal(france.gameCount, 0);
  assert.deepEqual(france.gameIds, []);
  assert.ok(france.sourceChecks > 0);
  const overview = await read(path.join(leagueDir(root, 'fra.1'), 'overview.json'));
  assert.deepEqual(overview.games, []);
  assert.ok(overview.dates.length > 0);
  await fs.rename(root, previous);

  for (const [failure, reason, env] of [
    ['network', /測試連線失敗/],
    ['shape', /賽程回應缺少有效的 events 陣列/],
    ['event', /賽程回應含有無效的賽事資料/],
    ['', /找不到指定法甲賽事/, { EVENT_ID: '123', EVENT_LEAGUE: 'fra.1' }]
  ]) {
    const result = run('201', failure, env);
    assert.equal(result.status, 0, result.stderr);
    const fallback = await validateSnapshot(root, null, null);
    assert.equal(fallback.status, 'partial');
    assert.equal(fallback.leagues['fra.1'].retained, true);
    assert.equal(fallback.leagues['fra.1'].runId, '200');
    assert.match(fallback.leagues['fra.1'].reason, reason);
  }

  await fs.rename(previous, path.join(cwd, '.football-build/used-previous'));
  const failed = run('202', 'network');
  assert.equal(failed.status, 1, failed.stderr);
  const failureManifest = JSON.parse(failed.stdout.trim().split('\n').at(-1)).manifest;
  assert.equal(failureManifest.status, 'failed');
  assert.equal(failureManifest.leagues['fra.1'].status, 'failed');
  assert.equal((await validateSnapshot(root, null, null)).runId, '201');
});
