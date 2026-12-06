// 一批重建五聯賽短期快照；英超保留原 data/ 路徑，其餘各有獨立資料目錄。
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LIVE_LEAGUE_IDS, LEAGUES } from './football-leagues.mjs';
import { leagueDir, readSnapshotFile, verifyLeagueSnapshot, verifySnapshotManifest } from './football-snapshot.mjs';

const arg = key => { const i = process.argv.indexOf(key); return i < 0 ? null : process.argv[i + 1]; };
const root = path.resolve(arg('--out') || '.football-build/data');
const previous = path.resolve(arg('--previous') || root);
const batchAt = new Date().toISOString();
const batchExpiresAt = new Date(Date.parse(batchAt) + 18 * 3600000).toISOString();
const runId = process.env.GITHUB_RUN_ID || null;
const triggerId = process.env.TRIGGER_ID || null;
const legacyEvent = process.env.EVENT_ID || null;
const legacyLeague = process.env.EVENT_LEAGUE || 'eng.1';
const rawMatches = process.env.TRIGGER_MATCHES_JSON || '[]';
const supplied = JSON.parse(rawMatches);
if (!Array.isArray(supplied)) throw new Error('TRIGGER_MATCHES_JSON 必須為陣列');
const triggerMatches = supplied.map(row => ({ league: String(row.league), id: String(row.id),
  windowMinutes: Number(row.windowMinutes ?? row.window) }));
if (legacyEvent) triggerMatches.push({ league: legacyLeague, id: String(legacyEvent), windowMinutes: null });
for (const row of triggerMatches) if (!LEAGUES[row.league] || !/^\d+$/.test(row.id)
  || (row.windowMinutes !== null && ![90, 30].includes(row.windowMinutes))) {
  throw new Error(`無效目標賽事 ${JSON.stringify(row)}`);
}
const distinctMatches = [...new Map(triggerMatches.map(row => [`${row.league}:${row.id}`, row])).values()];
const run = (script, args) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', errors = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { errors += chunk; });
  child.on('error', reject);
  child.on('close', code => code === 0 ? resolve(output.trim())
    : reject(new Error(`${path.basename(script)} exit ${code}: ${(errors || output).slice(-1200)}`)));
});
const writeJson = (file, value) => fs.writeFile(file, JSON.stringify(value) + '\n');

async function replaceOutput(staged, backup) {
  await fs.mkdir(path.dirname(root), { recursive: true });
  try { await fs.rename(root, backup); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await fs.rename(staged, root); }
  catch (error) {
    try { await fs.rename(backup, root); }
    catch (restoreError) { if (restoreError.code !== 'ENOENT') throw restoreError; }
    throw error;
  }
}

async function buildBatch(work) {
  const staged = path.join(work, 'data');
  const results = {};
  const expirations = [batchExpiresAt];
  let fresh = 0;
  for (const league of LIVE_LEAGUE_IDS) {
    const output = leagueDir(staged, league);
    const part = path.join(work, 'parts', league, 'data');
    const matched = distinctMatches.filter(row => row.league === league);
    let status, qa, build;
    try {
      const args = ['--league', league, '--out', part, '--at', batchAt];
      if (matched.length) args.push('--event', matched[0].id);
      if (process.env.ODDS_FILE) args.push('--odds-file', process.env.ODDS_FILE);
      build = JSON.parse(await run('football/scripts/build-football.mjs', args));
      qa = JSON.parse(await run('football/scripts/qa-football.mjs', [part]));
      status = await readSnapshotFile(part)('status.json');
      const missing = matched.filter(row => !status.gameIds.includes(row.id));
      if (missing.length) throw new Error(`觸發 ID 未進入 ${league} 單場快照：${missing.map(x => x.id).join(',')}`);
      status.triggerId = triggerId;
      status.triggerMatches = matched;
      await writeJson(path.join(part, 'status.json'), status);
    } catch (error) {
      const reason = String(error?.message || error).slice(0, 1500);
      console.error(JSON.stringify({ league, failed: reason }));
      const prior = leagueDir(previous, league);
      try {
        const manifest = await readSnapshotFile(previous)('manifest.json');
        const saved = await verifyLeagueSnapshot(league, manifest, readSnapshotFile(prior), Date.now());
        await fs.cp(prior, output, { recursive: true, filter: source =>
          league !== 'eng.1' || !['leagues', 'manifest.json', 'snapshot-source.json'].includes(path.relative(prior, source)) });
        results[league] = { ...manifest.leagues[league], retained: true, reason, runId: saved.runId, httpAttempts: 0 };
        expirations.push(saved.expiresAt);
      } catch (fallbackError) {
        results[league] = { status: 'failed', reason, fallbackError: fallbackError.message };
        console.error(JSON.stringify({ league, fallbackError: fallbackError.message }));
      }
      continue;
    }
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.rename(part, output);
    fresh++;
    results[league] = { status: status.status, gameIds: status.gameIds, gameCount: status.gameCount,
      generatedAt: status.generatedAt, sourceChecks: status.sourceChecks, httpAttempts: status.httpAttempts,
      durationMs: status.durationMs, sourceErrorCount: status.sourceErrors.length, qa };
    console.log(JSON.stringify({ league, build, qa }));
  }
  const rows = Object.values(results);
  const failed = fresh === 0 || rows.some(row => row.status === 'failed');
  const manifest = { status: failed ? 'failed' : rows.every(row => row.status === 'ok' && !row.retained) ? 'ok' : 'partial',
    generatedAt: batchAt, expiresAt: expirations.sort()[0], runId, triggerId, triggerMatches: distinctMatches, leagues: results,
    gameCount: rows.reduce((n, row) => n + (row.gameCount ?? 0), 0),
    httpAttempts: rows.reduce((n, row) => n + (row.httpAttempts ?? 0), 0),
    durationMs: Date.now() - Date.parse(batchAt) };
  console.log(JSON.stringify({ manifest }));
  if (failed) {
    process.exitCode = 1;
  } else {
    verifySnapshotManifest(manifest, Date.now());
    await writeJson(path.join(staged, 'manifest.json'), manifest);
    await replaceOutput(staged, path.join(work, 'previous-output'));
  }
}

const buildRoot = path.resolve('.football-build');
if (!root.startsWith(buildRoot + path.sep)) throw new Error('輸出目錄須位於 .football-build');
await fs.mkdir(buildRoot, { recursive: true });
const work = await fs.mkdtemp(path.join(buildRoot, 'batch-'));
const lock = `${root}.lock`;
let completed = false;
try {
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.mkdir(lock);
  try { await buildBatch(work); completed = true; }
  finally { await fs.rmdir(lock); }
} finally {
  // If the final rename and rollback both failed, leave the original directory available for recovery.
  const backup = path.join(work, 'previous-output');
  if (completed || !await fs.stat(backup).catch(() => null)) {
    await fs.rm(work, { recursive: true, force: true });
  }
}
