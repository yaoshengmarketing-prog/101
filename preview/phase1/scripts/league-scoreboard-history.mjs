import {mkdir, readFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {easternDay, espnGames, espnSite, hasPendingTeam, isNbaCupFinal, leagues, nflTeamKey, shift} from './sports.mjs';
import {espnHockey, leagueHockey} from './hockey.mjs';
import {nbaScheduleMonths} from './nba-pregame.mjs';
import {rememberStandingGame} from './football-standings-history.mjs';
import {repairResults, writeJsonAtomic} from './match-integrity.mjs';

export const resultLeagues = {
  nba:leagues.find(league => league.id === 'nba'),
  nfl:leagues.find(league => league.id === 'nfl'),
  nhl:{id:'nhl',name:'NHL',api:'hockey/nhl'}
};

const pageLimit = 500;
const dailyLimit = 14;
const dayMs = 86400000;
const scorePair = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0);

export async function readResultFile(file) {
  return readFile(file,'utf8').then(JSON.parse,error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

export function scoreboardResults(payload, league, from, through) {
  if (!Array.isArray(payload?.events)) throw new Error('找不到 ESPN 逐場比分');
  const events = payload.events.filter(event => {
    const competition = event.competitions?.[0];
    const start = Date.parse(league.id === 'nhl' ? competition?.date ?? event.date : event.date);
    const stage = Number(event.season?.type);
    return start >= from && start <= through && (stage === 2 || league.id === 'nhl' && stage === 3) &&
      (league.id !== 'nba' || !isNbaCupFinal(competition));
  });
  const parsed = league.id === 'nhl' ? espnHockey({events}) : espnGames({events},league);
  const metadata = new Map(events.map(event => [String(event.id),event]));
  return parsed.flatMap(game => {
    const event = metadata.get(game.id), competition = event.competitions?.[0];
    const type = competition?.status?.type ?? event.status?.type;
    const teams = game.teams ?? [game.away.key,game.home.key];
    if (hasPendingTeam(game) || game.away?.unmapped || game.home?.unmapped ||
        !teams.every(Boolean) || teams[0] === teams[1]) return [];
    if (game.status === 'final' && (type?.completed !== true || !scorePair(game.score) ||
        /ABANDON|FORFEIT|SUSPEND|DELAY|CANCEL|POSTPON/i.test(type.name ?? '') ||
        league.id !== 'nfl' && game.score[0] === game.score[1])) {
      throw new Error('ESPN 終場比分無法確認：' + game.id);
    }
    const year = Number(event.season.year) - Number(league.id !== 'nfl');
    if (!/^\d+$/.test(game.id) || !Number.isInteger(year)) throw new Error('ESPN 場次或球季不明');
    return [{...game,teams,season:year,endedAt:competition?.endDate ?? event.endDate,
      ...(league.id === 'nfl' ? {stage:'regular-season'} : {})}];
  });
}

export async function leagueScoreboard(league, from, through, request, log = console.warn) {
  if (from > through) return {complete:true,games:[]};
  const first = easternDay(from), last = easternDay(through);
  const months = nbaScheduleMonths(first,last);
  if (months.length > 12) throw new Error('逐場比分掃描不得超過一個球季');
  const page = async (date, monthly) => {
    const url = `${espnSite}/${league.api}/scoreboard?dates=${date.replaceAll('-','')}&limit=${pageLimit}`;
    return (await request(`${league.id}.history-scoreboard.${date}`,'ESPN',url,JSON.parse,payload => {
      if (!Array.isArray(payload?.events)) throw new Error('找不到 ESPN 逐場比分');
      return payload.events.length >= pageLimit ? (monthly ? {truncated:true} : null) : {games:scoreboardResults(payload,league,from,through)};
    },undefined,1)).data;
  };
  const results = await Promise.all(months.map(date => page(date,true)));
  const days = [];
  for (const [i,result] of results.entries()) {
    if (!result?.truncated) continue;
    const month = months[i];
    for (let date = month === first.slice(0,7) ? first : month + '-01';
      date.startsWith(month) && date <= last; date = shift(date,1)) days.push(date);
  }
  const daily = await Promise.all(days.slice(0,dailyLimit).map(date => page(date,false)));
  const complete = results.every(row => row?.games || row?.truncated) &&
    days.length <= dailyLimit && daily.every(row => row?.games);
  if (!complete) log(`::warning::${league.id.toUpperCase()} 部分逐場比分未取得或達到掃描上限，沿用已保存的比分`);
  const games = new Map([...results,...daily].flatMap(row => (row?.games ?? []).map(game => [game.id,game])));
  return {complete,games:[...games.values()]};
}

export async function saveNflResults(dataDir, season, games, {dryRun = false} = {}) {
  const file = join(dataDir,'nfl-history',season + '.json');
  const prior = await readResultFile(file);
  const archive = {...prior};
  const changes = repairResults(archive,games,{
    keyFor:game => 'nfl/' + game.id,
    store:(rows,game) => game.season === season && rememberStandingGame(rows,resultLeagues.nfl,game)
  });
  if (!dryRun && !isDeepStrictEqual(archive,prior ?? {})) {
    await mkdir(dirname(file),{recursive:true});
    await writeJsonAtomic(file,archive,2);
  }
  return {...changes,archive};
}

export async function verifyNflResults(file,name) {
  const archive = await readResultFile(file);
  const season = Number(name.match(/^(\d{4})\.json$/)?.[1]);
  if (!season || !archive || Array.isArray(archive) || Object.entries(archive).some(([key,game]) => {
    if (!Number.isFinite(Date.parse(game?.start))) return true;
    const date = easternDay(game.start);
    return !/^nfl\/\d+$/.test(key) || game.stage !== 'regular-season' ||
      Number(date.slice(0,4)) - Number(date.slice(5,7) < '07') !== season ||
      !Array.isArray(game.teams) || game.teams.length !== 2 || game.teams[0] === game.teams[1] ||
      game.teams.some(id => !nflTeamKey(undefined,id)) || !scorePair(game.score);
  })) throw new Error('NFL 逐場比分格式無效：' + name);
}

export const nhlApi = 'https://api-web.nhle.com/v1/';

export async function loadNhlSchedule(date, request, attempts = 1, item = 'hockey.check.schedule.' + date) {
  return (await request(item,'NHL',nhlApi + 'schedule/' + date,JSON.parse,payload => {
    if (!Array.isArray(payload?.gameWeek)) throw new Error('找不到冰球賽程');
    const games = leagueHockey(payload);
    if (!games.length && payload.gameWeek.some(row => row.games?.length)) throw new Error('冰球賽事無法對照隊伍或日期');
    return {games,dates:payload.gameWeek.map(row => row.date),seasonStart:payload.regularSeasonStartDate};
  },undefined,attempts)).data;
}

export async function nhlScheduleForDates(dates, request) {
  const weeks = [];
  for (const date of [...new Set(dates)].sort()) {
    if (!weeks.length || Date.parse(date) - Date.parse(weeks.at(-1)) >= 7 * dayMs) weeks.push(date);
  }
  const limit = 12;
  const results = await Promise.all(weeks.slice(-limit).map(date => loadNhlSchedule(date,request)));
  return {
    complete:weeks.length <= limit && results.every(Boolean),
    games:results.flatMap(row => row?.games ?? []),
    seasonStart:results.findLast(row => row?.seasonStart)?.seasonStart
  };
}
