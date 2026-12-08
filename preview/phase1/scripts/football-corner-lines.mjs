#!/usr/bin/env node
import {readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {leagueIds, matchOdds, pinnacle} from './odds.mjs';
import {day} from './sports.mjs';
import {saveCardLines} from './football-card-lines.mjs';
import {cornerDataDir, cornerLeagues, cornerSeason, cornerTeams, sameCornerGame, readCornerJson, readCornerArchive,
  cornerRequester, writeCornerJson, writeCornerStatus} from './football-corners.mjs';

const time = Date.parse;
const future = (row, now) => row?.type === 'matchup' && row.status === 'pending' && row.isLive === false &&
  time(row.startTime) > now;
const points = value => typeof value === 'number' || typeof value === 'string' && /^[-+]?\d+(?:\.\d+)?$/.test(value.trim()) ?
  Number(value) : NaN;
export const validCornerLine = (value,kind) => Number.isFinite(value) && Math.abs(value) < 100 &&
  (kind !== 'total' || value >= 0);
const hasLines = row => ['full','half'].some(period => ['total','spread'].some(kind => validCornerLine(row?.[period]?.[kind],kind)));

export function parseCornerLines(matchups, markets, observedAt) {
  const now = time(observedAt);
  const parents = new Map(matchups.filter(row => future(row,now) && row.units === 'Regular' && row.parentId == null)
    .map(row => [String(row.id),row]));
  const children = matchups.filter(row => future(row,now) && row.units === 'Corners' && row.parentId != null);
  const straights = Map.groupBy(markets.filter(row => row?.isAlternate === false && row.status === 'open' &&
    [0,1].includes(row.period) && ['total','spread'].includes(row.type) &&
    (row.cutoffAt == null || time(row.cutoffAt) > now)),row => String(row.matchupId));
  const byParent = Map.groupBy(children,row => String(row.parentId));
  return [...byParent].flatMap(([parentId,rows]) => {
    const parent = parents.get(parentId);
    if (!parent || rows.length !== 1 || time(rows[0].startTime) !== time(parent.startTime)) return [];
    const [child] = rows;
    const [home,away] = ['home','away'].map(side => parent.participants?.find(p => p.alignment === side)?.name);
    if (![home,away].every(name => typeof name === 'string' && name.trim())) return [];
    const row = {home,away,start:parent.startTime,full:{},half:{}};
    const grouped = Map.groupBy(straights.get(String(child.id)) ?? [],market => market.period + '/' + market.type);
    for (const entries of grouped.values()) {
      const [entry] = entries;
      if (entries.length !== 1) continue;
      const offers = entry.prices?.filter(price => price?.designation === (entry.type === 'total' ? 'over' : 'home'));
      const value = offers?.length === 1 ? points(offers[0].points) : NaN;
      if (validCornerLine(value,entry.type)) row[entry.period === 0 ? 'full' : 'half'][entry.type] = value;
    }
    return hasLines(row) ? [row] : [];
  });
}

export function storeCornerLines(archive, league, game, lines, observedAt) {
  const at = time(observedAt), kickoff = time(game.start);
  const teams = cornerTeams(game), eventId = String(game.espnId ?? game.id);
  if (!(at < kickoff && at < time(lines?.start)) || game.status !== 'scheduled' || game.timeValid === false ||
      game.isLive === true || !/^\d+$/.test(eventId) || teams.some(id => !/^\d+$/.test(id) || Number(id) <= 0) ||
      teams[0] === teams[1] || !hasLines(lines)) return false;
  const old = archive.matches[eventId];
  // 曾在舊開踢時間前觀測到的資料，到點封存。改期時也不覆蓋已封存的線。
  if (old && (at >= time(old.start) || at < time(old.observedAt))) return false;
  const sample = Object.fromEntries(['full','half'].map(period => [period,Object.fromEntries(
    ['total','spread'].filter(kind => validCornerLine(lines[period]?.[kind],kind)).map(kind => [kind,lines[period][kind]]))]));
  const identity = {league,start:game.start,teams};
  const prior = old?.league === league && sameCornerGame(old,identity) ? old : null;
  if (prior && isDeepStrictEqual(sample,{full:prior.full,half:prior.half})) return false;
  archive.matches[eventId] = {...identity,...sample,observedAt,firstSeenAt:prior?.firstSeenAt ?? observedAt,
    first:prior?.first ?? (prior ? {full:prior.full,half:prior.half} : sample),source:'pinnacle'};
  if (!(time(archive.updatedAt) >= at)) archive.updatedAt = observedAt;
  return true;
}

export async function cornerFixtureSnapshots(dataDir, now) {
  const names = await readdir(join(dataDir,'football-preview')).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const today = await readCornerJson(dataDir,'today.json');
  const files = names.filter(file => /^\d{4}-\d\d-\d\d\.json$/.test(file) && file.slice(0,-5) >= day(now));
  const previews = new Map(await Promise.all(files.map(async file =>
    [file.slice(0,-5),await readCornerJson(dataDir,'football-preview',file)])));
  return {today,previews};
}

export async function updateFootballCornerLines({dataDir = cornerDataDir, now = new Date(), log = console.log, network = {}} = {}) {
  const [status, snapshots] = await Promise.all([readCornerJson(dataDir,'status.json'),cornerFixtureSnapshots(dataDir,now)]);
  const byLeague = new Map([...cornerLeagues.keys()].map(id => [id,new Map()]));
  // 越接近賽事的當日資料越新，已知狀態會覆蓋遠期快照。
  for (const snapshot of [...snapshots.previews.values(),snapshots.today]) for (const league of snapshot?.leagues ?? []) {
    const games = byLeague.get(league.id);
    for (const game of league.games ?? []) games?.set(String(game.espnId ?? game.id),game);
  }
  const old = status?.footballCorners;
  const prior = old?.sourceStatus?.pinnacle;
  if (['HTTP 403','verification'].includes(prior?.stopped)) {
    log(`::warning::國際盤角球與罰牌線來源已停用（${prior.stopped}）`);
    return {complete:false,requests:0,stopped:prior.stopped};
  }
  const source = cornerRequester({budget:40000,...network,prior});
  const archives = new Map(), dirty = new Set();
  const coverage = {};
  const requireArray = body => {
    const parsed = JSON.parse(body);
    if (!Array.isArray(parsed)) throw new Error('國際盤資料格式無效');
    return parsed;
  };
  for (const [league, games] of byLeague) {
    const pending = [...games.values()].filter(game => game.status === 'scheduled' && game.timeValid !== false &&
      game.isLive !== true && /^\d+$/.test(String(game.espnId ?? game.id)) && cornerTeams(game).every(id => Number(id) > 0) &&
      time(game.start) > now);
    let checked = false;
    if (pending.length && !source.state.stopped) {
      const root = pinnacle + leagueIds[league];
      const matchups = await source.request(root + '/matchups',requireArray);
      const markets = matchups.data && await source.request(root + '/markets/straight',requireArray);
      if (markets?.data) {
        checked = true;
        try {
          const cards = await saveCardLines(dataDir,league,pending,matchups.data,markets.data,markets.observedAt);
          if (cards) log(`${cornerLeagues.get(league).name} 更新國際盤罰牌線 ${cards} 場`);
        } catch (error) {
          log('::warning::國際盤罰牌線未保存：'+error.message);
        }
        const candidates = parseCornerLines(matchups.data,markets.data,markets.observedAt);
        for (const game of pending) {
          const season = cornerSeason(game.start);
          if (!archives.has(season)) archives.set(season,await readCornerArchive(dataDir,'football-corner-lines',season));
          const row = matchOdds(game,candidates,league,'international')?.row;
          if (storeCornerLines(archives.get(season),league,game,row,markets.observedAt)) dirty.add(season);
        }
      } else {
        log(`::warning::${cornerLeagues.get(league).name}角球線讀取未完成（${matchups.reason ?? markets?.reason}）`);
      }
    }
    let available = 0;
    for (const game of pending) {
      const season = cornerSeason(game.start);
      if (!archives.has(season)) archives.set(season,await readCornerArchive(dataDir,'football-corner-lines',season));
      const captured = archives.get(season).matches[String(game.espnId ?? game.id)];
      if (captured?.league === league && sameCornerGame(captured,{start:game.start,teams:cornerTeams(game)}) &&
          time(captured.observedAt) < time(game.start) && hasLines(captured)) available++;
    }
    coverage[league] = {pending:pending.length,available,checked};
    log(`${cornerLeagues.get(league).name} 待賽 ${pending.length} 場，有角球線 ${available} 場${pending.length && !checked ? '（本輪未完成查詢）' : ''}`);
  }
  for (const season of dirty) await writeCornerJson(dataDir,['football-corner-lines',season + '.json'],archives.get(season));
  const complete = Object.values(coverage).every(row => !row.pending || row.checked);
  await writeCornerStatus(dataDir,{lines:{perLeague:coverage,requests:source.requests,
    updatedAt:complete && source.requests ? new Date(now).toISOString() : old?.lines?.updatedAt ?? null}},'pinnacle',source.state);
  return {perLeague:coverage,complete,requests:source.requests,stopped:source.state.stopped};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await updateFootballCornerLines({dataDir:process.env.PHASE1_DATA_DIR});
}
