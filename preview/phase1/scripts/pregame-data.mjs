import {mkdir, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {easternDay, footballKey, hasPendingTeam, leagues, shift} from './sports.mjs';
import {footballSeason} from './football-pregame.mjs';
import {footballTeams} from './football-catalog.mjs';
import {localizedInjuries, playerNameKey} from './football-player-names.mjs';
import {cornerStats, footballScores, footballStats, leagueStats, mean, nbaScores, nbaStats, periodStats, scoreMargin, scorePair, sum, teamSide} from './pregame-metrics.mjs';
import {sameBackfillFixture} from './odds-backfill-data.mjs';
import {currentMarkets, fixtureQuotes, venueMarkets} from './pregame-markets.mjs';
import {loadOddsSnapshots} from '../../../football/scripts/official-odds.mjs';
import {capturedFootballMarket, latestTaiwanMarket} from './odds.mjs';
import {cardKey} from './football-cards.mjs';
import {cardLine,indexRefereeCards,recentTeamCardStats,refereeCardStats,teamCardStats} from './football-card-metrics.mjs';
import {cardFixtureDirectory} from './football-card-fixtures.mjs';
import {validCardQuote} from './football-card-lines.mjs';
import {sameCornerGame} from './football-corners.mjs';
import {nbaMeetings} from './nba-meetings.mjs';
import '../assets/nba-tabs.js';

const nbaHelpers = globalThis.Phase1NbaTabs;
export const pregameDirectory = 'pregame-analysis';
const configurations = new Map(leagues.filter(league => ['football','nba'].includes(league.sport)).map(league => [league.id,league]));
const dateFiles = /^\d{4}-\d\d-\d\d\.json$/;
const seasonFiles = /^\d{4}\.json$/;
const gameId = /^(?:fotmob-)?\d+$/;
const gameFile = /^(?:fotmob-)?\d+\.json$/;
const timestamp = Date.parse;
const dayMs = 86400000;
const european = league => league.startsWith('uefa.');
const finiteDate = value => Number.isFinite(timestamp(value));
const samePair = (a,b) => a?.length === 2 && b?.length === 2 && a.every((value,i) => value === b[i]);
const startOrder = (a,b) => timestamp(b.start)-timestamp(a.start) || a.id.localeCompare(b.id);
const idOf = game => String(game.espnId ?? game.id);
const footballTeamId = team => String(team.id ?? '');
const fixtureTeams = (game,nba) => [game.home,game.away].map(team => nba ? team.key : footballTeamId(team));
const validTeams = teams => teams?.length === 2 && teams.every(Boolean) && teams[0] !== teams[1];
const usableFixture = game => gameId.test(game.id ?? '') && finiteDate(game.start) && game.home && game.away;
const safeFixture = game => usableFixture(game) && game.timeValid !== false && !hasPendingTeam(game) &&
  !['cancelled','postponed','abandoned'].includes(game.status);
const aliases = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
const zones = {
  'eng.1':'Europe/London','esp.1':'Europe/Madrid','ita.1':'Europe/Rome','ger.1':'Europe/Berlin',
  'fra.1':'Europe/Paris','jpn.1':'Asia/Tokyo','aus.1':'Australia/Sydney',
  'uefa.champions':'Europe/Zurich','uefa.europa':'Europe/Zurich',
};
const localCalendars = new Map(Object.entries(zones).map(([league,zone]) =>
  [league,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})]));
const localDate = (value,league) => localCalendars.get(league).format(new Date(value));
const dateIndex = (value,nba,league) => timestamp(nba ? easternDay(value) :
  localDate(value,league))/dayMs;

async function read(dir,...parts) {
  try { return JSON.parse(await readFile(join(dir,...parts),'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function files(dir, sub, pattern) {
  try { return (await readdir(join(dir,sub))).filter(file => pattern.test(file)).sort(); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

const datedSnapshots = async (dir,sub) => Promise.all((await files(dir,sub,dateFiles)).map(file => read(dir,sub,file)));
const seasons = async (dir,sub) => Object.fromEntries(await Promise.all((await files(dir,sub,seasonFiles))
  .map(async file => [file.slice(0,4),await read(dir,sub,file)])));
const byId = rows => new Map((rows ?? []).map(row => [String(row.id),row]));

function matchingOdds(archive,row,keys,checkScore,normalize = aliases) {
  const candidate = archive?.get(row.id);
  if (timestamp(candidate?.start) !== timestamp(row.start) ||
      keys.some((choices,i) => !choices.includes(normalize(candidate[i ? 'away' : 'home']))) ||
      checkScore && !samePair(candidate.score?.toReversed(),row.score)) return null;
  return candidate;
}

function matchingBackfill(input,row) {
  const candidate = input.backfill?.get(row.league + '-' + row.season)?.get(row.id);
  const [home,away] = row.teams;
  return sameBackfillFixture(candidate,{...row,home,away,score:row.score.toReversed()}) ? candidate : null;
}

function chooseKnownCompletion(row,observation) {
  const start = timestamp(row.start);
  if (timestamp(row.endedAt) >= start) return timestamp(row.endedAt);
  if (timestamp(observation?.endedAt) >= start) return timestamp(observation.endedAt);
  if (observation?.seen >= start) return observation.seen;
  // Old result archives contain verified finals but often lack a finish time. Do not
  // let one of those finals into a nearby kickoff where the two games may overlap.
  return start+dayMs;
}

function matchingFinal(row,observation) {
  return samePair(observation?.teams,row.teams) && samePair(observation?.score,row.score) &&
    timestamp(observation.start) === timestamp(row.start) ? observation : null;
}

function finishedRows(input,asOf) {
  const football = [], nba = [];
  // Score margins use the result archives, even when other analyses have fallback results.
  const archiveScores = new Map();
  const finalFixtures = new Map();
  for (const {game,league,seen} of input.observations ?? []) {
    if (game.status !== 'final' || !safeFixture(game) || game.exhibition || game.cupFinal) continue;
    const isNba = league.id === 'nba';
    const score = (game.extended ? game.regulationScore : game.score)?.toReversed();
    if (!scorePair(score) || isNba && score[0] === score[1]) continue;
    const key = league.id+'/'+idOf(game);
    const row = {game,league:league.id,seen,score,start:game.start,teams:fixtureTeams(game,isNba),endedAt:game.endedAt};
    const old = finalFixtures.get(key);
    if (!old || seen < old.seen || !samePair(old.score,score)) finalFixtures.set(key,row);
  }
  const seenFootball = new Set();
  const seenFootballFixtures = new Set();
  const addFootball = (league,id,raw,season,archived = false) => {
    if (!configurations.has(league) || league === 'nba' || !validTeams(raw.teams) || !scorePair(raw.score) ||
        !(timestamp(raw.start) < asOf) || raw.stage === 'qualifying') return;
    const identity = [league,raw.teams.join('/'),timestamp(raw.start)].join('/');
    if (seenFootballFixtures.has(identity)) return;
    const row = {...raw,league,id,season:Number(season)};
    const observation = matchingFinal(row,finalFixtures.get(league+'/'+id));
    const corner = input.corners[season]?.matches?.[league+'/'+id];
    const matchedCorner = samePair(corner?.teams,row.teams) && timestamp(corner.start) === timestamp(row.start) ? corner : null;
    row.neutral = !!(raw.neutral || observation?.game.neutralSite);
    const cards = input.cards?.[season]?.matches?.[cardKey(league,id)];
    const matchedCards = sameCornerGame(row,cards) ? cards : null;
    row.finished = chooseKnownCompletion({...row,endedAt:raw.endedAt ?? matchedCards?.endedAt ?? matchedCorner?.endedAt},observation);
    if (archived && !archiveScores.has(identity)) {
      const {season,teams,score,start,neutral,finished} = row;
      archiveScores.set(identity,{id,league,season,teams,score,start,neutral,finished});
    }
    row.names = row.teams.map((key,i) => teamName(input,'football',key,
      raw.names?.[i],raw.teamNames?.[key] ?? raw.teamNames?.[i],raw[i ? 'away' : 'home']?.name,
      matchedCorner?.names?.[i],matchedCorner?.teamNames?.[key] ?? matchedCorner?.teamNames?.[i],
      observation?.game[i ? 'away' : 'home']?.name,input.observedNames.football.get(key)));
    if (row.names.some(name => !name)) {
      row.teams.forEach((key,i) => {
        if (!row.names[i]) input.missingTeams.add(league+'/'+id+' 隊伍代號 '+key);
      });
      return;
    }
    seenFootballFixtures.add(identity);
    row.corners = matchedCorner;
    row.cards = matchedCards;
    if (!row.cards?.yellow && scorePair(raw.yellowCards) && scorePair(raw.redCards)) {
      row.cards = {...row.cards,yellow:raw.yellowCards,red:raw.redCards};
    }
    row.scores = footballScores(row);
    if (!raw.firstGoal && row.score.filter(Boolean).length === 1) row.firstGoal = row.teams[row.score[0] ? 0 : 1];
    const keys = row.teams.map((key,i) => [input.names.football?.[key]?.sourceName,
      input.names.football?.[key]?.english,observation?.game[i ? 'away' : 'home'].key].map(aliases).filter(Boolean));
    const archive = input.odds.get(league+'-'+season);
    row.odds = matchingOdds(archive,row,keys,true);
    const venueKeys = row.teams.map((key,i) => [
      input.names.football?.[key]?.sourceName,input.names.football?.[key]?.english,
      footballTeams[key]?.sourceName,footballTeams[key]?.english,observation?.game[i ? 'away' : 'home'].key,
    ].map(footballKey).filter(Boolean));
    row.venueOdds = matchingOdds(archive,row,venueKeys,true,footballKey);
    row.backfill = matchingBackfill(input,row);
    football.push(row);
    seenFootball.add(league+'/'+id);
  };
  for (const [season,archive] of Object.entries(input.football)) {
    for (const [key,row] of Object.entries(archive)) {
      const [league,id] = key.split('/');
      addFootball(league,id,row,season,true);
    }
  }
  for (const [key,observation] of finalFixtures) {
    const {league,game,teams,score,start,endedAt} = observation;
    if (league === 'nba' || seenFootball.has(key)) continue;
    addFootball(league,idOf(game),{teams,score,start,endedAt,stage:game.stage,half:game.periodScores?.firstHalf?.toReversed()},
      footballSeason(start));
  }
  const cover = byId(input.cover?.games);
  const seenNba = new Set();
  const validNba = ({teams,score,start}) => validTeams(teams) && scorePair(score) &&
    score[0] !== score[1] && timestamp(start) < asOf;
  const addNba = (id,raw,season) => {
    if (!validNba(raw)) return;
    const observation = matchingFinal(raw,finalFixtures.get('nba/'+id));
    const archive = input.nba[season]?.games?.[id];
    const usable = samePair(archive?.teams?.toReversed(),raw.teams) &&
      timestamp(archive.start) === timestamp(raw.start) &&
      samePair(archive.totals?.map(side => side[0]).reverse(),raw.score);
    const names = raw.teams.map((key,i) => teamName(input,'nba',key,
      raw.names?.[i],observation?.game[i ? 'away' : 'home']?.name,input.observedNames.nba.get(key)));
    if (names.some(name => !name)) {
      raw.teams.forEach((key,i) => {
        if (!names[i]) input.missingTeams.add('nba/'+id+' 隊伍代號 '+key);
      });
      return;
    }
    const row = {...raw,id,names,league:'nba',season:Number(season),neutral:!!observation?.game.neutralSite,
      detail:usable ? archive : null,periods:usable ? archive.periods.toReversed() : null};
    row.finished = chooseKnownCompletion({...row,endedAt:raw.endedAt ?? (usable ? archive.endedAt : null)},observation);
    row.scores = nbaScores(row);
    row.odds = matchingOdds(input.odds.get('nba-'+season),row,row.teams.map(key => [aliases(key)]),true);
    row.backfill = matchingBackfill(input,row);
    nba.push(row);
    seenNba.add(id);
  };
  for (const [id,game] of cover) addNba(id,{teams:[game.home,game.away],start:game.start,score:game.score?.toReversed(),
    endedAt:game.endedAt,cover:game},footballSeason(game.start));
  for (const [season,archive] of Object.entries(input.nba)) {
    for (const [id,game] of Object.entries(archive.games)) {
      const raw = {teams:game.teams?.toReversed(),start:game.start,
        score:game.totals?.map(side => side[0]).reverse(),endedAt:game.endedAt};
      if (validNba(raw)) {
        const observation = matchingFinal(raw,finalFixtures.get('nba/'+id));
        archiveScores.set('nba/'+id,{...raw,id,league:'nba',season:Number(season),
          neutral:!!(game.neutral || observation?.game.neutralSite),finished:chooseKnownCompletion(raw,observation)});
      }
      if (!seenNba.has(id)) addNba(id,raw,season);
    }
  }
  for (const [key,observation] of finalFixtures) {
    if (!key.startsWith('nba/') || seenNba.has(idOf(observation.game))) continue;
    addNba(idOf(observation.game),observation,footballSeason(observation.start));
  }
  return {football:football.sort(startOrder),nba:nba.sort(startOrder),archiveScores:Map.groupBy(archiveScores.values(),row => row.league)};
}

const displayName = value => typeof value === 'string' && value.trim() &&
  !/尚未收錄|尚未對照|隊名待確認|^(?:TBD|TBA)$/i.test(value.trim()) ? value.trim() : null;

function teamName(input,sport,key,...names) {
  return [input.names[sport]?.[key]?.taiwan,sport === 'football' && footballTeams[key]?.taiwan,...names]
    .map(displayName).find(Boolean) ?? null;
}

function listRow(row,key,input,nba,rest) {
  const side = teamSide(row,key);
  const quotes = nba ? null : fixtureQuotes(row);
  return {
    id:row.id,start:row.start,league:row.league,side,neutral:row.neutral,link:input.published?.has(row.id),
    opponent:row.names[1-side],
    score:row.scores[nba ? 'final' : 'full'],half:nba ? undefined : row.scores.half1,
    corners:row.corners?.full,yellow:row.cards?.yellow,
    spread:quotes?.spread?.line,total:quotes?.total?.line,rest,
  };
}

function daysBetween(row,next,nba) {
  if (!next) return undefined;
  const days = dateIndex(row.start,nba,row.league)-dateIndex(next.start,nba,next.league);
  return days >= 0 ? days : undefined;
}

function nbaDetails(venue,teamRows,competition,input,game,injuries,lineup) {
  const archive = input.nba[footballSeason(game.start)] ?? {players:{}};
  const localize = nbaHelpers.localizePlayer(archive,input.playerNames);
  const boxGames = competition.flatMap(row => row.detail ? [row.detail] : []);
  const playerIds = new Map();
  for (const [id,name] of Object.entries(archive.players)) {
    for (const value of [name,input.playerNames?.[id]]) if (value) playerIds.set(playerNameKey(value),id);
  }
  const candidates = new Map();
  for (const [i,name] of (lineup?.players ?? []).entries()) {
    const id = lineup.ids?.[i] ?? playerIds.get(playerNameKey(name));
    if (id) candidates.set(String(id),{name:localize(name,{id})});
  }
  for (const row of injuries ?? []) {
    const id = row.id ?? playerIds.get(playerNameKey(row.name));
    if (id) candidates.set(String(id),{name:localize(row.name,{id}),absent:/缺陣|停賽|禁賽/.test(row.status)});
  }
  const minutes = value => {
    const [whole,seconds = 0] = String(value).split(':').map(Number);
    return whole+seconds/60;
  };
  const players = [...candidates].flatMap(([id,row]) => {
    const all = boxGames.flatMap(game => game.box?.players.flatMap(team => team?.[id] ? [team[id]] : []) ?? []);
    const recent = nbaHelpers.playerForm(teamRows.flatMap(row => row.detail ? [row.detail] : []),id).recent.map(row => row.line);
    const means = lines => [mean(lines.map(line => minutes(line[0]))),
      ...[2,3,4,5,7].map(i => mean(lines.map(line => line[i])))];
    return all.length || recent.length ? [{...row,
      season:{n:all.length,values:means(all)},recent:{n:recent.length,values:means(recent)}}] : [];
  });

  const known = venue.flatMap(row => row.detail ? [{game:row.detail,side:1-teamSide(row,game.key)}] : []);
  const {tip,first,firstGoal,teamShot,races,last} = nbaHelpers.openStats(known,archive,null,[]);
  const leads = known.flatMap(({game,side}) => Number.isFinite(game.lead?.[side]) ? [game.lead[side]] : []);
  return {opening:{tip,first,firstGoal,teamShot,races,last,lead:{n:leads.length,value:mean(leads)}},
    efficiency:nbaHelpers.efficiency(known),players};
}

function savedInjuries(data,cut,localize) {
  const value = data?.value ?? data;
  const at = data?.provenance?.publishedAt ?? data?.provenance?.updatedAt;
  if (!Array.isArray(value) || at && !(timestamp(at) < cut)) return null;
  return {at:finiteDate(at) ? at : null,
    absent:value.filter(row => /缺陣|停賽|禁賽/.test(row.status ?? '')).length,
    uncertain:value.filter(row => /出賽待定|出賽未定|出賽存疑|出賽機率低/.test(row.status ?? '')).length,
    rows:localize(value).map(row => ({
      name:row.name || '姓名尚未提供',
      status:displayName(row.status),
    }))};
}

function footballContext(input,game,contextGame,contextCaptured,key,i,venue,cut,rankRows) {
  const rank = rankRows.find(row => String(row.team?.id) === key && Number.isInteger(row.rank) &&
    Number.isInteger(row.played) && Number.isFinite(row.points));
  const standings = rank ? {rank:rank.rank,points:rank.points,n:rank.played,teams:rankRows.length} : null;
  const xg = input.xg[footballSeason(game.start)];
  const values = venue.flatMap(row => {
    const entry = xg?.get(row.teams.join('/')+'/'+timestamp(row.start));
    if (!Number.isFinite(entry?.homeXg) || !Number.isFinite(entry?.awayXg)) return [];
    return [i ? [entry.awayXg,entry.homeXg] : [entry.homeXg,entry.awayXg]];
  });
  const old = contextCaptured && contextGame.pregame?.football?.xg?.[1-i]?.venue;
  const expected = values.length ? {n:values.length,values:[mean(values.map(row => row[0])),mean(values.map(row => row[1]))]} :
    old?.played === venue.length && Number.isFinite(old.xg) && Number.isFinite(old.xga) ?
      {n:old.played,values:[old.xg,old.xga]} : null;
  const team = i ? game.away : game.home;
  const rawSide = contextGame?.pregame?.football?.sides?.[1-i];
  const injuries = contextCaptured || rawSide?.injuries?.provenance ?
    savedInjuries(rawSide?.injuries,cut,rows => localizedInjuries(rows,team,input.missingFootballNames)) : null;
  const lineup = contextGame?.pregame?.lineup;
  const at = lineup?.provenance?.updatedAt ?? lineup?.firstAt;
  const players = lineup?.value?.[1-i]?.map(displayName).filter(Boolean);
  return {standings,expected,injuries,corners:cornerStats(venue,key),
    lineup:players?.length && (at ? timestamp(at) < cut : contextCaptured) ? {
      status:'先發',at,formation:lineup.formations?.[1-i],players,
    } : null};
}

function cornerLines(input,fixture,league,season,cut) {
  const row = input.cornerMarkets[season]?.matches?.[fixture.id];
  if (row?.league !== league || !samePair(row.teams,fixture.teams) || timestamp(row.start) !== timestamp(fixture.start)) return null;
  if (timestamp(row.observedAt) < cut) return {full:row.full,half:row.half,at:row.observedAt};
  if (row.first && timestamp(row.firstSeenAt) < cut) return {full:row.first.full,half:row.first.half,at:row.firstSeenAt};
  return null;
}

export function buildPregameFixture({game,league,contextGame,contextCaptured,fixtureDate,fixtureSource,updatedAt,rankRows = []},input,results,asOf) {
  const nba = league.id === 'nba';
  const keys = fixtureTeams(game,nba);
  const names = [game.home,game.away].map((team,i) => teamName(input,nba ? 'nba' : 'football',keys[i],team.name,team.sourceName));
  const kickoff = timestamp(game.start), cut = Math.min(kickoff,asOf);
  const beforeKickoff = row => (row.league !== league.id || row.id !== idOf(game) && row.id !== game.id) &&
    timestamp(row.start) < cut && row.finished < cut;
  const historical = (nba ? results.nba : results.football).filter(beforeKickoff);
  const season = footballSeason(game.start);
  const available = safeFixture(game) && validTeams(keys) && names.every(Boolean);
  const competition = available ? historical.filter(row => row.league === league.id && row.season === season) : [];
  const archivedVenue = available ? (results.archiveScores?.get(league.id) ?? []).filter(row =>
    row.season === season && !row.neutral && beforeKickoff(row)) : [];
  const fixture = {id:idOf(game),start:game.start,teams:keys};
  const archive = available ? matchingOdds(input.odds.get(league.id+'-'+season),fixture,
    [game.home,game.away].map(team => [aliases(team.key)].filter(Boolean)),false) : null;
  const captured = available && !nba && capturedFootballMarket(game,input.footballOfficial ?? {},cut-1);
  const savedTaiwan = contextCaptured ? (contextGame ?? game).odds?.taiwan : null;
  const archivedTaiwan = archive?.taiwan?.close;
  const taiwan = available && !nba && latestTaiwanMarket(...[captured,savedTaiwan,archivedTaiwan].filter(market =>
    market && (!finiteDate(market.capturedAt) || timestamp(market.capturedAt) < kickoff)));
  const current = currentMarkets({game,marketGame:contextGame,fixture,archive,taiwan,
    snapshots:available && nba ? input.nbaMarkets[season]?.games : null,
    cut,canUseMarketGame:available && contextCaptured});
  const corners = available && !nba ? cornerLines(input,fixture,league.id,season,cut) : null;
  let cards;
  if (!nba && available) {
    const assignment = input.cards?.[season]?.assignments?.[cardKey(league.id,fixture.id)];
    const assigned = sameCornerGame(fixture,assignment) && timestamp(assignment.observedAt) < cut ? assignment.referee : null;
    const international = cardLine(input.cardMarkets?.[season],league.id,fixture,cut);
    const taiwan = contextCaptured && contextGame?.odds?.taiwan?.cards?.total;
    const taiwanAvailable = validCardQuote(taiwan,'total');
    if (input.cards?.[season] || competition.some(row => row.cards?.yellow) || international || taiwanAvailable) {
      cards = {referee:refereeCardStats(assigned,input.refereeCards,season,cut),
        ...(international ? {international:{unit:international.unit,total:international.total,spread:international.spread}} : {}),
        ...(taiwanAvailable ? {taiwan:{total:taiwan}} : {})};
    }
  }
  const sides = keys.map((key,i) => {
    const rows = competition.filter(row => row.teams.includes(key));
    const venue = rows.filter(row => !row.neutral && teamSide(row,key) === i);
    const history = available ? historical.filter(row => row.teams.includes(key)) : [];
    const recent = european(league.id) && venue.length < 5 ? history.slice(0,10) : [];
    const selected = new Set([...venue,...history.slice(0,recent.length || 3)]);
    const games = history.flatMap((row,index) => selected.has(row) ? [
      listRow(row,key,input,nba,daysBetween(row,history[index+1],nba)),
    ] : []);
    const form = recent.length ? periodStats(recent,row => teamSide(row,key),'full',false) : null;
    const summary = {
      venue:nba ? nbaStats(venue,key) : footballStats(venue,key),games,
      recent:form && {...form.result,for:form.for,against:form.against,total:form.total},
      venueMarkets:venueMarkets(venue,i,nba ? 'final' : 'full'),
      scoreMargin:available ? scoreMargin(archivedVenue.filter(row => row.teams[i] === key),i,nba) : undefined,
    };
    if (!nba) {
      const teamCards = teamCardStats(venue,key,input.cardMarkets);
      if (european(league.id)) {
        const supplemental = (input.conferenceCards ?? []).filter(row => row.teams.includes(key) && beforeKickoff(row));
        teamCards.recent = recentTeamCardStats([...history,...supplemental].sort(startOrder),key);
      }
      return {...summary,...footballContext(input,game,contextGame,contextCaptured,key,i,venue,cut,rankRows),cards:teamCards};
    }

    const diff = daysBetween(fixture,history[0],true);
    const team = i ? game.away : game.home;
    const raw = contextGame?.pregame?.sides?.[1-i]?.injuries;
    const playerName = nbaHelpers.localizePlayer(input.nba[season],input.playerNames);
    const onMissing = (english,id) => {
      const name = english || '姓名尚未提供';
      input.missingNbaNames?.set(team.key+'/'+(id || playerNameKey(name)),
        team.name+'・'+name+(id ? '（編號 '+id+'）' : ''));
    };
    const injuries = savedInjuries(raw,cut,rows => rows.map(row =>
      ({...row,name:playerName(row.name,{id:row.id,onMissing})})));
    const starter = contextGame?.pregame?.lineup?.teams?.[1-i];
    const valid = starter && (starter.capturedAt ? timestamp(starter.capturedAt) < cut : contextCaptured) ? starter : null;
    return {...summary,injuries,rest:diff == null ? null : Math.max(0,diff-1),
      lineup:valid ? {status:valid.confirmed ? '確認先發' : '預計先發',at:valid.capturedAt,
        players:valid.players.map(name => playerName(name))} : null,
      nba:nbaDetails(venue,rows,competition,input,{start:game.start,key},injuries ? raw.value ?? raw : [],valid)};
  });
  const at = [...Object.values(current).flatMap(books => Object.values(books).map(lines => {
    const last = lines.at(-1);
    return last && (last.last ?? last.first ?? (contextCaptured ? updatedAt : null));
  })),corners?.at].filter(value => finiteDate(value) && timestamp(value) < cut)
    .sort((a,b) => timestamp(b)-timestamp(a))[0];
  return {
    schema:4,id:game.id,kickoff:game.start,league:league.id,season,fixtureDate,fixtureSource,
    teams:keys.toReversed(),names:names.toReversed(),updatedAt,
    ...(nba && input.nba[season] ? {meetings:nbaMeetings(input.nba[season].games,keys[1],keys[0],kickoff,
      {excludeId:game.id,asOf}).map(row => ({...row,link:input.published?.has(row.id)}))} : {}),
    marketsAt:at,code:taiwan?.code ?? contextGame?.odds?.taiwan?.code ?? archive?.taiwan?.code ?? game.odds?.taiwan?.code,
    venue:contextGame?.europe?.venue?.name ?? contextGame?.venue?.name ?? game.europe?.venue?.name ?? game.venue?.name,
    current,cornerLines:corners,cards,sides:sides.toReversed(),baseline:leagueStats(competition,nba ? 'final' : 'full'),
  };
}

async function oddsArchives(dataDir, directory) {
  const names = await files(dataDir,directory,/^[a-z0-9.]+-\d{4}\.json$/);
  return new Map(await Promise.all(names.map(async file =>
    [file.slice(0,-5),byId((await read(dataDir,directory,file))?.games)])));
}

async function loadInputs(dataDir,stamp,footballOddsFile) {
  const [today,status,daily,previews,football,xg,nba,nbaMarkets,cover,names,playerNames,odds,backfill,corners,cornerMarkets,footballOfficial,cards,cardMarkets,cardFixtures] =
    await Promise.all([read(dataDir,'today.json'),read(dataDir,'status.json'),datedSnapshots(dataDir,'daily'),
      datedSnapshots(dataDir,'football-preview'),seasons(dataDir,'football-history'),seasons(dataDir,'football-xg'),
      seasons(dataDir,'nba-tipoff'),seasons(dataDir,'nba-line-snapshots'),read(dataDir,'cover-rates','nba-games.json'),read(dataDir,'team-names.json'),
      Promise.all([read(dataDir,'nba-tipoff','player-names.json'),read(dataDir,'nba-tipoff','player-names-unlisted.json')])
        .then(([listed,unlisted]) => ({...listed,...unlisted})),
      oddsArchives(dataDir,'odds-history'),oddsArchives(dataDir,'odds-backfill'),seasons(dataDir,'football-corners'),
      seasons(dataDir,'football-corner-lines'),loadOddsSnapshots(footballOddsFile),seasons(dataDir,'football-cards'),seasons(dataDir,'football-card-lines'),
      seasons(dataDir,cardFixtureDirectory)]);
  const observations = [];
  const observedNames = {football:new Map(),nba:new Map()};
  const snapshots = [
    ...daily.filter(snapshot => snapshot.date !== today?.date).map(snapshot => ['daily',snapshot]),
    ...previews.map(snapshot => ['football-preview',snapshot]),
    ...(today ? [['daily',today]] : []),
  ];
  for (const [fixtureSource,snapshot] of snapshots) {
    const updatedAt = snapshot === today ? status?.attemptedAt :
      snapshot.snapshotAt ?? shift(snapshot.date,1)+'T00:00:00+08:00';
    const seen = timestamp(updatedAt);
    if (seen > stamp) continue;
    for (const league of snapshot.leagues ?? []) {
      if (!configurations.has(league.id)) continue;
      for (const game of league.games ?? []) if (usableFixture(game)) {
        for (const team of [game.home,game.away]) {
          const name = displayName(team.name) ?? displayName(team.sourceName);
          if (name) observedNames[league.sport].set(league.id === 'nba' ? team.key : footballTeamId(team),name);
        }
        observations.push({game,league,fixtureDate:snapshot.date,fixtureSource,seen:Number.isFinite(seen) ? seen : stamp,
          standingsAt:snapshot.standingsUpdatedAt?.[league.id] ?? (snapshot === today && status?.standings?.[league.id]?.updatedAt || updatedAt),
          updatedAt:finiteDate(updatedAt) ? updatedAt : null});
      }
    }
  }
  const lookup = (entries,key) => Object.fromEntries(Object.entries(entries).map(([season,row]) =>
    [season,new Map(Object.values(row.games ?? row).map(value => [key(value),value]))]));
  const conferenceCards = Object.entries(cardFixtures).flatMap(([season,fixtures]) => Object.entries(fixtures)
    .filter(([key]) => key.startsWith('uefa.europa.conf/')).map(([key,fixture]) => {
      const archive = cards[season]?.matches?.[key];
      const match = sameCornerGame(archive,fixture) ? archive : null;
      return {...fixture,league:'uefa.europa.conf',id:key.split('/')[1],cards:match,finished:chooseKnownCompletion({
        ...fixture,endedAt:fixture.endedAt ?? match?.endedAt})};
    }));
  return {today,observations,observedNames,football,nba,nbaMarkets,cover,odds,backfill,corners,cornerMarkets,footballOfficial,cards,cardMarkets,conferenceCards,refereeCards:indexRefereeCards(cards),names:names ?? {},playerNames:playerNames ?? {},
    xg:lookup(xg,row => [row.homeId,row.awayId,timestamp(row.start)].join('/'))};
}

function selectFixtures(observations) {
  const out = new Map();
  for (const item of observations) {
    const {game,seen,league} = item;
    const previous = out.get(game.id);
    const sameFixture = previous && timestamp(previous.game.start) === timestamp(game.start) &&
      samePair(fixtureTeams(previous.game,league.id === 'nba'),fixtureTeams(game,league.id === 'nba'));
    const kickoff = timestamp(game.start);
    const proven = seen < kickoff && game.status === 'scheduled' && !game.pregame?.locked;
    const frozen = !!game.pregame?.locked;
    if (previous && previous.seen > seen && !sameFixture) continue;
    const preferred = !previous || seen >= previous.seen ? item : previous;
    const saved = sameFixture ? previous.capture : null;
    // A real pre-start observation wins over a cold frozen fallback. Among observations, take the latest pre-start.
    const captured = proven && (!saved?.proven || saved.seen <= seen) || frozen && !saved ?
      {game,seen,proven} : saved;
    out.set(game.id,{...preferred,capture:captured});
  }
  return out;
}

function withoutVenueMarkets({sides,...body}) {
  return {...body,sides:sides?.map(({venueMarkets,games,...side}) =>
    ({...side,games:games?.map(({spread,total,...row}) => row)}))};
}

async function writeFixture(dir,id,value) {
  const file = join(dir,id+'.json');
  try {
    const prior = JSON.parse(await readFile(file,'utf8'));
    const {updatedAt,...body} = prior;
    const {updatedAt:nextAt,...next} = value;
    if (JSON.stringify(body) === JSON.stringify(next)) return false;
    // The timestamp is for this fixture's source snapshot. Old-game market repairs do not refresh it.
    if (JSON.stringify(withoutVenueMarkets(body)) === JSON.stringify(withoutVenueMarkets(next))) {
      value = {...value,updatedAt};
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const temporary = file+'.'+process.pid+'.tmp';
  await writeFile(temporary,JSON.stringify(value)+'\n');
  await rename(temporary,file);
  return true;
}

export async function writePregameData(dataDir,now = new Date(),missingFootballNames = new Map(),footballOddsFile) {
  const stamp = +now;
  const input = await loadInputs(dataDir,stamp,footballOddsFile);
  if (!input.today) return 0;
  input.missingFootballNames = missingFootballNames;
  input.missingNbaNames = new Map();
  const fixtures = selectFixtures(input.observations);
  input.missingTeams = new Set();
  input.published = new Set(fixtures.keys());
  const results = finishedRows(input,stamp);
  const tables = Map.groupBy(input.observations.filter(({league,standingsAt}) => league.sport === 'football' &&
    league.standings?.value?.length && finiteDate(standingsAt)),({league}) => league.id);
  for (const list of tables.values()) list.sort((a,b) => timestamp(b.standingsAt)-timestamp(a.standingsAt));
  const target = join(dataDir,pregameDirectory);
  await mkdir(target,{recursive:true});
  let changed = 0;
  for (const [id,item] of fixtures) {
    const {game,league} = item;
    const cut = Math.min(stamp,timestamp(game.start));
    const rankRows = (tables.get(league.id) ?? []).find(({standingsAt}) =>
      timestamp(standingsAt) < cut && footballSeason(standingsAt) === footballSeason(game.start))?.league.standings.value;
    const {updatedAt} = item;
    const captureAt = item.capture?.proven ? new Date(item.capture.seen).toISOString() : null;
    const value = buildPregameFixture({...item,rankRows,updatedAt:captureAt ?? updatedAt,contextGame:item.capture?.game,
      contextCaptured:item.capture?.proven},input,results,stamp);
    if (await writeFixture(target,id,value)) changed++;
  }
  for (const [label,missing] of [['足球傷停球員',missingFootballNames],['NBA 傷兵',input.missingNbaNames]]) {
    const names = [...missing.values()].sort((a,b) => a.localeCompare(b,'zh-TW'));
    console.log(`${label}缺少中文名 ${names.length} 人${names.length ? '\n' + names.join('\n') : ''}`);
  }
  for (const row of [...input.missingTeams].sort()) console.warn('::warning::歷史賽事缺少隊名 '+row);
  return changed;
}

export async function verifyPregameData(dataDir,today) {
  const current = new Map((today?.leagues ?? []).filter(league => configurations.has(league.id))
    .flatMap(league => (league.games ?? []).filter(usableFixture).map(game => [game.id,{game,league}])));
  for (const file of await files(dataDir,pregameDirectory,gameFile)) {
    const data = await read(dataDir,pregameDirectory,file);
    const game = current.get(data.id);
    if (![1,2,3,4].includes(data.schema) || file !== data.id+'.json' || !configurations.has(data.league) ||
        !['daily','football-preview'].includes(data.fixtureSource) ||
        data.cornerDate && !dateFiles.test(data.cornerDate+'.json') ||
        !finiteDate(data.kickoff) || !dateFiles.test(data.fixtureDate+'.json') ||
        !Array.isArray(data.teams) || data.teams.length !== 2 || data.sides?.length !== 2 ||
        game && (timestamp(game.game.start) !== timestamp(data.kickoff) ||
          game.league.id !== data.league || !samePair(fixtureTeams(game.game,data.league === 'nba'),
            data.schema === 1 ? data.teams : data.teams.toReversed()))) {
      throw new Error('單場賽前資料格式無效：'+file);
    }
    if (data.schema === 4 && Object.hasOwn(data,'meetings') &&
        (!Array.isArray(data.meetings) || data.meetings.some(row => !row || typeof row.id !== 'string' || row.id === data.id ||
          !(timestamp(row.start) < timestamp(data.kickoff)) ||
          !Array.isArray(row.teams) || !samePair(row.teams,data.teams) && !samePair(row.teams,data.teams.toReversed()) ||
          !Array.isArray(row.score) || row.score.length !== 2 ||
          row.score.some(score => !Number.isInteger(score) || score < 0)))) {
      throw new Error('單場本季交手資料格式無效：'+file);
    }
    const past = data.schema === 4 ? data.sides.flatMap(side => side.games) :
      [...data.meetings,...data.sides.flatMap(side => [...side.games,...side.recent])];
    if (past.some(row => row.id === data.id || !(timestamp(row.start) < timestamp(data.kickoff)))) {
      throw new Error('單場賽前資料包含開賽後紀錄：'+file);
    }
    if (data.schema === 4 && (past.some(row => !displayName(row.opponent)) ||
        data.marketsAt && !(timestamp(data.marketsAt) < timestamp(data.kickoff)))) {
      throw new Error('單場賽前資料包含缺少隊名的紀錄或開賽後盤口時間：'+file);
    }
    for (const {scoreMargin} of data.sides) {
      if (scoreMargin && (!Array.isArray(scoreMargin.counts) ||
          scoreMargin.counts.length !== (data.league === 'nba' ? 8 : 7) ||
          scoreMargin.counts.some(count => !Number.isSafeInteger(count) || count < 0) ||
          scoreMargin.n !== sum(scoreMargin.counts))) throw new Error('單場淨勝分布場數不符：'+file);
    }
    if (data.schema >= 3) for (const side of data.sides) {
      for (const venue of [side.venueMarkets,side.oppositeVenueMarkets].filter(Boolean)) {
        const {games,spread,total} = venue;
        const groups = [spread.favorite,spread.underdog,spread.level,total];
        if (groups.some(group => group.n !== sum(group.counts)) ||
            spread.n !== sum(groups.slice(0,3).map(group => group.n)) ||
            Math.max(spread.n,total.n) > games ||
            venue.phases && Object.entries(venue.phases).some(([market,{close,open}]) => close+open !== venue[market].n)) throw new Error('單場國際盤場數不符：'+file);
      }
    }
    current.delete(data.id);
  }
  // 缺檔只警告，不擋整批資料更新。
  if (current.size) console.warn('::warning::單場賽前資料缺少 '+[...current.keys()].join('、'));
}
