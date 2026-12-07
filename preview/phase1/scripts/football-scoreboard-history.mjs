import live from '../assets/live.js';
import {day, easternDay, espnGames, espnSite, leagues, shift} from './sports.mjs';
import {rememberStandingGame, standingsStage} from './football-standings-history.mjs';
import {repairResults} from './match-integrity.mjs';

export const footballCompetitions = leagues.filter(league => league.sport === 'football');
const pageLimit = 200;
const scoreboardKey = date => date.replaceAll('-','');
export const standingKey = (league,game) => league.id + '/' + (game.espnId ?? game.id);

export function recentFootballStart(now, value = process.env.PHASE1_FOOTBALL_HISTORY_DAYS ?? 7) {
  const days = Number(value);
  return Date.parse(shift(day(now),1 - (Number.isInteger(days) && days >= 1 && days <= 31 ? days : 7)) +
    'T00:00:00+08:00');
}

export async function footballScoreboard(league, from, through, request, warn = console.warn) {
  // ESPN 足球日期以美東切日。範圍字串實測回 400，月查詢回 200，跨月才多查一頁。
  const first = easternDay(from), last = easternDay(through);
  const months = [];
  for (let date = first.slice(0,7) + '-01'; date <= last; date = shift(date,32).slice(0,7) + '-01') {
    months.push(date);
  }
  async function page(date) {
    const result = await request(league.id + '.history-scoreboard.' + date,'ESPN',
      `${espnSite}/${league.api}/scoreboard?dates=${scoreboardKey(date)}&limit=${pageLimit}`,
      JSON.parse,payload => {
        if (!Array.isArray(payload.events)) throw new Error('找不到 ESPN 逐場比分');
        if (payload.events.length >= pageLimit) return {truncated:true};
        const events = payload.events.filter(event => Date.parse(event.date) >= from && Date.parse(event.date) <= through &&
          (!league.europe || event.season?.slug === 'league-phase'));
        const byId = new Map(events.map(event => [String(event.id),event]));
        return {games:espnGames({...payload,events},league).filter(game => standingsStage(league,game.stage)).map(game => {
          const event = byId.get(game.id);
          const firstHalf = live.footballResult(event.competitions[0]).periods.firstHalf;
          return {...game,season:Number(event.season?.year),...(firstHalf ? {periodScores:{firstHalf}} : {})};
        })};
      },undefined,1);
    return result.data;
  }
  const results = (await Promise.all(months.map(async month => {
    const value = await page(month.slice(0,7));
    if (!value?.truncated) return [value];
    const days = [];
    for (let date = month < first ? first : month; date.slice(0,7) === month.slice(0,7) && date <= last; date = shift(date,1)) {
      days.push(date);
    }
    return Promise.all(days.map(page));
  }))).flat();
  const complete = results.every(row => row?.games);
  if (!complete) warn(`::warning::${league.name}（${league.id}）部分逐場比分未取得或超過 ${pageLimit} 場，沿用已保存的比分`);
  return {complete,games:[...new Map(results.flatMap(row => (row?.games ?? []).map(game => [game.id,game]))).values()]};
}

export function repairFootballResults(archive, league, games, log = console.log) {
  const result = repairResults(archive,games,{
    keyFor:game => standingKey(league,game),
    store:(history,game) => rememberStandingGame(history,league,game),
  });
  if (result.backfilled.length) log(`${league.name}補齊逐場比分 ${result.backfilled.join('、')}`);
  for (const {key,before,after} of result.corrected) {
    log(`${league.name}更正 ${key} 主客比分 ${before.join('–')} → ${after.join('–')}`);
  }
  return result;
}
