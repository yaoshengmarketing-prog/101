import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import format from '../assets/format.js';
import { day, footballTeam, leagues } from './sports.mjs';
import { historicalMarket, sameBackfillFixture } from './odds-backfill-data.mjs';
import { finalScore, findOddsHistory, matchOdds, taiwanTeamsMapped } from './odds.mjs';

export const COVER_MIN_SAMPLES = format.coverMinimum;
export const LEDGER_SEASON = 2026;
export const ledgerLeagues = [
  // sports.mjs 的 leagues 也含 NFL（首頁用），帳本的 NFL 設定以下面這列為準，避免同一聯賽寫兩次。
  ...leagues.filter(league => league.id !== 'nfl').map(league => ({ ...league, openingDay:league.openingDay ?? (league.id === 'nba' ? '2026-10-20' : '2026-08-01') })),
  { id:'nfl', api:'football/nfl', name:'美式足球', openingDay:'2026-09-01' },
];

export const nflTeams = {
  '亞歷桑那紅雀':['ARI','Arizona Cardinals'],
  '亞特蘭大獵鷹':['ATL','Atlanta Falcons'],
  '巴爾的摩烏鴉':['BAL','Baltimore Ravens'],
  '水牛城比爾':['BUF','Buffalo Bills'],
  '卡羅萊納黑豹':['CAR','Carolina Panthers'],
  '芝加哥熊':['CHI','Chicago Bears'],
  '辛辛那提孟加拉虎':['CIN','Cincinnati Bengals'],
  '克里夫蘭布朗':['CLE','Cleveland Browns'],
  '達拉斯牛仔':['DAL','Dallas Cowboys'],
  '丹佛野馬':['DEN','Denver Broncos'],
  '底特律獅':['DET','Detroit Lions'],
  '綠灣包裝工':['GB','Green Bay Packers'],
  '休士頓德州人':['HOU','Houston Texans'],
  '印第安那波利斯小馬':['IND','Indianapolis Colts'],
  '傑克森維爾美洲虎':['JAX','Jacksonville Jaguars'],
  '堪薩斯城酋長':['KC','Kansas City Chiefs'],
  '拉斯維加斯突擊者':['LV','Las Vegas Raiders'],
  '洛杉磯電光':['LAC','Los Angeles Chargers'],
  '洛杉磯公羊':['LAR','Los Angeles Rams'],
  '邁阿密海豚':['MIA','Miami Dolphins'],
  '明尼蘇達維京人':['MIN','Minnesota Vikings'],
  '新英格蘭愛國者':['NE','New England Patriots'],
  '紐奧良聖徒':['NO','New Orleans Saints'],
  '紐約巨人':['NYG','New York Giants'],
  '紐約噴射機':['NYJ','New York Jets'],
  '費城老鷹':['PHI','Philadelphia Eagles'],
  '匹茲堡鋼人':['PIT','Pittsburgh Steelers'],
  '舊金山四九人':['SF','San Francisco 49ers'],
  '西雅圖海鷹':['SEA','Seattle Seahawks'],
  '坦帕灣海盜':['TB','Tampa Bay Buccaneers'],
  '田納西泰坦':['TEN','Tennessee Titans'],
  '華盛頓司令':['WSH','Washington Commanders'],
};

export async function readLedgerJson(file) {
  try { return JSON.parse(await readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function readLedgerFiles(dir) {
  const files = await readdir(dir).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return Promise.all(files.filter(file => ledgerLeagues.some(({id}) => file.startsWith(id + '-') && /-\d{4}\.json$/.test(file)))
    .sort().map(async file => {
      const ledger = await readLedgerJson(join(dir,file));
      if (!ledger || !Array.isArray(ledger.games) || file !== `${ledger.league}-${ledger.season}.json`) {
        throw new Error('聯賽帳本格式有誤：' + file);
      }
      return ledger;
    }));
}

export const ledgerExcludedFixtures = (ledgers, league) => ledgers
  .filter(ledger => ledger.league === league).flatMap(ledger => ledger.games.filter(game => game.excluded));

export async function loadLedgerExclusions(dir, ledgers) {
  const exclusions = new Map();
  for (const ledger of ledgers ?? await readLedgerFiles(dir)) {
    for (const game of ledger.games.filter(row => row.excluded)) {
      if (!exclusions.has(ledger.league)) exclusions.set(ledger.league,new Set());
      exclusions.get(ledger.league).add(game.id);
    }
  }
  return exclusions;
}

const markets = (spread, total) => ({ spread:Number.isFinite(spread), total:Number.isFinite(total) });
const score = values => finalScore(values) ? values : null;
const sameScore = (a,b) => a?.[0] === b?.[0] && a?.[1] === b?.[1];
const anyMarket = market => market.spread || market.total;
const allMarkets = market => market.spread && market.total;

// ESPN 沒給結束時間時，以開賽後 4 小時估算完賽（不用「第一次看到」的時間，否則首次回補的舊場會被誤判為待核對）。
const stillPending = (game, now) =>
  +now - (game.endedAt ? Date.parse(game.endedAt) : Date.parse(game.start) + 4 * 3600000) < 36 * 3600000;

function marketGame(game) {
  const soccer = game.league.includes('.');
  const team = value => soccer ? footballTeam(value) : { key:value };
  return { id:game.id, start:game.start, away:team(game.away), home:team(game.home) };
}

export function matchLedgerFixture(rows, game) {
  return findOddsHistory(rows,{
    id:game.id, start:game.start, away:{key:game.away}, home:{key:game.home},
  });
}

const nflKey = name => nflTeams[name?.trim()]?.[0];
const knownNflKeys = new Set(Object.values(nflTeams).map(([key]) => key));
const rowNflTeams = row => [row.away,row.home].filter(name => !nflKey(name));

export function taiwanRecords(league, lines, history, previous) {
  const local = lines.filter(row => row.league === league).map(row => ({ ...row, away:row.awayId, home:row.homeId }));
  const starts = [...local,...history.filter(row => row.taiwan),{start:previous?.taiwanRecordStart}]
    .map(row => Date.parse(row.start)).filter(Number.isFinite);
  const recordStart = starts.length ? new Date(Math.min(...starts)).toISOString() : null;
  const nfl = league === 'nfl';
  const archive = history.filter(row => !nfl || row.taiwan);
  const mapped = nfl ? archive.map(row => ({ ...row, away:nflKey(row.away), home:nflKey(row.home) })) : [];
  const unmapped = nfl ? archive.filter(row => rowNflTeams(row).length) : [];
  function forGame(game) {
    const primary = matchLedgerFixture(local,game);
    const saved = nfl ? matchLedgerFixture(mapped,game) : findOddsHistory(archive,marketGame(game));
    // 用已對照且方向相同的一隊辨識可疑紀錄，只回報未對照名稱，不套用該筆盤口。
    const unknown = nfl && !saved ? unmapped.filter(row => {
      const away = nflKey(row.away), home = nflKey(row.home);
      return (away === game.away || home === game.home) &&
        matchLedgerFixture([{ ...row, away:away ?? game.away, home:home ?? game.home }],game);
    }).flatMap(rowNflTeams) : [];
    if (nfl) unknown.push(...[game.away,game.home].filter(key => !knownNflKeys.has(key)));
    const close = saved?.taiwan?.close;
    const line = nfl ? close : primary;
    const stored = score(primary && [primary.awayGoals,primary.homeGoals]);
    const archiveScore = nfl ? null : score(saved?.score);
    const disagrees = !nfl && (primary || close) && (['spread','total'].some(key =>
      (primary?.[key] ?? null) !== (close?.[key] ?? null)) || (stored && archiveScore && !sameScore(stored,archiveScore)));
    return { markets:markets(line?.spread,line?.total), stored, archiveScore, disagrees,
      unmappedTeams:[...new Set(unknown)].sort(), hasRecord:!!(primary || saved?.taiwan || unknown.length) };
  }
  return { recordStart, forGame, unmappedTeams:[...new Set(unmapped.flatMap(rowNflTeams))].sort() };
}

export function taiwanOffer(game, list) {
  if (!list) return 'offer_unverified';
  const date = day(game.start);
  const rows = list.games.filter(row => row.final && row.league === game.league && row.date === date);
  const fixture = marketGame(game);
  if (list.games.some(row => row.league === game.league && matchOdds(fixture,[row],game.league,'taiwan'))) return 'listed_not_captured';
  if (rows.some(row => !taiwanTeamsMapped(row))) return 'offer_unverified';
  if (rows.length && list.coveredDates.has(date)) return 'absent_from_taiwan_finished_list';
  return 'offer_unverified';
}

export function internationalRecord(game, cache, _secondary, history, backfill = []) {
  if (game.league === 'nfl') return { markets:markets(), notTracked:true };
  const candidate = backfill.find(row => sameBackfillFixture(row,game));
  const match = findOddsHistory(history ?? [],marketGame(game));
  const result = score(match?.score);
  const saved = result?.every((value,i) => value === game.score[i]) ? match : null;
  const spread = historicalMarket(saved,candidate,'spread');
  const total = historicalMarket(saved,candidate,'total');
  if (game.league !== 'nba') {
    return { score:saved ? result : score(candidate?.score),
      markets:markets(spread?.line,total?.line) };
  }
  const row = matchLedgerFixture(cache,game);
  const sources = {
    spread:spread ? spread.source ?? 'pinnacle' : row?.spread?.source,
    total:total ? total.source ?? 'pinnacle' : row?.total?.source,
  };
  const source = sources.spread ?? sources.total;
  return { score:score((saved ?? candidate ?? row)?.score), markets:markets(
    spread?.line ?? (Number.isFinite(row?.spread?.away) ? row.spread.home : null),
    total?.line ?? row?.total?.line),
    ...(source ? {source} : {}),
    ...(sources.spread && sources.total && sources.spread !== sources.total ? {marketSources:sources} : {}) };
}

function marketStatus(market, hasScore, pending, unverifiedReason, conflicts = false) {
  if (anyMarket(market) && conflicts) return { status:'missing_score', reason:'score_conflict' };
  if (allMarkets(market) && hasScore) return { status:'recorded' };
  if (pending) return { status:'pending' };
  if (anyMarket(market) && !hasScore) return { status:'missing_score' };
  if (anyMarket(market)) return { status:'missing_odds', reason:market.spread ? 'missing_total' : 'missing_spread' };
  return { status:'missing_odds', reason:unverifiedReason };
}

export function reconcileLedgerGame(game, { previous, now, recordStart, local, secondary, international, offer }) {
  const stamp = now.toISOString();
  const sameFixture = previous && game.away === previous.away && game.home === previous.home &&
    !!matchLedgerFixture([{...previous,id:null}],game);
  const prior = sameFixture ? previous : null;
  const firstSeenAt = previous?.firstSeenAt ?? stamp;
  const endedAt = game.endedAt ?? prior?.endedAt;
  const pending = stillPending({endedAt,start:game.start},now);
  const espn = game.score;
  const stored = local.stored ?? prior?.stored ?? null;
  const archiveScore = local.archiveScore ?? prior?.archiveScore ?? null;
  const second = secondary?.score ?? prior?.second ?? null;
  const internationalScore = international.score ?? prior?.internationalScore ?? null;
  const observations = [stored,archiveScore,second,internationalScore].filter(Boolean);
  const disagrees = observations.some(values => !sameScore(values,espn));
  const wasConflict = previous?.scoreCheck === 'conflict';
  const canResolve = !!secondary?.score && (!prior?.stored || !!local.stored) &&
    (!prior?.archiveScore || !!local.archiveScore) && (!prior?.internationalScore || !!international.score);
  const conflict = disagrees || (wasConflict && !canResolve);
  const scoreCheck = conflict ? 'conflict' : second ? 'match' : pending ? 'pending' : 'single_source';

  const localMarkets = local.markets;
  const recordedAt = previous?.taiwan?.recordedAt ?? (local.hasRecord && !local.unmappedTeams.length ? stamp : null);
  let taiwan = { markets:localMarkets };
  if (recordStart && Date.parse(game.start) < Date.parse(recordStart)) taiwan.status = 'before_record';
  else if (local.unmappedTeams.length) Object.assign(taiwan,{status:'missing_odds',reason:'team_unmapped'});
  else if (!pending && !local.hasRecord && offer === 'absent_from_taiwan_finished_list') {
    Object.assign(taiwan,{status:'not_offered',reason:offer,confirmedAt:stamp});
  } else {
    const checked = game.league === 'nfl' ? scoreCheck === 'match' : !!local.stored && scoreCheck !== 'pending';
    Object.assign(taiwan,marketStatus(localMarkets,checked,pending,offer,conflict));
    if (local.disagrees) {
      if (taiwan.reason) taiwan.missingReason = taiwan.reason;
      taiwan.reason = 'sources_disagree';
    }
  }
  if (previous?.taiwan?.status === 'not_offered' ||
      (previous?.taiwan?.status === 'recorded' && taiwan.status !== 'recorded')) taiwan = {...previous.taiwan};
  if (recordedAt) taiwan.recordedAt = recordedAt;
  if (local.unmappedTeams.length) taiwan.unmappedTeams = local.unmappedTeams;

  // NFL 目前沒有國際盤過盤率管線，不算缺漏。
  let internationalStatus = international.notTracked ? { markets:international.markets, status:'not_tracked' } : {
    markets:international.markets,
    ...(international.source ? {source:international.source} : {}),
    ...(international.marketSources ? {marketSources:international.marketSources} : {}),
    ...marketStatus(international.markets,!!international.score,pending,international.unavailableReason,conflict),
  };
  if (previous?.international?.status === 'recorded' && internationalStatus.status !== 'recorded') {
    internationalStatus = previous.international;
  }
  const resolvedAt = wasConflict && !conflict ? stamp : previous?.resolvedAt;
  return { id:game.id, league:game.league, start:game.start, away:game.away, home:game.home,
    scheduleDate:game.scheduleDate, ...(game.week ? {week:game.week} : {}), ...(endedAt ? {endedAt} : {}),
    espn, stored, second, ...(archiveScore ? {archiveScore} : {}), ...(internationalScore ? {internationalScore} : {}),
    scoreCheck, taiwan, international:internationalStatus, excluded:conflict,
    excludeReasons:conflict ? ['score_conflict'] : [], firstSeenAt, ...(resolvedAt ? {resolvedAt} : {}) };
}

export function vanishedLedgerGame(game) {
  return { ...game, excluded:true, excludeReasons:[...new Set([...game.excludeReasons,'vanished_from_schedule'])] };
}

export const missingStatus = status => status === 'missing_odds' || status === 'missing_score';

export function summarizeLedger(ledger, now, unmappedTeams = []) {
  const games = ledger.games;
  const active = games.filter(game => !game.excludeReasons.includes('vanished_from_schedule'));
  const count = predicate => games.filter(predicate).length;
  return {
    finalGames:active.length, recordStart:ledger.taiwanRecordStart,
    eligibleGames:active.filter(game => ['recorded','missing_odds','missing_score','not_offered'].includes(game.taiwan.status)).length,
    recordedGames:count(game => game.taiwan.status === 'recorded'),
    missing:count(game => missingStatus(game.taiwan.status)),
    pending:count(game => game.scoreCheck === 'pending' || game.taiwan.status === 'pending' || game.international.status === 'pending'),
    conflicts:count(game => game.scoreCheck === 'conflict'),
    notOffered:count(game => game.taiwan.status === 'not_offered'),
    singleSource:count(game => game.scoreCheck === 'single_source'),
    vanished:games.length - active.length,
    internationalMissing:count(game => missingStatus(game.international.status)),
    unmappedTeams:[...new Set([...unmappedTeams,...games.flatMap(game => game.taiwan.unmappedTeams ?? [])])].sort(),
  };
}
