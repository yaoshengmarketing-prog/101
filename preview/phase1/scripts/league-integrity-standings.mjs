import {cbsStandings, espnStandings, espnStats, isKnownNbaTeam, nbaTeamKey, nflStandings365,
  nflStandings365Url, nflTeamKey} from './sports.mjs';
import {teamKey, teamName} from './hockey.mjs';
import {resultFields} from './match-integrity.mjs';
import {nhlApi} from './league-scoreboard-history.mjs';

export const leagueResultFields = {
  nba:resultFields.filter(field => field !== 'draws'),
  nfl:resultFields,
  nhl:['played','wins','losses','overtimeLosses','shootoutLosses','pointsFor','pointsAgainst']
};
const sizes = {nba:30,nfl:32,nhl:32};
const natural = value => Number.isInteger(value) && value >= 0;
const withId = team => ({id:team.key,name:team.name});
const knownKey = {nba:isKnownNbaTeam,nfl:nflTeamKey,nhl:teamKey};
const fromStats = entries => Object.fromEntries(entries.map(row => [row.name,row.value]));
const makeRow = (team, wins, losses, pointsFor, pointsAgainst, extra = {}) =>
  ({team:withId(team),played:wins+losses+(extra.draws ?? extra.overtimeLosses ?? 0),
    wins,losses,pointsFor,pointsAgainst,...extra});

function validate(id, rows, fields = leagueResultFields[id]) {
  if (rows.length !== sizes[id] || new Set(rows.map(row => row.team.id)).size !== sizes[id] ||
      rows.some(row => !knownKey[id](row.team.id) || !fields.every(field => natural(row[field])) ||
        row.played !== row.wins + row.losses + (row.draws ?? row.overtimeLosses ?? 0) ||
        row.shootoutLosses > row.overtimeLosses)) throw new Error('積分榜球隊或欄位不完整');
  return rows;
}

export function readEspnResultStandings(payload, league, now) {
  const from = Date.parse(payload.season?.startDate), end = Date.parse(payload.season?.endDate);
  const season = Number(payload.season?.year) - Number(league.id !== 'nfl');
  if (!Number.isInteger(season) || !Number.isFinite(from) || !Number.isFinite(end) ||
      Number(new Date(from).getUTCFullYear()) !== season || end < from || now - end > 230 * 86400000) {
    throw new Error('ESPN 積分榜球季不符');
  }
  const collect = node => [...(node.standings?.entries ?? []),...(node.children ?? []).flatMap(collect)];
  const entries = collect(payload);
  const stats = new Map(entries.map(entry => [
    league.id === 'nba' ? nbaTeamKey(entry.team.abbreviation) : nflTeamKey(entry.team.abbreviation,entry.team.id),
    fromStats(entry.stats)
  ]));
  const rows = league.id === 'nhl' ? entries.map(entry => {
    const s = fromStats(entry.stats);
    return makeRow(teamName(teamKey(entry.team.abbreviation)),s.wins,s.losses,s.pointsFor,s.pointsAgainst,
      {played:s.gamesPlayed,overtimeLosses:s.otLosses,shootoutLosses:s.shootoutLosses});
  }) : espnStandings(payload,league).map(({team,wins,losses}) => {
    const s = stats.get(team.key);
    return makeRow(team,wins,losses,s.pointsFor,s.pointsAgainst,league.id === 'nfl' ? {draws:s.ties} : {});
  });
  return {season,from,end,rows:validate(league.id,rows)};
}

function nfl365Season(payload) {
  const table = payload.standings?.find(row => row.competitionId === 352 && row.stageNum === 2);
  const competition = payload.competitions?.find(row => row.id === 352);
  const year = competition?.seasons?.find(row => row.num === table?.seasonNum)?.name;
  return Number(/^\d{4}/.exec(year)?.[0]);
}

export function readNflResultStandings(payload, season) {
  if (nfl365Season(payload) !== season) throw new Error('365scores 積分榜球季不符');
  const table = payload.standings.find(row => row.competitionId === 352 && row.stageNum === 2);
  const raw = new Map(table.rows.map(row => [nflTeamKey(row.competitor?.symbolicName),row]));
  return validate('nfl',nflStandings365(payload).map(({team,wins,losses,ties,pointsFor,pointsAgainst}) => {
    const row = raw.get(team.key);
    if (Number(row.gamesEven) !== ties || row.gamesEven == null || row.gamesEven === '' || row.gamePlayed == null) {
      throw new Error('365scores 缺少場數或和局欄位');
    }
    return makeRow(team,wins,losses,pointsFor,pointsAgainst,{played:Number(row.gamePlayed),draws:ties});
  }));
}

export function readNhlResultStandings(payload, season) {
  const rows = payload.standings ?? [];
  const seasonId = season * 10000 + season + 1;
  if (rows.some(row => row.seasonId !== seasonId || row.gameTypeId !== 2)) {
    throw new Error('NHL 官方積分榜球季或賽制不符');
  }
  return validate('nhl',rows.map(row => makeRow(teamName(teamKey(row.teamAbbrev?.default)),row.wins,row.losses,
    row.goalFor,row.goalAgainst,{played:row.gamesPlayed,overtimeLosses:row.otLosses,shootoutLosses:row.shootoutLosses})));
}

const basketballSeason = season => `${season}-${String(season+1).slice(-2)}`;
const nbaRecordFields = ['played','wins','losses'];

function readCbsResultStandings(html, season) {
  if (!html.match(/<title>[^<]+<\/title>/i)?.[0].includes(basketballSeason(season))) {
    throw new Error('CBS 積分榜球季不符');
  }
  return validate('nba',cbsStandings(html).map(({team,wins,losses}) => makeRow(team,wins,losses)),nbaRecordFields);
}

export function readBasketballReferenceTotals(html, season) {
  if (!html.match(/<title>[^<]+<\/title>/i)?.[0].includes(basketballSeason(season))) {
    throw new Error('Basketball Reference 球季不符');
  }
  function totals(id, field) {
    const body = html.match(new RegExp('<table\\b[^>]*id="' + id + '"[^>]*>([\\s\\S]*?)<\\/table>'))?.[1] ?? '';
    return new Map([...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([,row]) => {
      const code = row.match(/\/teams\/([A-Z]+)\/\d+\.html/)?.[1];
      if (!code) return [];
      const integer = key => Number(row.match(new RegExp('data-stat="' + key + '"[^>]*>\\s*(\\d+)\\s*<'))?.[1]);
      return [[nbaTeamKey(code),{played:integer('g'),points:integer(field)}]];
    }));
  }
  const forTeam = totals('totals-team','pts'), against = totals('totals-opponent','opp_pts');
  if (forTeam.size !== sizes.nba || against.size !== sizes.nba ||
      [...forTeam].some(([id,row]) => !isKnownNbaTeam(id) || !natural(row.played) || !natural(row.points) ||
        against.get(id)?.played !== row.played || !natural(against.get(id)?.points))) {
    throw new Error('Basketball Reference 得失分總數不完整');
  }
  return [...forTeam].map(([id,row]) => ({id,played:row.played,pointsFor:row.points,pointsAgainst:against.get(id).points}));
}

export async function loadResultStandings(league, now, request) {
  const url = `${espnStats}/${league.api}/standings`;
  const espn = async (suffix = '', season) => (await request(league.id + '.integrity.espn','ESPN',
    url + suffix,JSON.parse,payload => {
      const table = readEspnResultStandings(payload,league,now);
      if (season !== undefined && table.season !== season) throw new Error('ESPN 積分榜球季不符');
      return table;
    },undefined,1)).data;
  const secondary = async (source,url,decode,parse,options) => (await request(league.id + '.integrity.' + source,
    source,url,decode,parse,options,1)).data;
  if (league.id === 'nfl') {
    const [current,other] = await Promise.all([
      espn(),
      secondary('365scores',nflStandings365Url,JSON.parse,payload => {
        const season = nfl365Season(payload);
        return {season,rows:readNflResultStandings(payload,season)};
      })
    ]);
    if (!current || !other) return null;
    // 開幕前兩家可能在不同日期切換球季。新球季尚未開打時，共同比對已完成的上季。
    const primary = current.season === other.season + 1 && current.rows.every(row => row.played === 0) ?
      await espn('?season=' + other.season + '&seasontype=2',other.season) : current;
    if (!primary || primary.season !== other.season) return null;
    const fields = leagueResultFields.nfl;
    return {...primary,references:[{source:'ESPN 積分榜',rows:primary.rows,fields},
      {source:'365scores',rows:other.rows,fields}]};
  }
  const primary = await espn();
  if (!primary) return null;
  const {season,rows} = primary;
  const references = [{source:'ESPN 積分榜',rows,fields:leagueResultFields[league.id]}];
  if (league.id === 'nhl') {
    const backup = await secondary('NHL',nhlApi + 'standings/now',JSON.parse,payload => readNhlResultStandings(payload,season));
    if (!backup) return null;
    references.push({source:'NHL 官方',rows:backup,fields:leagueResultFields.nhl});
    return {...primary,references};
  }

  const [cbs,br] = await Promise.all([
    secondary('CBS Sports','https://www.cbssports.com/nba/standings/',html => html,
      html => readCbsResultStandings(html,season),{headers:{Accept:'text/html'}}),
    secondary('Basketball Reference',`https://www.basketball-reference.com/leagues/NBA_${season+1}.html`,
      html => html,html => readBasketballReferenceTotals(html,season))
  ]);
  if (!cbs || !br) return null;
  references.push({source:'CBS Sports',rows:cbs,fields:nbaRecordFields});
  const brByTeam = new Map(br.map(row => [row.id,row]));
  const cbsByTeam = new Map(cbs.map(row => [row.team.id,row]));
  const referenceLag = [];
  const sameCoverage = rows.flatMap(row => {
    const totals = brByTeam.get(row.team.id);
    const cbsPlayed = cbsByTeam.get(row.team.id).played;
    if (!totals || totals.played !== row.played || totals.played !== cbsPlayed) {
      referenceLag.push({team:row.team.name,teamId:row.team.id,espn:row.played,cbs:cbsPlayed,
        basketballReference:totals?.played ?? null});
      return [];
    }
    return [{...row,pointsFor:totals.pointsFor,pointsAgainst:totals.pointsAgainst}];
  });
  if (sameCoverage.length) references.push({source:'Basketball Reference',rows:sameCoverage,fields:['pointsFor','pointsAgainst']});
  return {...primary,references,referenceLag};
}
