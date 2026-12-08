#!/usr/bin/env node
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cornerDataDir,cornerLeagues,cornerPair,cornerRequester,cornerTeams,cornerWindow,
  readCornerArchive,readCornerJson,sameCornerGame,writeCornerJson} from './football-corners.mjs';
import {cornerFixtureSnapshots} from './football-corner-lines.mjs';
import {completedCardGames} from './football-card-fixtures.mjs';
import {cardKey,parseCardSummary} from './football-cards.mjs';
import {footballSeason} from './football-pregame.mjs';
import {day,espnSite,shift} from './sports.mjs';
import {japanMatchUrl,japanScheduleUrl,matchReferee,observerUrl,parseEnglishReferees,parseJapanReferee,parseJapanSchedule,
  parseObserverReferees,parseWikiReferees,hasObserver,refereeSources,wikipediaRefereeUrl,australianRoundUrl,parseAustralianLinks,
  australianMatchUrl,parseAustralianReferee,frenchRefereeIndex,frenchRefereeArticles,parseFrenchReferees} from './football-referee-sources.mjs';
import {isDeepStrictEqual} from 'node:util';

const time = Date.parse;
const validTeams = teams => teams[0] !== teams[1] && teams.every(id => /^\d+$/.test(id) && Number(id) > 0);
const validId = id => /^\d+$/.test(id);
const identity = (league,game) => ({league,eventId:String(game.espnId ?? game.id),start:game.start,teams:cornerTeams(game),
  ...(game.stage ? {stage:game.stage} : {})});

export async function pendingCardGames(dataDir,now) {
  const {today,previews} = await cornerFixtureSnapshots(dataDir,now);
  const games = new Map();
  for (const snapshot of [...previews.values(),today]) for (const league of snapshot?.leagues ?? []) {
    if (!cornerLeagues.has(league.id)) continue;
    for (const game of league.games ?? []) {
      const row = identity(league.id,game);
      if (validId(row.eventId)) games.set(cardKey(row.league,row.eventId),{game,row});
    }
  }
  return [...games].flatMap(([key,{game,row}]) => game.status === 'scheduled' && game.timeValid !== false &&
    game.isLive !== true && time(row.start) > now && validTeams(row.teams) ? [[key,row]] : []);
}

export function storeCardAssignment(archive,key,fixture,referee,observedAt) {
  if (!referee || key !== cardKey(fixture.league,fixture.eventId) || !(time(observedAt) < time(fixture.start))) return false;
  const old = archive.assignments[key];
  if (old && time(old.observedAt) > time(observedAt)) return false;
  if (sameCornerGame(fixture,old) && old.referee.key === referee.key) return false;
  archive.assignments[key] = {...fixture,referee,observedAt};
  return true;
}

export function storeCardResult(archive,key,fixture,stats,referee) {
  const [league,eventId] = key.split('/');
  const old = archive.matches[key];
  const prior = sameCornerGame(old,fixture) ? old : null;
  const assignment = archive.assignments[key];
  const declared = referee ?? prior?.referee ?? (sameCornerGame(fixture,assignment) ? assignment.referee : null);
  if (!stats && !declared) return false;
  const {refereeUnconfirmed,...saved} = prior ?? {};
  const confirmed = referee || prior?.referee && !refereeUnconfirmed;
  const row = {eventId,league,start:fixture.start,teams:fixture.teams,...saved,...stats,
    ...(fixture.endedAt && !saved.endedAt && !stats?.endedAt ? {endedAt:fixture.endedAt} : {}),
    ...(declared ? {referee:declared,...(!confirmed ? {refereeUnconfirmed:true} : {})} : {})};
  if (isDeepStrictEqual(row,old)) return false;
  archive.matches[key] = row;
  return true;
}

function requestSource(name,status,network,budget) {
  if (status[name]) return {request:async () => ({reason:status[name]}),state:{stopped:status[name]}};
  const source = cornerRequester({budget,...network});
  const requests = new Map();
  return {state:source.state,request(url,decode) {
    if (!requests.has(url)) requests.set(url,source.request(url,decode));
    return requests.get(url);
  }};
}

async function collectReferees({season,fixtures,pending,now,sources,backfill}) {
  const byLeague = Map.groupBy([...fixtures,...pending],([key]) => key.split('/')[0]);
  const text = body => body;
  const observer = async () => {
    const results = new Map();
    for (const [league,rows] of byLeague) {
      if (!hasObserver(league) || sources.observer.state.stopped || league === 'jpn.1' && rows.every(([,row]) => row.score)) continue;
      const dates = rows.map(([,row]) => row.start.slice(0,10)).sort();
      // Public range results are capped. A week per request keeps a league's rows within the cap.
      const weeks = [...Map.groupBy(dates,date => {
        const weekday = new Date(date).getUTCDay();
        return shift(date,-((weekday+6)%7));
      }).keys()];
      const found = [];
      for (const first of weeks) {
        const result = await sources.observer.request(observerUrl(league,first,shift(first,6)),text);
        if (result.data) found.push(...parseObserverReferees(result.data));
        if (result.reason === 'budget' || sources.observer.state.stopped) break;
      }
      results.set(league,found);
    }
    return results;
  };
  const england = async () => {
    if (!fixtures.some(([key]) => key.startsWith('eng.1/'))) return [];
    const suffix = String(season).slice(-2)+String(season+1).slice(-2);
    const response = await sources.csv.request(refereeSources.csv+suffix+'/E0.csv',text);
    return response.data ? parseEnglishReferees(response.data) : [];
  };
  const europe = async () => {
    const rows = new Map();
    for (const league of ['uefa.champions','uefa.europa','uefa.europa.conf']) {
      if (!byLeague.has(league)) continue;
      const stages = ['league_phase'];
      if (byLeague.get(league).some(([,row]) => row.stage && row.stage !== 'league-phase')) stages.push('knockout_phase');
      const found = [];
      for (const stage of stages) {
        const response = await sources.wiki.request(wikipediaRefereeUrl(league,season,stage),text);
        if (response.data) found.push(...parseWikiReferees(response.data));
      }
      rows.set(league,found);
    }
    return rows;
  };
  const japan = async () => {
    const games = fixtures.filter(([key]) => key.startsWith('jpn.1/'));
    if (!games.length) return [];
    const response = await sources.japan.request(japanScheduleUrl(season),text);
    const rows = response.data ? parseJapanSchedule(response.data) : [];
    const ids = new Set(games.map(([,game]) => matchReferee(rows.map(row => ({...row,name:'主審'})),'jpn.1',game)?.sourceId).filter(Boolean));
    const found = [];
    for (const row of rows.filter(row => ids.has(row.sourceId))) {
      const result = await sources.japan.request(japanMatchUrl(row.sourceId),text);
      const name = result.data && parseJapanReferee(result.data);
      if (name) found.push({...row,name});
      if (result.reason === 'budget' || sources.japan.state.stopped) break;
    }
    return found;
  };
  const australia = async () => {
    if (!fixtures.some(([key]) => key.startsWith('aus.1/'))) return [];
    const ids = new Set();
    let next = australianRoundUrl(season);
    const visited = new Set();
    for (let i = 0; i < (backfill ? 36 : 2) && next && !visited.has(next); i++) {
      visited.add(next);
      const response = await sources.australia.request(next,text);
      if (!response.data) break;
      const links = parseAustralianLinks(response.data);
      links.matches.forEach(id => ids.add(id));
      if (next === links.previous) break;
      next = links.previous;
    }
    const found = [];
    for (const id of ids) {
      const response = await sources.australia.request(australianMatchUrl(id),text);
      const match = response.data && parseAustralianReferee(response.data,id);
      if (match) found.push(match);
      if (response.reason === 'budget' || sources.australia.state.stopped) break;
    }
    return found;
  };
  const france = async () => {
    if (!byLeague.has('fra.1')) return [];
    const response = await sources.france.request(frenchRefereeIndex,text);
    if (!response.data) return [];
    const links = frenchRefereeArticles(response.data,season);
    const found = [];
    for (const url of backfill ? links : links.slice(0,2)) {
      const article = await sources.france.request(url,text);
      if (article.data) found.push(...parseFrenchReferees(article.data));
      if (article.reason === 'budget' || sources.france.state.stopped) break;
    }
    return found;
  };
  const [observations,csv,wiki,jp,au,fr] = await Promise.all([observer(),england(),europe(),japan(),australia(),france()]);
  const find = (key,fixture,scheduled) => {
    const league = key.split('/')[0];
    const options = {pending:scheduled};
    const canonical = league === 'eng.1' ? csv : league === 'jpn.1' ? jp : league === 'aus.1' ? au : wiki.get(league) ?? [];
    const officialFrench = league === 'fra.1' ? matchReferee(fr,league,fixture,{pending:true}) : null;
    const ref = (scheduled ? officialFrench : null) ??
      matchReferee(canonical,league,fixture,options) ??
      matchReferee(observations.get(league) ?? [],league,fixture,options) ?? officialFrench;
    return ref ? [key,ref] : null;
  };
  return {
    finished:new Map(fixtures.map(([key,row]) => find(key,row,false)).filter(Boolean)),
    upcoming:new Map(pending.map(([key,row]) => find(key,row,true)).filter(Boolean)),
    observedAt:new Date(Math.max(+now,...Object.values(sources).map(source => Date.parse(source.state.lastSuccessAt) || 0))).toISOString(),
  };
}

export async function updateFootballCards({dataDir = cornerDataDir,now = new Date(),backfill = false,
  network = {},log = console.log} = {}) {
  const status = await readCornerJson(dataDir,'status.json') ?? {};
  const blocked = {...status.footballCards?.blocked};
  const sources = Object.fromEntries(['espn','observer','csv','wiki','japan','australia','france'].map(name =>
    [name,requestSource(name,blocked,network,backfill ? 3600000 : 85000)]));
  const pending = await pendingCardGames(dataDir,now);
  const seasons = new Set([footballSeason(new Date(cornerWindow(now)).toISOString()),footballSeason(now.toISOString()),
    ...pending.map(([,row]) => footballSeason(row.start))]);
  if (backfill) seasons.add(footballSeason(now.toISOString())-1);
  for (const season of seasons) {
    const archive = await readCornerArchive(dataDir,'football-cards',season);
    archive.assignments ??= {};
    const history = Object.entries(await completedCardGames(dataDir,season,now));
    const recent = history.filter(([,row]) => backfill || time(row.start) >= cornerWindow(now));
    const needStats = recent.filter(([key,row]) => !sameCornerGame(archive.matches[key],row) || !cornerPair(archive.matches[key]?.yellow));
    const needReferees = recent.filter(([key,row]) => !sameCornerGame(archive.matches[key],row) ||
      !archive.matches[key]?.referee || archive.matches[key].refereeUnconfirmed);
    const pendingSeason = pending.filter(([,row]) => footballSeason(row.start) === season);
    const referees = collectReferees({season,fixtures:needReferees,pending:pendingSeason,now,sources,backfill});
    const stats = new Map();
    for (const [key,row] of needStats) {
      const [league,eventId] = key.split('/');
      const request = await sources.espn.request(espnSite+'/soccer/'+league+'/summary?event='+eventId);
      const parsed = request.data && parseCardSummary(request.data,key,row,season,request.observedAt);
      if (parsed) stats.set(key,parsed);
      if (request.reason === 'budget' || sources.espn.state.stopped) break;
    }
    const appointments = await referees;
    const fallbacks = new Map(needStats.filter(([,row]) => row.incidents).map(([key,row]) => [key,row.incidents]));
    const changed = recent.filter(([key,row]) => storeCardResult(archive,key,row,stats.get(key) ?? fallbacks.get(key),
      appointments.finished.get(key))).length;
    const assigned = pendingSeason.filter(([key,row]) =>
      storeCardAssignment(archive,key,row,appointments.upcoming.get(key),appointments.observedAt)).length;
    if (changed || assigned) {
      archive.updatedAt = new Date(Math.max(time(appointments.observedAt),
        time(sources.espn.state.lastSuccessAt) || 0)).toISOString();
      await writeCornerJson(dataDir,['football-cards',season+'.json'],archive);
    }
    log(`足球罰牌 ${season} 更新完賽 ${changed} 場、待賽主裁 ${assigned} 場`);
  }
  for (const [name,source] of Object.entries(sources)) {
    if (source.state.lastError) log(`::warning::足球罰牌 ${name} ${source.state.lastError}`);
    if (['HTTP 403','verification'].includes(source.state.stopped)) blocked[name] = source.state.stopped;
  }
  if (!isDeepStrictEqual(blocked,status.footballCards?.blocked ?? {})) {
    await writeCornerJson(dataDir,['status.json'],{...status,footballCards:{...status.footballCards,blocked}});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await updateFootballCards({dataDir:process.env.PHASE1_DATA_DIR,backfill:process.argv.includes('--backfill')});
}
