import {appendFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {phase1Requester} from './build-phase1.mjs';
import {nflTeamKey} from './sports.mjs';
import {sweepHockeyHistory} from './hockey-history.mjs';
import {repairNbaTipoff, tipoffScore} from './nba-tipoff.mjs';
import {leagueScoreboard, readResultFile, resultLeagues, saveNflResults} from './league-scoreboard-history.mjs';
import {leagueResultFields, loadResultStandings} from './league-integrity-standings.mjs';
import {compareResultTotals, integrityDue, pendingResultTeams, recentResultStart, resultTotals,
  writeIntegrityStatus, writeJsonAtomic} from './match-integrity.mjs';

const directory = fileURLToPath(new URL('../data/',import.meta.url));
const hour = 3600000;
const duration = {nba:3 * hour,nfl:3.5 * hour,nhl:3 * hour};
const sources = {nba:'ESPN 積分榜、CBS Sports、Basketball Reference',nfl:'ESPN 積分榜、365scores',
  nhl:'ESPN 積分榜、NHL 官方'};
const labels = {played:'已賽',wins:'勝',draws:'和',losses:'負',overtimeLosses:'加時或點球負',
  shootoutLosses:'點球負',pointsFor:'得分',pointsAgainst:'失分'};
const archiveFile = (id,season) => id === 'nhl' ? 'hockey-history.json' : `${id === 'nba' ? 'nba-tipoff' : 'nfl-history'}/${season}.json`;
const annotation = text => String(text).replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A');
const toRow = (teams,score,finish) => ({teams,score,finish});
const noScan = {complete:true,games:[]};
const noRepairs = {backfilled:[],corrected:[]};

function settledRows(archive,id,season) {
  if (id === 'nba') return Object.values(archive?.games ?? {}).map(game => toRow(game.teams,tipoffScore(game)));
  if (id === 'nhl') return archive?.seasonStart?.startsWith(String(season)) ?
    archive.games.filter(game => game.stage === 2).map(game => toRow(game.teams,game.score,game.finish)) : [];
  return Object.values(archive ?? {}).map(game => toRow(game.teams.map(team => nflTeamKey(undefined,team)),game.score));
}

function compare(archive, id, standings, pending) {
  const totals = resultTotals(settledRows(archive,id,standings.season),standings.rows);
  const byDifference = new Map();
  const missingByTeam = new Map();
  for (const {rows,fields,source} of standings.references) {
    const {mismatches,missing} = compareResultTotals(totals,rows,pending,fields);
    for (const row of mismatches) {
      const key = JSON.stringify([row.teamId,row.field,row.ours,row.theirs]);
      if (byDifference.has(key)) byDifference.get(key).sources.push(source);
      else byDifference.set(key,{...row,sources:[source]});
    }
    for (const row of missing) {
      if ((missingByTeam.get(row.teamId)?.games ?? 0) < row.games) missingByTeam.set(row.teamId,row);
    }
  }
  const teams = standings.rows.length, checked = standings.rows.filter(({team}) => !pending.has(team.id)).length;
  return {teams,checked,deferred:teams-checked,fieldsChecked:checked*leagueResultFields[id].length,
    missing:[...missingByTeam.values()],mismatches:[...byDifference.values()]};
}

function unavailable(id, reason) {
  return {source:sources[id],...noRepairs,ok:null,teams:0,checked:0,deferred:0,fieldsChecked:0,
    missing:[],mismatches:[],reason};
}

export async function auditLeagueIntegrity({dataDir, league, now, request, dryRun = false, log = console.log}) {
  const {id} = league, recentFrom = recentResultStart(now);
  const [standings,recent] = await Promise.all([
    loadResultStandings(league,now,request),
    leagueScoreboard(league,recentFrom,now,request,log)
  ]);
  if (!standings) return unavailable(id,'積分榜未取得、球季不符或欄位不完整');

  const {season,from,end} = standings;
  const file = join(dataDir,archiveFile(id,season));
  const original = await readResultFile(file);
  const applies = game => game.season === season && (id !== 'nhl' || game.stage === 2);
  const recentGames = recent.games.filter(applies);
  const pending = pendingResultTeams(recentGames,now,duration[id]);
  const initial = compare(original,id,standings,pending);
  const older = initial.mismatches.length && from < recentFrom ?
    await leagueScoreboard(league,from,Math.min(recentFrom - 1,end),request,log) : noScan;
  const games = [...older.games.filter(applies),...recentGames];
  let archive = original, changes = noRepairs, repairIncomplete = false;
  if (id === 'nba') {
    const repaired = await repairNbaTipoff({dataDir,games,request,stamp:now.toISOString(),limit:24,dryRun,
      onArchive:(value,changed) => { archive = value; changes = changed; }});
    repairIncomplete = repaired.failed.length > 0;
    if (repairIncomplete) log('::warning::NBA 部分完賽摘要未取得或與比分板不符：' +
      repaired.failed.map(([game,error]) => `${game} ${error}`).join('、'));
  } else if (id === 'nfl') {
    const repaired = await saveNflResults(dataDir,season,games.filter(game => game.status === 'final'),{dryRun});
    ({archive,...changes} = repaired);
  } else {
    const repaired = await sweepHockeyHistory(original,games,request,log,{season,rescanFrom:recentFrom});
    const {history,complete,...hockeyChanges} = repaired;
    archive = history;
    changes = hockeyChanges;
    repairIncomplete = !complete;
    if (!dryRun && archive && !isDeepStrictEqual(original,archive)) await writeJsonAtomic(file,archive,2);
  }

  const comparison = compare(archive,id,standings,pending);
  const reason = !recent.complete ? '近期賽程未取得，無法確認剛完賽及進行中的球隊' :
    !comparison.checked ? '本次全部球隊都在完賽緩衝內' : null;
  const referenceLag = standings.referenceLag?.filter(row => !pending.has(row.teamId));
  return {source:sources[id],season,...changes,...comparison,ok:reason ? null : comparison.mismatches.length === 0,
    initialMismatches:initial.mismatches,...(reason ? {reason} : {}),
    ...(referenceLag?.length ? {referenceLag} : {}),
    ...(!older.complete || !recent.complete || repairIncomplete ? {scanIncomplete:true} : {})};
}

function logResult(id,result,log) {
  const {ok,checked,teams,fieldsChecked,backfilled,corrected,mismatches,reason,referenceLag} = result;
  const label = id.toUpperCase(), state = ok === null ? '無法對帳' : ok ? '一致' : '不符';
  log(`${ok === null ? '::warning::' : ''}${label} ${state}，比對 ${checked}/${teams} 隊、${fieldsChecked} 欄，` +
    `補 ${backfilled.length} 場、更正 ${corrected.length} 場、差異 ${mismatches.length} 欄${reason ? '，' + reason : ''}`);
  if (referenceLag?.length) log(`::warning::NBA Basketball Reference 有 ${referenceLag.length} 隊缺資料或場數不同，這些隊伍得失分使用 ESPN 總分對帳`);
  if (ok === false) for (const {team,field,ours,theirs,sources} of mismatches) {
    const name = id === 'nhl' && field === 'pointsFor' ? '進球' :
      id === 'nhl' && field === 'pointsAgainst' ? '失球' : labels[field];
    log('::error::' + annotation(`${label} ${team} ${name}，我方 ${ours}、${sources.join('／')} ${theirs}`));
  }
}

export async function checkLeagueIntegrities({dataDir = directory, now = new Date(), fetcher = fetch,
  scheduled = false, force = false, dryRun = false, log = console.log, interval = 300} = {}) {
  const status = await readResultFile(join(dataDir,'status.json'));
  const checkedAt = now.toISOString(), requests = [];
  const request = phase1Requester(fetcher,checkedAt,requests,interval);
  const results = Object.fromEntries(await Promise.all(Object.values(resultLeagues).map(async league => {
    const {id} = league;
    if (scheduled && !force && !integrityDue(status?.integrity?.[id]?.checkedAt,now)) {
      log(id.toUpperCase() + ' 今天已對帳或台北時間未到 14:00');
      return [id,null];
    }
    const result = await auditLeagueIntegrity({dataDir,league,now,request,dryRun,log}).catch(error =>
      unavailable(id,error.message));
    for (const row of requests.filter(row => row.item.startsWith(id + '.integrity.') && row.status !== 'ok')) {
      log('::warning::' + annotation(`${id.toUpperCase()} ${row.source} 積分榜：${row.error ?? '沒有資料'}`));
    }
    logResult(id,result,log);
    return [id,{checkedAt,ok:result.ok,competitions:{[id]:result}}];
  })));
  if (!dryRun) for (const [id,result] of Object.entries(results)) {
    if (result) await writeIntegrityStatus(dataDir,id,result);
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = await checkLeagueIntegrities({
    dataDir:process.env.PHASE1_DATA_DIR,
    scheduled:process.argv.includes('--scheduled'),
    force:process.argv.includes('--force') || process.env.INTEGRITY_FORCE === 'true',
    dryRun:process.argv.includes('--dry-run')
  });
  if (process.argv.includes('--json')) console.log(JSON.stringify(results,null,2));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT,Object.entries(results)
    .map(([id,result]) => `${id}=${result ? String(result.ok) : 'skipped'}\n`).join(''));
  if (Object.values(results).some(result => result?.ok === false)) process.exitCode = 1;
}
