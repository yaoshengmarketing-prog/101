import {mkdir, readFile, appendFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {phase1Requester} from './build-phase1.mjs';
import {day, espnStandings, espnStats} from './sports.mjs';
import {footballSeason} from './football-pregame.mjs';
import {footballCompetitions, footballScoreboard, recentFootballStart,
  repairFootballResults} from './football-scoreboard-history.mjs';
import {standingsStage} from './football-standings-history.mjs';
import {compareResults, resultFields, writeIntegrityStatus, writeJsonAtomic} from './match-integrity.mjs';

const directory = fileURLToPath(new URL('../data/',import.meta.url));
const hour = 3600000;
const source = 'ESPN 積分榜';
const domesticTeams = {'eng.1':20,'esp.1':20,'ita.1':20,'ger.1':18,'fra.1':18};
const labels = {played:'已賽',wins:'勝',draws:'和',losses:'負',pointsFor:'進球',pointsAgainst:'失球'};
const natural = value => Number.isInteger(value) && value >= 0;
const teamId = id => /^\d+$/.test(id ?? '') && Number(id) > 0;
const annotation = text => String(text).replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A');

export function integrityDue(checkedAt, now) {
  // 台北固定 UTC+8，14:00 台北 = 06:00 UTC。與已對帳的台北日期比較。
  return new Date(+now + 8 * hour).getUTCHours() >= 14 &&
    (!Number.isFinite(Date.parse(checkedAt)) || day(checkedAt) !== day(now));
}

function settledRows(archive, league) {
  return Object.entries(archive).filter(([key,row]) => key.startsWith(league.id + '/') &&
    row?.teams?.length === 2 && row.teams.every(teamId) && String(row.teams[0]) !== String(row.teams[1]) &&
    row.score?.length === 2 && row.score.every(natural) && standingsStage(league,row.stage))
    .map(([,row]) => ({teams:row.teams.map(String),score:row.score}));
}

function pendingTeams(games, now) {
  return new Set(games.filter(game => {
    if (game.status === 'live') return true;
    const start = Date.parse(game.start);
    const end = Date.parse(game.endedAt);
    // 沒有實際終場時間時，以開球後兩小時估計。已到開球時間但比分延遲也在此緩衝內。
    return ['final','scheduled'].includes(game.status) && start <= now &&
      now - (Number.isFinite(end) ? end : start + 2 * hour) < 3 * hour;
  }).flatMap(game => [game.home.id,game.away.id]));
}

export async function auditFootballCompetition({archive, league, now, year, request, log = console.log}) {
  const url = `${espnStats}/${league.api}/standings`;
  const result = await request(league.id + '.integrity','ESPN',url,JSON.parse,payload => {
    if (Number(payload.season?.year) !== year) throw new Error('積分榜球季不符');
    const table = espnStandings(payload,league).map(row =>
      ({...row,pointsFor:row.goalsFor,pointsAgainst:row.goalsAgainst}));
    if (table.length !== (league.teams ?? domesticTeams[league.id]) ||
      new Set(table.map(row => row.team.id)).size !== table.length || table.some(row =>
      !teamId(row.team.id) || !resultFields.every(field => natural(row[field])) ||
      row.wins + row.draws + row.losses !== row.played)) throw new Error('積分榜欄位不完整');
    return table;
  },undefined,1);
  const base = {source,backfilled:[],corrected:[]};
  if (!result.data) {
    return {...base,ok:null,teams:0,checked:0,missing:[],mismatches:[],reason:'積分榜未取得、球季不符或欄位不完整'};
  }

  const table = result.data;
  const teamIds = new Set(table.map(row => row.team.id));
  const seasonStart = Date.parse(`${year}-07-01T00:00:00+08:00`);
  const from = Math.max(recentFootballStart(now,7),seasonStart);
  const recent = await footballScoreboard(league,from,now,request,log);
  const applies = game => game.season === year && footballSeason(game.start) === year &&
    teamIds.has(game.home.id) && teamIds.has(game.away.id);
  const excluded = pendingTeams(recent.games.filter(applies),now);
  const compare = () => compareResults(settledRows(archive,league),table,excluded);
  const initial = compare();
  const older = initial.mismatches.length && seasonStart < from ?
    await footballScoreboard(league,seasonStart,from - 1,request,log) : {complete:true,games:[]};
  const changes = repairFootballResults(archive,league,[...older.games,...recent.games].filter(applies),log);
  const comparison = compare();
  const ok = !recent.complete || !comparison.checked ? null : comparison.mismatches.length === 0;
  return {source,...changes,...comparison,ok,initialMismatches:initial.mismatches,
    ...(!recent.complete ? {reason:'近期賽程未取得，無法確認剛完賽及進行中的球隊'} :
      !comparison.checked ? {reason:'本次全部球隊都在完賽緩衝內'} : {}),
    ...(!older.complete || !recent.complete ? {scanIncomplete:true} : {})};
}

function logCompetition(league, result, log) {
  const label = `${league.name}（${league.id}）`;
  const state = result.ok === null ? '無法對帳' : result.ok ? '一致' : '不符';
  log(`${result.ok === null ? '::warning::' : ''}${label} ${state}，比對 ${result.checked}/${result.teams} 隊，` +
    `補 ${result.backfilled.length} 場，差異 ${result.mismatches.length} 欄${result.reason ? '，' + result.reason : ''}`);
  if (result.ok === false) for (const {team,field,ours,theirs} of result.mismatches) {
    log('::error::' + annotation(`${label} ${team} ${labels[field]}，我方 ${ours}、對方 ${theirs}`));
  }
}

export async function checkFootballIntegrity({dataDir = directory, now = new Date(), fetcher = fetch,
  scheduled = false, force = false, dryRun = false, log = console.log, interval = 300} = {}) {
  const status = JSON.parse(await readFile(join(dataDir,'status.json'),'utf8'));
  const last = status.integrity?.football?.checkedAt;
  if (scheduled && !force && !integrityDue(last,now)) {
    log(Number.isFinite(Date.parse(last)) && day(last) === day(now) ? '今天已對帳' : '台北時間未到 14:00，略過足球對帳');
    return null;
  }
  const checkedAt = now.toISOString();
  const year = footballSeason(now);
  const file = join(dataDir,'football-history',year + '.json');
  const original = await readFile(file,'utf8').then(JSON.parse,error => {
    if (error.code !== 'ENOENT') throw error;
    return {};
  });
  const archive = structuredClone(original);
  const requests = [];
  const request = phase1Requester(fetcher,checkedAt,requests,interval);
  const competitions = Object.fromEntries(await Promise.all(footballCompetitions.map(async league => {
    const result = await auditFootballCompetition({archive,league,now,year,request,log});
    logCompetition(league,result,log);
    return [league.id,result];
  })));
  const results = Object.values(competitions);
  const ok = results.some(row => row.ok === false) ? false : results.every(row => row.ok === true) ? true : null;
  const result = {checkedAt,ok,competitions};
  if (!dryRun) {
    if (!isDeepStrictEqual(original,archive)) {
      await mkdir(dirname(file),{recursive:true});
      await writeJsonAtomic(file,archive,2);
    }
    await writeIntegrityStatus(dataDir,'football',result);
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkFootballIntegrity({
    dataDir:process.env.PHASE1_DATA_DIR,
    scheduled:process.argv.includes('--scheduled'),
    force:process.argv.includes('--force') || process.env.INTEGRITY_FORCE === 'true',
    dryRun:process.argv.includes('--dry-run'),
  });
  if (process.argv.includes('--json') && result) console.log(JSON.stringify(result,null,2));
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT,`result=${result ? String(result.ok) : 'skipped'}\n`);
  }
  if (result?.ok === false) process.exitCode = 1;
}
