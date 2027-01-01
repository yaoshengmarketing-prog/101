#!/usr/bin/env node
import {appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {day} from './sports.mjs';
import {integrityDue} from './match-integrity.mjs';
import {footballCsv, footballSources} from './football-pregame-sources.mjs';
import {cornerDataDir, cornerLeagues, cornerSeason, cornerPair, sameCornerGame, cornerWindow, cornerCoverage,
  completedCornerGames, readCornerJson, readCornerArchive, writeCornerJson, writeCornerStatus,
  cornerRequester, fetchCornerSummary, storeCornerMatch, applyVerifiedCornerCorrection} from './football-corners.mjs';

const london = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'});
const csvKey = (start,teams,score) => [london.format(new Date(start)),...teams,...score].join('/');
const time = Date.parse;
const same = (a,b) => cornerPair(a) && cornerPair(b) && a.every((value,i) => value === b[i]);
const csvUrl = (season,division) =>
  `https://www.football-data.co.uk/mmz4281/${String(season).slice(-2)}${String(season + 1).slice(-2)}/${division}.csv`;

export function csvCornerIndex(text, division) {
  const rows = footballCsv(text,division,{includeCorners:true});
  if (!rows) throw new Error('足球賽果缺少主客角球欄');
  const grouped = Map.groupBy(rows.filter(row => cornerPair(row.corners)),row =>
    csvKey(row.start,[row.homeId,row.awayId],[row.homeGoals,row.awayGoals]));
  return Object.fromEntries([...grouped].flatMap(([key,matches]) => matches.length === 1 ? [[key,matches[0].corners]] : []));
}

export function classifyCornerDifference(ours, theirs, awards = [], commentary = null) {
  const differences = cornerPair(ours) && cornerPair(theirs) ? ours.map((value,i) => value - theirs[i]) : [];
  const side = differences.indexOf(1);
  // 逐球事件數與賽果表一致、只有摘要統計多算的，視為已知口徑差。
  if (side >= 0 && differences[1 - side] === 0 && same(commentary,theirs)) return 'known-award-vs-taken';
  return side >= 0 && differences[1 - side] === 0 && awards.includes(side) ? 'known-award-vs-taken' : 'unexplained';
}

function weakEvidence(match) {
  if (match?.extended) return [match.wonCorners,match.commentaryFull];
  return [match?.full,match?.commentaryFull ?? (match?.half ? match.full : null)];
}

export async function checkFootballCorners({dataDir = cornerDataDir, now = new Date(), season = cornerSeason(now),
  scheduled = false, force = false, log = console.log, network = {}} = {}) {
  const status = await readCornerJson(dataDir,'status.json');
  const old = status?.footballCorners;
  const prior = old?.audit;
  if (scheduled && !force && !integrityDue(prior?.attemptedAt ?? prior?.checkedAt,now)) return null;
  const checkedAt = now.toISOString(), date = day(now), from = cornerWindow(now);
  const [history,archive] = await Promise.all([
    completedCornerGames(dataDir,season,now),readCornerArchive(dataDir,'football-corners',season),
  ]);
  const cache = prior?.csvCache?.date === date && prior.csvCache.season === season ?
    prior.csvCache : {date,season,files:{}};
  const csvSource = cornerRequester({...network,prior:{...old?.sourceStatus?.csv,...(cache.stopped ? {stopped:cache.stopped} : {})}});
  const espnSource = cornerRequester({...network,prior:old?.sourceStatus?.espn});
  let complete = true, changed = false;
  const perLeague = {}, mismatches = [], pending = [];
  const known = new Map((prior?.mismatches ?? []).filter(row => row.reason === 'known-award-vs-taken')
    .map(row => [row.key,row]));
  for (const [league,config] of cornerLeagues) {
    const division = footballSources[league]?.[0];
    const count = {strength:division ? 'strong' : 'weak',checked:0,matched:0,mismatched:0,weak:0,unverifiable:0,known:0,unexplained:0,
      recent:{checked:0,matched:0,mismatched:0,unverifiable:0}};
    perLeague[league] = count;
    if (division && !Object.hasOwn(cache.files,division) && !cache.stopped && !csvSource.state.stopped) {
      const response = await csvSource.request(csvUrl(season,division),body => csvCornerIndex(body,division));
      if (response.reason !== 'budget') cache.files[division] = response.data ?? null;
      if (csvSource.state.stopped) cache.stopped = csvSource.state.stopped;
      if (!response.data) log(`::warning::${config.name}角球對帳來源未取得（${response.reason}）`);
    }
    const index = cache.files[division];
    if (division && !index) complete = false;
    const entries = Object.entries(history).filter(([key]) => key.startsWith(league + '/'))
      .sort(([,a],[,b]) => time(b.start) - time(a.start));
    for (const [key,row] of entries) {
      const recent = time(row.start) >= from;
      const tick = field => {
        count[field]++;
        if (recent && Object.hasOwn(count.recent,field)) count.recent[field]++;
      };
      const csv = division && index?.[csvKey(row.start,row.teams,row.score)];
      let match = sameCornerGame(row,archive.matches[key]) ? archive.matches[key] : null;
      const corrected = applyVerifiedCornerCorrection(key,row,match);
      if (corrected !== match && storeCornerMatch(archive,key,corrected)) {
        changed = true;
        match = corrected;
      }
      let [ours,theirs] = division ? [match?.full,csv] : weakEvidence(match);
      let awards = [];
      let commentary = null;
      let reason;
      const before = known.get(key);
      const cachedKnown = before && same(ours,before.ours) && same(theirs,before.theirs);
      // 最近七天的差異重新抓一次。更早的同值已知差異沿用原證據。
      const repair = division ? cornerPair(theirs) && !same(ours,theirs) && !(cachedKnown && !recent) :
        !cornerPair(match?.full) || cornerPair(theirs) && !same(ours,theirs);
      if (repair) {
        const result = await fetchCornerSummary(espnSource,key,row,season);
        if (result.match) {
          match = result.match;
          if (storeCornerMatch(archive,key,match)) changed = true;
          [ours,theirs] = division ? [match.full,csv] : weakEvidence(match);
          awards = result.awardBeforeWhistle;
          commentary = result.commentaryAll ?? null;
        } else {
          reason = result.reason;
          complete = false;
        }
      }
      if (!cornerPair(ours) || !cornerPair(theirs)) {
        tick('unverifiable');
        if (repair) pending.push({key,teams:row.teams,ours:ours ?? null,theirs:theirs ?? null,checkedAt,
          strength:division ? 'strong' : 'weak',reason:reason ?? '無法驗證'});
        continue;
      }
      tick('checked');
      if (!division) count.weak++;
      if (same(ours,theirs)) {
        tick('matched');
        continue;
      }
      tick('mismatched');
      const difference = cachedKnown && (reason || !repair) ? 'known-award-vs-taken' :
        reason ? 'pending-recheck' : classifyCornerDifference(ours,theirs,awards,division ? commentary : null);
      const details = {key,teams:row.teams,sides:['home','away'].filter((_,i) => ours[i] !== theirs[i]),
        ours,theirs,checkedAt,strength:division ? 'strong' : 'weak',reason:difference};
      if (difference === 'pending-recheck') {
        pending.push({...details,retryReason:reason});
        continue;
      }
      mismatches.push(details);
      if (difference === 'known-award-vs-taken') count.known++;
      else {
        count.unexplained++;
        log(`::error::${config.name}角球 ${key} 主客 ${ours.join('／')}、對照 ${theirs.join('／')}`);
      }
    }
    log(`${config.name}角球對帳 ${count.checked} 場，一致 ${count.matched} 場，差異 ${count.mismatched} 場（口徑差 ${count.known}、未解 ${count.unexplained}），弱驗證 ${count.weak} 場，無法驗證 ${count.unverifiable} 場`);
  }
  if (changed) await writeCornerJson(dataDir,['football-corners',season + '.json'],archive);
  // 本輪無法核對的既有差異仍留在全季清單，待同場重新取得兩份數值後才結案。
  const keys = new Set(mismatches.map(row => row.key));
  for (const row of prior?.mismatches ?? []) {
    if (keys.has(row.key) || !history[row.key]) continue;
    const {key} = row;
    const league = key.split('/')[0], division = footballSources[league]?.[0];
    const game = history[key];
    const reference = division && cache.files[division]?.[csvKey(game.start,game.teams,game.score)];
    if (pending.some(row => row.key === key) || (division ? !reference : !weakEvidence(archive.matches[key])[1])) {
      mismatches.push(row);
    }
  }
  const ok = Object.values(perLeague).some(row => row.unexplained) ? false : complete ? true : null;
  const audit = {checkedAt:complete ? checkedAt : prior?.checkedAt ?? null,attemptedAt:checkedAt,ok,perLeague,mismatches,pending,csvCache:cache};
  await writeCornerStatus(dataDir,{...cornerCoverage(history,archive),audit,
    sourceStatus:{...old?.sourceStatus,csv:csvSource.state,espn:espnSource.state}});
  return audit;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkFootballCorners({dataDir:process.env.PHASE1_DATA_DIR,
    scheduled:process.argv.includes('--scheduled'),force:process.argv.includes('--force') || process.env.INTEGRITY_FORCE === 'true'});
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT,`result=${result ? String(result.ok) : 'skipped'}\n`);
  }
  if (result?.ok === false) process.exitCode = 1;
}
