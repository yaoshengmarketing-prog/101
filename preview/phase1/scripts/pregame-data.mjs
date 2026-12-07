import {mkdir, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {day, easternDay, hasPendingTeam, leagues, shift} from './sports.mjs';
import {footballSeason} from './football-pregame.mjs';
import {localizedInjuries, playerNameKey} from './football-player-names.mjs';
import {comparison, footballScores, footballStats, highestNbaQuarters, leagueTotals, mean, nbaPeriods, nbaScores, nbaStats, periodStats, scorePair, sum, tally, teamSide} from './pregame-metrics.mjs';
import {books, currentMarkets, footballSpreadBaseline, marketReplay, markets, nbaLeagueResults, snapshotFor} from './pregame-markets.mjs';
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

function matchingOdds(archive,row,keys,checkScore) {
  const candidate = archive?.get(row.id);
  if (timestamp(candidate?.start) !== timestamp(row.start) ||
      keys.some((choices,i) => !choices.includes(aliases(candidate[i ? 'away' : 'home']))) ||
      checkScore && !samePair(candidate.score?.toReversed(),row.score)) return null;
  return candidate;
}

function matchingLine(candidate,row) {
  return timestamp(candidate?.start) === timestamp(row.start) &&
    samePair([String(candidate.homeId),String(candidate.awayId)],row.teams) &&
    samePair([candidate.homeGoals,candidate.awayGoals],row.score) ? candidate : null;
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

function finishedRows(input,asOf) {
  const football = [], nba = [];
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
  const domestic = league => !league.startsWith('uefa.');
  const seenFootball = new Set();
  const seenFootballFixtures = new Set();
  const addFootball = (league,id,raw,season) => {
    if (!configurations.has(league) || league === 'nba' || !validTeams(raw.teams) || !scorePair(raw.score) ||
        !(timestamp(raw.start) < asOf) || raw.stage === 'qualifying') return;
    const identity = [league,raw.teams.join('/'),timestamp(raw.start)].join('/');
    if (seenFootballFixtures.has(identity)) return;
    seenFootballFixtures.add(identity);
    const row = {...raw,league,id,season:Number(season),stage:raw.stage ?? (domestic(league) ? 'regular-season' : null)};
    const known = finalFixtures.get(league+'/'+id);
    const observation = samePair(known?.teams,row.teams) && samePair(known?.score,row.score) &&
      timestamp(known.start) === timestamp(row.start) ? known : null;
    row.neutral = !!(raw.neutral || observation?.game.neutralSite);
    row.finished = chooseKnownCompletion(row,observation);
    row.scores = footballScores(row);
    if (!raw.firstGoal && row.score.filter(Boolean).length === 1) row.firstGoal = row.teams[row.score[0] ? 0 : 1];
    const keys = row.teams.map((key,i) => [input.names.football?.[key]?.sourceName,
      input.names.football?.[key]?.english,observation?.game[i ? 'away' : 'home'].key].map(aliases).filter(Boolean));
    row.odds = matchingOdds(input.odds.get(league+'-'+season),row,keys,true);
    row.taiwanLine = matchingLine(input.footballLines[season]?.get(league+'/'+id),row);
    if (raw.internationalLine && matchingLine(raw.internationalLine,row)) row.internationalLine = raw.internationalLine;
    football.push(row);
    seenFootball.add(league+'/'+id);
  };
  for (const [season,archive] of Object.entries(input.football)) {
    for (const [key,row] of Object.entries(archive)) {
      const [league,id] = key.split('/');
      addFootball(league,id,row,season);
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
  const addNba = (id,raw,season) => {
    if (!validTeams(raw.teams) || !scorePair(raw.score) || raw.score[0] === raw.score[1] || !(timestamp(raw.start) < asOf)) return;
    const known = finalFixtures.get('nba/'+id);
    const observation = samePair(known?.teams,raw.teams) && samePair(known?.score,raw.score) &&
      timestamp(known.start) === timestamp(raw.start) ? known : null;
    const archive = input.nba[season]?.games?.[id];
    const usable = samePair(archive?.teams?.toReversed(),raw.teams) &&
      timestamp(archive.start) === timestamp(raw.start) &&
      samePair(archive.totals?.map(side => side[0]).reverse(),raw.score);
    const row = {...raw,id,league:'nba',season:Number(season),neutral:!!observation?.game.neutralSite,
      detail:usable ? archive : null,periods:usable ? archive.periods.toReversed() : null};
    row.finished = chooseKnownCompletion({...row,endedAt:raw.endedAt ?? (usable ? archive.endedAt : null)},observation);
    row.scores = nbaScores(row);
    row.snapshot = snapshotFor(input.nbaMarkets[season]?.games,row);
    row.odds = matchingOdds(input.odds.get('nba-'+season),row,row.teams.map(key => [aliases(key)]),true);
    row.taiwanLine = matchingLine(input.nbaLines[season]?.get(id),row);
    const line = cover.get(id);
    if (line === raw.cover || timestamp(line?.start) === timestamp(row.start) &&
        samePair([line.home,line.away],row.teams) && samePair(line.score?.toReversed(),row.score)) {
      row.internationalLine = {
        spread:line?.spread?.source === 'espn-draftkings' ? line.spread.home : null,
        total:line?.total?.source === 'espn-draftkings' ? line.total.line : null,
      };
    }
    nba.push(row);
    seenNba.add(id);
  };
  for (const [id,game] of cover) addNba(id,{teams:[game.home,game.away],start:game.start,score:game.score?.toReversed(),
    endedAt:game.endedAt,cover:game},footballSeason(game.start));
  for (const [season,archive] of Object.entries(input.nba)) {
    for (const [id,game] of Object.entries(archive.games)) {
      if (seenNba.has(id)) continue;
      addNba(id,{teams:game.teams?.toReversed(),start:game.start,
        score:game.totals?.map(side => side[0]).reverse(),endedAt:game.endedAt},season);
    }
  }
  for (const [key,observation] of finalFixtures) {
    if (!key.startsWith('nba/') || seenNba.has(idOf(observation.game))) continue;
    addNba(idOf(observation.game),observation,footballSeason(observation.start));
  }
  return {football:football.sort(startOrder),nba:nba.sort(startOrder)};
}

const chinese = (value,fallback = '尚未收錄') =>
  typeof value === 'string' && !/[A-Za-z]/.test(value) && /\p{Script=Han}/u.test(value) ? value : fallback;
const nameTag = (input,key,sport) => chinese(input.names[sport]?.[key]?.taiwan, '隊名尚未收錄');
const gameName = team => chinese(team?.name?.replace(/^AC(?=米蘭)/,'ＡＣ'),'隊名尚未收錄');

function listRow(row,key,input,nba,rows) {
  const side = teamSide(row,key);
  const next = rows[rows.indexOf(row)+1];
  const rest = next && dateIndex(row.start,nba,row.league)-dateIndex(next.start,nba,next.league)-1;
  return {
    id:row.id,start:row.start,league:row.league,side,neutral:row.neutral,link:input.published?.has(row.id),
    opponent:nameTag(input,row.teams[1-side],nba ? 'nba' : 'football'),scores:row.scores,
    ...(Number.isSafeInteger(rest) && rest >= 0 ? {rest} : {}),
    ...(nba ? {highest:highestNbaQuarters(row)} : {}),
    ...(row.firstGoal ? {first:row.firstGoal === key ? '本隊' : '對手'} : {}),
    ...(row.detail?.race ? {race:row.detail.race.map(value => [0,1].includes(value) ?
      (value === 1-side ? '本隊' : '對手') : null)} : {}),
  };
}

function nbaDetails(rows,allRows,input,game) {
  const archive = input.nba[footballSeason(game.start)] ?? {players:{}};
  const playerNames = input.playerNames;
  const localize = nbaHelpers.localizePlayer(archive,playerNames);
  const player = id => localize(archive.players[id],{id});
  const knownRows = rows.flatMap(row => row.detail ? [{game:row.detail,side:1-teamSide(row,game.key)}] : []);
  const openRows = rows.map(row => ({game:row.detail ?? {race:[],teamShots:[]},side:1-teamSide(row,game.key)}));
  const opening = nbaHelpers.openStats(openRows,archive,game.lineup,game.injuries,player);
  const labelPerson = row => row && {name:localize(row.name ?? archive.players[row.id],{id:row.id}),
    label:row.label,rate:row.rate};
  const {jumper,primary,backup,otherCenter,...rest} = opening;
  const efficiency = nbaHelpers.efficiency(knownRows);
  const previous = knownRows.find(row => row.game.box?.players[row.side]);
  const starters = Object.entries(previous?.game.box.players[previous.side] ?? {}).flatMap(([id,row]) =>
    row?.[1] ? [player(id)] : []);
  const players = nbaHelpers.mainPlayers(knownRows,game.lineup,archive,playerNames,game.injuries).flatMap(id => {
    const {recent,absent,count,medians,quartiles,thresholds} = nbaHelpers.playerForm(allRows.flatMap(row => row.detail ? [row.detail] : []),id);
    const details = ({game,side}) => [game.start,nameTag(input,game.teams[1-side],'nba')];
    return count || absent.length ? [{name:player(id),count,medians,quartiles,thresholds,
      recent:recent.map(row => [...details(row),...row.line]),absent:absent.map(details)}] : [];
  });
  const leads = (list,side) => list.flatMap(row => row.detail?.lead ? [row.detail.lead[1-side(row)]] : []);
  const getLead = list => {
    const values = leads(list,row => teamSide(row,game.key));
    return {n:values.length,mean:mean(values),
      bins:[5,10,15,20,Infinity].map((end,i,ends) => values.filter(n => n <= end && (i === 0 || n > ends[i-1])).length),
      thresholds:[10.5,12.5,15.5,17.5,20.5].map(line => [line,list.filter(row => row.detail?.lead &&
        Math.max(...row.detail.lead) > line).length])};
  };
  const firstQuarter = nbaHelpers.firstQuarter(knownRows);
  const box = knownRows.flatMap(({game,side}) => game.box?.teams?.[side] ? [game.box.teams[side]] : []);
  return {opening:{...rest,jumper:labelPerson(jumper),primary:labelPerson(primary),backup:labelPerson(backup),
    otherCenter:labelPerson(otherCenter),firstPlayers:{...rest.firstPlayers,rows:rest.firstPlayers.rows.map(([id,n]) => [player(id),n])},
    goalPlayers:{...rest.goalPlayers,rows:rest.goalPlayers.rows.map(([id,n]) => [player(id),n])}},
    efficiency,firstQuarter,box:{n:box.length,values:[0,1,2,3].map(i => mean(box.map(row => row[i])))},
    lead:[getLead(rows),getLead(rows.slice(0,10))],players,starters:starters.length ? {at:previous.game.start,players:starters} : null};
}

function teamsRest(rows,game,league,nba) {
  const dates = rows.map(row => dateIndex(row.start,nba,row.league));
  const diff = dateIndex(game.start,nba,league)-dates[0];
  if (!Number.isInteger(diff) || diff < 1) return null;
  const key = game.key, side = game.home ? 0 : 1;
  const venue = rows.findIndex(row => row.neutral || teamSide(row,key) !== side);
  return {
    days:diff-1,week:rows.filter(row => timestamp(game.start)-timestamp(row.start) <= 7*dayMs).length,
    ...(nba ? {threeInFour:dateIndex(game.start,nba,league)-dates[1] <= 3,
      fourInFive:dateIndex(game.start,nba,league)-dates[2] <= 4,
      streak:game.neutral ? null : venue === -1 ? rows.length+1 : venue+1} : {}),
  };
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
      status:chinese(row.status),chance:Number.isFinite(row.chance) ? row.chance : null,
      returnDate:/^\d{4}-\d\d-\d\d$/.test(row.returnDate ?? '') ? row.returnDate : null,
    }))};
}

const goalPair = (row,key) => row.score[teamSide(row,key)];
function footballContext(input,game,contextGame,contextCaptured,gameRows,keys,cut,rankRows) {
  return keys.map((key,i) => {
    const rows = gameRows[i], points = sum(rows.map(row => {
      const own = goalPair(row,key), other = sum(row.score)-own;
      return own > other ? 3 : own === other ? 1 : 0;
    }));
    const rank = rankRows.find(row => String(row.team?.id) === key && Number.isInteger(row.rank) &&
      Number.isInteger(row.played) && Number.isFinite(row.points));
    const xg = input.xg[footballSeason(game.start)];
    const getMean = list => {
      const values = list.flatMap(row => {
        const value = xg?.get(row.teams.join('/') + '/' + timestamp(row.start));
        const side = teamSide(row,key);
        return value ? [side ? [value.awayXg,value.homeXg] : [value.homeXg,value.awayXg]] : [];
      });
      return {n:values.length,values:[mean(values.map(row => row[0])),mean(values.map(row => row[1]))]};
    };
    const rawSide = contextGame?.pregame?.football?.sides?.[1-i];
    // Some older collectors only retained the aggregate xG. Use it solely from a pre-kickoff snapshot.
    const old = rawSide && contextGame.pregame.football?.xg?.[1-i];
    const expected = [getMean(rows),getMean(rows.filter(row => !row.neutral && teamSide(row,key) === i)),getMean(rows.slice(0,5))];
    for (const [index,field] of ['season','venue','recent'].entries()) {
      const value = old?.[field];
      if (!expected[index].n && value?.played >= 0 && Number.isFinite(value.xg) && Number.isFinite(value.xga)) {
        expected[index] = {n:value.played,values:[value.xg,value.xga]};
      }
    }
    const first = rows.filter(row => row.firstGoal === key).map(row => listRow(row,key,input,false,rows));
    const standings = rank ? {rank:rank.rank,points:rank.points,n:rank.played,teams:rankRows.length,
      perGame:rank.played ? mean([rank.points/rank.played]) : null} :
      rows.length ? {rank:null,points,perGame:mean([points/rows.length]),n:rows.length} : null;
    const team = i ? game.away : game.home;
    const injuries = contextCaptured ? savedInjuries(rawSide?.injuries,cut,rows =>
      localizedInjuries(rows,team,input.missingFootballNames)) : null;
    return {standings,expected,first,injuries};

  });
}

export function buildPregameFixture({game,league,contextGame,contextCaptured,fixtureDate,fixtureSource,updatedAt,rankRows = []},input,results,asOf) {
  const nba = league.id === 'nba';
  const keys = fixtureTeams(game,nba);
  const kickoff = timestamp(game.start), cut = Math.min(kickoff,asOf);
  const historical = (nba ? results.nba : results.football).filter(row =>
    row.id !== idOf(game) && row.id !== game.id && timestamp(row.start) < cut && row.finished < cut);
  const stage = game.stage ?? (league.id.startsWith('uefa.') ? 'league-phase' : 'regular-season');
  const season = footballSeason(game.start);
  const available = safeFixture(game) && validTeams(keys);
  const competition = available ? historical.filter(row => row.league === league.id && row.season === season &&
    (nba || row.stage === stage && !row.neutral)) : [];
  const teamRows = keys.map(key => competition.filter(row => teamSide(row,key) !== -1));
  const recent = available ? keys.map(key => historical.filter(row => row.teams.includes(key))) : [[],[]];
  const fixture = {id:idOf(game),start:game.start,teams:keys};
  // The frozen archive has no per-price timestamp for older fixtures. Match both teams and kickoff.
  const archive = available ? matchingOdds(input.odds.get(league.id+'-'+season),fixture,
    [game.home,game.away].map(team => [aliases(team.key)].filter(Boolean)),false) : null;
  const current = currentMarkets({game,marketGame:contextGame,fixture,archive,
    snapshots:available && nba ? input.nbaMarkets[season]?.games : null,
    cut,canUseMarketGame:available && !!contextGame});
  const latest = market => Object.fromEntries(books.map(book => [book,current[market][book].at(-1)]));
  const teamTotals = !nba ? Object.fromEntries(books.map(book => [book,keys.map((key,i) => {
    const archived = archive?.[book]?.close?.markets;
    const captured = contextGame?.odds?.[book]?.markets;
    const markets = Array.isArray(captured) ? captured : Array.isArray(archived) ? archived : [];
    const lines = [...new Set(markets.filter(row => row.play === (i ? '客隊大小' : '主隊大小') &&
      Number.isFinite(row.threshold)).map(row => row.threshold))];
    return lines.map(line => ({line,replay:tally(teamRows[i].filter(row => teamSide(row,key) === i)
      .map(row => comparison(row.score[i]-line)),3)}));
  })])) : null;
  const summaries = teamRows.map((rows,i) => {
    const key = keys[i];
    const venue = rows.filter(row => !row.neutral && teamSide(row,key) === i);
    const scopes = nba ? {venue,season:rows,recent:rows.slice(0,10)} : {venue,season:rows};
    const marketsByBook = Object.fromEntries(markets.map(market => [market,Object.fromEntries(books.map(book =>
      [book,marketReplay(rows,key,i,market,book,current[market][book].at(-1),nba)]))]));
    return {
      scopes:Object.fromEntries(Object.entries(scopes).map(([code,list]) =>
        [code,nba ? nbaStats(list,key,code === 'season') : footballStats(list,key)])),
      games:rows.map(row => listRow(row,key,input,nba,rows)),
      recent:recent[i].slice(0,10).map(row => listRow(row,key,input,nba,recent[i])),
      next:(input.schedule ?? []).filter(row => row.game.status === 'scheduled' && safeFixture(row.game) &&
        (row.league.id === 'nba') === nba && timestamp(row.game.start) > kickoff &&
        fixtureTeams(row.game,nba).includes(key)).sort((a,b) => timestamp(a.game.start)-timestamp(b.game.start))
        .slice(0,3).map(({game,league}) => {
          const teams = fixtureTeams(game,nba), side = teams.indexOf(key);
          return {id:game.id,start:game.start,league:league.id,side,opponent:gameName(side ? game.home : game.away)};
        }),
      markets:marketsByBook,
      ...(!nba ? {bothByVenue:[0,1].map(place =>
        periodStats(rows.filter(row => teamSide(row,key) === place),() => place,'full',false).both)} : {}),
      rest:teamsRest(recent[i],{start:game.start,key,home:i === 0,neutral:game.neutralSite},league.id,nba),
    };
  });
  const meetingRows = available ? historical.filter(row => keys.every(key => row.teams.includes(key))) : [];
  const meetings = meetingRows.slice(0,12).map(row => listRow(row,keys[0],input,nba,meetingRows));
  const lineup = contextGame?.pregame?.lineup;
  const playerName = nbaHelpers.localizePlayer(input.nba[season],input.playerNames);
  const sides = nba ? summaries.map((summary,i) => {
    const team = i ? game.away : game.home;
    const rawInjuries = contextGame?.pregame?.sides?.[1-i]?.injuries;
    const onMissing = (english,id) => {
      const name = english || '姓名尚未提供';
      input.missingNbaNames?.set(team.key+'/'+(id || playerNameKey(name)),
        team.name+'・'+name+(id ? '（編號 '+id+'）' : ''));
    };
    const injuries = savedInjuries(rawInjuries,cut,rows => rows.map(row =>
      ({...row,name:playerName(row.name,{id:row.id,onMissing})})));
    const starter = lineup?.teams?.[1-i];
    const validLineup = starter && (!starter.capturedAt || timestamp(starter.capturedAt) < cut) ? starter : null;
    return {...summary,injuries,lineup:validLineup ? {
      status:validLineup.confirmed ? '確認' : '預計',at:validLineup.capturedAt,
      players:validLineup.players.map(name => playerName(name)),
    } : null,nba:nbaDetails(teamRows[i],competition,input,{start:game.start,key:keys[i],lineup:validLineup,
      injuries:injuries ? rawInjuries.value ?? rawInjuries : []})};
  }) : (() => {
    const contexts = footballContext(input,game,contextGame,contextCaptured,teamRows,keys,cut,rankRows);
    return summaries.map((summary,i) => ({...summary,...contexts[i],lineup:lineup?.value?.[1-i] &&
      (contextCaptured || timestamp(lineup.firstAt ?? lineup.provenance?.updatedAt) < cut) ? {
      status:'先發',formation:lineup.formations?.[1-i],players:lineup.value[1-i].map(name => chinese(name,'姓名尚未收錄')),
    } : null}));
  })();
  const baseline = !nba ? ['full','half1','half2'].map(period =>
    keys.map((_,i) => periodStats(competition,() => i,period,false))) : null;
    const halfTable = nba ? null : [...Map.groupBy(competition.flatMap(row => row.scores.half1 ? row.teams.map((id,j) =>
      [id,row.scores.half1[j]-row.scores.half1[1-j]]) : []),([id]) => id)].map(([id,rows]) =>
      [id,rows.length,sum(rows.map(([,delta]) => delta > 0 ? 3 : delta === 0 ? 1 : 0))])
      .sort((a,b) => b[2]-a[2]);
  return {
    schema:2,id:game.id,kickoff:game.start,league:league.id,season,fixtureDate,fixtureSource,cornerDate:input.cornerDates.get(league.id+'/'+game.id),
    // The calculation inputs use historical home/away indices. Export fixture comparisons in card order.
    teams:keys.toReversed(),names:[gameName(game.away),gameName(game.home)],updatedAt,
    current,sides:sides.toReversed(),baseline:baseline?.map(pair => pair.toReversed()) ?? null,meetings,
    teamTotals:teamTotals && Object.fromEntries(books.map(book => [book,teamTotals[book].toReversed()])),
    restDifference:sides.every(side => side.rest) ? sides[0].rest.days-sides[1].rest.days : null,
    ...(halfTable ? {halfTable:halfTable.map(([id,n,points]) => [nameTag(input,id,'football'),n,points])} : {}),
    ...(nba ? {leagueAverages:Object.fromEntries(nbaPeriods.map(period => {
      const full = period === 'reg' || period === 'final';
      return [period,{...leagueTotals(competition,period,full ? latest('total') : {}),
        ...(full ? nbaLeagueResults(competition,period,latest('spread')) : {})}];
    }))} : {
      lineBaseline:{total:leagueTotals(competition,'full',latest('total')).over,
        spread:Object.fromEntries(books.map(book => [book,footballSpreadBaseline(competition,latest('spread')[book])]))},
      savedMeetings:(contextGame?.pregame?.football?.meetings ?? []).filter(row => row.date < day(cut) && !meetings.some(meeting =>
        day(meeting.start) === row.date && row.homeGoals === meeting.scores.full[0] && row.awayGoals === meeting.scores.full[1]))
        .map(row => [row.date,gameName(row.home),gameName(row.away),row.homeGoals,row.awayGoals]),
    }),
  };
}

async function loadInputs(dataDir,stamp) {
  const [today,status,daily,previews,football,xg,nba,nbaMarkets,footballLines,nbaLines,cover,names,playerNames,oddsFiles] =
    await Promise.all([read(dataDir,'today.json'),read(dataDir,'status.json'),datedSnapshots(dataDir,'daily'),
      datedSnapshots(dataDir,'football-preview'),seasons(dataDir,'football-history'),seasons(dataDir,'football-xg'),
      seasons(dataDir,'nba-tipoff'),seasons(dataDir,'nba-line-snapshots'),seasons(dataDir,'football-lines'),
      seasons(dataDir,'nba-lines'),read(dataDir,'cover-rates','nba-games.json'),read(dataDir,'team-names.json'),
      read(dataDir,'nba-tipoff','player-names.json'),
      files(dataDir,'odds-history',/^[a-z0-9.]+-\d{4}\.json$/)]);
  const odds = new Map(await Promise.all(oddsFiles.map(async file =>
    [file.slice(0,-5),byId((await read(dataDir,'odds-history',file))?.games)])));
  const observations = [];
  const cornerDates = new Map(previews.flatMap(snapshot => Object.keys(snapshot.corners ?? {}).map(id => [id,snapshot.date])));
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
        observations.push({game,league,fixtureDate:snapshot.date,fixtureSource,seen:Number.isFinite(seen) ? seen : stamp,
          standingsAt:snapshot.standingsUpdatedAt?.[league.id] ?? (snapshot === today && status?.standings?.[league.id]?.updatedAt || updatedAt),
          updatedAt:finiteDate(updatedAt) ? updatedAt : null});
      }
    }
  }
  const lookup = (entries,key) => Object.fromEntries(Object.entries(entries).map(([season,row]) =>
    [season,new Map(Object.values(row.games ?? row).map(value => [key(value),value]))]));
  return {today,observations,cornerDates,football,nba,nbaMarkets,cover,odds,names:names ?? {},playerNames:playerNames ?? {},
    footballLines:lookup(footballLines,row => row.league+'/'+row.id),nbaLines:lookup(nbaLines,row => row.id),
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

async function writeFixture(dir,id,value) {
  const file = join(dir,id+'.json');
  const text = JSON.stringify(value)+'\n';
  try {
    const prior = JSON.parse(await readFile(file,'utf8'));
    const {updatedAt,...body} = prior;
    const {updatedAt:nextAt,...next} = value;
    if (JSON.stringify(body) === JSON.stringify(next)) return false;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const temporary = file+'.'+process.pid+'.tmp';
  await writeFile(temporary,text);
  await rename(temporary,file);
  return true;
}

export async function writePregameData(dataDir,now = new Date(),missingFootballNames = new Map()) {
  const stamp = +now;
  const input = await loadInputs(dataDir,stamp);
  if (!input.today) return 0;
  input.missingFootballNames = missingFootballNames;
  input.missingNbaNames = new Map();
  const fixtures = selectFixtures(input.observations);
  input.schedule = [...fixtures.values()];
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
    const value = buildPregameFixture({...item,rankRows,contextGame:item.capture?.game,
      contextCaptured:item.capture?.proven},input,results,stamp);
    if (await writeFixture(target,id,value)) changed++;
  }
  for (const [label,missing] of [['足球傷停球員',missingFootballNames],['NBA 傷兵',input.missingNbaNames]]) {
    const names = [...missing.values()].sort((a,b) => a.localeCompare(b,'zh-TW'));
    console.log(`${label}缺少中文名 ${names.length} 人${names.length ? '\n' + names.join('\n') : ''}`);
  }
  return changed;
}

export async function verifyPregameData(dataDir,today) {
  const current = new Map((today?.leagues ?? []).filter(league => configurations.has(league.id))
    .flatMap(league => (league.games ?? []).filter(usableFixture).map(game => [game.id,{game,league}])));
  for (const file of await files(dataDir,pregameDirectory,gameFile)) {
    const data = await read(dataDir,pregameDirectory,file);
    const game = current.get(data.id);
    if (![1,2].includes(data.schema) || file !== data.id+'.json' || !configurations.has(data.league) ||
        !['daily','football-preview'].includes(data.fixtureSource) ||
        data.cornerDate && !dateFiles.test(data.cornerDate+'.json') ||
        !finiteDate(data.kickoff) || !dateFiles.test(data.fixtureDate+'.json') ||
        !Array.isArray(data.teams) || data.teams.length !== 2 || data.sides?.length !== 2 ||
        game && (timestamp(game.game.start) !== timestamp(data.kickoff) ||
          game.league.id !== data.league || !samePair(fixtureTeams(game.game,data.league === 'nba'),
            data.schema === 2 ? data.teams.toReversed() : data.teams))) {
      throw new Error('單場賽前資料格式無效：'+file);
    }
    const past = [...data.meetings,...data.sides.flatMap(side => [...side.games,...side.recent])];
    if (past.some(row => row.id === data.id || !(timestamp(row.start) < timestamp(data.kickoff)))) {
      throw new Error('單場賽前資料包含開賽後紀錄：'+file);
    }
    for (const side of data.sides) for (const market of markets) for (const book of books) {
      if (!side.markets[market][book].result.every(row => row.valid + row.missing + row.noScore === side.games.length)) {
        throw new Error('單場原線場數不符：'+file);
      }
    }
    current.delete(data.id);
  }
  // 缺檔只警告，不擋整批資料更新；頁面會顯示尚未收錄。
  if (current.size) console.warn('::warning::單場賽前資料缺少 '+[...current.keys()].join('、'));
}
