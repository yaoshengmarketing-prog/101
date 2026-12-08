import { espnGames, espnSite } from './sports.mjs';
import live from '../assets/live.js';

const pair = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0);

export function nflMarketWeekUrl(season,week) {
  return `${espnSite}/football/nfl/scoreboard?dates=${season}&seasontype=2&week=${week}&limit=100`;
}

export function nflMarketWeek(payload,league,season,week) {
  if (Number(payload?.season?.year) !== season || Number(payload?.season?.type) !== 2 ||
      Number(payload?.week?.number) !== week) throw new Error('NFL 例行賽週次不符');
  return espnGames(payload,league).filter(game => game.status === 'final' && game.season === season);
}

function completedBefore(games,team,start) {
  const unique = new Map(games.map(game => [game.id,game]));
  return [...unique.values()].flatMap(game => {
    if (game.status !== 'final' || !(Date.parse(game.start) < Date.parse(start)) ||
        game.endedAt && Date.parse(game.endedAt) >= Date.parse(start)) return [];
    const side = [game.away.key,game.home.key].indexOf(team);
    return side < 0 ? [] : [{game,side}];
  });
}

export function nflMarketForm(games,team,start) {
  return completedBefore(games,team,start).flatMap(({game,side}) => {
    const {quarters,overtime} = game.nflPeriods ?? {};
    if (!pair(game.score) || quarters?.length !== 4 || !quarters.every(pair) ||
        (game.nflPeriod > 4 || overtime) && !pair(overtime)) return [];
    if (!game.score.every((total,i) => quarters.reduce((sum,row) => sum + row[i],overtime?.[i] ?? 0) === total)) return [];
    const order = scores => side ? scores.toReversed() : scores;
    return [{first:order(quarters[0]),half:order(quarters[0].map((n,i) => n + quarters[1][i])),
      points:game.score[side],allowed:game.score[1-side]}];
  });
}

const scoringPoints = {
  touchdown:[6,7,8], 'field-goal':[3], 'extra-point':[1], pat:[1], 'two-point-conversion':[2],
  'defensive-two-point-conversion':[2], safety:[2],
};

export function nflTouchdownSummary(payload,game) {
  const competition = live.summaryCompetition(payload,game.espnId);
  const teams = [game.away.id,game.home.id];
  if (Number(payload.header.season?.type) !== 2 || live.nflStatus(competition.status?.type) !== 'final' ||
      !pair(game.score) || !teams.every((id,i) => {
        const team = competition.competitors?.find(row => row.homeAway === (i ? 'home' : 'away'));
        return String(team?.team?.id) === id && String(team.score) === String(game.score[i]);
      }) || !Array.isArray(payload.scoringPlays)) throw new Error('NFL 達陣摘要不完整或終場資料不符');

  const touchdowns = [0,0];
  let previous = [0,0];
  for (const play of payload.scoringPlays) {
    const side = teams.indexOf(String(play.team?.id));
    const score = [play.awayScore,play.homeScore];
    const kind = play.scoringType?.name;
    // 達陣後的加分可能已併入比分，仍只算一次達陣。比分跳號時整場暫不採用。
    if (side < 0 || !pair(score) || score[1-side] !== previous[1-side] ||
        !Object.hasOwn(scoringPoints,kind) || !scoringPoints[kind].includes(score[side] - previous[side])) {
      throw new Error('NFL 達陣摘要得分順序不符');
    }
    if (kind === 'touchdown') touchdowns[side]++;
    previous = score;
  }
  if (!game.score.every((score,i) => score === previous[i])) throw new Error('NFL 達陣摘要比分加總不符');
  return {score:game.score,touchdowns};
}

const validTouchdownEntry = entry => pair(entry?.score) && pair(entry?.touchdowns) &&
  entry.score.every((score,i) => entry.touchdowns[i] * 6 <= score);

export function verifyNflTouchdownCache(cache) {
  if (!cache || typeof cache !== 'object' || Array.isArray(cache) ||
      Object.entries(cache).some(([id,entry]) => !/^\d+$/.test(id) || !validTouchdownEntry(entry))) {
    throw new Error('NFL 達陣快取格式無效');
  }
}

const cachedTouchdowns = (cache,game) => {
  const entry = cache?.[game.espnId];
  return validTouchdownEntry(entry) && entry.score.every((score,i) => score === game.score?.[i]) ? entry.touchdowns : null;
};

export function nflTouchdownCandidates(history,game) {
  return [game.away.key,game.home.key].flatMap(team =>
    completedBefore(history,team,game.start).map(row => row.game));
}

export async function updateNflTouchdowns(cache,games,fetchGame) {
  const unique = new Map(games.filter(game => /^\d+$/.test(game.espnId) && pair(game.score))
    .map(game => [game.espnId,game]));
  const missing = [...unique.values()].filter(game => !cachedTouchdowns(cache,game))
    .sort((a,b) => b.start.localeCompare(a.start)).slice(0,24);
  const results = await Promise.all(missing.map(async game => [game.espnId,await fetchGame(game)]));
  return {...cache,...Object.fromEntries(results.filter(([,entry]) => entry !== null))};
}

export function nflTouchdownForm(history,team,start,cache) {
  return completedBefore(history,team,start).flatMap(({game,side}) => {
    const counts = cachedTouchdowns(cache,game);
    return counts ? [side ? counts.toReversed() : counts] : [];
  });
}
