import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { LIVE_LEAGUE_IDS } from '../football/scripts/football-leagues.mjs';
import { leagueDir, leagueSnapshotFiles, readSnapshotFile, verifyLeagueSnapshot, verifySnapshotManifest } from '../football/scripts/football-snapshot.mjs';

const PRODUCER = '.github/workflows/football-data.yml';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const json = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const writeJson = async (file, value) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(value) + '\n'); };
const assert = (condition, message) => { if (!condition) throw new Error(message); };

export function trustedProducer(run, repository) {
  return run?.path === PRODUCER
    && run.head_branch === 'main' && run.repository?.full_name === repository
    && run.head_repository?.full_name === repository && run.status === 'completed'
    && run.conclusion === 'success';
}

// Completion events are wake-ups. Only a usable artifact from a successful producer may replace live data.
export async function selectArtifact(artifacts, getRun, repository, accept = async () => true) {
  const candidates = artifacts.filter(a => a.name === 'football-current' && !a.expired
    && a.workflow_run?.head_branch === 'main').sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  for (const artifact of candidates) {
    const run = await getRun(artifact.workflow_run.id);
    if (!trustedProducer(run, repository) || String(run.id) !== String(artifact.workflow_run.id)
      || artifact.workflow_run.head_sha !== run.head_sha) continue;
    const selection = { artifact, run };
    if (await accept(selection)) return selection;
  }
  return null;
}

export async function validateSnapshot(root, selection, repository, now = Date.now()) {
  const manifest = await json(path.join(root, 'manifest.json'));
  verifySnapshotManifest(manifest, now);
  if (selection) {
    assert(String(manifest.runId) === String(selection.run.id), '足球快照與來源 run ID 不一致');
    let provenance;
    try { provenance = await json(path.join(root, 'snapshot-source.json')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (provenance) {
      assert(provenance.repository === repository && provenance.workflow === PRODUCER
        && provenance.branch === 'main' && provenance.sourceSha === selection.run.head_sha
        && String(provenance.runId) === String(selection.run.id)
        && Number(provenance.runAttempt) === Number(selection.run.run_attempt), '足球快照來源版本不一致');
    }
  }
  for (const league of LIVE_LEAGUE_IDS) {
    await verifyLeagueSnapshot(league, manifest, readSnapshotFile(leagueDir(root, league)), now);
  }
  return manifest;
}

export function publicationRecord(sourceSha, selection, manifest, previousFootball = null) {
  const footballWatermark = manifest.generatedAt;
  const prior = String(previousFootball?.runId) === String(manifest.runId)
    && previousFootball?.generatedAt === manifest.generatedAt ? previousFootball : null;
  const identity = { sourceSha, footballWatermark, football: { artifactId: selection?.artifact.id ?? prior?.artifactId ?? null,
    artifactDigest: selection?.artifact.digest ?? prior?.artifactDigest ?? null, runId: selection?.run.id ?? prior?.runId ?? manifest.runId,
    runAttempt: selection?.run.run_attempt ?? prior?.runAttempt ?? null, sourceSha: selection?.run.head_sha ?? prior?.sourceSha ?? null,
    status: manifest.status, generatedAt: manifest.generatedAt, expiresAt: manifest.expiresAt,
    unavailableReason: null } };
  return { schemaVersion: 1, ...identity, publicationKey: sha256(JSON.stringify(identity)) };
}

export function assertNotOlder(manifest, publishedAt) {
  if (Number.isFinite(Date.parse(publishedAt))) {
    assert(Date.parse(manifest.generatedAt) >= Date.parse(publishedAt), '拒絕以較舊足球快照覆蓋已公開批次');
  }
}

export async function prepareFootball({ published = {}, select, loadPublic, now = Date.now() }) {
  const { record, manifest: publicManifest } = published;
  // Older publishers gave failed runs a watermark too. Only usable batches establish a publication floor.
  let publicAt;
  try {
    verifySnapshotManifest(publicManifest || {}, -Infinity);
    publicAt = publicManifest.generatedAt;
  } catch {}
  const recordedAt = ['ok', 'partial'].includes(record?.football?.status) && (!publicManifest || publicAt)
    ? record.football.generatedAt : null;
  const publishedAt = [
    recordedAt, publicAt
  ].filter(value => Number.isFinite(Date.parse(value))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  let artifactError;
  try {
    const selected = await select(publishedAt);
    assert(selected, '足球短期快照本次未取得');
    return selected;
  } catch (error) {
    artifactError = error.message;
  }
  try {
    verifySnapshotManifest(publicManifest || {}, now);
    assertNotOlder(publicManifest, publishedAt);
    const manifest = await loadPublic(publicManifest);
    return { selection: null, manifest, fallbackReason: artifactError };
  } catch (error) {
    throw new Error(`沒有可發布的足球快照，保留已發布網站。Artifact：${artifactError}。公開資料：${error.message}`);
  }
}

export async function loadPublicSnapshot(base, root, manifest, getText, now = Date.now()) {
  verifySnapshotManifest(manifest, now);
  await fs.rm(root, { recursive: true, force: true });
  const footballBase = `${base}/football/data`;
  for (const league of LIVE_LEAGUE_IDS) {
    const relative = league === 'eng.1' ? '' : `leagues/${league}/`;
    const files = [...leagueSnapshotFiles, ...manifest.leagues[league].gameIds.map(id => `games/${id}.json`)];
    await fs.mkdir(path.join(leagueDir(root, league), 'games'), { recursive: true });
    await Promise.all(files.map(async name => {
      const data = await getText(`${footballBase}/${relative}${name}`);
      await fs.writeFile(path.join(leagueDir(root, league), name), data);
    }));
  }
  try {
    const provenance = await getText(`${footballBase}/snapshot-source.json`);
    await fs.writeFile(path.join(root, 'snapshot-source.json'), provenance);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  // Confirm the public version stayed fixed while individual files were being read.
  const current = JSON.parse(await getText(`${footballBase}/manifest.json`));
  assert(sha256(JSON.stringify(current)) === sha256(JSON.stringify(manifest)), '公開足球批次在回退下載期間已變更');
  await writeJson(path.join(root, 'manifest.json'), manifest);
  return validateSnapshot(root, null, null, now);
}

export async function readPublishedState(base, getJson) {
  const optional = async url => {
    try { return await getJson(url); }
    catch (error) {
      if (error.status === 404) return undefined;
      throw new Error(`無法確認已公開版本，暫停本次發布：${error.message}`);
    }
  };
  const [record, manifest] = await Promise.all([
    optional(`${base}/site-publication.json`), optional(`${base}/football/data/manifest.json`)
  ]);
  return { record, manifest };
}

export async function composeSite(root, footballRoot, output, record) {
  await fs.rm(output, { recursive: true, force: true });
  await fs.mkdir(output, { recursive: true });
  const excluded = new Set(['.git', '.github', '.site', '.backup-site', '.site-publication', '.football-publish', '.football-build', '_baseline', 'backup-upload.zip']);
  for (const entry of await fs.readdir(root)) {
    if (excluded.has(entry)) continue;
    await fs.cp(path.join(root, entry), path.join(output, entry), { recursive: true,
      filter: source => path.relative(root, source).split(path.sep).join('/') !== 'football/data' });
  }
  await fs.mkdir(path.join(output, 'football'), { recursive: true });
  await fs.cp(footballRoot, path.join(output, 'football', 'data'), { recursive: true });
  try { record.liveStatusSha256 = sha256(await fs.readFile(path.join(output, 'live/data/status.json'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await writeJson(path.join(output, 'site-publication.json'), record);
  await fs.writeFile(path.join(output, '.nojekyll'), '');
}

export async function verifyPublic(base, expected, manifest, getJson, getText) {
  const live = await getJson(`${base}/site-publication.json`);
  assert(live.publicationKey === expected.publicationKey, '公開全站來源版本尚未一致');
  if (expected.liveStatusSha256) assert(sha256(await getText(`${base}/live/data/status.json`)) === expected.liveStatusSha256, '公開 MLB 狀態版本不一致');
  const footballBase = `${base}/football/data`, actual = await getJson(`${footballBase}/manifest.json`);
  assert(actual.status === manifest.status && actual.generatedAt === manifest.generatedAt
    && actual.expiresAt === manifest.expiresAt && String(actual.runId) === String(manifest.runId), '公開足球批次不一致');
  assert(sha256(JSON.stringify(actual.leagues)) === sha256(JSON.stringify(manifest.leagues)), '公開足球聯賽版本不一致');
  for (const league of LIVE_LEAGUE_IDS) {
    const dir = league === 'eng.1' ? footballBase : `${footballBase}/leagues/${league}`;
    await verifyLeagueSnapshot(league, actual, file => getJson(`${dir}/${file}`), -Infinity);
  }
}

async function githubJson(route, repository, token) {
  const response = await fetch(`https://api.github.com/repos/${repository}/${route}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(30000) });
  assert(response.ok, `GitHub ${route.split('?')[0]} HTTP ${response.status}`);
  return response.json();
}

async function currentArtifact(repository, token, accept) {
  const artifacts = [];
  for (let page = 1; ; page++) {
    const result = await githubJson(`actions/artifacts?name=football-current&per_page=100&page=${page}`, repository, token);
    artifacts.push(...result.artifacts);
    if (result.artifacts.length < 100 || artifacts.length >= result.total_count) break;
  }
  return selectArtifact(artifacts, id => githubJson(`actions/runs/${id}`, repository, token), repository, accept);
}

async function downloadArtifact(selection, root, work, repository, token) {
  await fs.mkdir(work, { recursive: true });
  const zip = path.join(work, 'football.zip');
  const data = execFileSync('gh', ['api', `repos/${repository}/actions/artifacts/${selection.artifact.id}/zip`], {
    env: { ...process.env, GH_TOKEN: token }, maxBuffer: 100 * 1024 * 1024 });
  if (selection.artifact.digest) assert(selection.artifact.digest === `sha256:${sha256(data)}`, '足球 artifact digest 不一致');
  await fs.writeFile(zip, data);
  const entries = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n');
  assert(entries.every(name => !path.posix.isAbsolute(name) && !name.split('/').includes('..')), '足球 artifact 路徑無效');
  await fs.rm(root, { recursive: true, force: true }); await fs.mkdir(root, { recursive: true });
  execFileSync('unzip', ['-q', '-o', zip, '-d', root]);
}

const publicFetch = async (url, text = false) => {
  const nonce = `${process.env.GITHUB_RUN_ID || 'local'}-${process.env.GITHUB_RUN_ATTEMPT || 1}`;
  const response = await fetch(`${url}?publication=${nonce}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    const error = new Error(`公開回查 HTTP ${response.status}: ${url}`);
    error.status = response.status;
    throw error;
  }
  return text ? response.text() : response.json();
};

async function main() {
  const root = process.cwd(), repository = process.env.GITHUB_REPOSITORY;
  assert(/^[\w.-]+\/[\w.-]+$/.test(repository || ''), '缺少有效 GITHUB_REPOSITORY');
  const base = process.env.SITE_PUBLICATION_BASE_URL || `https://${repository.split('/')[0]}.github.io/${repository.split('/')[1]}`;
  const output = path.join(root, '.site'), footballRoot = path.join(root, '.football-publish');
  const command = process.argv[2];
  if (command === 'prepare' || command === 'restore-football') {
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    assert(token, '缺少 Actions 讀取權限');
    const destination = command === 'prepare' ? footballRoot : path.join(root, '.football-build/previous');
    // Check the public watermark before Pages publishes. The producer may still use an artifact during a public read outage.
    const published = await readPublishedState(base, publicFetch).catch(error => {
      if (command === 'prepare') throw error;
      console.warn(error.message);
      return {};
    });
    const previous = published.record;
    const workRoot = path.join(root, '.site-publication');
    await fs.mkdir(workRoot, { recursive: true });
    const work = await fs.mkdtemp(path.join(workRoot, 'football-'));
    const staged = path.join(work, 'data');
    let prepared;
    try {
      prepared = await prepareFootball({
        published,
        select: async floor => {
          let manifest;
          const selection = await currentArtifact(repository, token, async selected => {
            try {
              await downloadArtifact(selected, staged, work, repository, token);
              const candidate = await validateSnapshot(staged, selected, repository);
              assertNotOlder(candidate, floor);
              manifest = candidate;
              return true;
            } catch (error) {
              console.warn(`略過足球 artifact ${selected.artifact.id}：${error.message}`);
              return false;
            }
          });
          return selection && { selection, manifest };
        },
        loadPublic: manifest => loadPublicSnapshot(base, staged, manifest, url => publicFetch(url, true))
      });
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.rm(destination, { recursive: true, force: true });
      await fs.rename(staged, destination);
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
    const { selection, manifest, fallbackReason } = prepared;
    if (fallbackReason) console.warn(`沿用已公開足球快照：${fallbackReason}`);
    if (command === 'restore-football') {
      console.log(JSON.stringify({ restoredFootballRunId: manifest.runId, gameCount: manifest.gameCount }));
      return;
    }
    const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const record = publicationRecord(sourceSha, selection, manifest, previous?.football);
    record.publisherRunId = process.env.GITHUB_RUN_ID;
    record.publisherRunAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
    await composeSite(root, footballRoot, output, record);
    const publish = previous?.publicationKey !== record.publicationKey;
    if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `publish=${publish}\n`);
    console.log(JSON.stringify({ publish, ...record }));
  } else if (process.argv[2] === 'verify') {
    const expected = await json(path.join(output, 'site-publication.json'));
    const manifest = await json(path.join(output, 'football/data/manifest.json'));
    for (let attempt = 0; attempt < 20; attempt++) {
      try { await verifyPublic(base, expected, manifest, publicFetch, url => publicFetch(url, true)); console.log(JSON.stringify({ verified: true, ...expected })); return; }
      catch (error) { if (attempt === 19) throw error; console.log(`公開回查重試 ${attempt + 1}: ${error.message}`); await new Promise(resolve => setTimeout(resolve, 15000)); }
    }
  } else throw new Error('使用 prepare、verify 或 restore-football');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
