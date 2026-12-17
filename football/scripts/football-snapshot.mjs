import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { LIVE_LEAGUE_IDS } from './football-leagues.mjs';

export const leagueDir = (root, league) => league === 'eng.1' ? root : path.join(root, 'leagues', league);
export const leagueSnapshotFiles = ['status.json', 'overview.json', 'run-report.json'];
const available = status => ['ok', 'partial'].includes(status);

function verifyLeagueRow(manifest, league, row) {
  assert(available(row?.status), `${league} 缺少可用的聯賽快照`);
  assert(Array.isArray(row.gameIds) && row.gameIds.length === row.gameCount
    && (row.gameCount > 0 || row.status === 'ok')
    && row.gameIds.every(id => typeof id === 'string' && /^\d+$/.test(id))
    && new Set(row.gameIds).size === row.gameIds.length, `${league} 場次清單不一致`);
  if (row.retained) {
    assert(manifest.status === 'partial' && Date.parse(row.generatedAt) < Date.parse(manifest.generatedAt)
      && row.runId !== undefined && row.reason, `${league} 回退批次不一致`);
  } else {
    assert(row.generatedAt === manifest.generatedAt, `${league} 批次時間不一致`);
  }
}

export function verifySnapshotManifest(manifest, now) {
  assert(available(manifest.status), '足球 manifest 缺少可用快照');
  assert(Number.isFinite(Date.parse(manifest.generatedAt)) && Number.isFinite(Date.parse(manifest.expiresAt)),
    '足球快照缺少有效時間');
  assert(Date.parse(manifest.expiresAt) > now, '足球快照已逾期，等待下次獨立更新');
  const rows = manifest.leagues || {};
  assert(Object.keys(rows).length === LIVE_LEAGUE_IDS.length, '足球快照缺少聯賽狀態');
  for (const league of LIVE_LEAGUE_IDS) verifyLeagueRow(manifest, league, rows[league]);
  assert(LIVE_LEAGUE_IDS.some(league => !rows[league].retained), '足球快照缺少本批成功聯賽');
  assert(Object.values(rows).reduce((sum, row) => sum + row.gameCount, 0) === manifest.gameCount,
    '足球快照總場次不一致');
}

export async function verifyLeagueSnapshot(league, manifest, read, now) {
  const row = manifest.leagues?.[league];
  verifyLeagueRow(manifest, league, row);
  const runId = row.retained ? row.runId : manifest.runId;
  const [status, overview, report] = await Promise.all(leagueSnapshotFiles.map(read));
  assert(status.league === league && status.status === row.status && status.generatedAt === row.generatedAt
    && String(status.runId) === String(runId), `${league} 批次狀態不一致`);
  assert(Date.parse(status.expiresAt) > now, `${league} 聯賽快照已逾期`);
  assert(status.gameCount === row.gameCount, `${league} 狀態場次不一致`);
  assert.deepEqual(status.gameIds, row.gameIds, `${league} 狀態場次清單不一致`);
  assert(overview.generatedAt === row.generatedAt && report.generatedAt === row.generatedAt,
    `${league} 總覽或報告批次不一致`);
  assert.deepEqual(overview.games.map(game => game.id), row.gameIds, `${league} 總覽場次清單不一致`);
  await Promise.all(row.gameIds.map(async id => {
    const game = await read(`games/${id}.json`);
    assert(game.target?.id === id && game.target.league === league
      && game.generatedAt === row.generatedAt, `${league}/${id} 身分或批次不一致`);
    assert(Date.parse(game.expiresAt) > now, `${league}/${id} 單場快照已逾期`);
  }));
  return status;
}

export const readSnapshotFile = dir => async file => JSON.parse(await fs.readFile(path.join(dir, file), 'utf8'));
