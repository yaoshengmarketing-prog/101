import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { trustedProducer, selectArtifact, validateSnapshot, loadPublicSnapshot, publicationRecord, composeSite, verifyPublic, assertNotOlder, prepareFootball, readPublishedState } from './site-publication.mjs';

const repository = 'yaoshengmarketing-prog/101';
const leagues = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const at = '2026-11-10T08:00:00.000Z', expires = '2026-11-11T02:00:00.000Z';
const now = Date.parse(at) + 60000;
const run = (id = 10, values = {}) => ({ id, name: 'football push', path: '.github/workflows/football-data.yml',
  head_branch: 'main', head_sha: 'a'.repeat(40), repository: { full_name: repository },
  head_repository: { full_name: repository }, status: 'completed', conclusion: 'success', run_attempt: 1, ...values });
const artifact = (id = 100, runId = 10, values = {}) => ({ id, name: 'football-current', expired: false,
  created_at: at, workflow_run: { id: runId, head_branch: 'main', head_sha: 'a'.repeat(40) }, ...values });
const selection = (id = 100, runId = 10) => ({ artifact: artifact(id, runId), run: run(runId) });
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data) + '\n'); };
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));

async function fixture(t, selected = selection(), emptyLeague) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'site-publication-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const football = path.join(root, '.football-publish');
  const manifest = { status: 'ok', runId: selected.run.id, generatedAt: at, expiresAt: expires, leagues: {}, gameCount: 0 };
  for (const [index, league] of leagues.entries()) {
    const id = String(1000 + index), dir = league === 'eng.1' ? football : path.join(football, 'leagues', league);
    const gameIds = league === emptyLeague ? [] : [id];
    manifest.leagues[league] = { status: 'ok', gameIds, gameCount: gameIds.length, generatedAt: at };
    manifest.gameCount += gameIds.length;
    const status = { ...manifest.leagues[league], league, expiresAt: expires, runId: selected.run.id };
    await write(path.join(dir, 'status.json'), status);
    await write(path.join(dir, 'run-report.json'), status);
    await write(path.join(dir, 'overview.json'), { generatedAt: at, games: gameIds.map(id => ({ id })) });
    if (gameIds.length) await write(path.join(dir, 'games', `${id}.json`), { generatedAt: at, expiresAt: expires, target: { id, league } });
  }
  await write(path.join(football, 'manifest.json'), manifest);
  await write(path.join(football, 'snapshot-source.json'), { schemaVersion: 1, repository,
    workflow: '.github/workflows/football-data.yml', branch: 'main', sourceSha: selected.run.head_sha,
    runId: selected.run.id, runAttempt: selected.run.run_attempt });
  return { root, football, manifest, selected };
}

test('only the completed main-branch football producer in this repository is trusted', () => {
  assert.equal(trustedProducer(run(), repository), true);
  for (const change of [{ head_branch: 'feature' }, { path: '.github/workflows/other.yml' },
    { head_repository: { full_name: 'someone/101' } }, { status: 'in_progress' }, { conclusion: 'cancelled' }, { conclusion: 'failure' }]) {
    assert.equal(trustedProducer(run(10, change), repository), false);
  }
});

test('a queued old event selects the latest saved trusted batch, not its triggering run', async () => {
  const old = artifact(100, 10), latest = artifact(101, 11, { created_at: '2026-11-10T09:00:00Z' });
  const wrongWorkflow = artifact(102, 12, { created_at: '2026-11-10T10:00:00Z' });
  const runs = new Map([[10, run(10)], [11, run(11)], [12, run(12, { path: '.github/workflows/other.yml' })]]);
  assert.equal((await selectArtifact([old, wrongWorkflow, latest], id => runs.get(id), repository)).run.id, 11);
});

test('a due-window run without an artifact does not replace the existing batch', async () => {
  const result = await selectArtifact([artifact()], id => { assert.equal(id, 10); return run(id); }, repository);
  assert.equal(result.artifact.id, 100);
});

test('failed runs and artifact-expired runs cannot replace the last valid successful batch', async () => {
  const result = await selectArtifact([
    artifact(100, 10), artifact(101, 11), artifact(102, 12, { expired: true })
  ], id => {
    assert.notEqual(id, 12);
    return run(id, { conclusion: id === 11 ? 'failure' : 'success' });
  }, repository);
  assert.equal(result.artifact.id, 100);
});

test('an invalid newest successful artifact is skipped before an earlier usable artifact is selected', async () => {
  const validated = [];
  const result = await selectArtifact([artifact(100, 10), artifact(101, 11)], id => run(id), repository, async selected => {
    validated.push(selected.run.id);
    return selected.run.id === 10;
  });
  assert.deepEqual(validated, [11, 10]);
  assert.equal(result.artifact.id, 100);
});

test('a new football batch publishes even when the main and MLB version are unchanged', () => {
  const manifest = { status: 'ok', runId: 10, generatedAt: at, expiresAt: expires };
  const first = publicationRecord('main-sha', selection(), manifest);
  const second = publicationRecord('main-sha', selection(101, 11), manifest);
  assert.notEqual(first.publicationKey, second.publicationKey);
  assert.equal(first.publicationKey, publicationRecord('main-sha', selection(), manifest).publicationKey);
  assert.notEqual(first.publicationKey, publicationRecord('new-main-sha', selection(), manifest).publicationKey);
  assert.equal(first.publicationKey, publicationRecord('main-sha', null, manifest, first.football).publicationKey);
});

test('an older snapshot uploaded later cannot replace a newer public batch', () => {
  assert.throws(() => assertNotOlder({ generatedAt: at }, '2026-11-10T09:00:00Z'), /較舊足球快照/);
  assert.doesNotThrow(() => assertNotOlder({ generatedAt: at }, at));
  assert.doesNotThrow(() => assertNotOlder({ generatedAt: at }, '2026-11-10T07:00:00Z'));
});

test('a later failed publication does not block recovery from the last successful artifact', async t => {
  const f = await fixture(t), failedAt = '2026-11-10T09:00:00.000Z';
  const prepared = await prepareFootball({
    published: { record: { footballWatermark: failedAt, football: { status: 'failed', generatedAt: failedAt } },
      manifest: { status: 'failed', generatedAt: failedAt } },
    select: async floor => {
      assert.equal(floor, null);
      assertNotOlder(f.manifest, floor);
      return { selection: f.selected, manifest: await validateSnapshot(f.football, f.selected, repository, now) };
    },
    loadPublic: async () => assert.fail('the last successful artifact is available')
  });
  assert.equal(prepared.manifest.runId, 10);
  assert.equal(prepared.manifest.gameCount, 5);
});

test('Pages carries a valid public snapshot forward when artifacts are unavailable or too old', async t => {
  const f = await fixture(t, selection(101, 11));
  const published = publicationRecord('old-main', f.selected, f.manifest);
  const base = 'https://example.test', restored = path.join(f.root, '.football-publish-restored');
  const prefix = `${base}/football/data/`;
  const loadPublic = manifest => loadPublicSnapshot(base, restored, manifest,
    url => fs.readFile(path.join(f.football, url.slice(prefix.length)), 'utf8'), now);
  for (const error of [new Error('GitHub artifacts HTTP 503'), null]) {
    const prepared = await prepareFootball({ published: { record: published, manifest: f.manifest }, now, loadPublic,
      select: async floor => {
        assert.equal(floor, at);
        if (error) throw error;
        assertNotOlder({ generatedAt: '2026-11-10T07:00:00Z' }, floor);
      }
    });
    assert.equal(prepared.selection, null);
    assert.deepEqual(prepared.manifest, f.manifest);
    assert.match(prepared.fallbackReason, /HTTP 503|較舊足球快照/);
    await write(path.join(f.root, 'live/data/status.json'), { version: 'new-mlb' });
    const record = publicationRecord('new-main', null, prepared.manifest, published.football);
    await composeSite(f.root, restored, path.join(f.root, '.site'), record);
    assert.equal((await read(path.join(f.root, '.site/live/data/status.json'))).version, 'new-mlb');
    assert.equal(record.football.artifactId, 101);
    assert.equal(record.footballWatermark, at);
    for (const file of ['overview.json', 'status.json', 'run-report.json', 'games/1000.json', 'leagues/fra.1/games/1004.json']) {
      assert.equal(await fs.readFile(path.join(f.root, '.site/football/data', file), 'utf8'),
        await fs.readFile(path.join(f.football, file), 'utf8'));
    }
  }
});

test('Pages stops before composition when no usable public or saved snapshot remains', async t => {
  const f = await fixture(t);
  for (const manifest of [undefined, { status: 'failed' }, { ...f.manifest, expiresAt: at }]) {
    await assert.rejects(prepareFootball({ published: { manifest }, now,
      select: async () => null, loadPublic: async () => assert.fail('no usable public snapshot') }),
    /沒有可發布的足球快照，保留已發布網站/);
    await assert.rejects(fs.stat(path.join(f.root, '.site')), { code: 'ENOENT' });
  }
});

test('only explicit public 404 responses establish that a prior publication is absent', async () => {
  const missing = () => { const error = new Error('not found'); error.status = 404; throw error; };
  assert.deepEqual(await readPublishedState('https://example.test', missing), { record: undefined, manifest: undefined });
  const existing = { generatedAt: at };
  assert.deepEqual(await readPublishedState('https://example.test', async url =>
    url.endsWith('site-publication.json') ? missing() : existing), { record: undefined, manifest: existing });
  for (const failure of [Object.assign(new Error('HTTP 503'), { status: 503 }), new Error('request timed out')]) {
    await assert.rejects(readPublishedState('https://example.test', async () => { throw failure; }), /暫停本次發布/);
    await assert.rejects(readPublishedState('https://example.test', async url => {
      if (url.endsWith('/manifest.json')) throw failure;
      return { footballWatermark: at };
    }), /暫停本次發布/);
  }
});

test('all five leagues and their game IDs validate as one saved batch', async t => {
  const f = await fixture(t);
  assert.equal((await validateSnapshot(f.football, f.selected, repository, now)).gameCount, 5);
});

test('legacy empty failure artifacts and legacy partial artifacts with a missing league are rejected without deleting data', async t => {
  const f = await fixture(t);
  const file = path.join(f.football, 'manifest.json');
  await write(file, { status: 'failed', runId: 10, generatedAt: at, expiresAt: expires });
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, now), /缺少可用快照/);
  const emptyLeague = { status: 'failed', gameIds: [], gameCount: 0, generatedAt: at };
  await write(file, { ...f.manifest, status: 'partial', gameCount: 4, leagues: { ...f.manifest.leagues, 'eng.1': emptyLeague } });
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, now), /eng.1 缺少可用的聯賽快照/);
  assert.equal((await read(path.join(f.football, 'games/1000.json'))).target.id, '1000');
  await write(file, { ...f.manifest, gameCount: 4, leagues: { ...f.manifest.leagues,
    'eng.1': { ...f.manifest.leagues['eng.1'], gameIds: [], gameCount: 0 } } });
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, now), /eng.1 狀態場次不一致/);
});

test('a league with zero games passes artifact preparation and public verification', async t => {
  const f = await fixture(t, selection(), 'fra.1');
  const { manifest } = await prepareFootball({ now, select: async () => ({
    selection: f.selected, manifest: await validateSnapshot(f.football, f.selected, repository, now)
  }) });
  const record = publicationRecord('main', f.selected, manifest), output = path.join(f.root, '.site');
  await composeSite(f.root, f.football, output, record);
  const base = 'https://example.test', getText = url => fs.readFile(path.join(output, url.slice(base.length + 1)), 'utf8');
  await verifyPublic(base, record, manifest, async url => JSON.parse(await getText(url)));
  const restored = await loadPublicSnapshot(base, path.join(f.root, '.football-publish/restored'), manifest, getText, now);
  assert.deepEqual(restored.leagues['fra.1'].gameIds, []);
  assert.equal(restored.leagues['fra.1'].status, 'ok');
});

test('a snapshot that expired while Pages waited cannot be treated as current', async t => {
  const f = await fixture(t);
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, Date.parse(expires)), /已逾期/);
});

test('run, source SHA and single-game identity mismatches are rejected', async t => {
  const f = await fixture(t);
  await assert.rejects(validateSnapshot(f.football, selection(100, 99), repository, now), /run ID/);
  const sourcePath = path.join(f.football, 'snapshot-source.json'), provenance = await read(sourcePath);
  await write(sourcePath, { ...provenance, sourceSha: 'wrong' });
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, now), /來源版本/);
  await write(sourcePath, provenance);
  await write(path.join(f.football, 'games/1000.json'), { generatedAt: at, expiresAt: expires, target: { id: '1000', league: 'esp.1' } });
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, now), /身分或批次/);
});

test('the publisher combines its fixed main and selected football batch without old football files', async t => {
  const f = await fixture(t);
  await write(path.join(f.root, 'live/data/status.json'), { version: 'latest-mlb' });
  await write(path.join(f.root, 'football/data/games/old.json'), { old: true });
  await fs.writeFile(path.join(f.root, 'index.html'), 'current-main');
  const record = publicationRecord('fixed-main', f.selected, f.manifest), output = path.join(f.root, '.site');
  await composeSite(f.root, f.football, output, record);
  assert.equal(await fs.readFile(path.join(output, 'index.html'), 'utf8'), 'current-main');
  assert.equal((await read(path.join(output, 'live/data/status.json'))).version, 'latest-mlb');
  assert.equal((await read(path.join(output, 'football/data/manifest.json'))).runId, 10);
  assert.equal((await read(path.join(output, 'site-publication.json'))).sourceSha, 'fixed-main');
  await assert.rejects(fs.stat(path.join(output, 'football/data/games/old.json')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(output, '.football-publish')), { code: 'ENOENT' });
});

test('site composition publishes NBA card PNGs and metadata under their stable paths', async t => {
  const f = await fixture(t);
  const relative = 'preview/phase1/card', directory = path.join(f.root, relative);
  const cardFiles = ['nba-post-latest.png', 'nba-post-latest-2.png', 'nba-post-2026-12-03.png', 'nba-post-2026-12-03-2.png'];
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const metadata = { date: '2026-12-03', games: 17, fallback: false, files: cardFiles };
  await fs.mkdir(directory, { recursive: true });
  await Promise.all(cardFiles.map(file => fs.writeFile(path.join(directory, file), png)));
  await write(path.join(directory, 'nba-post-latest.json'), metadata);

  const output = path.join(f.root, '.site');
  await composeSite(f.root, f.football, output, publicationRecord('fixed-main', f.selected, f.manifest));
  const published = path.join(output, relative);
  for (const file of cardFiles) assert.deepEqual(await fs.readFile(path.join(published, file)), png);
  assert.deepEqual(await read(path.join(published, 'nba-post-latest.json')), metadata);
});

test('public verification covers the MLB version and every league/game, and rejects a mismatched game', async t => {
  const f = await fixture(t);
  await write(path.join(f.root, 'live/data/status.json'), { version: 2 });
  const record = publicationRecord('fixed-main', f.selected, f.manifest), output = path.join(f.root, '.site');
  await composeSite(f.root, f.football, output, record);
  const base = 'https://example.test/101', file = url => path.join(output, url.slice(base.length + 1));
  const getJson = url => read(file(url)), getText = url => fs.readFile(file(url), 'utf8');
  await verifyPublic(base, record, f.manifest, getJson, getText);
  await assert.rejects(verifyPublic(base, record, f.manifest, async url => {
    const data = await getJson(url);
    return url.endsWith('/1003.json') ? { ...data, target: { ...data.target, id: '9999' } } : data;
  }, getText), /1003.*身分或批次/);
});

test('a partial batch with a retained league validates, composes and verifies against its original version', async t => {
  const f = await fixture(t);
  const original = '2026-11-10T07:00:00.000Z';
  const manifest = { ...f.manifest, status: 'partial', leagues: { ...f.manifest.leagues,
    'eng.1': { ...f.manifest.leagues['eng.1'], generatedAt: original, runId: 9, retained: true, reason: '取數失敗' } } };
  await write(path.join(f.football, 'manifest.json'), manifest);
  for (const file of ['status.json', 'overview.json', 'run-report.json', 'games/1000.json']) {
    const target = path.join(f.football, file);
    await write(target, { ...await read(target), generatedAt: original, runId: 9 });
  }
  assert.deepEqual(await validateSnapshot(f.football, f.selected, repository, now), manifest);
  const record = publicationRecord('main', f.selected, manifest), output = path.join(f.root, '.site');
  await composeSite(f.root, f.football, output, record);
  const base = 'https://example.test';
  await verifyPublic(base, record, manifest, url => read(path.join(output, url.slice(base.length + 1))));
  const statusFile = path.join(f.football, 'status.json');
  await write(statusFile, { ...await read(statusFile), runId: 10 });
  await assert.rejects(validateSnapshot(f.football, f.selected, repository, now), /eng.1 批次狀態不一致/);
});

test('the data workflow has no Pages dependency and the one publisher retains the existing lock and environment', async () => {
  const football = await fs.readFile(new URL('../.github/workflows/football-data.yml', import.meta.url), 'utf8');
  const site = await fs.readFile(new URL('../.github/workflows/site-pages.yml', import.meta.url), 'utf8');
  assert.match(football, /group: football-data-producer-\$\{\{ github.ref \}\}/);
  assert.doesNotMatch(football, /site-pages-deploy|github-pages|deploy-pages|upload-pages-artifact|pages: write/);
  assert.match(football, /restore-football/);
  assert.match(football, /build-five-leagues\.mjs .*--previous \.football-build\/previous/);
  assert.match(football, /if: success\(\) && steps\.due\.outputs\.build == 'true'\n\s+uses: actions\/upload-artifact@v4\n\s+with:\n\s+name: football-current/);
  assert.doesNotMatch(football, /always\(\)|未回退舊快照/);
  assert.match(site, /workflows: \[live-data, football-data\]/);
  assert.match(site, /group: site-pages-deploy/);
  assert.match(site, /name: github-pages/);
  assert.equal((site.match(/uses: actions\/deploy-pages/g) || []).length, 1);
});
