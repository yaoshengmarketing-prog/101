#!/usr/bin/env node
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cornerDataDir, cornerLeagues, cornerSeason, cornerPair, sameCornerGame, cornerWindow, cornerCoverage,
  completedCornerGames, readCornerJson, readCornerArchive, writeCornerJson, writeCornerStatus,
  cornerRequester, fetchCornerSummary, storeCornerMatch, applyVerifiedCornerCorrection} from './football-corners.mjs';

export async function updateFootballCorners({dataDir = cornerDataDir, now = new Date(), season = cornerSeason(now),
  backfill = false, limit = backfill ? 150 : 24, league, log = console.log, network = {}} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || (!backfill && limit > 24)) throw new Error('角球批次上限無效');
  if (league && !cornerLeagues.has(league)) throw new Error('未支援的足球聯賽');
  const [history, archive, status] = await Promise.all([
    completedCornerGames(dataDir,season,now,backfill),
    readCornerArchive(dataDir,'football-corners',season),
    readCornerJson(dataDir,'status.json'),
  ]);
  const prior = status?.footballCorners;
  const source = cornerRequester({...network,prior:prior?.sourceStatus?.espn});
  const previousFailures = prior?.collection?.failures ?? {};
  const failures = Object.fromEntries(Object.entries(previousFailures).filter(([key]) => history[key]));
  const recentStart = cornerWindow(now);
  const rows = Object.entries(history).filter(([key]) => !league || key.startsWith(league + '/'))
    .sort(([a,first],[b,second]) => Date.parse(second.start) - Date.parse(first.start) || a.localeCompare(b));
  const [missing, saved] = [[],[]];
  let changed = 0;
  for (const [key,row] of rows) {
    const priorMatch = archive.matches[key];
    const match = applyVerifiedCornerCorrection(key,row,priorMatch);
    if (match !== priorMatch && storeCornerMatch(archive,key,match)) changed++;
    if (!sameCornerGame(row,match) || !cornerPair(match.full)) missing.push(key);
    else if (Date.parse(row.start) >= recentStart) saved.push(key);
  }
  // 讓尚未嘗試的缺漏優先，無法確認的場次可在下一批繼續核對。
  missing.sort((a,b) => (Date.parse(failures[a]?.at) || 0) - (Date.parse(failures[b]?.at) || 0));
  const cursorAt = saved.indexOf(prior?.collection?.recheckAfter);
  const rotation = [...saved.slice(cursorAt + 1),...saved.slice(0,cursorAt + 1)];
  const missingKeys = new Set(missing);
  let recheckAfter = prior?.collection?.recheckAfter ?? null;
  for (const key of [...missing,...(backfill ? [] : rotation)].slice(0,limit)) {
    const before = source.requests;
    const result = await fetchCornerSummary(source,key,history[key],season);
    if (before === source.requests) break;
    if (!missingKeys.has(key)) recheckAfter = key;
    if (result.match && storeCornerMatch(archive,key,result.match)) changed++;
    const reason = result.reason ?? result.match?.reason;
    if (reason) {
      failures[key] = {at:now.toISOString(),reason};
      log(`::warning::足球角球 ${key} ${reason}`);
    } else delete failures[key];
    if (source.state.stopped) break;
  }
  if (changed) await writeCornerJson(dataDir,['football-corners',season + '.json'],archive);
  const totals = cornerCoverage(history,archive);
  await writeCornerStatus(dataDir,{...totals,collection:{recheckAfter,failures,requests:source.requests}},'espn',source.state);
  log(`足球角球 ${totals.stored}／${totals.expected} 場，半場 ${totals.halfAvailable} 場，本批查詢 ${source.requests} 場，更新 ${changed} 場`);
  return {changed,requests:source.requests,stopped:source.state.stopped,...totals};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = name => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(name + ' 缺少參數');
    return args[i + 1];
  };
  await updateFootballCorners({dataDir:process.env.PHASE1_DATA_DIR,backfill:args.includes('--backfill'),
    limit:option('--limit') === undefined ? undefined : Number(option('--limit')),league:option('--league')});
}
